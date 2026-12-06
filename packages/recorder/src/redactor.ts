import type { RedactionMetadata } from "@capsule/core";
import { RedactionConfigSchema, type RedactionConfig } from "@capsule/schema";

const REDACTED_VALUE = "[REDACTED]";

export class Redactor {
  readonly config: RedactionConfig;
  private readonly headerSet: Set<string>;
  private readonly keySet: Set<string>;

  constructor(config?: Partial<RedactionConfig>) {
    this.config = RedactionConfigSchema.parse(config ?? {});
    this.headerSet = new Set(this.config.headers.map((h) => h.toLowerCase()));
    this.keySet = new Set(this.config.sensitiveKeys.map((k) => k.toLowerCase()));
  }

  shouldExcludeUrl(rawUrl: string): boolean {
    try {
      const parsed = new URL(rawUrl);
      if (this.config.excludedHosts.some((h) => h.toLowerCase() === parsed.hostname.toLowerCase())) {
        return true;
      }
      if (this.config.excludedPaths.some((p) => parsed.pathname.startsWith(p))) {
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }

  redactHeaders(headers: Record<string, string>): {
    headers: Record<string, string>;
    redactedHeaders: string[];
  } {
    const result: Record<string, string> = {};
    const redactedHeaders: string[] = [];

    for (const [key, value] of Object.entries(headers)) {
      const lower = key.toLowerCase();
      if (this.headerSet.has(lower)) {
        result[lower] = REDACTED_VALUE;
        redactedHeaders.push(lower);
      } else {
        result[lower] = value;
      }
    }
    return { headers: result, redactedHeaders };
  }

  redactJson(value: unknown): {
    value: unknown;
    redactedJsonPaths: string[];
  } {
    const redactedPaths = new Set<string>();
    const parsedRules = this.config.jsonPaths.map((rule) =>
      rule.replace(/^\$\.?/, "").split(".").filter(Boolean)
    );

    const visit = (node: unknown, currentPath: string[]): unknown => {
      if (node === null || node === undefined || typeof node !== "object") {
        return node;
      }
      if (Array.isArray(node)) {
        return node.map((item, idx) => visit(item, [...currentPath, String(idx)]));
      }

      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
        const nextPath = [...currentPath, k];
        const dotPath = `$.${nextPath.join(".")}`;

        const matchesKey = this.keySet.has(k.toLowerCase());
        const matchesRule = parsedRules.some((ruleSegments) =>
          matchPathSegments(ruleSegments, nextPath)
        );

        if (matchesKey || matchesRule) {
          out[k] = REDACTED_VALUE;
          redactedPaths.add(dotPath);
        } else {
          out[k] = visit(v, nextPath);
        }
      }
      return out;
    };

    const redacted = visit(value, []);
    return { value: redacted, redactedJsonPaths: Array.from(redactedPaths) };
  }

  buildMetadata(redactedHeaders: string[], redactedJsonPaths: string[]): RedactionMetadata {
    return {
      applied: redactedHeaders.length > 0 || redactedJsonPaths.length > 0,
      redactedHeaders,
      redactedJsonPaths
    };
  }
}

function matchPathSegments(rule: string[], target: string[]): boolean {
  if (rule.length !== target.length) return false;
  for (let i = 0; i < rule.length; i++) {
    if (rule[i] === "*") continue;
    if (rule[i] !== target[i]) return false;
  }
  return true;
}
