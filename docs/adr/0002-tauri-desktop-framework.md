# ADR 0002: Tauri Desktop Framework and Shared TypeScript Engine

## Status
Accepted

## Context
Capsule requires a cross-platform desktop application (Windows, macOS, Linux) as well as a first-class CLI and Node.js SDK. Reimplementing recording, matching, and replay logic in Rust would duplicate complex behavior and create divergence between CLI and Desktop.

## Decision
Use Tauri 2 + Svelte 5 + Tailwind CSS for the desktop shell, while keeping the core engine in TypeScript running on Node.js LTS (v24). The desktop app communicates with the local engine via a loopback HTTP/WebSocket API or managed sidecar, and the CLI imports the same engine libraries directly.

## Consequences
- Single source of truth for event normalization, redaction, archive handling, and HTTP replay.
- Faster iteration on the core vertical slice before building the desktop UI.
- Desktop startup and sidecar lifecycle management must be handled cleanly in Phase 4.
