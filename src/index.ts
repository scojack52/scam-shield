import path from "node:path";
import { pathToFileURL } from "node:url";
import { createBrain } from "./brain.js";
import { loadConfig } from "./config.js";
import { loadEnvFile } from "./env.js";
import { createApp, listen } from "./http.js";
import { Notifier } from "./notify.js";
import { ScreeningService } from "./service.js";
import { Store } from "./store.js";

export interface RunningServer {
  port: number;
  close: () => Promise<void>;
}

export async function startFromEnv(env: NodeJS.ProcessEnv = process.env): Promise<RunningServer> {
  const config = loadConfig(env);
  const store = new Store(config.dataDir);
  const brain = createBrain({
    apiKey: config.xaiApiKey,
    baseUrl: config.xaiBaseUrl,
    model: config.xaiTextModel,
  });
  const notifier = new Notifier(store, config);
  const service = new ScreeningService(store, brain, notifier, config.logTranscripts);
  const server = createApp({ config, store, service });
  const port = await listen(server, config);
  return {
    port,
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

function printBanner(port: number, env: NodeJS.ProcessEnv): void {
  const config = loadConfig(env);
  const grok = config.xaiApiKey ? `Grok (${config.xaiTextModel})` : "offline rules (set XAI_API_KEY to use Grok)";
  console.info(`Scam Shield is listening on http://${config.host}:${port}`);
  console.info(`Dialogue and classification: ${grok}`);
  console.info(`Phone screening mode: ${config.screeningMode === "voice" && config.xaiApiKey ? "Grok Voice" : "Twilio speech + text"}`);
  if (!config.dashboardToken && config.host !== "127.0.0.1" && config.host !== "localhost" && config.host !== "::1") {
    console.warn("DASHBOARD_TOKEN is unset while the server is not bound to loopback. The API will refuse requests.");
  }
}

const invokedDirectly = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (invokedDirectly) {
  loadEnvFile();
  startFromEnv()
    .then((running) => printBanner(running.port, process.env))
    .catch((error: unknown) => {
      console.error(error instanceof Error ? error.message : error);
      process.exit(1);
    });
}
