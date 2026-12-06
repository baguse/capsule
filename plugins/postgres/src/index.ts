import type { CapsulePlugin, CapsulePluginContext } from "@capsule/plugin-sdk";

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
  private active = false;
  readonly capturedQueries: PostgresQueryRecord[] = [];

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
      if (!this.active) {
        return origQuery(text, values);
      }

      const start = performance.now();
      try {
        const res = await origQuery(text, values);
        this.capturedQueries.push({
          sql: text,
          paramCount: values?.length ?? 0,
          rowCount: res.rowCount ?? res.rows?.length ?? undefined,
          durationMs: Number((performance.now() - start).toFixed(3))
        });
        return res;
      } catch (err) {
        this.capturedQueries.push({
          sql: text,
          paramCount: values?.length ?? 0,
          durationMs: Number((performance.now() - start).toFixed(3)),
          error: err instanceof Error ? err.message : String(err)
        });
        this.context?.log("warn", "PostgreSQL query failed");
        throw err;
      }
    };

    return client;
  }
}
