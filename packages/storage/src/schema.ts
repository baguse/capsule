import { sqliteTable, text, integer, real, index } from "drizzle-orm/sqlite-core";

export const projects = sqliteTable("projects", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  rootPath: text("root_path").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull()
});

export const sessions = sqliteTable("sessions", {
  id: text("id").primaryKey(),
  projectId: text("project_id")
    .notNull()
    .references(() => projects.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  status: text("status").notNull(),
  startedAt: text("started_at").notNull(),
  completedAt: text("completed_at"),
  eventCount: integer("event_count").notNull().default(0),
  metadata: text("metadata").notNull().default("{}"),
  createdAt: text("created_at").notNull()
});

export const events = sqliteTable(
  "events",
  {
    id: text("id").primaryKey(),
    sessionId: text("session_id")
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    sequence: integer("sequence").notNull(),
    timestamp: text("timestamp").notNull(),
    relativeTimeMs: real("relative_time_ms").notNull(),
    type: text("type").notNull(),
    source: text("source").notNull(),
    parentEventId: text("parent_event_id"),
    correlationId: text("correlation_id"),
    payload: text("payload").notNull(),
    createdAt: text("created_at").notNull()
  },
  (table) => [
    index("idx_events_session_id").on(table.sessionId),
    index("idx_events_sequence").on(table.sessionId, table.sequence),
    index("idx_events_type").on(table.type),
    index("idx_events_correlation_id").on(table.correlationId),
    index("idx_events_parent_event_id").on(table.parentEventId)
  ]
);

export const blobs = sqliteTable(
  "blobs",
  {
    id: text("id").primaryKey(),
    sessionId: text("session_id")
      .notNull()
      .references(() => sessions.id, { onDelete: "cascade" }),
    contentType: text("content_type").notNull(),
    size: integer("size").notNull(),
    checksum: text("checksum").notNull(),
    storagePath: text("storage_path").notNull(),
    createdAt: text("created_at").notNull()
  },
  (table) => [index("idx_blobs_session_id").on(table.sessionId)]
);

export const replayRuns = sqliteTable("replay_runs", {
  id: text("id").primaryKey(),
  sessionId: text("session_id")
    .notNull()
    .references(() => sessions.id, { onDelete: "cascade" }),
  status: text("status").notNull(),
  mode: text("mode").notNull(),
  startedAt: text("started_at").notNull(),
  completedAt: text("completed_at"),
  summary: text("summary").notNull(),
  configuration: text("configuration").notNull()
});

export const replayEvents = sqliteTable(
  "replay_events",
  {
    id: text("id").primaryKey(),
    replayRunId: text("replay_run_id")
      .notNull()
      .references(() => replayRuns.id, { onDelete: "cascade" }),
    originalEventId: text("original_event_id"),
    sequence: integer("sequence").notNull(),
    outcome: text("outcome").notNull(),
    details: text("details").notNull(),
    createdAt: text("created_at").notNull()
  },
  (table) => [index("idx_replay_events_run_id").on(table.replayRunId)]
);

export const settings = sqliteTable("settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedAt: text("updated_at").notNull()
});
