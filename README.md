# Capsule

**Capture once. Replay anywhere.**

Capsule is a local-first, open-source developer tool that captures Node.js outbound HTTP integration interactions, redacts sensitive credentials before persistence, exports portable `.capsule` archives, and replays recorded dependencies locally without contacting external services.

---

## Features

- **Zero-Config CLI (`capsule run` / `capsule replay`)**: Instrument and replay unmodified Node.js applications via `--import` preload hooks.
- **Explicit Node.js SDK (`@capsule/sdk`)**: Programmatic `init`, `startRecording`, `stopRecording`, `instrumentAxios`, and `instrumentNodeHttp` APIs.
- **Privacy by Default**: Sensitive headers (`authorization`, `cookie`, `x-api-key`, etc.) and JSON fields (`password`, `access_token`, `secret`, etc.) are redacted before SQLite persistence.
- **Local-First Storage (`@capsule/storage`)**: SQLite (WAL mode via Drizzle ORM) + content-addressed SHA-256 blob storage.
- **Portable `.capsule` Archives (`@capsule/archive`)**: Versioned ZIP archives (`manifest.json`, `metadata.json`, `events/events.ndjson`, `blobs/*.bin`, `checksums.json`) with schema, version, checksum, path-traversal, and size-limit validation.
- **Honest HTTP Replay (`@capsule/replay`)**: `strict` (default), `mock`, and explicit opt-in `permissive` modes, with `MATCHED`, `MISSING`, and `UNEXPECTED` reporting plus JSON/header/binary response comparison.
- **Desktop App (`@capsule/desktop`) & Local Engine (`@capsule/engine`)**: Tauri 2 + Svelte 5 desktop UI backed by a loopback HTTP/WebSocket engine with bearer-token authentication.
- **Plugin SDK & MCP Server**: Extensible `@capsule/plugin-sdk` (with Redis, BullMQ, and PostgreSQL adapters) and local stdio MCP server (`@capsule/mcp`).

---

## Installation & Setup

### Prerequisites

- **Node.js 24 LTS** (or newer)
- **pnpm 10+** (or 12+)
- **Rust / Cargo** (only required to build the Tauri 2 desktop app)

### Build from Source

```bash
pnpm install
pnpm build
```

Verify the workspace:

```bash
pnpm typecheck
pnpm lint
pnpm exec vitest run packages plugins
pnpm exec vitest run tests/integration tests/e2e
```

---

## Usage

### 1. Zero-Config CLI Workflow (`capsule run` & `capsule replay`)

You can record and replay any Node.js script without modifying its source code.

#### Record a failing scenario

```bash
# Run your Node.js app with Capsule instrumentation enabled
node apps/cli/dist/index.js run --name checkout-bug -- node your-app.js

# List recorded sessions
node apps/cli/dist/index.js sessions

# Inspect captured events in the latest session
node apps/cli/dist/index.js inspect latest
```

#### Export & share the `.capsule` archive

```bash
node apps/cli/dist/index.js export latest --output checkout-bug.capsule
```

#### Import & replay offline on another machine

```bash
# Import into local storage (validates schema, version, and SHA-256 checksums)
node apps/cli/dist/index.js import checkout-bug.capsule

# Replay in strict mode (blocks any unexpected outbound requests)
node apps/cli/dist/index.js replay checkout-bug.capsule -- node your-app.js
```

Replay options:
- `--mode <strict|mock|permissive>`:
  - `strict` (default): Throws `StrictReplayError` on any unmatched outbound request without touching the network.
  - `mock`: Substitutes recorded responses and logs unexpected requests in the report without throwing.
  - `permissive`: Allows unmatched requests to pass through only when explicitly enabled.
- `--timing <immediate|recorded>`: Return responses immediately or simulate recorded latency.
- `--speed <multiplier>`: Scale recorded latency (e.g., `--speed 2` halves recorded delays).
- `--data-dir <path>`: Override the local `.capsule` storage directory.
- `--json`: Output machine-readable JSON.

Try the included demo in [examples/checkout-failure/README.md](file:///Users/mac/projects/capsule/examples/checkout-failure/README.md):

```bash
cd examples/checkout-failure
node ../../apps/cli/dist/index.js run --name checkout-bug -- node checkout-app.mjs
node ../../apps/cli/dist/index.js export latest --output checkout-bug.capsule
node ../../apps/cli/dist/index.js replay checkout-bug.capsule -- node checkout-app.mjs --replay
```

---

### 2. Programmatic Node.js SDK (`@capsule/sdk`)

Use `@capsule/sdk` directly when you want explicit control over recording boundaries or Axios / `node:http` instances.

#### Recording with `fetch`, `axios`, and `node:http`

```ts
import axios from "axios";
import { capsule } from "@capsule/sdk";

await capsule.init({
  project: process.cwd(),
  recording: {
    enabled: true,
    redaction: {
      headers: ["authorization", "cookie", "x-api-key"],
      jsonPaths: ["$.payment.cardNumber", "$.credentials.*"],
      excludedHosts: ["metrics.internal"],
      excludedPaths: ["/health"]
    }
  }
});

// Optional: instrument an Axios instance and/or Node's http/https modules
const api = axios.create({ baseURL: "https://api.example.com" });
capsule.instrumentAxios(api);
capsule.instrumentNodeHttp();

const session = await capsule.startRecording({ name: "checkout-failure" });

// Outbound calls made here are captured and redacted before SQLite persistence
await fetch("https://api.example.com/checkout", {
  method: "POST",
  headers: { "content-type": "application/json", authorization: "Bearer secret" },
  body: JSON.stringify({ orderId: "ord_123", password: "secret" })
});

await capsule.stopRecording();
await capsule.dispose();
```

#### Programmatic Replay in Tests (`@capsule/replay`)

```ts
import { CapsuleDatabase } from "@capsule/storage";
import { importCapsuleArchive } from "@capsule/archive";
import { ReplaySession } from "@capsule/replay";

const db = new CapsuleDatabase("./.capsule");
const { session } = await importCapsuleArchive(db, {
  archivePath: "./checkout-failure.capsule"
});

const replay = new ReplaySession(db, {
  sessionId: session.id,
  mode: "strict"
});
replay.start();

try {
  // Run your application code offline against recorded responses
  const res = await fetch("https://api.example.com/checkout", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ orderId: "ord_123", password: "[REDACTED]" })
  });
  console.log("Replayed status:", res.status);
} finally {
  const report = replay.finish();
  console.log(report.summary);
  db.close();
}
```

---

### 3. Local Engine Daemon & Desktop Application

The CLI and Desktop app communicate with the same loopback-only local engine (`127.0.0.1` + 256-bit bearer token stored in `<dataDir>/engine.json`).

#### Start the local engine daemon

```bash
node apps/cli/dist/index.js daemon start
```

Control recording against the running daemon from another terminal:

```bash
node apps/cli/dist/index.js record start --name checkout-bug
# ...reproduce the issue...
node apps/cli/dist/index.js record stop
```

#### Run or build the Tauri Desktop App

Development mode (Vite + Svelte 5):

```bash
pnpm --filter @capsule/desktop dev
```

Build native macOS `.app` bundle:

```bash
pnpm --filter @capsule/desktop exec tauri build --bundles app
```

In the desktop UI, open **Settings**, enter the `http://127.0.0.1:<port>` URL and `token` from `<dataDir>/engine.json`, and click **Save & Connect** (when launched inside Tauri, it also auto-discovers `engine.json` in the app data directory).

---

### 4. MCP Server for AI Coding Agents (`@capsule/mcp`)

Capsule includes a local JSON-RPC 2.0 stdio MCP server (`capsule-mcp`) so AI coding agents can inspect recorded sessions and run safe offline replays (`allowPassthrough: false` enforced):

```bash
CAPSULE_DATA_DIR=/path/to/project/.capsule node packages/mcp/dist/index.js
```

Available MCP tools:
- `capsule_list_sessions`
- `capsule_get_session`
- `capsule_list_events`
- `capsule_get_event`
- `capsule_replay_session`
- `capsule_get_replay_result`
- `capsule_compare_replays`

---

### 5. Maintenance & Diagnostics

```bash
# Check environment, SQLite storage, and session counts
node apps/cli/dist/index.js doctor

# Recover incomplete sessions after a crash and prune orphaned blob files
node apps/cli/dist/index.js cleanup
```

---

## Documentation

- [Getting Started](file:///Users/mac/projects/capsule/docs/getting-started.md)
- [Architecture](file:///Users/mac/projects/capsule/docs/architecture.md)
- [Recording](file:///Users/mac/projects/capsule/docs/recording.md)
- [Replay](file:///Users/mac/projects/capsule/docs/replay.md)
- [`.capsule` Archive Format](file:///Users/mac/projects/capsule/docs/capsule-format.md)
- [CLI Reference](file:///Users/mac/projects/capsule/docs/cli-reference.md)
- [Configuration](file:///Users/mac/projects/capsule/docs/configuration.md)
- [Troubleshooting](file:///Users/mac/projects/capsule/docs/troubleshooting.md)
- [Security Policy](file:///Users/mac/projects/capsule/SECURITY.md)
- [Architecture Decision Records](file:///Users/mac/projects/capsule/docs/adr/0001-monorepo-architecture.md)
