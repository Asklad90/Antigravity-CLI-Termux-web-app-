import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { resolveAgyBinary } from "./config.ts";

const execFileAsync = promisify(execFile);

export interface UsageBucket {
  id: string;
  name: string;
  description?: string;
  window: string;
  remainingFraction: number;
  remainingPercent: number;
  usedPercent: number;
  resetTime?: string;
}

export interface UsageGroup {
  name: string;
  description?: string;
  buckets: UsageBucket[];
}

export interface LocalActivitySummary {
  cliConversations: number;
  cliHistoryEntries: number;
  cliDiskBytes: number;
  bridgeSessions: number;
  installedSkillsCount: number;
}

export interface UsageResponse {
  ok: boolean;
  fetchedAt: string;
  cached: boolean;
  description?: string;
  groups: UsageGroup[];
  rawText?: string;
  error?: string;
  local: LocalActivitySummary;
}

interface RawUsageBucket {
  id?: string;
  name?: string;
  description?: string;
  window?: string;
  remaining_fraction?: number;
  reset_time?: string;
}

interface RawUsageGroup {
  name?: string;
  description?: string;
  buckets?: RawUsageBucket[];
}

interface RawAgyUsagePayload {
  status?: string;
  response?: string;
  error?: string;
  command?: {
    name?: string;
    data?: {
      description?: string;
      groups?: RawUsageGroup[];
    };
  };
}

interface CachedQuota {
  ok: boolean;
  fetchedAt: number;
  description?: string;
  groups: UsageGroup[];
  rawText?: string;
  error?: string;
}

const CACHE_TTL_MS = 2 * 60 * 1000;
let cachedQuota: CachedQuota | null = null;
let inFlightFetch: Promise<CachedQuota> | null = null;

function stripAnsi(text: string): string {
  return text.replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, "").trim();
}

function getDirBytes(dirPath: string): { fileCount: number; totalBytes: number } {
  if (!fs.existsSync(dirPath)) return { fileCount: 0, totalBytes: 0 };
  let fileCount = 0;
  let totalBytes = 0;
  try {
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(dirPath, entry.name);
      try {
        const st = fs.statSync(fullPath);
        if (st.isFile()) {
          fileCount++;
          totalBytes += st.size;
        }
      } catch {
        // Ignore inaccessible entries
      }
    }
  } catch {
    // Ignore directory errors
  }
  return { fileCount, totalBytes };
}

export function collectLocalActivity(bridgeSessionsCount: number): LocalActivitySummary {
  const home = os.homedir();
  const agyDir = path.join(home, ".gemini", "antigravity-cli");
  const conversationsDir = path.join(agyDir, "conversations");
  const brainDir = path.join(agyDir, "brain");
  const historyFile = path.join(agyDir, "history.jsonl");
  const skillsDir = path.join(home, ".gemini", "config", "skills");

  const convStats = getDirBytes(conversationsDir);

  let brainCount = 0;
  try {
    if (fs.existsSync(brainDir)) {
      brainCount = fs
        .readdirSync(brainDir, { withFileTypes: true })
        .filter((d) => d.isDirectory()).length;
    }
  } catch {
    // Ignore
  }

  let historyEntries = 0;
  try {
    if (fs.existsSync(historyFile)) {
      const content = fs.readFileSync(historyFile, "utf8");
      historyEntries = content.split(/\r?\n/).filter((l) => l.trim().length > 0).length;
    }
  } catch {
    // Ignore
  }

  let installedSkillsCount = 0;
  try {
    if (fs.existsSync(skillsDir)) {
      installedSkillsCount = fs
        .readdirSync(skillsDir, { withFileTypes: true })
        .filter(
          (d) =>
            !d.name.startsWith(".") &&
            fs.existsSync(path.join(skillsDir, d.name, "SKILL.md"))
        ).length;
    }
  } catch {
    // Ignore
  }

  return {
    cliConversations: Math.max(convStats.fileCount, brainCount),
    cliHistoryEntries: historyEntries,
    cliDiskBytes: convStats.totalBytes,
    bridgeSessions: bridgeSessionsCount,
    installedSkillsCount,
  };
}

function parseQuotaJson(rawStdout: string): CachedQuota {
  const cleaned = stripAnsi(rawStdout);
  // Find JSON object in output (in case spinner/extra lines appear)
  const firstBrace = cleaned.indexOf("{");
  const lastBrace = cleaned.lastIndexOf("}");
  const jsonText =
    firstBrace >= 0 && lastBrace > firstBrace
      ? cleaned.slice(firstBrace, lastBrace + 1)
      : cleaned;

  const parsed = JSON.parse(jsonText) as RawAgyUsagePayload;
  const rawGroups = parsed.command?.data?.groups || [];

  const groups: UsageGroup[] = rawGroups.map((g, gIdx) => ({
    name: g.name || `Group ${gIdx + 1}`,
    description: g.description,
    buckets: (g.buckets || []).map((b, bIdx) => {
      const frac =
        typeof b.remaining_fraction === "number" && Number.isFinite(b.remaining_fraction)
          ? Math.max(0, Math.min(1, b.remaining_fraction))
          : 0;
      const remainingPercent = Math.round(frac * 100);
      return {
        id: b.id || `bucket-${gIdx}-${bIdx}`,
        name: b.name || b.window || "Quota",
        description: b.description,
        window: b.window || "limit",
        remainingFraction: frac,
        remainingPercent,
        usedPercent: Math.max(0, Math.min(100, 100 - remainingPercent)),
        resetTime: b.reset_time || undefined,
      };
    }),
  }));

  return {
    ok: parsed.status !== "ERROR",
    fetchedAt: Date.now(),
    description: parsed.command?.data?.description,
    groups,
    rawText: parsed.response,
    error: parsed.error,
  };
}

async function fetchLiveQuota(cliCmd?: string): Promise<CachedQuota> {
  const { binary } = resolveAgyBinary(cliCmd);
  if (!binary) {
    return {
      ok: false,
      fetchedAt: Date.now(),
      groups: [],
      error: "Antigravity CLI (agy) was not found in Termux PATH.",
    };
  }

  try {
    const { stdout, stderr } = await execFileAsync(binary, ["usage", "--json"], {
      timeout: 35_000,
      maxBuffer: 1024 * 1024,
      env: { ...process.env, NO_COLOR: "1" },
    });

    try {
      const result = parseQuotaJson(stdout || stderr || "");
      cachedQuota = result;
      return result;
    } catch {
      const fallbackText = stripAnsi(`${stdout}\n${stderr}`);
      const result: CachedQuota = {
        ok: Boolean(fallbackText),
        fetchedAt: Date.now(),
        groups: [],
        rawText: fallbackText || undefined,
        error: fallbackText ? undefined : "Could not parse usage data from agy CLI.",
      };
      cachedQuota = result;
      return result;
    }
  } catch (err: unknown) {
    const e = err as { stderr?: string; stdout?: string; message?: string };
    const msg = stripAnsi(e.stderr || e.message || "Failed to fetch usage data from agy CLI.");
    return {
      ok: false,
      fetchedAt: Date.now(),
      groups: cachedQuota?.groups || [],
      description: cachedQuota?.description,
      rawText: cachedQuota?.rawText,
      error: msg,
    };
  }
}

export function warmUsageCache(cliCmd?: string): void {
  if (inFlightFetch) return;
  inFlightFetch = fetchLiveQuota(cliCmd).finally(() => {
    inFlightFetch = null;
  });
}

export async function getUsageData(options: {
  cliCmd?: string;
  forceRefresh?: boolean;
  bridgeSessionsCount: number;
}): Promise<UsageResponse> {
  const local = collectLocalActivity(options.bridgeSessionsCount);
  const isFresh =
    cachedQuota &&
    cachedQuota.ok &&
    Date.now() - cachedQuota.fetchedAt < CACHE_TTL_MS;

  if (!options.forceRefresh && isFresh && cachedQuota) {
    return {
      ok: cachedQuota.ok,
      fetchedAt: new Date(cachedQuota.fetchedAt).toISOString(),
      cached: true,
      description: cachedQuota.description,
      groups: cachedQuota.groups,
      rawText: cachedQuota.rawText,
      error: cachedQuota.error,
      local,
    };
  }

  if (!inFlightFetch) {
    inFlightFetch = fetchLiveQuota(options.cliCmd).finally(() => {
      inFlightFetch = null;
    });
  }

  const quota = await inFlightFetch;
  return {
    ok: quota.ok,
    fetchedAt: new Date(quota.fetchedAt).toISOString(),
    cached: false,
    description: quota.description,
    groups: quota.groups,
    rawText: quota.rawText,
    error: quota.error,
    local,
  };
}
