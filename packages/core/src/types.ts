export type SessionStatus =
  | "IDLE"
  | "RECORDING"
  | "STOPPING"
  | "FINALIZING"
  | "COMPLETED"
  | "ERROR"
  | "RECOVERABLE"
  | "FAILED";

export type EventType =
  | "http.request"
  | "http.response"
  | "http.error"
  | "dependency.call"
  | "dependency.result";

export type ReplayMode = "mock" | "strict" | "permissive";

export type ReplayOutcome =
  | "MATCHED"
  | "MISMATCHED"
  | "MISSING"
  | "UNEXPECTED"
  | "SKIPPED"
  | "UNSUPPORTED"
  | "ERROR";

export interface BlobReference {
  blobId: string;
  contentType: string;
  size: number;
  checksum: string;
}

export interface RedactionMetadata {
  applied: boolean;
  redactedHeaders: string[];
  redactedJsonPaths: string[];
}

export interface HttpRequestEventData {
  method: string;
  url: string;
  query: Record<string, string | string[]>;
  headers: Record<string, string>;
  body?: unknown;
  bodyBlob?: BlobReference;
  bodyOmitted?: boolean;
}

export interface HttpResponseEventData {
  status: number;
  headers: Record<string, string>;
  body?: unknown;
  bodyBlob?: BlobReference;
  bodyOmitted?: boolean;
  durationMs: number;
}

export interface HttpErrorEventData {
  message: string;
  code?: string;
  name?: string;
  durationMs: number;
}

export interface DependencyCallEventData {
  kind: "redis" | "postgres" | "bullmq" | "otel" | "custom";
  operation: string;
  target?: string;
  input?: unknown;
}

export interface DependencyResultEventData {
  kind: "redis" | "postgres" | "bullmq" | "otel" | "custom";
  operation: string;
  output?: unknown;
  error?: string;
  durationMs: number;
}

export interface CapsuleEvent {
  id: string;
  sessionId: string;
  sequence: number;
  timestamp: string;
  relativeTimeMs: number;
  type: EventType;
  source: string;
  parentEventId?: string;
  correlationId?: string;
  redaction: RedactionMetadata;
  data:
    | HttpRequestEventData
    | HttpResponseEventData
    | HttpErrorEventData
    | DependencyCallEventData
    | DependencyResultEventData;
}

export interface ProjectRecord {
  id: string;
  name: string;
  rootPath: string;
  createdAt: string;
  updatedAt: string;
}

export interface SessionRecord {
  id: string;
  projectId: string;
  name: string;
  status: SessionStatus;
  startedAt: string;
  completedAt?: string;
  eventCount: number;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface ReplaySummary {
  totalRecorded: number;
  matched: number;
  mismatched: number;
  missing: number;
  unexpected: number;
  skipped: number;
  unsupported: number;
  errors: number;
}

export interface ReplayRunRecord {
  id: string;
  sessionId: string;
  status: "RUNNING" | "COMPLETED" | "FAILED" | "CANCELLED";
  mode: ReplayMode;
  startedAt: string;
  completedAt?: string;
  summary: ReplaySummary;
  configuration: Record<string, unknown>;
}
