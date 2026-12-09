import { useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  ChevronDown,
  Loader2,
  Play,
  RefreshCw,
  Terminal,
  X,
} from "lucide-react";
import type { BridgeHealth, TermuxBridgeConfig } from "../types";
import {
  execTermuxCommand,
  restartTermuxBridgeServer,
} from "../lib/termuxBridge";

interface TermuxBridgeSheetProps {
  open: boolean;
  config: TermuxBridgeConfig;
  health: BridgeHealth | null;
  testing: boolean;
  onClose: () => void;
  onUpdateConfig: (next: TermuxBridgeConfig) => void;
  onTestConnection: (cfg: TermuxBridgeConfig) => Promise<void>;
}

export function TermuxBridgeSheet({
  open,
  config,
  health,
  testing,
  onClose,
  onUpdateConfig,
  onTestConnection,
}: TermuxBridgeSheetProps) {
  const [draft, setDraft] = useState<TermuxBridgeConfig>(config);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [showShell, setShowShell] = useState(false);
  const [restartingServer, setRestartingServer] = useState(false);
  const [restartError, setRestartError] = useState<string | null>(null);

  const [shellCmd, setShellCmd] = useState("");
  const [runningShell, setRunningShell] = useState(false);
  const [shellOutput, setShellOutput] = useState<{
    exitCode: number;
    stdout: string;
    stderr: string;
  } | null>(null);
  const [shellError, setShellError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setDraft(config);
      setRestartError(null);
    }
  }, [open, config]);

  const handleSaveAndTest = async (e: React.FormEvent) => {
    e.preventDefault();
    onUpdateConfig(draft);
    await onTestConnection(draft);
  };

  const handleRestartServer = async () => {
    setRestartingServer(true);
    setRestartError(null);
    try {
      await restartTermuxBridgeServer(draft);
      window.setTimeout(() => {
        void onTestConnection(draft);
        setRestartingServer(false);
      }, 1800);
    } catch (err) {
      setRestartError(
        err instanceof Error ? err.message : "Failed to restart server."
      );
      setRestartingServer(false);
    }
  };

  const handleRunShell = async (e: React.FormEvent) => {
    e.preventDefault();
    const cmd = shellCmd.trim();
    if (!cmd) return;
    setRunningShell(true);
    setShellError(null);
    try {
      const res = await execTermuxCommand(draft, cmd);
      setShellOutput({
        exitCode: res.exitCode,
        stdout: res.stdout,
        stderr: res.stderr,
      });
    } catch (err) {
      setShellError(
        err instanceof Error ? err.message : "Command failed."
      );
    } finally {
      setRunningShell(false);
    }
  };

  const isConnected = Boolean(health?.ok);

  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18, ease: "easeOut" }}
            className="fixed inset-0 bg-black/55 backdrop-blur-xs"
            onClick={onClose}
          />

          <motion.div
            initial={{ y: 40, opacity: 0, scale: 0.98 }}
            animate={{ y: 0, opacity: 1, scale: 1 }}
            exit={{ y: 32, opacity: 0, scale: 0.98 }}
            transition={{ type: "spring", stiffness: 420, damping: 34, mass: 0.85 }}
            className="relative z-10 w-full sm:max-w-md max-h-[85dvh] flex flex-col rounded-t-3xl sm:rounded-3xl lg-sheet lg-specular border-t sm:border overflow-hidden will-change-transform"
          >
            <div className="w-10 h-1 rounded-full bg-black/15 dark:bg-white/20 mx-auto mt-2.5 sm:hidden shrink-0" />

            {/* Minimal header with inline live status */}
            <div className="px-5 pt-4 pb-3 flex items-center justify-between gap-3 border-b border-black/[0.06] dark:border-white/[0.08] shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <span
                  className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                    isConnected
                      ? "bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.65)]"
                      : "bg-rose-500/80"
                  }`}
                />
                <div className="min-w-0">
                  <h2 className="font-display text-[15px] font-semibold text-[#111318] dark:text-[#EDEDED] truncate">
                    Termux
                  </h2>
                  <p className="text-[11.5px] font-mono text-[#5F6368] dark:text-[#8E95A2] truncate">
                    {isConnected
                      ? health?.cwd || draft.url
                      : health?.error || "Offline"}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                {isConnected && (
                  <button
                    type="button"
                    disabled={restartingServer}
                    onClick={() => void handleRestartServer()}
                    title="Restart bridge server"
                    aria-label="Restart bridge server"
                    className="h-9 px-2.5 rounded-full text-xs font-medium text-[#4A4E54] dark:text-[#C4C7C5] hover:bg-black/[0.05] dark:hover:bg-white/[0.07] inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 ${restartingServer ? "animate-spin" : ""}`}
                    />
                    <span>{restartingServer ? "Restarting" : "Restart"}</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close Termux settings"
                  className="h-9 w-9 flex items-center justify-center rounded-full text-[#5F6368] dark:text-[#9AA0A6] hover:bg-black/[0.05] dark:hover:bg-white/[0.06] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto px-5 py-4 pb-safe chat-scroll space-y-4">
              {restartError && (
                <p className="text-xs text-rose-600 dark:text-rose-400">
                  {restartError}
                </p>
              )}

              <form onSubmit={handleSaveAndTest} className="space-y-3">
                <div>
                  <label className="block text-[11.5px] font-medium text-[#5F6368] dark:text-[#8E95A2] mb-1">
                    Server URL
                  </label>
                  <input
                    type="url"
                    value={draft.url}
                    onChange={(e) => setDraft({ ...draft, url: e.target.value })}
                    placeholder="http://127.0.0.1:8787"
                    className="w-full h-10 px-3 rounded-xl bg-[#F4F6FA] dark:bg-[#0A0A0A] border border-black/[0.08] dark:border-white/[0.1] text-xs font-mono text-[#111318] dark:text-[#E8EAED] focus:outline-none focus:border-[#1A73E8] dark:focus:border-[#4C8DF6]"
                  />
                </div>

                <div>
                  <label className="block text-[11.5px] font-medium text-[#5F6368] dark:text-[#8E95A2] mb-1">
                    Working Directory
                  </label>
                  <input
                    type="text"
                    value={draft.cwd}
                    onChange={(e) => setDraft({ ...draft, cwd: e.target.value })}
                    placeholder="~/projects"
                    className="w-full h-10 px-3 rounded-xl bg-[#F4F6FA] dark:bg-[#0A0A0A] border border-black/[0.08] dark:border-white/[0.1] text-xs font-mono text-[#111318] dark:text-[#E8EAED] focus:outline-none focus:border-[#1A73E8] dark:focus:border-[#4C8DF6]"
                  />
                </div>

                {/* Collapsible Advanced fields */}
                <button
                  type="button"
                  onClick={() => setShowAdvanced((v) => !v)}
                  className="inline-flex items-center gap-1 text-[11.5px] font-medium text-[#5F6368] dark:text-[#8E95A2] hover:text-[#111318] dark:hover:text-[#E8EAED] cursor-pointer"
                >
                  <ChevronDown
                    className={`w-3.5 h-3.5 transition-transform duration-150 ${
                      showAdvanced ? "rotate-0" : "-rotate-90"
                    }`}
                  />
                  <span>Advanced</span>
                </button>

                <AnimatePresence initial={false}>
                  {showAdvanced && (
                    <motion.div
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: "auto", opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      transition={{ duration: 0.18 }}
                      className="overflow-hidden"
                    >
                      <div className="space-y-2.5 pt-1">
                        <div className="grid grid-cols-2 gap-2.5">
                          <div>
                            <label className="block text-[11px] text-[#5F6368] dark:text-[#8E95A2] mb-1">
                              CLI Command
                            </label>
                            <input
                              type="text"
                              value={draft.cliCmd}
                              onChange={(e) =>
                                setDraft({ ...draft, cliCmd: e.target.value })
                              }
                              placeholder="agy"
                              className="w-full h-9 px-3 rounded-xl bg-[#F4F6FA] dark:bg-[#0A0A0A] border border-black/[0.08] dark:border-white/[0.1] text-xs font-mono text-[#111318] dark:text-[#E8EAED] focus:outline-none focus:border-[#1A73E8] dark:focus:border-[#4C8DF6]"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] text-[#5F6368] dark:text-[#8E95A2] mb-1">
                              Bearer Token
                            </label>
                            <input
                              type="password"
                              value={draft.token}
                              onChange={(e) =>
                                setDraft({ ...draft, token: e.target.value })
                              }
                              placeholder="Optional"
                              className="w-full h-9 px-3 rounded-xl bg-[#F4F6FA] dark:bg-[#0A0A0A] border border-black/[0.08] dark:border-white/[0.1] text-xs font-mono text-[#111318] dark:text-[#E8EAED] focus:outline-none focus:border-[#1A73E8] dark:focus:border-[#4C8DF6]"
                            />
                          </div>
                        </div>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>

                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="submit"
                    disabled={testing}
                    className="flex-1 h-10 px-4 rounded-xl bg-[#111318] dark:bg-[#EDEDED] text-white dark:text-[#0B0D11] text-xs font-semibold inline-flex items-center justify-center gap-1.5 hover:opacity-90 active:scale-[0.98] transition-all cursor-pointer disabled:opacity-60"
                  >
                    {testing && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    <span>{testing ? "Testing..." : "Save & Connect"}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowShell((v) => !v)}
                    className={`h-10 px-3.5 rounded-xl text-xs font-medium inline-flex items-center gap-1.5 border transition-colors cursor-pointer ${
                      showShell
                        ? "bg-black/[0.08] dark:bg-white/[0.12] border-black/[0.12] dark:border-white/[0.16] text-[#111318] dark:text-[#EDEDED]"
                        : "bg-transparent border-black/[0.08] dark:border-white/[0.1] text-[#5F6368] dark:text-[#9AA0A6] hover:text-[#111318] dark:hover:text-[#EDEDED]"
                    }`}
                  >
                    <Terminal className="w-3.5 h-3.5" />
                    <span>Shell</span>
                  </button>
                </div>
              </form>

              {/* Optional minimal Quick Shell */}
              <AnimatePresence initial={false}>
                {showShell && (
                  <motion.div
                    initial={{ height: 0, opacity: 0 }}
                    animate={{ height: "auto", opacity: 1 }}
                    exit={{ height: 0, opacity: 0 }}
                    transition={{ duration: 0.2 }}
                    className="overflow-hidden border-t border-black/[0.06] dark:border-white/[0.08] pt-3.5 space-y-2.5"
                  >
                    <form onSubmit={handleRunShell} className="flex gap-2">
                      <input
                        type="text"
                        value={shellCmd}
                        onChange={(e) => setShellCmd(e.target.value)}
                        placeholder="Run a quick command (e.g. git status -s)"
                        className="flex-1 h-9 px-3 rounded-xl bg-[#F4F6FA] dark:bg-[#0A0A0A] border border-black/[0.08] dark:border-white/[0.1] text-xs font-mono text-[#111318] dark:text-[#E8EAED] focus:outline-none focus:border-[#1A73E8] dark:focus:border-[#4C8DF6]"
                      />
                      <button
                        type="submit"
                        disabled={runningShell || !shellCmd.trim()}
                        aria-label="Run command"
                        className="h-9 px-3 rounded-xl bg-black/[0.06] dark:bg-white/[0.1] text-[#111318] dark:text-[#EDEDED] text-xs font-medium inline-flex items-center gap-1 hover:bg-black/[0.1] dark:hover:bg-white/[0.15] cursor-pointer disabled:opacity-50 shrink-0"
                      >
                        {runningShell ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Play className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </form>

                    {shellError && (
                      <p className="text-xs text-rose-600 dark:text-rose-400">
                        {shellError}
                      </p>
                    )}

                    {shellOutput && (
                      <div className="rounded-xl bg-[#0B0D11] border border-white/[0.08] overflow-hidden">
                        <div className="px-3 py-1.5 border-b border-white/[0.07] flex items-center justify-between text-[11px] font-mono text-[#8E95A2]">
                          <span>stdout</span>
                          <span
                            className={
                              shellOutput.exitCode === 0
                                ? "text-emerald-400"
                                : "text-rose-400"
                            }
                          >
                            exit {shellOutput.exitCode}
                          </span>
                        </div>
                        <pre className="p-3 text-[11.5px] font-mono whitespace-pre-wrap break-words text-[#E2E8F0] max-h-44 overflow-y-auto chat-scroll">
                          {shellOutput.stdout || shellOutput.stderr || "(no output)"}
                        </pre>
                      </div>
                    )}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
