import { memo, useCallback, useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  Check,
  ChevronDown,
  Copy,
  FileText,
  Globe,
  Pencil,
  RefreshCw,
  SlidersHorizontal,
  Square,
  Volume2,
} from "lucide-react";
import type {
  ChatMessage,
  ResponseModifier,
  TermuxBridgeConfig,
} from "../types";
import { MarkdownMessage } from "./MarkdownMessage";
import { ThinkingPanel } from "./ThinkingPanel";
import { GeneratedImageBox } from "./GeneratedImageBox";
import { extractMessageImages } from "../lib/messageImages";
import { buildTermuxMediaUrl, stripMarkdownForSpeech } from "../lib/termuxBridge";
import type { ThinkingOrbPresetId } from "../lib/storage";

const LONG_PROMPT_CHAR_THRESHOLD = 240;
const LONG_PROMPT_LINE_THRESHOLD = 5;

function isLongUserPrompt(text: string): boolean {
  if (!text) return false;
  if (text.length > LONG_PROMPT_CHAR_THRESHOLD) return true;
  let newlines = 0;
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10) {
      newlines++;
      if (newlines >= LONG_PROMPT_LINE_THRESHOLD) return true;
    }
  }
  return false;
}

function isImageGenerationPrompt(prompt?: string): boolean {
  if (!prompt) return false;
  const p = prompt.trim();
  if (!p) return false;
  return (
    /\b(generate|create|make|draw|paint|render|illustrate|design|edit|produce)\b[^.\n]{0,45}\b(image|images|picture|pictures|photo|photos|illustration|art|artwork|portrait|poster|wallpaper|logo|icon|drawing|painting|sketch|avatar|meme)\b/i.test(
      p
    ) ||
    /\b(image|picture|photo|illustration|portrait|wallpaper|artwork)\s+of\b/i.test(
      p
    )
  );
}

function hasImageGeneratorStep(message: ChatMessage): boolean {
  const steps = message.thinkingSteps || [];
  return steps.some((step) => {
    const tool = (step.tool || "").toLowerCase();
    const label = (step.label || "").toLowerCase();
    const metaStr = step.meta ? JSON.stringify(step.meta).toLowerCase() : "";
    return (
      tool.includes("image") ||
      label.includes("image generator") ||
      label.includes("image-generator") ||
      label.includes("generate image") ||
      label.includes("generating image") ||
      metaStr.includes("image-generator") ||
      metaStr.includes("generate_image")
    );
  });
}

interface MessageItemProps {
  message: ChatMessage;
  previousUserPrompt?: string;
  isLastAssistant: boolean;
  isGenerating: boolean;
  bridgeConfig: TermuxBridgeConfig;
  bridgeConnected: boolean;
  orbPresetId: ThinkingOrbPresetId;
  onCopyText: (text: string) => void;
  onRegenerate: (messageId: string) => void;
  onModify: (messageId: string, modifier: ResponseModifier) => void;
  onEditUserMessage: (messageId: string, newText: string) => void;
  onRestorePrompt?: (promptText: string) => void;
  onOpenBridge: () => void;
}

const MODIFIERS: Array<{ id: ResponseModifier; label: string }> = [
  { id: "shorter", label: "Shorter" },
  { id: "longer", label: "Longer" },
  { id: "simpler", label: "Simpler" },
  { id: "technical", label: "More technical" },
];

export const MessageItem = memo(function MessageItem({
  message,
  previousUserPrompt,
  isLastAssistant,
  isGenerating,
  bridgeConfig,
  bridgeConnected,
  orbPresetId,
  onCopyText,
  onRegenerate,
  onModify,
  onEditUserMessage,
  onRestorePrompt,
  onOpenBridge,
}: MessageItemProps) {
  const [copied, setCopied] = useState(false);
  const [showModifyMenu, setShowModifyMenu] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editDraft, setEditDraft] = useState(message.text);
  const [promptExpanded, setPromptExpanded] = useState(false);

  // Browser-native SpeechSynthesis read-aloud state
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [ttsError, setTtsError] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      if (isSpeaking && typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, [isSpeaking]);

  const handleCopy = useCallback(() => {
    onCopyText(message.text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  }, [message.text, onCopyText]);

  const handleToggleSpeech = useCallback(() => {
    setTtsError(null);
    if (typeof window === "undefined" || !("speechSynthesis" in window)) {
      setTtsError("Speech synthesis is not supported in this browser.");
      return;
    }

    if (isSpeaking) {
      window.speechSynthesis.cancel();
      setIsSpeaking(false);
      return;
    }

    const clean = stripMarkdownForSpeech(message.text);
    if (!clean) {
      setTtsError("No readable text in this response.");
      return;
    }

    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(clean);
    utterance.rate = 1.02;
    utterance.onend = () => setIsSpeaking(false);
    utterance.onerror = () => {
      setIsSpeaking(false);
      setTtsError("Could not play speech on this device.");
    };
    setIsSpeaking(true);
    window.speechSynthesis.speak(utterance);
  }, [isSpeaking, message.text]);

  const handleSaveEdit = useCallback(() => {
    const trimmed = editDraft.trim();
    if (!trimmed) return;
    setEditing(false);
    onEditUserMessage(message.id, trimmed);
  }, [editDraft, message.id, onEditUserMessage]);

  const handleRegenerateSelf = useCallback(() => {
    onRegenerate(message.id);
  }, [message.id, onRegenerate]);

  const extractedImages = useMemo(
    () =>
      message.role === "model"
        ? extractMessageImages(message.text)
        : { images: [], allNormalizedPaths: new Set<string>() },
    [message.role, message.text]
  );

  if (message.role === "user") {
    const collapsible = isLongUserPrompt(message.text);
    const collapsed = collapsible && !promptExpanded;

    return (
      <div className="w-full min-w-0 flex flex-col items-end gap-1.5 py-1.5">
        {message.attachments && message.attachments.length > 0 && (
          <div className="flex flex-wrap justify-end gap-2 max-w-[88%]">
            {message.attachments.map((att) => {
              const resolvedPreview =
                att.kind === "image" && att.previewUrl
                  ? att.previewUrl.startsWith("/media")
                    ? `${bridgeConfig.url.trim().replace(/^wss:\/\//i, "https://").replace(/^ws:\/\//i, "http://").replace(/\/+$/, "")}${att.previewUrl}${bridgeConfig.token.trim() ? `${att.previewUrl.includes("?") ? "&" : "?"}token=${encodeURIComponent(bridgeConfig.token.trim())}` : ""}`
                    : buildTermuxMediaUrl(bridgeConfig, att.previewUrl) || att.previewUrl
                  : null;
              return resolvedPreview ? (
                <img
                  key={att.id}
                  src={resolvedPreview}
                  alt={att.name}
                  loading="lazy"
                  decoding="async"
                  referrerPolicy="no-referrer"
                  className="w-36 h-36 object-cover rounded-2xl border border-black/[0.08] dark:border-white/[0.1]"
                />
              ) : (
                <div
                  key={att.id}
                  className="flex items-center gap-2 px-3 py-2 rounded-2xl bg-[#F3F5F8] dark:bg-[#141414] border border-black/[0.06] dark:border-white/[0.09] text-xs text-[#3C4043] dark:text-[#C4C7C5]"
                >
                  <FileText className="w-4 h-4 shrink-0 text-[#1A73E8] dark:text-[#7CACF8]" />
                  <span className="truncate max-w-[180px] font-mono">{att.name}</span>
                </div>
              );
            })}
          </div>
        )}

        {editing ? (
          <div className="w-full max-w-[92%] sm:max-w-[82%] rounded-2xl bg-[#F3F5F8] dark:bg-[#141414] border border-[#1A73E8]/40 dark:border-[#4C8DF6]/40 p-3">
            <textarea
              value={editDraft}
              onChange={(e) => setEditDraft(e.target.value)}
              rows={4}
              className="w-full bg-transparent text-[15px] leading-relaxed text-[#111318] dark:text-[#EDEDED] focus:outline-none resize-none"
              autoFocus
            />
            <div className="flex items-center justify-end gap-2 mt-2">
              <button
                type="button"
                onClick={() => {
                  setEditDraft(message.text);
                  setEditing(false);
                }}
                className="min-h-[40px] px-4 rounded-xl text-sm font-medium text-[#5F6368] dark:text-[#9AA0A6] hover:bg-black/[0.05] dark:hover:bg-white/[0.06] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveEdit}
                className="min-h-[40px] px-4 rounded-xl text-sm font-medium bg-[#1A73E8] dark:bg-[#8AB4F8] text-white dark:text-black hover:opacity-90 cursor-pointer"
              >
                Update
              </button>
            </div>
          </div>
        ) : (
          <div className="group w-full min-w-0 flex items-start justify-end gap-1.5">
            {!isGenerating && (
              <button
                type="button"
                onClick={() => {
                  setEditDraft(message.text);
                  setEditing(true);
                }}
                aria-label="Edit prompt"
                className="shrink-0 min-h-[38px] min-w-[38px] flex items-center justify-center rounded-full text-[#5F6368] dark:text-[#9AA0A6] opacity-70 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100 hover:bg-black/[0.05] dark:hover:bg-white/[0.06] transition-opacity cursor-pointer"
              >
                <Pencil className="w-4 h-4" />
              </button>
            )}

            <div className="lg-bubble min-w-0 max-w-[85%] sm:max-w-[78%] rounded-3xl rounded-br-lg text-[#111318] dark:text-[#F1F3F7] text-[15px] leading-relaxed overflow-hidden">
              <div
                className={`relative px-4 pt-3 ${
                  collapsible ? "pb-1.5" : "pb-3"
                }`}
              >
                <div
                  className={`whitespace-pre-wrap [overflow-wrap:anywhere] break-words ${
                    collapsed ? "max-h-[6.3rem] overflow-hidden" : ""
                  }`}
                >
                  {message.text}
                </div>

                {collapsed && (
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-0 bottom-0 h-10 bg-gradient-to-t from-[#E8EFFA] via-[#E8EFFA]/85 to-transparent dark:from-[#1B1E28] dark:via-[#1B1E28]/85"
                  />
                )}
              </div>

              {collapsible && (
                <div className="px-3 pb-2 pt-0.5 flex items-center justify-end">
                  <button
                    type="button"
                    onClick={() => setPromptExpanded((v) => !v)}
                    aria-expanded={promptExpanded}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11.5px] font-medium text-[#4A5568] dark:text-[#A8B2C2] hover:text-[#111318] dark:hover:text-white hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition-colors cursor-pointer"
                  >
                    <span>{promptExpanded ? "Show less" : "Show more"}</span>
                    <ChevronDown
                      className={`w-3.5 h-3.5 transition-transform duration-200 ${
                        promptExpanded ? "rotate-180" : ""
                      }`}
                    />
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    );
  }

  const hasSources = Boolean(message.sources && message.sources.length > 0);
  const hasAnswerText = Boolean(message.text && message.text.length > 0);
  const isCreatingImage =
    Boolean(message.isStreaming) &&
    !message.error &&
    extractedImages.images.length === 0 &&
    (hasImageGeneratorStep(message) ||
      isImageGenerationPrompt(previousUserPrompt));

  const showUnifiedImageBox =
    isCreatingImage || extractedImages.images.length > 0;

  return (
    <div className="py-1.5">
      <div className="min-w-0">
        <ThinkingPanel
          steps={message.thinkingSteps}
          thought={message.thought}
          startedAt={message.thinkingStartedAt}
          endedAt={message.thinkingEndedAt}
          isStreaming={message.isStreaming}
          hasAnswerText={hasAnswerText}
          orbPresetId={orbPresetId}
        />

        {/* Unified Gemini-style Image Generation & Result Box */}
        {showUnifiedImageBox && (
          <GeneratedImageBox
            isCreating={isCreatingImage}
            images={extractedImages.images}
            bridgeConfig={bridgeConfig}
            isGenerating={isGenerating}
            onRegenerate={handleRegenerateSelf}
          />
        )}

        {message.error ? (
          <div className="p-3 rounded-2xl bg-rose-500/[0.08] border border-rose-500/25 text-sm text-rose-700 dark:text-rose-300 space-y-2">
            <p>{message.error}</p>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleRegenerateSelf}
                className="min-h-[36px] px-3 rounded-xl bg-rose-600/15 hover:bg-rose-600/25 text-xs font-medium text-rose-700 dark:text-rose-200 transition-colors cursor-pointer"
              >
                Retry
              </button>
              {previousUserPrompt && onRestorePrompt && (
                <button
                  type="button"
                  onClick={() => onRestorePrompt(previousUserPrompt)}
                  className="min-h-[36px] px-3 rounded-xl bg-black/[0.06] dark:bg-white/[0.08] hover:bg-black/[0.1] dark:hover:bg-white/[0.12] text-xs font-medium text-[#111318] dark:text-[#E8EAED] transition-colors cursor-pointer"
                >
                  Restore to input
                </button>
              )}
              <button
                type="button"
                onClick={onOpenBridge}
                className="min-h-[36px] px-3 rounded-xl bg-black/[0.06] dark:bg-white/[0.08] hover:bg-black/[0.1] dark:hover:bg-white/[0.12] text-xs font-medium text-[#111318] dark:text-[#E8EAED] transition-colors cursor-pointer"
              >
                Backend Settings
              </button>
            </div>
          </div>
        ) : hasAnswerText ? (
          <MarkdownMessage
            content={message.text}
            bridgeConfig={bridgeConfig}
            bridgeConnected={bridgeConnected}
            onOpenBridge={onOpenBridge}
            suppressedImagePaths={extractedImages.allNormalizedPaths}
          />
        ) : null}

        {hasSources && (
          <div className="mt-2.5 pt-2 border-t border-black/[0.06] dark:border-white/[0.07]">
            <div className="flex items-center gap-1.5 text-xs font-medium text-[#5F6368] dark:text-[#9AA0A6] mb-1.5">
              <Globe className="w-3.5 h-3.5" />
              <span>Sources</span>
            </div>
            <div className="flex flex-wrap gap-x-3 gap-y-1">
              {message.sources!.map((src) => {
                let host = src.uri;
                try {
                  host = new URL(src.uri).hostname.replace(/^www\./, "");
                } catch {
                  // keep original
                }
                return (
                  <a
                    key={src.uri}
                    href={src.uri}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-xs text-[#1A73E8] dark:text-[#7CACF8] hover:underline underline-offset-2 truncate max-w-[260px]"
                    title={src.title}
                  >
                    {src.title || host}
                  </a>
                );
              })}
            </div>
          </div>
        )}

        {!message.isStreaming && message.text && !message.error && (
          <div className="mt-1.5 -ml-1.5 flex items-center gap-0.5 relative">
            <button
              type="button"
              onClick={handleToggleSpeech}
              title={isSpeaking ? "Stop reading" : "Listen"}
              aria-label={isSpeaking ? "Stop reading" : "Listen"}
              className={`h-8 w-8 inline-flex items-center justify-center rounded-full transition-colors duration-150 active:scale-90 cursor-pointer ${
                isSpeaking
                  ? "text-[#1A73E8] dark:text-[#7CACF8] bg-[#1A73E8]/10 dark:bg-[#4C8DF6]/15"
                  : "text-[#6B7280] dark:text-[#8E95A2] hover:text-[#111318] dark:hover:text-[#E8EAED] hover:bg-black/[0.05] dark:hover:bg-white/[0.06]"
              }`}
            >
              {isSpeaking ? (
                <Square className="w-3.5 h-3.5 fill-current" />
              ) : (
                <Volume2 className="w-3.5 h-3.5" />
              )}
            </button>

            <button
              type="button"
              onClick={handleCopy}
              title={copied ? "Copied" : "Copy"}
              aria-label="Copy response"
              className="h-8 w-8 inline-flex items-center justify-center rounded-full text-[#6B7280] dark:text-[#8E95A2] hover:text-[#111318] dark:hover:text-[#E8EAED] hover:bg-black/[0.05] dark:hover:bg-white/[0.06] transition-colors duration-150 active:scale-90 cursor-pointer"
            >
              {copied ? (
                <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
            </button>

            {isLastAssistant && !isGenerating && (
              <>
                <button
                  type="button"
                  onClick={handleRegenerateSelf}
                  title="Regenerate"
                  aria-label="Regenerate response"
                  className="h-8 w-8 inline-flex items-center justify-center rounded-full text-[#6B7280] dark:text-[#8E95A2] hover:text-[#111318] dark:hover:text-[#E8EAED] hover:bg-black/[0.05] dark:hover:bg-white/[0.06] transition-colors duration-150 active:scale-90 cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                </button>

                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setShowModifyMenu((v) => !v)}
                    title="Modify response"
                    aria-label="Modify response"
                    className="h-8 w-8 inline-flex items-center justify-center rounded-full text-[#6B7280] dark:text-[#8E95A2] hover:text-[#111318] dark:hover:text-[#E8EAED] hover:bg-black/[0.05] dark:hover:bg-white/[0.06] transition-colors duration-150 active:scale-90 cursor-pointer"
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5" />
                  </button>

                  <AnimatePresence>
                    {showModifyMenu && (
                      <>
                        <div
                          className="fixed inset-0 z-20"
                          onClick={() => setShowModifyMenu(false)}
                        />
                        <motion.div
                          initial={{ opacity: 0, y: 6, scale: 0.96 }}
                          animate={{ opacity: 1, y: 0, scale: 1 }}
                          exit={{ opacity: 0, y: 4, scale: 0.96 }}
                          transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
                          className="absolute left-0 bottom-10 z-30 w-40 py-1 rounded-2xl lg-popover lg-specular origin-bottom-left"
                        >
                          {MODIFIERS.map((mod) => (
                            <button
                              key={mod.id}
                              type="button"
                              onClick={() => {
                                setShowModifyMenu(false);
                                onModify(message.id, mod.id);
                              }}
                              className="w-full min-h-[38px] px-3.5 text-left text-xs text-[#111318] dark:text-[#E8EAED] hover:bg-black/[0.05] dark:hover:bg-white/[0.06] transition-colors cursor-pointer"
                            >
                              {mod.label}
                            </button>
                          ))}
                        </motion.div>
                      </>
                    )}
                  </AnimatePresence>
                </div>
              </>
            )}
          </div>
        )}

        {ttsError && (
          <p className="mt-1 text-xs text-rose-600 dark:text-rose-400">
            {ttsError}
          </p>
        )}
      </div>
    </div>
  );
});
