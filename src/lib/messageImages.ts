import { normalizeLocalFilePath } from "./termuxBridge";

export interface ExtractedMessageImage {
  /** Original src/path to pass to buildTermuxMediaUrl */
  src: string;
  /** Normalized dedup key */
  normalized: string;
  /** Optional alt/caption */
  alt?: string;
  /** Clean filename */
  filename: string;
}

export interface ExtractedImagesResult {
  /** Deduplicated images to display in the unified image result box */
  images: ExtractedMessageImage[];
  /** Every normalized path/url seen in the message (including deduped copies) so MarkdownMessage doesn't double-render */
  allNormalizedPaths: Set<string>;
}

const IMAGE_EXT_RE = /\.(?:png|jpe?g|webp|gif|svg|avif|bmp)$/i;
const LOCAL_IMAGE_PATH_RE =
  /(?:file:\/\/)?(?:\/(?:data|storage|sdcard|tmp|home|Users|var|opt)\/|~\/)[^\s"'`<>()[\]]+\.(?:png|jpe?g|webp|gif|svg|avif|bmp)/gi;
const MD_IMAGE_RE = /!\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;

export function normalizeImageKey(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (/^(https?:\/\/|data:image\/|blob:)/i.test(trimmed)) {
    return trimmed;
  }
  return normalizeLocalFilePath(trimmed)
    .split(/[?#]/)[0]
    .replace(/[.,;:!?]+$/, "");
}

export function basenameOfImagePath(raw: string): string {
  const clean = normalizeImageKey(raw).split(/[?#]/)[0];
  const parts = clean.split("/").filter(Boolean);
  return parts[parts.length - 1] || "image";
}

/**
 * Computes a canonical stem for detecting when the assistant links both a
 * workspace copy (e.g. `honey_badger_lion_sunset.jpg`) and the generated
 * brain artifact (e.g. `.../.gemini/.../brain/.../honey_badger_lion_sunset_v2_1796853407639.jpg`).
 */
function canonicalGeneratedStem(normalizedPath: string): string {
  const base = basenameOfImagePath(normalizedPath).toLowerCase();
  const withoutExt = base.replace(IMAGE_EXT_RE, "");
  return withoutExt.replace(/(?:[_-]v\d+)?[_-]\d{10,}$/i, "");
}

function isInternalArtifactPath(normalizedPath: string): boolean {
  return /\/\.gemini\/[^/]+\/brain\//i.test(normalizedPath);
}

/**
 * Extracts all unique image references from an assistant message (both markdown
 * images and local file paths) while deduplicating exact repeats and
 * workspace-vs-brain-artifact duplicate pairs of the same generated image.
 */
export function extractMessageImages(markdown: string): ExtractedImagesResult {
  const allNormalizedPaths = new Set<string>();
  if (!markdown) {
    return { images: [], allNormalizedPaths };
  }

  const candidates: ExtractedMessageImage[] = [];
  const seenExact = new Set<string>();

  // 1. Explicit markdown images ![alt](src)
  let match: RegExpExecArray | null;
  MD_IMAGE_RE.lastIndex = 0;
  while ((match = MD_IMAGE_RE.exec(markdown)) !== null) {
    const alt = match[1]?.trim() || undefined;
    const rawSrc = match[2]?.trim() || "";
    const normalized = normalizeImageKey(rawSrc);
    if (!normalized) continue;
    allNormalizedPaths.add(normalized);
    if (seenExact.has(normalized)) continue;
    seenExact.add(normalized);
    candidates.push({
      src: rawSrc,
      normalized,
      alt,
      filename: basenameOfImagePath(normalized),
    });
  }

  // 2. Local image file paths (plain paths or inside [label](file:///...))
  LOCAL_IMAGE_PATH_RE.lastIndex = 0;
  while ((match = LOCAL_IMAGE_PATH_RE.exec(markdown)) !== null) {
    const normalized = normalizeImageKey(match[0]);
    if (!normalized) continue;
    allNormalizedPaths.add(normalized);
    if (seenExact.has(normalized)) continue;
    seenExact.add(normalized);
    candidates.push({
      src: normalized,
      normalized,
      filename: basenameOfImagePath(normalized),
    });
  }

  // 3. Deduplicate workspace-copy vs internal brain-artifact pairs that refer to
  // the exact same generated image stem, preferring the user-facing workspace copy.
  const byStem = new Map<string, number>();
  const images: ExtractedMessageImage[] = [];

  for (const item of candidates) {
    const isLocal =
      item.normalized.startsWith("/") || item.normalized.startsWith("~/");
    if (isLocal) {
      const stem = canonicalGeneratedStem(item.normalized);
      const existingIdx = stem ? byStem.get(stem) : undefined;
      if (existingIdx !== undefined) {
        const existing = images[existingIdx];
        const existingIsArtifact = isInternalArtifactPath(existing.normalized);
        const currentIsArtifact = isInternalArtifactPath(item.normalized);
        // Only merge if at least one of the pair is an internal brain artifact
        // (or they share the exact same filename)
        if (
          existingIsArtifact !== currentIsArtifact ||
          existing.filename.toLowerCase() === item.filename.toLowerCase()
        ) {
          // Prefer non-artifact workspace path when both exist
          if (existingIsArtifact && !currentIsArtifact) {
            images[existingIdx] = item;
          }
          continue;
        }
      }
      if (stem) {
        byStem.set(stem, images.length);
      }
    }
    images.push(item);
    if (images.length >= 8) break;
  }

  return { images, allNormalizedPaths };
}
