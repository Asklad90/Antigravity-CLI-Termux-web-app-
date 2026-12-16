import { memo, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  Loader2,
  Terminal,
  Wrench,
} from "lucide-react";
import type { ThinkingStep } from "../types";
import { formatElapsedDuration } from "../lib/thinkingSteps";

interface LiveToolStatusBarProps {
  steps?: ThinkingStep[];
  isGenerating: boolean;
}

function getStepStringMeta(
  step: ThinkingStep,
  keys: string[]
): string | undefined {
  if (!step.meta) return undefined;
  for (const key of keys) {
    const val = step.meta[key];
    if (typeof val === "string" && val.trim()) {
      return val.trim();
    }
  }
  return undefined;
}

function getStepTargetLine(step: ThinkingStep): string | undefined {
  const cmd = getStepStringMeta(step, ["command", "cmd", "CommandLine"]);
  if (cmd) return `$ ${cmd}`;
  const pathVal = getStepStringMeta(step, ["path", "file", "filePath", "target"]);
  if (pathVal) return pathVal;
  const query = getStepStringMeta(step, ["query", "pattern", "url"]);
  if (query) return query;
  return undefined;
}

function getStepOutput(step: ThinkingStep): string {
  const out = getStepStringMeta(step, ["output", "stdout", "result", "stderr"]);
  return out || "";
}

function getPrimaryHeadline(step: ThinkingStep): string {
  const cmd = getStepStringMeta(step, ["command", "cmd", "CommandLine"]);
  if (cmd && (!step.label || step.label.toLowerCase().startsWith("running command"))) {
    return cmd.length > 72 ? `${cmd.slice(0, 71)}…` : cmd;
  }
  return step.label || step.tool || "Running tool...";
}

export const LiveToolStatusBar = memo(function LiveToolStatusBar({
  steps,
  isGenerating,
}: LiveToolStatusBarProps) {
  const [expanded, setExpanded] = useState(false);
  const [selectedStepId, setSelectedStepId] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const outputRef = useRef<HTMLPreElement | null>(null);

  const toolSteps = useMemo(() => {
    if (!steps || steps.length === 0) return [];
    return steps.filter((s) => s.id !== "agy_boot");
  }, [steps]);

  const runningSteps = useMemo(
    () => toolSteps.filter((s) => s.status === "running"),
    [toolSteps]
  );

  // Show whenever a tool is actively running, or remain open if the user expanded it mid-run
  const shouldShow =
    runningSteps.length > 0 || (isGenerating && expanded && toolSteps.length > 0);

  // Auto-collapse cleanly once generation completely finishes and no tools are running
  useEffect(() => {
    if (!isGenerating && runningSteps.length === 0) {
      setExpanded(false);
      setSelectedStepId(null);
    }
  }, [isGenerating, runningSteps.length]);

  // Live 1s elapsed timer while a tool is running
  useEffect(() => {
    if (runningSteps.length === 0) return;
    setNowTick(Date.now());
    const id = window.setInterval(() => setNowTick(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [runningSteps.length]);

  // Active step shown in header & expanded drawer
  const activeStep = useMemo(() => {
    if (selectedStepId) {
      const found = toolSteps.find((s) => s.id === selectedStepId);
      if (found) return found;
    }
    if (runningSteps.length > 0) {
      return runningSteps[runningSteps.length - 1];
    }
    return toolSteps[toolSteps.length - 1] || null;
  }, [runningSteps, selectedStepId, toolSteps]);

  const activeOutput = activeStep ? getStepOutput(activeStep) : "";
  const activeTarget = activeStep ? getStepTargetLine(activeStep) : undefined;

  // Auto-scroll live output box to bottom as new output arrives
  useEffect(() => {
    if (!expanded || !outputRef.current) return;
    outputRef.current.scrollTop = outputRef.current.scrollHeight;
  }, [expanded, activeOutput, activeStep?.id]);

  const handleCopyOutput = async () => {
    if (!activeStep) return;
    const textToCopy = [activeTarget, activeOutput].filter(Boolean).join("\n\n");
    if (!textToCopy) return;
    try {
      await navigator.clipboard.writeText(textToCopy);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Ignore clipboard failures
    }
  };

  return (
    <AnimatePresence initial={false}>
      {shouldShow && activeStep && (
        <motion.div
          key="live-tool-status-bar"
          initial={{ opacity: 0, y: 8, scale: 0.985 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 6, scale: 0.985 }}
          transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
          className="pt-2 pb-1"
        >
          <div className="rounded-2xl lg-chip border border-black/[0.08] dark:border-white/[0.11] bg-[#F5F7FA]/90 dark:bg-[#101216]/90 overflow-hidden shadow-xs">
            {/* Compact clickable bar */}
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              aria-expanded={expanded}
              className="w-full min-h-[44px] px-3.5 py-2 flex items-center justify-between gap-2.5 text-left hover:bg-black/[0.03] dark:hover:bg-white/[0.04] transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                {activeStep.status === "running" ? (
                  <Loader2 className="w-4 h-4 shrink-0 text-[#1A73E8] dark:text-[#7CACF8] animate-spin" />
                ) : activeStep.status === "error" ? (
                  <AlertCircle className="w-4 h-4 shrink-0 text-rose-500" />
                ) : (
                  <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-500" />
                )}

                {activeStep.tool && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-black/[0.06] dark:bg-white/[0.08] text-[11px] font-mono font-medium text-[#3C4043] dark:text-[#C9CFD9] shrink-0">
                    {activeStep.tool === "run_command" ? (
                      <Terminal className="w-3 h-3" />
                    ) : (
                      <Wrench className="w-3 h-3" />
                    )}
                    <span>{activeStep.tool}</span>
                  </span>
                )}

                <span className="text-xs sm:text-[13px] font-medium text-[#111318] dark:text-[#ECEFF4] truncate">
                  {getPrimaryHeadline(activeStep)}
                </span>
              </div>

              <div className="flex items-center gap-2 shrink-0 text-[11.5px] text-[#5F6368] dark:text-[#9AA0A6]">
                {runningSteps.length > 1 && (
                  <span className="px-1.5 py-0.5 rounded-full bg-[#1A73E8]/12 dark:bg-[#4C8DF6]/20 text-[#1A73E8] dark:text-[#8AB4F8] font-mono text-[10.5px] font-medium">
                    {runningSteps.length} active
                  </span>
                )}

                <span className="font-mono tabular-nums">
                  {formatElapsedDuration(
                    (activeStep.completedAt ?? nowTick) - activeStep.startedAt
                  )}
                </span>

                <span className="hidden sm:inline text-[11px] opacity-80">
                  {expanded ? "Hide" : "Output"}
                </span>

                <ChevronDown
                  className={`w-4 h-4 transition-transform duration-150 ${
                    expanded ? "rotate-180" : ""
                  }`}
                />
              </div>
            </button>

            {/* Expandable live output viewer */}
            <AnimatePresence initial={false}>
              {expanded && (
                <motion.div
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: "auto", opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                  className="overflow-hidden border-t border-black/[0.07] dark:border-white/[0.08]"
                >
                  {/* Step switcher when multiple tools have run in this turn */}
                  {toolSteps.length > 1 && (
                    <div className="px-3 pt-2 pb-1.5 flex items-center gap-1.5 overflow-x-auto chat-scroll border-b border-black/[0.05] dark:border-white/[0.06]">
                      {toolSteps.map((step) => {
                        const isSelected = step.id === activeStep.id;
                        return (
                          <button
                            key={step.id}
                            type="button"
                            onClick={() => setSelectedStepId(step.id)}
                            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-mono whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                              isSelected
                                ? "bg-[#1A73E8]/15 dark:bg-[#4C8DF6]/22 text-[#1A73E8] dark:text-[#93C5FD] border border-[#1A73E8]/30 dark:border-[#4C8DF6]/35"
                                : "bg-black/[0.04] dark:bg-white/[0.05] text-[#5F6368] dark:text-[#9AA0A6] border border-transparent hover:bg-black/[0.07] dark:hover:bg-white/[0.09]"
                            }`}
                          >
                            {step.status === "running" ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : step.status === "error" ? (
                              <AlertCircle className="w-3 h-3 text-rose-500" />
                            ) : (
                              <CheckCircle2 className="w-3 h-3 text-emerald-500" />
                            )}
                            <span className="max-w-[140px] truncate">
                              {step.tool || step.label}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {/* Command / target strip + copy */}
                  {(activeTarget || activeOutput) && (
                    <div className="px-3.5 py-2 flex items-center justify-between gap-2 bg-black/[0.025] dark:bg-white/[0.025] border-b border-black/[0.05] dark:border-white/[0.06]">
                      <span className="font-mono text-[11.5px] text-[#3C4043] dark:text-[#C5CBD5] truncate">
                        {activeTarget || activeStep.label}
                      </span>
                      <button
                        type="button"
                        onClick={handleCopyOutput}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium text-[#5F6368] dark:text-[#9AA0A6] hover:text-[#111318] dark:hover:text-[#F1F3F7] hover:bg-black/[0.05] dark:hover:bg-white/[0.07] transition-colors cursor-pointer shrink-0"
                      >
                        {copied ? (
                          <>
                            <Check className="w-3 h-3 text-emerald-500" />
                            <span>Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3 h-3" />
                            <span>Copy</span>
                          </>
                        )}
                      </button>
                    </div>
                  )}

                  {/* Terminal output panel */}
                  <div className="bg-[#EEF1F6] dark:bg-[#08090C] px-3.5 py-2.5">
                    {activeOutput ? (
                      <pre
                        ref={outputRef}
                        className="font-mono text-[12px] leading-relaxed text-[#1F2328] dark:text-[#D7DCE4] whitespace-pre-wrap break-words max-h-56 overflow-y-auto chat-scroll"
                      >
                        {activeOutput}
                      </pre>
                    ) : (
                      <div className="flex items-center gap-2 py-1 text-xs font-mono text-[#6B7280] dark:text-[#8E95A2]">
                        {activeStep.status === "running" ? (
                          <>
                            <span className="w-1.5 h-1.5 rounded-full bg-[#1A73E8] dark:bg-[#7CACF8] animate-pulse" />
                            <span>
                              Waiting for output… (
                              {formatElapsedDuration(nowTick - activeStep.startedAt)})
                            </span>
                          </>
                        ) : (
                          <span>Completed with no text output.</span>
                        )}
                      </div>
                    )}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
});
