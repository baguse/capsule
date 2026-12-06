import fs from "node:fs";
import path from "node:path";
import JSZip from "jszip";
import {
  ArchiveValidationError,
  CapsuleError,
  UnsupportedVersionError,
  createId,
  sha256Hex,
  type CapsuleEvent,
  type SessionRecord
} from "@capsule/core";
import {
  CapsuleEventSchema,
  CapsuleManifestSchema,
  CapsuleMetadataSchema,
  ChecksumsSchema,
  type CapsuleManifest,
  type CapsuleMetadata,
  type ChecksumsFile
} from "@capsule/schema";
import type { CapsuleDatabase } from "@capsule/storage";

export const SUPPORTED_FORMAT_VERSION = "1.0";
const DEFAULT_MAX_ARCHIVE_BYTES = 256 * 1024 * 1024; // 256 MB
const DEFAULT_MAX_ENTRIES = 10_000;

export interface ExportOptions {
  sessionId: string;
  outputPath: string;
  producerVersion?: string;
}

export interface ImportOptions {
  archivePath: string;
  maxUncompressedBytes?: number;
  maxEntries?: number;
}

export interface ImportedCapsule {
  manifest: CapsuleManifest;
  metadata: CapsuleMetadata;
  session: SessionRecord;
  events: CapsuleEvent[];
}

export async function exportCapsuleArchive(
  db: CapsuleDatabase,
  options: ExportOptions
): Promise<{ outputPath: string; manifest: CapsuleManifest }> {
  const session = db.getSession(options.sessionId);
  if (!session) {
    throw new CapsuleError("SESSION_NOT_FOUND", `Session not found: ${options.sessionId}`);
  }

  const project = db.getProject(session.projectId);
  if (!project) {
    throw new CapsuleError("PROJECT_NOT_FOUND", `Project not found: ${session.projectId}`);
  }

  const events = db.getSessionEvents(session.id);
  const blobs = db.listSessionBlobs(session.id);

  const ndjson = events.map((e) => JSON.stringify(e)).join("\n") + (events.length > 0 ? "\n" : "");
  const redactionApplied = events.some((e) => e.redaction.applied);

  const manifest: CapsuleManifest = {
    format: "capsule",
    formatVersion: SUPPORTED_FORMAT_VERSION,
    id: createId("cap"),
    createdAt: new Date().toISOString(),
    producer: {
      name: "Capsule",
      version: options.producerVersion ?? "0.1.0"
    },
    runtime: {
      name: "node",
      version: process.versions.node.split(".")[0] ?? "24"
    },
    events: {
      count: events.length,
      format: "ndjson"
    },
    blobs: {
      count: blobs.length
    },
    redaction: {
      applied: redactionApplied
    }
  };

  const metadata: CapsuleMetadata = {
    session: {
      id: session.id,
      name: session.name,
      status: session.status,
      startedAt: session.startedAt,
      completedAt: session.completedAt,
      metadata: session.metadata
    },
    project: {
      id: project.id,
      name: project.name,
      rootPath: project.rootPath
    }
  };

  const zip = new JSZip();
  const checksumFiles: Record<string, string> = {};

  const addFile = (archivePath: string, content: Buffer | string) => {
    const buf = typeof content === "string" ? Buffer.from(content, "utf8") : content;
    zip.file(archivePath, buf);
    checksumFiles[archivePath] = sha256Hex(buf);
  };

  addFile("manifest.json", JSON.stringify(manifest, null, 2));
  addFile("metadata.json", JSON.stringify(metadata, null, 2));
  addFile("events/events.ndjson", ndjson);

  for (const blobRecord of blobs) {
    const loaded = db.getBlob(blobRecord.id);
    if (!loaded) {
      throw new CapsuleError("BLOB_MISSING", `Missing blob ${blobRecord.id} during export`);
    }
    addFile(`blobs/${blobRecord.id}.bin`, loaded.data);
  }

  const checksums: ChecksumsFile = {
    algorithm: "sha256",
    files: checksumFiles
  };
  zip.file("checksums.json", JSON.stringify(checksums, null, 2));

  const outDir = path.dirname(path.resolve(options.outputPath));
  fs.mkdirSync(outDir, { recursive: true });
  const archiveBuffer = await zip.generateAsync({
    type: "nodebuffer",
    compression: "DEFLATE",
    compressionOptions: { level: 6 }
  });
  fs.writeFileSync(options.outputPath, archiveBuffer);

  return { outputPath: path.resolve(options.outputPath), manifest };
}

export async function importCapsuleArchive(
  db: CapsuleDatabase,
  options: ImportOptions
): Promise<ImportedCapsule> {
  const maxBytes = options.maxUncompressedBytes ?? DEFAULT_MAX_ARCHIVE_BYTES;
  const maxEntries = options.maxEntries ?? DEFAULT_MAX_ENTRIES;

  if (!fs.existsSync(options.archivePath)) {
    throw new ArchiveValidationError(`Archive file not found: ${options.archivePath}`);
  }

  const rawZip = fs.readFileSync(options.archivePath);
  const zip = await JSZip.loadAsync(rawZip);

  const entryNames = Object.keys(zip.files);
  if (entryNames.length > maxEntries) {
    throw new ArchiveValidationError(
      `Archive contains too many entries (${entryNames.length} > ${maxEntries})`
    );
  }

  for (const name of entryNames) {
    assertSafeArchivePath(name);
  }

  const readBoundedEntry = async (entryName: string, runningBytes: { total: number }): Promise<Buffer> => {
    const file = zip.file(entryName);
    if (!file) {
      throw new ArchiveValidationError(`Missing required archive entry: ${entryName}`);
    }
    const chunks: Buffer[] = [];
    await new Promise<void>((resolve, reject) => {
      const stream = file.nodeStream();
      stream.on("data", (chunk: Buffer | Uint8Array) => {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        runningBytes.total += buf.byteLength;
        if (runningBytes.total > maxBytes) {
          if ("destroy" in stream && typeof stream.destroy === "function") {
            stream.destroy();
          }
          reject(
            new ArchiveValidationError(
              `Archive exceeds maximum decompressed size of ${maxBytes} bytes`
            )
          );
          return;
        }
        chunks.push(buf);
      });
      stream.on("error", reject);
      stream.on("end", () => resolve());
    });
    return Buffer.concat(chunks);
  };

  const runningBytes = { total: 0 };

  // 1. Validate manifest
  const manifestBuf = await readBoundedEntry("manifest.json", runningBytes);
  let manifestJson: unknown;
  try {
    manifestJson = JSON.parse(manifestBuf.toString("utf8"));
  } catch {
    throw new ArchiveValidationError("manifest.json is not valid JSON");
  }

  const manifestParsed = CapsuleManifestSchema.safeParse(manifestJson);
  if (!manifestParsed.success) {
    throw new ArchiveValidationError("Invalid manifest.json schema", {
      issues: manifestParsed.error.issues
    });
  }
  const manifest = manifestParsed.data;
  if (manifest.formatVersion !== SUPPORTED_FORMAT_VERSION) {
    throw new UnsupportedVersionError(manifest.formatVersion);
  }

  // 2. Validate checksums
  const checksumsBuf = await readBoundedEntry("checksums.json", runningBytes);
  let checksumsJson: unknown;
  try {
    checksumsJson = JSON.parse(checksumsBuf.toString("utf8"));
  } catch {
    throw new ArchiveValidationError("checksums.json is not valid JSON");
  }
  const checksumsParsed = ChecksumsSchema.safeParse(checksumsJson);
  if (!checksumsParsed.success) {
    throw new ArchiveValidationError("Invalid checksums.json schema");
  }
  const checksums = checksumsParsed.data;

  const verifyChecksum = (entryName: string, buf: Buffer) => {
    const expected = checksums.files[entryName];
    if (!expected) {
      throw new ArchiveValidationError(`Missing checksum entry for ${entryName}`);
    }
    const actual = sha256Hex(buf);
    if (actual !== expected) {
      throw new ArchiveValidationError(
        `Checksum mismatch for ${entryName}: expected ${expected}, got ${actual}`
      );
    }
  };

  verifyChecksum("manifest.json", manifestBuf);

  // 3. Validate metadata
  const metadataBuf = await readBoundedEntry("metadata.json", runningBytes);
  verifyChecksum("metadata.json", metadataBuf);
  let metadataJson: unknown;
  try {
    metadataJson = JSON.parse(metadataBuf.toString("utf8"));
  } catch {
    throw new ArchiveValidationError("metadata.json is not valid JSON");
  }
  const metadataParsed = CapsuleMetadataSchema.safeParse(metadataJson);
  if (!metadataParsed.success) {
    throw new ArchiveValidationError("Invalid metadata.json schema");
  }
  const metadata = metadataParsed.data;

  // 4. Validate events
  const eventsBuf = await readBoundedEntry("events/events.ndjson", runningBytes);
  verifyChecksum("events/events.ndjson", eventsBuf);

  const lines = eventsBuf
    .toString("utf8")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length !== manifest.events.count) {
    throw new ArchiveValidationError(
      `Event count mismatch: manifest specifies ${manifest.events.count}, found ${lines.length}`
    );
  }

  const events: CapsuleEvent[] = lines.map((line, index) => {
    let raw: unknown;
    try {
      raw = JSON.parse(line);
    } catch {
      throw new ArchiveValidationError(`Invalid JSON on event line ${index + 1}`);
    }
    const parsed = CapsuleEventSchema.safeParse(raw);
    if (!parsed.success) {
      throw new ArchiveValidationError(`Invalid event schema on line ${index + 1}`, {
        issues: parsed.error.issues
      });
    }
    return parsed.data as CapsuleEvent;
  });

  // 5. Read and verify all referenced blobs
  const blobBuffers = new Map<string, { data: Buffer; contentType: string; checksum: string }>();
  for (const event of events) {
    const data = event.data as { bodyBlob?: { blobId: string; contentType: string; checksum: string } };
    if (data.bodyBlob) {
      const entryPath = `blobs/${data.bodyBlob.blobId}.bin`;
      if (!blobBuffers.has(data.bodyBlob.blobId)) {
        const buf = await readBoundedEntry(entryPath, runningBytes);
        verifyChecksum(entryPath, buf);
        const actualHash = sha256Hex(buf);
        if (actualHash !== data.bodyBlob.checksum) {
          throw new ArchiveValidationError(
            `Blob ${data.bodyBlob.blobId} checksum mismatch against event reference`
          );
        }
        blobBuffers.set(data.bodyBlob.blobId, {
          data: buf,
          contentType: data.bodyBlob.contentType,
          checksum: actualHash
        });
      }
    }
  }

  // 6. Persist to local database
  const project = db.upsertProject({
    name: metadata.project.name,
    rootPath: metadata.project.rootPath
  });

  const existingSession = db.getSession(metadata.session.id);
  const targetSessionId = existingSession ? createId("sess") : metadata.session.id;

  const session = db.createSession({
    id: targetSessionId,
    projectId: project.id,
    name: metadata.session.name,
    status: "COMPLETED",
    startedAt: metadata.session.startedAt,
    metadata: {
      ...metadata.session.metadata,
      importedFrom: path.basename(options.archivePath),
      originalSessionId: metadata.session.id
    }
  });

  const blobIdMap = new Map<string, string>();
  for (const [origBlobId, blobInfo] of blobBuffers.entries()) {
    const newBlobId = existingSession ? createId("blob") : origBlobId;
    blobIdMap.set(origBlobId, newBlobId);
    db.storeBlob(session.id, blobInfo.contentType, blobInfo.data, newBlobId);
  }

  const eventIdMap = new Map<string, string>();
  for (const evt of events) {
    eventIdMap.set(evt.id, existingSession ? createId("evt") : evt.id);
  }

  const persistedEvents: CapsuleEvent[] = [];
  for (const evt of events) {
    const mappedEvt: CapsuleEvent = {
      ...evt,
      id: eventIdMap.get(evt.id)!,
      sessionId: session.id,
      parentEventId: evt.parentEventId ? (eventIdMap.get(evt.parentEventId) ?? evt.parentEventId) : undefined,
      data: remapBlobInData(evt.data, blobIdMap)
    };
    db.appendEvent(mappedEvt);
    persistedEvents.push(mappedEvt);
  }

  db.updateSessionStatus(
    session.id,
    "COMPLETED",
    metadata.session.completedAt ?? new Date().toISOString(),
    persistedEvents.length
  );

  return {
    manifest,
    metadata,
    session: db.getSession(session.id)!,
    events: persistedEvents
  };
}

function remapBlobInData(
  data: CapsuleEvent["data"],
  blobIdMap: Map<string, string>
): CapsuleEvent["data"] {
  const withBlob = data as { bodyBlob?: { blobId: string; contentType: string; size: number; checksum: string } };
  if (!withBlob.bodyBlob) return data;
  const mappedId = blobIdMap.get(withBlob.bodyBlob.blobId) ?? withBlob.bodyBlob.blobId;
  return {
    ...data,
    bodyBlob: {
      ...withBlob.bodyBlob,
      blobId: mappedId
    }
  };
}

function assertSafeArchivePath(entryName: string): void {
  if (entryName.includes("\0")) {
    throw new ArchiveValidationError(`Unsafe archive entry name (null byte): ${entryName}`);
  }
  const normalized = entryName.replace(/\\/g, "/");
  if (normalized.startsWith("/") || /^[a-zA-Z]:/.test(normalized)) {
    throw new ArchiveValidationError(`Absolute path not allowed in archive: ${entryName}`);
  }
  const segments = normalized.split("/");
  if (segments.includes("..")) {
    throw new ArchiveValidationError(`Path traversal not allowed in archive: ${entryName}`);
  }
}
