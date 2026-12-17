import { memo, useMemo } from "react";
import { ArrowUpRight, Code2, GitBranch, Terminal, Wrench } from "lucide-react";
import { ParticleTitle } from "./ui/particle-title";

interface WelcomeScreenProps {
  bridgeConnected?: boolean;
  workspaceCwd?: string;
  onSelectSuggestion?: (prompt: string) => void;
  onOpenBridge?: () => void;
}

const QUICK_SUGGESTIONS = [
  {
    label: "Git changes",
    hint: "Summarize local diff",
    icon: GitBranch,
    prompt: "Check git status and summarize my uncommitted changes concisely.",
  },
  {
    label: "Termux shell",
    hint: "Run safe command",
    icon: Terminal,
    prompt:
      "Help me run a safe Termux bash command to check running processes and free storage.",
  },
  {
    label: "Code review",
    hint: "Find bugs & fixes",
    icon: Code2,
    prompt:
      "Inspect my current project workspace and point out the highest-impact issues to fix.",
  },
  {
    label: "Debug error",
    hint: "Diagnose a trace",
    icon: Wrench,
    prompt:
      "I have a failing command or build error. Ask me for the trace so we can narrow down the root cause.",
  },
] as const;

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
  const displayPath = useMemo(
    () => formatWorkspacePath(workspaceCwd),
    [workspaceCwd]
  );

  return (
    <div className="flex-1 flex flex-col items-center justify-center px-4 sm:px-6 w-full max-w-2xl mx-auto select-none">
      <div className="w-full flex flex-col items-center animate-welcome-in">
        {/* Interactive workspace status pill */}
        {onOpenBridge && (
          <button
            type="button"
            onClick={onOpenBridge}
            className="mb-1 min-h-7 inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[var(--flat-surface)] border border-[var(--flat-border)] hover:bg-[var(--flat-surface-hover)] transition-colors cursor-pointer max-w-full"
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

        {/* Signature Particle Title animation */}
        <ParticleTitle
          text="What will you create today?"
          className="h-[200px] sm:h-[250px] w-full"
        />

        {/* Crisp 2x2 flat starter cards */}
        {onSelectSuggestion && (
          <div className="mt-2 w-full max-w-lg grid grid-cols-2 gap-2">
            {QUICK_SUGGESTIONS.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.label}
                  type="button"
                  onClick={() => onSelectSuggestion(item.prompt)}
                  className="group p-3 rounded-2xl bg-[var(--flat-surface)] border border-[var(--flat-border)] hover:bg-[var(--flat-surface-hover)] hover:border-zinc-300 dark:hover:border-zinc-700 text-left flex flex-col justify-between gap-2 active:scale-[0.98] transition-colors cursor-pointer"
                >
                  <div className="flex items-center justify-between gap-2">
                    <Icon
                      className="w-4 h-4 text-zinc-500 dark:text-zinc-400 group-hover:text-zinc-900 dark:group-hover:text-zinc-100 transition-colors shrink-0"
                      strokeWidth={1.85}
                    />
                    <ArrowUpRight className="w-3.5 h-3.5 text-zinc-400 dark:text-zinc-600 group-hover:text-zinc-700 dark:group-hover:text-zinc-300 transition-colors shrink-0" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                      {item.label}
                    </div>
                    <div className="text-xs text-zinc-500 dark:text-zinc-500 truncate mt-0.5">
                      {item.hint}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
});
