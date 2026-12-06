# Replay

Capsule supports three replay modes:

- `strict` (default): Every outbound request must match a recorded interaction; unexpected requests fail with `StrictReplayError` without touching the network.
- `mock`: Substitutes recorded responses and records unexpected requests in the replay report without throwing.
- `permissive`: Allows unmatched requests to pass through to the network only when `allowPassthrough: true` is explicitly configured.

Matching evaluates HTTP method, normalized URL, query parameters, non-ignored headers, semantic/strict body, and occurrence order. Timing can be `immediate` or `recorded` with `--speed <multiplier>`.
