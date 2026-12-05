import { describe, expect, it } from "vitest";
import { DISCLOSURE } from "../src/phrases.js";
import {
  newVoiceBridgeState,
  onGrokMessage,
  onTwilioMessage,
  voiceSessionUpdate,
} from "../src/voice/protocol.js";

describe("Grok Voice bridge", () => {
  it("configures μ-law 8 kHz audio and a finish_screening tool", () => {
    const update = voiceSessionUpdate("eve") as {
      type: string;
      session: {
        voice: string;
        audio: { input: { format: { type: string; rate: number } }; output: { format: { type: string; rate: number } } };
        tools: Array<{ name: string }>;
      };
    };
    expect(update.type).toBe("session.update");
    expect(update.session.voice).toBe("eve");
    expect(update.session.audio.input.format).toEqual({ type: "audio/pcmu", rate: 8000 });
    expect(update.session.audio.output.format).toEqual({ type: "audio/pcmu", rate: 8000 });
    expect(update.session.tools.map((tool) => tool.name)).toContain("finish_screening");
  });

  it("opens a stream by configuring Grok and speaking the disclosure verbatim", () => {
    const session = voiceSessionUpdate("eve");
    const step = onTwilioMessage(
      newVoiceBridgeState(),
      {
        event: "start",
        start: {
          streamSid: "MZ1",
          callSid: "CA1",
          customParameters: { callId: "call_1" },
        },
      },
      session,
      DISCLOSURE,
    );
    expect(step.state.callId).toBe("call_1");
    const grok = step.effects.filter((effect) => effect.to === "grok").map((effect) => effect.payload as { type: string; item?: { type: string; content?: Array<{ text: string }> } });
    expect(grok[0]).toBe(session);
    expect(grok[1]?.item?.type).toBe("force_message");
    expect(grok[1]?.item?.content?.[0]?.text).toBe(DISCLOSURE);
  });

  it("forwards caller audio to Grok and Grok audio back to Twilio", () => {
    const started = onTwilioMessage(
      newVoiceBridgeState(),
      { event: "start", start: { streamSid: "MZ1", callSid: "CA1", customParameters: { callId: "call_1" } } },
      voiceSessionUpdate("eve"),
      DISCLOSURE,
    );
    const media = onTwilioMessage(started.state, { event: "media", media: { track: "inbound", payload: "aGVsbG8=" } }, {}, DISCLOSURE);
    expect(media.effects).toEqual([
      { to: "grok", payload: { type: "input_audio_buffer.append", audio: "aGVsbG8=" } },
    ]);

    const audio = onGrokMessage(started.state, { type: "response.output_audio.delta", delta: "d29ybGQ=" });
    expect(audio.effects).toEqual([
      { to: "twilio", payload: { event: "media", streamSid: "MZ1", media: { payload: "d29ybGQ=" } } },
    ]);
  });

  it("surfaces a finished screening and a caller transcript", () => {
    const state = { ...newVoiceBridgeState(), streamSid: "MZ1", callId: "call_1" };
    const caller = onGrokMessage(state, {
      type: "conversation.item.input_audio_transcription.completed",
      transcript: "This is the pharmacy.",
    });
    expect(caller.effects).toEqual([{ to: "app", type: "caller", text: "This is the pharmacy." }]);

    const tool = onGrokMessage(state, {
      type: "response.function_call_arguments.done",
      name: "finish_screening",
      call_id: "call_tool_1",
      arguments: '{"caller_name":"River Street Pharmacy","purpose":"pickup","asked_for_payment_or_secret":false}',
    });
    expect(tool.effects[0]).toMatchObject({ to: "app", type: "finish", toolCallId: "call_tool_1" });
  });

  it("does not forward audio after the bridge has taken over with a scripted line", () => {
    const state = { ...newVoiceBridgeState(), streamSid: "MZ1", scripted: true };
    const media = onTwilioMessage(state, { event: "media", media: { payload: "aGVsbG8=" } }, {}, DISCLOSURE);
    expect(media.effects).toEqual([]);
  });
});
