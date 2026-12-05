import os from "node:os";
import path from "node:path";
import { createBrain } from "../src/brain.js";
import { loadConfig, type Config } from "../src/config.js";
import { createApp, listen } from "../src/http.js";
import { Notifier } from "../src/notify.js";
import { ScreeningService } from "../src/service.js";
import { Store } from "../src/store.js";
import type { Server } from "node:http";

export function testConfig(overrides: NodeJS.ProcessEnv = {}): Config {
  return loadConfig({
    HOST: "127.0.0.1",
    PORT: "0",
    DATA_DIR: path.join(os.tmpdir(), `scam-shield-${Date.now()}-${Math.random().toString(16).slice(2)}`),
    PUBLIC_BASE_URL: "http://127.0.0.1:8787",
    DASHBOARD_TOKEN: "",
    PROTECTED_LABEL: "your person",
    FORWARD_TO_NUMBER: "",
    XAI_API_KEY: "",
    XAI_BASE_URL: "https://api.x.ai/v1",
    XAI_TEXT_MODEL: "grok-4.7",
    SCREENING_MODE: "gather",
    CAREGIVER_PHONE: "",
    CAREGIVER_EMAIL: "",
    TWILIO_ACCOUNT_SID: "",
    TWILIO_AUTH_TOKEN: "",
    TWILIO_FROM_NUMBER: "",
    TWILIO_VALIDATE: "false",
    SMTP_HOST: "",
    LOG_TRANSCRIPTS: "false",
    ...overrides,
  });
}

export interface TestApp {
  baseUrl: string;
  config: Config;
  store: Store;
  service: ScreeningService;
  close: () => Promise<void>;
}

export async function startTestApp(overrides: NodeJS.ProcessEnv = {}): Promise<TestApp> {
  const config = testConfig(overrides);
  const store = new Store(config.dataDir);
  const brain = createBrain({ apiKey: null, baseUrl: config.xaiBaseUrl, model: config.xaiTextModel });
  const service = new ScreeningService(store, brain, new Notifier(store, config), false);
  const server: Server = createApp({ config, store, service });
  const port = await listen(server, config);
  config.publicBaseUrl = `http://127.0.0.1:${port}`;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    config,
    store,
    service,
    close: () =>
      new Promise((resolve, reject) => {
        server.close((error) => {
          store.close();
          if (error) reject(error);
          else resolve();
        });
      }),
  };
}
