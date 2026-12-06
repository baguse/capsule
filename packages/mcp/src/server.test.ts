import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { CapsuleDatabase } from "@capsule/storage";
import { CapsuleMcpServer } from "./index.js";

describe("CapsuleMcpServer", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "capsule-mcp-test-"));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("lists tools and executes session inspection and safe replay", () => {
    const db = new CapsuleDatabase(tmpDir);
    const project = db.upsertProject({ name: "demo", rootPath: tmpDir });
    const session = db.createSession({ projectId: project.id, name: "mcp-sess", status: "COMPLETED" });

    const server = new CapsuleMcpServer(db);
    const listRes = server.handleMessage({ jsonrpc: "2.0", id: 1, method: "tools/list" });
    expect((listRes?.result as { tools: unknown[] }).tools.length).toBe(7);

    const sessionsRes = server.handleMessage({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name: "capsule_list_sessions", arguments: {} }
    });
    const text = (sessionsRes?.result as { content: Array<{ text: string }> }).content[0]!.text;
    expect(text).toContain("mcp-sess");

    const replayRes = server.handleMessage({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: {
        name: "capsule_replay_session",
        arguments: { sessionId: session.id, mode: "strict" }
      }
    });
    const replayText = (replayRes?.result as { content: Array<{ text: string }> }).content[0]!.text;
    expect(replayText).toContain('"mode": "strict"');

    db.close();
  });
});
