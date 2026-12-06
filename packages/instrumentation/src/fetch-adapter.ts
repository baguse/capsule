import { MonotonicClock, createId } from "@capsule/core";
import type { Recorder } from "@capsule/recorder";

export type FetchFn = typeof globalThis.fetch;

export class FetchAdapter {
  private readonly recorder: Recorder;
  private originalFetch: FetchFn | undefined;
  private installed = false;

  constructor(recorder: Recorder) {
    this.recorder = recorder;
  }

  install(): void {
    if (this.installed) return;
    this.originalFetch = globalThis.fetch.bind(globalThis);
    const original = this.originalFetch;
    const recorder = this.recorder;

    globalThis.fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      if (recorder.getStatus() !== "RECORDING") {
        return original(input, init);
      }

      const correlationId = createId("corr");
      const clock = new MonotonicClock();
      const { url, method, headers, bodyBuffer } = await extractFetchRequest(input, init);

      const reqEvent = recorder.recordHttpRequest({
        source: "node-fetch",
        method,
        url,
        headers,
        body: bodyBuffer,
        contentType: headers["content-type"],
        correlationId
      });

      try {
        const response = await original(input, init);
        const durationMs = clock.elapsedMs();

        if (reqEvent) {
          const resHeaders = headersToRecord(response.headers);
          const cloned = response.clone();
          const resBuffer = await readBoundedBody(cloned, recorder.getMaxBodySizeBytes());

          recorder.recordHttpResponse({
            source: "node-fetch",
            parentEventId: reqEvent.id,
            status: response.status,
            headers: resHeaders,
            body: resBuffer && resBuffer.byteLength > 0 ? resBuffer : undefined,
            contentType: resHeaders["content-type"],
            durationMs,
            correlationId
          });
        }

        return response;
      } catch (err) {
        const durationMs = clock.elapsedMs();
        if (reqEvent) {
          const errorObj = err instanceof Error ? err : new Error(String(err));
          recorder.recordHttpError({
            source: "node-fetch",
            parentEventId: reqEvent.id,
            message: errorObj.message,
            name: errorObj.name,
            code: (errorObj as NodeJS.ErrnoException).code,
            durationMs,
            correlationId
          });
        }
        throw err;
      }
    };

    this.installed = true;
  }

  uninstall(): void {
    if (!this.installed || !this.originalFetch) return;
    globalThis.fetch = this.originalFetch;
    this.originalFetch = undefined;
    this.installed = false;
  }
}

async function extractFetchRequest(
  input: string | URL | Request,
  init?: RequestInit
): Promise<{
  url: string;
  method: string;
  headers: Record<string, string>;
  bodyBuffer?: Buffer;
}> {
  if (input instanceof Request) {
    const cloned = input.clone();
    const headers = headersToRecord(cloned.headers);
    if (init?.headers) {
      Object.assign(headers, headersInitToRecord(init.headers));
    }
    let bodyBuffer: Buffer | undefined;
    if (init?.body !== undefined && init.body !== null) {
      bodyBuffer = await bodyInitToBuffer(init.body);
    } else if (cloned.body !== null) {
      bodyBuffer = Buffer.from(await cloned.arrayBuffer());
    }
    return {
      url: cloned.url,
      method: (init?.method ?? cloned.method ?? "GET").toUpperCase(),
      headers,
      bodyBuffer
    };
  }

  const url = typeof input === "string" ? input : input.toString();
  const method = (init?.method ?? "GET").toUpperCase();
  const headers = init?.headers ? headersInitToRecord(init.headers) : {};
  const bodyBuffer =
    init?.body !== undefined && init.body !== null ? await bodyInitToBuffer(init.body) : undefined;

  return { url, method, headers, bodyBuffer };
}

function headersToRecord(headers: Headers): Record<string, string> {
  const result: Record<string, string> = {};
  headers.forEach((value, key) => {
    result[key.toLowerCase()] = value;
  });
  return result;
}

function headersInitToRecord(headers: NonNullable<RequestInit["headers"]>): Record<string, string> {
  if (headers instanceof Headers) {
    return headersToRecord(headers);
  }
  const result: Record<string, string> = {};
  if (Array.isArray(headers)) {
    for (const [k, v] of headers) {
      result[k.toLowerCase()] = v;
    }
  } else {
    for (const [k, v] of Object.entries(headers)) {
      if (v !== undefined) {
        result[k.toLowerCase()] = String(v);
      }
    }
  }
  return result;
}

async function readBoundedBody(response: Response, maxBytes: number): Promise<Buffer | undefined> {
  if (!response.body) {
    return undefined;
  }
  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      return undefined;
    }
    chunks.push(Buffer.from(value));
  }

  return chunks.length > 0 ? Buffer.concat(chunks) : undefined;
}

async function bodyInitToBuffer(body: NonNullable<RequestInit["body"]>): Promise<Buffer | undefined> {
  if (typeof body === "string") {
    return Buffer.from(body, "utf8");
  }
  if (body instanceof URLSearchParams) {
    return Buffer.from(body.toString(), "utf8");
  }
  if (body instanceof ArrayBuffer) {
    return Buffer.from(body);
  }
  if (ArrayBuffer.isView(body)) {
    return Buffer.from(body.buffer, body.byteOffset, body.byteLength);
  }
  if (body instanceof Blob) {
    return Buffer.from(await body.arrayBuffer());
  }
  return undefined;
}
