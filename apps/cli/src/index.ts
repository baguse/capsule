#!/usr/bin/env node
import path from "node:path";
import fs from "node:fs";
import os from "node:os";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { Command } from "commander";
import { CapsuleError, type ReplayMode } from "@capsule/core";
import { CapsuleDatabase } from "@capsule/storage";
import { exportCapsuleArchive, importCapsuleArchive } from "@capsule/archive";
import { ReplaySession } from "@capsule/replay";
import { CapsuleEngine, readEngineRuntimeInfo } from "@capsule/engine";

function getDataDir(dir?: string): string {
  return path.resolve(dir ?? path.join(process.cwd(), ".capsule"));
}

function resolveSessionId(db: CapsuleDatabase, idOrLatest: string): string {
  if (idOrLatest === "latest") {
    const latest = db.getLatestSession();
    if (!latest) {
      throw new CapsuleError("SESSION_NOT_FOUND", "No recorded sessions found");
    }
    return latest.id;
  }
  return idOrLatest;
}

function printOutput(data: unknown, asJson: boolean, textLines: string[]): void {
  if (asJson) {
    process.stdout.write(JSON.stringify(data, null, 2) + "\n");
  } else {
    for (const line of textLines) {
      process.stdout.write(line + "\n");
    }
  }
}

export function createProgram(): Command {
  const program = new Command();

  program
    .name("capsule")
    .description("Capsule — Capture once. Replay anywhere.")
    .version("0.1.0")
    .option("--data-dir <path>", "Path to local Capsule data directory")
    .option("--json", "Output machine-readable JSON", false);

  program
    .command("doctor")
    .description("Check local Capsule environment and storage")
    .action(() => {
      const opts = program.opts<{ dataDir?: string; json: boolean }>();
      const dataDir = getDataDir(opts.dataDir);
      const db = new CapsuleDatabase(dataDir);
      const sessions = db.listSessions();
      const projects = db.listProjects();
      db.close();

      printOutput(
        {
          ok: true,
          nodeVersion: process.version,
          platform: process.platform,
          dataDir,
          projectsCount: projects.length,
          sessionsCount: sessions.length
        },
        opts.json,
        [
          `Capsule Doctor: OK`,
          `Node.js: ${process.version} (${process.platform})`,
          `Data dir: ${dataDir}`,
          `Projects: ${projects.length}, Sessions: ${sessions.length}`
        ]
      );
    });

  program
    .command("init")
    .description("Initialize Capsule in the current project directory")
    .option("--name <name>", "Project name")
    .action((cmdOpts: { name?: string }) => {
      const opts = program.opts<{ dataDir?: string; json: boolean }>();
      const rootPath = process.cwd();
      const dataDir = getDataDir(opts.dataDir);
      const db = new CapsuleDatabase(dataDir);
      const project = db.upsertProject({
        name: cmdOpts.name ?? path.basename(rootPath),
        rootPath
      });
      db.close();

      printOutput(project, opts.json, [
        `Initialized Capsule project '${project.name}' (${project.id})`,
        `Storage: ${dataDir}`
      ]);
    });

  program
    .command("sessions")
    .description("List recorded and imported sessions")
    .action(() => {
      const opts = program.opts<{ dataDir?: string; json: boolean }>();
      const db = new CapsuleDatabase(getDataDir(opts.dataDir));
      const sessions = db.listSessions();
      db.close();

      printOutput(
        sessions,
        opts.json,
        sessions.length === 0
          ? ["No sessions found."]
          : sessions.map(
              (s) => `${s.id}  [${s.status}]  ${s.name}  (${s.eventCount} events)  ${s.startedAt}`
            )
      );
    });

  program
    .command("inspect <sessionId>")
    .description("Inspect a session and its recorded events (supports 'latest')")
    .action((sessionIdArg: string) => {
      const opts = program.opts<{ dataDir?: string; json: boolean }>();
      const db = new CapsuleDatabase(getDataDir(opts.dataDir));
      const sessionId = resolveSessionId(db, sessionIdArg);
      const session = db.getSession(sessionId);
      if (!session) {
        db.close();
        throw new CapsuleError("SESSION_NOT_FOUND", `Session not found: ${sessionId}`);
      }
      const events = db.getSessionEvents(sessionId);
      db.close();

      const lines = [
        `Session: ${session.name} (${session.id})`,
        `Status:  ${session.status}`,
        `Events:  ${events.length}`,
        ...events.map((e) => `  #${e.sequence} [${e.type}] (${e.source}) +${e.relativeTimeMs}ms`)
      ];
      printOutput({ session, events }, opts.json, lines);
    });

  program
    .command("export <sessionId>")
    .description("Export a session to a portable .capsule archive (supports 'latest')")
    .requiredOption("-o, --output <file>", "Output .capsule file path")
    .action(async (sessionIdArg: string, cmdOpts: { output: string }) => {
      const opts = program.opts<{ dataDir?: string; json: boolean }>();
      const db = new CapsuleDatabase(getDataDir(opts.dataDir));
      try {
        const sessionId = resolveSessionId(db, sessionIdArg);
        const result = await exportCapsuleArchive(db, {
          sessionId,
          outputPath: cmdOpts.output
        });
        printOutput(result, opts.json, [
          `Exported session ${sessionId} to ${result.outputPath}`,
          `Events: ${result.manifest.events.count}, Blobs: ${result.manifest.blobs.count}`
        ]);
      } finally {
        db.close();
      }
    });

  program
    .command("import <archiveFile>")
    .description("Import a portable .capsule archive")
    .action(async (archiveFile: string) => {
      const opts = program.opts<{ dataDir?: string; json: boolean }>();
      const db = new CapsuleDatabase(getDataDir(opts.dataDir));
      try {
        const imported = await importCapsuleArchive(db, {
          archivePath: path.resolve(archiveFile)
        });
        printOutput(
          {
            sessionId: imported.session.id,
            name: imported.session.name,
            events: imported.events.length,
            formatVersion: imported.manifest.formatVersion
          },
          opts.json,
          [
            `Imported '${imported.session.name}' as session ${imported.session.id}`,
            `Events: ${imported.events.length}, Format: v${imported.manifest.formatVersion}`
          ]
        );
      } finally {
        db.close();
      }
    });

  program
    .command("replay <target> [command...]")
    .description("Replay a .capsule file or session ID (optionally running a command with --import)")
    .option("-m, --mode <mode>", "Replay mode: strict | mock | permissive", "strict")
    .option("-s, --speed <multiplier>", "Timing speed multiplier", "1")
    .option("-t, --timing <timing>", "Timing mode: immediate | recorded", "immediate")
    .action(
      async (
        target: string,
        cmdArgs: string[],
        cmdOpts: { mode: ReplayMode; speed: string; timing: "immediate" | "recorded" }
      ) => {
        const opts = program.opts<{ dataDir?: string; json: boolean }>();
        const dataDir = getDataDir(opts.dataDir);
        const db = new CapsuleDatabase(dataDir);
        let sessionId = target;
        try {
          if (target.endsWith(".capsule") && fs.existsSync(path.resolve(target))) {
            const imported = await importCapsuleArchive(db, {
              archivePath: path.resolve(target)
            });
            sessionId = imported.session.id;
          } else {
            sessionId = resolveSessionId(db, target);
          }

          const session = db.getSession(sessionId);
          if (!session) {
            throw new CapsuleError("SESSION_NOT_FOUND", `Session not found: ${sessionId}`);
          }
        } finally {
          db.close();
        }

        if (cmdArgs && cmdArgs.length > 0) {
          const [bin, ...args] = cmdArgs;
          if (!bin) {
            throw new CapsuleError("INVALID_COMMAND", "No command provided to replay");
          }

          const req = createRequire(import.meta.url);
          const registerUrl = pathToFileURL(req.resolve("@capsule/replay/register")).href;
          const reportPath = path.join(os.tmpdir(), `capsule-replay-${Date.now()}.json`);
          const existingNodeOpts = process.env.NODE_OPTIONS ?? "";

          const exitCode = await new Promise<number>((resolve, reject) => {
            const child = spawn(bin, args, {
              stdio: "inherit",
              env: {
                ...process.env,
                NODE_OPTIONS: `${existingNodeOpts} --import ${registerUrl}`.trim(),
                CAPSULE_DATA_DIR: dataDir,
                CAPSULE_REPLAY_SESSION_ID: sessionId,
                CAPSULE_REPLAY_MODE: cmdOpts.mode,
                CAPSULE_REPLAY_SPEED: cmdOpts.speed,
                CAPSULE_REPLAY_TIMING: cmdOpts.timing,
                CAPSULE_REPLAY_REPORT_PATH: reportPath
              }
            });
            child.on("error", reject);
            child.on("exit", (code) => resolve(code ?? 1));
          });

          if (fs.existsSync(reportPath)) {
            const report = JSON.parse(fs.readFileSync(reportPath, "utf8")) as {
              replayRunId: string;
              mode: string;
              summary: { totalRecorded: number; matched: number; missing: number; unexpected: number };
            };
            fs.rmSync(reportPath, { force: true });
            printOutput(report, opts.json, [
              `Replay Run: ${report.replayRunId} (${report.mode})`,
              `Recorded: ${report.summary.totalRecorded}, Matched: ${report.summary.matched}, Missing: ${report.summary.missing}, Unexpected: ${report.summary.unexpected}`
            ]);
          }
          process.exitCode = exitCode;
          return;
        }

        const dbSummary = new CapsuleDatabase(dataDir);
        try {
          const replay = new ReplaySession(dbSummary, {
            sessionId,
            mode: cmdOpts.mode,
            speed: Number(cmdOpts.speed) || 1,
            timing: cmdOpts.timing
          });
          const report = replay.finish(false);

          printOutput(report, opts.json, [
            `Replay Run: ${report.replayRunId} (${report.mode})`,
            `Recorded interactions: ${report.summary.totalRecorded}`,
            `Matched: ${report.summary.matched}, Missing: ${report.summary.missing}, Unexpected: ${report.summary.unexpected}`
          ]);
        } finally {
          dbSummary.close();
        }
      }
    );

  program
    .command("diff <sessionId> <replayId>")
    .description("Compare a recorded session with a replay run")
    .action((sessionIdArg: string, replayId: string) => {
      const opts = program.opts<{ dataDir?: string; json: boolean }>();
      const db = new CapsuleDatabase(getDataDir(opts.dataDir));
      try {
        const sessionId = resolveSessionId(db, sessionIdArg);
        const run = db.getReplayRun(replayId);
        if (!run || run.sessionId !== sessionId) {
          throw new CapsuleError("REPLAY_NOT_FOUND", `Replay run ${replayId} not found for session ${sessionId}`);
        }
        const events = db.getReplayEvents(replayId);
        printOutput({ run, events }, opts.json, [
          `Replay ${run.id} (${run.mode}) — ${run.status}`,
          `Summary: matched=${run.summary.matched}, mismatched=${run.summary.mismatched}, missing=${run.summary.missing}, unexpected=${run.summary.unexpected}`,
          ...events.map((e) => `  #${e.sequence} [${e.outcome}] ${JSON.stringify(e.details)}`)
        ]);
      } finally {
        db.close();
      }
    });

  program
    .command("daemon")
    .description("Manage the local Capsule engine daemon")
    .command("start")
    .description("Start the local Capsule engine HTTP/WebSocket server")
    .option("-p, --port <port>", "Loopback port (0 for random available)", "0")
    .action(async (cmdOpts: { port: string }) => {
      const opts = program.opts<{ dataDir?: string; json: boolean }>();
      const dataDir = getDataDir(opts.dataDir);
      const engine = new CapsuleEngine({ dataDir });
      const info = await engine.start(Number(cmdOpts.port) || 0);

      printOutput(info, opts.json, [
        `Capsule engine listening on http://${info.host}:${info.port}`,
        `PID: ${info.pid}`,
        `Data dir: ${dataDir}`
      ]);

      const shutdown = async () => {
        await engine.stop();
        process.exit(0);
      };
      process.on("SIGINT", () => void shutdown());
      process.on("SIGTERM", () => void shutdown());
    });

  const recordCmd = program.command("record").description("Control active recording via local engine");

  recordCmd
    .command("start")
    .description("Start a recording session on the running local engine")
    .requiredOption("-n, --name <name>", "Recording session name")
    .action(async (cmdOpts: { name: string }) => {
      const opts = program.opts<{ dataDir?: string; json: boolean }>();
      const dataDir = getDataDir(opts.dataDir);
      const info = readEngineRuntimeInfo(dataDir);
      if (!info) {
        throw new CapsuleError("ENGINE_NOT_RUNNING", "Capsule daemon is not running. Run 'capsule daemon start' first.");
      }

      const db = new CapsuleDatabase(dataDir);
      const project = db.upsertProject({
        name: path.basename(process.cwd()),
        rootPath: process.cwd()
      });
      db.close();

      const res = await fetch(`http://${info.host}:${info.port}/api/v1/sessions`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${info.token}`
        },
        body: JSON.stringify({ projectId: project.id, name: cmdOpts.name })
      });
      const data = (await res.json()) as { session?: { id: string; name: string }; message?: string };
      if (!res.ok || !data.session) {
        throw new CapsuleError("RECORD_START_FAILED", data.message ?? `HTTP ${res.status}`);
      }
      printOutput(data.session, opts.json, [
        `Recording started: ${data.session.name} (${data.session.id})`
      ]);
    });

  recordCmd
    .command("stop")
    .description("Stop the active recording session on the running local engine")
    .action(async () => {
      const opts = program.opts<{ dataDir?: string; json: boolean }>();
      const dataDir = getDataDir(opts.dataDir);
      const info = readEngineRuntimeInfo(dataDir);
      if (!info) {
        throw new CapsuleError("ENGINE_NOT_RUNNING", "Capsule daemon is not running.");
      }

      const listRes = await fetch(`http://${info.host}:${info.port}/api/v1/sessions`, {
        headers: { authorization: `Bearer ${info.token}` }
      });
      const listData = (await listRes.json()) as { sessions: Array<{ id: string; status: string }> };
      const active = listData.sessions.find((s) => s.status === "RECORDING");
      if (!active) {
        throw new CapsuleError("NO_ACTIVE_SESSION", "No active recording session found");
      }

      const stopRes = await fetch(`http://${info.host}:${info.port}/api/v1/sessions/${active.id}/stop`, {
        method: "POST",
        headers: { authorization: `Bearer ${info.token}` }
      });
      const stopData = (await stopRes.json()) as { session?: { id: string; eventCount: number }; message?: string };
      if (!stopRes.ok || !stopData.session) {
        throw new CapsuleError("RECORD_STOP_FAILED", stopData.message ?? `HTTP ${stopRes.status}`);
      }

      printOutput(stopData.session, opts.json, [
        `Recording stopped: ${stopData.session.id} (${stopData.session.eventCount} events)`
      ]);
    });

  program
    .command("run")
    .description("Run a command with Capsule environment variables configured")
    .option("-n, --name <name>", "Session name", "cli-run")
    .argument("<command...>", "Command and arguments to execute")
    .action(async (cmdArgs: string[], cmdOpts: { name: string }) => {
      const opts = program.opts<{ dataDir?: string; json: boolean }>();
      const dataDir = getDataDir(opts.dataDir);
      const db = new CapsuleDatabase(dataDir);
      const project = db.upsertProject({
        name: path.basename(process.cwd()),
        rootPath: process.cwd()
      });
      const session = db.createSession({
        projectId: project.id,
        name: cmdOpts.name,
        status: "RECORDING"
      });
      db.close();

      const [bin, ...args] = cmdArgs;
      if (!bin) {
        throw new CapsuleError("INVALID_COMMAND", "No command provided to run");
      }

      const req = createRequire(import.meta.url);
      const registerUrl = pathToFileURL(req.resolve("@capsule/sdk/register")).href;
      const existingNodeOpts = process.env.NODE_OPTIONS ?? "";

      const exitCode = await new Promise<number>((resolve, reject) => {
        const child = spawn(bin, args, {
          stdio: "inherit",
          env: {
            ...process.env,
            NODE_OPTIONS: `${existingNodeOpts} --import ${registerUrl}`.trim(),
            CAPSULE_DATA_DIR: dataDir,
            CAPSULE_SESSION_ID: session.id,
            CAPSULE_RECORDING: "1"
          }
        });
        child.on("error", reject);
        child.on("exit", (code) => resolve(code ?? 1));
      });

      const dbAfter = new CapsuleDatabase(dataDir);
      const events = dbAfter.getSessionEvents(session.id);
      dbAfter.updateSessionStatus(session.id, "COMPLETED", new Date().toISOString(), events.length);
      dbAfter.close();

      process.exitCode = exitCode;
    });

  program
    .command("cleanup")
    .description("Recover incomplete sessions and prune orphaned blob files")
    .action(() => {
      const opts = program.opts<{ dataDir?: string; json: boolean }>();
      const db = new CapsuleDatabase(getDataDir(opts.dataDir));
      const recovered = db.recoverIncompleteSessions();
      const prunedBlobs = db.pruneOrphanedBlobs();
      db.close();

      printOutput(
        { recoveredCount: recovered.length, prunedBlobs },
        opts.json,
        [
          `Recovered incomplete sessions: ${recovered.length}`,
          `Pruned orphaned blobs: ${prunedBlobs}`
        ]
      );
    });

  return program;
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
  createProgram()
    .parseAsync(process.argv)
    .catch((err: unknown) => {
      const message = err instanceof Error ? err.message : String(err);
      process.stderr.write(`Error: ${message}\n`);
      process.exit(1);
    });
}
