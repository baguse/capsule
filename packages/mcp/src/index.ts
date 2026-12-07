#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import type { ReplayMode } from "@capsule/core";
import { CapsuleDatabase } from "@capsule/storage";
import { ReplaySession } from "@capsule/replay";

export interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string };
}

const MCP_TOOLS = [
  {
    name: "capsule_list_sessions",
    description: "List recorded and imported Capsule sessions",
    inputSchema: { type: "object", properties: {} }
  },
  {
    name: "capsule_get_session",
    description: "Get metadata for a Capsule session by ID",
    inputSchema: {
      type: "object",
      properties: { sessionId: { type: "string" } },
      required: ["sessionId"]
    }
  },
  {
    name: "capsule_list_events",
    description: "List recorded events for a Capsule session",
    inputSchema: {
      type: "object",
      properties: { sessionId: { type: "string" } },
      required: ["sessionId"]
    }
  },
  {
    name: "capsule_get_event",
    description: "Get a single event from a session by event ID",
    inputSchema: {
      type: "object",
      properties: {
        sessionId: { type: "string" },
        eventId: { type: "string" }
      },
      required: ["sessionId", "eventId"]
    }
  },
  {
    name: "capsule_replay_session",
    description: "Run a safe local replay (strict or mock mode only) for a recorded session",
    inputSchema: {
      type: "object",
      properties: {
        sessionId: { type: "string" },
        mode: { type: "string", enum: ["strict", "mock"] }
      },
      required: ["sessionId"]
    }
  },
  {
    name: "capsule_get_replay_result",
    description: "Get a replay run summary and events",
    inputSchema: {
      type: "object",
      properties: { replayRunId: { type: "string" } },
      required: ["replayRunId"]
    }
  },
  {
    name: "capsule_compare_replays",
    description: "Compare summaries of two replay runs",
    inputSchema: {
      type: "object",
      properties: {
        firstReplayId: { type: "string" },
        secondReplayId: { type: "string" }
      },
      required: ["firstReplayId", "secondReplayId"]
    }
  }
];

export class CapsuleMcpServer {
  constructor(private readonly db: CapsuleDatabase) {}

  handleMessage(req: JsonRpcRequest): JsonRpcResponse | null {
    if (req.id === undefined) {
      return null;
    }

    try {
      if (req.method === "initialize") {
        return {
          jsonrpc: "2.0",
          id: req.id,
          result: {
            protocolVersion: "2024-11-05",
            capabilities: { tools: {} },
            serverInfo: { name: "capsule-mcp", version: "0.1.0" }
          }
        };
      }

      if (req.method === "tools/list") {
        return {
          jsonrpc: "2.0",
          id: req.id,
          result: { tools: MCP_TOOLS }
        };
      }

      if (req.method === "tools/call") {
        const name = String(req.params?.name ?? "");
        const args = (req.params?.arguments ?? {}) as Record<string, unknown>;
        const payload = this.callTool(name, args);
        return {
          jsonrpc: "2.0",
          id: req.id,
          result: {
            content: [{ type: "text", text: JSON.stringify(payload, null, 2) }]
          }
        };
      }

      return {
        jsonrpc: "2.0",
        id: req.id,
        error: { code: -32601, message: `Method not found: ${req.method}` }
      };
    } catch (err) {
      return {
        jsonrpc: "2.0",
        id: req.id,
        error: { code: -32000, message: err instanceof Error ? err.message : String(err) }
      };
    }
  }

  private callTool(name: string, args: Record<string, unknown>): unknown {
    switch (name) {
      case "capsule_list_sessions":
        return { sessions: this.db.listSessions() };

      case "capsule_get_session": {
        const session = this.db.getSession(String(args.sessionId ?? ""));
        if (!session) throw new Error(`Session not found: ${String(args.sessionId)}`);
        return { session };
      }

      case "capsule_list_events":
        return { events: this.db.getSessionEvents(String(args.sessionId ?? "")) };

      case "capsule_get_event": {
        const events = this.db.getSessionEvents(String(args.sessionId ?? ""));
        const event = events.find((e) => e.id === String(args.eventId ?? ""));
        if (!event) throw new Error(`Event not found: ${String(args.eventId)}`);
        return { event };
      }

      case "capsule_replay_session": {
        const rawMode = String(args.mode ?? "strict");
        const mode: ReplayMode = rawMode === "mock" ? "mock" : "strict";
        const replay = new ReplaySession(this.db, {
          sessionId: String(args.sessionId ?? ""),
          mode,
          allowPassthrough: false
        });
        return { report: replay.finish(false) };
      }

      case "capsule_get_replay_result": {
        const id = String(args.replayRunId ?? "");
        const run = this.db.getReplayRun(id);
        if (!run) throw new Error(`Replay run not found: ${id}`);
        return { replayRun: run, events: this.db.getReplayEvents(id) };
      }

      case "capsule_compare_replays": {
        const first = this.db.getReplayRun(String(args.firstReplayId ?? ""));
        const second = this.db.getReplayRun(String(args.secondReplayId ?? ""));
        if (!first || !second) throw new Error("One or both replay runs not found");
        return { first, second };
      }

      default:
        throw new Error(`Unknown tool: ${name}`);
    }
  }
}

const entryPath = (() => {
  if (!process.argv[1]) return "";
  try {
    return fs.realpathSync(process.argv[1]);
  } catch {
    return process.argv[1];
  }
})();
const isMain = entryPath.endsWith("index.js") || entryPath.endsWith("index.ts");

if (isMain) {
  const dataDir = path.resolve(process.env.CAPSULE_DATA_DIR ?? path.join(process.cwd(), ".capsule"));
  const db = new CapsuleDatabase(dataDir);
  const server = new CapsuleMcpServer(db);
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });

  rl.on("line", (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    try {
      const req = JSON.parse(trimmed) as JsonRpcRequest;
      const res = server.handleMessage(req);
      if (res) {
        process.stdout.write(JSON.stringify(res) + "\n");
      }
    } catch {
      process.stdout.write(
        JSON.stringify({
          jsonrpc: "2.0",
          id: null,
          error: { code: -32700, message: "Parse error" }
        }) + "\n"
      );
    }
  });

  rl.on("close", () => {
    db.close();
  });
}
