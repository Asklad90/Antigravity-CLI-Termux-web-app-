import { memo, useCallback, useEffect, useMemo, useState } from "react";
import {
  Check,
  ChevronDown,
  Clipboard,
  Copy,
  FileText,
  Globe,
  Link2,
  Pencil,
  Square,
  Terminal,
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
import {
  attachmentToPastedBlock,
  isPastedAttachment,
  splitInlinePastedBlocks,
  type PastedBlock,
} from "../lib/pastedContent";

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

function PastedContentCard({
  block,
  onCopyText,
}: {
  block: PastedBlock;
  onCopyText: (text: string) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);

  const isLong =
    block.content.length > 96 || block.content.split(/\r?\n/).length > 2;

  const Icon =
    block.kind === "url"
      ? Link2
      : block.kind === "command"
        ? Terminal
        : Clipboard;

  return (
    <div className="claude-pasted-card min-w-0 w-fit max-w-[84%] sm:max-w-[76%] rounded-[20px] overflow-hidden">
      <div className="px-3.5 pt-2.5 pb-1 flex items-center justify-between gap-2.5">
        <div className="flex items-center gap-1.5 min-w-0">
          <Icon className="w-3.5 h-3.5 shrink-0 text-[#6B7280] dark:text-[#8E95A2]" />
          <span className="text-[11.5px] font-medium text-[#525866] dark:text-[#9CA3AF] truncate">
            {block.title}
          </span>
          <span className="px-1.5 py-0.5 rounded-full bg-black/[0.05] dark:bg-white/[0.07] text-[10px] font-mono text-[#6B7280] dark:text-[#8E95A2] shrink-0">
            {block.metaLabel}
          </span>
        </div>

        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onCopyText(block.content);
              setCopied(true);
              window.setTimeout(() => setCopied(false), 1600);
            }}
            aria-label={`Copy ${block.title.toLowerCase()}`}
            title={copied ? "Copied" : "Copy"}
            className="h-6 w-6 rounded-full inline-flex items-center justify-center text-[#6B7280] dark:text-[#8E95A2] hover:text-[#111318] dark:hover:text-[#F1F3F7] hover:bg-black/[0.06] dark:hover:bg-white/[0.08] transition-colors cursor-pointer"
          >
            {copied ? (
              <Check className="w-3 h-3 text-emerald-500" />
            ) : (
              <Copy className="w-3 h-3" />
            )}
          </button>

          {isLong && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setExpanded((v) => !v);
              }}
              aria-expanded={expanded}
              aria-label={expanded ? "Collapse pasted block" : "Expand pasted block"}
              className="h-6 w-6 rounded-full inline-flex items-center justify-center text-[#6B7280] dark:text-[#8E95A2] hover:text-[#111318] dark:hover:text-[#F1F3F7] hover:bg-black/[0.06] dark:hover:bg-white/[0.08] transition-colors cursor-pointer"
            >
              <ChevronDown
                className={`w-3.5 h-3.5 transition-transform duration-150 ${
                  expanded ? "rotate-180" : ""
                }`}
              />
            </button>
          )}
        </div>
      </div>

      <div
        onClick={() => {
          if (isLong) setExpanded((v) => !v);
        }}
        className={`px-3.5 pb-2.5 pt-0.5 ${isLong ? "cursor-pointer" : ""}`}
      >
        <div
          className={`font-mono text-[12px] leading-[1.55] text-[#272B33] dark:text-[#D5DBE5] whitespace-pre-wrap break-all ${
            expanded ? "max-h-56 overflow-y-auto chat-scroll" : "line-clamp-2"
          }`}
        >
          {block.content}
        </div>
      </div>
    </div>
  );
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
  onModify?: (messageId: string, modifier: ResponseModifier) => void;
  onEditUserMessage: (messageId: string, newText: string) => void;
  onRestorePrompt?: (promptText: string) => void;
  onOpenBridge: () => void;
}

export const MessageItem = memo(function MessageItem({
  message,
  previousUserPrompt,
  isGenerating,
  bridgeConfig,
  bridgeConnected,
  orbPresetId,
  onCopyText,
  onRegenerate,
  onEditUserMessage,
  onRestorePrompt,
  onOpenBridge,
}: MessageItemProps) {
  const [copied, setCopied] = useState(false);
  const [actionsTapped, setActionsTapped] = useState(false);
  const [showUserEditAction, setShowUserEditAction] = useState(false);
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
    setActionsTapped(true);
    setCopied(true);
    setTimeout(() => {
      setCopied(false);
      setActionsTapped(false);
    }, 1800);
  }, [message.text, onCopyText]);

  const handleToggleSpeech = useCallback(() => {
    setTtsError(null);
    setActionsTapped(true);
    if (typeof window === "undefined" || !("speechSynthesis" in window)) {
      setTtsError("Speech synthesis is not supported in this browser.");
      return;
    }

    if (isSpeaking) {
      window.speechSynthesis.cancel();
      setIsSpeaking(false);
      setActionsTapped(false);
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
    utterance.onend = () => {
      setIsSpeaking(false);
      setActionsTapped(false);
    };
    utterance.onerror = () => {
      setIsSpeaking(false);
      setActionsTapped(false);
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
    const allAttachments = message.attachments || [];
    const pastedAttachments = allAttachments.filter(isPastedAttachment);
    const regularAttachments = allAttachments.filter((a) => !isPastedAttachment(a));
    const { mainText, inlineBlocks } = splitInlinePastedBlocks(message.text);
    const pastedBlocks: PastedBlock[] = [
      ...pastedAttachments.map(attachmentToPastedBlock),
      ...inlineBlocks,
    ];
    const displayText = mainText;
    const collapsible = isLongUserPrompt(displayText);
    const collapsed = collapsible && !promptExpanded;

    return (
      <div className="w-full min-w-0 flex flex-col items-end gap-2 py-1.5">
        {regularAttachments.length > 0 && (
          <div className="flex flex-wrap justify-end gap-2 max-w-[88%]">
            {regularAttachments.map((att) => {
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
                  className="w-36 h-36 object-cover rounded-[20px] border border-black/[0.08] dark:border-white/[0.1]"
                />
              ) : (
                <div
                  key={att.id}
                  className="flex items-center gap-2 px-3 py-2 rounded-full bg-[#F0F1F4] dark:bg-[#1A1C23] border border-black/[0.06] dark:border-white/[0.09] text-xs text-[#3C4043] dark:text-[#C4C7C5]"
                >
                  <FileText className="w-4 h-4 shrink-0 text-[#1A73E8] dark:text-[#7CACF8]" />
                  <span className="truncate max-w-[180px] font-mono">{att.name}</span>
                </div>
              );
            })}
          </div>
        )}

        {/* Separate rounded cards for pasted URLs / commands / long blocks */}
        {!editing && pastedBlocks.length > 0 && (
          <div className="w-full flex flex-col items-end gap-1.5">
            {pastedBlocks.map((block) => (
              <PastedContentCard
                key={block.id}
                block={block}
                onCopyText={onCopyText}
              />
            ))}
          </div>
        )}

        {editing ? (
          <div className="w-full max-w-[92%] sm:max-w-[82%] rounded-[22px] bg-[#F0F1F4] dark:bg-[#1B1D24] border border-[#1A73E8]/40 dark:border-[#4C8DF6]/40 p-3">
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
                className="min-h-[38px] px-4 rounded-full text-sm font-medium text-[#5F6368] dark:text-[#9AA0A6] hover:bg-black/[0.05] dark:hover:bg-white/[0.06] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveEdit}
                className="min-h-[38px] px-4 rounded-full text-sm font-medium bg-[#1A73E8] dark:bg-[#8AB4F8] text-white dark:text-black hover:opacity-90 cursor-pointer"
              >
                Update
              </button>
            </div>
          </div>
        ) : displayText ? (
          <div className="group w-full min-w-0 flex items-center justify-end gap-1.5">
            {!isGenerating && (
              <button
                type="button"
                onClick={() => {
                  setEditDraft(message.text);
                  setShowUserEditAction(false);
                  setEditing(true);
                }}
                aria-label="Edit prompt"
                className={`shrink-0 h-8 w-8 flex items-center justify-center rounded-full text-[#6B7280] dark:text-[#8E95A2] hover:text-[#111318] dark:hover:text-[#F1F3F7] hover:bg-black/[0.05] dark:hover:bg-white/[0.07] transition-opacity duration-150 cursor-pointer ${
                  showUserEditAction
                    ? "opacity-90 pointer-events-auto"
                    : "opacity-0 pointer-events-none sm:pointer-events-auto sm:group-hover:opacity-100 focus:opacity-100"
                }`}
              >
                <Pencil className="w-3.5 h-3.5" />
              </button>
            )}

            <div
              onClick={() => {
                if (!isGenerating) {
                  setShowUserEditAction((v) => !v);
                }
              }}
              className="lg-bubble min-w-0 max-w-[84%] sm:max-w-[76%] rounded-[22px] text-[#111318] dark:text-[#F1F3F7] text-[15px] leading-[1.55] overflow-hidden"
            >
              <div
                className={`relative px-4 pt-2.5 ${
                  collapsible ? "pb-1.5" : "pb-2.5"
                }`}
              >
                <div
                  className={`whitespace-pre-wrap [overflow-wrap:anywhere] break-words ${
                    collapsed ? "max-h-[6.3rem] overflow-hidden" : ""
                  }`}
                >
                  {displayText}
                </div>

                {collapsed && (
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-0 bottom-0 h-10 bg-gradient-to-t from-[#F0F1F4] via-[#F0F1F4]/85 to-transparent dark:from-[#25272F] dark:via-[#25272F]/85"
                  />
                )}
              </div>

              {collapsible && (
                <div className="px-3 pb-2 pt-0.5 flex items-center justify-end">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setPromptExpanded((v) => !v);
                    }}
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
        ) : null}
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
          <div
            className={`mt-2 -ml-1.5 flex items-center gap-1 transition-opacity duration-150 ${
              isSpeaking || copied || actionsTapped
                ? "opacity-100"
                : "opacity-35 hover:opacity-100 focus-within:opacity-100"
            }`}
          >
            <button
              type="button"
              onClick={handleToggleSpeech}
              title={isSpeaking ? "Stop reading" : "Read aloud"}
              aria-label={isSpeaking ? "Stop reading" : "Read aloud"}
              className={`h-7 w-7 inline-flex items-center justify-center rounded-full transition-all duration-150 active:scale-90 active:opacity-100 cursor-pointer ${
                isSpeaking
                  ? "text-[#1A73E8] dark:text-[#7CACF8] bg-[#1A73E8]/10 dark:bg-[#4C8DF6]/15"
                  : "text-[#4B5563] dark:text-[#B4BAC4] hover:text-[#111318] dark:hover:text-[#F8FAFC] hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
              }`}
            >
              {isSpeaking ? (
                <Square className="w-3.5 h-3.5 fill-current" />
              ) : (
                <Volume2 className="w-[15px] h-[15px]" strokeWidth={1.85} />
              )}
            </button>

            <button
              type="button"
              onClick={handleCopy}
              title={copied ? "Copied" : "Copy"}
              aria-label="Copy response"
              className={`h-7 w-7 inline-flex items-center justify-center rounded-full transition-all duration-150 active:scale-90 active:opacity-100 cursor-pointer ${
                copied
                  ? "text-emerald-600 dark:text-emerald-400 bg-emerald-500/10"
                  : "text-[#4B5563] dark:text-[#B4BAC4] hover:text-[#111318] dark:hover:text-[#F8FAFC] hover:bg-black/[0.05] dark:hover:bg-white/[0.08]"
              }`}
            >
              {copied ? (
                <Check className="w-[15px] h-[15px]" strokeWidth={2.2} />
              ) : (
                <Copy className="w-[14px] h-[14px]" strokeWidth={1.85} />
              )}
            </button>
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
