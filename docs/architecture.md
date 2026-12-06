# Architecture

Capsule is organized as a `pnpm` + Turborepo monorepo where the CLI (`@capsule/cli`), SDK (`@capsule/sdk`), and Desktop UI (`@capsule/desktop`) share the same TypeScript engine:

- `@capsule/core`: Domain types, IDs, `MonotonicClock`, and typed errors.
- `@capsule/schema`: Zod schemas for events, `.capsule` manifests, metadata, checksums, and redaction.
- `@capsule/storage`: SQLite (WAL mode via `better-sqlite3` + Drizzle ORM) and SHA-256 content-addressed `BlobStore`.
- `@capsule/recorder`: Session lifecycle, monotonic sequencing, and pre-persistence `Redactor`.
- `@capsule/instrumentation`: `FetchAdapter` and `AxiosAdapter`.
- `@capsule/archive`: `.capsule` v1.0 ZIP export/import with integrity and security validation.
- `@capsule/replay`: Request matcher, `strict`/`mock`/`permissive` `ReplaySession`, and response comparator.
- `@capsule/engine` & `@capsule/protocol`: Loopback HTTP + WebSocket server with bearer-token authentication.
- `@capsule/plugin-sdk` & `@capsule/mcp`: Extension registry and local MCP server.
