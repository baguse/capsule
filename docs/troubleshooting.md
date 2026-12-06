# Troubleshooting

- **`StrictReplayError: Strict replay blocked unexpected outbound request`**: Your application made an outbound HTTP call that was not present in the recorded session (or differed in method, URL, query, or body). Run `capsule inspect <session>` to compare the recorded request.
- **`Capsule daemon is not running`**: Start the local engine with `capsule daemon start` before using `capsule record start/stop`.
- **Recovering after a crash**: Run `capsule cleanup` to mark incomplete sessions as `RECOVERABLE` and prune orphaned blob files.
