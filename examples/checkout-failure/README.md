# Checkout Failure Example

Demonstrates zero-config recording and offline strict replay of a failing payment gateway call using `capsule`.

## Record the failure

```bash
capsule run --name checkout-bug -- node checkout-app.mjs
capsule export latest --output checkout-bug.capsule
```

## Replay offline (no payment server running)

```bash
capsule replay checkout-bug.capsule -- node checkout-app.mjs --replay
```
