# ADR 0003: Local-First Storage with SQLite and Content-Addressed Blobs

## Status
Accepted

## Context
Capsule is local-first and must persist recording events incrementally so that unexpected application crashes do not lose already-captured interactions. Large HTTP request/response bodies (including binary payloads) must not bloat SQLite JSON columns or exhaust memory.

## Decision
Use SQLite (via `better-sqlite3` and Drizzle ORM) for structured metadata (`projects`, `sessions`, `events`, `blobs`, `replay_runs`, `replay_events`, `settings`), with WAL mode enabled for concurrent reads and crash resilience. Store bodies exceeding a configurable threshold or binary payloads as content-addressed SHA-256 blob files on disk, referenced by checksum/ID from SQLite.

## Consequences
- Incremental event writes survive process termination.
- Queries on session timelines, sequence numbers, and correlation IDs remain fast.
- Content-addressed blobs deduplicate identical payloads and keep `.capsule` export streaming-friendly.
