# ADR 0004: Portable `.capsule` Archive Format

## Status
Accepted

## Context
Capsule's core promise is portability: a developer must be able to export a recording on one machine and import/replay it on another OS without external servers. Imported archives are untrusted input.

## Decision
Use a versioned ZIP archive (`.capsule`) containing:
- `manifest.json` (format version, producer, runtime, event/blob counts, redaction flag)
- `metadata.json` (session and project metadata)
- `events/events.ndjson` (newline-delimited normalized events)
- `blobs/<blob-id>.bin` (binary/large payload files)
- `checksums.json` (SHA-256 digests for all archive files)

On import, validate the manifest schema and format version, reject path traversal entries (`..`, absolute paths), enforce decompressed size and entry count limits (zip-bomb protection), verify all SHA-256 checksums, and validate blob references before committing to SQLite.

## Consequences
- Human-inspectable, standard ZIP container with strict integrity verification.
- Format versioning (`1.0`) enables future migrations and clear errors for unsupported versions.
- Zero automatic script or plugin execution on import.
