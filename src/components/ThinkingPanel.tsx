import { memo, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Check, ChevronDown, X } from "lucide-react";
import type { ThinkingStep } from "../types";
import { compactDisplayPath, formatElapsedDuration } from "../lib/thinkingSteps";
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

type StepAccent = "teal" | "green" | "blue" | "rose";

interface ParsedStepDisplay {
  verb: string;
  detail: string;
  accent: StepAccent;
  fullDetail?: string;
  output?: string;
}

const ACCENT_STYLES: Record<
  StepAccent,
  { verb: string; dot: string; check: string }
> = {
  teal: {
    verb: "text-teal-600 dark:text-teal-400",
    dot: "bg-teal-500 dark:bg-teal-400",
    check: "text-emerald-600 dark:text-emerald-400",
  },
  green: {
    verb: "text-emerald-600 dark:text-emerald-400",
    dot: "bg-emerald-500 dark:bg-emerald-400",
    check: "text-emerald-600 dark:text-emerald-400",
  },
  blue: {
    verb: "text-blue-600 dark:text-sky-400",
    dot: "bg-blue-500 dark:bg-sky-400",
    check: "text-emerald-600 dark:text-emerald-400",
  },
  rose: {
    verb: "text-rose-600 dark:text-rose-400",
    dot: "bg-rose-500 dark:bg-rose-400",
    check: "text-rose-500 dark:text-rose-400",
  },
};

function readMetaString(
  meta: Record<string, unknown> | undefined,
  keys: string[]
): string | undefined {
  if (!meta) return undefined;
  for (const key of keys) {
    const val = meta[key];
    if (typeof val === "string" && val.trim()) {
      return val.trim();
    }
  }
  return undefined;
}

function cleanOneLine(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function parseStepDisplay(step: ThinkingStep): ParsedStepDisplay {
  const tool = (step.tool || "").toLowerCase();
  const label = (step.label || "").trim();
  const isError = step.status === "error";
  const isRunning = step.status === "running";

  const commandMeta = readMetaString(step.meta, ["command", "cmd", "CommandLine"]);
  const pathMeta = readMetaString(step.meta, [
    "path",
    "file",
    "filePath",
    "TargetFile",
    "Path",
    "AbsolutePath",
    "DirectoryPath",
    "SearchPath",
  ]);
  const queryMeta = readMetaString(step.meta, [
    "query",
    "pattern",
    "url",
    "Query",
    "Pattern",
    "Url",
  ]);
  const outputMeta = readMetaString(step.meta, [
    "output",
    "stdout",
    "result",
    "stderr",
  ]);

  // Shell / command execution -> Green ("Ran" / "Run")
  if (
    tool.includes("run") ||
    tool.includes("exec") ||
    tool.includes("shell") ||
    tool.includes("bash") ||
    tool.includes("terminal") ||
    tool.includes("cmd")
  ) {
    const detail = commandMeta
      ? cleanOneLine(commandMeta)
      : label.replace(/^(running|ran|run|executing|executed)\s+/i, "").replace(/(\.\.\.|…)+$/, "");
    return {
      verb: isRunning ? "Run" : "Ran",
      detail: detail || "command",
      accent: isError ? "rose" : "green",
      fullDetail: commandMeta || detail,
      output: outputMeta,
    };
  }

  // File edit / write / patch -> Blue ("Update")
  if (
    tool.includes("edit") ||
    tool.includes("write") ||
    tool.includes("patch") ||
    tool.includes("replace")
  ) {
    const displayPath = pathMeta ? compactDisplayPath(pathMeta) : "";
    const detail =
      displayPath ||
      label.replace(/^(updating|updated|update|editing|edited|writing|wrote|creating|created)\s+/i, "").replace(/(\.\.\.|…)+$/, "");
    return {
      verb: "Update",
      detail: detail || "file",
      accent: isError ? "rose" : "blue",
      fullDetail: pathMeta || detail,
      output: outputMeta,
    };
  }

  // Read / inspect / list -> Teal ("Read" / "List")
  if (
    tool.includes("read") ||
    tool.includes("view") ||
    tool.includes("cat") ||
    tool.includes("list") ||
    tool.includes("glob")
  ) {
    const isList = tool.includes("list") || tool.includes("glob");
    const displayPath = pathMeta ? compactDisplayPath(pathMeta) : "";
    const detail =
      displayPath ||
      label.replace(/^(reading|read|listing|listed|list|inspecting|inspected|scanning|scanned)\s+/i, "").replace(/(\.\.\.|…)+$/, "");
    return {
      verb: isList ? "List" : "Read",
      detail: detail || (isList ? "files" : "file"),
      accent: isError ? "rose" : "teal",
      fullDetail: pathMeta || detail,
      output: outputMeta,
    };
  }

  // Search / grep / find / fetch -> Teal ("Search" / "Fetch")
  if (
    tool.includes("search") ||
    tool.includes("grep") ||
    tool.includes("find") ||
    tool.includes("fetch") ||
    tool.includes("web") ||
    tool.includes("http")
  ) {
    const isFetch = tool.includes("fetch") || tool.includes("http");
    const detail =
      queryMeta ||
      (pathMeta ? compactDisplayPath(pathMeta) : "") ||
      label.replace(/^(searching|searched|search|finding|found|fetching|fetched|fetch|querying)\s+/i, "").replace(/(\.\.\.|…)+$/, "");
    return {
      verb: isFetch ? "Fetch" : "Search",
      detail: detail || (isFetch ? "url" : "workspace"),
      accent: isError ? "rose" : "teal",
      fullDetail: queryMeta || pathMeta || detail,
      output: outputMeta,
    };
  }

  // Fallback: split action verb and monospace target from label
  const stripped = label.replace(/(\.\.\.|…)+$/, "").trim();
  const match = stripped.match(/^([A-Za-z]+)\s+(.+)$/);
  if (match) {
    const rawVerb = match[1];
    const rest = match[2];
    const lowerVerb = rawVerb.toLowerCase();

    let accent: StepAccent = "blue";
    let normalizedVerb = rawVerb;

    if (/^(read|reading|list|listed|listing|search|searched|searching|find|found|fetch|fetched|fetching|inspect|inspecting)$/.test(lowerVerb)) {
      accent = "teal";
      if (lowerVerb === "reading") normalizedVerb = "Read";
      else if (lowerVerb === "listing" || lowerVerb === "listed") normalizedVerb = "List";
      else if (lowerVerb === "searching" || lowerVerb === "searched") normalizedVerb = "Search";
      else if (lowerVerb === "fetching" || lowerVerb === "fetched") normalizedVerb = "Fetch";
    } else if (/^(run|ran|running|exec|executed|executing|build|built|building|test|tested|testing|install|installed|installing|start|started|starting)$/.test(lowerVerb)) {
      accent = "green";
      if (lowerVerb === "running" && !isRunning) normalizedVerb = "Ran";
    } else if (/^(update|updated|updating|edit|edited|editing|write|wrote|writing|create|created|creating|patch|patched|patching)$/.test(lowerVerb)) {
      accent = "blue";
      if (lowerVerb === "updating" || lowerVerb === "updated") normalizedVerb = "Update";
    }

    return {
      verb: normalizedVerb,
      detail: compactDisplayPath(rest),
      accent: isError ? "rose" : accent,
      fullDetail: rest,
      output: outputMeta,
    };
  }

  return {
    verb: stripped || (tool ? tool : "Step"),
    detail: commandMeta || (pathMeta ? compactDisplayPath(pathMeta) : queryMeta || ""),
    accent: isError ? "rose" : "teal",
    fullDetail: commandMeta || pathMeta || queryMeta,
    output: outputMeta,
  };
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

  // Expanded while actively thinking; auto-collapses once answer text begins streaming
  const [expanded, setExpanded] = useState<boolean>(() => isThinkingActive);
  const [showAllSteps, setShowAllSteps] = useState<boolean>(false);
  const [inspectedStepId, setInspectedStepId] = useState<string | null>(null);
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
      setInspectedStepId(null);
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

  const hiddenStepCount =
    !showAllSteps && steps.length > COLLAPSE_THRESHOLD
      ? steps.length - COLLAPSE_THRESHOLD
      : 0;
  const visibleSteps =
    hiddenStepCount > 0 ? steps.slice(-COLLAPSE_THRESHOLD) : steps;

  return (
    <div className="mb-2.5 select-none">
      {/* Collapsible "Thinking… [duration]" header row */}
      <button
        type="button"
        disabled={!canToggle}
        onClick={() => {
          if (canToggle) setExpanded((prev) => !prev);
        }}
        aria-expanded={canToggle ? expanded : undefined}
        className={`max-w-full min-h-[30px] py-1 px-1.5 -ml-1.5 rounded-lg inline-flex items-center gap-1.5 text-[13px] leading-5 text-[#6B7280] dark:text-[#8E95A2] transition-colors duration-150 ${
          canToggle
            ? "hover:text-[#1F2329] dark:hover:text-[#D1D5DB] hover:bg-black/[0.035] dark:hover:bg-white/[0.045] active:scale-[0.99] cursor-pointer"
            : "cursor-default"
        }`}
      >
        <span
          aria-hidden="true"
          className={`inline-flex items-center justify-center shrink-0 transition-opacity duration-200 ${
            isThinkingActive
              ? "text-[#111318] dark:text-[#EDEDED]"
              : "text-[#6B7280] dark:text-[#8E95A2] opacity-70"
          }`}
        >
          <ThinkingOrb
            {...({
              state: orb.state,
              variant: orb.variant,
            } as OrbLook)}
            size={14}
            paused={!isThinkingActive}
          />
        </span>

        <span
          className={`font-medium shrink-0 ${
            isThinkingActive ? "thinking-shimmer" : ""
          }`}
        >
          Thinking…
        </span>

        {startedAt !== undefined && (
          <span className="tabular-nums font-mono text-[12px] text-[#7D8590] dark:text-[#7D8592] shrink-0">
            {durationLabel}
          </span>
        )}

        {canToggle && (
          <motion.span
            aria-hidden="true"
            animate={{ rotate: expanded ? 0 : -90 }}
            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            className="text-[#8E95A2] dark:text-[#6E7684] inline-flex items-center shrink-0 ml-0.5"
          >
            <ChevronDown className="w-3.5 h-3.5" strokeWidth={2} />
          </motion.span>
        )}
      </button>

      {/* Expandable agent step trace */}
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
            <div className="pt-1 pb-1.5 pl-1.5">
              {steps.length > 0 && (
                <div className="border-l border-black/[0.08] dark:border-white/[0.1] pl-3 space-y-1.5">
                  {/* "+N earlier steps" collapsed summary chip */}
                  {steps.length > COLLAPSE_THRESHOLD && (
                    <button
                      type="button"
                      onClick={() => setShowAllSteps((v) => !v)}
                      className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-black/[0.045] dark:bg-white/[0.07] border border-black/[0.06] dark:border-white/[0.08] hover:bg-black/[0.08] dark:hover:bg-white/[0.12] text-[11.5px] font-medium text-[#5F6368] dark:text-[#9CA3AF] hover:text-[#111318] dark:hover:text-[#F3F4F6] transition-colors cursor-pointer"
                    >
                      <span>
                        {showAllSteps
                          ? `Hide ${steps.length - COLLAPSE_THRESHOLD} earlier ${
                              steps.length - COLLAPSE_THRESHOLD === 1 ? "step" : "steps"
                            }`
                          : `+${hiddenStepCount} earlier ${
                              hiddenStepCount === 1 ? "step" : "steps"
                            }`}
                      </span>
                    </button>
                  )}

                  {/* Running list of individual tool calls */}
                  <ol
                    aria-label="Agent tool calls"
                    className={`flex flex-col space-y-1.5 ${
                      showAllSteps
                        ? "max-h-60 overflow-y-auto chat-scroll pr-1"
                        : ""
                    }`}
                  >
                    {visibleSteps.map((step) => {
                      const isDone = step.status === "done";
                      const isError = step.status === "error";
                      const parsed = parseStepDisplay(step);
                      const styles = ACCENT_STYLES[parsed.accent];
                      const isInspectable = Boolean(
                        parsed.output ||
                          (parsed.fullDetail && parsed.fullDetail.length > 48)
                      );
                      const isInspected = inspectedStepId === step.id;

                      return (
                        <motion.li
                          key={step.id}
                          layout="position"
                          initial={{ opacity: 0, y: 4 }}
                          animate={{ opacity: 1, y: 0 }}
                          transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                          className="min-w-0"
                        >
                          <div
                            role={isInspectable ? "button" : undefined}
                            tabIndex={isInspectable ? 0 : undefined}
                            onClick={() => {
                              if (!isInspectable) return;
                              setInspectedStepId((curr) =>
                                curr === step.id ? null : step.id
                              );
                            }}
                            onKeyDown={(e) => {
                              if (!isInspectable) return;
                              if (e.key === "Enter" || e.key === " ") {
                                e.preventDefault();
                                setInspectedStepId((curr) =>
                                  curr === step.id ? null : step.id
                                );
                              }
                            }}
                            className={`flex items-center gap-2 min-w-0 rounded-md py-0.5 ${
                              isInspectable
                                ? "cursor-pointer hover:bg-black/[0.03] dark:hover:bg-white/[0.04] px-1 -mx-1"
                                : ""
                            }`}
                            title={
                              parsed.fullDetail
                                ? `${parsed.verb} ${parsed.fullDetail}`
                                : step.label
                            }
                          >
                            {/* Completion checkmark / running dot / error X */}
                            <span className="w-3.5 h-3.5 flex items-center justify-center shrink-0">
                              {isDone ? (
                                <motion.span
                                  initial={{ scale: 0.55, opacity: 0 }}
                                  animate={{ scale: 1, opacity: 1 }}
                                  transition={{
                                    type: "spring",
                                    stiffness: 520,
                                    damping: 28,
                                  }}
                                  className="inline-flex"
                                >
                                  <Check
                                    className={`w-3.5 h-3.5 ${styles.check}`}
                                    strokeWidth={2.4}
                                    aria-label="Completed"
                                  />
                                </motion.span>
                              ) : isError ? (
                                <X
                                  className="w-3.5 h-3.5 text-rose-500 dark:text-rose-400"
                                  strokeWidth={2.3}
                                  aria-label="Failed"
                                />
                              ) : (
                                <span
                                  className={`w-1.5 h-1.5 rounded-full ${styles.dot} animate-pulse`}
                                  aria-label="In progress"
                                />
                              )}
                            </span>

                            {/* Colored action verb + truncated monospace command/file text */}
                            <span
                              className={`font-mono text-[12px] font-semibold leading-[18px] shrink-0 ${styles.verb}`}
                            >
                              {parsed.verb}
                            </span>

                            {parsed.detail && (
                              <span className="min-w-0 flex-1 font-mono text-[12px] leading-[18px] text-[#4B5563] dark:text-[#9CA3AF] truncate">
                                {parsed.detail}
                              </span>
                            )}
                          </div>

                          {/* Optional inline detail drawer when tapped */}
                          <AnimatePresence initial={false}>
                            {isInspected && (
                              <motion.div
                                initial={{ height: 0, opacity: 0 }}
                                animate={{ height: "auto", opacity: 1 }}
                                exit={{ height: 0, opacity: 0 }}
                                transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
                                className="overflow-hidden"
                              >
                                <div className="mt-1 ml-5.5 rounded-xl bg-black/[0.04] dark:bg-white/[0.045] border border-black/[0.06] dark:border-white/[0.07] px-2.5 py-2 space-y-1.5 select-text">
                                  {parsed.fullDetail && (
                                    <div className="font-mono text-[11px] leading-relaxed text-[#374151] dark:text-[#CBD2DC] break-all">
                                      {parsed.fullDetail}
                                    </div>
                                  )}
                                  {parsed.output && (
                                    <pre className="font-mono text-[11px] leading-relaxed text-[#525866] dark:text-[#9CA3AF] whitespace-pre-wrap break-words max-h-40 overflow-y-auto chat-scroll border-t border-black/[0.06] dark:border-white/[0.07] pt-1.5">
                                      {parsed.output}
                                    </pre>
                                  )}
                                </div>
                              </motion.div>
                            )}
                          </AnimatePresence>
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
