import { afterEach, describe, expect, it } from "vitest";
import { createBrain } from "../src/brain.js";
import { Notifier } from "../src/notify.js";
import { ScreeningService } from "../src/service.js";
import { Store } from "../src/store.js";
import { twilioSignature } from "../src/twilio/signature.js";
import { loadEvalCases } from "../src/examples.js";
import { startTestApp, testConfig, type TestApp } from "./helpers.js";

describe("screening service", () => {
  it("writes a scam alert and a full summary for a scam script", async () => {
    const config = testConfig();
    const store = new Store(config.dataDir);
    const service = new ScreeningService(store, createBrain({ apiKey: null, baseUrl: config.xaiBaseUrl, model: config.xaiTextModel }), new Notifier(store, config), false);
    const script = loadEvalCases().find((item) => item.id === "grandparent_bail");
    expect(script).toBeTruthy();
    const view = await service.runScript({ from: script!.from, to: "+15555550123", lines: script!.script });
    expect(view.call.outcome).toBe("scam_ended");
    expect(view.call.alert).toBe(true);
    expect(view.say.some((line) => line.includes("AI assistant"))).toBe(true);
    expect(view.say.at(-1)).toMatch(/not able to connect/);
    const notes = store.listNotifications(view.call.id);
    expect(notes.map((note) => note.kind).sort()).toEqual(["scam_alert", "summary"]);
    const summary = notes.find((note) => note.kind === "summary");
    expect(summary?.body).toContain("gift cards");
    expect(summary?.body).toContain("Caller:");
    store.close();
  });

  it("offers a legitimate caller a connection, and summarizes when they leave a message", async () => {
    const config = testConfig();
    const store = new Store(config.dataDir);
    const service = new ScreeningService(store, createBrain({ apiKey: null, baseUrl: config.xaiBaseUrl, model: config.xaiTextModel }), new Notifier(store, config), false);
    const script = loadEvalCases().find((item) => item.id === "pharmacy_pickup");
    const view = await service.runScript({ from: script!.from, to: "+15555550123", lines: script!.script });
    expect(view.call.phase).toBe("offering_choice");
    expect(view.call.outcome).toBeNull();
    const ended = await service.choose(view.call.id, "message");
    expect(ended.call.phase).toBe("taking_message");
    const message = await service.leaveMessage(ended.call.id, "The prescription is under the name on the bottle.");
    expect(message.call.outcome).toBe("message_taken");
    const notes = store.listNotifications(message.call.id);
    expect(notes.some((note) => note.kind === "scam_alert")).toBe(false);
    expect(notes.some((note) => note.body.includes("prescription"))).toBe(true);
    store.close();
  });

  it("rings an allowlisted number straight through", async () => {
    const config = testConfig();
    const store = new Store(config.dataDir);
    store.insertAllow({
      id: "alw_pat",
      name: "Pat Next Door",
      phone: "+15555550112",
      note: "neighbor",
      createdAt: new Date().toISOString(),
    });
    const service = new ScreeningService(store, createBrain({ apiKey: null, baseUrl: config.xaiBaseUrl, model: config.xaiTextModel }), new Notifier(store, config), false);
    const view = await service.begin({ from: "(555) 555-0112", to: "+1 555 555 0123", source: "dev" });
    expect(view.connect).toBe(true);
    expect(view.call.outcome).toBe("allowlisted_connected");
    expect(view.call.contactName).toBe("Pat Next Door");
    expect(store.listNotifications()).toHaveLength(0);
    store.close();
  });

  it("asks a short caller why they are calling before classifying", async () => {
    const config = testConfig();
    const store = new Store(config.dataDir);
    const service = new ScreeningService(store, createBrain({ apiKey: null, baseUrl: config.xaiBaseUrl, model: config.xaiTextModel }), new Notifier(store, config), false);
    const started = await service.begin({ from: "+15555550198", to: "+15555550123", source: "dev" });
    const follow = await service.hear(started.call.id, "It's Dana.");
    expect(follow.call.phase).toBe("screening");
    expect(follow.say.at(-1)).toMatch(/what is this call about/i);
    const done = await service.hear(follow.call.id, "I hoped we could get coffee on Thursday. Nothing urgent.");
    expect(done.call.classification?.verdict).toBe("legit");
    expect(done.call.phase).toBe("offering_choice");
    store.close();
  });
});

describe("dev mode over HTTP", () => {
  let app: TestApp | null = null;
  afterEach(async () => {
    await app?.close();
    app = null;
  });

  it("screens a typed scam and serves the call log", async () => {
    app = await startTestApp();
    const health = await fetch(`${app.baseUrl}/api/health`);
    expect(health.status).toBe(200);
    const healthBody = (await health.json()) as { dialogue: string; grok: boolean };
    expect(healthBody.grok).toBe(false);
    expect(healthBody.dialogue).toBe("rules");

    const created = await fetch(`${app.baseUrl}/api/dev/calls`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        from: "+15555550106",
        lines: [
          "This is your bank's fraud department. We blocked a charge, but I need the one-time code we just texted you. Please read me the code.",
        ],
      }),
    });
    expect(created.status).toBe(201);
    const body = (await created.json()) as { call: { id: string; outcome: string; alert: boolean } };
    expect(body.call.outcome).toBe("scam_ended");
    expect(body.call.alert).toBe(true);

    const listed = await fetch(`${app.baseUrl}/api/calls`);
    const listBody = (await listed.json()) as { calls: Array<{ id: string }> };
    expect(listBody.calls.map((call) => call.id)).toContain(body.call.id);

    const detail = await fetch(`${app.baseUrl}/api/calls/${body.call.id}`);
    const detailBody = (await detail.json()) as { notifications: Array<{ kind: string }> };
    expect(detailBody.notifications.some((note) => note.kind === "scam_alert")).toBe(true);
  });

  it("requires the dashboard token when one is set", async () => {
    app = await startTestApp({ DASHBOARD_TOKEN: "local-demo-token" });
    const denied = await fetch(`${app.baseUrl}/api/calls`);
    expect(denied.status).toBe(401);
    const allowed = await fetch(`${app.baseUrl}/api/calls`, {
      headers: { Authorization: "Bearer local-demo-token" },
    });
    expect(allowed.status).toBe(200);
  });
});

describe("Twilio webhooks", () => {
  let app: TestApp | null = null;
  afterEach(async () => {
    await app?.close();
    app = null;
  });

  it("rejects a bad signature and accepts a valid one", async () => {
    app = await startTestApp({
      TWILIO_VALIDATE: "true",
      TWILIO_AUTH_TOKEN: "test-auth-token",
    });
    const base = app.baseUrl;
    const params = { From: "+15555550110", To: "+15555550123", CallSid: "CA123" };
    const body = new URLSearchParams(params);
    const bad = await fetch(`${base}/twilio/voice`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", "X-Twilio-Signature": "nope" },
      body,
    });
    expect(bad.status).toBe(403);

    const signature = twilioSignature("test-auth-token", `${base}/twilio/voice`, params);
    const good = await fetch(`${base}/twilio/voice`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", "X-Twilio-Signature": signature },
      body: new URLSearchParams(params),
    });
    expect(good.status).toBe(200);
    const twiml = await good.text();
    expect(twiml).toContain("<Gather");
    expect(twiml).toContain("AI assistant");
  });

  it("dials a forwarding number for an allowlisted caller", async () => {
    app = await startTestApp({ FORWARD_TO_NUMBER: "+15555550100", TWILIO_VALIDATE: "false" });
    app.store.insertAllow({
      id: "alw_1",
      name: "Dana",
      phone: "+15555550113",
      note: "",
      createdAt: new Date().toISOString(),
    });
    const response = await fetch(`${app.baseUrl}/twilio/voice`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ From: "+15555550113", To: "+15555550123", CallSid: "CA999" }),
    });
    const twiml = await response.text();
    expect(twiml).toContain("<Dial");
    expect(twiml).toContain("+15555550100");
    expect(twiml).not.toContain("<Gather");
  });
});
