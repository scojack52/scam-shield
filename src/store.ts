import fs from "node:fs";
import path from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import type {
  AllowlistEntry,
  CallRecord,
  CallSource,
  Classification,
  NotificationRecord,
  Phase,
  TranscriptTurn,
} from "./types.js";

interface CallRow {
  id: string;
  source: CallSource;
  external_id: string | null;
  from_number: string;
  to_number: string;
  contact_name: string | null;
  started_at: string;
  ended_at: string | null;
  phase: Phase;
  outcome: CallRecord["outcome"];
  transcript_json: string;
  classification_json: string | null;
  message: string | null;
  alert: number;
  caller_turns: number;
  summary_sent: number;
  alert_sent: number;
}

export class Store {
  private readonly db: DatabaseSync;

  constructor(dataDir: string) {
    fs.mkdirSync(dataDir, { recursive: true });
    this.db = new DatabaseSync(path.join(dataDir, "scam-shield.sqlite"));
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS allowlist (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        phone TEXT NOT NULL UNIQUE,
        note TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS calls (
        id TEXT PRIMARY KEY,
        source TEXT NOT NULL,
        external_id TEXT,
        from_number TEXT NOT NULL,
        to_number TEXT NOT NULL,
        contact_name TEXT,
        started_at TEXT NOT NULL,
        ended_at TEXT,
        phase TEXT NOT NULL,
        outcome TEXT,
        transcript_json TEXT NOT NULL,
        classification_json TEXT,
        message TEXT,
        alert INTEGER NOT NULL DEFAULT 0,
        caller_turns INTEGER NOT NULL DEFAULT 0,
        summary_sent INTEGER NOT NULL DEFAULT 0,
        alert_sent INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS notifications (
        id TEXT PRIMARY KEY,
        call_id TEXT NOT NULL,
        kind TEXT NOT NULL,
        channel TEXT NOT NULL,
        destination TEXT NOT NULL,
        subject TEXT NOT NULL,
        body TEXT NOT NULL,
        status TEXT NOT NULL,
        error TEXT,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS calls_started ON calls(started_at DESC);
      CREATE INDEX IF NOT EXISTS notifications_call ON notifications(call_id);
    `);
  }

  close(): void {
    this.db.close();
  }

  insertAllow(entry: AllowlistEntry): void {
    this.db
      .prepare(`INSERT INTO allowlist (id, name, phone, note, created_at) VALUES (?, ?, ?, ?, ?)`)
      .run(entry.id, entry.name, entry.phone, entry.note, entry.createdAt);
  }

  listAllow(): AllowlistEntry[] {
    const rows = this.db
      .prepare(`SELECT id, name, phone, note, created_at FROM allowlist ORDER BY name COLLATE NOCASE`)
      .all() as Array<{ id: string; name: string; phone: string; note: string; created_at: string }>;
    return rows.map((row) => ({
      id: row.id,
      name: row.name,
      phone: row.phone,
      note: row.note,
      createdAt: row.created_at,
    }));
  }

  deleteAllow(id: string): boolean {
    const result = this.db.prepare(`DELETE FROM allowlist WHERE id = ?`).run(id);
    return Number(result.changes) > 0;
  }

  findAllowByPhone(phone: string): AllowlistEntry | null {
    const row = this.db
      .prepare(`SELECT id, name, phone, note, created_at FROM allowlist WHERE phone = ?`)
      .get(phone) as { id: string; name: string; phone: string; note: string; created_at: string } | undefined;
    if (!row) return null;
    return { id: row.id, name: row.name, phone: row.phone, note: row.note, createdAt: row.created_at };
  }

  insertCall(call: CallRecord): void {
    this.db
      .prepare(
        `INSERT INTO calls (
          id, source, external_id, from_number, to_number, contact_name, started_at, ended_at,
          phase, outcome, transcript_json, classification_json, message, alert, caller_turns,
          summary_sent, alert_sent
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(...callParams(call));
  }

  updateCall(call: CallRecord): void {
    this.db
      .prepare(
        `UPDATE calls SET
          source = ?, external_id = ?, from_number = ?, to_number = ?, contact_name = ?,
          started_at = ?, ended_at = ?, phase = ?, outcome = ?, transcript_json = ?,
          classification_json = ?, message = ?, alert = ?, caller_turns = ?,
          summary_sent = ?, alert_sent = ?
        WHERE id = ?`,
      )
      .run(
        call.source,
        call.externalId,
        call.fromNumber,
        call.toNumber,
        call.contactName,
        call.startedAt,
        call.endedAt,
        call.phase,
        call.outcome,
        JSON.stringify(call.transcript),
        call.classification ? JSON.stringify(call.classification) : null,
        call.message,
        call.alert ? 1 : 0,
        call.callerTurns,
        call.summarySent ? 1 : 0,
        call.alertSent ? 1 : 0,
        call.id,
      );
  }

  getCall(id: string): CallRecord | null {
    const row = this.db.prepare(`SELECT * FROM calls WHERE id = ?`).get(id) as CallRow | undefined;
    return row ? mapCall(row) : null;
  }

  findCallByExternalId(externalId: string): CallRecord | null {
    const row = this.db.prepare(`SELECT * FROM calls WHERE external_id = ?`).get(externalId) as CallRow | undefined;
    return row ? mapCall(row) : null;
  }

  listCalls(): CallRecord[] {
    const rows = this.db.prepare(`SELECT * FROM calls ORDER BY started_at DESC`).all() as unknown as CallRow[];
    return rows.map(mapCall);
  }

  insertNotification(record: NotificationRecord): void {
    this.db
      .prepare(
        `INSERT INTO notifications (
          id, call_id, kind, channel, destination, subject, body, status, error, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        record.id,
        record.callId,
        record.kind,
        record.channel,
        record.destination,
        record.subject,
        record.body,
        record.status,
        record.error,
        record.createdAt,
      );
  }

  listNotifications(callId?: string): NotificationRecord[] {
    const rows = (
      callId
        ? this.db.prepare(`SELECT * FROM notifications WHERE call_id = ? ORDER BY created_at DESC`).all(callId)
        : this.db.prepare(`SELECT * FROM notifications ORDER BY created_at DESC`).all()
    ) as Array<{
      id: string;
      call_id: string;
      kind: NotificationRecord["kind"];
      channel: NotificationRecord["channel"];
      destination: string;
      subject: string;
      body: string;
      status: NotificationRecord["status"];
      error: string | null;
      created_at: string;
    }>;
    return rows.map((row) => ({
      id: row.id,
      callId: row.call_id,
      kind: row.kind,
      channel: row.channel,
      destination: row.destination,
      subject: row.subject,
      body: row.body,
      status: row.status,
      error: row.error,
      createdAt: row.created_at,
    }));
  }
}

function callParams(call: CallRecord): SQLInputValue[] {
  return [
    call.id,
    call.source,
    call.externalId,
    call.fromNumber,
    call.toNumber,
    call.contactName,
    call.startedAt,
    call.endedAt,
    call.phase,
    call.outcome,
    JSON.stringify(call.transcript),
    call.classification ? JSON.stringify(call.classification) : null,
    call.message,
    call.alert ? 1 : 0,
    call.callerTurns,
    call.summarySent ? 1 : 0,
    call.alertSent ? 1 : 0,
  ];
}

function mapCall(row: CallRow): CallRecord {
  return {
    id: row.id,
    source: row.source,
    externalId: row.external_id,
    fromNumber: row.from_number,
    toNumber: row.to_number,
    contactName: row.contact_name,
    startedAt: row.started_at,
    endedAt: row.ended_at,
    phase: row.phase,
    outcome: row.outcome,
    transcript: JSON.parse(row.transcript_json) as TranscriptTurn[],
    classification: row.classification_json ? (JSON.parse(row.classification_json) as Classification) : null,
    message: row.message,
    alert: row.alert === 1,
    callerTurns: row.caller_turns,
    summarySent: row.summary_sent === 1,
    alertSent: row.alert_sent === 1,
  };
}
