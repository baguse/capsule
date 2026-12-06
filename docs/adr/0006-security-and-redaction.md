# ADR 0006: Security, Privacy, and Redaction by Default

## Status
Accepted

## Context
Recorded HTTP traffic frequently contains bearer tokens, cookies, API keys, passwords, and payment credentials. Hiding sensitive fields only in the UI would still leak secrets into SQLite and exported `.capsule` files.

## Decision
Apply redaction in the normalization pipeline *before* any event or blob is persisted to SQLite or written to disk. Default redaction rules cover sensitive headers (`authorization`, `proxy-authorization`, `cookie`, `set-cookie`, `x-api-key`, `api-key`) and sensitive JSON fields (`password`, `access_token`, `refresh_token`, `client_secret`, `secret`), with user-configurable header lists, JSON paths, host/path exclusions, and body-capture toggles.

## Consequences
- Unredacted secrets are never written to SQLite, `.capsule` archives, or structured logs.
- Redaction metadata is recorded on each event so replay and inspection remain transparent about what was redacted.
