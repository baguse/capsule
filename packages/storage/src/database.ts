import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { drizzle, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { eq, asc, desc } from "drizzle-orm";
import {
  createId,
  type CapsuleEvent,
  type ProjectRecord,
  type ReplayMode,
  type ReplayOutcome,
  type ReplayRunRecord,
  type ReplaySummary,
  type SessionRecord,
  type SessionStatus
} from "@capsule/core";
import * as schema from "./schema.js";
import { BlobStore } from "./blob-store.js";

const INIT_SQL = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  root_path TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  status TEXT NOT NULL,
  started_at TEXT NOT NULL,
  completed_at TEXT,
  event_count INTEGER NOT NULL DEFAULT 0,
  metadata TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  sequence INTEGER NOT NULL,
  timestamp TEXT NOT NULL,
  relative_time_ms REAL NOT NULL,
  type TEXT NOT NULL,
  source TEXT NOT NULL,
  parent_event_id TEXT,
  correlation_id TEXT,
  payload TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_events_session_id ON events(session_id);
CREATE INDEX IF NOT EXISTS idx_events_sequence ON events(session_id, sequence);
CREATE INDEX IF NOT EXISTS idx_events_type ON events(type);
CREATE INDEX IF NOT EXISTS idx_events_correlation_id ON events(correlation_id);
CREATE INDEX IF NOT EXISTS idx_events_parent_event_id ON events(parent_event_id);

CREATE TABLE IF NOT EXISTS blobs (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  content_type TEXT NOT NULL,
  size INTEGER NOT NULL,
  checksum TEXT NOT NULL,
  storage_path TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_blobs_session_id ON blobs(session_id);

CREATE TABLE IF NOT EXISTS replay_runs (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  status TEXT NOT NULL,
  mode TEXT NOT NULL,
  started_at TEXT NOT NULL,
  completed_at TEXT,
  summary TEXT NOT NULL,
  configuration TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS replay_events (
  id TEXT PRIMARY KEY,
  replay_run_id TEXT NOT NULL REFERENCES replay_runs(id) ON DELETE CASCADE,
  original_event_id TEXT,
  sequence INTEGER NOT NULL,
  outcome TEXT NOT NULL,
  details TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_replay_events_run_id ON replay_events(replay_run_id);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
`;

export interface StoredBlobRecord {
  id: string;
  sessionId: string;
  contentType: string;
  size: number;
  checksum: string;
  storagePath: string;
  createdAt: string;
}

export interface StoredReplayEvent {
  id: string;
  replayRunId: string;
  originalEventId?: string;
  sequence: number;
  outcome: ReplayOutcome;
  details: Record<string, unknown>;
  createdAt: string;
}

export class CapsuleDatabase {
  readonly sqlite: Database.Database;
  readonly db: BetterSQLite3Database<typeof schema>;
  readonly blobs: BlobStore;
  readonly dataDir: string;

  constructor(dataDir: string) {
    this.dataDir = dataDir;
    fs.mkdirSync(dataDir, { recursive: true });
    const dbPath = path.join(dataDir, "capsule.db");
    this.sqlite = new Database(dbPath);
    this.sqlite.exec(INIT_SQL);
    this.db = drizzle(this.sqlite, { schema });
    this.blobs = new BlobStore(path.join(dataDir, "blobs"));
  }

  close(): void {
    this.sqlite.close();
  }

  upsertProject(input: { id?: string; name: string; rootPath: string }): ProjectRecord {
    const existing = this.db
      .select()
      .from(schema.projects)
      .where(eq(schema.projects.rootPath, input.rootPath))
      .get();

    const now = new Date().toISOString();
    if (existing) {
      this.db
        .update(schema.projects)
        .set({ name: input.name, updatedAt: now })
        .where(eq(schema.projects.id, existing.id))
        .run();
      return {
        id: existing.id,
        name: input.name,
        rootPath: existing.rootPath,
        createdAt: existing.createdAt,
        updatedAt: now
      };
    }

    const record: ProjectRecord = {
      id: input.id ?? createId("proj"),
      name: input.name,
      rootPath: input.rootPath,
      createdAt: now,
      updatedAt: now
    };
    this.db.insert(schema.projects).values(record).run();
    return record;
  }

  getProject(id: string): ProjectRecord | undefined {
    return this.db.select().from(schema.projects).where(eq(schema.projects.id, id)).get();
  }

  listProjects(): ProjectRecord[] {
    return this.db.select().from(schema.projects).orderBy(desc(schema.projects.updatedAt)).all();
  }

  createSession(input: {
    id?: string;
    projectId: string;
    name: string;
    status?: SessionStatus;
    startedAt?: string;
    metadata?: Record<string, unknown>;
  }): SessionRecord {
    const now = new Date().toISOString();
    const record: SessionRecord = {
      id: input.id ?? createId("sess"),
      projectId: input.projectId,
      name: input.name,
      status: input.status ?? "RECORDING",
      startedAt: input.startedAt ?? now,
      eventCount: 0,
      metadata: input.metadata ?? {},
      createdAt: now
    };
    this.db
      .insert(schema.sessions)
      .values({
        id: record.id,
        projectId: record.projectId,
        name: record.name,
        status: record.status,
        startedAt: record.startedAt,
        completedAt: null,
        eventCount: 0,
        metadata: JSON.stringify(record.metadata),
        createdAt: record.createdAt
      })
      .run();
    return record;
  }

  updateSessionStatus(
    sessionId: string,
    status: SessionStatus,
    completedAt?: string,
    eventCount?: number
  ): void {
    const patch: Partial<typeof schema.sessions.$inferInsert> = { status };
    if (completedAt !== undefined) {
      patch.completedAt = completedAt;
    }
    if (eventCount !== undefined) {
      patch.eventCount = eventCount;
    }
    this.db.update(schema.sessions).set(patch).where(eq(schema.sessions.id, sessionId)).run();
  }

  getSession(sessionId: string): SessionRecord | undefined {
    const row = this.db
      .select()
      .from(schema.sessions)
      .where(eq(schema.sessions.id, sessionId))
      .get();
    if (!row) return undefined;
    return {
      id: row.id,
      projectId: row.projectId,
      name: row.name,
      status: row.status as SessionStatus,
      startedAt: row.startedAt,
      completedAt: row.completedAt ?? undefined,
      eventCount: row.eventCount,
      metadata: JSON.parse(row.metadata) as Record<string, unknown>,
      createdAt: row.createdAt
    };
  }

  getLatestSession(): SessionRecord | undefined {
    const row = this.db
      .select()
      .from(schema.sessions)
      .orderBy(desc(schema.sessions.createdAt))
      .limit(1)
      .get();
    if (!row) return undefined;
    return {
      id: row.id,
      projectId: row.projectId,
      name: row.name,
      status: row.status as SessionStatus,
      startedAt: row.startedAt,
      completedAt: row.completedAt ?? undefined,
      eventCount: row.eventCount,
      metadata: JSON.parse(row.metadata) as Record<string, unknown>,
      createdAt: row.createdAt
    };
  }

  listSessions(): SessionRecord[] {
    const rows = this.db
      .select()
      .from(schema.sessions)
      .orderBy(desc(schema.sessions.createdAt))
      .all();
    return rows.map((row) => ({
      id: row.id,
      projectId: row.projectId,
      name: row.name,
      status: row.status as SessionStatus,
      startedAt: row.startedAt,
      completedAt: row.completedAt ?? undefined,
      eventCount: row.eventCount,
      metadata: JSON.parse(row.metadata) as Record<string, unknown>,
      createdAt: row.createdAt
    }));
  }

  appendEvent(event: CapsuleEvent): void {
    const now = new Date().toISOString();
    const tx = this.sqlite.transaction(() => {
      this.db
        .insert(schema.events)
        .values({
          id: event.id,
          sessionId: event.sessionId,
          sequence: event.sequence,
          timestamp: event.timestamp,
          relativeTimeMs: event.relativeTimeMs,
          type: event.type,
          source: event.source,
          parentEventId: event.parentEventId ?? null,
          correlationId: event.correlationId ?? null,
          payload: JSON.stringify({
            redaction: event.redaction,
            data: event.data
          }),
          createdAt: now
        })
        .run();

      this.sqlite
        .prepare("UPDATE sessions SET event_count = event_count + 1 WHERE id = ?")
        .run(event.sessionId);
    });
    tx();
  }

  getSessionEvents(sessionId: string): CapsuleEvent[] {
    const rows = this.db
      .select()
      .from(schema.events)
      .where(eq(schema.events.sessionId, sessionId))
      .orderBy(asc(schema.events.sequence))
      .all();

    return rows.map((row) => {
      const parsed = JSON.parse(row.payload) as {
        redaction: CapsuleEvent["redaction"];
        data: CapsuleEvent["data"];
      };
      return {
        id: row.id,
        sessionId: row.sessionId,
        sequence: row.sequence,
        timestamp: row.timestamp,
        relativeTimeMs: row.relativeTimeMs,
        type: row.type as CapsuleEvent["type"],
        source: row.source,
        parentEventId: row.parentEventId ?? undefined,
        correlationId: row.correlationId ?? undefined,
        redaction: parsed.redaction,
        data: parsed.data
      };
    });
  }

  storeBlob(sessionId: string, contentType: string, data: Buffer, explicitId?: string): StoredBlobRecord {
    const { checksum, size, storagePath } = this.blobs.put(data);
    const record: StoredBlobRecord = {
      id: explicitId ?? createId("blob"),
      sessionId,
      contentType,
      size,
      checksum,
      storagePath,
      createdAt: new Date().toISOString()
    };
    this.db.insert(schema.blobs).values(record).run();
    return record;
  }

  listSessionBlobs(sessionId: string): StoredBlobRecord[] {
    return this.db
      .select()
      .from(schema.blobs)
      .where(eq(schema.blobs.sessionId, sessionId))
      .all();
  }

  getBlob(blobId: string): { record: StoredBlobRecord; data: Buffer } | undefined {
    const record = this.db
      .select()
      .from(schema.blobs)
      .where(eq(schema.blobs.id, blobId))
      .get();
    if (!record) return undefined;
    const data = this.blobs.get(record.storagePath, record.checksum);
    return { record, data };
  }

  createReplayRun(input: {
    id?: string;
    sessionId: string;
    mode: ReplayMode;
    configuration: Record<string, unknown>;
  }): ReplayRunRecord {
    const now = new Date().toISOString();
    const emptySummary: ReplaySummary = {
      totalRecorded: 0,
      matched: 0,
      mismatched: 0,
      missing: 0,
      unexpected: 0,
      skipped: 0,
      unsupported: 0,
      errors: 0
    };
    const record: ReplayRunRecord = {
      id: input.id ?? createId("rpl"),
      sessionId: input.sessionId,
      status: "RUNNING",
      mode: input.mode,
      startedAt: now,
      summary: emptySummary,
      configuration: input.configuration
    };
    this.db
      .insert(schema.replayRuns)
      .values({
        id: record.id,
        sessionId: record.sessionId,
        status: record.status,
        mode: record.mode,
        startedAt: record.startedAt,
        completedAt: null,
        summary: JSON.stringify(record.summary),
        configuration: JSON.stringify(record.configuration)
      })
      .run();
    return record;
  }

  completeReplayRun(
    replayRunId: string,
    status: "COMPLETED" | "FAILED" | "CANCELLED",
    summary: ReplaySummary
  ): void {
    this.db
      .update(schema.replayRuns)
      .set({
        status,
        completedAt: new Date().toISOString(),
        summary: JSON.stringify(summary)
      })
      .where(eq(schema.replayRuns.id, replayRunId))
      .run();
  }

  appendReplayEvent(input: {
    replayRunId: string;
    originalEventId?: string;
    sequence: number;
    outcome: ReplayOutcome;
    details: Record<string, unknown>;
  }): void {
    this.db
      .insert(schema.replayEvents)
      .values({
        id: createId("revt"),
        replayRunId: input.replayRunId,
        originalEventId: input.originalEventId ?? null,
        sequence: input.sequence,
        outcome: input.outcome,
        details: JSON.stringify(input.details),
        createdAt: new Date().toISOString()
      })
      .run();
  }

  getReplayRun(replayRunId: string): ReplayRunRecord | undefined {
    const row = this.db
      .select()
      .from(schema.replayRuns)
      .where(eq(schema.replayRuns.id, replayRunId))
      .get();
    if (!row) return undefined;
    return {
      id: row.id,
      sessionId: row.sessionId,
      status: row.status as ReplayRunRecord["status"],
      mode: row.mode as ReplayMode,
      startedAt: row.startedAt,
      completedAt: row.completedAt ?? undefined,
      summary: JSON.parse(row.summary) as ReplaySummary,
      configuration: JSON.parse(row.configuration) as Record<string, unknown>
    };
  }

  getReplayEvents(replayRunId: string): StoredReplayEvent[] {
    const rows = this.db
      .select()
      .from(schema.replayEvents)
      .where(eq(schema.replayEvents.replayRunId, replayRunId))
      .orderBy(asc(schema.replayEvents.sequence))
      .all();
    return rows.map((row) => ({
      id: row.id,
      replayRunId: row.replayRunId,
      originalEventId: row.originalEventId ?? undefined,
      sequence: row.sequence,
      outcome: row.outcome as ReplayOutcome,
      details: JSON.parse(row.details) as Record<string, unknown>,
      createdAt: row.createdAt
    }));
  }

  deleteSession(sessionId: string): void {
    this.db.delete(schema.sessions).where(eq(schema.sessions.id, sessionId)).run();
    this.pruneOrphanedBlobs();
  }

  /**
   * Marks any sessions left in RECORDING/STOPPING/FINALIZING from a previous
   * crashed process as RECOVERABLE and reconciles their persisted event_count.
   */
  recoverIncompleteSessions(): SessionRecord[] {
    const incomplete = this.listSessions().filter(
      (s) => s.status === "RECORDING" || s.status === "STOPPING" || s.status === "FINALIZING"
    );

    const recovered: SessionRecord[] = [];
    for (const session of incomplete) {
      const events = this.getSessionEvents(session.id);
      this.updateSessionStatus(session.id, "RECOVERABLE", undefined, events.length);
      const updated = this.getSession(session.id);
      if (updated) recovered.push(updated);
    }
    return recovered;
  }

  /**
   * Removes blob files on disk that are no longer referenced by any row in `blobs`.
   */
  pruneOrphanedBlobs(): number {
    const referenced = new Set(
      this.db
        .select({ storagePath: schema.blobs.storagePath })
        .from(schema.blobs)
        .all()
        .map((r) => r.storagePath)
    );

    let removed = 0;
    if (!fs.existsSync(this.blobs.baseDir)) return 0;
    for (const entry of fs.readdirSync(this.blobs.baseDir)) {
      if (!entry.endsWith(".bin")) continue;
      if (!referenced.has(entry)) {
        fs.rmSync(path.join(this.blobs.baseDir, entry), { force: true });
        removed++;
      }
    }
    return removed;
  }
}
