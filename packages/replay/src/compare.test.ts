import { describe, it, expect } from "vitest";
import { compareResponses } from "./compare.js";
import { buildRecordedInteractions, matchRequest } from "./matcher.js";
import type { CapsuleEvent } from "@capsule/core";

describe("compareResponses", () => {
  it("compares JSON independent of key order and respects ignoredPaths", () => {
    const result = compareResponses(
      {
        status: 200,
        headers: { "content-type": "application/json" },
        body: { b: 2, a: 1, timestamp: "2026-01-01T00:00:00Z" }
      },
      {
        status: 200,
        headers: { "content-type": "application/json" },
        body: { a: 1, b: 2, timestamp: "2026-12-06T00:00:00Z" }
      },
      { ignoredPaths: ["$.timestamp"] }
    );

    expect(result.equal).toBe(true);
    expect(result.bodyDiffs).toHaveLength(0);
  });

  it("detects binary hash mismatches", () => {
    const result = compareResponses(
      {
        status: 200,
        headers: { "content-type": "application/octet-stream" },
        rawBuffer: Buffer.from([1, 2, 3])
      },
      {
        status: 200,
        headers: { "content-type": "application/octet-stream" },
        rawBuffer: Buffer.from([1, 2, 4])
      }
    );

    expect(result.equal).toBe(false);
    expect(result.bodyDiffs[0]?.reason).toBe("binary_hash_mismatch");
  });
});

describe("matchRequest", () => {
  it("matches duplicate requests in recorded occurrence order", () => {
    const events: CapsuleEvent[] = [
      {
        id: "evt_1",
        sessionId: "sess_1",
        sequence: 1,
        timestamp: "2026-12-06T10:00:00.000Z",
        relativeTimeMs: 0,
        type: "http.request",
        source: "node-fetch",
        redaction: { applied: false, redactedHeaders: [], redactedJsonPaths: [] },
        data: {
          method: "GET",
          url: "https://api.example.com/status",
          query: {},
          headers: {}
        }
      },
      {
        id: "evt_2",
        sessionId: "sess_1",
        sequence: 2,
        timestamp: "2026-12-06T10:00:00.010Z",
        relativeTimeMs: 10,
        type: "http.response",
        source: "node-fetch",
        parentEventId: "evt_1",
        redaction: { applied: false, redactedHeaders: [], redactedJsonPaths: [] },
        data: { status: 200, headers: {}, body: { step: 1 }, durationMs: 10 }
      },
      {
        id: "evt_3",
        sessionId: "sess_1",
        sequence: 3,
        timestamp: "2026-12-06T10:00:00.020Z",
        relativeTimeMs: 20,
        type: "http.request",
        source: "node-fetch",
        redaction: { applied: false, redactedHeaders: [], redactedJsonPaths: [] },
        data: {
          method: "GET",
          url: "https://api.example.com/status",
          query: {},
          headers: {}
        }
      },
      {
        id: "evt_4",
        sessionId: "sess_1",
        sequence: 4,
        timestamp: "2026-12-06T10:00:00.030Z",
        relativeTimeMs: 30,
        type: "http.response",
        source: "node-fetch",
        parentEventId: "evt_3",
        redaction: { applied: false, redactedHeaders: [], redactedJsonPaths: [] },
        data: { status: 200, headers: {}, body: { step: 2 }, durationMs: 10 }
      }
    ];

    const interactions = buildRecordedInteractions(events);

    const first = matchRequest(
      { method: "GET", url: "https://api.example.com/status", headers: {} },
      interactions
    );
    const second = matchRequest(
      { method: "GET", url: "https://api.example.com/status", headers: {} },
      interactions
    );
    const third = matchRequest(
      { method: "GET", url: "https://api.example.com/status", headers: {} },
      interactions
    );

    expect(first.matched).toBe(true);
    expect(first.interaction?.responseData?.body).toEqual({ step: 1 });

    expect(second.matched).toBe(true);
    expect(second.interaction?.responseData?.body).toEqual({ step: 2 });

    expect(third.matched).toBe(false);
  });
});
