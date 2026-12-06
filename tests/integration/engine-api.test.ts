import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { WebSocket } from "ws";
import { CapsuleEngine } from "@capsule/engine";

describe("CapsuleEngine Local API", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "capsule-engine-test-"));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("rejects non-loopback bind hosts", () => {
    expect(() => new CapsuleEngine({ dataDir: tmpDir, host: "0.0.0.0" })).toThrow();
  });

  it("enforces bearer auth, manages sessions, and emits WebSocket notifications", async () => {
    const engine = new CapsuleEngine({ dataDir: tmpDir });
    const info = await engine.start(0);
    const baseUrl = `http://${info.host}:${info.port}`;

    try {
      const healthRes = await fetch(`${baseUrl}/api/v1/health`);
      expect(healthRes.status).toBe(200);

      // Unauthenticated request must fail
      const unauthRes = await fetch(`${baseUrl}/api/v1/projects`);
      expect(unauthRes.status).toBe(401);

      const wsMessages: string[] = [];
      const ws = new WebSocket(`ws://${info.host}:${info.port}/?token=${info.token}`);
      await new Promise<void>((resolve, reject) => {
        ws.once("open", () => resolve());
        ws.once("error", reject);
      });
      ws.on("message", (data) => wsMessages.push(data.toString()));

      const projRes = await fetch(`${baseUrl}/api/v1/projects`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${info.token}`
        },
        body: JSON.stringify({ name: "demo-api", rootPath: tmpDir })
      });
      expect(projRes.status).toBe(201);
      const { project } = (await projRes.json()) as { project: { id: string } };

      const startRes = await fetch(`${baseUrl}/api/v1/sessions`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${info.token}`
        },
        body: JSON.stringify({ projectId: project.id, name: "ws-test-session" })
      });
      expect(startRes.status).toBe(201);
      const { session } = (await startRes.json()) as { session: { id: string } };

      const stopRes = await fetch(`${baseUrl}/api/v1/sessions/${session.id}/stop`, {
        method: "POST",
        headers: { authorization: `Bearer ${info.token}` }
      });
      expect(stopRes.status).toBe(200);

      await new Promise((r) => setTimeout(r, 50));
      ws.close();

      expect(wsMessages.some((m) => m.includes("recording.started"))).toBe(true);
      expect(wsMessages.some((m) => m.includes("recording.stopped"))).toBe(true);
    } finally {
      await engine.stop();
    }
  });
});
