import { z } from "zod";

export const BlobReferenceSchema = z.object({
  blobId: z.string().min(1),
  contentType: z.string().min(1),
  size: z.number().int().nonnegative(),
  checksum: z.string().min(1)
});

export const RedactionMetadataSchema = z.object({
  applied: z.boolean(),
  redactedHeaders: z.array(z.string()),
  redactedJsonPaths: z.array(z.string())
});

export const HttpRequestEventDataSchema = z.object({
  method: z.string().min(1),
  url: z.string().min(1),
  query: z.record(z.union([z.string(), z.array(z.string())])),
  headers: z.record(z.string()),
  body: z.unknown().optional(),
  bodyBlob: BlobReferenceSchema.optional(),
  bodyOmitted: z.boolean().optional()
});

export const HttpResponseEventDataSchema = z.object({
  status: z.number().int().min(100).max(599),
  headers: z.record(z.string()),
  body: z.unknown().optional(),
  bodyBlob: BlobReferenceSchema.optional(),
  bodyOmitted: z.boolean().optional(),
  durationMs: z.number().nonnegative()
});

export const HttpErrorEventDataSchema = z.object({
  message: z.string(),
  code: z.string().optional(),
  name: z.string().optional(),
  durationMs: z.number().nonnegative()
});

export const DependencyCallEventDataSchema = z.object({
  kind: z.enum(["redis", "postgres", "bullmq", "otel", "custom"]),
  operation: z.string().min(1),
  target: z.string().optional(),
  input: z.unknown().optional()
});

export const DependencyResultEventDataSchema = z.object({
  kind: z.enum(["redis", "postgres", "bullmq", "otel", "custom"]),
  operation: z.string().min(1),
  output: z.unknown().optional(),
  error: z.string().optional(),
  durationMs: z.number().nonnegative()
});

const BaseEventFields = {
  id: z.string().min(1),
  sessionId: z.string().min(1),
  sequence: z.number().int().positive(),
  timestamp: z.string().datetime({ offset: true }),
  relativeTimeMs: z.number().nonnegative(),
  source: z.string().min(1),
  parentEventId: z.string().min(1).optional(),
  correlationId: z.string().min(1).optional(),
  redaction: RedactionMetadataSchema
};

export const CapsuleEventSchema = z.discriminatedUnion("type", [
  z.object({ ...BaseEventFields, type: z.literal("http.request"), data: HttpRequestEventDataSchema }),
  z.object({ ...BaseEventFields, type: z.literal("http.response"), data: HttpResponseEventDataSchema }),
  z.object({ ...BaseEventFields, type: z.literal("http.error"), data: HttpErrorEventDataSchema }),
  z.object({ ...BaseEventFields, type: z.literal("dependency.call"), data: DependencyCallEventDataSchema }),
  z.object({ ...BaseEventFields, type: z.literal("dependency.result"), data: DependencyResultEventDataSchema })
]);

export const CapsuleManifestSchema = z.object({
  format: z.literal("capsule"),
  formatVersion: z.string().min(1),
  id: z.string().min(1),
  createdAt: z.string().datetime({ offset: true }),
  producer: z.object({
    name: z.string().min(1),
    version: z.string().min(1)
  }),
  runtime: z.object({
    name: z.string().min(1),
    version: z.string().min(1)
  }),
  events: z.object({
    count: z.number().int().nonnegative(),
    format: z.literal("ndjson")
  }),
  blobs: z.object({
    count: z.number().int().nonnegative()
  }),
  redaction: z.object({
    applied: z.boolean()
  })
});

export const CapsuleMetadataSchema = z.object({
  session: z.object({
    id: z.string().min(1),
    name: z.string().min(1),
    status: z.string().min(1),
    startedAt: z.string().min(1),
    completedAt: z.string().optional(),
    metadata: z.record(z.unknown()).default({})
  }),
  project: z.object({
    id: z.string().min(1),
    name: z.string().min(1),
    rootPath: z.string().min(1)
  })
});

export const ChecksumsSchema = z.object({
  algorithm: z.literal("sha256"),
  files: z.record(z.string().regex(/^[a-f0-9]{64}$/))
});

export const RedactionConfigSchema = z.object({
  headers: z.array(z.string()).default([
    "authorization",
    "proxy-authorization",
    "cookie",
    "set-cookie",
    "x-api-key",
    "api-key"
  ]),
  jsonPaths: z.array(z.string()).default([]),
  sensitiveKeys: z.array(z.string()).default([
    "password",
    "access_token",
    "refresh_token",
    "client_secret",
    "secret",
    "api_key",
    "apiKey"
  ]),
  captureBodies: z.boolean().default(true),
  maxBodySizeBytes: z.number().int().positive().default(5 * 1024 * 1024),
  excludedHosts: z.array(z.string()).default([]),
  excludedPaths: z.array(z.string()).default([])
});

export type CapsuleManifest = z.infer<typeof CapsuleManifestSchema>;
export type CapsuleMetadata = z.infer<typeof CapsuleMetadataSchema>;
export type ChecksumsFile = z.infer<typeof ChecksumsSchema>;
export type RedactionConfig = z.infer<typeof RedactionConfigSchema>;
