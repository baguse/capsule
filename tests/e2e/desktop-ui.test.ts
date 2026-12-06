import { describe, it, expect, beforeEach, afterEach } from "vitest";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { chromium } from "playwright";
import { CapsuleEngine } from "@capsule/engine";

function serveStaticDist(distDir: string): Promise<{ server: http.Server; url: string }> {
  const mimeTypes: Record<string, string> = {
    ".html": "text/html",
    ".js": "application/javascript",
    ".css": "text/css"
  };

  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const reqPath = (req.url ?? "/").split("?")[0]!;
      const rel = reqPath === "/" ? "index.html" : reqPath.replace(/^\/+/, "");
      const filePath = path.join(distDir, rel);
      if (!fs.existsSync(filePath)) {
        res.writeHead(404);
        res.end("Not found");
        return;
      }
      const ext = path.extname(filePath);
      res.writeHead(200, { "content-type": mimeTypes[ext] ?? "application/octet-stream" });
      fs.createReadStream(filePath).pipe(res);
    });
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address() as { port: number };
      resolve({ server, url: `http://127.0.0.1:${addr.port}` });
    });
  });
}

describe("Desktop UI E2E", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "capsule-ui-e2e-"));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("connects to CapsuleEngine, inspects a session, and runs replay with zero console errors", async () => {
    const engine = new CapsuleEngine({ dataDir: tmpDir });
    const info = await engine.start(0);

    // Seed a real project + session + event in SQLite
    const project = engine.db.upsertProject({ name: "ui-test-proj", rootPath: tmpDir });
    engine.recorder.startSession({ projectId: project.id, name: "ui-checkout-bug" });
    engine.recorder.recordHttpRequest({
      source: "node-fetch",
      method: "POST",
      url: "https://api.example.com/pay",
      headers: { authorization: "Bearer secret-tok" },
      body: { amount: 100 }
    });
    engine.recorder.stopSession();

    const distDir = path.resolve(process.cwd(), "apps/desktop/dist");
    const uiServer = await serveStaticDist(distDir);
    const executablePath = resolveChromiumExecutable();
    const browser = await chromium.launch({
      headless: true,
      ...(executablePath ? { executablePath } : {})
    });

    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];

    try {
      const page = await browser.newPage();
      page.on("console", (msg) => {
        if (msg.type() === "error") consoleErrors.push(msg.text());
      });
      page.on("pageerror", (err) => pageErrors.push(err.message));

      await page.goto(uiServer.url, { waitUntil: "networkidle" });

      // Navigate to Settings and connect
      await page.getByRole("button", { name: "Settings" }).first().click();
      await page.locator("#engine-url").fill(`http://${info.host}:${info.port}`);
      await page.locator("#engine-token").fill(info.token);
      await page.getByRole("button", { name: "Save & Connect" }).click();

      await page.getByText("ENGINE CONNECTED").waitFor({ timeout: 5000 });

      // Go to Home and click into the session inspector
      await page.getByRole("button", { name: "Home" }).click();
      await page.getByText("ui-checkout-bug").first().click();

      // Verify 3-panel Session Inspector shows the event and redaction notice
      await page.getByText("#1 http.request").waitFor({ timeout: 5000 });
      await page.getByText("Redaction applied").waitFor({ timeout: 5000 });

      // Run replay from Replay screen
      await page.getByRole("button", { name: "Replay Session" }).click();
      await page.getByRole("button", { name: "Start Replay" }).click();
      await page.getByText("Total: 1").waitFor({ timeout: 5000 });

      expect(consoleErrors).toEqual([]);
      expect(pageErrors).toEqual([]);
    } finally {
      await browser.close();
      uiServer.server.close();
      await engine.stop();
    }
  }, 20_000);
});

function resolveChromiumExecutable(): string | undefined {
  const defaultPath = chromium.executablePath();
  if (fs.existsSync(defaultPath)) return defaultPath;

  const cacheDir = path.join(os.homedir(), "Library", "Caches", "ms-playwright");
  if (!fs.existsSync(cacheDir)) return undefined;

  for (const entry of fs.readdirSync(cacheDir)) {
    if (entry.startsWith("chromium_headless_shell-")) {
      const candidate = path.join(
        cacheDir,
        entry,
        "chrome-headless-shell-mac-arm64",
        "chrome-headless-shell"
      );
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  return undefined;
}
