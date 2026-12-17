import { memo, useEffect, useMemo, useState, type ComponentPropsWithoutRef } from "react";
import { createPortal } from "react-dom";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  ImageOff,
  Loader2,
  Maximize2,
  Play,
  Terminal,
  X,
} from "lucide-react";
import type { TermuxBridgeConfig } from "../types";
import {
  buildTermuxMediaUrl,
  execTermuxCommand,
  isLocalImagePath,
} from "../lib/termuxBridge";
import {
  basenameOfImagePath,
  extractMessageImages,
  normalizeImageKey,
} from "../lib/messageImages";
import { HalftoneGlassSquircle } from "./ui/image-generation-loader";

interface MarkdownMessageProps {
  content: string;
  bridgeConfig: TermuxBridgeConfig;
  bridgeConnected: boolean;
  onOpenBridge: () => void;
  /** Normalized image paths/URLs already rendered in the unified Gemini image box */
  suppressedImagePaths?: Set<string>;
}

const SHELL_LANGS = new Set([
  "bash",
  "sh",
  "shell",
  "zsh",
  "termux",
  "console",
  "fish",
]);

interface CodeBlockProps {
  language: string;
  code: string;
  bridgeConfig: TermuxBridgeConfig;
  bridgeConnected: boolean;
  onOpenBridge: () => void;
}

function getLanguageDotClass(lang: string): string {
  const l = lang.toLowerCase();
  if (SHELL_LANGS.has(l)) return "bg-emerald-400";
  if (["ts", "tsx", "typescript", "js", "jsx", "javascript"].includes(l)) {
    return "bg-sky-400";
  }
  if (["py", "python"].includes(l)) return "bg-amber-400";
  if (["json", "yaml", "yml", "toml", "css", "html"].includes(l)) {
    return "bg-violet-400";
  }
  return "bg-zinc-400";
}

function CodeBlock({
  language,
  code,
  bridgeConfig,
  bridgeConnected,
  onOpenBridge,
}: CodeBlockProps) {
  const [copied, setCopied] = useState(false);
  const [running, setRunning] = useState(false);
  const [execResult, setExecResult] = useState<{
    exitCode: number;
    stdout: string;
    stderr: string;
  } | null>(null);
  const [execError, setExecError] = useState<string | null>(null);

  const isShell = SHELL_LANGS.has(language.toLowerCase());
  const lineCount = useMemo(() => (code ? code.split(/\r?\n/).length : 0), [code]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard fallback ignored
    }
  };

  const handleRunInTermux = async () => {
    if (!bridgeConnected) {
      onOpenBridge();
      return;
    }
    setRunning(true);
    setExecError(null);
    try {
      const res = await execTermuxCommand(bridgeConfig, code);
      setExecResult({
        exitCode: res.exitCode,
        stdout: res.stdout,
        stderr: res.stderr,
      });
    } catch (err) {
      setExecError(err instanceof Error ? err.message : "Failed to run command");
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="my-4 rounded-2xl overflow-hidden bg-[#f4f4f6] dark:bg-[#111113] border border-[#e4e4e7] dark:border-[#232328]">
      <div className="flex items-center justify-between gap-2 px-3.5 py-2 bg-[#ececef] dark:bg-[#161619] border-b border-[#e4e4e7] dark:border-[#232328]">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className={`w-2 h-2 rounded-full shrink-0 ${getLanguageDotClass(language)}`}
            aria-hidden="true"
          />
          <span className="text-xs font-mono font-medium text-zinc-700 dark:text-zinc-300 truncate">
            {language || "text"}
          </span>
          {lineCount > 1 && (
            <span className="px-1.5 py-0.5 rounded-full bg-[#e2e2e7] dark:bg-[#222226] text-[10px] font-mono text-zinc-500 dark:text-zinc-400 shrink-0">
              {lineCount}L
            </span>
          )}
        </div>
        <div className="flex items-center gap-1 shrink-0">
          {isShell && (
            <button
              type="button"
              onClick={handleRunInTermux}
              disabled={running}
              className="min-h-8 px-2.5 inline-flex items-center gap-1.5 rounded-full text-xs font-medium text-emerald-600 dark:text-emerald-400 hover:bg-[#e2e2e7] dark:hover:bg-[#232328] transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
              title={
                bridgeConnected
                  ? "Execute snippet via Termux Bridge"
                  : "Connect Termux Bridge to execute commands"
              }
            >
              {running ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Play className="w-3 h-3 fill-current" />
              )}
              <span>{bridgeConnected ? "Run" : "Termux"}</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleCopy}
            className={`min-h-8 px-2.5 inline-flex items-center gap-1.5 rounded-full text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              copied
                ? "text-emerald-600 dark:text-emerald-400 bg-[#e2e2e7] dark:bg-[#222226]"
                : "text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 hover:bg-[#e2e2e7] dark:hover:bg-[#232328]"
            }`}
          >
            {copied ? (
              <>
                <Check className="w-3.5 h-3.5" />
                <span>Copied</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" />
                <span>Copy</span>
              </>
            )}
          </button>
        </div>
      </div>

      <pre className="p-3.5 overflow-x-auto text-[13px] leading-[1.6] font-mono text-zinc-900 dark:text-zinc-200 chat-scroll">
        <code>{code}</code>
      </pre>

      {(execResult || execError) && (
        <div className="border-t border-[#e4e4e7] dark:border-[#232328] bg-[#e9e9ee] dark:bg-[#0d0d0f] px-3.5 py-2.5 text-xs font-mono">
          <div className="flex items-center justify-between gap-2 mb-1.5 text-zinc-500 dark:text-zinc-400">
            <span className="inline-flex items-center gap-1.5">
              <Terminal className="w-3.5 h-3.5" />
              <span>Output</span>
            </span>
            {execResult && (
              <span
                className={`px-2 py-0.5 rounded-full text-[10.5px] font-medium ${
                  execResult.exitCode === 0
                    ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                    : "bg-rose-500/15 text-rose-600 dark:text-rose-400"
                }`}
              >
                exit {execResult.exitCode}
              </span>
            )}
          </div>
          {execError ? (
            <p className="text-rose-600 dark:text-rose-400 whitespace-pre-wrap break-words">
              {execError}
            </p>
          ) : (
            <pre className="whitespace-pre-wrap break-words text-zinc-800 dark:text-zinc-300 max-h-56 overflow-y-auto chat-scroll">
              {execResult?.stdout || execResult?.stderr || "(no output)"}
            </pre>
          )}
        </div>
      )}
    </div>
  );
}

function preserveSafeAndLocalUrls(url: string): string {
  const trimmed = url.trim();
  if (
    /^(https?:|mailto:|tel:|file:|data:image\/|blob:)/i.test(trimmed) ||
    trimmed.startsWith("/") ||
    trimmed.startsWith("~/") ||
    trimmed.startsWith("#")
  ) {
    return trimmed;
  }
  return "";
}

function extractStandaloneLocalImages(
  markdown: string,
  suppressedImagePaths?: Set<string>
): string[] {
  const embeddedNormalized = new Set<string>();
  const mdImgRe = /!\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
  let m: RegExpExecArray | null;
  while ((m = mdImgRe.exec(markdown)) !== null) {
    embeddedNormalized.add(normalizeImageKey(m[1]));
  }

  const { images } = extractMessageImages(markdown);
  return images
    .filter((img) => {
      const isLocal =
        img.normalized.startsWith("/") || img.normalized.startsWith("~/");
      if (!isLocal) return false;
      if (embeddedNormalized.has(img.normalized)) return false;
      if (suppressedImagePaths?.has(img.normalized)) return false;
      return true;
    })
    .map((img) => img.normalized);
}

interface InlineImageCardProps {
  rawSrc: string;
  alt?: string;
  bridgeConfig: TermuxBridgeConfig;
}

function InlineImageCard({ rawSrc, alt, bridgeConfig }: InlineImageCardProps) {
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [lightboxOpen, setLightboxOpen] = useState(false);

  const mediaUrl = useMemo(
    () => buildTermuxMediaUrl(bridgeConfig, rawSrc),
    [bridgeConfig, rawSrc]
  );
  const downloadUrl = useMemo(
    () => buildTermuxMediaUrl(bridgeConfig, rawSrc, { download: true }),
    [bridgeConfig, rawSrc]
  );
  const filename = useMemo(() => basenameOfImagePath(rawSrc), [rawSrc]);
  const displayCaption = alt && alt.trim() && alt.trim() !== filename ? alt.trim() : filename;

  useEffect(() => {
    setLoaded(false);
    setFailed(false);
  }, [mediaUrl]);

  useEffect(() => {
    if (!lightboxOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setLightboxOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [lightboxOpen]);

  if (!mediaUrl) return null;

  return (
    <>
      <span
        role="figure"
        aria-label={displayCaption}
        className="block my-3 not-prose max-w-full sm:max-w-[460px] rounded-2xl overflow-hidden bg-[#F5F7FA] dark:bg-[#121318] border border-black/[0.08] dark:border-white/[0.1] shadow-sm"
      >
        <span
          className={`relative bg-black/[0.04] dark:bg-white/[0.03] flex items-center justify-center ${
            !loaded && !failed ? "aspect-square max-h-[340px]" : "min-h-[120px]"
          }`}
        >
          {!loaded && !failed && (
            <span className="absolute inset-0 flex items-center justify-center p-2">
              <HalftoneGlassSquircle
                size="full"
                variant="matte"
                className="h-full w-full rounded-none"
              />
            </span>
          )}

          {failed ? (
            <span className="px-4 py-6 flex flex-col items-center justify-center gap-1.5 text-center">
              <ImageOff className="w-5 h-5 text-[#6B7280] dark:text-[#8E95A2]" />
              <span className="text-xs font-mono text-[#5F6368] dark:text-[#9AA0A6] break-all">
                {filename}
              </span>
              <span className="text-[11px] text-[#7A818E] dark:text-[#78808C]">
                Could not load image (restart Termux bridge if you just updated).
              </span>
            </span>
          ) : (
            <button
              type="button"
              onClick={() => setLightboxOpen(true)}
              aria-label={`Expand ${displayCaption}`}
              className="group relative block w-full text-left cursor-zoom-in focus:outline-none"
            >
              <img
                src={mediaUrl}
                alt={displayCaption}
                loading="lazy"
                onLoad={() => setLoaded(true)}
                onError={() => setFailed(true)}
                className={`block w-full max-h-[420px] object-contain transition-opacity duration-300 ${
                  loaded ? "opacity-100" : "opacity-0"
                }`}
              />
              {loaded && (
                <span className="absolute top-2.5 right-2.5 h-8 w-8 rounded-full bg-black/55 text-white border border-white/15 flex items-center justify-center opacity-85 sm:opacity-0 sm:group-hover:opacity-100 transition-opacity">
                  <Maximize2 className="w-3.5 h-3.5" />
                </span>
              )}
            </button>
          )}
        </span>

        <span className="px-3 py-2 flex items-center justify-between gap-2 border-t border-black/[0.06] dark:border-white/[0.08] text-[11.5px]">
          <span
            className="font-mono text-[#4A4E54] dark:text-[#B4BAC4] truncate"
            title={rawSrc}
          >
            {displayCaption}
          </span>
          <span className="flex items-center gap-1 shrink-0">
            {downloadUrl && !failed && (
              <a
                href={downloadUrl}
                download={filename}
                className="h-7 px-2 rounded-full inline-flex items-center gap-1 text-[11px] font-medium text-[#4A4E54] dark:text-[#C4C7C5] hover:bg-black/[0.06] dark:hover:bg-white/[0.09] transition-colors no-underline"
                title="Download image"
              >
                <Download className="w-3 h-3" />
                <span>Save</span>
              </a>
            )}
          </span>
        </span>
      </span>

      {lightboxOpen &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label={displayCaption}
            className="fixed inset-0 z-50 pointer-events-auto flex flex-col bg-black/90"
            onClick={() => setLightboxOpen(false)}
          >
            <div
              className="px-4 pt-safe py-3 flex items-center justify-between gap-3 shrink-0"
              onClick={(e) => e.stopPropagation()}
            >
              <span className="font-mono text-xs text-white/85 truncate">
                {displayCaption}
              </span>
              <div className="flex items-center gap-1.5 shrink-0">
                {downloadUrl && (
                  <a
                    href={downloadUrl}
                    download={filename}
                    className="h-9 px-3 rounded-full lg-pill inline-flex items-center gap-1.5 text-xs font-medium text-[#111318] dark:text-white no-underline"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Save</span>
                  </a>
                )}
                <a
                  href={mediaUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="h-9 w-9 rounded-full lg-pill inline-flex items-center justify-center text-[#111318] dark:text-white"
                  aria-label="Open image in new tab"
                >
                  <ExternalLink className="w-4 h-4" />
                </a>
                <button
                  type="button"
                  onClick={() => setLightboxOpen(false)}
                  aria-label="Close image preview"
                  className="h-9 w-9 rounded-full lg-pill inline-flex items-center justify-center text-[#111318] dark:text-white cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 min-h-0 p-4 flex items-center justify-center">
              <img
                src={mediaUrl}
                alt={displayCaption}
                onClick={(e) => e.stopPropagation()}
                className="max-w-full max-h-full object-contain rounded-2xl shadow-2xl"
              />
            </div>
          </div>,
          document.body
        )}
    </>
  );
}

export const MarkdownMessage = memo(function MarkdownMessage({
  content,
  bridgeConfig,
  bridgeConnected,
  onOpenBridge,
  suppressedImagePaths,
}: MarkdownMessageProps) {
  const standaloneImages = useMemo(
    () => extractStandaloneLocalImages(content, suppressedImagePaths),
    [content, suppressedImagePaths]
  );

  const components = useMemo(
    () => ({
      code({ className, children, ...props }: ComponentPropsWithoutRef<"code">) {
        const match = /language-([\w-]+)/.exec(className || "");
        const rawText = String(children).replace(/\n$/, "");
        const isBlock = Boolean(match) || rawText.includes("\n");

        if (isBlock) {
          return (
            <CodeBlock
              language={match?.[1] || ""}
              code={rawText}
              bridgeConfig={bridgeConfig}
              bridgeConnected={bridgeConnected}
              onOpenBridge={onOpenBridge}
            />
          );
        }

        return (
          <code
            className="px-1.5 py-0.5 rounded-md bg-[#ececef] dark:bg-[#1a1a1f] border border-[#e2e2e7] dark:border-[#27272e] text-[0.85em] font-mono text-zinc-900 dark:text-zinc-200"
            {...props}
          >
            {children}
          </code>
        );
      },
      pre({ children }: ComponentPropsWithoutRef<"pre">) {
        return <>{children}</>;
      },
      img({ src, alt }: ComponentPropsWithoutRef<"img">) {
        if (!src) return null;
        const normalized = normalizeImageKey(src);
        if (suppressedImagePaths?.has(normalized)) {
          return null;
        }
        return (
          <InlineImageCard
            rawSrc={src}
            alt={alt}
            bridgeConfig={bridgeConfig}
          />
        );
      },
      table({ children }: ComponentPropsWithoutRef<"table">) {
        return (
          <div className="my-4 overflow-x-auto chat-scroll rounded-xl border border-black/[0.08] dark:border-white/[0.08]">
            <table>{children}</table>
          </div>
        );
      },
      a({ href, children }: ComponentPropsWithoutRef<"a">) {
        const resolvedHref =
          href && isLocalImagePath(href)
            ? buildTermuxMediaUrl(bridgeConfig, href) || href
            : href;
        return (
          <a
            href={resolvedHref}
            target="_blank"
            rel="noopener noreferrer"
            className="text-[#1A73E8] dark:text-[#7CACF8] underline underline-offset-2 hover:opacity-80"
          >
            {children}
          </a>
        );
      },
    }),
    [bridgeConfig, bridgeConnected, onOpenBridge, suppressedImagePaths]
  );

  return (
    <div className="md-prose text-[#111318] dark:text-[#E8EAED]">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        urlTransform={preserveSafeAndLocalUrls}
        components={components}
      >
        {content}
      </ReactMarkdown>

      {standaloneImages.length > 0 && (
        <div className="mt-2 space-y-2">
          {standaloneImages.map((imgPath) => (
            <InlineImageCard
              key={imgPath}
              rawSrc={imgPath}
              bridgeConfig={bridgeConfig}
            />
          ))}
        </div>
      )}
    </div>
  );
});
