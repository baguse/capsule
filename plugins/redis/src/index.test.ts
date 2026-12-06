import { describe, it, expect } from "vitest";
import { PluginRegistry } from "@capsule/plugin-sdk";
import { RedisPlugin } from "./index.js";

describe("RedisPlugin", () => {
  it("records commands and redacts AUTH arguments", async () => {
    const registry = new PluginRegistry({ log: () => {} });
    const plugin = new RedisPlugin();
    expect(await registry.register(plugin)).toBe(true);
    await registry.startAll();

    const mockClient = plugin.wrapClient({
      async sendCommand(args: string[]) {
        return args[0] === "GET" ? "val_1" : "OK";
      }
    });

    await mockClient.sendCommand(["AUTH", "super-secret-password"]);
    const val = await mockClient.sendCommand(["GET", "session:123"]);
    expect(val).toBe("val_1");

    expect(plugin.capturedCommands).toHaveLength(2);
    expect(plugin.capturedCommands[0]?.command).toBe("AUTH");
    expect(plugin.capturedCommands[0]?.args).toEqual(["[REDACTED]"]);
    expect(plugin.capturedCommands[1]?.command).toBe("GET");
    expect(plugin.capturedCommands[1]?.args).toEqual(["session:123"]);

    await registry.stopAll();
  });
});
