# Getting Started

## Instrument a Node.js Application

```ts
import { capsule } from "@capsule/sdk";

await capsule.init({
  project: process.cwd()
});

await capsule.startRecording({ name: "checkout-failure" });

// Run your application code making fetch (or instrumented axios) calls
await fetch("https://api.example.com/checkout", { method: "POST", body: "{}" });

await capsule.stopRecording();
await capsule.dispose();
```

## Export, Share, Import, and Replay

```bash
capsule export latest --output checkout-failure.capsule
capsule import checkout-failure.capsule
capsule inspect latest
capsule replay checkout-failure.capsule --mode strict
```
