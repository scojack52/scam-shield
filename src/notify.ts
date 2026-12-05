import { randomUUID } from "node:crypto";
import nodemailer from "nodemailer";
import type { Config } from "./config.js";
import { renderAlert, renderSummary } from "./summaries.js";
import type { Store } from "./store.js";
import type { CallRecord, NotificationChannel, NotificationKind, NotificationStatus } from "./types.js";

export class Notifier {
  constructor(
    private readonly store: Store,
    private readonly config: Config,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  /** Summary for every finished screened call, plus a short alert when it was a likely scam. */
  async notify(call: CallRecord, kind: "summary" | "scam"): Promise<void> {
    if (kind === "summary") {
      if (call.summarySent) return;
      const rendered = renderSummary(call, this.config.protectedLabel, this.config.publicBaseUrl);
      await this.deliver(call, "summary", rendered.subject, rendered.sms, rendered.email);
      return;
    }
    if (call.alertSent) return;
    const rendered = renderAlert(call, this.config.publicBaseUrl);
    await this.deliver(call, "scam_alert", rendered.subject, rendered.sms, rendered.email);
  }

  private async deliver(
    call: CallRecord,
    kind: NotificationKind,
    subject: string,
    sms: string,
    email: string,
  ): Promise<void> {
    this.log(call.id, kind, "outbox", "dashboard", subject, email, "logged", null);

    if (this.config.caregiverPhone && this.config.twilioAccountSid && this.config.twilioAuthToken && this.config.twilioFromNumber) {
      try {
        await sendSms(this.fetchImpl, {
          accountSid: this.config.twilioAccountSid,
          authToken: this.config.twilioAuthToken,
          from: this.config.twilioFromNumber,
          to: this.config.caregiverPhone,
          body: sms,
        });
        this.log(call.id, kind, "sms", this.config.caregiverPhone, subject, sms, "sent", null);
      } catch (error) {
        this.log(call.id, kind, "sms", this.config.caregiverPhone, subject, sms, "failed", errorText(error));
      }
    } else if (this.config.caregiverPhone) {
      this.log(call.id, kind, "sms", this.config.caregiverPhone, subject, sms, "skipped", "Twilio SMS is not configured");
    }

    if (this.config.caregiverEmail && this.config.smtpHost && this.config.smtpFrom) {
      try {
        await sendEmail({
          host: this.config.smtpHost,
          port: this.config.smtpPort,
          user: this.config.smtpUser,
          pass: this.config.smtpPass,
          from: this.config.smtpFrom,
          to: this.config.caregiverEmail,
          subject,
          text: email,
        });
        this.log(call.id, kind, "email", this.config.caregiverEmail, subject, email, "sent", null);
      } catch (error) {
        this.log(call.id, kind, "email", this.config.caregiverEmail, subject, email, "failed", errorText(error));
      }
    } else if (this.config.caregiverEmail) {
      this.log(call.id, kind, "email", this.config.caregiverEmail, subject, email, "skipped", "SMTP is not configured");
    }
  }

  private log(
    callId: string,
    kind: NotificationKind,
    channel: NotificationChannel,
    destination: string,
    subject: string,
    body: string,
    status: NotificationStatus,
    error: string | null,
  ): void {
    this.store.insertNotification({
      id: `ntf_${randomUUID()}`,
      callId,
      kind,
      channel,
      destination,
      subject,
      body,
      status,
      error,
      createdAt: new Date().toISOString(),
    });
  }
}

export async function sendSms(
  fetchImpl: typeof fetch,
  input: { accountSid: string; authToken: string; from: string; to: string; body: string },
): Promise<void> {
  const url = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(input.accountSid)}/Messages.json`;
  const response = await fetchImpl(url, {
    method: "POST",
    headers: {
      Authorization: `Basic ${Buffer.from(`${input.accountSid}:${input.authToken}`).toString("base64")}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({ To: input.to, From: input.from, Body: input.body }),
  });
  if (!response.ok) {
    const detail = (await response.text()).slice(0, 300);
    throw new Error(`Twilio SMS failed (${response.status}): ${detail}`);
  }
}

export async function sendEmail(input: {
  host: string;
  port: number;
  user: string | null;
  pass: string | null;
  from: string;
  to: string;
  subject: string;
  text: string;
}): Promise<void> {
  const transport = nodemailer.createTransport({
    host: input.host,
    port: input.port,
    secure: input.port === 465,
    auth: input.user ? { user: input.user, pass: input.pass ?? "" } : undefined,
  });
  await transport.sendMail({
    from: input.from,
    to: input.to,
    subject: input.subject,
    text: input.text,
  });
}

export async function redirectCall(input: {
  fetchImpl?: typeof fetch;
  accountSid: string;
  authToken: string;
  callSid: string;
  twiml: string;
}): Promise<void> {
  const fetchImpl = input.fetchImpl ?? fetch;
  const url = `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(input.accountSid)}/Calls/${encodeURIComponent(input.callSid)}.json`;
  const response = await fetchImpl(url, {
    method: "POST",
    headers: {
      Authorization: `Basic ${Buffer.from(`${input.accountSid}:${input.authToken}`).toString("base64")}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams({ Twiml: input.twiml }),
  });
  if (!response.ok) {
    const detail = (await response.text()).slice(0, 300);
    throw new Error(`Twilio call update failed (${response.status}): ${detail}`);
  }
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : "Unknown notification error";
}
