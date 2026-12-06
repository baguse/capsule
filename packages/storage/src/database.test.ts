import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { CapsuleDatabase } from "./database.js";

describe("CapsuleDatabase crash recovery and cleanup", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "capsule-db-test-"));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("recovers incomplete RECORDING sessions as RECOVERABLE and prunes orphaned blobs", () => {
    const db = new CapsuleDatabase(tmpDir);
    const project = db.upsertProject({ name: "app", rootPath: tmpDir });
    const session = db.createSession({ projectId: project.id, name: "crashed-run", status: "RECORDING" });
    const blob = db.storeBlob(session.id, "application/octet-stream", Buffer.from("hello world"));

    const recovered = db.recoverIncompleteSessions();
    expect(recovered).toHaveLength(1);
    expect(recovered[0]?.status).toBe("RECOVERABLE");

    db.deleteSession(session.id);
    expect(db.blobs.exists(blob.storagePath)).toBe(false);

    // Also verify manual pruneOrphanedBlobs removes stray files
    fs.writeFileSync(path.join(db.blobs.baseDir, "stray-orphan.bin"), "orphan");
    const pruned = db.pruneOrphanedBlobs();
    expect(pruned).toBe(1);

    db.close();
  });
});
