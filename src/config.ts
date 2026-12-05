import path from "node:path";

export interface Config {
  host: string;
  port: number;
  dataDir: string;
  publicBaseUrl: string;
  dashboardToken: string | null;
  protectedLabel: string;
  forwardToNumber: string | null;
  xaiApiKey: string | null;
  xaiBaseUrl: string;
  xaiTextModel: string;
  xaiVoiceModel: string;
  xaiVoice: string;
  screeningMode: "voice" | "gather";
  caregiverPhone: string | null;
  caregiverEmail: string | null;
  twilioAccountSid: string | null;
  twilioAuthToken: string | null;
  twilioFromNumber: string | null;
  twilioValidate: boolean;
  preserveCallerId: boolean;
  smtpHost: string | null;
  smtpPort: number;
  smtpUser: string | null;
  smtpPass: string | null;
  smtpFrom: string | null;
  logTranscripts: boolean;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const port = Number(env.PORT ?? "8787");
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error("PORT must be an integer between 0 and 65535");
  }
  return {
    host: env.HOST?.trim() || "127.0.0.1",
    port,
    dataDir: path.resolve(env.DATA_DIR?.trim() || path.join(process.cwd(), "data")),
    publicBaseUrl: (env.PUBLIC_BASE_URL?.trim() || `http://127.0.0.1:${port}`).replace(/\/$/, ""),
    dashboardToken: blank(env.DASHBOARD_TOKEN),
    protectedLabel: env.PROTECTED_LABEL?.trim() || "your person",
    forwardToNumber: blank(env.FORWARD_TO_NUMBER),
    xaiApiKey: blank(env.XAI_API_KEY),
    xaiBaseUrl: env.XAI_BASE_URL?.trim() || "https://api.x.ai/v1",
    xaiTextModel: env.XAI_TEXT_MODEL?.trim() || "grok-4.7",
    xaiVoiceModel: env.XAI_VOICE_MODEL?.trim() || "grok-voice-latest",
    xaiVoice: env.XAI_VOICE?.trim() || "eve",
    screeningMode: env.SCREENING_MODE === "gather" ? "gather" : "voice",
    caregiverPhone: blank(env.CAREGIVER_PHONE),
    caregiverEmail: blank(env.CAREGIVER_EMAIL),
    twilioAccountSid: blank(env.TWILIO_ACCOUNT_SID),
    twilioAuthToken: blank(env.TWILIO_AUTH_TOKEN),
    twilioFromNumber: blank(env.TWILIO_FROM_NUMBER),
    twilioValidate: env.TWILIO_VALIDATE !== "false",
    preserveCallerId: env.PRESERVE_CALLER_ID === "true",
    smtpHost: blank(env.SMTP_HOST),
    smtpPort: Number(env.SMTP_PORT ?? "587") || 587,
    smtpUser: blank(env.SMTP_USER),
    smtpPass: blank(env.SMTP_PASS),
    smtpFrom: blank(env.SMTP_FROM),
    logTranscripts: env.LOG_TRANSCRIPTS === "true",
  };
}

export function grokConfigured(config: Config): boolean {
  return Boolean(config.xaiApiKey);
}

export function effectiveScreeningMode(config: Config): "voice" | "gather" {
  if (config.screeningMode === "voice" && config.xaiApiKey) return "voice";
  return "gather";
}

function blank(value: string | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}
