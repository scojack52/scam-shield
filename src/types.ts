/** A screening verdict. Policy, not the model, decides whether the call is connected. */
export type Verdict = "legit" | "unclear" | "likely_scam";

export type CallSource = "dev" | "twilio";

export type Phase =
  | "awaiting_allowlist"
  | "screening"
  | "awaiting_classification"
  | "offering_choice"
  | "taking_message"
  | "ended";

export type CallOutcome =
  | "allowlisted_connected"
  | "connected"
  | "message_taken"
  | "scam_ended"
  | "caller_hung_up"
  | "incomplete";

export type Speaker = "screener" | "caller" | "system";

export interface TranscriptTurn {
  role: Speaker;
  text: string;
  at: string;
}

/**
 * What Grok (or the offline rules engine) believes about a call.
 * `safetyOverride` is true when local policy changed the model's verdict.
 */
export interface Classification {
  verdict: Verdict;
  /** 0 to 1. Informational. Policy does not threshold on it. */
  confidence: number;
  scamPatterns: string[];
  reasons: string[];
  callerName: string | null;
  purpose: string | null;
  /** Family-emergency language without a payment demand. Caregiver should call back. */
  urgentReview: boolean;
  safetyOverride: boolean;
}

export type EffectType =
  | "none"
  | "check_allowlist"
  | "connect_call"
  | "classify"
  | "notify_summary"
  | "notify_scam";

export interface Effect {
  type: EffectType;
}

/** Serializable call in progress. The state machine returns a new value each step. */
export interface ScreenState {
  phase: Phase;
  fromNumber: string;
  toNumber: string;
  contactName: string | null;
  transcript: TranscriptTurn[];
  callerTurns: number;
  classification: Classification | null;
  message: string | null;
  outcome: CallOutcome | null;
  alert: boolean;
  pendingSay: string | null;
  effect: Effect;
}

export interface CallRecord {
  id: string;
  source: CallSource;
  externalId: string | null;
  fromNumber: string;
  toNumber: string;
  contactName: string | null;
  startedAt: string;
  endedAt: string | null;
  phase: Phase;
  outcome: CallOutcome | null;
  transcript: TranscriptTurn[];
  classification: Classification | null;
  message: string | null;
  alert: boolean;
  callerTurns: number;
  summarySent: boolean;
  alertSent: boolean;
}

export interface AllowlistEntry {
  id: string;
  name: string;
  phone: string;
  note: string;
  createdAt: string;
}

export type NotificationKind = "summary" | "scam_alert";
export type NotificationChannel = "outbox" | "sms" | "email";
export type NotificationStatus = "logged" | "sent" | "failed" | "skipped";

export interface NotificationRecord {
  id: string;
  callId: string;
  kind: NotificationKind;
  channel: NotificationChannel;
  destination: string;
  subject: string;
  body: string;
  status: NotificationStatus;
  error: string | null;
  createdAt: string;
}

export interface ScreenerTurn {
  /** Empty when the screener should stop talking and classify. */
  say: string;
  readyToClassify: boolean;
}

export interface EvalCase {
  id: string;
  title: string;
  expectedVerdict: Verdict;
  /** Pattern ids that must be present. Compared as a set. */
  expectedPatterns: string[];
  expectedUrgentReview: boolean;
  from: string;
  /** Each string is one caller utterance, in order. */
  script: string[];
}
