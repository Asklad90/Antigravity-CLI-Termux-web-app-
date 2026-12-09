import fs from "node:fs";
import path from "node:path";

export interface IncomingAttachment {
  name: string;
  mimeType?: string;
  kind?: "image" | "text" | "document";
  base64Data?: string;
  textContent?: string;
}

export interface MaterializedAttachment {
  name: string;
  kind: "image" | "text" | "document";
  mimeType: string;
  inlineText?: string;
  savedPath?: string;
}

const MAX_INLINE_TEXT_CHARS = 24_000;
const UPLOAD_TTL_MS = 24 * 60 * 60 * 1000;

function sanitizeFileName(name: string): string {
  const base = path.basename(name || "attachment");
  return base.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 80) || "attachment";
}

function sanitizeSessionDir(sessionId: string): string {
  return (sessionId || "default").replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 64);
}

export function cleanupOldUploads(uploadsDir: string): void {
  try {
    if (!fs.existsSync(uploadsDir)) return;
    const now = Date.now();
    for (const entry of fs.readdirSync(uploadsDir)) {
      const fullPath = path.join(uploadsDir, entry);
      try {
        const stat = fs.statSync(fullPath);
        if (now - stat.mtimeMs > UPLOAD_TTL_MS) {
          fs.rmSync(fullPath, { recursive: true, force: true });
        }
      } catch {
        // Skip unreadable entry
      }
    }
  } catch {
    // Ignore cleanup errors
  }
}

export function materializeAttachments(
  uploadsDir: string,
  sessionId: string,
  attachments: IncomingAttachment[] | undefined
): MaterializedAttachment[] {
  if (!Array.isArray(attachments) || attachments.length === 0) {
    return [];
  }

  const sessionDir = path.join(uploadsDir, sanitizeSessionDir(sessionId));
  const results: MaterializedAttachment[] = [];

  for (const att of attachments.slice(0, 8)) {
    const safeName = sanitizeFileName(att.name);
    const kind = att.kind || (att.textContent !== undefined ? "text" : "document");
    const mimeType = att.mimeType || "application/octet-stream";

    if (kind === "text" && typeof att.textContent === "string") {
      if (att.textContent.length <= MAX_INLINE_TEXT_CHARS) {
        results.push({
          name: att.name || safeName,
          kind: "text",
          mimeType,
          inlineText: att.textContent,
        });
      } else {
        fs.mkdirSync(sessionDir, { recursive: true });
        const targetPath = path.join(sessionDir, `${Date.now()}_${safeName}`);
        fs.writeFileSync(targetPath, att.textContent, "utf8");
        results.push({
          name: att.name || safeName,
          kind: "text",
          mimeType,
          savedPath: targetPath,
        });
      }
      continue;
    }

    if (typeof att.base64Data === "string" && att.base64Data.length > 0) {
      fs.mkdirSync(sessionDir, { recursive: true });
      const targetPath = path.join(sessionDir, `${Date.now()}_${safeName}`);
      const buffer = Buffer.from(att.base64Data, "base64");
      fs.writeFileSync(targetPath, buffer);
      results.push({
        name: att.name || safeName,
        kind,
        mimeType,
        savedPath: targetPath,
      });
    }
  }

  return results;
}

export function formatAttachmentsForPrompt(
  attachments: MaterializedAttachment[]
): string {
  if (attachments.length === 0) return "";

  const parts: string[] = ["\n\n[Attached files]"];
  for (const att of attachments) {
    if (att.inlineText !== undefined) {
      parts.push(
        `\n--- File: ${att.name} (${att.mimeType}) ---\n\`\`\`\n${att.inlineText}\n\`\`\``
      );
    } else if (att.savedPath) {
      const hint =
        att.kind === "image"
          ? "Image file saved on disk — inspect it with your file/image reading tool if needed"
          : "File saved on disk — read it with your file reading tool if needed";
      parts.push(`\n- ${att.name} (${att.mimeType}): ${att.savedPath} (${hint})`);
    }
  }
  return parts.join("\n");
}
