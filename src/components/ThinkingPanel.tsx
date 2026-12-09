import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Check, ChevronDown, ChevronRight, X } from "lucide-react";
import type { ThinkingStep } from "../types";
import { formatElapsedDuration } from "../lib/thinkingSteps";
import { getOrbPreset, type ThinkingOrbPresetId } from "../lib/storage";
import { ThinkingOrb, type OrbLook } from "./ui/thinking-orbs";

interface ThinkingPanelProps {
  steps?: ThinkingStep[];
  thought?: string;
  startedAt?: number;
  endedAt?: number;
  isStreaming?: boolean;
  hasAnswerText: boolean;
  orbPresetId?: ThinkingOrbPresetId;
}

export function ThinkingPanel({
  steps = [],
  thought,
  startedAt,
  endedAt,
  isStreaming = false,
  hasAnswerText,
  orbPresetId = "reasoning-twins",
}: ThinkingPanelProps) {
  const isThinkingActive = Boolean(isStreaming && !hasAnswerText);
  const hasThoughtText = Boolean(thought && thought.trim().length > 0);
  const hasExpandableDetails = steps.length > 0 || hasThoughtText;

  // Start expanded while actively thinking, collapsed for completed/persisted messages
  const [expanded, setExpanded] = useState<boolean>(() => isThinkingActive);
  const [now, setNow] = useState<number>(() => Date.now());
  const prevHasAnswerRef = useRef<boolean>(hasAnswerText);

  // Live elapsed-time ticker while thinking is active
  useEffect(() => {
    if (!isThinkingActive || !startedAt) return;
    setNow(Date.now());
    const id = window.setInterval(() => {
      setNow(Date.now());
    }, 250);
    return () => window.clearInterval(id);
  }, [isThinkingActive, startedAt]);

  // Collapse automatically the instant the final answer begins streaming
  useEffect(() => {
    const justStartedAnswering = !prevHasAnswerRef.current && hasAnswerText;
    prevHasAnswerRef.current = hasAnswerText;
    if (justStartedAnswering) {
      setExpanded(false);
    }
  }, [hasAnswerText]);

  // If streaming stops without an answer (e.g. error/abort) and there are no details, collapse cleanly
  useEffect(() => {
    if (!isStreaming && !hasExpandableDetails) {
      setExpanded(false);
    }
  }, [isStreaming, hasExpandableDetails]);

  const shouldRender = isThinkingActive || hasExpandableDetails;

  if (!shouldRender) {
    return null;
  }

  const effectiveEnd = endedAt ?? (isThinkingActive ? now : startedAt ?? now);
  const elapsedMs = startedAt ? Math.max(0, effectiveEnd - startedAt) : 0;
  const durationLabel = formatElapsedDuration(elapsedMs);

  const canToggle = hasExpandableDetails;
  const orb = getOrbPreset(orbPresetId);

  return (
    <div className="mb-1.5 select-none">
      <button
        type="button"
        disabled={!canToggle}
        onClick={() => {
          if (canToggle) setExpanded((prev) => !prev);
        }}
        aria-expanded={canToggle ? expanded : undefined}
        className={`min-h-[28px] py-0.5 px-1.5 -ml-1.5 rounded-lg inline-flex items-center gap-2 text-xs leading-5 text-[#6B7280] dark:text-[#8E95A2] transition-colors ${
          canToggle
            ? "hover:text-[#374151] dark:hover:text-[#C5CBD3] hover:bg-black/[0.03] dark:hover:bg-white/[0.04] cursor-pointer"
            : "cursor-default"
        }`}
      >
        <span
          aria-hidden="true"
          className={`inline-flex items-center justify-center shrink-0 ${
            isThinkingActive
              ? "text-[#111318] dark:text-[#E8EAED]"
              : "text-[#6B7280] dark:text-[#8E95A2] opacity-80"
          }`}
        >
          <ThinkingOrb
            {...({
              state: orb.state,
              variant: orb.variant,
            } as OrbLook)}
            size={16}
            paused={!isThinkingActive}
          />
        </span>

        <span className="font-medium">
          {isThinkingActive ? "Thinking..." : "Thought"}
        </span>

        {!isThinkingActive && (
          <>
            <span aria-hidden="true" className="text-[#9CA3AF] dark:text-[#636B78]">
              ·
            </span>
            <span className="tabular-nums text-[#868E96] dark:text-[#78808C]">
              {durationLabel}
            </span>
          </>
        )}

        {canToggle && (
          <span
            aria-hidden="true"
            className="text-[#9CA3AF] dark:text-[#6B7280] inline-flex items-center"
          >
            {expanded ? (
              <ChevronDown className="w-3.5 h-3.5" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5" />
            )}
          </span>
        )}
      </button>

      <AnimatePresence initial={false}>
        {expanded && hasExpandableDetails && (
          <motion.div
            key="thinking-body"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            className="overflow-hidden"
          >
            <div className="pt-1 pb-1.5 pl-1">
              {steps.length > 0 && (
                <ol
                  aria-label="Thinking steps"
                  className="flex flex-col"
                >
                  {steps.map((step, index) => {
                    const isLast = index === steps.length - 1;
                    const isDone = step.status === "done";
                    const isError = step.status === "error";

                    return (
                      <motion.li
                        key={step.id}
                        initial={{ opacity: 0, y: 3 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ duration: 0.16, ease: "easeOut" }}
                        className="flex items-stretch gap-2.5"
                      >
                        {/* Marker + thin vertical connector line */}
                        <div className="flex flex-col items-center w-3.5 shrink-0">
                          <div className="h-[20px] flex items-center justify-center shrink-0">
                            {isDone ? (
                              <Check
                                className="w-3 h-3 text-[#6B7280] dark:text-[#8E95A2]"
                                strokeWidth={2.1}
                                aria-label="Completed"
                              />
                            ) : isError ? (
                              <X
                                className="w-3 h-3 text-rose-500/80 dark:text-rose-400/80"
                                strokeWidth={2.1}
                                aria-label="Failed"
                              />
                            ) : (
                              <span
                                className="w-[5px] h-[5px] rounded-full bg-[#9CA3AF] dark:bg-[#737B88]"
                                aria-label="In progress"
                              />
                            )}
                          </div>
                          {!isLast && (
                            <div
                              aria-hidden="true"
                              className="w-px flex-1 min-h-[10px] bg-black/[0.1] dark:bg-white/[0.12] my-0.5"
                            />
                          )}
                        </div>

                        {/* Data-bearing step label */}
                        <div
                          className={`min-w-0 flex-1 text-[13px] leading-[20px] tabular-nums break-words ${
                            isLast ? "pb-0.5" : "pb-2"
                          } ${
                            isError
                              ? "text-rose-600/85 dark:text-rose-400/85"
                              : isDone
                                ? "text-[#6B7280] dark:text-[#8E95A2]"
                                : "text-[#4B5563] dark:text-[#AEB5C0]"
                          }`}
                        >
                          {step.label}
                        </div>
                      </motion.li>
                    );
                  })}
                </ol>
              )}

              {hasThoughtText && (
                <div
                  className={`${
                    steps.length > 0 ? "mt-2.5" : "mt-0.5"
                  } ml-[6px] pl-3.5 border-l border-black/[0.1] dark:border-white/[0.12] text-[12.5px] leading-relaxed text-[#6B7280] dark:text-[#8E95A2] whitespace-pre-wrap break-words max-h-56 overflow-y-auto chat-scroll select-text`}
                >
                  {thought}
                </div>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
