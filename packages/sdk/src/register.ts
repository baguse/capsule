import { CapsuleDatabase } from "@capsule/storage";
import { Recorder } from "@capsule/recorder";
import { FetchAdapter } from "@capsule/instrumentation";

const dataDir = process.env.CAPSULE_DATA_DIR;
const sessionId = process.env.CAPSULE_SESSION_ID;
const recordingEnabled = process.env.CAPSULE_RECORDING === "1";

if (dataDir && sessionId && recordingEnabled) {
  const db = new CapsuleDatabase(dataDir);
  const session = db.getSession(sessionId);

  if (session && session.status === "RECORDING") {
    const recorder = new Recorder(db);
    recorder.attachToSession(session);
    const fetchAdapter = new FetchAdapter(recorder);
    fetchAdapter.install();

    const cleanup = () => {
      fetchAdapter.uninstall();
      db.close();
    };
    process.once("beforeExit", cleanup);
  } else {
    db.close();
  }
}
