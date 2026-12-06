import { describe, it, expect } from "vitest";
import { PluginRegistry } from "@capsule/plugin-sdk";
import { BullMqPlugin } from "./index.js";

describe("BullMqPlugin", () => {
  it("captures enqueued jobs while recording is active", async () => {
    const registry = new PluginRegistry({ log: () => {} });
    const plugin = new BullMqPlugin();
    expect(await registry.register(plugin)).toBe(true);
    await registry.startAll();

    const queue = plugin.wrapQueue({
      name: "checkout-webhooks",
      async add(_name: string, _data: unknown) {
        return { id: "job_1" };
      }
    });

    await queue.add("send-receipt", { orderId: "ord_1" });
    expect(plugin.capturedJobs).toHaveLength(1);
    expect(plugin.capturedJobs[0]?.queue).toBe("checkout-webhooks");
    expect(plugin.capturedJobs[0]?.jobName).toBe("send-receipt");

    await registry.stopAll();
  });
});
