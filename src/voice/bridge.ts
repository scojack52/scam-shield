import WebSocket from "ws";
import { DISCLOSURE } from "../phrases.js";
import type { Config } from "../config.js";
import { sayAndDial, sayAndGather, sayAndHangup } from "../twilio/twiml.js";
import { redirectCall } from "../notify.js";
import type { ScreeningService } from "../service.js";
import {
  forceMessage,
  functionOutput,
  newVoiceBridgeState,
  onGrokMessage,
  onTwilioMessage,
  voiceSessionUpdate,
  type VoiceBridgeState,
  type VoiceEffect,
} from "./protocol.js";

interface Peer {
  send(data: string): void;
  close(): void;
}

/**
 * Bridges one Twilio media stream to one Grok Voice session.
 * Policy lines (the disclosure follow-ups, the scam close, the message offer)
 * are force_message turns so the model cannot rewrite them.
 */
export class CallBridge {
  private state: VoiceBridgeState = newVoiceBridgeState();
  private grok: Peer | null = null;
  private stage: "screening" | "choice" | "message" | "done" = "screening";
  private closed = false;

  constructor(
    private readonly twilio: Peer,
    private readonly service: ScreeningService,
    private readonly config: Config,
    private readonly connect: () => Promise<Peer>,
  ) {}

  async handleTwilio(raw: string): Promise<void> {
    let message: unknown;
    try {
      message = JSON.parse(raw);
    } catch {
      return;
    }
    const session = voiceSessionUpdate(this.config.xaiVoice);
    const step = onTwilioMessage(this.state, message, session, DISCLOSURE);
    this.state = step.state;
    if (step.effects.some((effect) => effect.to === "grok") && !this.grok) {
      try {
        this.grok = await this.connect();
      } catch (error) {
        console.warn(`Grok Voice connection failed: ${error instanceof Error ? error.message : "unknown error"}`);
        await this.fallBackToGather();
        return;
      }
    }
    await this.apply(step.effects);
  }

  handleGrok(raw: string): void {
    let message: unknown;
    try {
      message = JSON.parse(raw);
    } catch {
      return;
    }
    const step = onGrokMessage(this.state, message);
    this.state = step.state;
    void this.apply(step.effects).catch((error: unknown) => {
      console.warn(`Voice bridge failed: ${error instanceof Error ? error.message : "unknown error"}`);
    });
  }

  private async apply(effects: VoiceEffect[]): Promise<void> {
    for (const effect of effects) {
      if (effect.to === "grok" && this.grok) this.grok.send(JSON.stringify(effect.payload));
      if (effect.to === "twilio") this.twilio.send(JSON.stringify(effect.payload));
      if (effect.to === "app") await this.onApp(effect);
    }
  }

  private async onApp(effect: Extract<VoiceEffect, { to: "app" }>): Promise<void> {
    if (!this.state.callId && effect.type !== "started") return;
    const callId = effect.type === "started" ? effect.callId : this.state.callId;
    if (!callId) return;

    if (effect.type === "assistant") {
      await this.service.noteVoiceScreener(callId, effect.text);
      return;
    }

    if (effect.type === "caller") {
      if (this.stage === "screening") {
        const view = await this.service.noteVoiceCaller(callId, effect.text);
        if (view && view.call.phase !== "screening") await this.speakPolicy(view.say, view);
        return;
      }
      const view = await this.service.hear(callId, effect.text);
      await this.speakPolicy(view.say, view);
      return;
    }

    if (effect.type === "finish" && this.stage === "screening") {
      const view = await this.service.completeFromVoice(callId);
      if (this.grok && effect.toolCallId) {
        this.grok.send(
          JSON.stringify(
            functionOutput(effect.toolCallId, {
              ok: true,
              verdict: view.call.classification?.verdict ?? "unclear",
            }),
          ),
        );
      }
      await this.speakPolicy(view.say, view);
      return;
    }

    if (effect.type === "stopped") this.close();
  }

  private async speakPolicy(
    lines: string[],
    view: { done: boolean; connect: boolean; call: { phase: string; fromNumber?: string } },
  ): Promise<void> {
    const fresh = lines.filter(Boolean);
    if (view.done || view.connect) {
      this.stage = "done";
      this.state = { ...this.state, scripted: true };
      const canRedirect = Boolean(this.state.callSid && this.config.twilioAccountSid && this.config.twilioAuthToken);
      if (canRedirect) {
        await this.redirect(view.connect, fresh, view.call.fromNumber ?? null);
        return;
      }
      if (fresh.length && this.grok) {
        for (const line of fresh) this.grok.send(JSON.stringify(forceMessage(line)));
      }
      return;
    }
    if (fresh.length && this.grok) {
      for (const line of fresh) this.grok.send(JSON.stringify(forceMessage(line)));
    }
    if (view.call.phase === "offering_choice") this.stage = "choice";
    if (view.call.phase === "taking_message") this.stage = "message";
  }

  private async redirect(connect: boolean, lines: string[], fromNumber: string | null): Promise<void> {
    if (!this.state.callSid || !this.config.twilioAccountSid || !this.config.twilioAuthToken) return;
    const callerId = this.config.preserveCallerId ? fromNumber : null;
    const twiml =
      connect && this.config.forwardToNumber
        ? sayAndDial(lines, this.config.forwardToNumber, callerId)
        : connect
          ? sayAndHangup(["No forwarding number is configured, so this call cannot be connected. Goodbye."])
          : sayAndHangup(lines);
    try {
      await redirectCall({
        accountSid: this.config.twilioAccountSid,
        authToken: this.config.twilioAuthToken,
        callSid: this.state.callSid,
        twiml,
      });
    } catch (error) {
      console.warn(`Could not update the Twilio call: ${error instanceof Error ? error.message : "unknown error"}`);
    }
  }

  private async fallBackToGather(): Promise<void> {
    if (!this.state.callSid || !this.config.twilioAccountSid || !this.config.twilioAuthToken) {
      this.close();
      return;
    }
    try {
      await redirectCall({
        accountSid: this.config.twilioAccountSid,
        authToken: this.config.twilioAuthToken,
        callSid: this.state.callSid,
        twiml: sayAndGather([DISCLOSURE], "/twilio/gather"),
      });
    } catch (error) {
      console.warn(`Could not fall back to speech recognition: ${error instanceof Error ? error.message : "unknown error"}`);
    }
    this.close();
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.grok?.close();
    this.twilio.close();
  }
}

export function connectGrokVoice(config: Config): Promise<WebSocket> {
  const url = `${config.xaiBaseUrl.replace(/^http/i, "ws").replace(/\/$/, "")}/realtime?model=${encodeURIComponent(config.xaiVoiceModel)}`;
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url, {
      headers: { Authorization: `Bearer ${config.xaiApiKey ?? ""}` },
    });
    const fail = (error: Error) => {
      socket.off("open", open);
      reject(error);
    };
    const open = () => {
      socket.off("error", fail);
      resolve(socket);
    };
    socket.once("open", open);
    socket.once("error", fail);
  });
}
