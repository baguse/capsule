import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { CapsuleDatabase } from "@capsule/storage";
import { ingestOtelSpans } from "./index.js";

describe("ingestOtelSpans", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "capsule-otel-test-"));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("converts OTel spans into ordered Capsule dependency events", () => {
    const db = new CapsuleDatabase(tmpDir);
    const project = db.upsertProject({ name: "otel-app", rootPath: tmpDir });

    const { session, events } = ingestOtelSpans(db, {
      projectId: project.id,
      sessionName: "otel-import",
      spans: [
        {
          traceId: "tr_1",
          spanId: "sp_1",
          name: "POST /checkout",
          startTimeUnixNano: 1765000000_000_000_000,
          endTimeUnixNano: 1765000000_050_000_000,
          attributes: { "http.method": "POST" },
          status: { code: "ERROR", message: "gateway_timeout" }
        }
      ]
    });

    expect(session.eventCount).toBe(2);
    expect(events[0]?.type).toBe("dependency.call");
    expect(events[1]?.type).toBe("dependency.result");
    expect((events[1]?.data as { error?: string }).error).toBe("gateway_timeout");
    db.close();
  });
});
