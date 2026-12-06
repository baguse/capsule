import { CapsuleError } from "@capsule/core";

export type PluginCapability = "http" | "queue" | "database" | "custom";

export interface CapsulePluginContext {
  log: (level: "info" | "warn" | "error", message: string, meta?: Record<string, unknown>) => void;
}

export interface CapsulePlugin {
  name: string;
  version: string;
  capabilities: PluginCapability[];
  initialize(context: CapsulePluginContext): Promise<void>;
  startRecording?(): Promise<void>;
  stopRecording?(): Promise<void>;
  dispose?(): Promise<void>;
}

const SEMVER_RE = /^\d+\.\d+\.\d+(-[a-zA-Z0-9.-]+)?$/;

export class PluginRegistry {
  private readonly plugins = new Map<string, CapsulePlugin>();
  private readonly context: CapsulePluginContext;

  constructor(context: CapsulePluginContext) {
    this.context = context;
  }

  async register(plugin: CapsulePlugin): Promise<boolean> {
    if (!SEMVER_RE.test(plugin.version)) {
      throw new CapsuleError(
        "INVALID_PLUGIN_VERSION",
        `Plugin ${plugin.name} has invalid semver version: ${plugin.version}`
      );
    }
    if (this.plugins.has(plugin.name)) {
      throw new CapsuleError("DUPLICATE_PLUGIN", `Plugin already registered: ${plugin.name}`);
    }

    try {
      await plugin.initialize(this.context);
      this.plugins.set(plugin.name, plugin);
      return true;
    } catch (err) {
      this.context.log("error", `Plugin ${plugin.name} failed during initialize`, {
        error: err instanceof Error ? err.message : String(err)
      });
      return false;
    }
  }

  list(): CapsulePlugin[] {
    return Array.from(this.plugins.values());
  }

  async startAll(): Promise<void> {
    for (const plugin of this.plugins.values()) {
      if (!plugin.startRecording) continue;
      try {
        await plugin.startRecording();
      } catch (err) {
        this.context.log("error", `Plugin ${plugin.name} failed on startRecording`, {
          error: err instanceof Error ? err.message : String(err)
        });
      }
    }
  }

  async stopAll(): Promise<void> {
    for (const plugin of this.plugins.values()) {
      if (!plugin.stopRecording) continue;
      try {
        await plugin.stopRecording();
      } catch (err) {
        this.context.log("error", `Plugin ${plugin.name} failed on stopRecording`, {
          error: err instanceof Error ? err.message : String(err)
        });
      }
    }
  }

  async disposeAll(): Promise<void> {
    for (const plugin of this.plugins.values()) {
      if (!plugin.dispose) continue;
      try {
        await plugin.dispose();
      } catch (err) {
        this.context.log("error", `Plugin ${plugin.name} failed on dispose`, {
          error: err instanceof Error ? err.message : String(err)
        });
      }
    }
    this.plugins.clear();
  }
}
