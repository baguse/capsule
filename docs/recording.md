# Recording

Capsule records outbound HTTP interactions explicitly via `@capsule/sdk` or `capsule run -- <command>`:

- **Lifecycle**: `IDLE -> RECORDING -> STOPPING -> FINALIZING -> COMPLETED` (with `RECOVERABLE` crash recovery on restart).
- **Ordering**: Events receive both a wall-clock ISO timestamp and a monotonic `sequence` + `relativeTimeMs`.
- **Redaction**: Headers (`authorization`, `cookie`, `x-api-key`, etc.) and JSON fields (`password`, `access_token`, `secret`, etc.) are replaced with `[REDACTED]` before persistence.
- **Large & Binary Bodies**: Payloads larger than 64 KB or binary responses are stored as content-addressed `.bin` files in `blobs/`.
