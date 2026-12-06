import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { StrictReplayError } from "@capsule/core";
import { CapsuleDatabase } from "@capsule/storage";
import { Recorder } from "@capsule/recorder";
import { exportCapsuleArchive, importCapsuleArchive } from "@capsule/archive";
import { DependencyReplayer } from "@capsule/replay";
import { RedisPlugin } from "@capsule/plugin-redis";
import { PostgresPlugin } from "@capsule/plugin-postgres";
import { BullMqPlugin } from "@capsule/plugin-bullmq";

describe("Phase 6 End-to-End Dependency Record & Offline Replay", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "capsule-phase6-"));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("records Redis + Postgres + BullMQ, exports .capsule, imports, and replays offline in strict mode", async () => {
    const dbA = new CapsuleDatabase(path.join(tmpDir, "db-a"));
    const project = dbA.upsertProject({ name: "phase6-app", rootPath: tmpDir });
    const recorder = new Recorder(dbA);

    const redisPlugin = new RedisPlugin(recorder);
    const pgPlugin = new PostgresPlugin(recorder);
    const bullPlugin = new BullMqPlugin(recorder);

    const redis = redisPlugin.wrapClient({
      async sendCommand(args: string[]) {
        return args[0] === "GET" ? "cart:active" : "OK";
      }
    });
    const pg = pgPlugin.wrapClient({
      async query() {
        return { rowCount: 1, rows: [{ id: "ord_55", total: 4200 }] };
      }
    });
    const queue = bullPlugin.wrapQueue({
      name: "webhooks",
      async add() {
        return { id: "job_99" };
      }
    });

    const session = recorder.startSession({ projectId: project.id, name: "checkout-deps" });

    expect(await redis.sendCommand(["GET", "cart:user_1"])).toBe("cart:active");
    const pgRes = await pg.query("SELECT id, total FROM orders WHERE id = $1", ["ord_55"]);
    expect(pgRes.rows).toEqual([{ id: "ord_55", total: 4200 }]);
    expect(await queue.add("order.paid", { orderId: "ord_55" })).toEqual({ id: "job_99" });

    const stopped = recorder.stopSession();
    expect(stopped.eventCount).toBe(6);

    const archivePath = path.join(tmpDir, "deps.capsule");
    await exportCapsuleArchive(dbA, { sessionId: session.id, outputPath: archivePath });
    dbA.close();

    // Import into clean DB and replay offline without any real Redis/PG/BullMQ clients
    const dbB = new CapsuleDatabase(path.join(tmpDir, "db-b"));
    const imported = await importCapsuleArchive(dbB, { archivePath });
    const replayer = new DependencyReplayer(dbB, imported.session.id, "strict");

    const replayRedis = redisPlugin.createReplayClient(replayer);
    const replayPg = pgPlugin.createReplayClient(replayer);
    const replayQueue = bullPlugin.createReplayQueue("webhooks", replayer);

    expect(await replayRedis.sendCommand(["GET", "cart:user_1"])).toBe("cart:active");
    const replayedPg = await replayPg.query("SELECT id, total FROM orders WHERE id = $1", ["ord_55"]);
    expect(replayedPg.rows).toEqual([{ id: "ord_55", total: 4200 }]);
    expect(await replayQueue.add("order.paid", { orderId: "ord_55" })).toEqual({ id: "job_99" });
    expect(replayer.getMissingCount()).toBe(0);

    // Unexpected dependency call must fail in strict mode
    await expect(replayRedis.sendCommand(["DEL", "cart:user_1"])).rejects.toThrow(StrictReplayError);

    dbB.close();
  });
});
