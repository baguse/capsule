# Configuration

## Redaction Config

Passed to `capsule.init({ recording: { redaction: ... } })`:

- `headers`: Header names to redact (default includes `authorization`, `proxy-authorization`, `cookie`, `set-cookie`, `x-api-key`, `api-key`).
- `sensitiveKeys`: JSON keys redacted recursively.
- `jsonPaths`: Specific JSON paths (e.g. `$.payment.cardNumber`, `$.credentials.*`).
- `captureBodies`: Boolean toggle to omit all request/response bodies.
- `maxBodySizeBytes`: Maximum body size before omission (default 5 MB).
- `excludedHosts` / `excludedPaths`: URLs skipped during recording.
