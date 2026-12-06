/* global console, fetch, performance */
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createCapsule } from "../packages/sdk/dist/index.js";

const ITERATIONS = 100;

const server = http.createServer((_req, res) => {
  res.writeHead(200, { "content-type": "application/json" });
  res.end(JSON.stringify({ ok: true, items: [1, 2, 3] }));
});

await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const { port } = server.address();
const url = `http://127.0.0.1:${port}/ping`;

const baselineStart = performance.now();
for (let i = 0; i < ITERATIONS; i++) {
  const res = await fetch(url);
  await res.json();
}
const baselineMs = performance.now() - baselineStart;

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "capsule-bench-"));
const sdk = createCapsule();
await sdk.init({ project: tmpDir, dataDir: tmpDir });
await sdk.startRecording({ name: "bench" });

const recordedStart = performance.now();
for (let i = 0; i < ITERATIONS; i++) {
  const res = await fetch(url);
  await res.json();
}
const recordedMs = performance.now() - recordedStart;

await sdk.stopRecording();
await sdk.dispose();
fs.rmSync(tmpDir, { recursive: true, force: true });
server.close();

console.log(
  JSON.stringify(
    {
      iterations: ITERATIONS,
      baselineMs: Number(baselineMs.toFixed(2)),
      recordedMs: Number(recordedMs.toFixed(2)),
      perRequestOverheadMs: Number(((recordedMs - baselineMs) / ITERATIONS).toFixed(3))
    },
    null,
    2
  )
);
