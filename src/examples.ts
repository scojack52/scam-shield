import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { EvalCase, Verdict } from "./types.js";

const VERDICTS: readonly Verdict[] = ["legit", "unclear", "likely_scam"];

/** eval/calls.json, whether we are running from src/ via tsx or from dist/. */
export function evalCasesPath(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(here, "../eval/calls.json"),
    path.resolve(here, "../../eval/calls.json"),
    path.resolve(process.cwd(), "eval/calls.json"),
  ];
  const found = candidates.find((candidate) => fs.existsSync(candidate));
  if (!found) throw new Error("Could not find eval/calls.json");
  return found;
}

export function loadEvalCases(file = evalCasesPath()): EvalCase[] {
  const raw: unknown = JSON.parse(fs.readFileSync(file, "utf8"));
  if (!Array.isArray(raw)) throw new Error("eval/calls.json must be an array");
  return raw.map((item, index) => parseCase(item, index));
}

function parseCase(item: unknown, index: number): EvalCase {
  if (!item || typeof item !== "object") throw new Error(`Eval case ${index} is not an object`);
  const record = item as Record<string, unknown>;
  const id = requiredString(record.id, `case ${index} id`);
  const title = requiredString(record.title, `${id} title`);
  const expectedVerdict = record.expectedVerdict;
  if (!isVerdict(expectedVerdict)) throw new Error(`${id} has a bad expectedVerdict`);
  if (!Array.isArray(record.expectedPatterns) || !record.expectedPatterns.every((p) => typeof p === "string")) {
    throw new Error(`${id} expectedPatterns must be a string array`);
  }
  if (typeof record.expectedUrgentReview !== "boolean") throw new Error(`${id} expectedUrgentReview must be boolean`);
  const from = requiredString(record.from, `${id} from`);
  if (!Array.isArray(record.script) || record.script.length === 0 || !record.script.every((line) => typeof line === "string")) {
    throw new Error(`${id} script must be a non-empty string array`);
  }
  return {
    id,
    title,
    expectedVerdict,
    expectedPatterns: record.expectedPatterns,
    expectedUrgentReview: record.expectedUrgentReview,
    from,
    script: record.script,
  };
}

function requiredString(value: unknown, label: string): string {
  if (typeof value !== "string" || !value.trim()) throw new Error(`${label} is required`);
  return value;
}

function isVerdict(value: unknown): value is Verdict {
  return typeof value === "string" && (VERDICTS as readonly string[]).includes(value);
}
