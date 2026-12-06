import {
  createId,
  MonotonicClock,
  SessionStateError,
  type BlobReference,
  type CapsuleEvent,
  type DependencyCallEventData,
  type DependencyResultEventData,
  type HttpErrorEventData,
  type HttpRequestEventData,
  type HttpResponseEventData,
  type SessionRecord,
  type SessionStatus
} from "@capsule/core";
import type { RedactionConfig } from "@capsule/schema";
import type { CapsuleDatabase } from "@capsule/storage";
import { Redactor } from "./redactor.js";

const INLINE_BODY_LIMIT_BYTES = 64 * 1024;

export interface RawHttpRequestInput {
  source: string;
  method: string;
  url: string;
  headers: Record<string, string>;
  body?: Buffer | string | unknown;
  contentType?: string;
  correlationId?: string;
}

export interface RawHttpResponseInput {
  source: string;
  parentEventId: string;
  status: number;
  headers: Record<string, string>;
  body?: Buffer | string | unknown;
  contentType?: string;
  durationMs: number;
  correlationId?: string;
}

export interface RawHttpErrorInput {
  source: string;
  parentEventId: string;
  message: string;
  code?: string;
  name?: string;
  durationMs: number;
  correlationId?: string;
}

export class Recorder {
  private readonly db: CapsuleDatabase;
  private readonly redactor: Redactor;
  private status: SessionStatus = "IDLE";
  private activeSession: SessionRecord | undefined;
  private sequence = 0;
  private clock: MonotonicClock | undefined;

  constructor(db: CapsuleDatabase, redactionConfig?: Partial<RedactionConfig>) {
    this.db = db;
    this.redactor = new Redactor(redactionConfig);
  }

  getStatus(): SessionStatus {
    return this.status;
  }

  getActiveSession(): SessionRecord | undefined {
    return this.activeSession;
  }

  getMaxBodySizeBytes(): number {
    return this.redactor.config.maxBodySizeBytes;
  }

  startSession(input: {
    projectId: string;
    name: string;
    metadata?: Record<string, unknown>;
  }): SessionRecord {
    if (this.status === "RECORDING") {
      throw new SessionStateError("A recording session is already active", {
        sessionId: this.activeSession?.id
      });
    }

    const session = this.db.createSession({
      projectId: input.projectId,
      name: input.name,
      status: "RECORDING",
      metadata: input.metadata
    });

    this.activeSession = session;
    this.sequence = 0;
    this.clock = new MonotonicClock();
    this.status = "RECORDING";
    return session;
  }

  /**
   * Attaches to an already-created RECORDING session (e.g., from a child process preload).
   */
  attachToSession(session: SessionRecord): void {
    const existingEvents = this.db.getSessionEvents(session.id);
    this.activeSession = session;
    this.sequence = existingEvents.length > 0 ? existingEvents[existingEvents.length - 1]!.sequence : 0;
    this.clock = new MonotonicClock();
    this.status = "RECORDING";
  }

  stopSession(): SessionRecord {
    if (this.status !== "RECORDING" || !this.activeSession) {
      throw new SessionStateError("No active recording session to stop");
    }

    this.status = "STOPPING";
    const session = this.activeSession;
    this.status = "FINALIZING";

    const completedAt = new Date().toISOString();
    this.db.updateSessionStatus(session.id, "COMPLETED", completedAt, this.sequence);

    const finalized = this.db.getSession(session.id)!;
    this.activeSession = undefined;
    this.clock = undefined;
    this.status = "COMPLETED";
    return finalized;
  }

  recordHttpRequest(input: RawHttpRequestInput): CapsuleEvent | undefined {
    if (this.status !== "RECORDING" || !this.activeSession || !this.clock) {
      return undefined;
    }
    if (this.redactor.shouldExcludeUrl(input.url)) {
      return undefined;
    }

    const { headers, redactedHeaders } = this.redactor.redactHeaders(input.headers);
    const { normalizedUrl, query } = normalizeUrlAndQuery(input.url);

    const bodyResult = this.processBody(
      this.activeSession.id,
      input.body,
      input.contentType ?? headers["content-type"]
    );

    const data: HttpRequestEventData = {
      method: input.method.toUpperCase(),
      url: normalizedUrl,
      query,
      headers,
      ...(bodyResult.body !== undefined ? { body: bodyResult.body } : {}),
      ...(bodyResult.bodyBlob ? { bodyBlob: bodyResult.bodyBlob } : {}),
      ...(bodyResult.bodyOmitted ? { bodyOmitted: true } : {})
    };

    const event: CapsuleEvent = {
      id: createId("evt"),
      sessionId: this.activeSession.id,
      sequence: ++this.sequence,
      timestamp: new Date().toISOString(),
      relativeTimeMs: Math.round(this.clock.elapsedMs() * 1000) / 1000,
      type: "http.request",
      source: input.source,
      correlationId: input.correlationId,
      redaction: this.redactor.buildMetadata(redactedHeaders, bodyResult.redactedJsonPaths),
      data
    };

    this.db.appendEvent(event);
    return event;
  }

  recordHttpResponse(input: RawHttpResponseInput): CapsuleEvent | undefined {
    if (this.status !== "RECORDING" || !this.activeSession || !this.clock) {
      return undefined;
    }

    const { headers, redactedHeaders } = this.redactor.redactHeaders(input.headers);
    const bodyResult = this.processBody(
      this.activeSession.id,
      input.body,
      input.contentType ?? headers["content-type"]
    );

    const data: HttpResponseEventData = {
      status: input.status,
      headers,
      ...(bodyResult.body !== undefined ? { body: bodyResult.body } : {}),
      ...(bodyResult.bodyBlob ? { bodyBlob: bodyResult.bodyBlob } : {}),
      ...(bodyResult.bodyOmitted ? { bodyOmitted: true } : {}),
      durationMs: Math.round(input.durationMs * 1000) / 1000
    };

    const event: CapsuleEvent = {
      id: createId("evt"),
      sessionId: this.activeSession.id,
      sequence: ++this.sequence,
      timestamp: new Date().toISOString(),
      relativeTimeMs: Math.round(this.clock.elapsedMs() * 1000) / 1000,
      type: "http.response",
      source: input.source,
      parentEventId: input.parentEventId,
      correlationId: input.correlationId,
      redaction: this.redactor.buildMetadata(redactedHeaders, bodyResult.redactedJsonPaths),
      data
    };

    this.db.appendEvent(event);
    return event;
  }

  recordHttpError(input: RawHttpErrorInput): CapsuleEvent | undefined {
    if (this.status !== "RECORDING" || !this.activeSession || !this.clock) {
      return undefined;
    }

    const data: HttpErrorEventData = {
      message: input.message,
      code: input.code,
      name: input.name,
      durationMs: Math.round(input.durationMs * 1000) / 1000
    };

    const event: CapsuleEvent = {
      id: createId("evt"),
      sessionId: this.activeSession.id,
      sequence: ++this.sequence,
      timestamp: new Date().toISOString(),
      relativeTimeMs: Math.round(this.clock.elapsedMs() * 1000) / 1000,
      type: "http.error",
      source: input.source,
      parentEventId: input.parentEventId,
      correlationId: input.correlationId,
      redaction: this.redactor.buildMetadata([], []),
      data
    };

    this.db.appendEvent(event);
    return event;
  }

  recordDependencyCall(input: {
    source: string;
    kind: DependencyCallEventData["kind"];
    operation: string;
    target?: string;
    input?: unknown;
    correlationId?: string;
  }): CapsuleEvent | undefined {
    if (this.status !== "RECORDING" || !this.activeSession || !this.clock) {
      return undefined;
    }

    const redactedInput =
      input.input !== undefined ? this.redactor.redactJson(input.input) : { value: undefined, redactedJsonPaths: [] };

    const data: DependencyCallEventData = {
      kind: input.kind,
      operation: input.operation,
      ...(input.target !== undefined ? { target: input.target } : {}),
      ...(redactedInput.value !== undefined ? { input: redactedInput.value } : {})
    };

    const event: CapsuleEvent = {
      id: createId("evt"),
      sessionId: this.activeSession.id,
      sequence: ++this.sequence,
      timestamp: new Date().toISOString(),
      relativeTimeMs: Math.round(this.clock.elapsedMs() * 1000) / 1000,
      type: "dependency.call",
      source: input.source,
      correlationId: input.correlationId,
      redaction: this.redactor.buildMetadata([], redactedInput.redactedJsonPaths),
      data
    };

    this.db.appendEvent(event);
    return event;
  }

  recordDependencyResult(input: {
    source: string;
    parentEventId: string;
    kind: DependencyResultEventData["kind"];
    operation: string;
    output?: unknown;
    error?: string;
    durationMs: number;
    correlationId?: string;
  }): CapsuleEvent | undefined {
    if (this.status !== "RECORDING" || !this.activeSession || !this.clock) {
      return undefined;
    }

    const redactedOutput =
      input.output !== undefined ? this.redactor.redactJson(input.output) : { value: undefined, redactedJsonPaths: [] };

    const data: DependencyResultEventData = {
      kind: input.kind,
      operation: input.operation,
      ...(redactedOutput.value !== undefined ? { output: redactedOutput.value } : {}),
      ...(input.error !== undefined ? { error: input.error } : {}),
      durationMs: Math.round(input.durationMs * 1000) / 1000
    };

    const event: CapsuleEvent = {
      id: createId("evt"),
      sessionId: this.activeSession.id,
      sequence: ++this.sequence,
      timestamp: new Date().toISOString(),
      relativeTimeMs: Math.round(this.clock.elapsedMs() * 1000) / 1000,
      type: "dependency.result",
      source: input.source,
      parentEventId: input.parentEventId,
      correlationId: input.correlationId,
      redaction: this.redactor.buildMetadata([], redactedOutput.redactedJsonPaths),
      data
    };

    this.db.appendEvent(event);
    return event;
  }

  private processBody(
    sessionId: string,
    rawBody: Buffer | string | unknown,
    contentType?: string
  ): {
    body?: unknown;
    bodyBlob?: BlobReference;
    bodyOmitted?: boolean;
    redactedJsonPaths: string[];
  } {
    if (rawBody === undefined || rawBody === null) {
      return { redactedJsonPaths: [] };
    }

    if (!this.redactor.config.captureBodies) {
      return { bodyOmitted: true, redactedJsonPaths: [] };
    }

    const ct = (contentType ?? "").toLowerCase();

    if (Buffer.isBuffer(rawBody)) {
      if (rawBody.byteLength > this.redactor.config.maxBodySizeBytes) {
        return { bodyOmitted: true, redactedJsonPaths: [] };
      }

      if (isJsonContentType(ct)) {
        try {
          const parsed = JSON.parse(rawBody.toString("utf8"));
          return this.handleJsonBody(sessionId, parsed, ct || "application/json");
        } catch {
          // Fall through to blob storage if invalid JSON
        }
      }

      if (isTextContentType(ct) && rawBody.byteLength <= INLINE_BODY_LIMIT_BYTES) {
        return { body: rawBody.toString("utf8"), redactedJsonPaths: [] };
      }

      const stored = this.db.storeBlob(sessionId, contentType ?? "application/octet-stream", rawBody);
      return {
        bodyBlob: {
          blobId: stored.id,
          contentType: stored.contentType,
          size: stored.size,
          checksum: stored.checksum
        },
        redactedJsonPaths: []
      };
    }

    if (typeof rawBody === "string") {
      const size = Buffer.byteLength(rawBody, "utf8");
      if (size > this.redactor.config.maxBodySizeBytes) {
        return { bodyOmitted: true, redactedJsonPaths: [] };
      }

      if (isJsonContentType(ct)) {
        try {
          const parsed = JSON.parse(rawBody);
          return this.handleJsonBody(sessionId, parsed, ct || "application/json");
        } catch {
          // Store as plain text if not valid JSON
        }
      }

      if (size > INLINE_BODY_LIMIT_BYTES) {
        const stored = this.db.storeBlob(
          sessionId,
          contentType ?? "text/plain",
          Buffer.from(rawBody, "utf8")
        );
        return {
          bodyBlob: {
            blobId: stored.id,
            contentType: stored.contentType,
            size: stored.size,
            checksum: stored.checksum
          },
          redactedJsonPaths: []
        };
      }

      return { body: rawBody, redactedJsonPaths: [] };
    }

    return this.handleJsonBody(sessionId, rawBody, contentType ?? "application/json");
  }

  private handleJsonBody(
    sessionId: string,
    parsed: unknown,
    contentType: string
  ): {
    body?: unknown;
    bodyBlob?: BlobReference;
    bodyOmitted?: boolean;
    redactedJsonPaths: string[];
  } {
    const { value: redacted, redactedJsonPaths } = this.redactor.redactJson(parsed);
    const serialized = JSON.stringify(redacted);
    const size = Buffer.byteLength(serialized, "utf8");

    if (size > this.redactor.config.maxBodySizeBytes) {
      return { bodyOmitted: true, redactedJsonPaths };
    }

    if (size > INLINE_BODY_LIMIT_BYTES) {
      const stored = this.db.storeBlob(sessionId, contentType, Buffer.from(serialized, "utf8"));
      return {
        bodyBlob: {
          blobId: stored.id,
          contentType: stored.contentType,
          size: stored.size,
          checksum: stored.checksum
        },
        redactedJsonPaths
      };
    }

    return { body: redacted, redactedJsonPaths };
  }
}

export function normalizeUrlAndQuery(rawUrl: string): {
  normalizedUrl: string;
  query: Record<string, string | string[]>;
} {
  const parsed = new URL(rawUrl);
  const query: Record<string, string | string[]> = {};
  const keys = Array.from(new Set(parsed.searchParams.keys())).sort();

  for (const key of keys) {
    const values = parsed.searchParams.getAll(key);
    query[key] = values.length <= 1 ? (values[0] ?? "") : values;
  }

  parsed.search = "";
  parsed.hash = "";
  return {
    normalizedUrl: parsed.toString(),
    query
  };
}

function isJsonContentType(ct: string): boolean {
  return ct.includes("application/json") || ct.includes("+json");
}

function isTextContentType(ct: string): boolean {
  return ct.startsWith("text/") || ct.includes("application/xml") || ct.includes("application/x-www-form-urlencoded");
}
