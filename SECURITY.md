# Security Policy

## Local-First & Privacy Defaults

- **Redaction before persistence**: Sensitive headers (`authorization`, `proxy-authorization`, `cookie`, `set-cookie`, `x-api-key`, `api-key`) and JSON keys (`password`, `access_token`, `refresh_token`, `client_secret`, `secret`, `api_key`, `apiKey`) are replaced with `[REDACTED]` before writing to SQLite or `.capsule` archives.
- **Loopback-only engine**: `CapsuleEngine` binds exclusively to loopback (`127.0.0.1` / `localhost` / `::1`) and requires a per-session 256-bit bearer token (`engine.json`, `0o600`).
- **Untrusted archives**: `.capsule` imports validate schemas, format versions, SHA-256 checksums, entry counts, decompressed size limits, and reject path traversal. No scripts or plugins are executed on import.
- **Strict replay**: Unmatched outbound requests are blocked by default in `strict` mode.

## Reporting Vulnerabilities

Please report security issues privately via the repository's security advisory process before public disclosure.
