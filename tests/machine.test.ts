import { describe, expect, it } from "vitest";
import { interpretChoice } from "../src/choice.js";
import {
  addCallerTurn,
  applyAllowlist,
  applyChoice,
  applyClassification,
  applyMessage,
  markReady,
  startCall,
} from "../src/machine.js";
import { DISCLOSURE, SCAM_CLOSE } from "../src/phrases.js";
import type { Classification } from "../src/types.js";

function classification(verdict: Classification["verdict"], urgent = false): Classification {
  return {
    verdict,
    confidence: 0.8,
    scamPatterns: verdict === "likely_scam" ? ["gift_card_payment"] : [],
    reasons: ["test"],
    callerName: "Sam",
    purpose: "a test call",
    urgentReview: urgent,
    safetyOverride: false,
  };
}

describe("call flow", () => {
  it("connects an allowlisted caller without screening or a disclosure", () => {
    const started = startCall({ fromNumber: "+15555550112", toNumber: "+15555550123" });
    const next = applyAllowlist(started, { allowed: true, name: "Pat" });
    expect(next.outcome).toBe("allowlisted_connected");
    expect(next.effect.type).toBe("connect_call");
    expect(next.transcript.some((turn) => turn.text === DISCLOSURE)).toBe(false);
    expect(next.alert).toBe(false);
  });

  it("opens unknown callers with an AI disclosure", () => {
    const started = startCall({ fromNumber: "+15555550198", toNumber: "+15555550123" });
    const next = applyAllowlist(started, { allowed: false, name: null });
    expect(next.phase).toBe("screening");
    expect(next.transcript[0]?.text).toContain("AI assistant");
    expect(next.transcript[0]?.text).toContain("caregiver");
  });

  it("ends a likely scam without offering a connection, and flags an alert", () => {
    let state = applyAllowlist(startCall({ fromNumber: "+15555550198", toNumber: "+15555550123" }), {
      allowed: false,
      name: null,
    });
    state = addCallerTurn(state, "I need you to buy gift cards for bail and not tell anyone.");
    state = markReady(state.phase === "screening" ? state : { ...state, phase: "awaiting_classification", effect: { type: "classify" } });
    if (state.phase !== "awaiting_classification") {
      state = { ...state, phase: "awaiting_classification", effect: { type: "classify" } };
    }
    const ended = applyClassification(state, classification("likely_scam"));
    expect(ended.outcome).toBe("scam_ended");
    expect(ended.alert).toBe(true);
    expect(ended.effect.type).toBe("notify_scam");
    expect(ended.transcript.at(-1)?.text).toBe(SCAM_CLOSE);
    expect(ended.phase).toBe("ended");
  });

  it("lets a legitimate caller choose a connection or a message", () => {
    let state = applyAllowlist(startCall({ fromNumber: "+15555550110", toNumber: "+15555550123" }), {
      allowed: false,
      name: null,
    });
    state = addCallerTurn(state, "Hello, this is River Street Pharmacy calling about a prescription pickup today.");
    state = markReady(state);
    state = applyClassification(state, classification("legit"));
    expect(state.phase).toBe("offering_choice");
    expect(state.outcome).toBeNull();
    const connected = applyChoice(state, "connect");
    expect(connected.outcome).toBe("connected");
    expect(connected.effect.type).toBe("notify_summary");
    expect(connected.alert).toBe(false);
  });

  it("turns an unclear call into a message and does not connect it", () => {
    let state = applyAllowlist(startCall({ fromNumber: "+15555550115", toNumber: "+15555550123" }), {
      allowed: false,
      name: null,
    });
    state = addCallerTurn(state, "I need to speak with them about an important personal matter right now.");
    state = markReady(state);
    state = applyClassification(state, classification("unclear"));
    expect(state.phase).toBe("taking_message");
    const ended = applyMessage(state, "Please have them call the office back.");
    expect(ended.outcome).toBe("message_taken");
    expect(ended.message).toBe("Please have them call the office back.");
    expect(ended.alert).toBe(false);
  });

  it("classifies immediately when the caller starts dictating a code", () => {
    let state = applyAllowlist(startCall({ fromNumber: "+15555550198", toNumber: "+15555550123" }), {
      allowed: false,
      name: null,
    });
    state = addCallerTurn(state, "The one-time code is 44821.");
    expect(state.effect.type).toBe("classify");
    expect(state.transcript.some((turn) => turn.text.includes("won't repeat"))).toBe(true);
  });
});

describe("caller choices", () => {
  it("does not treat a bare yes as permission to connect", () => {
    expect(interpretChoice("Yes")).toBeNull();
    expect(interpretChoice("Please connect me")).toBe("connect");
    expect(interpretChoice("I'll leave a message")).toBe("message");
    expect(interpretChoice("Don't connect me, just take a message")).toBe("message");
    expect(interpretChoice("Never mind, goodbye")).toBe("hangup");
  });
});
