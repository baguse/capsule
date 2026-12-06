# Checkout Failure Example

Demonstrates zero-config recording and offline strict replay of a failing payment gateway call using `capsule`.

## Record the failure

```bash
node ../../apps/cli/dist/index.js run --name checkout-bug -- node checkout-app.mjs
node ../../apps/cli/dist/index.js export latest --output checkout-bug.capsule
```

## Replay offline (no payment server running)

```bash
node ../../apps/cli/dist/index.js replay checkout-bug.capsule -- node checkout-app.mjs --replay
```
