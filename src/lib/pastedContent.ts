import type { Attachment } from "../types";

export type PastedBlockKind = "url" | "command" | "snippet";

export interface PastedBlock {
  id: string;
  kind: PastedBlockKind;
  title: string;
  content: string;
  preview: string;
  metaLabel: string;
}

export const PASTED_MIME_PREFIX = "text/x-pasted-";

const SINGLE_URL_RE = /^https?:\/\/[^\s]+$/i;

const SHELL_COMMAND_PREFIX_RE =
  /^(?:\$\s*)?(?:sudo\s+)?(?:curl|wget|git|npm|npx|pnpm|yarn|bun|node|python3?|pip3?|pkg|apt|bash|sh|zsh|ssh|scp|rsync|docker|kubectl|ffmpeg|adb|termux-[\w-]+|cd|ls|cat|grep|rg|find|chmod|chown|tar|unzip|mkdir|rm|cp|mv|export|env|claude|agy)\b/;

export function isPastedAttachment(att: Attachment): boolean {
  return (
    att.kind === "text" &&
    typeof att.mimeType === "string" &&
    att.mimeType.startsWith(PASTED_MIME_PREFIX)
  );
}

export function classifyPastedText(raw: string): PastedBlockKind {
  const trimmed = raw.trim();
  if (SINGLE_URL_RE.test(trimmed)) {
    return "url";
  }

  const firstLine = trimmed.split(/\r?\n/)[0]?.trim() || "";
  if (
    SHELL_COMMAND_PREFIX_RE.test(firstLine) ||
    firstLine.startsWith("$ ") ||
    (trimmed.includes(" --") && !trimmed.includes(". ")) ||
    (trimmed.includes(" | ") && trimmed.split(/\r?\n/).length <= 8)
  ) {
    return "command";
  }

  return "snippet";
}

export function shouldInterceptAsPastedBlock(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;

  // Long URL
  if (SINGLE_URL_RE.test(trimmed) && trimmed.length >= 44) {
    return true;
  }

  // Shell command block
  const kind = classifyPastedText(trimmed);
  if (kind === "command" && (trimmed.length >= 48 || trimmed.includes("\n"))) {
    return true;
  }

  // Multi-line or long pasted text block
  const lineCount = trimmed.split(/\r?\n/).length;
  if (lineCount >= 4 || trimmed.length >= 180) {
    return true;
  }

  return false;
}

function buildPreview(kind: PastedBlockKind, content: string): string {
  const trimmed = content.trim();
  if (kind === "url") {
    return trimmed.replace(/^https?:\/\/(?:www\.)?/i, "");
  }
  const firstNonEmpty =
    trimmed
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find(Boolean) || trimmed;
  return firstNonEmpty;
}

function buildMetaLabel(kind: PastedBlockKind, content: string): string {
  const trimmed = content.trim();
  if (kind === "url") {
    try {
      return new URL(trimmed).hostname.replace(/^www\./i, "");
    } catch {
      return `${trimmed.length} chars`;
    }
  }
  const lines = trimmed.split(/\r?\n/).length;
  if (lines > 1) {
    return `${lines} lines`;
  }
  return `${trimmed.length} chars`;
}

function titleForKind(kind: PastedBlockKind): string {
  if (kind === "url") return "Pasted URL";
  if (kind === "command") return "Pasted command";
  return "Pasted text";
}

export function createPastedAttachment(raw: string): Attachment {
  const content = raw.trim();
  const kind = classifyPastedText(content);
  const title = titleForKind(kind);

  return {
    id: `paste_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    name: title,
    mimeType: `${PASTED_MIME_PREFIX}${kind}`,
    size: content.length,
    kind: "text",
    textContent: content,
  };
}

export function attachmentToPastedBlock(att: Attachment): PastedBlock {
  const content = (att.textContent || "").trim();
  const suffix = att.mimeType.slice(PASTED_MIME_PREFIX.length);
  const kind: PastedBlockKind =
    suffix === "url" || suffix === "command" || suffix === "snippet"
      ? suffix
      : classifyPastedText(content);

  return {
    id: att.id,
    kind,
    title: titleForKind(kind),
    content,
    preview: buildPreview(kind, content),
    metaLabel: buildMetaLabel(kind, content),
  };
}

/**
 * Splits standalone pasted blocks (fenced code blocks, long standalone URLs, or
 * standalone shell command paragraphs) out of an inline user message so they
 * render in their own separate rounded card instead of inline.
 */
export function splitInlinePastedBlocks(text: string): {
  mainText: string;
  inlineBlocks: PastedBlock[];
} {
  const trimmed = text.trim();
  if (!trimmed) return { mainText: "", inlineBlocks: [] };

  const inlineBlocks: PastedBlock[] = [];
  let blockIdx = 0;

  // 1. Extract fenced code blocks first
  const withoutFences = trimmed.replace(
    /```[^\n]*\n([\s\S]*?)```/g,
    (_full, inner: string) => {
      const code = inner.trim();
      if (!code) return "";
      const kind = classifyPastedText(code);
      inlineBlocks.push({
        id: `inline_fence_${blockIdx++}`,
        kind: kind === "url" ? "url" : "command",
        title: kind === "url" ? "Pasted URL" : "Pasted command",
        content: code,
        preview: buildPreview(kind, code),
        metaLabel: buildMetaLabel(kind, code),
      });
      return "";
    }
  );

  // 2. Inspect paragraph segments separated by blank lines (or single-line pure URL/command)
  const paragraphs = withoutFences
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  const keptParagraphs: string[] = [];

  for (const para of paragraphs) {
    const isStandaloneLongUrl =
      SINGLE_URL_RE.test(para) && para.length >= 44;
    const isStandaloneCommand =
      classifyPastedText(para) === "command" &&
      (para.length >= 48 || para.includes("\n"));

    if (isStandaloneLongUrl) {
      inlineBlocks.push({
        id: `inline_url_${blockIdx++}`,
        kind: "url",
        title: "Pasted URL",
        content: para,
        preview: buildPreview("url", para),
        metaLabel: buildMetaLabel("url", para),
      });
    } else if (isStandaloneCommand) {
      inlineBlocks.push({
        id: `inline_cmd_${blockIdx++}`,
        kind: "command",
        title: "Pasted command",
        content: para,
        preview: buildPreview("command", para),
        metaLabel: buildMetaLabel("command", para),
      });
    } else {
      keptParagraphs.push(para);
    }
  }

  return {
    mainText: keptParagraphs.join("\n\n").trim(),
    inlineBlocks,
  };
}
