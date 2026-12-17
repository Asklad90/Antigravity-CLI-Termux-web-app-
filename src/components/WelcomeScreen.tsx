import { memo, useMemo } from "react";
import { Code2, GitBranch, Terminal, Wrench } from "lucide-react";
import { AntigravityMark } from "./AntigravityMark";

interface WelcomeScreenProps {
  bridgeConnected?: boolean;
  workspaceCwd?: string;
  onSelectSuggestion?: (prompt: string) => void;
  onOpenBridge?: () => void;
}

const QUICK_SUGGESTIONS = [
  {
    label: "Inspect git changes",
    icon: GitBranch,
    prompt: "Check git status and summarize my uncommitted changes concisely.",
  },
  {
    label: "Run Termux task",
    icon: Terminal,
    prompt: "Help me run a safe Termux bash command to check running processes and free storage.",
  },
  {
    label: "Review code",
    icon: Code2,
    prompt: "Inspect my current project workspace and point out the highest-impact issues to fix.",
  },
  {
    label: "Debug error",
    icon: Wrench,
    prompt: "I have a failing command or build error. Ask me for the trace so we can narrow down the root cause.",
  },
] as const;

function getGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

function formatWorkspacePath(raw?: string): string {
  if (!raw) return "~";
  return raw.replace(/^\/data\/data\/com\.termux\/files\/home(?=\/|$)/, "~");
}

export const WelcomeScreen = memo(function WelcomeScreen({
  bridgeConnected = false,
  workspaceCwd,
  onSelectSuggestion,
  onOpenBridge,
}: WelcomeScreenProps) {
  const greeting = useMemo(() => getGreeting(), []);
  const displayPath = useMemo(
    () => formatWorkspacePath(workspaceCwd),
    [workspaceCwd]
  );

  return (
    <div className="flex-1 flex flex-col items-center justify-center px-5 sm:px-6 w-full max-w-2xl mx-auto select-none">
      <div className="w-full flex flex-col items-center text-center animate-welcome-in">
        {/* Minimal flat emblem */}
        <div className="w-12 h-12 rounded-2xl bg-[var(--flat-surface)] border border-[var(--flat-border)] flex items-center justify-center text-zinc-900 dark:text-zinc-100 mb-5">
          <AntigravityMark className="w-6 h-6" />
        </div>

        {/* Clean editorial heading */}
        <h1 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight leading-tight text-zinc-900 dark:text-zinc-100">
          {greeting}
        </h1>

        <p className="mt-2 text-sm text-zinc-500 dark:text-zinc-400 max-w-md">
          What should we build or debug next?
        </p>

        {/* Subtle interactive workspace status pill */}
        {onOpenBridge && (
          <button
            type="button"
            onClick={onOpenBridge}
            className="mt-4 min-h-8 inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-[var(--flat-surface)] border border-[var(--flat-border)] hover:bg-[var(--flat-surface-hover)] transition-colors cursor-pointer max-w-full"
          >
            <span
              className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                bridgeConnected ? "bg-emerald-500" : "bg-rose-500"
              }`}
            />
            <span className="font-mono text-xs text-zinc-600 dark:text-zinc-400 truncate max-w-[230px]">
              {bridgeConnected ? displayPath : "Termux bridge offline"}
            </span>
          </button>
        )}

        {/* Quick-start flat suggestion pills */}
        {onSelectSuggestion && (
          <div className="mt-7 flex flex-wrap items-center justify-center gap-2 max-w-lg">
            {QUICK_SUGGESTIONS.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.label}
                  type="button"
                  onClick={() => onSelectSuggestion(item.prompt)}
                  className="min-h-10 px-3.5 py-2 rounded-full bg-[var(--flat-surface)] border border-[var(--flat-border)] hover:bg-[var(--flat-surface-hover)] inline-flex items-center gap-2 text-xs font-medium text-zinc-700 dark:text-zinc-300 active:scale-[0.98] transition-colors cursor-pointer"
                >
                  <Icon
                    className="w-3.5 h-3.5 text-zinc-500 dark:text-zinc-400 shrink-0"
                    strokeWidth={1.85}
                  />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
});
