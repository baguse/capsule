# Changelog

## 0.1.0 (2026-12-06)

- Initial monorepo setup (`pnpm` workspaces + Turborepo, TypeScript, Vitest, ESLint, CI).
- Core domain types, Zod schemas, SQLite + Drizzle ORM storage, and SHA-256 content-addressed blob store.
- Recording engine with pre-persistence redaction, monotonic sequencing, `@capsule/sdk`, `fetch` and `axios` instrumentation.
- Portable `.capsule` v1.0 ZIP archive export/import with checksum, path-traversal, and size-limit validation.
- HTTP replay engine (`strict`, `mock`, `permissive`) and structural response comparison.
- Local loopback HTTP/WebSocket engine (`@capsule/engine`) and `capsule` CLI (`@capsule/cli`).
- Tauri 2 + Svelte 5 + Tailwind CSS desktop application (`@capsule/desktop`).
