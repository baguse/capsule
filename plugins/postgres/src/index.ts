import type { CapsulePlugin, CapsulePluginContext } from "@capsule/plugin-sdk";
import type { Recorder } from "@capsule/recorder";
import type { DependencyReplayer } from "@capsule/replay";

export interface PostgresQueryRecord {
  sql: string;
  paramCount: number;
  rowCount?: number;
  durationMs: number;
  error?: string;
}

export interface PgLikeClient {
  query(text: string, values?: unknown[]): Promise<{ rowCount?: number | null; rows?: unknown[] }>;
}

export class PostgresPlugin implements CapsulePlugin {
  readonly name = "@capsule/plugin-postgres";
  readonly version = "0.1.0";
  readonly capabilities = ["database" as const];

  private context: CapsulePluginContext | undefined;
  private readonly recorder: Recorder | undefined;
  private active = false;
  readonly capturedQueries: PostgresQueryRecord[] = [];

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

  wrapClient<T extends PgLikeClient>(client: T): T {
    const origQuery = client.query.bind(client);

    client.query = async (text: string, values?: unknown[]) => {
      if (!this.active && this.recorder?.getStatus() !== "RECORDING") {
        return origQuery(text, values);
      }

      const paramCount = values?.length ?? 0;
      const callEvt = this.recorder?.recordDependencyCall({
        source: this.name,
        kind: "postgres",
        operation: text,
        input: { paramCount }
      });

      const start = performance.now();
      try {
        const res = await origQuery(text, values);
        const durationMs = Number((performance.now() - start).toFixed(3));
        this.capturedQueries.push({
          sql: text,
          paramCount,
          rowCount: res.rowCount ?? res.rows?.length ?? undefined,
          durationMs
        });
        if (callEvt) {
          this.recorder?.recordDependencyResult({
            source: this.name,
            parentEventId: callEvt.id,
            kind: "postgres",
            operation: text,
            output: { rowCount: res.rowCount ?? null, rows: res.rows ?? [] },
            durationMs
          });
        }
        return res;
      } catch (err) {
        const durationMs = Number((performance.now() - start).toFixed(3));
        const message = err instanceof Error ? err.message : String(err);
        this.capturedQueries.push({ sql: text, paramCount, durationMs, error: message });
        if (callEvt) {
          this.recorder?.recordDependencyResult({
            source: this.name,
            parentEventId: callEvt.id,
            kind: "postgres",
            operation: text,
            error: message,
            durationMs
          });
        }
        this.context?.log("warn", "PostgreSQL query failed");
        throw err;
      }
    };

    return client;
  }

  createReplayClient(replayer: DependencyReplayer): PgLikeClient {
    return {
      async query(text: string, values?: unknown[]) {
        const result = replayer.replayCall({
          kind: "postgres",
          operation: text,
          input: { paramCount: values?.length ?? 0 }
        });
        return (result as { rowCount?: number | null; rows?: unknown[] }) ?? {
          rowCount: 0,
          rows: []
        };
      }
    };
  }
}
