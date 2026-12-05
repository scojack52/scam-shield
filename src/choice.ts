export type CallerChoice = "connect" | "message" | "hangup";

/**
 * Map a caller's reply onto the three things we offered.
 * "Yes" alone is not enough to connect someone.
 */
export function interpretChoice(text: string): CallerChoice | null {
  const t = text.toLowerCase();
  const connect = /\b(connect|put me through|transfer me|patch me|talk to (them|her|him|the person))\b/.test(t);
  const message = /\b(message|voicemail|tell them|let them know)\b/.test(t);
  const hangup = /\b(goodbye|good bye|never mind|nevermind|hang up|no thanks|forget it)\b/.test(t);

  if (connect && message) {
    if (/\b(don'?t|do not)\b.{0,40}\bconnect/.test(t)) return "message";
    return "connect";
  }
  if (connect) return "connect";
  if (message) return "message";
  if (hangup) return "hangup";
  return null;
}
