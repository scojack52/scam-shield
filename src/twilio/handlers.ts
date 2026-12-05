import type { Config } from "../config.js";
import { effectiveScreeningMode } from "../config.js";
import type { ScreeningService } from "../service.js";
import { mediaStream, missingForward, sayAndDial, sayAndGather, sayAndHangup } from "./twiml.js";

export interface TwilioForm {
  from: string;
  to: string;
  callSid: string;
  speechResult: string;
}

/** Decide the TwiML for a new inbound call. */
export async function inboundTwiml(service: ScreeningService, config: Config, form: TwilioForm): Promise<string> {
  const view = await service.begin({
    from: form.from,
    to: form.to,
    source: "twilio",
    externalId: form.callSid,
  });

  if (view.call.outcome === "allowlisted_connected") {
    return dial(config, view.say, form.from);
  }

  if (effectiveScreeningMode(config) === "voice") {
    const wsUrl = `${config.publicBaseUrl.replace(/^http/i, "ws")}/twilio/media`;
    return mediaStream(wsUrl, { callId: view.call.id });
  }

  return sayAndGather(view.say, "/twilio/gather");
}

/** Next TwiML after Twilio speech recognition returns a caller utterance. */
export async function gatherTwiml(service: ScreeningService, config: Config, form: TwilioForm): Promise<string> {
  const call = form.callSid ? service.findByExternalId(form.callSid) : null;
  if (!call) {
    return sayAndHangup(["I'm sorry, this screening session was lost. Goodbye."]);
  }
  if (!form.speechResult.trim()) {
    return sayAndGather(["I didn't catch that. Who is calling, and what is this about?"], "/twilio/gather");
  }

  const view = await service.hear(call.id, form.speechResult);
  return twimlForView(config, view.say, view);
}

export function twimlForView(
  config: Config,
  lines: string[],
  view: { done: boolean; connect: boolean; call: { phase: string; fromNumber: string } },
): string {
  if (view.connect) return dial(config, lines, view.call.fromNumber);
  if (view.done || view.call.phase === "ended") return sayAndHangup(lines);
  return sayAndGather(lines, "/twilio/gather");
}

function dial(config: Config, lines: string[], originalFrom: string | null): string {
  if (!config.forwardToNumber) return missingForward(lines);
  const callerId = config.preserveCallerId ? originalFrom : null;
  return sayAndDial(lines, config.forwardToNumber, callerId);
}
