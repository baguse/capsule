import { describe, it, expect } from "vitest";
import { PluginRegistry, type CapsulePlugin } from "./index.js";

describe("PluginRegistry", () => {
  it("validates semver and isolates failing plugins", async () => {
    const logs: string[] = [];
    const registry = new PluginRegistry({
      log: (_lvl, msg) => logs.push(msg)
    });

    await expect(
      registry.register({
        name: "bad-ver",
        version: "invalid",
        capabilities: ["custom"],
        async initialize() {}
      })
    ).rejects.toThrow();

    const failing: CapsulePlugin = {
      name: "broken-plugin",
      version: "1.0.0",
      capabilities: ["http"],
      async initialize() {
        throw new Error("boom");
      }
    };

    const healthy: CapsulePlugin = {
      name: "healthy-plugin",
      version: "1.0.0",
      capabilities: ["http"],
      async initialize() {},
      async startRecording() {
        throw new Error("start boom");
      }
    };

    expect(await registry.register(failing)).toBe(false);
    expect(await registry.register(healthy)).toBe(true);
    expect(registry.list().map((p) => p.name)).toEqual(["healthy-plugin"]);

    // Should not throw even when plugin startRecording throws
    await registry.startAll();
    expect(logs.length).toBeGreaterThanOrEqual(2);
  });
});
