import http from "node:http";
import https from "node:https";
import { PassThrough } from "node:stream";
import { EventEmitter } from "node:events";
import type { AxiosInstance, AxiosResponse, InternalAxiosRequestConfig } from "axios";
import {
  StrictReplayError,
  type ReplayMode,
  type ReplayOutcome,
  type ReplaySummary
} from "@capsule/core";
import type { CapsuleDatabase } from "@capsule/storage";
import {
  buildRecordedInteractions,
  matchRequest,
  type MatchingConfig,
  type OutboundRequest,
  type RecordedInteraction
} from "./matcher.js";

export interface ReplayOptions {
  sessionId: string;
  mode?: ReplayMode;
  allowPassthrough?: boolean;
  timing?: "immediate" | "recorded";
  speed?: number;
  matching?: MatchingConfig;
}

export interface ReplayItemReport {
  sequence: number;
  outcome: ReplayOutcome;
  originalEventId?: string;
  method: string;
  url: string;
  status?: number;
  reason?: string;
}

export interface ReplayReport {
  replayRunId: string;
  sessionId: string;
  mode: ReplayMode;
  status: "COMPLETED" | "FAILED" | "CANCELLED";
  summary: ReplaySummary;
  items: ReplayItemReport[];
}

interface MatchedReplayPayload {
  status: number;
  headers: Record<string, string>;
  body: Buffer | string | unknown | undefined;
}

export class ReplaySession {
  private readonly db: CapsuleDatabase;
  private readonly options: Required<
    Pick<ReplayOptions, "sessionId" | "mode" | "allowPassthrough" | "timing" | "speed">
  > & {
    matching: MatchingConfig;
  };
  private readonly interactions: RecordedInteraction[];
  private readonly replayRunId: string;
  private readonly items: ReplayItemReport[] = [];
  private sequence = 0;
  private originalFetch: typeof globalThis.fetch | undefined;
  private origHttpRequest: typeof http.request | undefined;
  private origHttpsRequest: typeof https.request | undefined;
  private origHttpGet: typeof http.get | undefined;
  private origHttpsGet: typeof https.get | undefined;
  private axiosEjectors: Array<() => void> = [];
  private active = false;

  constructor(db: CapsuleDatabase, options: ReplayOptions) {
    this.db = db;
    this.options = {
      sessionId: options.sessionId,
      mode: options.mode ?? "strict",
      allowPassthrough: options.allowPassthrough ?? false,
      timing: options.timing ?? "immediate",
      speed: options.speed && options.speed > 0 ? options.speed : 1,
      matching: options.matching ?? {}
    };

    const events = db.getSessionEvents(options.sessionId);
    this.interactions = buildRecordedInteractions(events);

    const run = db.createReplayRun({
      sessionId: options.sessionId,
      mode: this.options.mode,
      configuration: {
        timing: this.options.timing,
        speed: this.options.speed,
        allowPassthrough: this.options.allowPassthrough
      }
    });
    this.replayRunId = run.id;
  }

  start(): void {
    if (this.active) return;
    this.originalFetch = globalThis.fetch.bind(globalThis);
    const originalFetch = this.originalFetch;
    this.active = true;

    globalThis.fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
      const outbound = await extractOutbound(input, init);
      const result = await this.evaluateOutbound(outbound);

      if (result.passthrough) {
        return originalFetch(input, init);
      }

      if (result.unexpectedResponse) {
        return new Response(JSON.stringify(result.unexpectedResponse), {
          status: 501,
          headers: { "content-type": "application/json" }
        });
      }

      const matched = result.matched!;
      const responseHeaders = new Headers();
      for (const [k, v] of Object.entries(matched.headers)) {
        if (k.toLowerCase() === "content-length" || k.toLowerCase() === "content-encoding") {
          continue;
        }
        responseHeaders.set(k, v);
      }

      const bodyInit: RequestInit["body"] =
        matched.body === undefined
          ? null
          : Buffer.isBuffer(matched.body)
            ? new Uint8Array(matched.body)
            : typeof matched.body === "string"
              ? matched.body
              : JSON.stringify(matched.body);

      return new Response(bodyInit, {
        status: matched.status,
        headers: responseHeaders
      });
    };
  }

  instrumentAxios(instance: AxiosInstance): void {
    const reqId = instance.interceptors.request.use(async (config: InternalAxiosRequestConfig) => {
      const headers: Record<string, string> = {};
      if (config.headers) {
        const raw =
          typeof config.headers.toJSON === "function"
            ? config.headers.toJSON()
            : (config.headers as Record<string, unknown>);
        for (const [k, v] of Object.entries(raw)) {
          if (v !== undefined && v !== null) {
            headers[k.toLowerCase()] = String(v);
          }
        }
      }

      const outbound: OutboundRequest = {
        method: (config.method ?? "GET").toUpperCase(),
        url: instance.getUri(config),
        headers,
        body: config.data
      };

      const evaluated = await this.evaluateOutbound(outbound);
      if (evaluated.passthrough) {
        return config;
      }

      const payload = evaluated.matched ?? {
        status: 501,
        headers: { "content-type": "application/json" },
        body: evaluated.unexpectedResponse
      };

      config.adapter = async (): Promise<AxiosResponse> => ({
        data: Buffer.isBuffer(payload.body) ? payload.body : payload.body,
        status: payload.status,
        statusText: String(payload.status),
        headers: payload.headers,
        config
      });

      return config;
    });

    this.axiosEjectors.push(() => {
      instance.interceptors.request.eject(reqId);
    });
  }

  instrumentNodeHttp(): void {
    if (this.origHttpRequest) return;
    this.origHttpRequest = http.request.bind(http);
    this.origHttpsRequest = https.request.bind(https);
    this.origHttpGet = http.get.bind(http);
    this.origHttpsGet = https.get.bind(https);

    const wrap = (original: typeof http.request, defaultProto: string): typeof http.request => {
      return ((
        urlOrOptions: string | URL | http.RequestOptions,
        optionsOrCb?: http.RequestOptions | ((res: http.IncomingMessage) => void),
        maybeCb?: (res: http.IncomingMessage) => void
      ) => {
        const cb =
          typeof optionsOrCb === "function"
            ? optionsOrCb
            : typeof maybeCb === "function"
              ? maybeCb
              : undefined;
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
          const proto = merged.protocol ?? defaultProto;
          const host = merged.hostname ?? merged.host ?? "localhost";
          const port = merged.port ? `:${merged.port}` : "";
          url = `${proto}//${host}${port}${merged.path ?? "/"}`;
          if (merged.headers) {
            for (const [k, v] of Object.entries(merged.headers)) {
              if (v !== undefined) headers[k.toLowerCase()] = Array.isArray(v) ? v.join(", ") : String(v);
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

        const chunks: Buffer[] = [];
        const mockReq = new EventEmitter() as http.ClientRequest;
        mockReq.setHeader = ((name: string, value: number | string | readonly string[]) => {
          headers[name.toLowerCase()] = Array.isArray(value) ? value.join(", ") : String(value);
          return mockReq;
        }) as typeof mockReq.setHeader;
        mockReq.getHeader = ((name: string) => headers[name.toLowerCase()]) as typeof mockReq.getHeader;
        mockReq.removeHeader = ((name: string) => {
          delete headers[name.toLowerCase()];
        }) as typeof mockReq.removeHeader;
        mockReq.abort = (() => mockReq.destroy()) as typeof mockReq.abort;
        mockReq.destroy = (() => mockReq) as typeof mockReq.destroy;
        mockReq.write = ((chunk: unknown) => {
          if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
          return true;
        }) as typeof mockReq.write;

        mockReq.end = ((chunk?: unknown) => {
          if (chunk && typeof chunk !== "function") {
            chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
          }
          const rawBody = chunks.length > 0 ? Buffer.concat(chunks).toString("utf8") : undefined;
          let parsedBody: unknown = rawBody;
          if (rawBody !== undefined && (headers["content-type"] ?? "").includes("application/json")) {
            try {
              parsedBody = JSON.parse(rawBody);
            } catch {
              parsedBody = rawBody;
            }
          }

          void this.evaluateOutbound({ method, url, headers, body: parsedBody })
            .then((evaluated) => {
              if (evaluated.passthrough) {
                const realReq = original(urlOrOptions as string, opts as http.RequestOptions, cb);
                if (rawBody) realReq.write(rawBody);
                realReq.end();
                return;
              }
              const payload = evaluated.matched ?? {
                status: 501,
                headers: { "content-type": "application/json" },
                body: evaluated.unexpectedResponse
              };
              const resStream = new PassThrough() as unknown as http.IncomingMessage;
              resStream.statusCode = payload.status;
              resStream.headers = payload.headers;
              if (cb) cb(resStream);
              mockReq.emit("response", resStream);
              if (payload.body !== undefined) {
                const buf = Buffer.isBuffer(payload.body)
                  ? payload.body
                  : typeof payload.body === "string"
                    ? Buffer.from(payload.body)
                    : Buffer.from(JSON.stringify(payload.body));
                resStream.push(buf);
              }
              resStream.push(null);
            })
            .catch((err) => {
              mockReq.emit("error", err);
            });

          return mockReq;
        }) as typeof mockReq.end;

        return mockReq;
      }) as typeof http.request;
    };

    http.request = wrap(this.origHttpRequest, "http:");
    https.request = wrap(this.origHttpsRequest, "https:");
    http.get = ((...args: Parameters<typeof http.get>) => {
      const r = http.request(...args);
      r.end();
      return r;
    }) as typeof http.get;
    https.get = ((...args: Parameters<typeof https.get>) => {
      const r = https.request(...args);
      r.end();
      return r;
    }) as typeof https.get;
  }

  finish(failed = false): ReplayReport {
    if (this.active && this.originalFetch) {
      globalThis.fetch = this.originalFetch;
      this.originalFetch = undefined;
      this.active = false;
    }

    for (const eject of this.axiosEjectors) {
      eject();
    }
    this.axiosEjectors = [];

    if (this.origHttpRequest) {
      http.request = this.origHttpRequest;
      this.origHttpRequest = undefined;
    }
    if (this.origHttpsRequest) {
      https.request = this.origHttpsRequest;
      this.origHttpsRequest = undefined;
    }
    if (this.origHttpGet) {
      http.get = this.origHttpGet;
      this.origHttpGet = undefined;
    }
    if (this.origHttpsGet) {
      https.get = this.origHttpsGet;
      this.origHttpsGet = undefined;
    }

    for (const interaction of this.interactions) {
      if (!interaction.consumed) {
        const seq = ++this.sequence;
        const item: ReplayItemReport = {
          sequence: seq,
          outcome: "MISSING",
          originalEventId: interaction.requestEvent.id,
          method: interaction.requestData.method,
          url: interaction.requestData.url,
          reason: "recorded_interaction_not_replayed"
        };
        this.items.push(item);
        this.db.appendReplayEvent({
          replayRunId: this.replayRunId,
          originalEventId: interaction.requestEvent.id,
          sequence: seq,
          outcome: "MISSING",
          details: {
            method: interaction.requestData.method,
            url: interaction.requestData.url
          }
        });
      }
    }

    const summary: ReplaySummary = {
      totalRecorded: this.interactions.length,
      matched: this.items.filter((i) => i.outcome === "MATCHED").length,
      mismatched: this.items.filter((i) => i.outcome === "MISMATCHED").length,
      missing: this.items.filter((i) => i.outcome === "MISSING").length,
      unexpected: this.items.filter((i) => i.outcome === "UNEXPECTED").length,
      skipped: this.items.filter((i) => i.outcome === "SKIPPED").length,
      unsupported: this.items.filter((i) => i.outcome === "UNSUPPORTED").length,
      errors: this.items.filter((i) => i.outcome === "ERROR").length
    };

    const status = failed ? "FAILED" : "COMPLETED";
    this.db.completeReplayRun(this.replayRunId, status, summary);

    return {
      replayRunId: this.replayRunId,
      sessionId: this.options.sessionId,
      mode: this.options.mode,
      status,
      summary,
      items: this.items
    };
  }

  private async evaluateOutbound(outbound: OutboundRequest): Promise<{
    passthrough?: boolean;
    unexpectedResponse?: Record<string, unknown>;
    matched?: MatchedReplayPayload;
  }> {
    const result = matchRequest(outbound, this.interactions, this.options.matching);

    if (!result.matched || !result.interaction) {
      const seq = ++this.sequence;
      const item: ReplayItemReport = {
        sequence: seq,
        outcome: "UNEXPECTED",
        method: outbound.method,
        url: outbound.url,
        reason: result.reason ?? "unmatched_request"
      };
      this.items.push(item);
      this.db.appendReplayEvent({
        replayRunId: this.replayRunId,
        sequence: seq,
        outcome: "UNEXPECTED",
        details: { method: outbound.method, url: outbound.url, reason: item.reason }
      });

      if (this.options.mode === "permissive" && this.options.allowPassthrough) {
        return { passthrough: true };
      }

      if (this.options.mode === "strict") {
        throw new StrictReplayError(
          `Strict replay blocked unexpected outbound request: ${outbound.method} ${outbound.url}`,
          { method: outbound.method, url: outbound.url, reason: item.reason }
        );
      }

      return {
        unexpectedResponse: {
          capsuleReplay: "UNEXPECTED",
          method: outbound.method,
          url: outbound.url,
          reason: item.reason
        }
      };
    }

    const interaction = result.interaction;

    if (this.options.timing === "recorded") {
      const delayMs =
        (interaction.responseData?.durationMs ?? interaction.errorData?.durationMs ?? 0) /
        this.options.speed;
      if (delayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }

    if (interaction.errorData) {
      const seq = ++this.sequence;
      this.items.push({
        sequence: seq,
        outcome: "MATCHED",
        originalEventId: interaction.requestEvent.id,
        method: outbound.method,
        url: outbound.url,
        reason: `replayed_error:${interaction.errorData.message}`
      });
      this.db.appendReplayEvent({
        replayRunId: this.replayRunId,
        originalEventId: interaction.requestEvent.id,
        sequence: seq,
        outcome: "MATCHED",
        details: { method: outbound.method, url: outbound.url, error: interaction.errorData.message }
      });
      const err = new Error(interaction.errorData.message);
      err.name = interaction.errorData.name ?? "Error";
      throw err;
    }

    if (!interaction.responseData) {
      const seq = ++this.sequence;
      this.items.push({
        sequence: seq,
        outcome: "ERROR",
        originalEventId: interaction.requestEvent.id,
        method: outbound.method,
        url: outbound.url,
        reason: "missing_recorded_response"
      });
      this.db.appendReplayEvent({
        replayRunId: this.replayRunId,
        originalEventId: interaction.requestEvent.id,
        sequence: seq,
        outcome: "ERROR",
        details: { method: outbound.method, url: outbound.url, reason: "missing_recorded_response" }
      });
      throw new StrictReplayError(
        `Recorded request has no response event: ${outbound.method} ${outbound.url}`
      );
    }

    const seq = ++this.sequence;
    this.items.push({
      sequence: seq,
      outcome: "MATCHED",
      originalEventId: interaction.requestEvent.id,
      method: outbound.method,
      url: outbound.url,
      status: interaction.responseData.status
    });
    this.db.appendReplayEvent({
      replayRunId: this.replayRunId,
      originalEventId: interaction.requestEvent.id,
      sequence: seq,
      outcome: "MATCHED",
      details: {
        method: outbound.method,
        url: outbound.url,
        status: interaction.responseData.status
      }
    });

    return {
      matched: {
        status: interaction.responseData.status,
        headers: interaction.responseData.headers,
        body: this.resolveResponseBody(interaction.responseData)
      }
    };
  }

  private resolveResponseBody(
    data: NonNullable<RecordedInteraction["responseData"]>
  ): Buffer | string | unknown | undefined {
    if (data.bodyBlob) {
      const loaded = this.db.getBlob(data.bodyBlob.blobId);
      return loaded?.data;
    }
    return data.body;
  }
}

async function extractOutbound(
  input: string | URL | Request,
  init?: RequestInit
): Promise<OutboundRequest> {
  let url: string;
  let method: string;
  const headers: Record<string, string> = {};
  let rawBody: string | undefined;

  if (input instanceof Request) {
    const cloned = input.clone();
    url = cloned.url;
    method = (init?.method ?? cloned.method ?? "GET").toUpperCase();
    cloned.headers.forEach((v, k) => {
      headers[k.toLowerCase()] = v;
    });
    if (init?.body !== undefined && init.body !== null) {
      rawBody = typeof init.body === "string" ? init.body : undefined;
    } else if (cloned.body !== null) {
      rawBody = await cloned.text();
    }
  } else {
    url = typeof input === "string" ? input : input.toString();
    method = (init?.method ?? "GET").toUpperCase();
    if (init?.headers instanceof Headers) {
      init.headers.forEach((v, k) => {
        headers[k.toLowerCase()] = v;
      });
    } else if (Array.isArray(init?.headers)) {
      for (const [k, v] of init.headers) {
        headers[k.toLowerCase()] = v;
      }
    } else if (init?.headers) {
      for (const [k, v] of Object.entries(init.headers)) {
        if (v !== undefined) headers[k.toLowerCase()] = String(v);
      }
    }
    if (typeof init?.body === "string") {
      rawBody = init.body;
    } else if (init?.body instanceof URLSearchParams) {
      rawBody = init.body.toString();
    }
  }

  let body: unknown = rawBody;
  if (rawBody !== undefined && (headers["content-type"] ?? "").includes("application/json")) {
    try {
      body = JSON.parse(rawBody);
    } catch {
      body = rawBody;
    }
  }

  return { url, method, headers, body };
}
