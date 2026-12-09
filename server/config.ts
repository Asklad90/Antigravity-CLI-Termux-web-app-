import "dotenv/config";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";

export interface ServerConfig {
  port: number;
  host: string;
  token: string;
  defaultCwd: string;
  defaultCliCmd: string;
  dangerouslySkipPermissions: boolean;
  dataDir: string;
  uploadsDir: string;
  sessionsFile: string;
  execTimeoutMs: number;
  maxFileReadBytes: number;
}

function parseBool(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value.trim() === "") return fallback;
  const v = value.trim().toLowerCase();
  if (["1", "true", "yes", "on"].includes(v)) return true;
  if (["0", "false", "no", "off"].includes(v)) return false;
  return fallback;
}

export function expandHomePath(rawPath: string | undefined, fallbackDir: string): string {
  const trimmed = (rawPath || "").trim();
  if (!trimmed) return path.resolve(fallbackDir);

  const home = os.homedir();
  let expanded = trimmed;
  if (expanded === "~") {
    expanded = home;
  } else if (expanded.startsWith("~/")) {
    expanded = path.join(home, expanded.slice(2));
  }
  expanded = expanded.replace(/\$HOME\b/g, home);

  return path.isAbsolute(expanded)
    ? path.resolve(expanded)
    : path.resolve(fallbackDir, expanded);
}

function isExecutableFile(filePath: string): boolean {
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) return false;
    fs.accessSync(filePath, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function findExecutableInPath(cmd: string): string | null {
  const clean = cmd.trim();
  if (!clean) return null;

  // Guard against shell metacharacters or multi-word injection
  if (!/^[a-zA-Z0-9._/@+-]+$/.test(clean)) {
    return null;
  }

  if (clean.includes("/")) {
    const expanded = expandHomePath(clean, os.homedir());
    return isExecutableFile(expanded) ? expanded : null;
  }

  const pathDirs = (process.env.PATH || "").split(path.delimiter).filter(Boolean);
  const extraDirs = [
    process.env.PREFIX ? path.join(process.env.PREFIX, "bin") : "",
    "/data/data/com.termux/files/usr/bin",
    path.join(os.homedir(), ".local/bin"),
  ].filter(Boolean);

  for (const dir of [...new Set([...pathDirs, ...extraDirs])]) {
    const candidate = path.join(dir, clean);
    if (isExecutableFile(candidate)) {
      return candidate;
    }
  }

  try {
    const out = execFileSync("bash", ["-lc", `command -v -- "${clean}"`], {
      encoding: "utf8",
      timeout: 3000,
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    if (out && isExecutableFile(out)) {
      return out;
    }
  } catch {
    // Not found
  }

  return null;
}

/**
 * Resolves the Antigravity CLI binary.
 * If the frontend still sends legacy "antigravity" and only "agy" exists (standard on Termux),
 * transparently fall back to "agy".
 */
export function resolveAgyBinary(requestedCmd?: string): {
  binary: string | null;
  displayCmd: string;
} {
  const candidates: string[] = [];
  const req = (requestedCmd || "").trim();
  if (req) candidates.push(req);
  if (process.env.AGY_CMD?.trim()) candidates.push(process.env.AGY_CMD.trim());
  candidates.push("agy", "antigravity");

  for (const candidate of [...new Set(candidates)]) {
    const resolved = findExecutableInPath(candidate);
    if (resolved) {
      return { binary: resolved, displayCmd: path.basename(resolved) };
    }
  }

  return { binary: null, displayCmd: req || "agy" };
}

export function loadServerConfig(): ServerConfig {
  const port = Number(process.env.PORT || process.env.BRIDGE_PORT || 8787) || 8787;
  const host = (process.env.HOST || process.env.BRIDGE_HOST || "0.0.0.0").trim();
  const token = (
    process.env.BRIDGE_TOKEN ||
    process.env.TERMUX_BRIDGE_TOKEN ||
    ""
  ).trim();
  const defaultCwd = expandHomePath(
    process.env.DEFAULT_CWD || process.env.TERMUX_BRIDGE_CWD,
    os.homedir()
  );
  const resolved = resolveAgyBinary(process.env.AGY_CMD);
  const dataDir = expandHomePath(
    process.env.BRIDGE_DATA_DIR,
    path.join(os.homedir(), ".gemini", "antigravity-web-bridge")
  );
  const uploadsDir = path.join(dataDir, "uploads");
  const sessionsFile = path.join(dataDir, "sessions.json");

  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(uploadsDir, { recursive: true });

  return {
    port,
    host,
    token,
    defaultCwd,
    defaultCliCmd: resolved.displayCmd,
    dangerouslySkipPermissions: parseBool(
      process.env.AGY_DANGEROUSLY_SKIP_PERMISSIONS,
      true
    ),
    dataDir,
    uploadsDir,
    sessionsFile,
    execTimeoutMs: Number(process.env.EXEC_TIMEOUT_MS || 60_000) || 60_000,
    maxFileReadBytes: Number(process.env.MAX_FILE_READ_BYTES || 512_000) || 512_000,
  };
}
