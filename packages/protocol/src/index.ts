import { z } from "zod";

export const EngineRuntimeInfoSchema = z.object({
  pid: z.number().int().positive(),
  port: z.number().int().positive(),
  host: z.string(),
  token: z.string().min(1),
  startedAt: z.string()
});

export type EngineRuntimeInfo = z.infer<typeof EngineRuntimeInfoSchema>;

export type EngineWsEventType =
  | "recording.started"
  | "recording.stopped"
  | "event.captured"
  | "session.finalized"
  | "replay.started"
  | "replay.progress"
  | "replay.completed"
  | "replay.failed";

export interface EngineWsMessage<T = unknown> {
  type: EngineWsEventType;
  timestamp: string;
  payload: T;
}

export const CreateProjectRequestSchema = z.object({
  name: z.string().min(1),
  rootPath: z.string().min(1)
});

export const CreateSessionRequestSchema = z.object({
  projectId: z.string().min(1),
  name: z.string().min(1),
  metadata: z.record(z.unknown()).optional()
});

export const StartReplayRequestSchema = z.object({
  sessionId: z.string().min(1),
  mode: z.enum(["mock", "strict", "permissive"]).default("strict"),
  timing: z.enum(["immediate", "recorded"]).default("immediate"),
  speed: z.number().positive().default(1),
  allowPassthrough: z.boolean().default(false)
});

export const ImportArchiveRequestSchema = z.object({
  archivePath: z.string().min(1)
});
