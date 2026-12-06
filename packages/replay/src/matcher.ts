import type {
  CapsuleEvent,
  HttpErrorEventData,
  HttpRequestEventData,
  HttpResponseEventData
} from "@capsule/core";
import { normalizeUrlAndQuery } from "@capsule/recorder";
import { compareValues, type FieldDiff } from "./compare.js";

export interface MatchingConfig {
  ignoredHeaders?: string[];
  ignoredQueryParams?: string[];
  bodyMode?: "json-semantic" | "strict" | "ignore";
  occurrence?: "ordered" | "any";
}

export interface RecordedInteraction {
  index: number;
  requestEvent: CapsuleEvent;
  requestData: HttpRequestEventData;
  responseEvent?: CapsuleEvent;
  responseData?: HttpResponseEventData;
  errorEvent?: CapsuleEvent;
  errorData?: HttpErrorEventData;
  consumed: boolean;
}

export interface OutboundRequest {
  method: string;
  url: string;
  headers: Record<string, string>;
  body?: unknown;
}

export interface MatchResult {
  matched: boolean;
  interaction?: RecordedInteraction;
  reason?: string;
}

export function buildRecordedInteractions(events: CapsuleEvent[]): RecordedInteraction[] {
  const byId = new Map<string, CapsuleEvent>();
  for (const evt of events) {
    byId.set(evt.id, evt);
  }

  const responsesByParent = new Map<string, CapsuleEvent>();
  const errorsByParent = new Map<string, CapsuleEvent>();

  for (const evt of events) {
    if (evt.type === "http.response" && evt.parentEventId) {
      responsesByParent.set(evt.parentEventId, evt);
    } else if (evt.type === "http.error" && evt.parentEventId) {
      errorsByParent.set(evt.parentEventId, evt);
    }
  }

  const interactions: RecordedInteraction[] = [];
  let index = 0;

  for (const evt of events) {
    if (evt.type !== "http.request") continue;
    const responseEvent = responsesByParent.get(evt.id);
    const errorEvent = errorsByParent.get(evt.id);

    interactions.push({
      index: index++,
      requestEvent: evt,
      requestData: evt.data as HttpRequestEventData,
      responseEvent,
      responseData: responseEvent ? (responseEvent.data as HttpResponseEventData) : undefined,
      errorEvent,
      errorData: errorEvent ? (errorEvent.data as HttpErrorEventData) : undefined,
      consumed: false
    });
  }

  return interactions;
}

export function matchRequest(
  outbound: OutboundRequest,
  interactions: RecordedInteraction[],
  config: MatchingConfig = {}
): MatchResult {
  const { normalizedUrl, query } = normalizeUrlAndQuery(outbound.url);
  const method = outbound.method.toUpperCase();
  const ignoredHeaders = new Set(
    (config.ignoredHeaders ?? ["user-agent", "x-request-id", "authorization", "cookie"]).map((h) =>
      h.toLowerCase()
    )
  );
  const ignoredQuery = new Set(config.ignoredQueryParams ?? []);
  const bodyMode = config.bodyMode ?? "json-semantic";

  let closestMismatchReason: string | undefined;

  for (const candidate of interactions) {
    if (candidate.consumed) continue;

    if (candidate.requestData.method.toUpperCase() !== method) {
      continue;
    }

    if (candidate.requestData.url !== normalizedUrl) {
      continue;
    }

    // Query check
    if (!queryEquals(candidate.requestData.query, query, ignoredQuery)) {
      closestMismatchReason = "query_mismatch";
      continue;
    }

    // Headers check (only check non-ignored headers present in recorded request)
    if (!headersMatch(candidate.requestData.headers, outbound.headers, ignoredHeaders)) {
      closestMismatchReason = "header_mismatch";
      continue;
    }

    // Body check
    if (bodyMode !== "ignore") {
      const expBody = candidate.requestData.body;
      const actBody = outbound.body;
      if (expBody !== undefined || actBody !== undefined) {
        if (bodyMode === "strict") {
          if (JSON.stringify(expBody) !== JSON.stringify(actBody)) {
            closestMismatchReason = "body_mismatch";
            continue;
          }
        } else {
          const diffs: FieldDiff[] = [];
          compareValues(expBody, actBody, "$", new Set(), undefined, diffs);
          if (diffs.length > 0) {
            closestMismatchReason = "body_mismatch";
            continue;
          }
        }
      }
    }

    candidate.consumed = true;
    return { matched: true, interaction: candidate };
  }

  return {
    matched: false,
    reason: closestMismatchReason ?? "no_matching_recorded_request"
  };
}

function queryEquals(
  expected: Record<string, string | string[]>,
  actual: Record<string, string | string[]>,
  ignored: Set<string>
): boolean {
  const keys = new Set([...Object.keys(expected), ...Object.keys(actual)]);
  for (const key of keys) {
    if (ignored.has(key)) continue;
    const e = expected[key];
    const a = actual[key];
    if (JSON.stringify(e) !== JSON.stringify(a)) {
      return false;
    }
  }
  return true;
}

function headersMatch(
  recorded: Record<string, string>,
  actual: Record<string, string>,
  ignored: Set<string>
): boolean {
  for (const [rawKey, recVal] of Object.entries(recorded)) {
    const key = rawKey.toLowerCase();
    if (ignored.has(key)) continue;
    if (recVal === "[REDACTED]") continue;
    const actVal = actual[key];
    if (actVal !== recVal) {
      return false;
    }
  }
  return true;
}
