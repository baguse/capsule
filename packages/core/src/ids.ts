import { randomUUID, createHash } from "node:crypto";

export function createId(prefix: string): string {
  const raw = randomUUID().replace(/-/g, "").slice(0, 16);
  return `${prefix}_${raw}`;
}

export function sha256Hex(data: Buffer | Uint8Array | string): string {
  return createHash("sha256").update(data).digest("hex");
}

export class MonotonicClock {
  private readonly startNs: bigint;

  constructor() {
    this.startNs = process.hrtime.bigint();
  }

  elapsedMs(): number {
    const diffNs = process.hrtime.bigint() - this.startNs;
    return Number(diffNs) / 1_000_000;
  }
}
