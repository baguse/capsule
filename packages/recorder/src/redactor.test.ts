import { describe, it, expect } from "vitest";
import { Redactor } from "./redactor.js";

describe("Redactor", () => {
  it("redacts default sensitive headers case-insensitively", () => {
    const redactor = new Redactor();
    const { headers, redactedHeaders } = redactor.redactHeaders({
      Authorization: "Bearer super-secret-token",
      "X-API-Key": "key-123",
      "Content-Type": "application/json"
    });

    expect(headers["authorization"]).toBe("[REDACTED]");
    expect(headers["x-api-key"]).toBe("[REDACTED]");
    expect(headers["content-type"]).toBe("application/json");
    expect(redactedHeaders).toEqual(["authorization", "x-api-key"]);
  });

  it("redacts nested sensitive JSON keys and configured JSON paths", () => {
    const redactor = new Redactor({
      jsonPaths: ["$.payment.cardNumber", "$.credentials.*"]
    });

    const { value, redactedJsonPaths } = redactor.redactJson({
      user: {
        email: "dev@example.com",
        password: "my-password"
      },
      payment: {
        cardNumber: "4111-1111-1111-1111",
        last4: "1111"
      },
      credentials: {
        tokenA: "abc",
        tokenB: "def"
      }
    });

    expect(value).toEqual({
      user: {
        email: "dev@example.com",
        password: "[REDACTED]"
      },
      payment: {
        cardNumber: "[REDACTED]",
        last4: "1111"
      },
      credentials: {
        tokenA: "[REDACTED]",
        tokenB: "[REDACTED]"
      }
    });
    expect(redactedJsonPaths).toContain("$.user.password");
    expect(redactedJsonPaths).toContain("$.payment.cardNumber");
    expect(redactedJsonPaths).toContain("$.credentials.tokenA");
    expect(redactedJsonPaths).toContain("$.credentials.tokenB");
  });

  it("excludes configured hosts and paths", () => {
    const redactor = new Redactor({
      excludedHosts: ["internal.metrics"],
      excludedPaths: ["/health"]
    });

    expect(redactor.shouldExcludeUrl("https://internal.metrics/v1/events")).toBe(true);
    expect(redactor.shouldExcludeUrl("https://api.example.com/health/live")).toBe(true);
    expect(redactor.shouldExcludeUrl("https://api.example.com/checkout")).toBe(false);
  });
});
