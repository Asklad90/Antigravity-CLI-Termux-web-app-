import type { ChatSession, TermuxBridgeConfig } from "../types";

const SESSIONS_KEY = "antigravity_mobile_sessions_v1";
const ACTIVE_SESSION_KEY = "antigravity_mobile_active_session_v1";
const BRIDGE_KEY = "antigravity_mobile_bridge_v2";
const THEME_KEY = "antigravity_mobile_theme_v1";

function getDefaultBridgeUrl(): string {
  if (typeof window !== "undefined" && window.location) {
    const { protocol, port, origin } = window.location;
    if ((protocol === "http:" || protocol === "https:") && port === "8787") {
      return origin;
    }
  }
  return "http://127.0.0.1:8787";
}

export const DEFAULT_BRIDGE_CONFIG: TermuxBridgeConfig = {
  url: getDefaultBridgeUrl(),
  chatPath: "/chat",
  healthPath: "/health",
  execPath: "/exec",
  filesPath: "/files",
  token: "",
  cwd: "",
  cliCmd: "agy",
};

export function loadSessions(): ChatSession[] {
  try {
    const raw = localStorage.getItem(SESSIONS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map((s) => ({
      ...s,
      messages: Array.isArray(s.messages)
        ? s.messages.map((m: Record<string, unknown>) => ({ ...m, isStreaming: false }))
        : [],
    }));
  } catch {
    return [];
  }
}

function sanitizeSessionForStorage(
  session: ChatSession,
  stripThoughts: boolean
): ChatSession {
  return {
    ...session,
    messages: session.messages.map((msg) => ({
      ...msg,
      isStreaming: false,
      thought: stripThoughts ? undefined : msg.thought,
      thinkingSteps: stripThoughts
        ? undefined
        : msg.thinkingSteps?.map((step) => {
            if (!step.meta || typeof step.meta.output !== "string") return step;
            const { output: _droppedOutput, ...restMeta } = step.meta;
            return { ...step, meta: restMeta };
          }),
      attachments: msg.attachments?.map((att) => ({
        ...att,
        // Never persist multi-MB inline base64 blobs or data URLs into localStorage
        base64Data: undefined,
        previewUrl:
          att.previewUrl &&
          !att.previewUrl.startsWith("data:") &&
          !att.previewUrl.startsWith("blob:")
            ? att.previewUrl
            : undefined,
        textContent:
          att.textContent && att.textContent.length > 16_000
            ? `${att.textContent.slice(0, 16_000)}\n…[truncated in cache]`
            : att.textContent,
      })),
    })),
  };
}

export function saveSessions(sessions: ChatSession[]): void {
  const ordered = sessions.slice(0, 60);

  // Pass 1: save all sessions with inline binary/data URLs stripped
  try {
    const compact = ordered.map((s) => sanitizeSessionForStorage(s, false));
    localStorage.setItem(SESSIONS_KEY, JSON.stringify(compact));
    return;
  } catch {
    // Fall through to smaller representation
  }

  // Pass 2: strip thoughts/steps from older sessions (keep latest 6 full)
  try {
    const slimmer = ordered.map((s, idx) =>
      sanitizeSessionForStorage(s, idx >= 6)
    );
    localStorage.setItem(SESSIONS_KEY, JSON.stringify(slimmer));
    return;
  } catch {
    // Fall through to trimming oldest sessions
  }

  // Pass 3: progressively drop oldest sessions so newest chats are NEVER lost
  for (let limit = Math.min(ordered.length, 30); limit >= 1; limit = Math.floor(limit / 2)) {
    try {
      const trimmed = ordered
        .slice(0, limit)
        .map((s, idx) => sanitizeSessionForStorage(s, idx >= 2));
      localStorage.setItem(SESSIONS_KEY, JSON.stringify(trimmed));
      return;
    } catch {
      if (limit === 1) break;
    }
  }
}

export function loadActiveSessionId(): string | null {
  try {
    const saved = localStorage.getItem(ACTIVE_SESSION_KEY);
    return saved && saved.trim() ? saved.trim() : null;
  } catch {
    return null;
  }
}

export function saveActiveSessionId(sessionId: string | null): void {
  try {
    if (sessionId) {
      localStorage.setItem(ACTIVE_SESSION_KEY, sessionId);
    } else {
      localStorage.removeItem(ACTIVE_SESSION_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

export function loadBridgeConfig(): TermuxBridgeConfig {
  try {
    const raw = localStorage.getItem(BRIDGE_KEY);
    if (!raw) return { ...DEFAULT_BRIDGE_CONFIG };
    const parsed = JSON.parse(raw);
    return {
      url:
        typeof parsed.url === "string" && parsed.url.trim()
          ? parsed.url
          : DEFAULT_BRIDGE_CONFIG.url,
      chatPath:
        typeof parsed.chatPath === "string" && parsed.chatPath.trim()
          ? parsed.chatPath
          : DEFAULT_BRIDGE_CONFIG.chatPath,
      healthPath:
        typeof parsed.healthPath === "string" && parsed.healthPath.trim()
          ? parsed.healthPath
          : DEFAULT_BRIDGE_CONFIG.healthPath,
      execPath:
        typeof parsed.execPath === "string" && parsed.execPath.trim()
          ? parsed.execPath
          : DEFAULT_BRIDGE_CONFIG.execPath,
      filesPath:
        typeof parsed.filesPath === "string" && parsed.filesPath.trim()
          ? parsed.filesPath
          : DEFAULT_BRIDGE_CONFIG.filesPath,
      token: typeof parsed.token === "string" ? parsed.token : "",
      cwd: typeof parsed.cwd === "string" ? parsed.cwd : "",
      cliCmd:
        typeof parsed.cliCmd === "string" && parsed.cliCmd.trim()
          ? parsed.cliCmd
          : DEFAULT_BRIDGE_CONFIG.cliCmd,
    };
  } catch {
    return { ...DEFAULT_BRIDGE_CONFIG };
  }
}

export function saveBridgeConfig(config: TermuxBridgeConfig): void {
  try {
    localStorage.setItem(BRIDGE_KEY, JSON.stringify(config));
  } catch {
    // Ignore storage errors
  }
}

export function loadTheme(): "dark" | "light" {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === "light" || saved === "dark") return saved;
  } catch {
    // Default dark for OLED Termux ergonomics
  }
  return "dark";
}

export function saveTheme(theme: "dark" | "light"): void {
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    // Ignore storage errors
  }
}

export type ThinkingOrbPresetId =
  | "reasoning-twins"
  | "reasoning"
  | "working-gyro"
  | "searching-lighthouse"
  | "background-spiral"
  | "compacting-fuse";

export interface ThinkingOrbPreset {
  id: ThinkingOrbPresetId;
  label: string;
  state: "reasoning" | "working" | "searching" | "background" | "compacting";
  variant: string;
}

export const THINKING_ORB_PRESETS: ThinkingOrbPreset[] = [
  { id: "reasoning-twins", label: "Twins", state: "reasoning", variant: "twins" },
  { id: "reasoning", label: "Reasoning", state: "reasoning", variant: "default" },
  { id: "working-gyro", label: "Gyro", state: "working", variant: "gyro" },
  { id: "searching-lighthouse", label: "Lighthouse", state: "searching", variant: "lighthouse" },
  { id: "background-spiral", label: "Spiral", state: "background", variant: "spiral" },
  { id: "compacting-fuse", label: "Fuse", state: "compacting", variant: "fuse" },
];

const ORB_KEY = "antigravity_mobile_orb_v1";

export function loadOrbPreset(): ThinkingOrbPresetId {
  try {
    const saved = localStorage.getItem(ORB_KEY) as ThinkingOrbPresetId | null;
    if (saved && THINKING_ORB_PRESETS.some((p) => p.id === saved)) {
      return saved;
    }
  } catch {
    // Fallback to default
  }
  return "reasoning-twins";
}

export function saveOrbPreset(id: ThinkingOrbPresetId): void {
  try {
    localStorage.setItem(ORB_KEY, id);
  } catch {
    // Ignore storage errors
  }
}

export function getOrbPreset(id: ThinkingOrbPresetId): ThinkingOrbPreset {
  return (
    THINKING_ORB_PRESETS.find((p) => p.id === id) || THINKING_ORB_PRESETS[0]
  );
}

export type LiquidGlassPresetId = "crystal" | "prism" | "subtle" | "off";

export interface LiquidGlassPreset {
  id: LiquidGlassPresetId;
  label: string;
  description: string;
  displacementScale: number;
  rimIntensity: number;
  edgeIntensity: number;
  chromaticShift: number;
}

export const LIQUID_GLASS_PRESETS: LiquidGlassPreset[] = [
  {
    id: "crystal",
    label: "Crystal",
    description: "Balanced Apple-style optics",
    displacementScale: 24,
    rimIntensity: 0.055,
    edgeIntensity: 0.014,
    chromaticShift: 0.9,
  },
  {
    id: "prism",
    label: "Prism",
    description: "Expressive refraction & sheen",
    displacementScale: 36,
    rimIntensity: 0.085,
    edgeIntensity: 0.022,
    chromaticShift: 1.6,
  },
  {
    id: "subtle",
    label: "Subtle",
    description: "Delicate frosted glass",
    displacementScale: 12,
    rimIntensity: 0.03,
    edgeIntensity: 0.008,
    chromaticShift: 0.35,
  },
  {
    id: "off",
    label: "Off",
    description: "Solid minimal surfaces",
    displacementScale: 0,
    rimIntensity: 0,
    edgeIntensity: 0,
    chromaticShift: 0,
  },
];

const GLASS_KEY = "antigravity_mobile_glass_v1";

export function loadGlassPreset(): LiquidGlassPresetId {
  try {
    const saved = localStorage.getItem(GLASS_KEY) as LiquidGlassPresetId | null;
    if (saved && LIQUID_GLASS_PRESETS.some((p) => p.id === saved)) {
      return saved;
    }
  } catch {
    // Default to Crystal
  }
  return "crystal";
}

export function saveGlassPreset(id: LiquidGlassPresetId): void {
  try {
    localStorage.setItem(GLASS_KEY, id);
  } catch {
    // Ignore storage errors
  }
}

export function getGlassPreset(id: LiquidGlassPresetId): LiquidGlassPreset {
  return (
    LIQUID_GLASS_PRESETS.find((p) => p.id === id) || LIQUID_GLASS_PRESETS[0]
  );
}

export function exportSessionAsMarkdown(session: ChatSession): string {
  const header = `# ${session.title}\n\nExported ${new Date().toLocaleString()}\n\n---\n\n`;
  const body = session.messages
    .map((m) => {
      const speaker = m.role === "user" ? "User" : "Antigravity CLI";
      const stepLines =
        m.thinkingSteps && m.thinkingSteps.length > 0
          ? m.thinkingSteps
              .map((s) => `- [${s.status === "done" ? "x" : " "}] ${s.label}`)
              .join("\n")
          : "";
      const detailContent = [stepLines, m.thought?.trim()]
        .filter(Boolean)
        .join("\n\n");
      const thoughtBlock = detailContent
        ? `\n<details>\n<summary>Thinking it through</summary>\n\n${detailContent}\n\n</details>\n\n`
        : "";
      return `## ${speaker}\n\n${thoughtBlock}${m.text}\n`;
    })
    .join("\n---\n\n");
  return header + body;
}

const PREVIEW_HISTORY_KEY = "antigravity_mobile_preview_history_v1";
const PREVIEW_ACTIVE_KEY = "antigravity_mobile_preview_active_v1";

export function loadPreviewHistory(): string[] {
  try {
    const raw = localStorage.getItem(PREVIEW_HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((u): u is string => typeof u === "string" && u.trim().length > 0).slice(0, 12);
  } catch {
    return [];
  }
}

export function savePreviewHistory(urls: string[]): void {
  try {
    localStorage.setItem(PREVIEW_HISTORY_KEY, JSON.stringify(urls.slice(0, 12)));
  } catch {
    // Ignore storage errors
  }
}

export function loadActivePreviewUrl(): string {
  try {
    return localStorage.getItem(PREVIEW_ACTIVE_KEY) || "";
  } catch {
    return "";
  }
}

export function saveActivePreviewUrl(url: string): void {
  try {
    if (url) {
      localStorage.setItem(PREVIEW_ACTIVE_KEY, url);
    } else {
      localStorage.removeItem(PREVIEW_ACTIVE_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

const COMPOSER_DRAFTS_KEY = "antigravity_mobile_composer_drafts_v1";
const QUEUED_MESSAGES_KEY = "antigravity_mobile_queued_messages_v1";

function draftBucketKey(sessionId: string | null | undefined): string {
  return sessionId && sessionId.trim() ? sessionId.trim() : "__new__";
}

export function loadComposerDraft(sessionId: string | null | undefined): string {
  try {
    const raw = localStorage.getItem(COMPOSER_DRAFTS_KEY);
    if (!raw) return "";
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== "object") return "";
    const val = parsed[draftBucketKey(sessionId)];
    return typeof val === "string" ? val : "";
  } catch {
    return "";
  }
}

export function saveComposerDraft(
  sessionId: string | null | undefined,
  text: string
): void {
  try {
    const key = draftBucketKey(sessionId);
    const raw = localStorage.getItem(COMPOSER_DRAFTS_KEY);
    const parsed: Record<string, string> =
      raw && typeof JSON.parse(raw) === "object" && JSON.parse(raw) !== null
        ? (JSON.parse(raw) as Record<string, string>)
        : {};

    if (text.length > 0) {
      // Delete and re-insert so most recent drafts stay at the end
      delete parsed[key];
      parsed[key] = text;
      const keys = Object.keys(parsed);
      while (keys.length > 20) {
        const oldest = keys.shift();
        if (oldest) delete parsed[oldest];
      }
    } else {
      delete parsed[key];
    }

    if (Object.keys(parsed).length === 0) {
      localStorage.removeItem(COMPOSER_DRAFTS_KEY);
    } else {
      localStorage.setItem(COMPOSER_DRAFTS_KEY, JSON.stringify(parsed));
    }
  } catch {
    // Ignore storage quota / access errors
  }
}

export function loadQueuedMessages<T>(): T[] {
  try {
    const raw = localStorage.getItem(QUEUED_MESSAGES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

export function saveQueuedMessages<
  T extends {
    attachments?: Array<{
      base64Data?: string;
      previewUrl?: string;
      textContent?: string;
    }>;
  },
>(items: T[]): void {
  try {
    if (items.length === 0) {
      localStorage.removeItem(QUEUED_MESSAGES_KEY);
      return;
    }
    const sanitized = items.slice(0, 20).map((item) => ({
      ...item,
      attachments: item.attachments?.map((att) => ({
        ...att,
        base64Data: undefined,
        previewUrl:
          att.previewUrl &&
          !att.previewUrl.startsWith("data:") &&
          !att.previewUrl.startsWith("blob:")
            ? att.previewUrl
            : undefined,
        textContent:
          att.textContent && att.textContent.length > 16_000
            ? `${att.textContent.slice(0, 16_000)}\n…[truncated in cache]`
            : att.textContent,
      })),
    }));
    localStorage.setItem(QUEUED_MESSAGES_KEY, JSON.stringify(sanitized));
  } catch {
    // Ignore storage quota / access errors
  }
}


