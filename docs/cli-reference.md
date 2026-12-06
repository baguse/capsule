# CLI Reference

Global options:
- `--data-dir <path>`: Override local `.capsule` storage directory
- `--json`: Output machine-readable JSON

Commands:
- `capsule doctor`: Check Node.js version, storage path, and session counts
- `capsule init [--name <name>]`: Register the current directory as a Capsule project
- `capsule sessions`: List recorded and imported sessions
- `capsule inspect <sessionId|latest>`: Inspect session metadata and recorded events
- `capsule export <sessionId|latest> -o <file>`: Export a session to a `.capsule` archive
- `capsule import <file>`: Validate and import a `.capsule` archive
- `capsule replay <file|sessionId|latest> [--mode strict|mock|permissive] [--speed <n>]`: Replay a session
- `capsule diff <sessionId|latest> <replayId>`: Inspect replay run summary and events
- `capsule daemon start [--port <n>]`: Start the loopback local engine HTTP/WebSocket API
- `capsule record start --name <name>`: Start a recording on the running daemon
- `capsule record stop`: Stop the active recording on the running daemon
- `capsule run [--name <name>] -- <command...>`: Run a command with Capsule environment variables
- `capsule cleanup`: Recover incomplete sessions and prune orphaned blob files
