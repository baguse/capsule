import type { CapsulePlugin, CapsulePluginContext } from "@capsule/plugin-sdk";
import type { Recorder } from "@capsule/recorder";
import type { DependencyReplayer } from "@capsule/replay";

export interface BullMqJobRecord {
  queue: string;
  jobName: string;
  data: unknown;
  durationMs: number;
  error?: string;
}

export interface BullMqLikeQueue {
  name: string;
  add(name: string, data: unknown, opts?: Record<string, unknown>): Promise<unknown>;
}

export class BullMqPlugin implements CapsulePlugin {
  readonly name = "@capsule/plugin-bullmq";
  readonly version = "0.1.0";
  readonly capabilities = ["queue" as const];

  private context: CapsulePluginContext | undefined;
  private readonly recorder: Recorder | undefined;
  private active = false;
  readonly capturedJobs: BullMqJobRecord[] = [];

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

  wrapQueue<T extends BullMqLikeQueue>(queue: T): T {
    const origAdd = queue.add.bind(queue);

    queue.add = async (jobName: string, data: unknown, opts?: Record<string, unknown>) => {
      if (!this.active && this.recorder?.getStatus() !== "RECORDING") {
        return origAdd(jobName, data, opts);
      }

      const callEvt = this.recorder?.recordDependencyCall({
        source: this.name,
        kind: "bullmq",
        operation: jobName,
        target: queue.name,
        input: data
      });

      const start = performance.now();
      try {
        const res = await origAdd(jobName, data, opts);
        const durationMs = Number((performance.now() - start).toFixed(3));
        this.capturedJobs.push({ queue: queue.name, jobName, data, durationMs });
        if (callEvt) {
          this.recorder?.recordDependencyResult({
            source: this.name,
            parentEventId: callEvt.id,
            kind: "bullmq",
            operation: jobName,
            output: res,
            durationMs
          });
        }
        return res;
      } catch (err) {
        const durationMs = Number((performance.now() - start).toFixed(3));
        const message = err instanceof Error ? err.message : String(err);
        this.capturedJobs.push({ queue: queue.name, jobName, data, durationMs, error: message });
        if (callEvt) {
          this.recorder?.recordDependencyResult({
            source: this.name,
            parentEventId: callEvt.id,
            kind: "bullmq",
            operation: jobName,
            error: message,
            durationMs
          });
        }
        this.context?.log("warn", `BullMQ enqueue failed: ${queue.name}/${jobName}`);
        throw err;
      }
    };

    return queue;
  }

  createReplayQueue(queueName: string, replayer: DependencyReplayer): BullMqLikeQueue {
    return {
      name: queueName,
      async add(jobName: string, data: unknown) {
        return replayer.replayCall({
          kind: "bullmq",
          operation: jobName,
          target: queueName,
          input: data
        });
      }
    };
  }
}
