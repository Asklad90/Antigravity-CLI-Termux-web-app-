import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { resolveAgyBinary } from "./config.ts";

const execFileAsync = promisify(execFile);

export interface AgyModelEntry {
  slug: string;
  label: string;
  familyId: string;
  familyName: string;
  effort: "Low" | "Medium" | "High" | "Max";
  provider: "gemini" | "claude" | "orchestrator";
}

export interface GroupedModelOption {
  id: string;
  name: string;
  defaultEffort: "Low" | "Medium" | "High" | "Max";
  efforts: Array<"Low" | "Medium" | "High" | "Max">;
  provider: "gemini" | "claude" | "orchestrator";
  slugsByEffort: Partial<Record<"Low" | "Medium" | "High" | "Max", string>>;
}

const FALLBACK_MODELS: Array<{ slug: string; label: string }> = [
  { slug: "gemini-4-carbon-medium", label: "Gemini 4 Carbon (Medium)" },
  { slug: "gemini-4-carbon-low", label: "Gemini 4 Carbon (Low)" },
  { slug: "gemini-4-carbon-high", label: "Gemini 4 Carbon (High)" },
  { slug: "gemini-4-neon-high", label: "Gemini 4 Neon (High)" },
  { slug: "gemini-4-neon-xhigh", label: "Gemini 4 Neon (XHigh)" },
  { slug: "gemini-4-neon-medium", label: "Gemini 4 Neon (Medium)" },
  { slug: "gemini-4-neon-low", label: "Gemini 4 Neon (Low)" },
  { slug: "gemini-4-hydrogen-high", label: "Gemini 4 Hydrogen (High)" },
  { slug: "gemini-4-hydrogen-xhigh", label: "Gemini 4 Hydrogen (XHigh)" },
  { slug: "gemini-4-hydrogen-medium", label: "Gemini 4 Hydrogen (Medium)" },
  { slug: "gemini-4-hydrogen-low", label: "Gemini 4 Hydrogen (Low)" },
  { slug: "gemini-pro-orchestrator-neon", label: "Orchestrator (Neon)" },
  { slug: "gemini-pro-orchestrator", label: "Orchestrator (Carbon)" },
  { slug: "gemini-pro-orchestrator-argon", label: "Orchestrator (Argon)" },
  { slug: "claude-opus-5-5-high", label: "Claude Opus 5.5 (High)" },
  { slug: "claude-opus-5-5-medium", label: "Claude Opus 5.5 (Medium)" },
  { slug: "claude-opus-5-5-low", label: "Claude Opus 5.5 (Low)" },
  { slug: "claude-sonnet-5-5-high", label: "Claude Sonnet 5.5 (High)" },
  { slug: "claude-sonnet-5-5-medium", label: "Claude Sonnet 5.5 (Medium)" },
  { slug: "claude-sonnet-5-5-low", label: "Claude Sonnet 5.5 (Low)" },
];

// Legacy placeholder model IDs from earlier frontend builds
const LEGACY_FAMILY_MAP: Record<string, string> = {
  "fable-5": "gemini-4-neon",
  "sonnet-5": "claude-sonnet-5-5",
  "opus-48": "claude-opus-5-5",
  "kimi-k3": "gemini-4-carbon",
  "gpt-56-terra": "gemini-4-hydrogen",
  "gpt-56-sol": "orchestrator",
};

const EFFORT_ORDER: Array<"Low" | "Medium" | "High" | "Max"> = [
  "Low",
  "Medium",
  "High",
  "Max",
];

function stripAnsi(text: string): string {
  return text
    .replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, "")
    .replace(/\r/g, "\n");
}

function classifyModel(slug: string, label: string): AgyModelEntry {
  const lowerSlug = slug.toLowerCase();

  let provider: "gemini" | "claude" | "orchestrator" = "gemini";
  if (lowerSlug.includes("claude")) {
    provider = "claude";
  } else if (lowerSlug.includes("orchestrator")) {
    provider = "orchestrator";
  }

  const parenMatch = label.match(/^(.+?)\s*\(([^)]+)\)\s*$/);
  const familyName = (parenMatch ? parenMatch[1] : label).trim();
  const variant = (parenMatch ? parenMatch[2] : "").trim().toLowerCase();

  let effort: "Low" | "Medium" | "High" | "Max" = "High";
  if (variant === "low" || variant === "argon" || lowerSlug.endsWith("-low")) {
    effort = "Low";
  } else if (
    variant === "medium" ||
    variant === "carbon" ||
    lowerSlug.endsWith("-medium") ||
    lowerSlug === "gemini-pro-orchestrator"
  ) {
    effort = "Medium";
  } else if (
    variant === "xhigh" ||
    variant === "max" ||
    lowerSlug.endsWith("-xhigh") ||
    lowerSlug.endsWith("-max")
  ) {
    effort = "Max";
  } else if (
    variant === "high" ||
    variant === "neon" ||
    lowerSlug.endsWith("-high")
  ) {
    effort = "High";
  }

  const familyId = familyName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

  return {
    slug,
    label,
    familyId,
    familyName,
    effort,
    provider,
  };
}

function parseModelsOutput(raw: string): AgyModelEntry[] {
  const cleaned = stripAnsi(raw);
  const entries: AgyModelEntry[] = [];
  const seen = new Set<string>();

  for (const line of cleaned.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (trimmed.includes("Fetching available models")) continue;
    // Match: <slug>\t<Display Name> (piped) or <slug>  <Display Name> (TTY)
    const match = trimmed.match(/^([a-z0-9][a-z0-9._-]{2,})(?:\t+|\s{2,})(.+)$/);
    if (!match) continue;
    const slug = match[1].trim();
    const label = match[2].trim();
    if (seen.has(slug)) continue;
    seen.add(slug);
    entries.push(classifyModel(slug, label));
  }

  return entries;
}

export function groupModels(entries: AgyModelEntry[]): GroupedModelOption[] {
  const map = new Map<string, GroupedModelOption>();

  for (const entry of entries) {
    let group = map.get(entry.familyId);
    if (!group) {
      group = {
        id: entry.familyId,
        name: entry.familyName,
        defaultEffort: entry.effort,
        efforts: [],
        provider: entry.provider,
        slugsByEffort: {},
      };
      map.set(entry.familyId, group);
    }
    group.slugsByEffort[entry.effort] = entry.slug;
    if (!group.efforts.includes(entry.effort)) {
      group.efforts.push(entry.effort);
    }
  }

  return Array.from(map.values()).map((g) => {
    g.efforts.sort(
      (a, b) => EFFORT_ORDER.indexOf(a) - EFFORT_ORDER.indexOf(b)
    );
    if (g.efforts.includes("Medium")) {
      g.defaultEffort = "Medium";
    } else if (g.efforts.includes("High")) {
      g.defaultEffort = "High";
    } else {
      g.defaultEffort = g.efforts[0] || "Medium";
    }
    return g;
  });
}

// Pre-seeded immediately so chat requests NEVER block 10s waiting on `agy models`
let cachedModels: AgyModelEntry[] = FALLBACK_MODELS.map((m) =>
  classifyModel(m.slug, m.label)
);
let cachedFromLiveCli = false;
let cachedAt = 0;
let refreshInFlight: Promise<void> | null = null;
const CACHE_TTL_MS = 10 * 60 * 1000;

export function warmModelsCache(cliCmd?: string): void {
  if (refreshInFlight) return;
  const { binary } = resolveAgyBinary(cliCmd);
  if (!binary) return;

  refreshInFlight = execFileAsync(binary, ["models"], {
    timeout: 15_000,
    env: { ...process.env, NO_COLOR: "1" },
  })
    .then(({ stdout, stderr }) => {
      const parsed = parseModelsOutput(`${stdout}\n${stderr}`);
      if (parsed.length > 0) {
        cachedModels = parsed;
        cachedFromLiveCli = true;
        cachedAt = Date.now();
      }
    })
    .catch(() => {
      // Keep pre-seeded models on error
    })
    .finally(() => {
      refreshInFlight = null;
    });
}

export async function getAvailableModels(
  cliCmd?: string,
  forceRefresh = false
): Promise<{
  models: AgyModelEntry[];
  grouped: GroupedModelOption[];
  fromLiveCli: boolean;
}> {
  const stale = !cachedFromLiveCli || Date.now() - cachedAt >= CACHE_TTL_MS;
  if (forceRefresh || stale) {
    warmModelsCache(cliCmd);
    if (forceRefresh && refreshInFlight) {
      await refreshInFlight;
    }
  }

  return {
    models: cachedModels,
    grouped: groupModels(cachedModels),
    fromLiveCli: cachedFromLiveCli,
  };
}

/**
 * Resolves a model slug synchronously (<1ms) from the in-memory cache
 * while kicking off a non-blocking background refresh if stale.
 */
export function resolveModelSlugSync(params: {
  modelId?: string;
  modelName?: string;
  effort?: string;
  thinkingLevel?: string;
  autoMode?: boolean;
  cliCmd?: string;
}): string | undefined {
  if (!cachedFromLiveCli || Date.now() - cachedAt >= CACHE_TTL_MS) {
    warmModelsCache(params.cliCmd);
  }

  if (params.autoMode) {
    return undefined;
  }

  const models = cachedModels;
  const grouped = groupModels(models);
  const rawId = (params.modelId || "").trim().toLowerCase();
  const rawName = (params.modelName || "").trim().toLowerCase();

  // 1. Direct exact slug match
  const exact = models.find((m) => m.slug.toLowerCase() === rawId);
  if (exact) return exact.slug;

  // Normalize requested effort
  let targetEffort: "Low" | "Medium" | "High" | "Max" = "Medium";
  const eff = (params.effort || "").trim().toLowerCase();
  if (eff === "low" || eff === "fast") targetEffort = "Low";
  else if (eff === "medium" || eff === "balanced") targetEffort = "Medium";
  else if (eff === "max" || eff === "xhigh") targetEffort = "Max";
  else if (eff === "high" || eff === "deep") targetEffort = "High";
  else if (params.thinkingLevel === "fast") targetEffort = "Low";
  else if (params.thinkingLevel === "deep") targetEffort = "High";

  // 2. Map legacy placeholder IDs or match grouped family ID/name
  const mappedFamily = LEGACY_FAMILY_MAP[rawId] || rawId;
  const group = grouped.find(
    (g) =>
      g.id === mappedFamily ||
      g.name.toLowerCase() === rawName ||
      (mappedFamily && g.id.includes(mappedFamily)) ||
      (rawName && g.name.toLowerCase().includes(rawName))
  );

  if (group) {
    if (group.slugsByEffort[targetEffort]) {
      return group.slugsByEffort[targetEffort];
    }
    const fallbackOrder: Array<"Low" | "Medium" | "High" | "Max"> =
      targetEffort === "Max"
        ? ["High", "Medium", "Low"]
        : targetEffort === "Low"
          ? ["Medium", "High", "Max"]
          : ["Medium", "High", "Low", "Max"];
    for (const candidateEffort of fallbackOrder) {
      if (group.slugsByEffort[candidateEffort]) {
        return group.slugsByEffort[candidateEffort];
      }
    }
  }

  return undefined;
}
