import { randomUUID } from "node:crypto";
import type { ScreeningBrain } from "./brain.js";
import { interpretChoice, type CallerChoice } from "./choice.js";
import {
  addCallerTurn,
  addScreenerTurn,
  applyAllowlist,
  applyChoice,
  applyClassification,
  applyMessage,
  forceEnd,
  markReady,
  recordCaller,
  repeatChoice,
  startCall,
} from "./machine.js";
import { failClosed } from "./safety.js";
import type { Notifier } from "./notify.js";
import { normalizePhone } from "./phone.js";
import type { Store } from "./store.js";
import type { CallRecord, CallSource, ScreenState, TranscriptTurn } from "./types.js";

export class AppError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export interface CallView {
  call: CallRecord;
  /** Screener lines added during this step, in order. What Twilio should say. */
  say: string[];
  done: boolean;
  connect: boolean;
}

export class ScreeningService {
  constructor(
    private readonly store: Store,
    private readonly brain: ScreeningBrain,
    private readonly notifier: Notifier,
    private readonly logTranscripts: boolean,
  ) {}

  async begin(input: { from: string; to: string; source: CallSource; externalId?: string | null }): Promise<CallView> {
    const fromNumber = normalizePhone(input.from) ?? input.from.trim();
    const toNumber = normalizePhone(input.to) ?? input.to.trim();
    if (!fromNumber || !toNumber) throw new AppError("A from number and a to number are required", 400);

    let state = startCall({ fromNumber, toNumber });
    const normalized = normalizePhone(fromNumber);
    const known = normalized ? this.store.findAllowByPhone(normalized) : null;
    state = applyAllowlist(state, { allowed: Boolean(known), name: known?.name ?? null });

    const call = this.persistNew(state, input.source, input.externalId ?? null);
    this.maybeLog(call);
    return viewOf(call, linesAfter(0, state), false);
  }

  async hear(callId: string, text: string): Promise<CallView> {
    const call = this.require(callId);
    let state = toState(call);
    const before = state.transcript.length;

    if (state.phase === "offering_choice") {
      state = recordCaller(state, text);
      const choice = interpretChoice(text);
      if (!choice) {
        state = repeatChoice(state);
        return this.saveView(call, state, before);
      }
      state = applyChoice(state, choice);
      return this.finishView(call, state, before);
    }

    if (state.phase === "taking_message") {
      state = applyMessage(state, text);
      return this.finishView(call, state, before);
    }

    if (state.phase !== "screening") {
      throw new AppError(`This call is not accepting speech (${state.phase})`, 409);
    }

    state = addCallerTurn(state, text);
    if (state.effect.type === "classify") {
      return this.classifyFrom(call, state, before);
    }

    const line = await this.brain.nextLine(state.transcript);
    if (line.readyToClassify) {
      if (line.say) state = addScreenerTurn(state, line.say);
      state = markReady(state);
      return this.classifyFrom(call, state, before);
    }
    state = addScreenerTurn(state, line.say);
    return this.saveView(call, state, before);
  }

  async choose(callId: string, choice: CallerChoice): Promise<CallView> {
    const call = this.require(callId);
    const state = toState(call);
    if (state.phase !== "offering_choice") throw new AppError("This call is not waiting for a choice", 409);
    const before = state.transcript.length;
    return this.finishView(call, applyChoice(state, choice), before);
  }

  async leaveMessage(callId: string, text: string): Promise<CallView> {
    const call = this.require(callId);
    const state = toState(call);
    if (state.phase !== "taking_message") throw new AppError("This call is not taking a message", 409);
    const before = state.transcript.length;
    return this.finishView(call, applyMessage(state, text), before);
  }

  /**
   * Run a whole caller script. Stops when the call is no longer collecting a screening answer,
   * so a legitimate call pauses on the connect-or-message question.
   */
  async runScript(input: { from: string; to: string; lines: string[] }): Promise<CallView> {
    let current = await this.begin({ from: input.from, to: input.to, source: "dev" });
    const said = [...current.say];
    for (const line of input.lines) {
      if (current.call.phase !== "screening") break;
      current = await this.hear(current.call.id, line);
      said.push(...current.say);
    }
    return { ...current, say: said };
  }

  /**
   * Record a caller utterance from the Grok Voice bridge without asking the
   * text model for the next line. The voice model is already speaking.
   * Returns a view when local policy ends the interview early (a code was read,
   * or the turn limit was hit).
   */
  async noteVoiceCaller(callId: string, text: string): Promise<CallView | null> {
    if (!text.trim()) return null;
    const call = this.require(callId);
    const state = toState(call);
    if (state.phase !== "screening") return null;
    const before = state.transcript.length;
    const next = addCallerTurn(state, text);
    if (next.effect.type === "classify") return this.classifyFrom(call, next, before);
    return this.saveView(call, next, before);
  }

  /** Record what Grok Voice actually said, skipping lines the state machine already stored. */
  async noteVoiceScreener(callId: string, text: string): Promise<void> {
    const cleaned = text.trim();
    if (!cleaned) return;
    const call = this.require(callId);
    const state = toState(call);
    if (state.phase !== "screening") return;
    const lastScreener = [...state.transcript].reverse().find((turn) => turn.role === "screener");
    if (lastScreener?.text === cleaned) return;
    this.write(call, addScreenerTurn(state, cleaned));
  }

  /** The voice model called finish_screening. Classify and let policy speak. */
  async completeFromVoice(callId: string): Promise<CallView> {
    const call = this.require(callId);
    const state = toState(call);
    const before = state.transcript.length;
    if (state.phase === "ended") return viewOf(call, [], false);
    if (state.phase !== "screening" && state.phase !== "awaiting_classification") {
      return viewOf(call, [], false);
    }
    const ready = state.phase === "screening" ? markReady(state) : state;
    return this.classifyFrom(call, ready, before);
  }

  async hangup(callId: string): Promise<CallView> {
    const call = this.require(callId);
    let state = toState(call);
    const before = state.transcript.length;
    if (state.phase === "ended") return viewOf(call, [], true);

    if (state.phase === "screening" && state.callerTurns > 0) {
      state = markReady(state);
      const classified = await this.classifyState(state);
      if (classified.phase === "ended") return this.finishView(call, classified, before);
      state = forceEnd(classified, "caller_hung_up");
      return this.finishView(call, state, before);
    }

    state = forceEnd(state, state.callerTurns > 0 ? "caller_hung_up" : "incomplete");
    return this.finishView(call, state, before);
  }

  findByExternalId(externalId: string): CallRecord | null {
    return this.store.findCallByExternalId(externalId);
  }

  async markExternalEnded(externalId: string): Promise<void> {
    const call = this.store.findCallByExternalId(externalId);
    if (!call || call.endedAt) return;
    call.endedAt = new Date().toISOString();
    if (call.phase !== "ended") {
      call.phase = "ended";
      call.outcome ??= "incomplete";
    }
    this.store.updateCall(call);
  }

  private async classifyFrom(call: CallRecord, state: ScreenState, before: number): Promise<CallView> {
    const classified = await this.classifyState(state);
    return this.finishView(call, classified, before);
  }

  private async classifyState(state: ScreenState): Promise<ScreenState> {
    let classification;
    try {
      classification = await this.brain.classify(state.transcript);
    } catch (error) {
      const message = error instanceof Error ? error.message : "classification failed";
      classification = failClosed(`The classifier did not return a usable verdict, so the call was not connected. ${message}`);
    }
    return applyClassification(state, classification);
  }

  private async finishView(call: CallRecord, state: ScreenState, before: number): Promise<CallView> {
    const saved = this.write(call, state);
    await this.dispatch(saved, state.effect.type);
    const fresh = this.store.getCall(saved.id) ?? saved;
    this.maybeLog(fresh);
    return viewOf(fresh, linesAfter(before, state), state.effect.type === "connect_call");
  }

  private saveView(call: CallRecord, state: ScreenState, before: number): CallView {
    const saved = this.write(call, state);
    this.maybeLog(saved);
    return viewOf(saved, linesAfter(before, state), false);
  }

  private async dispatch(call: CallRecord, effect: ScreenState["effect"]["type"]): Promise<void> {
    if (effect === "notify_scam") {
      await this.notifier.notify(call, "summary");
      await this.notifier.notify(call, "scam");
      const fresh = this.store.getCall(call.id);
      if (fresh) {
        fresh.summarySent = true;
        fresh.alertSent = true;
        this.store.updateCall(fresh);
      }
      return;
    }
    if (effect === "notify_summary") {
      await this.notifier.notify(call, "summary");
      const fresh = this.store.getCall(call.id);
      if (fresh) {
        fresh.summarySent = true;
        this.store.updateCall(fresh);
      }
    }
  }

  private persistNew(state: ScreenState, source: CallSource, externalId: string | null): CallRecord {
    const now = new Date().toISOString();
    const call: CallRecord = {
      id: `call_${randomUUID()}`,
      source,
      externalId,
      fromNumber: state.fromNumber,
      toNumber: state.toNumber,
      contactName: state.contactName,
      startedAt: now,
      endedAt: state.phase === "ended" ? now : null,
      phase: state.phase,
      outcome: state.outcome,
      transcript: state.transcript,
      classification: state.classification,
      message: state.message,
      alert: state.alert,
      callerTurns: state.callerTurns,
      summarySent: false,
      alertSent: false,
    };
    this.store.insertCall(call);
    return call;
  }

  private write(existing: CallRecord, state: ScreenState): CallRecord {
    const call: CallRecord = {
      ...existing,
      contactName: state.contactName,
      phase: state.phase,
      outcome: state.outcome,
      transcript: state.transcript,
      classification: state.classification,
      message: state.message,
      alert: state.alert,
      callerTurns: state.callerTurns,
      endedAt: state.phase === "ended" ? existing.endedAt ?? new Date().toISOString() : existing.endedAt,
    };
    this.store.updateCall(call);
    return call;
  }

  private require(id: string): CallRecord {
    const call = this.store.getCall(id);
    if (!call) throw new AppError("Call not found", 404);
    return call;
  }

  private maybeLog(call: CallRecord): void {
    const verdict = call.classification?.verdict ?? call.outcome ?? call.phase;
    console.info(`call ${call.id} ${call.phase} ${verdict}`);
    if (this.logTranscripts) {
      for (const turn of call.transcript) console.info(`  ${turn.role}: ${turn.text}`);
    }
  }
}

function toState(call: CallRecord): ScreenState {
  return {
    phase: call.phase,
    fromNumber: call.fromNumber,
    toNumber: call.toNumber,
    contactName: call.contactName,
    transcript: call.transcript.map((t) => ({ ...t })),
    callerTurns: call.callerTurns,
    classification: call.classification ? { ...call.classification, scamPatterns: [...call.classification.scamPatterns], reasons: [...call.classification.reasons] } : null,
    message: call.message,
    outcome: call.outcome,
    alert: call.alert,
    pendingSay: null,
    effect: { type: "none" },
  };
}

function linesAfter(before: number, state: ScreenState): string[] {
  return state.transcript.slice(before).filter((t): t is TranscriptTurn => t.role === "screener").map((t) => t.text);
}

function viewOf(call: CallRecord, say: string[], connectFromEffect: boolean): CallView {
  return {
    call,
    say,
    done: call.phase === "ended",
    connect: connectFromEffect || call.outcome === "connected" || call.outcome === "allowlisted_connected",
  };
}
