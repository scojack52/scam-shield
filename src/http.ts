import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocketServer, type WebSocket } from "ws";
import type { Config } from "./config.js";
import { effectiveScreeningMode, grokConfigured } from "./config.js";
import { loadEvalCases } from "./examples.js";
import { AppError, type ScreeningService } from "./service.js";
import type { Store } from "./store.js";
import { validTwilioSignature } from "./twilio/signature.js";
import { gatherTwiml, inboundTwiml } from "./twilio/handlers.js";
import { CallBridge, connectGrokVoice } from "./voice/bridge.js";
import { normalizePhone } from "./phone.js";
import { randomUUID } from "node:crypto";

const PUBLIC_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../public");

interface Deps {
  config: Config;
  store: Store;
  service: ScreeningService;
}

export function createApp(deps: Deps): Server {
  const server = createServer((req, res) => {
    void handle(deps, req, res).catch((error: unknown) => {
      const status = error instanceof AppError ? error.status : 500;
      const message = error instanceof Error ? error.message : "Internal error";
      if (status === 500) console.error(message);
      sendJson(res, status, { error: status === 500 ? "Internal error" : message });
    });
  });

  const sockets = new WebSocketServer({ noServer: true });
  server.on("upgrade", (req, socket, head) => {
    const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
    if (url.pathname !== "/twilio/media") {
      socket.destroy();
      return;
    }
    sockets.handleUpgrade(req, socket, head, (ws) => {
      attachMediaSocket(deps, ws);
    });
  });

  return server;
}

export function listen(server: Server, config: Config): Promise<number> {
  return new Promise((resolve) => {
    server.listen(config.port, config.host, () => {
      const address = server.address();
      const port = address && typeof address === "object" ? address.port : config.port;
      resolve(port);
    });
  });
}

async function handle(deps: Deps, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
  const pathName = url.pathname;

  if (pathName.startsWith("/twilio/")) {
    await handleTwilio(deps, req, res, url);
    return;
  }

  if (req.method === "GET" && (pathName === "/" || pathName === "/index.html")) {
    return sendFile(res, path.join(PUBLIC_DIR, "index.html"), "text/html; charset=utf-8");
  }
  if (req.method === "GET" && pathName === "/app.js") {
    return sendFile(res, path.join(PUBLIC_DIR, "app.js"), "text/javascript; charset=utf-8");
  }
  if (req.method === "GET" && pathName === "/styles.css") {
    return sendFile(res, path.join(PUBLIC_DIR, "styles.css"), "text/css; charset=utf-8");
  }

  if (req.method === "GET" && pathName === "/api/health") {
    sendJson(res, 200, healthBody(deps.config));
    return;
  }

  if (!authorized(deps.config, req)) {
    sendJson(res, 401, { error: "A dashboard token is required" });
    return;
  }
  if (lockedDown(deps.config)) {
    sendJson(res, 403, { error: "Set DASHBOARD_TOKEN before binding this server beyond localhost" });
    return;
  }

  if (req.method === "GET" && pathName === "/api/calls") {
    sendJson(res, 200, { calls: deps.store.listCalls() });
    return;
  }
  const callMatch = pathName.match(/^\/api\/calls\/([^/]+)$/);
  if (req.method === "GET" && callMatch?.[1]) {
    const call = deps.store.getCall(decodeURIComponent(callMatch[1]));
    if (!call) throw new AppError("Call not found", 404);
    sendJson(res, 200, { call, notifications: deps.store.listNotifications(call.id) });
    return;
  }
  if (req.method === "GET" && pathName === "/api/notifications") {
    sendJson(res, 200, { notifications: deps.store.listNotifications() });
    return;
  }
  if (req.method === "GET" && pathName === "/api/allowlist") {
    sendJson(res, 200, { allowlist: deps.store.listAllow() });
    return;
  }
  if (req.method === "POST" && pathName === "/api/allowlist") {
    const body = await readJson(req);
    const name = stringField(body.name);
    const phone = normalizePhone(stringField(body.phone) ?? "");
    const note = stringField(body.note) ?? "";
    if (!name || !phone) throw new AppError("A name and a valid phone number are required", 400);
    if (deps.store.findAllowByPhone(phone)) throw new AppError("That number is already on the allowlist", 409);
    const entry = { id: `alw_${randomUUID()}`, name, phone, note, createdAt: new Date().toISOString() };
    deps.store.insertAllow(entry);
    sendJson(res, 201, { entry });
    return;
  }
  const allowMatch = pathName.match(/^\/api\/allowlist\/([^/]+)$/);
  if (req.method === "DELETE" && allowMatch?.[1]) {
    const removed = deps.store.deleteAllow(decodeURIComponent(allowMatch[1]));
    if (!removed) throw new AppError("Allowlist entry not found", 404);
    sendJson(res, 200, { ok: true });
    return;
  }
  if (req.method === "GET" && pathName === "/api/examples") {
    sendJson(res, 200, { examples: loadEvalCases() });
    return;
  }
  if (req.method === "POST" && pathName === "/api/dev/calls") {
    const body = await readJson(req);
    const lines = stringList(body.lines);
    if (lines && lines.length > 0) {
      const view = await deps.service.runScript({
        from: stringField(body.from) ?? "",
        to: stringField(body.to) ?? deps.config.twilioFromNumber ?? "+15555550123",
        lines,
      });
      sendJson(res, 201, view);
      return;
    }
    const view = await deps.service.begin({
      from: stringField(body.from) ?? "",
      to: stringField(body.to) ?? deps.config.twilioFromNumber ?? "+15555550123",
      source: "dev",
    });
    sendJson(res, 201, view);
    return;
  }
  const sayMatch = pathName.match(/^\/api\/dev\/calls\/([^/]+)\/(say|choice|message|hangup)$/);
  if (req.method === "POST" && sayMatch?.[1] && sayMatch[2]) {
    const id = decodeURIComponent(sayMatch[1]);
    const action = sayMatch[2];
    const body = action === "hangup" ? {} : await readJson(req);
    const view =
      action === "say"
        ? await deps.service.hear(id, stringField(body.text) ?? "")
        : action === "choice"
          ? await deps.service.choose(id, parseChoice(body.choice))
          : action === "message"
            ? await deps.service.leaveMessage(id, stringField(body.text) ?? "")
            : await deps.service.hangup(id);
    sendJson(res, 200, view);
    return;
  }

  sendJson(res, 404, { error: "Not found" });
}

async function handleTwilio(deps: Deps, req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
  if (req.method !== "POST") {
    sendJson(res, 405, { error: "Method not allowed" });
    return;
  }
  const params = await readForm(req);
  if (deps.config.twilioValidate) {
    if (!deps.config.twilioAuthToken) {
      sendText(res, 403, "Twilio auth token is not configured", "text/plain");
      return;
    }
    const signature = header(req, "x-twilio-signature");
    const fullUrl = `${deps.config.publicBaseUrl}${url.pathname}`;
    if (!validTwilioSignature(deps.config.twilioAuthToken, fullUrl, params, signature)) {
      sendText(res, 403, "Invalid Twilio signature", "text/plain");
      return;
    }
  }

  if (url.pathname === "/twilio/voice") {
    const twiml = await inboundTwiml(deps.service, deps.config, {
      from: params.From ?? "",
      to: params.To ?? "",
      callSid: params.CallSid ?? "",
      speechResult: "",
    });
    sendText(res, 200, twiml, "text/xml; charset=utf-8");
    return;
  }
  if (url.pathname === "/twilio/gather") {
    const twiml = await gatherTwiml(deps.service, deps.config, {
      from: params.From ?? "",
      to: params.To ?? "",
      callSid: params.CallSid ?? "",
      speechResult: params.SpeechResult ?? "",
    });
    sendText(res, 200, twiml, "text/xml; charset=utf-8");
    return;
  }
  if (url.pathname === "/twilio/status") {
    const sid = params.CallSid;
    const status = (params.CallStatus ?? "").toLowerCase();
    if (sid && (status === "completed" || status === "busy" || status === "no-answer" || status === "canceled" || status === "failed")) {
      await deps.service.markExternalEnded(sid);
    }
    sendText(res, 204, "", "text/plain");
    return;
  }
  sendJson(res, 404, { error: "Not found" });
}

function attachMediaSocket(deps: Deps, socket: WebSocket): void {
  const bridge = new CallBridge(socket, deps.service, deps.config, () => connectGrokVoice(deps.config));
  socket.on("message", (data) => {
    void bridge.handleTwilio(data.toString()).catch((error: unknown) => {
      console.warn(`Media stream error: ${error instanceof Error ? error.message : "unknown error"}`);
    });
  });
  socket.on("close", () => bridge.close());
}

function healthBody(config: Config) {
  return {
    ok: true,
    authRequired: Boolean(config.dashboardToken),
    locked: lockedDown(config),
    grok: grokConfigured(config),
    dialogue: grokConfigured(config) ? "grok" : "rules",
    screeningMode: effectiveScreeningMode(config),
    textModel: config.xaiTextModel,
    voiceModel: config.xaiVoiceModel,
    protectedLabel: config.protectedLabel,
    notifications: {
      sms: Boolean(config.caregiverPhone && config.twilioAccountSid && config.twilioAuthToken && config.twilioFromNumber),
      email: Boolean(config.caregiverEmail && config.smtpHost && config.smtpFrom),
      outbox: true,
    },
  };
}

function authorized(config: Config, req: IncomingMessage): boolean {
  if (!config.dashboardToken) return true;
  const headerValue = header(req, "authorization") ?? "";
  const token = headerValue.startsWith("Bearer ") ? headerValue.slice("Bearer ".length) : "";
  return safeEqual(token, config.dashboardToken);
}

function lockedDown(config: Config): boolean {
  if (config.dashboardToken) return false;
  return !isLoopback(config.host);
}

function isLoopback(host: string): boolean {
  return host === "127.0.0.1" || host === "localhost" || host === "::1";
}

function safeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function header(req: IncomingMessage, name: string): string | undefined {
  const value = req.headers[name];
  return Array.isArray(value) ? value[0] : value;
}

function parseChoice(value: unknown): "connect" | "message" | "hangup" {
  if (value === "connect" || value === "message" || value === "hangup") return value;
  throw new AppError("choice must be connect, message, or hangup", 400);
}

function stringField(value: unknown): string | null {
  return typeof value === "string" ? value.trim() : null;
}

function stringList(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  if (!value.every((item) => typeof item === "string")) return null;
  return value.map((item) => item.trim()).filter(Boolean);
}

function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  return readBody(req).then((raw) => {
    if (!raw) return {};
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new AppError("Expected JSON", 400);
    }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new AppError("Expected a JSON object", 400);
    }
    return parsed as Record<string, unknown>;
  });
}

function readForm(req: IncomingMessage): Promise<Record<string, string>> {
  return readBody(req).then((raw) => {
    const params = new URLSearchParams(raw);
    const result: Record<string, string> = {};
    for (const [key, value] of params.entries()) result[key] = value;
    return result;
  });
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > 1_000_000) {
        reject(new AppError("Request body is too large", 413));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  sendText(res, status, JSON.stringify(body), "application/json; charset=utf-8");
}

function sendText(res: ServerResponse, status: number, body: string, type: string): void {
  res.writeHead(status, {
    "Content-Type": type,
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Cache-Control": "no-store",
  });
  res.end(body);
}

function sendFile(res: ServerResponse, file: string, type: string): void {
  if (!fs.existsSync(file)) {
    sendJson(res, 404, { error: "Not found" });
    return;
  }
  res.writeHead(200, {
    "Content-Type": type,
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Cache-Control": "no-store",
  });
  fs.createReadStream(file).pipe(res);
}
