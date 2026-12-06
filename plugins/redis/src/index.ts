import type { CapsulePlugin, CapsulePluginContext } from "@capsule/plugin-sdk";
import type { Recorder } from "@capsule/recorder";
import type { DependencyReplayer } from "@capsule/replay";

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
  private readonly recorder: Recorder | undefined;
  private active = false;
  readonly capturedCommands: RedisCommandRecord[] = [];

  constructor(recorder?: Recorder) {
    this.recorder = recorder;
  }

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
      if (!this.active && this.recorder?.getStatus() !== "RECORDING") {
        return origSend(args);
      }
      const cmd = (args[0] ?? "").toUpperCase();
      const sanitizedArgs = SENSITIVE_COMMANDS.has(cmd)
        ? args.slice(1).map(() => "[REDACTED]")
        : args.slice(1);

      const callEvt = this.recorder?.recordDependencyCall({
        source: this.name,
        kind: "redis",
        operation: cmd,
        target: sanitizedArgs[0],
        input: sanitizedArgs
      });

      const start = performance.now();
      try {
        const res = await origSend(args);
        const durationMs = Number((performance.now() - start).toFixed(3));
        this.capturedCommands.push({ command: cmd, args: sanitizedArgs, durationMs });
        if (callEvt) {
          this.recorder?.recordDependencyResult({
            source: this.name,
            parentEventId: callEvt.id,
            kind: "redis",
            operation: cmd,
            output: res,
            durationMs
          });
        }
        return res;
      } catch (err) {
        const durationMs = Number((performance.now() - start).toFixed(3));
        const message = err instanceof Error ? err.message : String(err);
        this.capturedCommands.push({ command: cmd, args: sanitizedArgs, durationMs, error: message });
        if (callEvt) {
          this.recorder?.recordDependencyResult({
            source: this.name,
            parentEventId: callEvt.id,
            kind: "redis",
            operation: cmd,
            error: message,
            durationMs
          });
        }
        this.context?.log("warn", `Redis command ${cmd} failed`, { command: cmd });
        throw err;
      }
    };

    return client;
  }

  createReplayClient(replayer: DependencyReplayer): RedisLikeClient {
    return {
      async sendCommand(args: string[]): Promise<unknown> {
        const cmd = (args[0] ?? "").toUpperCase();
        const sanitizedArgs = SENSITIVE_COMMANDS.has(cmd)
          ? args.slice(1).map(() => "[REDACTED]")
          : args.slice(1);
        return replayer.replayCall({
          kind: "redis",
          operation: cmd,
          target: sanitizedArgs[0],
          input: sanitizedArgs
        });
      }
    };
  }
}
