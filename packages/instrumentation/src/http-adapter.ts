import http from "node:http";
import https from "node:https";
import { MonotonicClock, createId } from "@capsule/core";
import type { Recorder } from "@capsule/recorder";

type RequestFn = typeof http.request;

export class NodeHttpAdapter {
  private readonly recorder: Recorder;
  private origHttpRequest: RequestFn | undefined;
  private origHttpsRequest: RequestFn | undefined;
  private origHttpGet: typeof http.get | undefined;
  private origHttpsGet: typeof https.get | undefined;
  private installed = false;

  constructor(recorder: Recorder) {
    this.recorder = recorder;
  }

  install(): void {
    if (this.installed) return;
    this.origHttpRequest = http.request.bind(http);
    this.origHttpsRequest = https.request.bind(https);
    this.origHttpGet = http.get.bind(http);
    this.origHttpsGet = https.get.bind(https);

    http.request = this.wrapRequest(this.origHttpRequest, "http:") as typeof http.request;
    https.request = this.wrapRequest(this.origHttpsRequest, "https:") as typeof https.request;
    http.get = ((...args: Parameters<typeof http.get>) => {
      const req = http.request(...args);
      req.end();
      return req;
    }) as typeof http.get;
    https.get = ((...args: Parameters<typeof https.get>) => {
      const req = https.request(...args);
      req.end();
      return req;
    }) as typeof https.get;

    this.installed = true;
  }

  uninstall(): void {
    if (!this.installed) return;
    if (this.origHttpRequest) http.request = this.origHttpRequest;
    if (this.origHttpsRequest) https.request = this.origHttpsRequest;
    if (this.origHttpGet) http.get = this.origHttpGet;
    if (this.origHttpsGet) https.get = this.origHttpsGet;
    this.installed = false;
  }

  private wrapRequest(original: RequestFn, defaultProtocol: string): RequestFn {
    const recorder = this.recorder;

    return function wrappedRequest(
      this: unknown,
      urlOrOptions: string | URL | http.RequestOptions,
      optionsOrCb?: http.RequestOptions | ((res: http.IncomingMessage) => void),
      maybeCb?: (res: http.IncomingMessage) => void
    ): http.ClientRequest {
      if (recorder.getStatus() !== "RECORDING") {
        return original.apply(this, [urlOrOptions, optionsOrCb, maybeCb] as Parameters<RequestFn>);
      }

      const { url, method, headers } = parseNodeHttpArgs(urlOrOptions, optionsOrCb, defaultProtocol);
      const clock = new MonotonicClock();
      const correlationId = createId("corr");
      const bodyChunks: Buffer[] = [];
      let reqEventId: string | undefined;

      const req = original.apply(this, [urlOrOptions, optionsOrCb, maybeCb] as Parameters<RequestFn>);

      const origWrite = req.write.bind(req);
      req.write = ((chunk: unknown, ...rest: unknown[]) => {
        if (chunk) {
          bodyChunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
        }
        return (origWrite as (...a: unknown[]) => boolean)(chunk, ...rest);
      }) as typeof req.write;

      const origEnd = req.end.bind(req);
      req.end = ((chunk?: unknown, ...rest: unknown[]) => {
        if (chunk && typeof chunk !== "function") {
          bodyChunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
        }
        const reqBody = bodyChunks.length > 0 ? Buffer.concat(bodyChunks) : undefined;
        const reqEvent = recorder.recordHttpRequest({
          source: "node-http",
          method,
          url,
          headers,
          body: reqBody,
          contentType: headers["content-type"],
          correlationId
        });
        reqEventId = reqEvent?.id;
        return (origEnd as (...a: unknown[]) => http.ClientRequest)(chunk, ...rest);
      }) as typeof req.end;

      req.on("response", (res: http.IncomingMessage) => {
        const resChunks: Buffer[] = [];
        res.on("data", (c: Buffer | string) => {
          resChunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
        });
        res.on("end", () => {
          if (!reqEventId) return;
          const resHeaders: Record<string, string> = {};
          for (const [k, v] of Object.entries(res.headers)) {
            if (v !== undefined) {
              resHeaders[k.toLowerCase()] = Array.isArray(v) ? v.join(", ") : String(v);
            }
          }
          const resBody = resChunks.length > 0 ? Buffer.concat(resChunks) : undefined;
          recorder.recordHttpResponse({
            source: "node-http",
            parentEventId: reqEventId,
            status: res.statusCode ?? 200,
            headers: resHeaders,
            body: resBody,
            contentType: resHeaders["content-type"],
            durationMs: clock.elapsedMs(),
            correlationId
          });
        });
      });

      req.on("error", (err: Error) => {
        if (!reqEventId) return;
        recorder.recordHttpError({
          source: "node-http",
          parentEventId: reqEventId,
          message: err.message,
          name: err.name,
          code: (err as NodeJS.ErrnoException).code,
          durationMs: clock.elapsedMs(),
          correlationId
        });
      });

      return req;
    } as RequestFn;
  }
}

function parseNodeHttpArgs(
  urlOrOptions: string | URL | http.RequestOptions,
  optionsOrCb: http.RequestOptions | ((res: http.IncomingMessage) => void) | undefined,
  defaultProtocol: string
): { url: string; method: string; headers: Record<string, string> } {
  const opts = typeof optionsOrCb === "object" && optionsOrCb !== null ? optionsOrCb : {};
  let url: string;
  let method = (opts.method ?? "GET").toUpperCase();
  const headers: Record<string, string> = {};

  if (typeof urlOrOptions === "string") {
    url = urlOrOptions;
  } else if (urlOrOptions instanceof URL) {
    url = urlOrOptions.toString();
  } else {
    const merged = { ...urlOrOptions, ...opts };
    method = (merged.method ?? "GET").toUpperCase();
    const proto = merged.protocol ?? defaultProtocol;
    const host = merged.hostname ?? merged.host ?? "localhost";
    const port = merged.port ? `:${merged.port}` : "";
    const reqPath = merged.path ?? "/";
    url = `${proto}//${host}${port}${reqPath}`;
    if (merged.headers) {
      for (const [k, v] of Object.entries(merged.headers)) {
        if (v !== undefined) {
          headers[k.toLowerCase()] = Array.isArray(v) ? v.join(", ") : String(v);
        }
      }
    }
  }

  if (opts.headers) {
    for (const [k, v] of Object.entries(opts.headers)) {
      if (v !== undefined) {
        headers[k.toLowerCase()] = Array.isArray(v) ? v.join(", ") : String(v);
      }
    }
  }

  return { url, method, headers };
}
