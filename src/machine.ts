import type { CallerChoice } from "./choice.js";
import {
  CHOICE_RETRY,
  CONNECT_LINE,
  DISCLOSURE,
  HANGUP_LINE,
  LEGIT_CHOICE,
  MAX_CALLER_TURNS,
  MESSAGE_OFFER,
  MESSAGE_PROMPT,
  MESSAGE_THANKS,
  MISHEARD,
  SCAM_CLOSE,
  SECRET_INTERRUPT,
} from "./phrases.js";
import { containsSecretDump } from "./patterns.js";
import type { CallOutcome, Classification, ScreenState, TranscriptTurn } from "./types.js";

/**
 * Pure call flow.
 *
 * Allowlisted numbers connect without a conversation.
 * Everyone else hears a fixed AI disclosure, then a short screening.
 * Likely scams are ended. Unclear calls become a message and are not connected.
 * Legitimate calls may be connected or turned into a message, at the caller's choice.
 * The machine never invents the verdict. It only applies one after classification.
 */

export function startCall(input: { fromNumber: string; toNumber: string }): ScreenState {
  return {
    phase: "awaiting_allowlist",
    fromNumber: input.fromNumber,
    toNumber: input.toNumber,
    contactName: null,
    transcript: [],
    callerTurns: 0,
    classification: null,
    message: null,
    outcome: null,
    alert: false,
    pendingSay: null,
    effect: { type: "check_allowlist" },
  };
}

export function applyAllowlist(
  state: ScreenState,
  result: { allowed: boolean; name: string | null },
): ScreenState {
  assertPhase(state, "awaiting_allowlist");
  if (result.allowed) {
    const name = result.name ?? "Allowlisted contact";
    return {
      ...state,
      phase: "ended",
      contactName: result.name,
      outcome: "allowlisted_connected",
      pendingSay: null,
      effect: { type: "connect_call" },
      transcript: [
        ...state.transcript,
        systemTurn(`${name} is on the allowlist. Connecting without screening.`),
      ],
    };
  }
  return {
    ...state,
    phase: "screening",
    effect: { type: "none" },
    pendingSay: DISCLOSURE,
    transcript: [...state.transcript, screenerTurn(DISCLOSURE)],
  };
}

export function addCallerTurn(state: ScreenState, text: string): ScreenState {
  assertPhase(state, "screening");
  const cleaned = text.trim();
  if (!cleaned) {
    return { ...state, pendingSay: MISHEARD, effect: { type: "none" }, transcript: [...state.transcript, screenerTurn(MISHEARD)] };
  }

  const callerTurns = state.callerTurns + 1;
  const transcript = [...state.transcript, callerTurn(cleaned)];
  const secret = containsSecretDump(cleaned);
  if (secret || callerTurns >= MAX_CALLER_TURNS) {
    const withInterrupt = secret ? [...transcript, screenerTurn(SECRET_INTERRUPT)] : transcript;
    return {
      ...state,
      transcript: withInterrupt,
      callerTurns,
      phase: "awaiting_classification",
      pendingSay: secret ? SECRET_INTERRUPT : null,
      effect: { type: "classify" },
    };
  }
  return { ...state, transcript, callerTurns, pendingSay: null, effect: { type: "none" } };
}

export function addScreenerTurn(state: ScreenState, text: string): ScreenState {
  const cleaned = text.trim();
  if (!cleaned) return state;
  if (state.phase !== "screening" && state.phase !== "awaiting_classification") {
    throw new Error(`Cannot add a screener turn during ${state.phase}`);
  }
  return {
    ...state,
    transcript: [...state.transcript, screenerTurn(cleaned)],
    pendingSay: cleaned,
  };
}

export function markReady(state: ScreenState): ScreenState {
  assertPhase(state, "screening");
  return { ...state, phase: "awaiting_classification", effect: { type: "classify" }, pendingSay: null };
}

export function applyClassification(state: ScreenState, classification: Classification): ScreenState {
  if (state.phase !== "awaiting_classification") {
    throw new Error(`Cannot classify during ${state.phase}`);
  }
  const base: ScreenState = { ...state, classification, effect: { type: "none" } };
  if (classification.verdict === "likely_scam") {
    return close(base, SCAM_CLOSE, "scam_ended", true);
  }
  if (classification.verdict === "unclear") {
    return {
      ...base,
      phase: "taking_message",
      pendingSay: MESSAGE_PROMPT,
      transcript: [...base.transcript, screenerTurn(MESSAGE_PROMPT)],
      alert: false,
    };
  }
  return {
    ...base,
    phase: "offering_choice",
    pendingSay: LEGIT_CHOICE,
    transcript: [...base.transcript, screenerTurn(LEGIT_CHOICE)],
    alert: false,
  };
}

export function recordCaller(state: ScreenState, text: string): ScreenState {
  if (state.phase !== "offering_choice" && state.phase !== "taking_message" && state.phase !== "screening") {
    throw new Error(`Cannot record caller speech during ${state.phase}`);
  }
  const cleaned = text.trim();
  if (!cleaned) return state;
  return {
    ...state,
    transcript: [...state.transcript, callerTurn(cleaned)],
    callerTurns: state.callerTurns + 1,
    effect: { type: "none" },
  };
}

export function applyChoice(state: ScreenState, choice: CallerChoice): ScreenState {
  assertPhase(state, "offering_choice");
  if (choice === "connect") return close(state, CONNECT_LINE, "connected", false);
  if (choice === "hangup") return close(state, HANGUP_LINE, "caller_hung_up", false);
  return {
    ...state,
    phase: "taking_message",
    pendingSay: MESSAGE_OFFER,
    transcript: [...state.transcript, screenerTurn(MESSAGE_OFFER)],
    effect: { type: "none" },
  };
}

export function repeatChoice(state: ScreenState): ScreenState {
  assertPhase(state, "offering_choice");
  return {
    ...state,
    pendingSay: CHOICE_RETRY,
    transcript: [...state.transcript, screenerTurn(CHOICE_RETRY)],
    effect: { type: "none" },
  };
}

export function applyMessage(state: ScreenState, text: string): ScreenState {
  assertPhase(state, "taking_message");
  const cleaned = text.trim();
  if (!cleaned) {
    return {
      ...state,
      pendingSay: MESSAGE_PROMPT,
      transcript: [...state.transcript, screenerTurn(MESSAGE_PROMPT)],
      effect: { type: "none" },
    };
  }
  const recorded = recordCaller(state, cleaned);
  return close({ ...recorded, message: cleaned }, MESSAGE_THANKS, "message_taken", false);
}

/** Caller disappeared, or the dev UI ended the call, before a normal close. */
export function forceEnd(state: ScreenState, outcome: "caller_hung_up" | "incomplete"): ScreenState {
  if (state.phase === "ended") return { ...state, effect: { type: "none" }, pendingSay: null };
  const scam = state.classification?.verdict === "likely_scam";
  return close(state, scam ? SCAM_CLOSE : HANGUP_LINE, scam ? "scam_ended" : outcome, scam);
}

function close(state: ScreenState, line: string, outcome: CallOutcome, alert: boolean): ScreenState {
  const effect = alert ? "notify_scam" : "notify_summary";
  const notify = state.callerTurns === 0 && !alert ? "none" : effect;
  return {
    ...state,
    phase: "ended",
    outcome,
    alert,
    pendingSay: line,
    transcript: [...state.transcript, screenerTurn(line)],
    effect: { type: notify },
  };
}

function assertPhase(state: ScreenState, phase: ScreenState["phase"]): void {
  if (state.phase !== phase) throw new Error(`Expected phase ${phase}, got ${state.phase}`);
}

function screenerTurn(text: string): TranscriptTurn {
  return { role: "screener", text, at: new Date().toISOString() };
}

function callerTurn(text: string): TranscriptTurn {
  return { role: "caller", text, at: new Date().toISOString() };
}

function systemTurn(text: string): TranscriptTurn {
  return { role: "system", text, at: new Date().toISOString() };
}
