import type { TranscriptTurn } from "./types.js";

/** Only the caller's words. Screener disclosures mention "payment" and must not be scored. */
export function callerText(transcript: TranscriptTurn[]): string {
  return transcript
    .filter((t) => t.role === "caller")
    .map((t) => t.text.trim())
    .filter(Boolean)
    .join("\n");
}

export function wordCount(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

export function clip(text: string, max = 200): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat.length <= max) return flat;
  return `${flat.slice(0, max - 1).trimEnd()}…`;
}
