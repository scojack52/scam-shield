import { clip, callerText, wordCount } from "./transcript.js";
import { applyPolicy } from "./safety.js";
import { containsSecretDump, detectBenign, detectedScamPatterns, isVagueUrgent } from "./patterns.js";
import { FOLLOW_UP, SECRET_INTERRUPT } from "./phrases.js";
import type { Classification, ScreenerTurn, TranscriptTurn } from "./types.js";

/**
 * Offline stand-in used when XAI_API_KEY is unset, and the deterministic
 * baseline the evaluation set is graded against. It is not Grok.
 */

const NOT_A_NAME = new Set(["Your", "The", "Calling", "Officer", "Nurse", "Doctor", "From"]);
const BUSINESS_WORD = /^(street|pharmacy|hospital|bank|office|clinic|university|county|national|services|support|company|desk|administration)$/i;

export function guessCallerName(text: string): string | null {
  const match = text.match(/\b(?:this is|my name is|it'?s)\s+([A-Z][a-z]+)(?:\s+([A-Za-z]+))?/);
  if (!match) return null;
  const name = match[1];
  if (!name || NOT_A_NAME.has(name)) return null;
  if (match[2] && BUSINESS_WORD.test(match[2])) return null;
  return name;
}

export function rulesClassify(transcript: TranscriptTurn[]): Classification {
  const text = callerText(transcript);
  const detected = detectedScamPatterns(text);
  const benign = detectBenign(text);

  let preliminary: Classification;
  if (detected.length > 0) {
    preliminary = blank("likely_scam", 0.9, text);
  } else if (benign && text.trim()) {
    preliminary = {
      ...blank("legit", 0.72, text),
      reasons: [benign.reason],
    };
  } else if (isVagueUrgent(text)) {
    preliminary = {
      ...blank("unclear", 0.55, text),
      reasons: ["The caller pressed for immediacy without a concrete, ordinary reason."],
    };
  } else if (!text.trim()) {
    preliminary = {
      ...blank("unclear", 0, text),
      reasons: ["The caller did not say anything that could be screened."],
    };
  } else {
    preliminary = {
      ...blank("unclear", 0.48, text),
      reasons: ["The caller is not a known contact, and the reason was not clearly ordinary."],
    };
  }

  return applyPolicy(preliminary, transcript);
}

function blank(verdict: Classification["verdict"], confidence: number, text: string): Classification {
  return {
    verdict,
    confidence,
    scamPatterns: [],
    reasons: [],
    callerName: guessCallerName(text),
    purpose: text.trim() ? clip(text) : null,
    urgentReview: false,
    safetyOverride: false,
  };
}

/** Short scripted dialogue so dev mode still has a conversation without a key. */
export function scriptedNextLine(transcript: TranscriptTurn[]): ScreenerTurn {
  const caller = transcript.filter((t) => t.role === "caller");
  const last = caller[caller.length - 1]?.text ?? "";
  if (containsSecretDump(last)) {
    return { say: SECRET_INTERRUPT, readyToClassify: true };
  }
  if (caller.length >= 2 || wordCount(last) >= 12) {
    return { say: "", readyToClassify: true };
  }
  return { say: FOLLOW_UP, readyToClassify: false };
}
