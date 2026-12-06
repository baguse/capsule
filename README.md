# Capsule

**Capture once. Replay anywhere.**

Capsule is a local-first, open-source developer tool that captures Node.js outbound HTTP integration interactions, redacts sensitive credentials before persistence, exports portable `.capsule` archives, and replays recorded dependencies locally without contacting external services.

## Features (MVP)

- **Explicit Node.js SDK (`@capsule/sdk`)**: `init`, `startRecording`, `stopRecording`, and `instrumentAxios` with native `fetch` and Axios support.
- **Privacy by Default**: Sensitive headers (`authorization`, `cookie`, `x-api-key`, etc.) and JSON fields (`password`, `access_token`, `secret`, etc.) are redacted before SQLite persistence.
- **Local-First Storage (`@capsule/storage`)**: SQLite (WAL mode) via Drizzle ORM + content-addressed SHA-256 blob storage.
- **Portable `.capsule` Archives (`@capsule/archive`)**: Versioned ZIP archives (`manifest.json`, `metadata.json`, `events/events.ndjson`, `blobs/*.bin`, `checksums.json`) with schema, version, checksum, path-traversal, and size-limit validation.
- **Honest HTTP Replay (`@capsule/replay`)**: `strict` (default), `mock`, and explicit opt-in `permissive` modes, with `MATCHED`, `MISSING`, and `UNEXPECTED` reporting plus JSON/header/binary response comparison.
- **CLI (`@capsule/cli`) & Desktop (`@capsule/desktop`)**: First-class `capsule` CLI and Tauri 2 + Svelte 5 desktop UI backed by the shared TypeScript local engine (`@capsule/engine`).

## Quick Start

```bash
pnpm install
pnpm build
pnpm test
```

See [docs/getting-started.md](docs/getting-started.md) and [docs/cli-reference.md](docs/cli-reference.md).
