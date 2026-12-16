import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export interface ReconstructedAttachment {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  kind: "image" | "text" | "document";
  previewUrl?: string;
}

export interface ReconstructedThinkingStep {
  id: string;
  tool?: string;
  label: string;
  status: "running" | "done" | "error";
  startedAt: number;
  completedAt?: number;
}

export interface ReconstructedMessage {
  id: string;
  role: "user" | "model";
  text: string;
  thought?: string;
  thinkingSteps?: ReconstructedThinkingStep[];
  thinkingStartedAt?: number;
  thinkingEndedAt?: number;
  attachments?: ReconstructedAttachment[];
  statusNote?: string;
  createdAt: number;
  isStreaming: false;
}

interface RawTranscriptEntry {
  step_index?: number;
  source?: string;
  type?: string;
  status?: string;
  created_at?: string;
  model?: string;
  content?: string;
  thinking?: string;
  tool_calls?: Array<{
    name?: string;
    args?: Record<string, unknown>;
  }>;
}

const BRAIN_DIR = path.join(os.homedir(), ".gemini", "antigravity-cli", "brain");

function isSafeConversationId(conversationId: string): boolean {
  return /^[a-zA-Z0-9_-]{8,128}$/.test(conversationId);
}

export function findTranscriptPath(conversationId: string): string | null {
  if (!isSafeConversationId(conversationId)) return null;
  const logsDir = path.join(BRAIN_DIR, conversationId, ".system_generated", "logs");
  const fullPath = path.join(logsDir, "transcript_full.jsonl");
  if (fs.existsSync(fullPath)) return fullPath;
  const compactPath = path.join(logsDir, "transcript.jsonl");
  if (fs.existsSync(compactPath)) return compactPath;
  return null;
}

function parseTimestamp(iso?: string, fallback?: number): number {
  if (iso) {
    const parsed = Date.parse(iso);
    if (!Number.isNaN(parsed)) return parsed;
  }
  return fallback ?? Date.now();
}

export function deriveSessionTitle(text: string): string {
  const cleaned = text.replace(/\s+/g, " ").trim();
  if (!cleaned) return "Recovered chat";
  return cleaned.length > 44 ? `${cleaned.slice(0, 44)}…` : cleaned;
}

function stripInjectedPromptContext(raw: string): string {
  let text = raw.trim();

  // Strip [Session context]\n...\n\n block if buildPrompt prepended it
  if (text.startsWith("[Session context]\n")) {
    const idx = text.indexOf("\n\n");
    if (idx >= 0) {
      text = text.slice(idx + 2).trimStart();
    }
  }

  // Strip [Prior conversation context]\n...\n\n or [Conversation so far]\n...\n\n
  // Note: prior transcript can contain blank lines, so only strip when clearly wrapped
  if (text.startsWith("[Prior conversation context]\n")) {
    const lastBlockIdx = text.lastIndexOf("\n\n");
    if (lastBlockIdx > 0) {
      text = text.slice(lastBlockIdx + 2).trimStart();
    }
  }

  return text;
}

function parseUserContent(
  rawContent: string,
  stepIndex: number
): { text: string; attachments: ReconstructedAttachment[] } {
  let body = rawContent;

  const userReqMatch = body.match(/<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/i);
  if (userReqMatch) {
    body = userReqMatch[1];
  } else {
    body = body
      .replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/gi, "")
      .replace(/<USER_SETTINGS_CHANGE>[\s\S]*?<\/USER_SETTINGS_CHANGE>/gi, "");
  }

  body = stripInjectedPromptContext(body);

  const attachments: ReconstructedAttachment[] = [];
  const attachMarker = "\n\n[Attached files]\n";
  const attachIdx = body.indexOf(attachMarker);
  if (attachIdx >= 0) {
    const attachSection = body.slice(attachIdx + attachMarker.length);
    body = body.slice(0, attachIdx).trimEnd();

    const lines = attachSection.split(/\r?\n/);
    let attCounter = 0;
    for (const line of lines) {
      // Format: - filename (mime/type): /abs/path (hint...)
      const match = line.match(/^-\s+(.+?)\s+\(([^)]+)\):\s+(\/\S+)/);
      if (!match) continue;
      const name = match[1].trim();
      const mimeType = match[2].trim();
      const filePath = match[3].trim();
      attCounter += 1;

      const isImage = mimeType.toLowerCase().startsWith("image/");
      let size = 0;
      let exists = false;
      try {
        const stat = fs.statSync(filePath);
        if (stat.isFile()) {
          exists = true;
          size = stat.size;
        }
      } catch {
        // File may have been cleaned up
      }

      attachments.push({
        id: `att_rec_${stepIndex}_${attCounter}`,
        name,
        mimeType,
        size,
        kind: isImage ? "image" : mimeType.startsWith("text/") ? "text" : "document",
        previewUrl:
          isImage && exists ? `/media?path=${encodeURIComponent(filePath)}` : undefined,
      });
    }
  }

  return {
    text: body.trim(),
    attachments,
  };
}

function summarizeToolCall(
  name: string,
  args: Record<string, unknown> | undefined
): string {
  const safeArgs = args || {};
  const rawPath =
    (typeof safeArgs.Path === "string" && safeArgs.Path) ||
    (typeof safeArgs.TargetFile === "string" && safeArgs.TargetFile) ||
    (typeof safeArgs.AbsolutePath === "string" && safeArgs.AbsolutePath) ||
    (typeof safeArgs.DirectoryPath === "string" && safeArgs.DirectoryPath) ||
    (typeof safeArgs.path === "string" && safeArgs.path) ||
    "";
  const baseName = rawPath ? path.basename(rawPath) : "";
  const cmd =
    (typeof safeArgs.toolSummary === "string" && safeArgs.toolSummary) ||
    (typeof safeArgs.CommandLine === "string" && safeArgs.CommandLine.slice(0, 60)) ||
    "";
  const query =
    (typeof safeArgs.query === "string" && safeArgs.query.slice(0, 60)) ||
    (typeof safeArgs.Query === "string" && safeArgs.Query.slice(0, 60)) ||
    "";

  const lower = name.toLowerCase();
  if (lower === "read_file" || lower === "view_file") {
    return baseName ? `Read ${baseName}` : "Read file";
  }
  if (lower === "write_file" || lower === "write_to_file") {
    return baseName ? `Wrote ${baseName}` : "Wrote file";
  }
  if (lower === "edit_file" || lower.includes("replace_file")) {
    return baseName ? `Edited ${baseName}` : "Edited file";
  }
  if (lower === "run_command") {
    return cmd ? `Ran: ${cmd}` : "Ran command";
  }
  if (lower === "search_web") {
    return query ? `Searched web: ${query}` : "Searched web";
  }
  return baseName ? `${name} (${baseName})` : name;
}

export function reconstructConversationFromTranscript(conversationId: string): {
  messages: ReconstructedMessage[];
  title: string | null;
} {
  const filePath = findTranscriptPath(conversationId);
  if (!filePath) {
    return { messages: [], title: null };
  }

  let rawLines: string[];
  try {
    rawLines = fs.readFileSync(filePath, "utf8").split(/\r?\n/);
  } catch {
    return { messages: [], title: null };
  }

  const convShort = conversationId.slice(0, 8);
  const messages: ReconstructedMessage[] = [];
  const userTexts: string[] = [];

  let pendingModel: {
    id: string;
    textParts: string[];
    thoughtParts: string[];
    steps: ReconstructedThinkingStep[];
    startedAt: number;
    endedAt: number;
    model?: string;
  } | null = null;

  const flushModel = () => {
    if (!pendingModel) return;
    const text = pendingModel.textParts.join("\n\n").trim();
    const thought = pendingModel.thoughtParts.join("\n\n").trim();
    if (text || thought || pendingModel.steps.length > 0) {
      messages.push({
        id: pendingModel.id,
        role: "model",
        text: text || "_Completed tool actions._",
        thought: thought || undefined,
        thinkingSteps: pendingModel.steps.length > 0 ? pendingModel.steps : undefined,
        thinkingStartedAt:
          thought || pendingModel.steps.length > 0 ? pendingModel.startedAt : undefined,
        thinkingEndedAt:
          thought || pendingModel.steps.length > 0 ? pendingModel.endedAt : undefined,
        statusNote: pendingModel.model ? `Recovered · ${pendingModel.model}` : undefined,
        createdAt: pendingModel.startedAt,
        isStreaming: false,
      });
    }
    pendingModel = null;
  };

  let fallbackTime = Date.now();
  try {
    fallbackTime = fs.statSync(filePath).mtimeMs;
  } catch {
    // ignore
  }

  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i].trim();
    if (!line) continue;

    let entry: RawTranscriptEntry;
    try {
      entry = JSON.parse(line) as RawTranscriptEntry;
    } catch {
      continue;
    }

    const stepIdx = typeof entry.step_index === "number" ? entry.step_index : i;
    const ts = parseTimestamp(entry.created_at, fallbackTime);

    if (entry.type === "USER_INPUT" && entry.source === "USER_EXPLICIT") {
      flushModel();
      const rawContent = typeof entry.content === "string" ? entry.content : "";
      const { text, attachments } = parseUserContent(rawContent, stepIdx);
      if (!text && attachments.length === 0) continue;

      if (text) userTexts.push(text);
      messages.push({
        id: `u_${convShort}_${stepIdx}`,
        role: "user",
        text,
        attachments: attachments.length > 0 ? attachments : undefined,
        createdAt: ts,
        isStreaming: false,
      });
      continue;
    }

    if (entry.type === "PLANNER_RESPONSE" && entry.source === "MODEL") {
      if (!pendingModel) {
        pendingModel = {
          id: `a_${convShort}_${stepIdx}`,
          textParts: [],
          thoughtParts: [],
          steps: [],
          startedAt: ts,
          endedAt: ts,
          model: entry.model,
        };
      }
      pendingModel.endedAt = ts;
      if (entry.model) pendingModel.model = entry.model;

      if (typeof entry.content === "string" && entry.content.trim()) {
        pendingModel.textParts.push(entry.content.trim());
      }
      if (typeof entry.thinking === "string" && entry.thinking.trim()) {
        pendingModel.thoughtParts.push(entry.thinking.trim());
      }
      if (Array.isArray(entry.tool_calls)) {
        entry.tool_calls.forEach((tc, tcIdx) => {
          const toolName = typeof tc.name === "string" ? tc.name : "";
          if (!toolName || toolName === "update_steps") return;
          pendingModel!.steps.push({
            id: `step_${stepIdx}_${tcIdx}`,
            tool: toolName,
            label: summarizeToolCall(toolName, tc.args),
            status: "done",
            startedAt: ts,
            completedAt: ts,
          });
        });
      }
    }
  }

  flushModel();

  // Derive a helpful title: if the very first message is a tiny greeting (e.g. "Yooo", "hi"),
  // prefer the second user message when available so the chat is easy to recognize in Recent Chats.
  let titleSource = userTexts[0] || "";
  if (titleSource.length <= 12 && userTexts.length > 1 && userTexts[1].length > titleSource.length) {
    titleSource = userTexts[1];
  }
  const title = titleSource ? deriveSessionTitle(titleSource) : null;

  return { messages, title };
}

export function extractSessionTitleFromTranscript(conversationId: string): string | null {
  const filePath = findTranscriptPath(conversationId);
  if (!filePath) return null;

  try {
    const raw = fs.readFileSync(filePath, "utf8");
    const lines = raw.split(/\r?\n/);
    const userTexts: string[] = [];

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (!line || !line.includes('"USER_INPUT"')) continue;
      try {
        const entry = JSON.parse(line) as RawTranscriptEntry;
        if (entry.type === "USER_INPUT" && entry.source === "USER_EXPLICIT") {
          const parsed = parseUserContent(
            typeof entry.content === "string" ? entry.content : "",
            i
          );
          if (parsed.text) {
            userTexts.push(parsed.text);
            if (userTexts.length >= 2 || parsed.text.length > 12) {
              break;
            }
          }
        }
      } catch {
        continue;
      }
    }

    if (userTexts.length === 0) return null;
    let source = userTexts[0];
    if (source.length <= 12 && userTexts.length > 1 && userTexts[1].length > source.length) {
      source = userTexts[1];
    }
    return deriveSessionTitle(source);
  } catch {
    return null;
  }
}
