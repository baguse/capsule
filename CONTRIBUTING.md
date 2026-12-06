# Contributing to Capsule

## Prerequisites

- Node.js 24 LTS
- pnpm 10+ (or 12+)
- Rust / Cargo (required only for building the Tauri 2 desktop shell)

## Development Commands

```bash
pnpm install
pnpm build
pnpm typecheck
pnpm lint
pnpm exec vitest run packages
pnpm exec vitest run tests/integration
```

## Guidelines

- Keep recording, replay, and archive validation deterministic and well-tested.
- Never log unredacted tokens, cookies, or credentials.
- Document significant architectural changes in `docs/adr/`.
