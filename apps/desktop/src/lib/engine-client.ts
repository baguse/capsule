import type {
  CapsuleEvent,
  ProjectRecord,
  ReplayMode,
  ReplayRunRecord,
  SessionRecord
} from "@capsule/core";

export interface EngineConnectionConfig {
  baseUrl: string;
  token: string;
}

export class EngineClient {
  constructor(private config: EngineConnectionConfig) {}

  updateConfig(config: EngineConnectionConfig): void {
    this.config = config;
  }

  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const headers = new Headers(init.headers);
    if (this.config.token) {
      headers.set("Authorization", `Bearer ${this.config.token}`);
    }
    if (init.body && !headers.has("Content-Type")) {
      headers.set("Content-Type", "application/json");
    }

    const res = await fetch(`${this.config.baseUrl}${path}`, {
      ...init,
      headers
    });

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`Engine API ${res.status}: ${errText}`);
    }
    return (await res.json()) as T;
  }

  health(): Promise<{ ok: boolean; version: string; node: string; recordingStatus: string }> {
    return this.request("/api/v1/health");
  }

  async listProjects(): Promise<ProjectRecord[]> {
    const data = await this.request<{ projects: ProjectRecord[] }>("/api/v1/projects");
    return data.projects;
  }

  async createProject(name: string, rootPath: string): Promise<ProjectRecord> {
    const data = await this.request<{ project: ProjectRecord }>("/api/v1/projects", {
      method: "POST",
      body: JSON.stringify({ name, rootPath })
    });
    return data.project;
  }

  async listSessions(): Promise<SessionRecord[]> {
    const data = await this.request<{ sessions: SessionRecord[] }>("/api/v1/sessions");
    return data.sessions;
  }

  async startSession(projectId: string, name: string): Promise<SessionRecord> {
    const data = await this.request<{ session: SessionRecord }>("/api/v1/sessions", {
      method: "POST",
      body: JSON.stringify({ projectId, name })
    });
    return data.session;
  }

  async stopSession(sessionId: string): Promise<SessionRecord> {
    const data = await this.request<{ session: SessionRecord }>(
      `/api/v1/sessions/${sessionId}/stop`,
      { method: "POST" }
    );
    return data.session;
  }

  async listEvents(sessionId: string): Promise<CapsuleEvent[]> {
    const data = await this.request<{ events: CapsuleEvent[] }>(
      `/api/v1/sessions/${sessionId}/events`
    );
    return data.events;
  }

  async importArchive(archivePath: string): Promise<{ session: SessionRecord; eventCount: number }> {
    return this.request("/api/v1/import", {
      method: "POST",
      body: JSON.stringify({ archivePath })
    });
  }

  async startReplay(
    sessionId: string,
    mode: ReplayMode,
    speed: number
  ): Promise<{
    report: {
      replayRunId: string;
      sessionId: string;
      mode: ReplayMode;
      status: string;
      summary: ReplayRunRecord["summary"];
      items: Array<{
        sequence: number;
        outcome: string;
        originalEventId?: string;
        method: string;
        url: string;
        status?: number;
        reason?: string;
      }>;
    };
  }> {
    return this.request("/api/v1/replays", {
      method: "POST",
      body: JSON.stringify({ sessionId, mode, speed })
    });
  }

  connectWebSocket(onEvent: (msg: { type: string; payload: unknown }) => void): WebSocket | undefined {
    if (!this.config.baseUrl || !this.config.token) return undefined;
    const wsUrl = this.config.baseUrl.replace(/^http/, "ws") + `/?token=${encodeURIComponent(this.config.token)}`;
    const ws = new WebSocket(wsUrl);
    ws.onmessage = (evt) => {
      try {
        onEvent(JSON.parse(String(evt.data)) as { type: string; payload: unknown });
      } catch {
        // ignore malformed frames
      }
    };
    return ws;
  }
}
