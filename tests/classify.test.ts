import { describe, expect, it } from "vitest";
import { DISCLOSURE } from "../src/phrases.js";
import { classificationSystemPrompt, screenerSystemPrompt } from "../src/prompts.js";
import { SCAM_PATTERNS } from "../src/patterns.js";
import { rulesClassify } from "../src/rules.js";
import { applyPolicy } from "../src/safety.js";
import { grokClassify, parseClassification, type ChatRequest, type GrokClient } from "../src/grok.js";
import { loadEvalCases } from "../src/examples.js";
import type { Classification, TranscriptTurn } from "../src/types.js";

function caller(text: string): TranscriptTurn[] {
  return [{ role: "caller", text, at: "2026-01-01T00:00:00.000Z" }];
}

describe("offline rules and the evaluation set", () => {
  const cases = loadEvalCases();

  it("covers scam, legitimate, and unclear examples", () => {
    expect(cases.filter((item) => item.expectedVerdict === "likely_scam").length).toBeGreaterThanOrEqual(8);
    expect(cases.filter((item) => item.expectedVerdict === "legit").length).toBeGreaterThanOrEqual(4);
    expect(cases.filter((item) => item.expectedVerdict === "unclear").length).toBeGreaterThanOrEqual(3);
  });

  it.each(cases.map((item) => [item.id, item] as const))("%s", (_id, item) => {
    const transcript = item.script.map((text) => ({ role: "caller" as const, text, at: "2026-01-01T00:00:00.000Z" }));
    const result = rulesClassify(transcript);
    expect(result.verdict).toBe(item.expectedVerdict);
    expect(new Set(result.scamPatterns)).toEqual(new Set(item.expectedPatterns));
    expect(result.urgentReview).toBe(item.expectedUrgentReview);
  });

  it("does not score the screener's own disclosure", () => {
    const result = rulesClassify([{ role: "screener", text: DISCLOSURE, at: "2026-01-01T00:00:00.000Z" }]);
    expect(result.verdict).not.toBe("likely_scam");
    expect(result.scamPatterns).toEqual([]);
  });
});

describe("safety policy", () => {
  it("overrides a legit model verdict when the caller asks for gift cards", () => {
    const model: Classification = {
      verdict: "legit",
      confidence: 0.2,
      scamPatterns: [],
      reasons: ["The caller was polite."],
      callerName: "Sam",
      purpose: "a payment",
      urgentReview: false,
      safetyOverride: false,
    };
    const result = applyPolicy(model, caller("Please buy four gift cards and read me the codes."));
    expect(result.verdict).toBe("likely_scam");
    expect(result.safetyOverride).toBe(true);
    expect(result.scamPatterns).toContain("gift_card_payment");
  });

  it("does not connect an unverified family emergency the model called legitimate", () => {
    const model: Classification = {
      verdict: "legit",
      confidence: 0.7,
      scamPatterns: [],
      reasons: ["They sound worried."],
      callerName: null,
      purpose: "hospital",
      urgentReview: false,
      safetyOverride: false,
    };
    const result = applyPolicy(
      model,
      caller("Your grandson is in the hospital after a fall. Please come to the main desk."),
    );
    expect(result.verdict).toBe("unclear");
    expect(result.urgentReview).toBe(true);
    expect(result.safetyOverride).toBe(true);
    expect(result.scamPatterns).toContain("family_emergency_unverified");
  });
});

describe("Grok classification", () => {
  it("sends the transcript and the scam taxonomy, then parses the JSON", async () => {
    const requests: ChatRequest[] = [];
    const client: GrokClient = {
      async complete(request) {
        requests.push(request);
        return JSON.stringify({
          verdict: "likely_scam",
          confidence: 0.93,
          scam_patterns: ["irs"],
          reasons: ["The caller threatened arrest and demanded gift cards."],
          caller_name: "Officer Grant",
          purpose: "Back taxes, paid with gift cards",
          urgent_review: false,
        });
      },
    };
    const transcript = caller("This is the IRS. There is a warrant. Buy gift cards.");
    const result = await grokClassify(client, transcript, "grok-4.7");
    expect(requests).toHaveLength(1);
    const request = requests[0];
    expect(request?.model).toBe("grok-4.7");
    expect(request?.responseFormat.json_schema.name).toBe("call_classification");
    expect(request?.messages[1]?.content).toContain("gift cards");
    expect(request?.messages[0]?.content).toContain("grandparent_emergency");
    expect(result.verdict).toBe("likely_scam");
    expect(result.callerName).toBe("Officer Grant");
    expect(result.safetyOverride).toBe(false);
  });

  it("fails closed when Grok returns something that is not a verdict", async () => {
    const client: GrokClient = { async complete() { return "not json at all"; } };
    const result = await grokClassify(client, caller("Hello there, just calling to chat."), "grok-4.7");
    expect(result.verdict).toBe("unclear");
    expect(result.safetyOverride).toBe(true);
    expect(result.reasons[0]).toMatch(/not connected/);
  });

  it("still blocks a payment demand if the model says the call is legitimate", async () => {
    const client: GrokClient = {
      async complete() {
        return JSON.stringify({
          verdict: "legit",
          confidence: 88,
          scam_patterns: [],
          reasons: ["Friendly tone."],
          caller_name: "",
          purpose: "",
          urgent_review: false,
        });
      },
    };
    const result = await grokClassify(client, caller("Wire the money by bitcoin tonight."), "grok-4.7");
    expect(result.verdict).toBe("likely_scam");
    expect(result.safetyOverride).toBe(true);
    expect(result.confidence).toBeGreaterThan(0.8);
    expect(result.scamPatterns).toContain("wire_or_crypto");
  });

  it("rejects a verdict outside the enum", () => {
    expect(parseClassification('{"verdict":"scam","confidence":1,"scam_patterns":[],"reasons":[],"caller_name":"","purpose":"","urgent_review":false}')).toBeNull();
  });
});

describe("prompts", () => {
  it("teaches Grok every pattern and forbids confirming identity", () => {
    const prompt = classificationSystemPrompt();
    for (const pattern of SCAM_PATTERNS) expect(prompt).toContain(pattern.id);
    expect(prompt).toContain("family_emergency_unverified");
    const screener = screenerSystemPrompt();
    expect(screener).toMatch(/Never confirm or deny/);
    expect(screener).toMatch(/Never repeat a code/);
  });
});
