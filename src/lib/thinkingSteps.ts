import type {
  ThinkingStep,
  ThinkingStepEvent,
  ThinkingStepStatus,
} from "../types";

export function formatElapsedDuration(ms: number): string {
  const safeSeconds = Math.max(0, Math.floor(ms / 1000));
  if (safeSeconds < 60) {
    return `${safeSeconds}s`;
  }
  const minutes = Math.floor(safeSeconds / 60);
  const seconds = safeSeconds % 60;
  return `${minutes}m ${seconds}s`;
}

function asString(value: unknown): string | undefined {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed ? trimmed : undefined;
  }
  if (typeof value === "number" && Number.isFinite(value)) {
    return String(value);
  }
  return undefined;
}

function asNumber(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const n = Number(value);
    if (Number.isFinite(n)) return n;
  }
  return undefined;
}

function truncateText(text: string, max = 140): string {
  const singleLine = text.replace(/\s+/g, " ").trim();
  if (singleLine.length <= max) return singleLine;
  return `${singleLine.slice(0, max - 1)}…`;
}

export function compactDisplayPath(rawPath: string): string {
  const clean = rawPath
    .replace(/\\/g, "/")
    .replace(/^\/data\/data\/com\.termux\/files\/home(?=\/|$)/, "~")
    .trim();
  return clean;
}

function compactPath(rawPath: string): string {
  const clean = compactDisplayPath(rawPath);
  if (clean.length <= 72) return clean;
  const parts = clean.split("/").filter(Boolean);
  if (parts.length <= 3) return truncateText(clean, 72);
  return `…/${parts.slice(-3).join("/")}`;
}

function compactHost(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.replace(/^www\./, "");
  } catch {
    return truncateText(rawUrl, 36);
  }
}

function humanizeToolName(tool: string): string {
  const words = tool
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[._:/-]+/g, " ")
    .trim()
    .toLowerCase();
  if (!words) return "Step";
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function toGerundPhrase(phrase: string): string {
  const [first, ...rest] = phrase.split(" ");
  const lower = first.toLowerCase();
  const irregular: Record<string, string> = {
    check: "Checking",
    compare: "Comparing",
    search: "Searching",
    read: "Reading",
    write: "Writing",
    edit: "Editing",
    update: "Updating",
    run: "Running",
    exec: "Running",
    execute: "Executing",
    fetch: "Fetching",
    get: "Fetching",
    list: "Listing",
    find: "Finding",
    grep: "Searching",
    glob: "Scanning",
    scan: "Scanning",
    inspect: "Inspecting",
    analyze: "Analyzing",
    parse: "Parsing",
    build: "Building",
    test: "Testing",
    verify: "Verifying",
    query: "Querying",
    lookup: "Looking up",
    calculate: "Calculating",
    compute: "Computing",
    diff: "Diffing",
    git: "Running git",
  };
  if (irregular[lower]) {
    return [irregular[lower], ...rest].join(" ");
  }
  return phrase;
}

function normalizeStatus(
  raw: Record<string, unknown>,
  eventHint?: string
): ThinkingStepStatus {
  const hint = (eventHint || "").toLowerCase();
  const explicit = asString(raw.status ?? raw.state)?.toLowerCase();

  if (
    explicit === "error" ||
    explicit === "failed" ||
    explicit === "fail" ||
    hint === "step_error" ||
    hint === "tool_error"
  ) {
    return "error";
  }

  if (
    explicit === "done" ||
    explicit === "complete" ||
    explicit === "completed" ||
    explicit === "resolved" ||
    explicit === "success" ||
    explicit === "ok" ||
    raw.done === true ||
    raw.completed === true ||
    hint === "step_done" ||
    hint === "step_complete" ||
    hint === "tool_result" ||
    hint === "tool_done"
  ) {
    return "done";
  }

  if (
    explicit === "running" ||
    explicit === "pending" ||
    explicit === "in_progress" ||
    explicit === "started" ||
    explicit === "active" ||
    hint === "step_start" ||
    hint === "tool_start" ||
    hint === "tool_call"
  ) {
    return "running";
  }

  // Infer from presence of concrete resolved outputs
  const hasResultData =
    raw.result !== undefined ||
    raw.output !== undefined ||
    raw.value !== undefined ||
    raw.exitCode !== undefined ||
    raw.exit_code !== undefined ||
    raw.statusCode !== undefined ||
    raw.status_code !== undefined ||
    raw.count !== undefined ||
    raw.matches !== undefined ||
    raw.lines !== undefined ||
    raw.price !== undefined ||
    raw.total !== undefined ||
    raw.cost !== undefined ||
    raw.budget !== undefined;

  if (hasResultData) return "done";

  const rawLabel = asString(raw.label ?? raw.summary ?? raw.title ?? raw.text);
  if (rawLabel && (rawLabel.endsWith("...") || rawLabel.endsWith("…"))) {
    return "running";
  }

  return "done";
}

function extractResultFragment(meta: Record<string, unknown>): string | null {
  const explicit = asString(
    meta.resultSummary ?? meta.summary ?? meta.value ?? meta.detail
  );
  if (explicit) return truncateText(explicit, 56);

  if (typeof meta.result === "string" && meta.result.trim()) {
    return truncateText(meta.result, 56);
  }

  const price = asString(meta.price ?? meta.total ?? meta.cost ?? meta.budget);
  if (price) return price;

  const exitCode = asNumber(meta.exitCode ?? meta.exit_code);
  if (exitCode !== undefined) {
    return `exit ${exitCode}`;
  }

  const statusCode = asNumber(meta.statusCode ?? meta.status_code);
  if (statusCode !== undefined) {
    return `HTTP ${statusCode}`;
  }

  const matches = asNumber(meta.matches);
  const files = asNumber(meta.files);
  if (matches !== undefined && files !== undefined) {
    return `${matches} ${matches === 1 ? "match" : "matches"} in ${files} ${files === 1 ? "file" : "files"}`;
  }
  if (matches !== undefined) {
    return `${matches} ${matches === 1 ? "match" : "matches"}`;
  }

  const lines = asNumber(meta.lines);
  if (lines !== undefined) {
    return `${lines} ${lines === 1 ? "line" : "lines"}`;
  }

  const count = asNumber(meta.count ?? meta.results);
  const unit = asString(meta.unit ?? meta.itemType ?? meta.entity);
  if (count !== undefined) {
    return unit ? `${count} ${unit}` : `${count} ${count === 1 ? "result" : "results"}`;
  }

  if (files !== undefined) {
    return `${files} ${files === 1 ? "file" : "files"}`;
  }

  return null;
}

export function normalizeThinkingStepEvent(
  raw: Record<string, unknown>,
  eventHint?: string
): ThinkingStepEvent | null {
  const nestedData =
    raw.data && typeof raw.data === "object" && !Array.isArray(raw.data)
      ? (raw.data as Record<string, unknown>)
      : undefined;
  const nestedArgs =
    raw.args && typeof raw.args === "object" && !Array.isArray(raw.args)
      ? (raw.args as Record<string, unknown>)
      : raw.input && typeof raw.input === "object" && !Array.isArray(raw.input)
        ? (raw.input as Record<string, unknown>)
        : undefined;

  const mergedMeta: Record<string, unknown> = {
    ...(nestedArgs || {}),
    ...(nestedData || {}),
    ...raw,
  };

  const id = asString(raw.id ?? raw.stepId ?? raw.step_id ?? raw.callId ?? raw.call_id);
  const tool = asString(raw.tool ?? raw.toolName ?? raw.tool_name ?? raw.action ?? raw.name);
  const label = asString(raw.label ?? raw.title ?? raw.message ?? (eventHint?.startsWith("step") ? raw.text : undefined));
  const target = asString(
    mergedMeta.target ??
      mergedMeta.path ??
      mergedMeta.file ??
      mergedMeta.command ??
      mergedMeta.cmd ??
      mergedMeta.query ??
      mergedMeta.url ??
      mergedMeta.pattern
  );

  if (!label && !tool && !target) {
    return null;
  }

  const status = normalizeStatus(mergedMeta, eventHint);

  return {
    id,
    tool,
    label,
    target,
    status,
    meta: mergedMeta,
  };
}

export function formatThinkingStepLabel(
  event: ThinkingStepEvent,
  existing?: ThinkingStep
): string {
  const status = event.status || existing?.status || "done";
  const meta: Record<string, unknown> = {
    ...(existing?.meta || {}),
    ...(event.meta || {}),
  };
  const resultFragment = extractResultFragment(meta);

  // 1. Honor explicit backend-generated label first (enriching with resolved data if separate)
  if (event.label) {
    const cleanLabel = event.label.trim();
    if (
      status !== "running" &&
      resultFragment &&
      !cleanLabel.toLowerCase().includes(resultFragment.toLowerCase())
    ) {
      const base = cleanLabel.replace(/(\.\.\.|…)+$/, "").trim();
      return `${base}: ${resultFragment}`;
    }
    return cleanLabel;
  }

  // 2. Dynamically template from the tool/pipeline call + arguments + resolved data
  const toolRaw = event.tool || existing?.tool || "";
  const toolKey = toolRaw.toLowerCase().replace(/[^a-z0-9]+/g, "_");
  const target =
    event.target ||
    asString(
      meta.target ??
        meta.path ??
        meta.file ??
        meta.command ??
        meta.cmd ??
        meta.query ??
        meta.url ??
        meta.pattern
    );

  const isRunning = status === "running";

  if (toolKey.includes("read") || toolKey === "cat" || toolKey === "open_file") {
    const pathText = target ? compactPath(target) : "file";
    if (isRunning) return `Read ${pathText}`;
    return resultFragment ? `Read ${pathText} (${resultFragment})` : `Read ${pathText}`;
  }

  if (
    toolKey.includes("write") ||
    toolKey.includes("edit") ||
    toolKey.includes("patch")
  ) {
    const pathText = target ? compactPath(target) : "file";
    if (isRunning) return `Update ${pathText}`;
    return resultFragment ? `Update ${pathText} (${resultFragment})` : `Update ${pathText}`;
  }

  if (
    toolKey.includes("grep") ||
    toolKey.includes("search") ||
    toolKey.includes("find")
  ) {
    const queryText = target ? truncateText(target, 96) : "workspace";
    if (isRunning) return `Search ${queryText}`;
    return resultFragment
      ? `Search ${queryText} (${resultFragment})`
      : `Search ${queryText}`;
  }

  if (
    toolKey.includes("exec") ||
    toolKey.includes("shell") ||
    toolKey.includes("bash") ||
    toolKey.includes("run") ||
    toolKey.includes("terminal") ||
    toolKey.includes("cmd")
  ) {
    const cmdText = target ? truncateText(target, 120) : "command";
    if (isRunning) return `Run ${cmdText}`;
    return resultFragment ? `Ran ${cmdText} (${resultFragment})` : `Ran ${cmdText}`;
  }

  if (toolKey.includes("fetch") || toolKey.includes("http") || toolKey.includes("curl")) {
    const hostText = target ? compactHost(target) : "endpoint";
    if (isRunning) return `Fetch ${hostText}`;
    return resultFragment ? `Fetch ${hostText} (${resultFragment})` : `Fetch ${hostText}`;
  }

  if (toolKey.includes("list") || toolKey === "ls" || toolKey === "glob") {
    const dirText = target ? compactPath(target) : "files";
    if (isRunning) return `List ${dirText}`;
    return resultFragment ? `List ${dirText} (${resultFragment})` : `List ${dirText}`;
  }

  // Generic dynamic template for any backend pipeline/tool name
  if (toolRaw) {
    const basePhrase = humanizeToolName(toolRaw);
    const count = asNumber(meta.count ?? meta.results);
    const subject = target ? truncateText(target, 34) : undefined;

    if (isRunning) {
      const gerund = toGerundPhrase(basePhrase);
      if (subject) return `${gerund} ${subject}...`;
      return `${gerund}...`;
    }

    if (resultFragment) {
      const prefix = subject ? `${basePhrase} ${subject}` : basePhrase;
      return `${prefix}: ${resultFragment}`;
    }

    if (count !== undefined && !subject) {
      return `${basePhrase}: ${count}`;
    }

    return subject ? `${basePhrase} ${subject}` : basePhrase;
  }

  // Fallback when only existing label or target is present
  if (existing?.label) {
    if (!isRunning && resultFragment && !existing.label.includes(resultFragment)) {
      const base = existing.label.replace(/(\.\.\.|…)+$/, "").trim();
      return `${base}: ${resultFragment}`;
    }
    return existing.label;
  }

  if (target) {
    return isRunning ? `${truncateText(target, 48)}...` : truncateText(target, 48);
  }

  return "Completed step";
}

export function upsertThinkingStep(
  existingSteps: ThinkingStep[] | undefined,
  event: ThinkingStepEvent,
  now = Date.now()
): ThinkingStep[] {
  const steps = existingSteps ? [...existingSteps] : [];

  // Match by explicit ID first
  let matchIdx = event.id
    ? steps.findIndex((step) => step.id === event.id)
    : -1;

  // If no ID was supplied and this is a completion/error event, match the latest running step with the same tool
  if (
    matchIdx < 0 &&
    !event.id &&
    event.tool &&
    event.status &&
    event.status !== "running"
  ) {
    for (let i = steps.length - 1; i >= 0; i--) {
      if (steps[i].status === "running" && steps[i].tool === event.tool) {
        matchIdx = i;
        break;
      }
    }
  }

  if (matchIdx >= 0) {
    const current = steps[matchIdx];
    const nextStatus = event.status || current.status;
    const nextLabel = formatThinkingStepLabel(event, current);
    steps[matchIdx] = {
      ...current,
      tool: event.tool || current.tool,
      label: nextLabel,
      meta: event.meta ? { ...(current.meta || {}), ...event.meta } : current.meta,
      status: nextStatus,
      completedAt:
        nextStatus !== "running" ? current.completedAt || now : undefined,
    };
    return steps;
  }

  const nextStatus: ThinkingStepStatus = event.status || "done";
  const nextLabel = formatThinkingStepLabel(event);
  const newStep: ThinkingStep = {
    id:
      event.id ||
      `step_${now}_${steps.length}_${Math.random().toString(36).slice(2, 6)}`,
    tool: event.tool,
    label: nextLabel,
    meta: event.meta,
    status: nextStatus,
    startedAt: now,
    completedAt: nextStatus !== "running" ? now : undefined,
  };

  return [...steps, newStep];
}

export function resolveRunningSteps(
  steps: ThinkingStep[] | undefined,
  now = Date.now()
): ThinkingStep[] | undefined {
  if (!steps || steps.length === 0) return steps;
  let changed = false;
  const next = steps.map((step) => {
    if (step.status === "running") {
      changed = true;
      return {
        ...step,
        status: "done" as const,
        completedAt: step.completedAt || now,
      };
    }
    return step;
  });
  return changed ? next : steps;
}
