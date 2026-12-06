import fs from "node:fs";
import type { ReplayMode } from "@capsule/core";
import { CapsuleDatabase } from "@capsule/storage";
import { ReplaySession } from "./replay-session.js";

const dataDir = process.env.CAPSULE_DATA_DIR;
const sessionId = process.env.CAPSULE_REPLAY_SESSION_ID;

if (dataDir && sessionId) {
  const db = new CapsuleDatabase(dataDir);
  const mode = (process.env.CAPSULE_REPLAY_MODE as ReplayMode | undefined) ?? "strict";
  const speed = Number(process.env.CAPSULE_REPLAY_SPEED ?? "1") || 1;
  const timing = process.env.CAPSULE_REPLAY_TIMING === "recorded" ? "recorded" : "immediate";
  const reportPath = process.env.CAPSULE_REPLAY_REPORT_PATH;

  const replay = new ReplaySession(db, {
    sessionId,
    mode,
    speed,
    timing
  });
  replay.start();

  let finished = false;
  const finalize = (failed = false) => {
    if (finished) return;
    finished = true;
    const report = replay.finish(failed);
    if (reportPath) {
      fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));
    }
    db.close();
  };

  process.once("beforeExit", () => finalize(false));
  process.once("uncaughtExceptionMonitor", () => finalize(true));
}
