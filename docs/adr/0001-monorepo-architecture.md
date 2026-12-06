# ADR 0001: Monorepo Architecture

## Status
Accepted

## Context
Capsule consists of a shared TypeScript recording/replay engine, an instrumentation SDK, a portable archive format, a SQLite storage layer, a CLI, and a future Tauri desktop application. Splitting these into separate repositories would slow down schema and protocol evolution and risk version drift.

## Decision
Use a single `pnpm` workspace monorepo orchestrated with Turborepo (`turbo.json`).
Packages are organized by responsibility under `packages/` (`core`, `schema`, `storage`, `recorder`, `archive`, `replay`, `instrumentation`, `sdk`, `engine`, `protocol`, `plugin-sdk`), applications under `apps/` (`cli`, `desktop`), and adapters under `plugins/`.

## Consequences
- Shared TypeScript types and Zod schemas are imported directly across packages via `workspace:*`.
- Turborepo caches builds and test runs in dependency order.
- CLI and Desktop can share the exact same TypeScript engine without duplicating business logic.
