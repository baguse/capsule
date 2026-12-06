import path from "node:path";
import type { AxiosInstance } from "axios";
import { CapsuleError, type ProjectRecord, type SessionRecord } from "@capsule/core";
import type { RedactionConfig } from "@capsule/schema";
import { CapsuleDatabase } from "@capsule/storage";
import { Recorder } from "@capsule/recorder";
import { AxiosAdapter, FetchAdapter, NodeHttpAdapter } from "@capsule/instrumentation";

export interface CapsuleInitOptions {
  project?: string;
  projectName?: string;
  dataDir?: string;
  recording?: {
    enabled?: boolean;
    fetch?: boolean;
    redaction?: Partial<RedactionConfig>;
  };
}

export interface StartRecordingOptions {
  name: string;
  metadata?: Record<string, unknown>;
}

export class CapsuleClient {
  private db: CapsuleDatabase | undefined;
  private recorder: Recorder | undefined;
  private fetchAdapter: FetchAdapter | undefined;
  private nodeHttpAdapter: NodeHttpAdapter | undefined;
  private axiosAdapters: AxiosAdapter[] = [];
  private project: ProjectRecord | undefined;
  private initialized = false;

  async init(options: CapsuleInitOptions = {}): Promise<void> {
    if (this.initialized) return;

    const projectRoot = path.resolve(options.project ?? process.cwd());
    const projectName = options.projectName ?? path.basename(projectRoot);
    const dataDir = options.dataDir ?? path.join(projectRoot, ".capsule");

    this.db = new CapsuleDatabase(dataDir);
    this.project = this.db.upsertProject({
      name: projectName,
      rootPath: projectRoot
    });
    this.recorder = new Recorder(this.db, options.recording?.redaction);

    const enableFetch = options.recording?.enabled !== false && options.recording?.fetch !== false;
    if (enableFetch) {
      this.fetchAdapter = new FetchAdapter(this.recorder);
      this.fetchAdapter.install();
    }

    this.initialized = true;
  }

  instrumentAxios(instance: AxiosInstance): void {
    this.assertInitialized();
    const adapter = new AxiosAdapter(this.recorder!, instance);
    adapter.install();
    this.axiosAdapters.push(adapter);
  }

  instrumentNodeHttp(): void {
    this.assertInitialized();
    if (this.nodeHttpAdapter) return;
    this.nodeHttpAdapter = new NodeHttpAdapter(this.recorder!);
    this.nodeHttpAdapter.install();
  }

  async startRecording(options: StartRecordingOptions): Promise<SessionRecord> {
    this.assertInitialized();
    return this.recorder!.startSession({
      projectId: this.project!.id,
      name: options.name,
      metadata: options.metadata
    });
  }

  async stopRecording(): Promise<SessionRecord> {
    this.assertInitialized();
    return this.recorder!.stopSession();
  }

  getActiveSession(): SessionRecord | undefined {
    return this.recorder?.getActiveSession();
  }

  getDatabase(): CapsuleDatabase {
    this.assertInitialized();
    return this.db!;
  }

  async dispose(): Promise<void> {
    this.fetchAdapter?.uninstall();
    this.fetchAdapter = undefined;

    this.nodeHttpAdapter?.uninstall();
    this.nodeHttpAdapter = undefined;

    for (const adapter of this.axiosAdapters) {
      adapter.uninstall();
    }
    this.axiosAdapters = [];

    this.db?.close();
    this.db = undefined;
    this.recorder = undefined;
    this.project = undefined;
    this.initialized = false;
  }

  private assertInitialized(): void {
    if (!this.initialized || !this.db || !this.recorder || !this.project) {
      throw new CapsuleError("NOT_INITIALIZED", "Capsule SDK has not been initialized. Call capsule.init() first.");
    }
  }
}

export function createCapsule(): CapsuleClient {
  return new CapsuleClient();
}

export const capsule = createCapsule();
