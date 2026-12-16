import express, { type NextFunction, type Request, type Response } from "express";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  expandHomePath,
  loadServerConfig,
  resolveAgyBinary,
} from "./config.ts";
import { getAvailableModels, warmModelsCache } from "./models.ts";
import { SessionStore } from "./sessions.ts";
import {
  extractSessionTitleFromTranscript,
  findTranscriptPath,
  reconstructConversationFromTranscript,
} from "./transcripts.ts";
import { cleanupOldUploads } from "./attachments.ts";
import { runAgyChatTurn, type ChatRequestBody } from "./agyRunner.ts";
import { AgyWorkerPool } from "./workerPool.ts";
import {
  getControlStatus,
  installTermuxLaunchers,
  runAgyRemoteControl,
  scheduleServerRestart,
} from "./control.ts";
import { listInstalledSkills } from "./skills.ts";
import { getUsageData, warmUsageCache } from "./usage.ts";

const SERVER_STARTED_AT = Date.now();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, "..");
const distDir = path.join(projectRoot, "dist");

const config = loadServerConfig();
const sessions = new SessionStore(config.sessionsFile);
const workerPool = new AgyWorkerPool();

// Warm one standby agy worker in the background on startup (no competing subprocesses)
const DEFAULT_STANDBY_MODEL =
  (process.env.DEFAULT_MODEL || "gemini-4-carbon-low").trim();

function prewarmDefaults(): void {
  const { binary } = resolveAgyBinary(config.defaultCliCmd);
  if (binary) {
    workerPool.prewarmStandby({
      binary,
      model: DEFAULT_STANDBY_MODEL,
      agyMode: "auto",
      cwd: config.defaultCwd,
      dangerouslySkipPermissions: config.dangerouslySkipPermissions,
    });
  }
}

for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, () => {
    workerPool.shutdown();
    process.exit(0);
  });
}

// Cleanup stale attachment uploads on startup & periodically
cleanupOldUploads(config.uploadsDir);
setInterval(() => cleanupOldUploads(config.uploadsDir), 6 * 60 * 60 * 1000).unref();

const app = express();
app.disable("x-powered-by");

// CORS + Chrome Private Network Access headers so mobile browsers & AI Studio / Vite dev origins work cleanly
app.use((req: Request, res: Response, next: NextFunction) => {
  const origin = req.headers.origin;
  res.setHeader("Access-Control-Allow-Origin", origin || "*");
  res.setHeader("Vary", "Origin");
  res.setHeader(
    "Access-Control-Allow-Methods",
    "GET, POST, PUT, PATCH, DELETE, OPTIONS"
  );
  res.setHeader(
    "Access-Control-Allow-Headers",
    "Content-Type, Authorization, X-Requested-With"
  );
  res.setHeader("Access-Control-Allow-Private-Network", "true");

  if (req.method === "OPTIONS") {
    res.status(204).end();
    return;
  }
  next();
});

app.use(express.json({ limit: "25mb" }));

// Optional Bearer token guard for API routes
function requireAuth(req: Request, res: Response, next: NextFunction): void {
  if (!config.token) {
    next();
    return;
  }

  const authHeader = (req.headers.authorization || "").trim();
  const bearerMatch = authHeader.match(/^Bearer\s+(.+)$/i);
  const queryToken =
    typeof req.query.token === "string" ? req.query.token.trim() : "";
  const supplied = bearerMatch ? bearerMatch[1].trim() : queryToken;

  if (supplied !== config.token) {
    res.status(401).json({
      ok: false,
      error: "Unauthorized. Check your Bearer token in Backend Settings.",
    });
    return;
  }

  next();
}

// GET /health
app.get("/health", requireAuth, async (req: Request, res: Response) => {
  const requestedCli =
    typeof req.query.cliCmd === "string" ? req.query.cliCmd : undefined;
  const { binary, displayCmd } = resolveAgyBinary(requestedCli);

  res.json({
    ok: true,
    cwd: config.defaultCwd,
    hostname: os.hostname(),
    platform: `${process.platform} (${os.arch()})`,
    cliCmd: displayCmd,
    cliPath: binary || undefined,
    cliAvailable: Boolean(binary),
    activeSessions: sessions.size(),
    workerPool: workerPool.stats(),
    authRequired: Boolean(config.token),
    serverTime: new Date().toISOString(),
  });
});

// GET /models
app.get("/models", requireAuth, async (req: Request, res: Response) => {
  const forceRefresh = req.query.refresh === "1" || req.query.refresh === "true";
  const cliCmd =
    typeof req.query.cliCmd === "string" ? req.query.cliCmd : undefined;

  const result = await getAvailableModels(cliCmd, forceRefresh);
  res.json({
    ok: true,
    fromLiveCli: result.fromLiveCli,
    models: result.models,
    grouped: result.grouped,
  });
});

// POST /chat — streams real Antigravity CLI events via SSE
app.post("/chat", requireAuth, async (req: Request, res: Response) => {
  const body = (req.body || {}) as ChatRequestBody;

  // Disable request/socket timeouts for long-running multi-step SSE agent turns
  req.setTimeout(0);
  res.setTimeout(0);

  res.status(200);
  res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders();

  const abortController = new AbortController();
  let closed = false;

  res.on("close", () => {
    if (!res.writableEnded) {
      closed = true;
      abortController.abort();
    }
  });

  const emitter = {
    send(event: string, data: Record<string, unknown>) {
      if (closed || res.writableEnded) return;
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    },
    comment(text: string) {
      if (closed || res.writableEnded) return;
      res.write(`: ${text}\n\n`);
    },
    isClosed() {
      return closed || res.writableEnded;
    },
  };

  try {
    await runAgyChatTurn({
      body,
      config,
      sessions,
      workerPool,
      emitter,
      signal: abortController.signal,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Unexpected backend error.";
    emitter.send("error", { message: msg });
    emitter.send("done", {});
  } finally {
    if (!res.writableEnded) {
      res.end();
    }
  }
});

// POST /exec — executes a shell command in Termux
app.post("/exec", requireAuth, (req: Request, res: Response) => {
  const { command, cwd, timeoutMs } = (req.body || {}) as {
    command?: string;
    cwd?: string;
    timeoutMs?: number;
  };

  if (typeof command !== "string" || !command.trim()) {
    res.status(400).json({ error: "Missing required 'command' string." });
    return;
  }

  const targetCwd = expandHomePath(cwd, config.defaultCwd);
  if (!fs.existsSync(targetCwd) || !fs.statSync(targetCwd).isDirectory()) {
    res.status(400).json({ error: `Directory does not exist: ${targetCwd}` });
    return;
  }

  const maxMs = Math.min(
    Math.max(Number(timeoutMs) || config.execTimeoutMs, 1000),
    180_000
  );
  const maxOutputBytes = 512_000;

  const shell = process.env.SHELL || "bash";
  const child = spawn(shell, ["-lc", command], {
    cwd: targetCwd,
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...process.env,
      TERM: "dumb",
    },
  });

  let stdout = "";
  let stderr = "";
  let timedOut = false;
  let responded = false;

  const timer = setTimeout(() => {
    timedOut = true;
    child.kill("SIGTERM");
    setTimeout(() => {
      if (child.exitCode === null) child.kill("SIGKILL");
    }, 1500).unref();
  }, maxMs);

  const appendCapped = (current: string, chunk: Buffer): string => {
    if (current.length >= maxOutputBytes) return current;
    const next = current + chunk.toString("utf8");
    return next.length > maxOutputBytes
      ? `${next.slice(0, maxOutputBytes)}\n... [output truncated]`
      : next;
  };

  child.stdout?.on("data", (chunk: Buffer) => {
    stdout = appendCapped(stdout, chunk);
  });

  child.stderr?.on("data", (chunk: Buffer) => {
    stderr = appendCapped(stderr, chunk);
  });

  child.on("error", (err) => {
    clearTimeout(timer);
    if (responded) return;
    responded = true;
    res.status(500).json({ error: `Failed to execute command: ${err.message}` });
  });

  child.on("close", (code) => {
    clearTimeout(timer);
    if (responded) return;
    responded = true;
    if (timedOut) {
      stderr = `${stderr}${stderr ? "\n" : ""}Command timed out after ${Math.round(maxMs / 1000)}s.`;
    }
    res.json({
      exitCode: timedOut ? 124 : (code ?? 0),
      stdout,
      stderr,
      cwd: targetCwd,
    });
  });
});

// GET /files — lists directory entries for the Termux workspace browser
app.get("/files", requireAuth, (req: Request, res: Response) => {
  const dirParam = typeof req.query.dir === "string" ? req.query.dir : "";
  const targetDir = expandHomePath(dirParam, config.defaultCwd);

  try {
    if (!fs.existsSync(targetDir)) {
      res.status(404).json({ error: `Directory not found: ${targetDir}` });
      return;
    }

    const stat = fs.statSync(targetDir);
    if (!stat.isDirectory()) {
      res.status(400).json({ error: `Not a directory: ${targetDir}` });
      return;
    }

    const dirents = fs.readdirSync(targetDir, { withFileTypes: true });
    const items = dirents
      .filter((entry) => entry.name !== ".git" && entry.name !== "node_modules")
      .map((entry) => {
        const fullPath = path.join(targetDir, entry.name);
        let isDir = entry.isDirectory();
        let size = 0;
        try {
          const entryStat = fs.statSync(fullPath);
          isDir = entryStat.isDirectory();
          size = isDir ? 0 : entryStat.size;
        } catch {
          // Ignore broken symlinks
        }
        return {
          name: entry.name,
          path: fullPath,
          isDir,
          size,
        };
      })
      .sort((a, b) => {
        if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
        return a.name.localeCompare(b.name);
      });

    res.json({
      cwd: targetDir,
      parent: path.dirname(targetDir),
      items,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to list directory.";
    res.status(500).json({ error: msg });
  }
});

// GET /file — reads a text file from Termux for attaching into chat
app.get("/file", requireAuth, (req: Request, res: Response) => {
  const pathParam = typeof req.query.path === "string" ? req.query.path : "";
  if (!pathParam.trim()) {
    res.status(400).json({ error: "Missing required 'path' query parameter." });
    return;
  }

  const targetPath = expandHomePath(pathParam, config.defaultCwd);

  try {
    if (!fs.existsSync(targetPath)) {
      res.status(404).json({ error: `File not found: ${targetPath}` });
      return;
    }

    const stat = fs.statSync(targetPath);
    if (!stat.isFile()) {
      res.status(400).json({ error: `Not a regular file: ${targetPath}` });
      return;
    }

    if (stat.size > config.maxFileReadBytes) {
      res.status(413).json({
        error: `File is too large (${Math.round(stat.size / 1024)} KB). Max allowed is ${Math.round(config.maxFileReadBytes / 1024)} KB.`,
      });
      return;
    }

    const buf = fs.readFileSync(targetPath);
    // Reject obvious binary files (null bytes in first 4KB)
    const sampleLen = Math.min(buf.length, 4096);
    for (let i = 0; i < sampleLen; i++) {
      if (buf[i] === 0) {
        res.status(415).json({
          error: `Cannot attach binary file "${path.basename(targetPath)}" as text.`,
        });
        return;
      }
    }

    res.json({
      name: path.basename(targetPath),
      path: targetPath,
      content: buf.toString("utf8"),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to read file.";
    res.status(500).json({ error: msg });
  }
});

// GET /media — serves local image files for inline rendering in chat messages
const IMAGE_MIME_BY_EXT: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".svg": "image/svg+xml",
  ".avif": "image/avif",
  ".bmp": "image/bmp",
};

const MAX_MEDIA_BYTES = 30 * 1024 * 1024; // 30 MB

app.get("/media", requireAuth, (req: Request, res: Response) => {
  const rawParam = typeof req.query.path === "string" ? req.query.path.trim() : "";
  if (!rawParam) {
    res.status(400).json({ error: "Missing required 'path' query parameter." });
    return;
  }

  let normalized = rawParam;
  if (normalized.startsWith("file://")) {
    try {
      normalized = decodeURIComponent(normalized.slice("file://".length));
    } catch {
      normalized = normalized.slice("file://".length);
    }
  }

  const targetPath = expandHomePath(normalized, config.defaultCwd);
  const ext = path.extname(targetPath).toLowerCase();
  const mimeType = IMAGE_MIME_BY_EXT[ext];

  if (!mimeType) {
    res.status(415).json({ error: `Unsupported image type: ${ext || "unknown"}` });
    return;
  }

  try {
    if (!fs.existsSync(targetPath)) {
      res.status(404).json({ error: `Image not found: ${targetPath}` });
      return;
    }

    const stat = fs.statSync(targetPath);
    if (!stat.isFile()) {
      res.status(400).json({ error: `Not a regular file: ${targetPath}` });
      return;
    }

    if (stat.size > MAX_MEDIA_BYTES) {
      res.status(413).json({ error: "Image exceeds 30 MB limit." });
      return;
    }

    res.setHeader("Content-Type", mimeType);
    res.setHeader("Cache-Control", "private, max-age=3600");
    res.setHeader("X-Content-Type-Options", "nosniff");

    if (req.query.download === "1" || req.query.download === "true") {
      const safeFilename = path.basename(targetPath).replace(/["\\\r\n]/g, "_");
      res.setHeader("Content-Disposition", `attachment; filename="${safeFilename}"`);
    }

    fs.createReadStream(targetPath).pipe(res);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to read image.";
    res.status(500).json({ error: msg });
  }
});

// Session mapping inspection / recovery / reset endpoints
app.get("/sessions", requireAuth, (_req: Request, res: Response) => {
  const enriched = sessions.list().map((sess) => {
    const hasTranscript = Boolean(findTranscriptPath(sess.conversationId));
    let title = sess.title;
    if (!title && hasTranscript) {
      title = extractSessionTitleFromTranscript(sess.conversationId) || undefined;
      if (title) {
        sessions.patch(sess.sessionId, { title });
      }
    }
    return {
      ...sess,
      title: title || "Recovered conversation",
      hasTranscript,
    };
  });
  res.json({ ok: true, sessions: enriched });
});

app.get("/sessions/:id/messages", requireAuth, (req: Request, res: Response) => {
  const sess = sessions.get(req.params.id);
  if (!sess) {
    res.status(404).json({ ok: false, error: "Session not found." });
    return;
  }

  const { messages, title: derivedTitle } = reconstructConversationFromTranscript(
    sess.conversationId
  );
  const title = sess.title || derivedTitle || "Recovered conversation";
  if (!sess.title && derivedTitle) {
    sessions.patch(sess.sessionId, { title: derivedTitle });
  }

  res.json({
    ok: true,
    session: {
      id: sess.sessionId,
      conversationId: sess.conversationId,
      title,
      profileId: "antigravity-default",
      pinned: Boolean(sess.pinned),
      cwd: sess.cwd,
      model: sess.model,
      messageCount: Math.max(sess.messageCount, messages.length),
      createdAt: sess.createdAt,
      updatedAt: sess.updatedAt,
      messages,
    },
  });
});

app.patch("/sessions/:id", requireAuth, (req: Request, res: Response) => {
  const { title, pinned } = (req.body || {}) as {
    title?: string;
    pinned?: boolean;
  };
  const updated = sessions.patch(req.params.id, {
    ...(typeof title === "string" && title.trim() ? { title: title.trim() } : {}),
    ...(typeof pinned === "boolean" ? { pinned } : {}),
  });
  res.json({ ok: true, updated: Boolean(updated), session: updated });
});

app.delete("/sessions/:id", requireAuth, (req: Request, res: Response) => {
  const deleted = sessions.delete(req.params.id);
  workerPool.evictSession(req.params.id);
  res.json({ ok: true, deleted });
});

// Remote control & Termux launcher management endpoints
app.get("/control/status", requireAuth, async (_req: Request, res: Response) => {
  try {
    const status = await getControlStatus(projectRoot, config, SERVER_STARTED_AT);
    res.json({ ok: true, ...status });
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to inspect control status.";
    res.status(500).json({ ok: false, error: msg });
  }
});

app.post("/control/agy-remote", requireAuth, async (req: Request, res: Response) => {
  const { action, name, cliCmd } = (req.body || {}) as {
    action?: string;
    name?: string;
    cliCmd?: string;
  };
  if (action !== "start" && action !== "status" && action !== "stop") {
    res.status(400).json({
      ok: false,
      error: "action must be one of 'start', 'status', or 'stop'.",
    });
    return;
  }
  const result = await runAgyRemoteControl(action, { name, cliCmd });
  res.status(result.ok ? 200 : 500).json(result);
});

app.post("/control/install-launchers", requireAuth, (_req: Request, res: Response) => {
  try {
    const result = installTermuxLaunchers(projectRoot, config);
    res.json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to install Termux launchers.";
    res.status(500).json({ ok: false, error: msg });
  }
});

app.post("/control/restart-server", requireAuth, (_req: Request, res: Response) => {
  res.json({
    ok: true,
    message: "Restarting Termux bridge server...",
  });
  scheduleServerRestart(projectRoot, config);
});

// GET /skills — lists installed, workspace, and built-in Antigravity skills
app.get("/skills", requireAuth, (req: Request, res: Response) => {
  try {
    const cwdParam = typeof req.query.cwd === "string" ? req.query.cwd : "";
    const targetCwd = expandHomePath(cwdParam, config.defaultCwd);
    const result = listInstalledSkills(targetCwd);
    res.json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to list installed skills.";
    res.status(500).json({ ok: false, error: msg });
  }
});

// GET /usage — returns live Antigravity account quota + local usage activity
app.get("/usage", requireAuth, async (req: Request, res: Response) => {
  try {
    const forceRefresh = req.query.refresh === "1" || req.query.refresh === "true";
    const cliCmd =
      typeof req.query.cliCmd === "string" ? req.query.cliCmd : undefined;
    const result = await getUsageData({
      cliCmd,
      forceRefresh,
      bridgeSessionsCount: sessions.size(),
    });
    res.json(result);
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Failed to load usage data.";
    res.status(500).json({ ok: false, error: msg });
  }
});

// Serve built frontend bundle when dist/ exists (single-port Termux convenience!)
if (fs.existsSync(path.join(distDir, "index.html"))) {
  app.use(
    express.static(distDir, {
      setHeaders: (res, filePath) => {
        const base = path.basename(filePath);
        if (base === "index.html" || base === "sw.js") {
          res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
        } else if (filePath.includes(`${path.sep}assets${path.sep}`)) {
          res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
        }
      },
    })
  );
  app.get("*", (req: Request, res: Response, next: NextFunction) => {
    if (
      req.path.startsWith("/health") ||
      req.path.startsWith("/models") ||
      req.path.startsWith("/chat") ||
      req.path.startsWith("/exec") ||
      req.path.startsWith("/files") ||
      req.path.startsWith("/file") ||
      req.path.startsWith("/media") ||
      req.path.startsWith("/sessions") ||
      req.path.startsWith("/control") ||
      req.path.startsWith("/skills") ||
      req.path.startsWith("/usage")
    ) {
      next();
      return;
    }
    // Never serve index.html for missing JS/CSS/asset files (avoids MIME errors after rebuilds)
    if (
      req.path.startsWith("/assets/") ||
      req.path === "/sw.js" ||
      /\.(?:js|mjs|css|map|png|jpe?g|gif|webp|svg|ico|woff2?|json|webmanifest)$/i.test(
        req.path
      )
    ) {
      res.status(404).end();
      return;
    }
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
    res.sendFile(path.join(distDir, "index.html"));
  });
}

const server = app.listen(config.port, config.host, () => {
  const { binary, displayCmd } = resolveAgyBinary(config.defaultCliCmd);
  const servingUi = fs.existsSync(path.join(distDir, "index.html"));
  console.log("");
  console.log("  Antigravity Termux Bridge");
  console.log(`  Local:    http://127.0.0.1:${config.port}`);
  if (config.host === "0.0.0.0") {
    console.log(`  Network:  http://0.0.0.0:${config.port}`);
  }
  console.log(`  CLI:      ${binary ? `${displayCmd} (${binary})` : "NOT FOUND in PATH"}`);
  console.log(`  Workdir:  ${config.defaultCwd}`);
  console.log(`  Auth:     ${config.token ? "Bearer token enabled" : "Open (local)"}`);
  console.log(`  Web UI:   ${servingUi ? "Serving built dist/ on same port" : "API only (run npm run build to serve UI)"}`);
  console.log(`  Prewarm:  ${DEFAULT_STANDBY_MODEL} standby worker starting...`);
  console.log("");
  prewarmDefaults();
  // Gently warm usage quota cache shortly after boot so opening Usage feels instant
  setTimeout(() => warmUsageCache(config.defaultCliCmd), 4000).unref();
});

// Prevent Node's default 5-minute requestTimeout from dropping long-running SSE chat turns
server.requestTimeout = 0;
server.headersTimeout = 60_000;
