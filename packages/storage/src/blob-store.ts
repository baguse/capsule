import fs from "node:fs";
import path from "node:path";
import { sha256Hex, ArchiveValidationError } from "@capsule/core";

export class BlobStore {
  readonly baseDir: string;

  constructor(baseDir: string) {
    this.baseDir = baseDir;
    fs.mkdirSync(this.baseDir, { recursive: true });
  }

  /**
   * Stores content-addressed bytes and returns { checksum, size, storagePath }.
   */
  put(data: Buffer): { checksum: string; size: number; storagePath: string } {
    const checksum = sha256Hex(data);
    const fileName = `${checksum}.bin`;
    const filePath = path.join(this.baseDir, fileName);

    if (!fs.existsSync(filePath)) {
      const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
      fs.writeFileSync(tmpPath, data);
      fs.renameSync(tmpPath, filePath);
    }

    return {
      checksum,
      size: data.byteLength,
      storagePath: fileName
    };
  }

  get(storagePath: string, expectedChecksum?: string): Buffer {
    const safeName = path.basename(storagePath);
    if (safeName !== storagePath || safeName.includes("..")) {
      throw new ArchiveValidationError(`Invalid blob storage path: ${storagePath}`);
    }
    const filePath = path.join(this.baseDir, safeName);
    const data = fs.readFileSync(filePath);
    if (expectedChecksum) {
      const actual = sha256Hex(data);
      if (actual !== expectedChecksum) {
        throw new ArchiveValidationError(
          `Blob checksum mismatch for ${safeName}: expected ${expectedChecksum}, got ${actual}`
        );
      }
    }
    return data;
  }

  exists(storagePath: string): boolean {
    const safeName = path.basename(storagePath);
    return fs.existsSync(path.join(this.baseDir, safeName));
  }
}
