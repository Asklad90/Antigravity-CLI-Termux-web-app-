import type { Attachment } from "../types";

function makeAttachmentId(): string {
  return `att_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

const IMAGE_MIME_BY_EXT: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  gif: "image/gif",
  webp: "image/webp",
  bmp: "image/bmp",
  svg: "image/svg+xml",
  avif: "image/avif",
  heic: "image/heic",
  heif: "image/heif",
};

const TEXT_EXTENSIONS = new Set([
  "ts",
  "tsx",
  "js",
  "jsx",
  "mjs",
  "cjs",
  "json",
  "md",
  "txt",
  "log",
  "sh",
  "bash",
  "zsh",
  "py",
  "go",
  "rs",
  "c",
  "cpp",
  "h",
  "java",
  "kt",
  "yaml",
  "yml",
  "toml",
  "env",
  "ini",
  "conf",
  "css",
  "html",
  "sql",
]);

function inferMimeType(file: File): string {
  if (file.type && file.type.trim()) return file.type.trim();
  const ext = file.name.split(".").pop()?.toLowerCase() || "";
  if (IMAGE_MIME_BY_EXT[ext]) return IMAGE_MIME_BY_EXT[ext];
  if (ext === "pdf") return "application/pdf";
  if (TEXT_EXTENSIONS.has(ext)) return "text/plain";
  return "application/octet-stream";
}

function isTextLikeFile(file: File, mimeType: string): boolean {
  if (mimeType.startsWith("text/")) return true;
  const ext = file.name.split(".").pop()?.toLowerCase() || "";
  return TEXT_EXTENSIONS.has(ext);
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function readViaFileReaderDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || "");
      const idx = result.indexOf(",");
      resolve(idx >= 0 ? result.slice(idx + 1) : result);
    };
    reader.onerror = () =>
      reject(reader.error || new Error("FileReader failed to read file."));
    reader.readAsDataURL(file);
  });
}

async function blobToBase64(file: Blob): Promise<string> {
  if (typeof file.arrayBuffer === "function") {
    try {
      const buffer = await file.arrayBuffer();
      return arrayBufferToBase64(buffer);
    } catch {
      // Fall back to FileReader if arrayBuffer() fails on this WebView
    }
  }
  return readViaFileReaderDataUrl(file);
}

async function readFileText(file: File): Promise<string> {
  if (typeof file.text === "function") {
    try {
      return await file.text();
    } catch {
      // Fall back to FileReader
    }
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () =>
      reject(reader.error || new Error("FileReader failed to read text file."));
    reader.readAsText(file);
  });
}

export async function convertFileToAttachment(
  file: File,
  fallbackName?: string
): Promise<Attachment> {
  const id = makeAttachmentId();
  const name = file.name || fallbackName || `attachment-${Date.now()}`;
  const mimeType = inferMimeType(file);

  if (mimeType.startsWith("image/")) {
    const base64Data = await blobToBase64(file);
    return {
      id,
      name,
      mimeType,
      size: file.size,
      kind: "image",
      previewUrl: `data:${mimeType};base64,${base64Data}`,
      base64Data,
    };
  }

  if (isTextLikeFile(file, mimeType) && file.size < 400_000) {
    const textContent = await readFileText(file);
    return {
      id,
      name,
      mimeType,
      size: file.size,
      kind: "text",
      textContent,
    };
  }

  const base64Data = await blobToBase64(file);
  return {
    id,
    name,
    mimeType,
    size: file.size,
    kind: "document",
    base64Data,
  };
}

export async function convertFilesToAttachments(
  files: File[]
): Promise<Attachment[]> {
  const results: Attachment[] = [];
  for (const file of files) {
    results.push(await convertFileToAttachment(file));
  }
  return results;
}
