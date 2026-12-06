import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { WebSocketServer, WebSocket } from "ws";
import pino from "pino";
import { CapsuleError, type ReplayMode } from "@capsule/core";
import {
  CreateProjectRequestSchema,
  CreateSessionRequestSchema,
  ImportArchiveRequestSchema,
  StartReplayRequestSchema,
  type EngineRuntimeInfo,
  type EngineWsEventType,
  type EngineWsMessage
} from "@capsule/protocol";
import { CapsuleDatabase } from "@capsule/storage";
import { Recorder } from "@capsule/recorder";
import { exportCapsuleArchive, importCapsuleArchive } from "@capsule/archive";
import { ReplaySession } from "@capsule/replay";

export interface EngineOptions {
  dataDir: string;
  port?: number;
  host?: string;
  token?: string;
}

export class CapsuleEngine {
  readonly db: CapsuleDatabase;
  readonly recorder: Recorder;
  readonly dataDir: string;
  readonly host: string;
  readonly token: string;
  readonly logger: pino.Logger;

  private server: http.Server | undefined;
  private wss: WebSocketServer | undefined;
  private port = 0;
  private runtimeFilePath: string;
  private activeReplaySession: { id: string; session: ReplaySession } | undefined;

  constructor(options: EngineOptions) {
    this.dataDir = path.resolve(options.dataDir);
    this.host = options.host ?? "127.0.0.1";
    this.token = options.token ?? randomBytes(32).toString("hex");
    this.runtimeFilePath = path.join(this.dataDir, "engine.json");

    if (this.host !== "127.0.0.1" && this.host !== "localhost" && this.host !== "::1") {
      throw new CapsuleError(
        "INSECURE_BIND_HOST",
        `Engine must bind to loopback only by default, got: ${this.host}`
      );
    }

    this.logger = pino({
      name: "capsule-engine",
      level: process.env.CAPSULE_LOG_LEVEL ?? "info",
      redact: ["req.headers.authorization", "req.headers.cookie", "token"]
    });

    this.db = new CapsuleDatabase(this.dataDir);
    const recovered = this.db.recoverIncompleteSessions();
    if (recovered.length > 0) {
      this.logger.warn(
        { count: recovered.length, sessionIds: recovered.map((s) => s.id) },
        "Recovered incomplete recording sessions from previous run"
      );
    }
    this.recorder = new Recorder(this.db);
  }

  async start(port = 0): Promise<EngineRuntimeInfo> {
    if (this.server) {
      return this.getRuntimeInfo();
    }

    this.server = http.createServer((req, res) => {
      void this.handleHttp(req, res);
    });

    this.wss = new WebSocketServer({ noServer: true });
    this.server.on("upgrade", (req, socket, head) => {
      if (!this.isAuthorizedRequest(req) || !this.isAllowedOrigin(req.headers.origin)) {
        socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
        socket.destroy();
        return;
      }

      this.wss!.handleUpgrade(req, socket, head, (ws) => {
        this.wss!.emit("connection", ws, req);
      });
    });

    await new Promise<void>((resolve, reject) => {
      this.server!.once("error", reject);
      this.server!.listen(port, this.host, () => {
        const addr = this.server!.address() as { port: number };
        this.port = addr.port;
        resolve();
      });
    });

    const info = this.getRuntimeInfo();
    fs.writeFileSync(this.runtimeFilePath, JSON.stringify(info, null, 2), { mode: 0o600 });
    this.logger.info({ port: this.port, host: this.host }, "Capsule local engine started");
    return info;
  }

  getRuntimeInfo(): EngineRuntimeInfo {
    return {
      pid: process.pid,
      port: this.port,
      host: this.host,
      token: this.token,
      startedAt: new Date().toISOString()
    };
  }

  async stop(): Promise<void> {
    if (this.wss) {
      for (const client of this.wss.clients) {
        client.close();
      }
      await new Promise<void>((resolve) => this.wss!.close(() => resolve()));
      this.wss = undefined;
    }

    if (this.server) {
      await new Promise<void>((resolve) => this.server!.close(() => resolve()));
      this.server = undefined;
    }

    if (fs.existsSync(this.runtimeFilePath)) {
      fs.rmSync(this.runtimeFilePath, { force: true });
    }

    this.db.close();
    this.logger.info("Capsule local engine stopped");
  }

  broadcast<T>(type: EngineWsEventType, payload: T): void {
    if (!this.wss) return;
    const msg: EngineWsMessage<T> = {
      type,
      timestamp: new Date().toISOString(),
      payload
    };
    const serialized = JSON.stringify(msg);
    for (const client of this.wss.clients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(serialized);
      }
    }
  }

  private isAuthorizedRequest(req: http.IncomingMessage): boolean {
    const authHeader = req.headers.authorization;
    const urlObj = new URL(req.url ?? "/", `http://${this.host}`);
    const queryToken = urlObj.searchParams.get("token");

    const candidate = authHeader?.startsWith("Bearer ")
      ? authHeader.slice("Bearer ".length)
      : queryToken;

    if (!candidate) return false;
    const a = Buffer.from(candidate);
    const b = Buffer.from(this.token);
    return a.length === b.length && timingSafeEqual(a, b);
  }

  private isAllowedOrigin(origin: string | undefined): boolean {
    if (!origin) return true;
    return (
      origin.startsWith("http://127.0.0.1") ||
      origin.startsWith("http://localhost") ||
      origin.startsWith("tauri://localhost") ||
      origin.startsWith("http://tauri.localhost")
    );
  }

  private async handleHttp(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
    // Local CORS for Tauri / Svelte dev server on loopback
    const origin = req.headers.origin;
    if (origin && this.isAllowedOrigin(origin)) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
    }

    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }

    const urlObj = new URL(req.url ?? "/", `http://${this.host}:${this.port}`);
    const pathname = urlObj.pathname;

    if (pathname === "/api/v1/health" && req.method === "GET") {
      return sendJson(res, 200, {
        ok: true,
        version: "0.1.0",
        node: process.version,
        recordingStatus: this.recorder.getStatus()
      });
    }

    if (!this.isAuthorizedRequest(req)) {
      return sendJson(res, 401, { error: "UNAUTHORIZED", message: "Valid bearer token required" });
    }

    try {
      // Projects
      if (pathname === "/api/v1/projects" && req.method === "GET") {
        return sendJson(res, 200, { projects: this.db.listProjects() });
      }
      if (pathname === "/api/v1/projects" && req.method === "POST") {
        const body = CreateProjectRequestSchema.parse(await readJsonBody(req));
        const project = this.db.upsertProject(body);
        return sendJson(res, 201, { project });
      }

      // Sessions
      if (pathname === "/api/v1/sessions" && req.method === "GET") {
        return sendJson(res, 200, { sessions: this.db.listSessions() });
      }
      if (pathname === "/api/v1/sessions" && req.method === "POST") {
        const body = CreateSessionRequestSchema.parse(await readJsonBody(req));
        const session = this.recorder.startSession(body);
        this.broadcast("recording.started", { session });
        return sendJson(res, 201, { session });
      }

      const sessionMatch = pathname.match(/^\/api\/v1\/sessions\/([^/]+)$/);
      if (sessionMatch && req.method === "GET") {
        const session = this.db.getSession(sessionMatch[1]!);
        if (!session) return sendJson(res, 404, { error: "NOT_FOUND" });
        return sendJson(res, 200, { session });
      }

      const stopMatch = pathname.match(/^\/api\/v1\/sessions\/([^/]+)\/stop$/);
      if (stopMatch && req.method === "POST") {
        const active = this.recorder.getActiveSession();
        if (!active || active.id !== stopMatch[1]) {
          return sendJson(res, 409, { error: "SESSION_NOT_ACTIVE" });
        }
        const session = this.recorder.stopSession();
        this.broadcast("recording.stopped", { session });
        this.broadcast("session.finalized", { session });
        return sendJson(res, 200, { session });
      }

      const eventsMatch = pathname.match(/^\/api\/v1\/sessions\/([^/]+)\/events$/);
      if (eventsMatch && req.method === "GET") {
        const events = this.db.getSessionEvents(eventsMatch[1]!);
        return sendJson(res, 200, { events });
      }

      const exportMatch = pathname.match(/^\/api\/v1\/sessions\/([^/]+)\/export$/);
      if (exportMatch && req.method === "GET") {
        const sessionId = path.basename(exportMatch[1]!);
        const tmpFile = path.join(this.dataDir, `${sessionId}-${Date.now()}.capsule.tmp`);
        const result = await exportCapsuleArchive(this.db, { sessionId, outputPath: tmpFile });
        const stat = fs.statSync(result.outputPath);
        res.writeHead(200, {
          "Content-Type": "application/zip",
          "Content-Disposition": `attachment; filename="${sessionId}.capsule"`,
          "Content-Length": stat.size
        });
        await new Promise<void>((resolve, reject) => {
          const stream = fs.createReadStream(result.outputPath);
          const cleanup = () => fs.rmSync(result.outputPath, { force: true });
          stream.on("error", (err) => {
            cleanup();
            reject(err);
          });
          res.on("close", cleanup);
          stream.on("end", () => {
            cleanup();
            resolve();
          });
          stream.pipe(res);
        });
        return;
      }

      if (pathname === "/api/v1/import" && req.method === "POST") {
        const body = ImportArchiveRequestSchema.parse(await readJsonBody(req));
        const imported = await importCapsuleArchive(this.db, { archivePath: body.archivePath });
        return sendJson(res, 201, {
          session: imported.session,
          manifest: imported.manifest,
          eventCount: imported.events.length
        });
      }

      // Replays
      if (pathname === "/api/v1/replays" && req.method === "POST") {
        const body = StartReplayRequestSchema.parse(await readJsonBody(req));
        const replay = new ReplaySession(this.db, {
          sessionId: body.sessionId,
          mode: body.mode as ReplayMode,
          timing: body.timing,
          speed: body.speed,
          allowPassthrough: body.allowPassthrough
        });
        this.broadcast("replay.started", { sessionId: body.sessionId, mode: body.mode });
        const report = replay.finish(false);
        this.broadcast("replay.completed", { report });
        return sendJson(res, 201, { report });
      }

      const replayMatch = pathname.match(/^\/api\/v1\/replays\/([^/]+)$/);
      if (replayMatch && req.method === "GET") {
        const run = this.db.getReplayRun(replayMatch[1]!);
        if (!run) return sendJson(res, 404, { error: "NOT_FOUND" });
        return sendJson(res, 200, { replayRun: run });
      }

      const replayEventsMatch = pathname.match(/^\/api\/v1\/replays\/([^/]+)\/events$/);
      if (replayEventsMatch && req.method === "GET") {
        const events = this.db.getReplayEvents(replayEventsMatch[1]!);
        return sendJson(res, 200, { events });
      }

      const replayCancelMatch = pathname.match(/^\/api\/v1\/replays\/([^/]+)\/cancel$/);
      if (replayCancelMatch && req.method === "POST") {
        if (this.activeReplaySession?.id === replayCancelMatch[1]) {
          const report = this.activeReplaySession!.session.finish(true);
          this.activeReplaySession = undefined;
          return sendJson(res, 200, { report });
        }
        return sendJson(res, 404, { error: "NO_ACTIVE_REPLAY" });
      }

      return sendJson(res, 404, { error: "NOT_FOUND", path: pathname });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.logger.error({ err: message, path: pathname }, "Engine API request error");
      return sendJson(res, 400, { error: "BAD_REQUEST", message });
    }
  }
}

export function readEngineRuntimeInfo(dataDir: string): EngineRuntimeInfo | undefined {
  const filePath = path.join(path.resolve(dataDir), "engine.json");
  if (!fs.existsSync(filePath)) return undefined;
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8")) as EngineRuntimeInfo;
  } catch {
    return undefined;
  }
}

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  const json = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Content-Length": Buffer.byteLength(json)
  });
  res.end(json);
}

const MAX_ENGINE_JSON_BODY_BYTES = 10 * 1024 * 1024;

async function readJsonBody(req: http.IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let totalBytes = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    totalBytes += buf.byteLength;
    if (totalBytes > MAX_ENGINE_JSON_BODY_BYTES) {
      throw new CapsuleError("PAYLOAD_TOO_LARGE", "Engine JSON request body exceeds 10 MB limit");
    }
    chunks.push(buf);
  }
  const raw = Buffer.concat(chunks).toString("utf8");
  return raw.length > 0 ? JSON.parse(raw) : {};
}
