import type { ChatMessage } from "../types";

export interface PreviewPreset {
  url: string;
  label: string;
  port: number;
}

export const COMMON_DEV_PRESETS: PreviewPreset[] = [
  { url: "http://localhost:5173", label: "Vite", port: 5173 },
  { url: "http://localhost:3000", label: "Next.js / Node", port: 3000 },
  { url: "http://localhost:3001", label: "Dev Server", port: 3001 },
  { url: "http://localhost:4321", label: "Astro", port: 4321 },
  { url: "http://localhost:4173", label: "Vite Preview", port: 4173 },
  { url: "http://localhost:8000", label: "Python / HTTP", port: 8000 },
  { url: "http://localhost:8080", label: "HTTP Server", port: 8080 },
];

/**
 * Normalizes a port number, host:port, or full URL into a safe http(s) URL.
 * Returns null if the input is empty or not a valid http(s) target.
 */
export function normalizePreviewUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Bare port or :port (e.g. "5173", ":3000")
  const portMatch = trimmed.match(/^:?(\d{2,5})(\/.*)?$/);
  if (portMatch) {
    const portNum = Number(portMatch[1]);
    if (portNum < 1 || portNum > 65535) return null;
    const suffix = portMatch[2] || "";
    return `http://localhost:${portNum}${suffix}`;
  }

  let candidate = trimmed;
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(candidate)) {
    candidate = `http://${candidate}`;
  }

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    if (!parsed.hostname) return null;
    // Normalize 0.0.0.0 (common dev server bind address) to localhost
    if (parsed.hostname === "0.0.0.0") {
      parsed.hostname = "localhost";
    }
    // Strip trailing slash only when path is bare root for cleaner display
    const serialized = parsed.toString();
    return parsed.pathname === "/" && !parsed.search && !parsed.hash
      ? serialized.replace(/\/$/, "")
      : serialized;
  } catch {
    return null;
  }
}

export function formatShortHost(url: string): string {
  try {
    const parsed = new URL(url);
    const path = parsed.pathname === "/" ? "" : parsed.pathname;
    return `${parsed.host}${path}`;
  } catch {
    return url;
  }
}

export function extractLocalUrlsFromMessages(messages: ChatMessage[]): string[] {
  const regex =
    /\bhttps?:\/\/(?:localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\]):\d{2,5}(?:\/[^\s`"'<>)\]]*)?/gi;
  const seen = new Set<string>();
  const found: string[] = [];

  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const text = messages[i].text || "";
    const matches = text.match(regex);
    if (!matches) continue;
    for (const raw of matches) {
      const cleaned = raw.replace(/[.,;:!?]+$/, "");
      const normalized = normalizePreviewUrl(cleaned);
      if (normalized && !seen.has(normalized)) {
        seen.add(normalized);
        found.push(normalized);
      }
    }
  }
  return found;
}

function isSameOriginAsApp(url: string): boolean {
  try {
    return new URL(url).origin === window.location.origin;
  } catch {
    return false;
  }
}

/**
 * Probes whether a local dev server is accepting connections at `url`.
 * Uses `mode: "no-cors"` so cross-origin localhost servers still resolve when reachable
 * and reject with a network error when nothing is listening.
 */
export async function probeLocalUrl(
  url: string,
  timeoutMs = 850
): Promise<boolean> {
  if (isSameOriginAsApp(url)) return false;

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    await fetch(url, {
      method: "GET",
      mode: "no-cors",
      cache: "no-store",
      signal: controller.signal,
    });
    window.clearTimeout(timer);
    return true;
  } catch {
    window.clearTimeout(timer);
    return false;
  }
}

export async function scanLocalPorts(extraUrls: string[] = []): Promise<string[]> {
  const candidates = Array.from(
    new Set([
      ...extraUrls.map((u) => normalizePreviewUrl(u)).filter((u): u is string => Boolean(u)),
      ...COMMON_DEV_PRESETS.map((p) => p.url),
    ])
  );

  const results = await Promise.all(
    candidates.map(async (url) => ({
      url,
      live: await probeLocalUrl(url),
    }))
  );

  return results.filter((r) => r.live).map((r) => r.url);
}
