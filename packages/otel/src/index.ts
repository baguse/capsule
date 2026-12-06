import { createId, type CapsuleEvent, type SessionRecord } from "@capsule/core";
import type { CapsuleDatabase } from "@capsule/storage";

export interface OtelSpanInput {
  traceId: string;
  spanId: string;
  parentSpanId?: string;
  name: string;
  startTimeUnixNano: number | string;
  endTimeUnixNano: number | string;
  attributes?: Record<string, unknown>;
  status?: { code?: number | string; message?: string };
}

export function ingestOtelSpans(
  db: CapsuleDatabase,
  input: {
    projectId: string;
    sessionName: string;
    spans: OtelSpanInput[];
  }
): { session: SessionRecord; events: CapsuleEvent[] } {
  const sorted = [...input.spans].sort(
    (a, b) => Number(a.startTimeUnixNano) - Number(b.startTimeUnixNano)
  );
  const baseNs = sorted.length > 0 ? Number(sorted[0]!.startTimeUnixNano) : 0;

  const session = db.createSession({
    projectId: input.projectId,
    name: input.sessionName,
    status: "COMPLETED",
    metadata: { source: "opentelemetry", spanCount: sorted.length }
  });

  const events: CapsuleEvent[] = [];
  let seq = 0;

  for (const span of sorted) {
    const startNs = Number(span.startTimeUnixNano);
    const endNs = Number(span.endTimeUnixNano);
    const relMs = Math.max(0, (startNs - baseNs) / 1_000_000);
    const durationMs = Math.max(0, (endNs - startNs) / 1_000_000);
    const timestamp = new Date(Math.floor(startNs / 1_000_000)).toISOString();

    const callEvt: CapsuleEvent = {
      id: createId("evt"),
      sessionId: session.id,
      sequence: ++seq,
      timestamp,
      relativeTimeMs: Math.round(relMs * 1000) / 1000,
      type: "dependency.call",
      source: "otel",
      correlationId: span.traceId,
      redaction: { applied: false, redactedHeaders: [], redactedJsonPaths: [] },
      data: {
        kind: "otel",
        operation: span.name,
        target: span.spanId,
        input: span.attributes ?? {}
      }
    };
    db.appendEvent(callEvt);
    events.push(callEvt);

    const isError = span.status?.code === "ERROR" || span.status?.code === 2;
    const resultEvt: CapsuleEvent = {
      id: createId("evt"),
      sessionId: session.id,
      sequence: ++seq,
      timestamp: new Date(Math.floor(endNs / 1_000_000)).toISOString(),
      relativeTimeMs: Math.round((relMs + durationMs) * 1000) / 1000,
      type: "dependency.result",
      source: "otel",
      parentEventId: callEvt.id,
      correlationId: span.traceId,
      redaction: { applied: false, redactedHeaders: [], redactedJsonPaths: [] },
      data: {
        kind: "otel",
        operation: span.name,
        ...(isError ? { error: span.status?.message ?? "otel_span_error" } : {}),
        durationMs: Math.round(durationMs * 1000) / 1000
      }
    };
    db.appendEvent(resultEvt);
    events.push(resultEvt);
  }

  db.updateSessionStatus(session.id, "COMPLETED", new Date().toISOString(), events.length);
  return { session: db.getSession(session.id)!, events };
}
