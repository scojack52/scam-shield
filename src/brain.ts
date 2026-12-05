import { createGrokClient, grokClassify, grokNextLine, type GrokClient } from "./grok.js";
import { rulesClassify, scriptedNextLine } from "./rules.js";
import type { ScreenerTurn, TranscriptTurn, Classification } from "./types.js";

export interface ScreeningBrain {
  /** "grok" when an API key is configured, otherwise the offline rules engine. */
  name: "grok" | "rules";
  nextLine(transcript: TranscriptTurn[]): Promise<ScreenerTurn>;
  classify(transcript: TranscriptTurn[]): Promise<Classification>;
}

export function createBrain(options: {
  apiKey: string | null;
  baseUrl: string;
  model: string;
  fetchImpl?: typeof fetch;
  /** Test hook. When set, the Grok client is not built from the network. */
  client?: GrokClient;
}): ScreeningBrain {
  if (!options.apiKey && !options.client) {
    return {
      name: "rules",
      nextLine: async (transcript) => scriptedNextLine(transcript),
      classify: async (transcript) => rulesClassify(transcript),
    };
  }

  const client =
    options.client ??
    createGrokClient({
      apiKey: options.apiKey ?? "",
      baseUrl: options.baseUrl,
      ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
    });

  return {
    name: "grok",
    async nextLine(transcript) {
      try {
        return await grokNextLine(client, transcript, options.model);
      } catch (error) {
        const message = error instanceof Error ? error.message : "screener request failed";
        console.warn(`Grok dialogue failed; using the scripted line. ${message}`);
        return scriptedNextLine(transcript);
      }
    },
    classify(transcript) {
      return grokClassify(client, transcript, options.model);
    },
  };
}
