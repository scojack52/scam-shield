import path from "node:path";
import { pathToFileURL } from "node:url";
import os from "node:os";
import { createBrain } from "./brain.js";
import { loadConfig } from "./config.js";
import { loadEnvFile } from "./env.js";
import { loadEvalCases } from "./examples.js";
import { Notifier } from "./notify.js";
import { ScreeningService } from "./service.js";
import { renderSummary } from "./summaries.js";
import { Store } from "./store.js";

/**
 * Play two evaluation scripts through the same service the dashboard uses.
 * With XAI_API_KEY set, Grok classifies them. Without it, the offline rules do,
 * and the output says so.
 */
async function main(): Promise<void> {
  loadEnvFile();
  const only = process.argv.slice(2).filter((arg) => !arg.startsWith("-"));
  const cases = loadEvalCases().filter((item) => (only.length ? only.includes(item.id) : item.id === "grandparent_bail" || item.id === "pharmacy_pickup"));
  if (cases.length === 0) {
    console.error("No matching examples. Pass an id from eval/calls.json, or run with no arguments.");
    process.exit(1);
  }

  const config = loadConfig({
    ...process.env,
    DATA_DIR: path.join(os.tmpdir(), `scam-shield-demo-${Date.now()}`),
    CAREGIVER_PHONE: "",
    CAREGIVER_EMAIL: "",
    DASHBOARD_TOKEN: "",
  });
  const store = new Store(config.dataDir);
  const brain = createBrain({ apiKey: config.xaiApiKey, baseUrl: config.xaiBaseUrl, model: config.xaiTextModel });
  const service = new ScreeningService(store, brain, new Notifier(store, config), false);

  console.info(`Classifier: ${brain.name === "grok" ? config.xaiTextModel : "offline rules (no XAI_API_KEY)"}`);
  console.info("");

  for (const item of cases) {
    let view = await service.runScript({ from: item.from, to: "+15555550123", lines: item.script });
    if (view.call.phase === "offering_choice") {
      view = await service.choose(view.call.id, "message");
    }
    if (view.call.phase === "taking_message") {
      view = await service.leaveMessage(view.call.id, "Please call me back when you can.");
    }
    const call = store.getCall(view.call.id);
    if (!call) continue;
    console.info("---");
    console.info(renderSummary(call, config.protectedLabel, "http://127.0.0.1:8787").email);
    console.info("");
  }

  store.close();
}

const invokedDirectly = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (invokedDirectly) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
