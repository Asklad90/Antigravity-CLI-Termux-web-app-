import { memo, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { motion } from "motion/react";
import {
  Download,
  ExternalLink,
  ImageOff,
  Maximize2,
  RefreshCw,
  Sparkles,
  X,
} from "lucide-react";
import type { TermuxBridgeConfig } from "../types";
import { buildTermuxMediaUrl } from "../lib/termuxBridge";
import type { ExtractedMessageImage } from "../lib/messageImages";
import { HalftoneGlassSquircle } from "./ui/image-generation-loader";

interface GeneratedImageBoxProps {
  /** True while the assistant is still generating and no image path has arrived yet */
  isCreating: boolean;
  /** Deduplicated images extracted from the assistant response */
  images: ExtractedMessageImage[];
  bridgeConfig: TermuxBridgeConfig;
  isGenerating: boolean;
  onRegenerate?: () => void;
}

interface ImageTileProps {
  image: ExtractedMessageImage;
  bridgeConfig: TermuxBridgeConfig;
  isGenerating: boolean;
  compact?: boolean;
  onRegenerate?: () => void;
}

const ImageTile = memo(function ImageTile({
  image,
  bridgeConfig,
  isGenerating,
  compact = false,
  onRegenerate,
}: ImageTileProps) {
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [lightboxOpen, setLightboxOpen] = useState(false);

  const mediaUrl = useMemo(
    () => buildTermuxMediaUrl(bridgeConfig, image.src),
    [bridgeConfig, image.src]
  );
  const downloadUrl = useMemo(
    () => buildTermuxMediaUrl(bridgeConfig, image.src, { download: true }),
    [bridgeConfig, image.src]
  );

  const displayCaption =
    image.alt && image.alt.trim() && image.alt.trim() !== image.filename
      ? image.alt.trim()
      : image.filename;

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
      <div
        className={`relative overflow-hidden bg-[#0D0F14] border border-black/[0.08] dark:border-white/[0.11] shadow-[0_12px_32px_-16px_rgba(0,0,0,0.6)] ${
          compact ? "rounded-2xl" : "rounded-[26px]"
        }`}
      >
        <div
          className={`relative w-full flex items-center justify-center ${
            !loaded && !failed ? "aspect-square" : "min-h-[180px]"
          }`}
        >
          {/* Keep the exact HalftoneGlassSquircle loader visible until the image finishes loading */}
          {!loaded && !failed && (
            <div className="absolute inset-0">
              <HalftoneGlassSquircle
                size="full"
                variant="matte"
                className="w-full h-full rounded-none"
              >
                <div className="absolute inset-x-0 bottom-5 flex justify-center px-4">
                  <span className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-black/60 border border-white/15 text-xs font-medium text-[#F4F6FA] shadow-md">
                    <Sparkles className="w-3.5 h-3.5 text-[#8AB4F8] animate-pulse shrink-0" />
                    <span>Loading image...</span>
                  </span>
                </div>
              </HalftoneGlassSquircle>
            </div>
          )}

          {failed ? (
            <div className="px-5 py-10 flex flex-col items-center justify-center gap-2 text-center">
              <ImageOff className="w-6 h-6 text-[#8E95A2]" />
              <span className="text-xs font-mono text-[#C4C7C5] break-all">
                {image.filename}
              </span>
              <span className="text-[11px] text-[#8E95A2]">
                Could not load image from Termux bridge.
              </span>
              {onRegenerate && !isGenerating && (
                <button
                  type="button"
                  onClick={onRegenerate}
                  className="mt-1 h-8 px-3 rounded-full bg-white/10 hover:bg-white/15 text-xs font-medium text-white inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Regenerate</span>
                </button>
              )}
            </div>
          ) : (
            <>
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
                  decoding="async"
                  onLoad={() => setLoaded(true)}
                  onError={() => setFailed(true)}
                  className={`block w-full max-h-[440px] object-cover transition-opacity duration-300 ${
                    loaded ? "opacity-100" : "opacity-0"
                  }`}
                />
              </button>

              {/* Gemini-style inline overlay controls inside the image box */}
              {loaded && (
                <>
                  {/* Top-right expand button */}
                  <button
                    type="button"
                    onClick={() => setLightboxOpen(true)}
                    aria-label="View fullscreen"
                    title="View fullscreen"
                    className="absolute top-2.5 right-2.5 h-8 w-8 rounded-full bg-black/55 hover:bg-black/75 text-white border border-white/15 flex items-center justify-center transition-colors active:scale-90 cursor-pointer"
                  >
                    <Maximize2 className="w-3.5 h-3.5" />
                  </button>

                  {/* Bottom gradient scrim with Regenerate + Download pills */}
                  <div className="pointer-events-none absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-black/75 via-black/30 to-transparent" />

                  <div className="absolute inset-x-0 bottom-2.5 px-2.5 flex items-center justify-end gap-1.5">
                    {onRegenerate && (
                      <button
                        type="button"
                        disabled={isGenerating}
                        onClick={(e) => {
                          e.stopPropagation();
                          onRegenerate();
                        }}
                        aria-label="Regenerate image"
                        title="Regenerate image"
                        className="h-8 px-3 rounded-full bg-black/60 hover:bg-black/80 text-white border border-white/18 inline-flex items-center gap-1.5 text-xs font-medium shadow-sm transition-all active:scale-95 disabled:opacity-45 cursor-pointer"
                      >
                        <RefreshCw className="w-3.5 h-3.5 shrink-0" />
                        {!compact && <span>Regenerate</span>}
                      </button>
                    )}

                    {downloadUrl && (
                      <a
                        href={downloadUrl}
                        download={image.filename}
                        onClick={(e) => e.stopPropagation()}
                        aria-label="Download image"
                        title="Download image"
                        className="h-8 px-3 rounded-full bg-black/60 hover:bg-black/80 text-white border border-white/18 inline-flex items-center gap-1.5 text-xs font-medium shadow-sm transition-all active:scale-95 no-underline"
                      >
                        <Download className="w-3.5 h-3.5 shrink-0" />
                        {!compact && <span>Download</span>}
                      </a>
                    )}
                  </div>
                </>
              )}
            </>
          )}
        </div>
      </div>

      {lightboxOpen &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label={displayCaption}
            className="fixed inset-0 z-50 pointer-events-auto flex flex-col bg-black/92"
            onClick={() => setLightboxOpen(false)}
          >
            <div
              className="px-4 pt-safe py-3 flex items-center justify-between gap-3 shrink-0"
              onClick={(e) => e.stopPropagation()}
            >
              <span className="font-mono text-xs text-white/80 truncate">
                {displayCaption}
              </span>
              <div className="flex items-center gap-1.5 shrink-0">
                {onRegenerate && !isGenerating && (
                  <button
                    type="button"
                    onClick={() => {
                      setLightboxOpen(false);
                      onRegenerate();
                    }}
                    className="h-9 px-3 rounded-full bg-white/12 hover:bg-white/20 border border-white/15 inline-flex items-center gap-1.5 text-xs font-medium text-white transition-colors cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Regenerate</span>
                  </button>
                )}
                {downloadUrl && (
                  <a
                    href={downloadUrl}
                    download={image.filename}
                    className="h-9 px-3 rounded-full bg-white/12 hover:bg-white/20 border border-white/15 inline-flex items-center gap-1.5 text-xs font-medium text-white no-underline transition-colors"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Download</span>
                  </a>
                )}
                <a
                  href={mediaUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="h-9 w-9 rounded-full bg-white/12 hover:bg-white/20 border border-white/15 inline-flex items-center justify-center text-white transition-colors"
                  aria-label="Open image in new tab"
                >
                  <ExternalLink className="w-4 h-4" />
                </a>
                <button
                  type="button"
                  onClick={() => setLightboxOpen(false)}
                  aria-label="Close image preview"
                  className="h-9 w-9 rounded-full bg-white/12 hover:bg-white/20 border border-white/15 inline-flex items-center justify-center text-white transition-colors cursor-pointer"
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
});

export const GeneratedImageBox = memo(function GeneratedImageBox({
  isCreating,
  images,
  bridgeConfig,
  isGenerating,
  onRegenerate,
}: GeneratedImageBoxProps) {
  const hasImages = images.length > 0;
  if (!isCreating && !hasImages) return null;

  const isMulti = images.length > 1;

  return (
    <motion.div
      key="gemini-image-box"
      initial={{ opacity: 0, scale: 0.97 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
      className={`my-2.5 max-w-full ${
        isMulti ? "w-full sm:max-w-[480px]" : "w-[300px] sm:w-[360px]"
      }`}
    >
      {!hasImages ? (
        <div className="relative aspect-square w-full rounded-[26px] overflow-hidden border border-black/[0.08] dark:border-white/[0.1]">
          <HalftoneGlassSquircle
            size="full"
            variant="matte"
            interactive
            className="w-full h-full rounded-none"
          >
            <div className="absolute inset-x-0 bottom-5 flex justify-center px-4">
              <span className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-black/60 border border-white/15 text-xs font-medium text-[#F4F6FA] shadow-md">
                <Sparkles className="w-3.5 h-3.5 text-[#8AB4F8] animate-pulse shrink-0" />
                <span>Creating image...</span>
              </span>
            </div>
          </HalftoneGlassSquircle>
        </div>
      ) : isMulti ? (
        <div className="grid grid-cols-2 gap-2">
          {images.map((img) => (
            <ImageTile
              key={img.normalized}
              image={img}
              bridgeConfig={bridgeConfig}
              isGenerating={isGenerating}
              compact
              onRegenerate={onRegenerate}
            />
          ))}
        </div>
      ) : (
        <ImageTile
          image={images[0]}
          bridgeConfig={bridgeConfig}
          isGenerating={isGenerating}
          onRegenerate={onRegenerate}
        />
      )}
    </motion.div>
  );
});
