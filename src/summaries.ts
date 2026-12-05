import { formatPhone } from "./phone.js";
import type { CallRecord, Classification } from "./types.js";

export interface RenderedNotice {
  subject: string;
  sms: string;
  email: string;
}

export function renderSummary(call: CallRecord, protectedLabel: string, dashboardUrl: string): RenderedNotice {
  const verdict = verdictLabel(call);
  const subject = subjectLine(call, verdict);
  const link = dashboardUrl ? `${dashboardUrl.replace(/\/$/, "")}/#/calls/${call.id}` : "";
  const smsCore = `${subject} Outcome: ${outcomeLabel(call.outcome)}.${link ? ` ${link}` : " Open the Scam Shield dashboard for the transcript."}`;
  return {
    subject,
    sms: trimSms(smsCore),
    email: emailBody(call, protectedLabel, verdict, link),
  };
}

export function renderAlert(call: CallRecord, dashboardUrl: string): RenderedNotice {
  const patterns = call.classification?.scamPatterns.length
    ? call.classification.scamPatterns.join(", ")
    : "see the transcript";
  const link = dashboardUrl ? `${dashboardUrl.replace(/\/$/, "")}/#/calls/${call.id}` : "";
  const subject = `Scam Shield alert: likely scam from ${formatPhone(call.fromNumber)}`;
  const sms = trimSms(
    `${subject}. The call was ended and nobody was connected. Patterns: ${patterns}.${link ? ` ${link}` : ""}`,
  );
  const email = [
    subject,
    "",
    "A caller was screened and the call was ended as a likely scam. Nobody was connected.",
    `From: ${formatPhone(call.fromNumber)}`,
    `Patterns: ${patterns}`,
    "",
    "Reasons:",
    ...(call.classification?.reasons.length ? call.classification.reasons.map((r) => `- ${r}`) : ["- See the transcript."]),
    "",
    link ? `Transcript: ${link}` : "Open the Scam Shield dashboard for the full transcript.",
    "",
    "If someone may be in danger, contact local emergency services. This alert is a screening aid, not a legal finding.",
  ].join("\n");
  return { subject, sms, email };
}

function subjectLine(call: CallRecord, verdict: string): string {
  const from = formatPhone(call.fromNumber);
  if (call.classification?.verdict === "likely_scam") return `Scam Shield: likely scam from ${from}`;
  if (call.classification?.urgentReview) return `Scam Shield: review now, call from ${from}`;
  if (call.classification?.verdict === "legit") return `Scam Shield: screened call from ${from}`;
  return `Scam Shield: ${verdict.toLowerCase()} call from ${from}`;
}

function emailBody(call: CallRecord, protectedLabel: string, verdict: string, link: string): string {
  const lines = [
    `Scam Shield screened a call for ${protectedLabel}.`,
    "",
    `Verdict: ${verdict}`,
    `Confidence: ${percent(call.classification)}`,
    `When: ${call.startedAt}`,
    `From: ${formatPhone(call.fromNumber)}`,
    `Outcome: ${outcomeLabel(call.outcome)}`,
    `Patterns: ${call.classification?.scamPatterns.join(", ") || "none"}`,
    "",
    "Reasons:",
    ...(call.classification?.reasons.length
      ? call.classification.reasons.map((r) => `- ${r}`)
      : ["- No classifier reasons were recorded."]),
  ];
  if (call.classification?.callerName || call.classification?.purpose) lines.push("");
  if (call.classification?.callerName) lines.push(`Name they gave: ${call.classification.callerName}`);
  if (call.classification?.purpose) lines.push(`Purpose they gave: ${call.classification.purpose}`);
  if (call.message) lines.push("", `Message left: ${call.message}`);
  lines.push("", "Transcript:", ...transcriptLines(call), "");
  if (link) lines.push(`Dashboard: ${link}`, "");
  lines.push("This is a screening aid, not a determination that a crime occurred. If someone may be in danger, contact local emergency services.");
  return lines.join("\n");
}

function transcriptLines(call: CallRecord): string[] {
  if (call.transcript.length === 0) return ["(empty)"];
  return call.transcript.map((turn) => {
    const who = turn.role === "caller" ? "Caller" : turn.role === "screener" ? "Screener" : "Note";
    return `${who}: ${turn.text}`;
  });
}

function verdictLabel(call: CallRecord): string {
  const verdict = call.classification?.verdict;
  if (verdict === "likely_scam") return "Likely scam";
  if (verdict === "legit") return "Likely legitimate";
  if (verdict === "unclear") return "Unclear";
  if (call.outcome === "allowlisted_connected") return "Allowlisted";
  return "Unscreened";
}

export function outcomeLabel(outcome: CallRecord["outcome"]): string {
  switch (outcome) {
    case "allowlisted_connected":
      return "Allowlisted, connected without screening";
    case "connected":
      return "Connected";
    case "message_taken":
      return "Message taken, not connected";
    case "scam_ended":
      return "Ended without connecting";
    case "caller_hung_up":
      return "Caller hung up";
    case "incomplete":
      return "Incomplete";
    default:
      return "In progress";
  }
}

function percent(classification: Classification | null): string {
  if (!classification) return "n/a";
  return `${Math.round(classification.confidence * 100)}%`;
}

function trimSms(text: string): string {
  if (text.length <= 320) return text;
  return `${text.slice(0, 317)}...`;
}
