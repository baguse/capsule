import type { CapsulePlugin, CapsulePluginContext } from "@capsule/plugin-sdk";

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
  private active = false;
  readonly capturedJobs: BullMqJobRecord[] = [];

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
      if (!this.active) {
        return origAdd(jobName, data, opts);
      }

      const start = performance.now();
      try {
        const res = await origAdd(jobName, data, opts);
        this.capturedJobs.push({
          queue: queue.name,
          jobName,
          data,
          durationMs: Number((performance.now() - start).toFixed(3))
        });
        return res;
      } catch (err) {
        this.capturedJobs.push({
          queue: queue.name,
          jobName,
          data,
          durationMs: Number((performance.now() - start).toFixed(3)),
          error: err instanceof Error ? err.message : String(err)
        });
        this.context?.log("warn", `BullMQ enqueue failed: ${queue.name}/${jobName}`);
        throw err;
      }
    };

    return queue;
  }
}
