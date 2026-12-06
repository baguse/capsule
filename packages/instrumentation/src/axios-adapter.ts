import type { AxiosInstance, InternalAxiosRequestConfig } from "axios";
import { MonotonicClock, createId } from "@capsule/core";
import type { Recorder } from "@capsule/recorder";

interface CapsuleAxiosMeta {
  eventId?: string;
  correlationId: string;
  clock: MonotonicClock;
}

const CAPSULE_META = Symbol("capsuleAxiosMeta");

type ConfigWithMeta = InternalAxiosRequestConfig & {
  [CAPSULE_META]?: CapsuleAxiosMeta;
};

export class AxiosAdapter {
  private readonly recorder: Recorder;
  private readonly instance: AxiosInstance;
  private reqInterceptorId: number | undefined;
  private resInterceptorId: number | undefined;

  constructor(recorder: Recorder, instance: AxiosInstance) {
    this.recorder = recorder;
    this.instance = instance;
  }

  install(): void {
    if (this.reqInterceptorId !== undefined) return;

    this.reqInterceptorId = this.instance.interceptors.request.use((config) => {
      if (this.recorder.getStatus() !== "RECORDING") {
        return config;
      }

      const fullUrl = this.instance.getUri(config);
      const correlationId = createId("corr");
      const clock = new MonotonicClock();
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

      const reqEvent = this.recorder.recordHttpRequest({
        source: "axios",
        method: (config.method ?? "GET").toUpperCase(),
        url: fullUrl,
        headers,
        body: config.data,
        contentType: headers["content-type"],
        correlationId
      });

      (config as ConfigWithMeta)[CAPSULE_META] = {
        eventId: reqEvent?.id,
        correlationId,
        clock
      };

      return config;
    });

    this.resInterceptorId = this.instance.interceptors.response.use(
      (response) => {
        const meta = (response.config as ConfigWithMeta)[CAPSULE_META];
        if (meta?.eventId && this.recorder.getStatus() === "RECORDING") {
          const resHeaders: Record<string, string> = {};
          for (const [k, v] of Object.entries(response.headers ?? {})) {
            if (v !== undefined && v !== null) {
              resHeaders[k.toLowerCase()] = Array.isArray(v) ? v.join(", ") : String(v);
            }
          }

          this.recorder.recordHttpResponse({
            source: "axios",
            parentEventId: meta.eventId,
            status: response.status,
            headers: resHeaders,
            body: response.data,
            contentType: resHeaders["content-type"],
            durationMs: meta.clock.elapsedMs(),
            correlationId: meta.correlationId
          });
        }
        return response;
      },
      (error: unknown) => {
        const axiosErr = error as {
          config?: ConfigWithMeta;
          response?: { status: number; headers?: Record<string, unknown>; data?: unknown };
          message?: string;
          code?: string;
          name?: string;
        };
        const meta = axiosErr.config?.[CAPSULE_META];
        if (meta?.eventId && this.recorder.getStatus() === "RECORDING") {
          if (axiosErr.response) {
            const resHeaders: Record<string, string> = {};
            for (const [k, v] of Object.entries(axiosErr.response.headers ?? {})) {
              if (v !== undefined && v !== null) {
                resHeaders[k.toLowerCase()] = Array.isArray(v) ? v.join(", ") : String(v);
              }
            }
            this.recorder.recordHttpResponse({
              source: "axios",
              parentEventId: meta.eventId,
              status: axiosErr.response.status,
              headers: resHeaders,
              body: axiosErr.response.data,
              contentType: resHeaders["content-type"],
              durationMs: meta.clock.elapsedMs(),
              correlationId: meta.correlationId
            });
          } else {
            this.recorder.recordHttpError({
              source: "axios",
              parentEventId: meta.eventId,
              message: axiosErr.message ?? "Axios request failed",
              code: axiosErr.code,
              name: axiosErr.name,
              durationMs: meta.clock.elapsedMs(),
              correlationId: meta.correlationId
            });
          }
        }
        return Promise.reject(error);
      }
    );
  }

  uninstall(): void {
    if (this.reqInterceptorId !== undefined) {
      this.instance.interceptors.request.eject(this.reqInterceptorId);
      this.reqInterceptorId = undefined;
    }
    if (this.resInterceptorId !== undefined) {
      this.instance.interceptors.response.eject(this.resInterceptorId);
      this.resInterceptorId = undefined;
    }
  }
}
