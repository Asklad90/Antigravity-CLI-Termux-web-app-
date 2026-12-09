import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Check, ChevronDown, X } from "lucide-react";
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

  // Start expanded while actively thinking, auto-collapse once answer text streams in
  const [expanded, setExpanded] = useState<boolean>(() => isThinkingActive);
  const [now, setNow] = useState<number>(() => Date.now());
  const prevHasAnswerRef = useRef<boolean>(hasAnswerText);

  useEffect(() => {
    if (!isThinkingActive || !startedAt) return;
    setNow(Date.now());
    const id = window.setInterval(() => {
      setNow(Date.now());
    }, 250);
    return () => window.clearInterval(id);
  }, [isThinkingActive, startedAt]);

  useEffect(() => {
    const justStartedAnswering = !prevHasAnswerRef.current && hasAnswerText;
    prevHasAnswerRef.current = hasAnswerText;
    if (justStartedAnswering) {
      setExpanded(false);
    }
  }, [hasAnswerText]);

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
  const activeStep = [...steps].reverse().find((s) => s.status === "running");
  const latestStep = activeStep || steps[steps.length - 1];

  return (
    <div className="mb-1.5 select-none">
      <button
        type="button"
        disabled={!canToggle}
        onClick={() => {
          if (canToggle) setExpanded((prev) => !prev);
        }}
        aria-expanded={canToggle ? expanded : undefined}
        className={`max-w-full min-h-[28px] py-0.5 px-1.5 -ml-1.5 rounded-lg inline-flex items-center gap-2 text-xs leading-5 text-[#6B7280] dark:text-[#8E95A2] transition-all duration-150 ${
          canToggle
            ? "hover:text-[#374151] dark:hover:text-[#C5CBD3] hover:bg-black/[0.03] dark:hover:bg-white/[0.04] active:scale-[0.98] cursor-pointer"
            : "cursor-default"
        }`}
      >
        <span
          aria-hidden="true"
          className={`inline-flex items-center justify-center shrink-0 transition-opacity duration-200 ${
            isThinkingActive
              ? "text-[#111318] dark:text-[#EDEDED]"
              : "text-[#6B7280] dark:text-[#8E95A2] opacity-75"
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

        <span
          className={`font-medium shrink-0 ${
            isThinkingActive ? "thinking-shimmer" : ""
          }`}
        >
          {isThinkingActive ? "Thinking..." : "Thought"}
        </span>

        {/* Inline minimal preview of active action when collapsed or thinking */}
        {isThinkingActive && !expanded && latestStep && (
          <motion.span
            key={latestStep.id + latestStep.label}
            initial={{ opacity: 0, x: -3 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            className="truncate text-[11.5px] text-[#868E96] dark:text-[#7A828F] max-w-[200px] sm:max-w-[300px]"
          >
            · {latestStep.label}
          </motion.span>
        )}

        {!isThinkingActive && (
          <>
            <span aria-hidden="true" className="text-[#9CA3AF] dark:text-[#636B78] shrink-0">
              ·
            </span>
            <span className="tabular-nums text-[#868E96] dark:text-[#78808C] shrink-0">
              {durationLabel}
            </span>
            {steps.length > 0 && (
              <>
                <span aria-hidden="true" className="text-[#9CA3AF] dark:text-[#636B78] shrink-0">
                  ·
                </span>
                <span className="tabular-nums text-[#868E96] dark:text-[#78808C] shrink-0">
                  {steps.length} {steps.length === 1 ? "step" : "steps"}
                </span>
              </>
            )}
          </>
        )}

        {isThinkingActive && elapsedMs >= 1000 && (
          <span className="tabular-nums text-[11px] text-[#9CA3AF] dark:text-[#6B7280] shrink-0">
            {durationLabel}
          </span>
        )}

        {canToggle && (
          <motion.span
            aria-hidden="true"
            animate={{ rotate: expanded ? 0 : -90 }}
            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            className="text-[#9CA3AF] dark:text-[#6B7280] inline-flex items-center shrink-0"
          >
            <ChevronDown className="w-3.5 h-3.5" />
          </motion.span>
        )}
      </button>

      <AnimatePresence initial={false}>
        {expanded && hasExpandableDetails && (
          <motion.div
            key="thinking-body"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
            className="overflow-hidden"
          >
            <div className="pt-1 pb-1 pl-[7px]">
              {steps.length > 0 && (
                <ol
                  aria-label="Thinking steps"
                  className="flex flex-col border-l border-black/[0.08] dark:border-white/[0.1] pl-3 space-y-1"
                >
                  {steps.map((step) => {
                    const isDone = step.status === "done";
                    const isError = step.status === "error";

                    return (
                      <motion.li
                        key={step.id}
                        layout="position"
                        initial={{ opacity: 0, y: 4 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                        className="flex items-center gap-2 min-w-0"
                      >
                        <span className="w-3 h-3 flex items-center justify-center shrink-0">
                          {isDone ? (
                            <motion.span
                              initial={{ scale: 0.5, opacity: 0 }}
                              animate={{ scale: 1, opacity: 1 }}
                              transition={{ type: "spring", stiffness: 500, damping: 28 }}
                              className="inline-flex"
                            >
                              <Check
                                className="w-3 h-3 text-[#6B7280] dark:text-[#8E95A2]"
                                strokeWidth={2.2}
                                aria-label="Completed"
                              />
                            </motion.span>
                          ) : isError ? (
                            <X
                              className="w-3 h-3 text-rose-500/85 dark:text-rose-400/85"
                              strokeWidth={2.2}
                              aria-label="Failed"
                            />
                          ) : (
                            <span
                              className="w-[5px] h-[5px] rounded-full bg-[#1A73E8] dark:bg-[#7CACF8] animate-pulse"
                              aria-label="In progress"
                            />
                          )}
                        </span>

                        <span
                          className={`min-w-0 flex-1 text-[12px] leading-[18px] tabular-nums truncate ${
                            isError
                              ? "text-rose-600/85 dark:text-rose-400/85"
                              : isDone
                                ? "text-[#6B7280] dark:text-[#8E95A2]"
                                : "text-[#374151] dark:text-[#D1D5DB] font-medium"
                          }`}
                          title={step.label}
                        >
                          {step.label}
                        </span>
                      </motion.li>
                    );
                  })}
                </ol>
              )}

              {hasThoughtText && (
                <div
                  className={`${
                    steps.length > 0 ? "mt-2" : "mt-0.5"
                  } pl-3 border-l border-black/[0.08] dark:border-white/[0.1] text-[12px] leading-relaxed text-[#6B7280] dark:text-[#8E95A2] whitespace-pre-wrap break-words max-h-48 overflow-y-auto chat-scroll select-text`}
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
