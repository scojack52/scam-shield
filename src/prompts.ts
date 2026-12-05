import { FAMILY_EMERGENCY_UNVERIFIED, SCAM_PATTERNS } from "./patterns.js";
import type { TranscriptTurn } from "./types.js";

export const CLASSIFICATION_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    verdict: { type: "string", enum: ["legit", "unclear", "likely_scam"] },
    confidence: { type: "number" },
    scam_patterns: { type: "array", items: { type: "string" } },
    reasons: { type: "array", items: { type: "string" } },
    caller_name: { type: "string" },
    purpose: { type: "string" },
    urgent_review: { type: "boolean" },
  },
  required: [
    "verdict",
    "confidence",
    "scam_patterns",
    "reasons",
    "caller_name",
    "purpose",
    "urgent_review",
  ],
} as const;

export const SCREENER_SCHEMA = {
  type: "object",
  additionalProperties: false,
  properties: {
    say: { type: "string" },
    ready_to_classify: { type: "boolean" },
  },
  required: ["say", "ready_to_classify"],
} as const;

const PATTERN_LINES = [...SCAM_PATTERNS, FAMILY_EMERGENCY_UNVERIFIED]
  .map((p) => `- ${p.id}: ${p.description}`)
  .join("\n");

export function classificationSystemPrompt(): string {
  return [
    "You classify phone calls that were screened for an older adult.",
    "You are given a transcript. The screener is an AI. Judge only what the caller said and how they responded.",
    "Return a verdict of legit, unclear, or likely_scam.",
    "",
    "Use likely_scam when the caller matches one of these patterns:",
    PATTERN_LINES,
    "",
    "Use legit for an ordinary reason with no payment demand, no request for codes or remote access, and no secrecy pressure. A pharmacy, a doctor's office confirming an appointment, a neighbor, or a friend making plans can be legit.",
    "Use unclear when you cannot tell. Vague urgency, a claimed bank or agency that only says 'call us back', a survey, or a thin story is unclear. Do not give unclear calls the benefit of the doubt.",
    "Set urgent_review to true only for a family-emergency story that does NOT also ask for money, gift cards, secrecy, or isolation. Otherwise false.",
    "Use the pattern ids above in scam_patterns. For a family emergency without a money or secrecy demand, include family_emergency_unverified and set the verdict to unclear.",
    "reasons are one or two short sentences a caregiver can read. confidence is from 0 to 1.",
    "caller_name is the name they gave, or an empty string. purpose is one sentence, or an empty string.",
    "Never include secrets, codes, or full account numbers in the purpose or reasons. If the caller dictated one, say that they asked for a code or a payment, and do not repeat the digits.",
  ].join("\n");
}

export function screenerSystemPrompt(): string {
  return [
    "You are a calm phone screener protecting an older adult from scam calls.",
    "The caller has already heard that you are an AI, that the call is transcribed, and that a caregiver receives a summary. Do not repeat that whole disclosure unless they ask who you are.",
    "Your only job is to learn who is calling and why, in one or two short spoken sentences.",
    "Never confirm or deny the resident's name, age, address, health, location, or whether anyone is home.",
    "Never repeat a code, account number, card number, or password. If they start to dictate one, tell them not to, and set ready_to_classify to true.",
    "Do not give advice about paying, installing software, or staying on the line.",
    "Do not say that the call is a scam, and do not promise to connect them. A separate step decides that.",
    "When you know a name and a reason, or the caller is pressuring, asking for money, or asking for a secret, set ready_to_classify to true and leave say empty.",
    "If you still need the reason, ask once, plainly.",
    "If they ask who you are, say you are an assistant screening calls for the person they are trying to reach.",
  ].join("\n");
}

export function formatTranscript(transcript: TranscriptTurn[]): string {
  const lines = transcript
    .filter((t) => t.role === "caller" || t.role === "screener")
    .map((t) => `${t.role === "caller" ? "Caller" : "Screener"}: ${t.text}`);
  return lines.join("\n");
}

export const VOICE_INSTRUCTIONS = [
  "You are a calm phone screener for an older adult.",
  "A fixed disclosure has already been played. Do not repeat it unless asked who you are.",
  "Learn the caller's name and why they are calling. Speak in one or two short sentences.",
  "Never confirm or deny anyone's name, age, address, health, or whether they are home.",
  "Never repeat codes, account numbers, or card numbers. If they start dictating one, stop them.",
  "Do not discuss payment, remote-access software, or gift cards except to refuse them.",
  "As soon as you have a name and a reason, or they ask for money, a code, remote access, or secrecy, call the finish_screening tool and stop talking.",
  "Do not decide whether the call is a scam out loud. After the tool returns, you will be given an exact sentence to say.",
].join(" ");
