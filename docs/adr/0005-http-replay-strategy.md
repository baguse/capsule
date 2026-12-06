# ADR 0005: HTTP Replay Strategy and Honest Classification

## Status
Accepted

## Context
Replay reliability is the primary engineering requirement. Applications may make requests in different orders, repeat identical requests, or make unexpected outbound calls when code changes. Silently forwarding unmatched requests to production is dangerous.

## Decision
Implement three explicit replay modes:
- `strict` (default): Every outbound HTTP request must match a recorded interaction; unmatched requests fail immediately without touching the network.
- `mock`: Substitutes recorded responses for matched requests and records mismatches/unexpected calls without failing the process.
- `permissive`: Allows unmatched requests to pass through to real services only when explicitly enabled by configuration.

Matching evaluates method, normalized URL, query parameters, configured headers, semantic/raw body, and occurrence order. Every interaction is classified as `MATCHED`, `MISMATCHED`, `MISSING`, `UNEXPECTED`, `SKIPPED`, `UNSUPPORTED`, or `ERROR`.

## Consequences
- Strict mode guarantees zero unintended external side effects during debugging.
- Honest reporting surfaces missing, unexpected, or diverged interactions clearly.
- Timing multipliers (`--speed`) are explicitly documented as delay scaling, not deterministic concurrency reproduction.
