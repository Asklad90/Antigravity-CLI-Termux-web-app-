import { memo, useEffect, useRef, useState } from "react";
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

interface StepColorScheme {
  verbClass: string;
  targetClass: string;
  dotClass: string;
  checkClass: string;
}

function getStepColorScheme(step: ThinkingStep): StepColorScheme {
  const tool = (step.tool || "").toLowerCase();
  const label = step.label.toLowerCase();

  if (step.status === "error") {
    return {
      verbClass: "text-rose-600 dark:text-rose-400",
      targetClass: "text-rose-500/85 dark:text-rose-300/85",
      dotClass: "bg-rose-500",
      checkClass: "text-rose-500 dark:text-rose-400",
    };
  }

  // Shell / terminal commands -> emerald/green + amber target
  if (
    tool.includes("run") ||
    tool.includes("exec") ||
    tool.includes("shell") ||
    tool.includes("bash") ||
    tool.includes("cmd") ||
    /^(running|ran|executing|executed|building|built|testing|tested|installing|installed)\b/.test(label)
  ) {
    return {
      verbClass: "text-emerald-600 dark:text-[#4ADE80]",
      targetClass: "text-amber-700 dark:text-[#FBBF24]",
      dotClass: "bg-emerald-500 dark:bg-[#4ADE80]",
      checkClass: "text-emerald-600 dark:text-[#4ADE80]",
    };
  }

  // Edit / write / patch -> violet/magenta + cyan path
  if (
    tool.includes("edit") ||
    tool.includes("write") ||
    tool.includes("patch") ||
    /^(updating|updated|editing|edited|writing|wrote|creating|created|patching)\b/.test(label)
  ) {
    return {
      verbClass: "text-fuchsia-600 dark:text-[#E879F9]",
      targetClass: "text-sky-700 dark:text-[#38BDF8]",
      dotClass: "bg-fuchsia-500 dark:bg-[#E879F9]",
      checkClass: "text-emerald-600 dark:text-[#4ADE80]",
    };
  }

  // Read / inspect / list -> cyan/blue + sky path
  if (
    tool.includes("read") ||
    tool.includes("list") ||
    tool.includes("glob") ||
    tool.includes("cat") ||
    /^(reading|read|listing|listed|inspecting|inspected|scanning|scanned)\b/.test(label)
  ) {
    return {
      verbClass: "text-cyan-700 dark:text-[#22D3EE]",
      targetClass: "text-indigo-600 dark:text-[#93C5FD]",
      dotClass: "bg-cyan-500 dark:bg-[#22D3EE]",
      checkClass: "text-emerald-600 dark:text-[#4ADE80]",
    };
  }

  // Search / grep / fetch / web -> amber/yellow + violet query
  if (
    tool.includes("search") ||
    tool.includes("grep") ||
    tool.includes("find") ||
    tool.includes("fetch") ||
    tool.includes("web") ||
    /^(searching|searched|finding|found|fetching|fetched|querying|looking up)\b/.test(label)
  ) {
    return {
      verbClass: "text-amber-600 dark:text-[#FACC15]",
      targetClass: "text-violet-600 dark:text-[#C084FC]",
      dotClass: "bg-amber-500 dark:bg-[#FACC15]",
      checkClass: "text-emerald-600 dark:text-[#4ADE80]",
    };
  }

  // Default coding accent (Termux indigo/cyan)
  return {
    verbClass: "text-sky-600 dark:text-[#60A5FA]",
    targetClass: "text-teal-700 dark:text-[#5EEAD4]",
    dotClass: "bg-sky-500 dark:bg-[#60A5FA]",
    checkClass: "text-emerald-600 dark:text-[#4ADE80]",
  };
}

function renderColoredStepLabel(step: ThinkingStep, scheme: StepColorScheme) {
  const label = step.label;
  // Split trailing parenthetical metadata e.g. "(142 lines)" or "(exit 0)"
  const parenMatch = label.match(/^(.*?)(\s*\([^)]+\))$/);
  const mainPart = parenMatch ? parenMatch[1] : label;
  const metaPart = parenMatch ? parenMatch[2] : "";

  // Split leading action verb from target (file path, command, query)
  const verbMatch = mainPart.match(/^([A-Za-z]+(?:\s+up|\s+git)?)\s+(.+)$/);

  if (!verbMatch) {
    return (
      <>
        <span className={`${scheme.verbClass} font-medium`}>{mainPart}</span>
        {metaPart && (
          <span className="text-[#6B7280] dark:text-[#7F8794]">{metaPart}</span>
        )}
      </>
    );
  }

  const [, verb, target] = verbMatch;
  return (
    <>
      <span className={`${scheme.verbClass} font-medium`}>{verb}</span>{" "}
      <span className={scheme.targetClass}>{target}</span>
      {metaPart && (
        <span className="text-[#6B7280] dark:text-[#7F8794]">{metaPart}</span>
      )}
    </>
  );
}

const COLLAPSE_THRESHOLD = 4;

export const ThinkingPanel = memo(function ThinkingPanel({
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
  const [showAllSteps, setShowAllSteps] = useState<boolean>(false);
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
      setShowAllSteps(false);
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
  const latestScheme = latestStep ? getStepColorScheme(latestStep) : null;

  const hiddenStepCount =
    !showAllSteps && steps.length > COLLAPSE_THRESHOLD
      ? steps.length - COLLAPSE_THRESHOLD
      : 0;
  const visibleSteps =
    hiddenStepCount > 0 ? steps.slice(-COLLAPSE_THRESHOLD) : steps;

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
        {isThinkingActive && !expanded && latestStep && latestScheme && (
          <motion.span
            key={latestStep.id + latestStep.label}
            initial={{ opacity: 0, x: -3 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            className="truncate font-mono text-[11.5px] max-w-[210px] sm:max-w-[320px]"
          >
            <span className="text-[#9CA3AF] dark:text-[#636B78] mr-1">·</span>
            {renderColoredStepLabel(latestStep, latestScheme)}
          </motion.span>
        )}

        {!isThinkingActive && (
          <>
            <span aria-hidden="true" className="text-[#9CA3AF] dark:text-[#636B78] shrink-0">
              ·
            </span>
            <span className="tabular-nums font-mono text-[#868E96] dark:text-[#78808C] shrink-0">
              {durationLabel}
            </span>
            {steps.length > 0 && (
              <>
                <span aria-hidden="true" className="text-[#9CA3AF] dark:text-[#636B78] shrink-0">
                  ·
                </span>
                <span className="tabular-nums font-mono text-emerald-600/85 dark:text-[#4ADE80]/85 shrink-0">
                  {steps.length} {steps.length === 1 ? "step" : "steps"}
                </span>
              </>
            )}
          </>
        )}

        {isThinkingActive && elapsedMs >= 1000 && (
          <span className="tabular-nums font-mono text-[11px] text-amber-600/85 dark:text-[#FBBF24]/85 shrink-0">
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
                <div className="border-l border-black/[0.08] dark:border-white/[0.1] pl-3">
                  {steps.length > COLLAPSE_THRESHOLD && (
                    <button
                      type="button"
                      onClick={() => setShowAllSteps((v) => !v)}
                      className="mb-1.5 inline-flex items-center gap-1.5 px-2 py-0.5 -ml-1 rounded-full bg-black/[0.045] dark:bg-white/[0.07] hover:bg-black/[0.08] dark:hover:bg-white/[0.12] text-[11px] font-mono text-[#5F6368] dark:text-[#9AA0A6] hover:text-[#111318] dark:hover:text-[#E8EAED] transition-colors cursor-pointer"
                    >
                      <ChevronDown
                        className={`w-3 h-3 transition-transform duration-150 ${
                          showAllSteps ? "rotate-180" : "-rotate-90"
                        }`}
                      />
                      <span>
                        {showAllSteps
                          ? `Hide earlier steps (${steps.length - COLLAPSE_THRESHOLD})`
                          : `+${hiddenStepCount} earlier ${
                              hiddenStepCount === 1 ? "step" : "steps"
                            }`}
                      </span>
                    </button>
                  )}

                  <ol
                    aria-label="Thinking steps"
                    className={`flex flex-col space-y-1 ${
                      showAllSteps
                        ? "max-h-56 overflow-y-auto chat-scroll pr-1"
                        : ""
                    }`}
                  >
                    {visibleSteps.map((step) => {
                      const isDone = step.status === "done";
                      const isError = step.status === "error";
                      const scheme = getStepColorScheme(step);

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
                                  className={`w-3 h-3 ${scheme.checkClass}`}
                                  strokeWidth={2.3}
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
                                className={`w-[5px] h-[5px] rounded-full ${scheme.dotClass} animate-pulse`}
                                aria-label="In progress"
                              />
                            )}
                          </span>

                          <span
                            className={`min-w-0 flex-1 font-mono text-[11.5px] leading-[18px] tabular-nums truncate ${
                              isDone ? "opacity-80" : "opacity-100"
                            }`}
                            title={step.label}
                          >
                            {renderColoredStepLabel(step, scheme)}
                          </span>
                        </motion.li>
                      );
                    })}
                  </ol>
                </div>
              )}

              {hasThoughtText && (
                <div
                  className={`${
                    steps.length > 0 ? "mt-2" : "mt-0.5"
                  } pl-3 border-l border-black/[0.08] dark:border-white/[0.1] font-mono text-[11.5px] leading-relaxed text-[#6B7280] dark:text-[#8E95A2] whitespace-pre-wrap break-words max-h-48 overflow-y-auto chat-scroll select-text`}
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
});
