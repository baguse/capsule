import { describe, it, expect } from "vitest";
import { PluginRegistry } from "@capsule/plugin-sdk";
import { PostgresPlugin } from "./index.js";

describe("PostgresPlugin", () => {
  it("captures SQL query metadata without leaking parameter values", async () => {
    const registry = new PluginRegistry({ log: () => {} });
    const plugin = new PostgresPlugin();
    expect(await registry.register(plugin)).toBe(true);
    await registry.startAll();

    const pg = plugin.wrapClient({
      async query(_sql: string, _values?: unknown[]) {
        return { rowCount: 1, rows: [{ id: 1 }] };
      }
    });

    await pg.query("SELECT id FROM users WHERE email = $1", ["secret@example.com"]);
    expect(plugin.capturedQueries).toHaveLength(1);
    expect(plugin.capturedQueries[0]?.sql).toBe("SELECT id FROM users WHERE email = $1");
    expect(plugin.capturedQueries[0]?.paramCount).toBe(1);
    expect(plugin.capturedQueries[0]?.rowCount).toBe(1);

    await registry.stopAll();
  });
});
