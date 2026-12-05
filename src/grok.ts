import {
  CLASSIFICATION_SCHEMA,
  SCREENER_SCHEMA,
  classificationSystemPrompt,
  formatTranscript,
  screenerSystemPrompt,
} from "./prompts.js";
import { applyPolicy, clampConfidence, failClosed } from "./safety.js";
import type { Classification, ScreenerTurn, TranscriptTurn } from "./types.js";

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface ChatRequest {
  model: string;
  messages: ChatMessage[];
  responseFormat: { type: "json_schema"; json_schema: { name: string; strict: boolean; schema: object } };
}

/** The only thing tests need to fake. */
export interface GrokClient {
  complete(request: ChatRequest): Promise<string>;
}

export function createGrokClient(options: {
  apiKey: string;
  baseUrl: string;
  fetchImpl?: typeof fetch;
}): GrokClient {
  const fetchImpl = options.fetchImpl ?? fetch;
  const base = options.baseUrl.replace(/\/$/, "");
  return {
    async complete(request: ChatRequest): Promise<string> {
      const response = await fetchImpl(`${base}/chat/completions`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${options.apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: request.model,
          messages: request.messages,
          response_format: request.responseFormat,
        }),
      });
      const raw = await response.text();
      if (!response.ok) {
        throw new Error(`Grok request failed (${response.status}): ${raw.slice(0, 400)}`);
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(raw);
      } catch {
        throw new Error("Grok returned a non-JSON HTTP body");
      }
      const content = readContent(parsed);
      if (!content) throw new Error("Grok returned an empty message");
      return content;
    },
  };
}

export async function grokClassify(
  client: GrokClient,
  transcript: TranscriptTurn[],
  model: string,
): Promise<Classification> {
  const request: ChatRequest = {
    model,
    messages: [
      { role: "system", content: classificationSystemPrompt() },
      {
        role: "user",
        content: `Classify this screened call.\n\n${formatTranscript(transcript) || "(no transcript)"}`,
      },
    ],
    responseFormat: {
      type: "json_schema",
      json_schema: { name: "call_classification", strict: true, schema: CLASSIFICATION_SCHEMA },
    },
  };

  let raw: string;
  try {
    raw = await client.complete(request);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Grok classification failed";
    return failClosed(`The classifier did not return a usable verdict, so the call was not connected. ${message}`);
  }

  const parsed = parseClassification(raw);
  if (!parsed) {
    return failClosed("The classifier did not return a usable verdict, so the call was not connected.");
  }
  return applyPolicy(parsed, transcript);
}

export async function grokNextLine(
  client: GrokClient,
  transcript: TranscriptTurn[],
  model: string,
): Promise<ScreenerTurn> {
  const request: ChatRequest = {
    model,
    messages: [
      { role: "system", content: screenerSystemPrompt() },
      { role: "user", content: `Conversation so far:\n\n${formatTranscript(transcript)}\n\nWhat do you say next?` },
    ],
    responseFormat: {
      type: "json_schema",
      json_schema: { name: "screener_turn", strict: true, schema: SCREENER_SCHEMA },
    },
  };
  const raw = await client.complete(request);
  const parsed = parseScreenerTurn(raw);
  if (!parsed) throw new Error("Grok returned an unusable screener turn");
  return parsed;
}

export function parseClassification(raw: string): Classification | null {
  const value = parseJson(raw);
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  const verdict = record.verdict;
  if (verdict !== "legit" && verdict !== "unclear" && verdict !== "likely_scam") return null;
  const reasons = stringList(record.reasons);
  const patterns = stringList(record.scam_patterns);
  if (!reasons || !patterns) return null;
  return {
    verdict,
    confidence: clampConfidence(typeof record.confidence === "number" ? record.confidence : 0),
    scamPatterns: patterns,
    reasons,
    callerName: emptyToNull(record.caller_name),
    purpose: emptyToNull(record.purpose),
    urgentReview: record.urgent_review === true,
    safetyOverride: false,
  };
}

export function parseScreenerTurn(raw: string): ScreenerTurn | null {
  const value = parseJson(raw);
  if (!value || typeof value !== "object") return null;
  const record = value as Record<string, unknown>;
  if (typeof record.say !== "string" || typeof record.ready_to_classify !== "boolean") return null;
  return { say: record.say.trim(), readyToClassify: record.ready_to_classify };
}

function parseJson(raw: string): unknown {
  const trimmed = raw.trim().replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    return null;
  }
}

function stringList(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  if (!value.every((item) => typeof item === "string")) return null;
  return value.map((item) => item.trim()).filter(Boolean);
}

function emptyToNull(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function readContent(payload: unknown): string | null {
  if (!payload || typeof payload !== "object") return null;
  const choices = (payload as { choices?: unknown }).choices;
  if (!Array.isArray(choices) || !choices[0] || typeof choices[0] !== "object") return null;
  const message = (choices[0] as { message?: unknown }).message;
  if (!message || typeof message !== "object") return null;
  const content = (message as { content?: unknown }).content;
  return typeof content === "string" ? content : null;
}
