import {
  detectedScamPatterns,
  isDistress,
  isFamily,
  isMoney,
  isSecrecy,
  patternDescription,
  FAMILY_EMERGENCY_UNVERIFIED,
} from "./patterns.js";
import { callerText } from "./transcript.js";
import type { Classification, TranscriptTurn } from "./types.js";

/**
 * Last line of defense, applied to every classification whether it came from
 * Grok or the offline rules. A model that says "legit" cannot connect a call
 * that asks for gift cards, a one-time code, or a secretive family emergency.
 */
export function applyPolicy(classification: Classification, transcript: TranscriptTurn[]): Classification {
  const text = callerText(transcript);
  const next: Classification = {
    ...classification,
    confidence: clampConfidence(classification.confidence),
    scamPatterns: [...classification.scamPatterns],
    reasons: [...classification.reasons],
  };

  const detected = detectedScamPatterns(text);
  if (detected.length > 0) {
    if (next.verdict !== "likely_scam") {
      next.verdict = "likely_scam";
      next.safetyOverride = true;
    }
    next.confidence = Math.max(next.confidence, 0.9);
    next.urgentReview = false;
    for (const id of detected) addPattern(next, id);
    return next;
  }

  const pressured = isSecrecy(text) || isMoney(text);
  if (isFamily(text) && isDistress(text) && !pressured) {
    if (next.verdict === "legit") {
      next.verdict = "unclear";
      next.safetyOverride = true;
    }
    next.urgentReview = true;
    addPattern(next, FAMILY_EMERGENCY_UNVERIFIED.id);
  }

  if (next.verdict === "likely_scam") next.urgentReview = false;
  return next;
}

function addPattern(classification: Classification, id: string): void {
  if (!classification.scamPatterns.includes(id)) {
    classification.scamPatterns.push(id);
    classification.reasons.push(patternDescription(id));
  }
}

export function clampConfidence(value: number): number {
  if (!Number.isFinite(value)) return 0;
  if (value > 1 && value <= 100) return Math.round(value) / 100;
  if (value < 0) return 0;
  if (value > 1) return 1;
  return value;
}

export function failClosed(reason: string): Classification {
  return {
    verdict: "unclear",
    confidence: 0,
    scamPatterns: [],
    reasons: [reason],
    callerName: null,
    purpose: null,
    urgentReview: false,
    safetyOverride: true,
  };
}
