import { useEffect, useState } from "react";
import {
  Check,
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
import { AntigravityMark } from "./AntigravityMark";
import { MarkdownMessage } from "./MarkdownMessage";
import { ThinkingPanel } from "./ThinkingPanel";
import { stripMarkdownForSpeech } from "../lib/termuxBridge";

interface MessageItemProps {
  message: ChatMessage;
  isLastAssistant: boolean;
  isGenerating: boolean;
  bridgeConfig: TermuxBridgeConfig;
  bridgeConnected: boolean;
  onCopyText: (text: string) => void;
  onRegenerate: (messageId: string) => void;
  onModify: (messageId: string, modifier: ResponseModifier) => void;
  onEditUserMessage: (messageId: string, newText: string) => void;
  onOpenBridge: () => void;
}

const MODIFIERS: Array<{ id: ResponseModifier; label: string }> = [
  { id: "shorter", label: "Shorter" },
  { id: "longer", label: "Longer" },
  { id: "simpler", label: "Simpler" },
  { id: "technical", label: "More technical" },
];

export function MessageItem({
  message,
  isLastAssistant,
  isGenerating,
  bridgeConfig,
  bridgeConnected,
  onCopyText,
  onRegenerate,
  onModify,
  onEditUserMessage,
  onOpenBridge,
}: MessageItemProps) {
  const [copied, setCopied] = useState(false);
  const [showModifyMenu, setShowModifyMenu] = useState(false);
  const [editing, setEditing] = useState(false);
  const [editDraft, setEditDraft] = useState(message.text);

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

  const handleCopy = () => {
    onCopyText(message.text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  const handleToggleSpeech = () => {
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
  };

  const handleSaveEdit = () => {
    const trimmed = editDraft.trim();
    if (!trimmed) return;
    setEditing(false);
    onEditUserMessage(message.id, trimmed);
  };

  if (message.role === "user") {
    return (
      <div className="flex flex-col items-end gap-2 py-2">
        {message.attachments && message.attachments.length > 0 && (
          <div className="flex flex-wrap justify-end gap-2 max-w-[88%]">
            {message.attachments.map((att) =>
              att.kind === "image" && att.previewUrl ? (
                <img
                  key={att.id}
                  src={att.previewUrl}
                  alt={att.name}
                  referrerPolicy="no-referrer"
                  className="w-36 h-36 object-cover rounded-2xl border border-black/[0.08] dark:border-white/[0.1]"
                />
              ) : (
                <div
                  key={att.id}
                  className="flex items-center gap-2 px-3 py-2 rounded-2xl bg-[#F3F5F8] dark:bg-[#1A1D24] border border-black/[0.06] dark:border-white/[0.08] text-xs text-[#3C4043] dark:text-[#C4C7C5]"
                >
                  <FileText className="w-4 h-4 shrink-0 text-[#1A73E8] dark:text-[#7CACF8]" />
                  <span className="truncate max-w-[180px] font-mono">{att.name}</span>
                </div>
              )
            )}
          </div>
        )}

        {editing ? (
          <div className="w-full max-w-[92%] sm:max-w-[82%] rounded-2xl bg-[#F3F5F8] dark:bg-[#1B1E25] border border-[#1A73E8]/40 dark:border-[#4C8DF6]/40 p-3">
            <textarea
              value={editDraft}
              onChange={(e) => setEditDraft(e.target.value)}
              rows={3}
              className="w-full bg-transparent text-[15px] leading-relaxed text-[#111318] dark:text-[#E8EAED] focus:outline-none resize-none"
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
                className="min-h-[40px] px-4 rounded-xl text-sm font-medium bg-[#1A73E8] dark:bg-[#4C8DF6] text-white dark:text-[#0B0D11] hover:opacity-90 cursor-pointer"
              >
                Update
              </button>
            </div>
          </div>
        ) : (
          <div className="group flex items-start justify-end gap-1.5 max-w-[88%] sm:max-w-[78%]">
            {!isGenerating && (
              <button
                type="button"
                onClick={() => {
                  setEditDraft(message.text);
                  setEditing(true);
                }}
                aria-label="Edit prompt"
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-full text-[#5F6368] dark:text-[#9AA0A6] opacity-70 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100 hover:bg-black/[0.05] dark:hover:bg-white/[0.06] transition-opacity cursor-pointer"
              >
                <Pencil className="w-4 h-4" />
              </button>
            )}
            <div className="px-4 py-3 rounded-3xl rounded-br-lg bg-[#EFF3F8] dark:bg-[#1E2129] text-[#111318] dark:text-[#E8EAED] text-[15.5px] leading-relaxed whitespace-pre-wrap break-words">
              {message.text}
            </div>
          </div>
        )}
      </div>
    );
  }

  const hasSources = Boolean(message.sources && message.sources.length > 0);
  const hasAnswerText = Boolean(message.text && message.text.length > 0);

  return (
    <div className="py-3">
      <div className="flex items-start gap-3">
        <div className="mt-0.5 w-7 h-7 rounded-full flex items-center justify-center shrink-0 bg-[#1A73E8]/10 dark:bg-[#4C8DF6]/15 text-[#1A73E8] dark:text-[#7CACF8]">
          <AntigravityMark className="w-4 h-4" />
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 text-xs text-[#5F6368] dark:text-[#9AA0A6] mb-1.5">
            <span className="font-display font-semibold text-[#111318] dark:text-[#E8EAED]">
              Antigravity CLI
            </span>
            {message.statusNote && (
              <>
                <span aria-hidden="true">·</span>
                <span className="truncate font-mono">{message.statusNote}</span>
              </>
            )}
          </div>

          <ThinkingPanel
            steps={message.thinkingSteps}
            thought={message.thought}
            startedAt={message.thinkingStartedAt}
            endedAt={message.thinkingEndedAt}
            isStreaming={message.isStreaming}
            hasAnswerText={hasAnswerText}
          />

          {message.error ? (
            <div className="p-3.5 rounded-2xl bg-rose-500/[0.08] border border-rose-500/25 text-sm text-rose-700 dark:text-rose-300 space-y-2.5">
              <p>{message.error}</p>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => onRegenerate(message.id)}
                  className="min-h-[38px] px-3.5 rounded-xl bg-rose-600/15 hover:bg-rose-600/25 text-xs font-medium text-rose-700 dark:text-rose-200 transition-colors cursor-pointer"
                >
                  Retry
                </button>
                <button
                  type="button"
                  onClick={onOpenBridge}
                  className="min-h-[38px] px-3.5 rounded-xl bg-black/[0.06] dark:bg-white/[0.08] hover:bg-black/[0.1] dark:hover:bg-white/[0.12] text-xs font-medium text-[#111318] dark:text-[#E8EAED] transition-colors cursor-pointer"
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
            />
          ) : null}

          {hasSources && (
            <div className="mt-4 pt-3 border-t border-black/[0.06] dark:border-white/[0.07]">
              <div className="flex items-center gap-1.5 text-xs font-medium text-[#5F6368] dark:text-[#9AA0A6] mb-2">
                <Globe className="w-3.5 h-3.5" />
                <span>Sources</span>
              </div>
              <div className="flex flex-wrap gap-x-4 gap-y-1.5">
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
            <div className="mt-2.5 flex flex-wrap items-center gap-0.5 relative">
              <button
                type="button"
                onClick={handleToggleSpeech}
                aria-label={isSpeaking ? "Stop reading" : "Listen"}
                className={`min-h-[44px] min-w-[44px] px-2.5 inline-flex items-center justify-center gap-1.5 rounded-full text-xs font-medium transition-colors cursor-pointer ${
                  isSpeaking
                    ? "text-[#1A73E8] dark:text-[#7CACF8] bg-[#1A73E8]/10 dark:bg-[#4C8DF6]/15"
                    : "text-[#5F6368] dark:text-[#9AA0A6] hover:text-[#111318] dark:hover:text-[#E8EAED] hover:bg-black/[0.05] dark:hover:bg-white/[0.06]"
                }`}
              >
                {isSpeaking ? (
                  <Square className="w-3.5 h-3.5 fill-current" />
                ) : (
                  <Volume2 className="w-4 h-4" />
                )}
                <span className="hidden sm:inline">
                  {isSpeaking ? "Stop" : "Listen"}
                </span>
              </button>

              <button
                type="button"
                onClick={handleCopy}
                aria-label="Copy response"
                className="min-h-[44px] min-w-[44px] px-2.5 inline-flex items-center justify-center gap-1.5 rounded-full text-xs font-medium text-[#5F6368] dark:text-[#9AA0A6] hover:text-[#111318] dark:hover:text-[#E8EAED] hover:bg-black/[0.05] dark:hover:bg-white/[0.06] transition-colors cursor-pointer"
              >
                {copied ? (
                  <Check className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                ) : (
                  <Copy className="w-4 h-4" />
                )}
                <span className="hidden sm:inline">
                  {copied ? "Copied" : "Copy"}
                </span>
              </button>

              {isLastAssistant && !isGenerating && (
                <>
                  <button
                    type="button"
                    onClick={() => onRegenerate(message.id)}
                    aria-label="Regenerate response"
                    className="min-h-[44px] min-w-[44px] px-2.5 inline-flex items-center justify-center gap-1.5 rounded-full text-xs font-medium text-[#5F6368] dark:text-[#9AA0A6] hover:text-[#111318] dark:hover:text-[#E8EAED] hover:bg-black/[0.05] dark:hover:bg-white/[0.06] transition-colors cursor-pointer"
                  >
                    <RefreshCw className="w-4 h-4" />
                    <span className="hidden sm:inline">Retry</span>
                  </button>

                  <div className="relative">
                    <button
                      type="button"
                      onClick={() => setShowModifyMenu((v) => !v)}
                      aria-label="Modify response"
                      className="min-h-[44px] min-w-[44px] px-2.5 inline-flex items-center justify-center gap-1.5 rounded-full text-xs font-medium text-[#5F6368] dark:text-[#9AA0A6] hover:text-[#111318] dark:hover:text-[#E8EAED] hover:bg-black/[0.05] dark:hover:bg-white/[0.06] transition-colors cursor-pointer"
                    >
                      <SlidersHorizontal className="w-4 h-4" />
                      <span className="hidden sm:inline">Modify</span>
                    </button>

                    {showModifyMenu && (
                      <>
                        <div
                          className="fixed inset-0 z-20"
                          onClick={() => setShowModifyMenu(false)}
                        />
                        <div className="absolute left-0 bottom-12 z-30 w-44 py-1.5 rounded-2xl bg-white dark:bg-[#1E2128] border border-black/[0.09] dark:border-white/[0.1] shadow-xl">
                          {MODIFIERS.map((mod) => (
                            <button
                              key={mod.id}
                              type="button"
                              onClick={() => {
                                setShowModifyMenu(false);
                                onModify(message.id, mod.id);
                              }}
                              className="w-full min-h-[42px] px-4 text-left text-sm text-[#111318] dark:text-[#E8EAED] hover:bg-black/[0.05] dark:hover:bg-white/[0.06] transition-colors cursor-pointer"
                            >
                              {mod.label}
                            </button>
                          ))}
                        </div>
                      </>
                    )}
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
    </div>
  );
}
