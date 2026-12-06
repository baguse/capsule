import type { CapsulePlugin, CapsulePluginContext } from "@capsule/plugin-sdk";

export interface RedisCommandRecord {
  command: string;
  args: string[];
  durationMs: number;
  error?: string;
}

export interface RedisLikeClient {
  sendCommand(args: string[]): Promise<unknown>;
}

const SENSITIVE_COMMANDS = new Set(["AUTH", "ACL"]);

export class RedisPlugin implements CapsulePlugin {
  readonly name = "@capsule/plugin-redis";
  readonly version = "0.1.0";
  readonly capabilities = ["database" as const];

  private context: CapsulePluginContext | undefined;
  private active = false;
  readonly capturedCommands: RedisCommandRecord[] = [];

  async initialize(context: CapsulePluginContext): Promise<void> {
    this.context = context;
  }

  async startRecording(): Promise<void> {
    this.active = true;
  }

  async stopRecording(): Promise<void> {
    this.active = false;
  }

  wrapClient<T extends RedisLikeClient>(client: T): T {
    const origSend = client.sendCommand.bind(client);

    client.sendCommand = async (args: string[]): Promise<unknown> => {
      if (!this.active) {
        return origSend(args);
      }
      const cmd = (args[0] ?? "").toUpperCase();
      const sanitizedArgs = SENSITIVE_COMMANDS.has(cmd)
        ? args.slice(1).map(() => "[REDACTED]")
        : args.slice(1);

      const start = performance.now();
      try {
        const res = await origSend(args);
        this.capturedCommands.push({
          command: cmd,
          args: sanitizedArgs,
          durationMs: Number((performance.now() - start).toFixed(3))
        });
        return res;
      } catch (err) {
        this.capturedCommands.push({
          command: cmd,
          args: sanitizedArgs,
          durationMs: Number((performance.now() - start).toFixed(3)),
          error: err instanceof Error ? err.message : String(err)
        });
        this.context?.log("warn", `Redis command ${cmd} failed`, { command: cmd });
        throw err;
      }
    };

    return client;
  }
}
