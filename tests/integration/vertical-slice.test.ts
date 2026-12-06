import { describe, it, expect, beforeEach, afterEach } from "vitest";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import axios from "axios";
import JSZip from "jszip";
import {
  ArchiveValidationError,
  StrictReplayError,
  UnsupportedVersionError
} from "@capsule/core";
import { CapsuleDatabase } from "@capsule/storage";
import { createCapsule } from "@capsule/sdk";
import { exportCapsuleArchive, importCapsuleArchive } from "@capsule/archive";
import { ReplaySession } from "@capsule/replay";

function startTestServer(): Promise<{ server: http.Server; baseUrl: string }> {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const url = new URL(req.url ?? "/", "http://127.0.0.1");
      const chunks: Buffer[] = [];
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        if (req.method === "POST" && url.pathname === "/checkout") {
          const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as { orderId: string };
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ ok: true, orderId: body.orderId, chargeId: "ch_999" }));
          return;
        }
        if (req.method === "GET" && url.pathname === "/receipt.bin") {
          res.writeHead(200, { "content-type": "application/octet-stream" });
          res.end(Buffer.from([0xca, 0xfe, 0xba, 0xbe]));
          return;
        }
        if (req.method === "GET" && url.pathname === "/axios-ping") {
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ pong: true }));
          return;
        }
        if (req.method === "GET" && url.pathname === "/large-blob") {
          res.writeHead(200, { "content-type": "application/octet-stream" });
          res.end(Buffer.alloc(128 * 1024, 0xab));
          return;
        }
        res.writeHead(404, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "not_found" }));
      });
    });

    server.listen(0, "127.0.0.1", () => {
      const addr = server.address() as { port: number };
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

describe("Capsule Vertical Slice (Record -> Redact -> Export -> Import -> Replay)", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "capsule-e2e-"));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("records fetch + axios, redacts secrets, exports, imports in another DB, and replays offline in strict mode", async () => {
    const { server, baseUrl } = await startTestServer();
    const recordDataDir = path.join(tmpDir, "machine-a");
    const importDataDir = path.join(tmpDir, "machine-b");
    const archivePath = path.join(tmpDir, "checkout-failure.capsule");

    const sdk = createCapsule();
    await sdk.init({
      project: tmpDir,
      projectName: "checkout-app",
      dataDir: recordDataDir
    });

    const axiosClient = axios.create({ baseURL: baseUrl });
    sdk.instrumentAxios(axiosClient);

    const session = await sdk.startRecording({ name: "checkout-bug" });

    // 1. Outbound JSON POST via fetch with sensitive header & body field
    const checkoutRes = await fetch(`${baseUrl}/checkout?env=prod`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: "Bearer secret-jwt-token",
        "x-api-key": "sk_live_secret"
      },
      body: JSON.stringify({ orderId: "order_123", password: "user-secret-pw" })
    });
    expect(checkoutRes.status).toBe(200);
    expect(await checkoutRes.json()).toEqual({
      ok: true,
      orderId: "order_123",
      chargeId: "ch_999"
    });

    // 2. Outbound binary GET via fetch
    const binRes = await fetch(`${baseUrl}/receipt.bin`);
    expect(binRes.status).toBe(200);
    const binBuf = Buffer.from(await binRes.arrayBuffer());
    expect(binBuf).toEqual(Buffer.from([0xca, 0xfe, 0xba, 0xbe]));

    // 3. Outbound GET via Axios + large blob (>64KB) via fetch concurrently
    const [axiosRes, largeBlobRes] = await Promise.all([
      axiosClient.get("/axios-ping"),
      fetch(`${baseUrl}/large-blob`)
    ]);
    expect(axiosRes.data).toEqual({ pong: true });
    const largeBlobBuf = Buffer.from(await largeBlobRes.arrayBuffer());
    expect(largeBlobBuf.byteLength).toBe(128 * 1024);

    const stopped = await sdk.stopRecording();
    expect(stopped.status).toBe("COMPLETED");
    expect(stopped.eventCount).toBe(8);

    // Verify redaction happened BEFORE persistence in SQLite
    const recordedEvents = sdk.getDatabase().getSessionEvents(session.id);
    const firstReq = recordedEvents[0]!;
    expect(firstReq.redaction.applied).toBe(true);
    expect(JSON.stringify(firstReq)).not.toContain("secret-jwt-token");
    expect(JSON.stringify(firstReq)).not.toContain("sk_live_secret");
    expect(JSON.stringify(firstReq)).not.toContain("user-secret-pw");

    // 4. Export .capsule archive
    const exported = await exportCapsuleArchive(sdk.getDatabase(), {
      sessionId: session.id,
      outputPath: archivePath
    });
    expect(fs.existsSync(exported.outputPath)).toBe(true);
    expect(exported.manifest.events.count).toBe(8);
    expect(exported.manifest.redaction.applied).toBe(true);

    await sdk.dispose();

    // 5. Shut down the local HTTP server completely so any real network call would fail
    await new Promise<void>((resolve) => server.close(() => resolve()));

    // 6. Import into a separate CapsuleDatabase ("another machine")
    const machineBDb = new CapsuleDatabase(importDataDir);
    const imported = await importCapsuleArchive(machineBDb, { archivePath });
    expect(imported.events).toHaveLength(8);

    // 7. Strict replay offline (fetch + axios + large blob)
    const replay = new ReplaySession(machineBDb, {
      sessionId: imported.session.id,
      mode: "strict"
    });
    replay.start();
    const replayAxios = axios.create({ baseURL: baseUrl });
    replay.instrumentAxios(replayAxios);

    try {
      const replayedCheckout = await fetch(`${baseUrl}/checkout?env=prod`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: "Bearer different-local-token"
        },
        body: JSON.stringify({ orderId: "order_123", password: "[REDACTED]" })
      });
      expect(replayedCheckout.status).toBe(200);
      expect(await replayedCheckout.json()).toEqual({
        ok: true,
        orderId: "order_123",
        chargeId: "ch_999"
      });

      const [replayedBin, replayedAxios, replayedLarge] = await Promise.all([
        fetch(`${baseUrl}/receipt.bin`),
        replayAxios.get("/axios-ping"),
        fetch(`${baseUrl}/large-blob`)
      ]);
      expect(replayedBin.status).toBe(200);
      expect(Buffer.from(await replayedBin.arrayBuffer())).toEqual(
        Buffer.from([0xca, 0xfe, 0xba, 0xbe])
      );
      expect(replayedAxios.data).toEqual({ pong: true });
      expect(Buffer.from(await replayedLarge.arrayBuffer())).toEqual(Buffer.alloc(128 * 1024, 0xab));

      // Unexpected outbound request must be blocked in strict mode
      await expect(fetch(`${baseUrl}/unexpected-endpoint`)).rejects.toThrow(StrictReplayError);
    } finally {
      const report = replay.finish(false);
      expect(report.summary.totalRecorded).toBe(4);
      expect(report.summary.matched).toBe(4);
      expect(report.summary.missing).toBe(0);
      expect(report.summary.unexpected).toBe(1);
    }

    machineBDb.close();
  });

  it("rejects tampered, path-traversal, and unsupported-version .capsule archives", async () => {
    const db = new CapsuleDatabase(path.join(tmpDir, "sec-db"));

    // Path traversal archive
    const traversalZip = new JSZip();
    traversalZip.file("../evil.txt", "pwned");
    const traversalPath = path.join(tmpDir, "traversal.capsule");
    fs.writeFileSync(traversalPath, await traversalZip.generateAsync({ type: "nodebuffer" }));
    await expect(importCapsuleArchive(db, { archivePath: traversalPath })).rejects.toThrow(
      ArchiveValidationError
    );

    // Unsupported version archive
    const badVerZip = new JSZip();
    badVerZip.file(
      "manifest.json",
      JSON.stringify({
        format: "capsule",
        formatVersion: "99.0",
        id: "cap_1",
        createdAt: "2026-12-06T10:00:00.000Z",
        producer: { name: "Capsule", version: "0.1.0" },
        runtime: { name: "node", version: "24" },
        events: { count: 0, format: "ndjson" },
        blobs: { count: 0 },
        redaction: { applied: false }
      })
    );
    const badVerPath = path.join(tmpDir, "bad-ver.capsule");
    fs.writeFileSync(badVerPath, await badVerZip.generateAsync({ type: "nodebuffer" }));
    await expect(importCapsuleArchive(db, { archivePath: badVerPath })).rejects.toThrow(
      UnsupportedVersionError
    );

    // Checksum tampering archive
    const proj = db.upsertProject({ name: "tamper", rootPath: tmpDir });
    const sess = db.createSession({ projectId: proj.id, name: "tamper-sess", status: "COMPLETED" });
    const exportedPath = path.join(tmpDir, "valid.capsule");
    await exportCapsuleArchive(db, { sessionId: sess.id, outputPath: exportedPath });
    const validZip = await JSZip.loadAsync(fs.readFileSync(exportedPath));
    validZip.file("metadata.json", '{"tampered":true}');
    const tamperedPath = path.join(tmpDir, "tampered.capsule");
    fs.writeFileSync(tamperedPath, await validZip.generateAsync({ type: "nodebuffer" }));
    await expect(importCapsuleArchive(db, { archivePath: tamperedPath })).rejects.toThrow(
      ArchiveValidationError
    );

    db.close();
  });

  it("records and replays raw node:http requests offline in strict mode", async () => {
    const { server, baseUrl } = await startTestServer();
    const dataDir = path.join(tmpDir, "node-http-db");

    const sdk = createCapsule();
    await sdk.init({ project: tmpDir, projectName: "http-mod", dataDir });
    sdk.instrumentNodeHttp();

    const session = await sdk.startRecording({ name: "node-http-test" });

    const recordedBody = await new Promise<string>((resolve, reject) => {
      const req = http.get(`${baseUrl}/axios-ping`, (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
      });
      req.on("error", reject);
    });
    expect(JSON.parse(recordedBody)).toEqual({ pong: true });

    await sdk.stopRecording();
    await sdk.dispose();
    await new Promise<void>((resolve) => server.close(() => resolve()));

    const db = new CapsuleDatabase(dataDir);
    const replay = new ReplaySession(db, { sessionId: session.id, mode: "strict" });
    replay.instrumentNodeHttp();

    try {
      const replayedBody = await new Promise<string>((resolve, reject) => {
        const req = http.get(`${baseUrl}/axios-ping`, (res) => {
          const chunks: Buffer[] = [];
          res.on("data", (c: Buffer) => chunks.push(c));
          res.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
        });
        req.on("error", reject);
      });
      expect(JSON.parse(replayedBody)).toEqual({ pong: true });
    } finally {
      const report = replay.finish(false);
      expect(report.summary.matched).toBe(1);
      expect(report.summary.missing).toBe(0);
    }

    db.close();
  });
});
