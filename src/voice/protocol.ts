import { VOICE_INSTRUCTIONS } from "../prompts.js";

/** Session update for a Twilio media stream: G.711 μ-law at 8 kHz, both directions. */
export function voiceSessionUpdate(voice: string, instructions = VOICE_INSTRUCTIONS): object {
  return {
    type: "session.update",
    session: {
      voice,
      instructions,
      turn_detection: { type: "server_vad" },
      audio: {
        input: {
          format: { type: "audio/pcmu", rate: 8000 },
          transcription: { model: "grok-transcribe", language_hint: "en" },
        },
        output: { format: { type: "audio/pcmu", rate: 8000 } },
      },
      tools: [
        {
          type: "function",
          name: "finish_screening",
          description:
            "Call when the caller has given a name and a reason, or if they ask for money, a code, remote access, or secrecy.",
          parameters: {
            type: "object",
            additionalProperties: false,
            properties: {
              caller_name: { type: "string", description: "Name the caller gave. Empty if they refused." },
              purpose: { type: "string", description: "Why they say they are calling, without repeating any secret." },
              asked_for_payment_or_secret: { type: "boolean" },
            },
            required: ["caller_name", "purpose", "asked_for_payment_or_secret"],
          },
        },
      ],
    },
  };
}

/** Speak an exact line. Grok Voice synthesizes this without letting the model improvise. */
export function forceMessage(text: string): object {
  return {
    type: "conversation.item.create",
    item: {
      type: "force_message",
      role: "assistant",
      interruptible: false,
      content: [{ type: "output_text", text }],
    },
  };
}

export function functionOutput(callId: string, output: unknown): object {
  return {
    type: "conversation.item.create",
    item: {
      type: "function_call_output",
      call_id: callId,
      output: JSON.stringify(output),
    },
  };
}

export interface VoiceBridgeState {
  streamSid: string | null;
  callSid: string | null;
  callId: string | null;
  /** Ignore further model audio after we have taken over with a scripted line. */
  scripted: boolean;
}

export function newVoiceBridgeState(): VoiceBridgeState {
  return { streamSid: null, callSid: null, callId: null, scripted: false };
}

export type VoiceEffect =
  | { to: "grok"; payload: object }
  | { to: "twilio"; payload: object }
  | { to: "app"; type: "started"; callId: string; callSid: string; streamSid: string }
  | { to: "app"; type: "caller"; text: string }
  | { to: "app"; type: "assistant"; text: string }
  | { to: "app"; type: "finish"; toolCallId: string; arguments: string }
  | { to: "app"; type: "stopped" };

/**
 * Translate one Twilio media-stream message into Grok Voice events.
 * `disclosure` is the fixed AI notice already stored on the call.
 */
export function onTwilioMessage(
  state: VoiceBridgeState,
  message: unknown,
  sessionUpdate: object,
  disclosure: string,
): { state: VoiceBridgeState; effects: VoiceEffect[] } {
  const event = asRecord(message);
  const name = typeof event.event === "string" ? event.event : "";
  if (name === "start") {
    const start = asRecord(event.start);
    const custom = asRecord(start.customParameters);
    const next: VoiceBridgeState = {
      ...state,
      streamSid: stringField(start.streamSid) ?? stringField(event.streamSid),
      callSid: stringField(start.callSid),
      callId: stringField(custom.callId),
    };
    const effects: VoiceEffect[] = [
      { to: "grok", payload: sessionUpdate },
      { to: "grok", payload: forceMessage(disclosure) },
    ];
    if (next.callId && next.callSid && next.streamSid) {
      effects.unshift({
        to: "app",
        type: "started",
        callId: next.callId,
        callSid: next.callSid,
        streamSid: next.streamSid,
      });
    }
    return { state: next, effects };
  }

  if (name === "media") {
    const media = asRecord(event.media);
    const track = stringField(media.track);
    const payload = stringField(media.payload);
    if (!payload || track === "outbound" || state.scripted) return { state, effects: [] };
    return {
      state,
      effects: [{ to: "grok", payload: { type: "input_audio_buffer.append", audio: payload } }],
    };
  }

  if (name === "stop") return { state, effects: [{ to: "app", type: "stopped" }] };
  return { state, effects: [] };
}

/** Translate one Grok Voice server event into Twilio audio or app callbacks. */
export function onGrokMessage(
  state: VoiceBridgeState,
  message: unknown,
): { state: VoiceBridgeState; effects: VoiceEffect[] } {
  const event = asRecord(message);
  const type = stringField(event.type) ?? "";
  const effects: VoiceEffect[] = [];

  if (
    (type === "response.output_audio.delta" || type === "response.audio.delta") &&
    state.streamSid &&
    !state.scripted
  ) {
    const delta = stringField(event.delta) ?? stringField(event.audio);
    if (delta) {
      effects.push({
        to: "twilio",
        payload: { event: "media", streamSid: state.streamSid, media: { payload: delta } },
      });
    }
  }

  if (type === "response.output_audio_transcript.done" || type === "response.audio_transcript.done") {
    const transcript = stringField(event.transcript);
    if (transcript) effects.push({ to: "app", type: "assistant", text: transcript });
  }

  if (type === "conversation.item.input_audio_transcription.completed") {
    const transcript = stringField(event.transcript) ?? stringField(asRecord(event.item).transcript);
    if (transcript) effects.push({ to: "app", type: "caller", text: transcript });
  }

  if (type === "response.function_call_arguments.done" && stringField(event.name) === "finish_screening") {
    effects.push({
      to: "app",
      type: "finish",
      toolCallId: stringField(event.call_id) ?? "",
      arguments: stringField(event.arguments) ?? "{}",
    });
  }

  return { state, effects };
}

export function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

function stringField(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}
