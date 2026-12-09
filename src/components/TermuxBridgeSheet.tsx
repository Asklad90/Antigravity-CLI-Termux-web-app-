import { useCallback, useEffect, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  Loader2,
  Play,
  Power,
  Radio,
  RefreshCw,
  Smartphone,
  Square,
  Terminal,
  X,
} from "lucide-react";
import type { BridgeHealth, TermuxBridgeConfig } from "../types";
import {
  execTermuxCommand,
  getTermuxControlStatus,
  installTermuxLaunchersRemote,
  restartTermuxBridgeServer,
  triggerAgyRemoteControl,
  type RemoteControlStatusResponse,
} from "../lib/termuxBridge";
import {
  isNativeAndroidApp,
  openTermuxNative,
  startAgyRemoteNative,
  startTermuxBridgeNative,
} from "../lib/androidBridge";

interface TermuxBridgeSheetProps {
  open: boolean;
  config: TermuxBridgeConfig;
  health: BridgeHealth | null;
  testing: boolean;
  onClose: () => void;
  onUpdateConfig: (next: TermuxBridgeConfig) => void;
  onTestConnection: (cfg: TermuxBridgeConfig) => Promise<void>;
}

type SheetTab = "connect" | "remote" | "contract" | "shell";

const REQUEST_EXAMPLE = `{
  "sessionId": "chat_173...",
  "prompt": "Explain the failing test in app.py",
  "mode": "Build",
  "modelId": "gemini-4-neon",
  "modelName": "Gemini 4 Neon",
  "effort": "High",
  "autoMode": false,
  "capabilities": ["shell", "codebase"],
  "messages": [{ "role": "user", "text": "..." }],
  "attachments": [{ "name": "app.py", "kind": "text", "textContent": "..." }],
  "profile": "antigravity-default",
  "cwd": "~/projects",
  "cliCmd": "agy"
}`;

const SSE_RESPONSE_EXAMPLE = `Content-Type: text/event-stream

event: step
data: {"id": "s1", "tool": "read_file", "path": "app.py", "status": "running"}

event: step
data: {"id": "s1", "tool": "read_file", "path": "app.py", "lines": 142, "status": "done"}

event: step
data: {"id": "s2", "label": "Running pytest -q", "status": "running"}

event: step
data: {"id": "s2", "label": "Ran pytest -q (1 failed, 14 passed)", "status": "done"}

event: text
data: {"text": "Here is the fix for app.py..."}

event: done
data: {}`;

const JSON_RESPONSE_EXAMPLE = `Content-Type: application/json

{
  "steps": [
    { "tool": "read_file", "path": "app.py", "lines": 142, "status": "done" }
  ],
  "text": "Here is the fix for app.py...",
  "thought": "Optional reasoning or CLI stderr",
  "sources": [{ "title": "Docs", "uri": "https://..." }]
}`;

export function TermuxBridgeSheet({
  open,
  config,
  health,
  testing,
  onClose,
  onUpdateConfig,
  onTestConnection,
}: TermuxBridgeSheetProps) {
  const [tab, setTab] = useState<SheetTab>("connect");
  const [draft, setDraft] = useState<TermuxBridgeConfig>(config);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Quick shell state
  const [shellCmd, setShellCmd] = useState("pwd && command -v agy");
  const [runningShell, setRunningShell] = useState(false);
  const [shellOutput, setShellOutput] = useState<{
    exitCode: number;
    stdout: string;
    stderr: string;
  } | null>(null);
  const [shellError, setShellError] = useState<string | null>(null);

  // Remote control & launcher state
  const [controlStatus, setControlStatus] =
    useState<RemoteControlStatusResponse | null>(null);
  const [loadingControl, setLoadingControl] = useState(false);
  const [controlError, setControlError] = useState<string | null>(null);
  const [agyRemoteBusy, setAgyRemoteBusy] = useState<string | null>(null);
  const [agyRemoteLog, setAgyRemoteLog] = useState<string | null>(null);
  const [agyRemoteUrl, setAgyRemoteUrl] = useState<string | null>(null);
  const [installingLaunchers, setInstallingLaunchers] = useState(false);
  const [restartingServer, setRestartingServer] = useState(false);
  const [nativeNotice, setNativeNotice] = useState<string | null>(null);
  const isAndroidApk = isNativeAndroidApp();

  const refreshControlStatus = useCallback(
    async (cfg: TermuxBridgeConfig) => {
      setLoadingControl(true);
      setControlError(null);
      try {
        const res = await getTermuxControlStatus(cfg);
        setControlStatus(res);
      } catch (err) {
        setControlStatus(null);
        setControlError(
          err instanceof Error
            ? err.message
            : "Server is offline. Start it in Termux to manage remote services."
        );
      } finally {
        setLoadingControl(false);
      }
    },
    []
  );

  useEffect(() => {
    if (open) {
      setDraft(config);
    }
  }, [open, config]);

  useEffect(() => {
    if (open && tab === "remote") {
      void refreshControlStatus(draft);
    }
  }, [open, tab, draft, refreshControlStatus]);

  const copyText = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  const handleSaveAndTest = async (e: React.FormEvent) => {
    e.preventDefault();
    onUpdateConfig(draft);
    await onTestConnection(draft);
  };

  const handleSaveOnly = () => {
    onUpdateConfig(draft);
    onClose();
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
        err instanceof Error ? err.message : "Failed to run shell command."
      );
    } finally {
      setRunningShell(false);
    }
  };

  const handleAgyRemoteAction = async (action: "start" | "status" | "stop") => {
    setAgyRemoteBusy(action);
    setControlError(null);
    try {
      const res = await triggerAgyRemoteControl(draft, action);
      setAgyRemoteLog(res.stdout || res.stderr || `agy remote-control ${action} finished.`);
      if (res.url) setAgyRemoteUrl(res.url);
      await refreshControlStatus(draft);
    } catch (err) {
      setControlError(
        err instanceof Error ? err.message : `Failed to run agy remote-control ${action}.`
      );
    } finally {
      setAgyRemoteBusy(null);
    }
  };

  const handleInstallLaunchers = async () => {
    setInstallingLaunchers(true);
    setControlError(null);
    try {
      await installTermuxLaunchersRemote(draft);
      await refreshControlStatus(draft);
    } catch (err) {
      setControlError(
        err instanceof Error ? err.message : "Failed to install Termux launchers."
      );
    } finally {
      setInstallingLaunchers(false);
    }
  };

  const handleRestartServer = async () => {
    setRestartingServer(true);
    setControlError(null);
    try {
      await restartTermuxBridgeServer(draft);
      window.setTimeout(() => {
        void onTestConnection(draft);
        void refreshControlStatus(draft);
        setRestartingServer(false);
      }, 1800);
    } catch (err) {
      setControlError(
        err instanceof Error ? err.message : "Failed to restart server."
      );
      setRestartingServer(false);
    }
  };

  const handleNativeStartServer = () => {
    const res = startTermuxBridgeNative();
    setNativeNotice(res.message);
    if (res.ok) {
      window.setTimeout(() => {
        void onTestConnection(draft);
        void refreshControlStatus(draft);
      }, 2200);
    }
  };

  const handleNativeStartAgy = () => {
    const res = startAgyRemoteNative();
    setNativeNotice(res.message);
    if (res.ok) {
      window.setTimeout(() => {
        void refreshControlStatus(draft);
      }, 2500);
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2, ease: "easeOut" }}
            className="fixed inset-0 bg-black/55 backdrop-blur-xs"
            onClick={onClose}
          />

          <motion.div
            initial={{ y: 48, opacity: 0, scale: 0.98 }}
            animate={{ y: 0, opacity: 1, scale: 1 }}
            exit={{ y: 40, opacity: 0, scale: 0.98 }}
            transition={{ type: "spring", stiffness: 400, damping: 34, mass: 0.85 }}
            className="relative z-10 w-full sm:max-w-xl max-h-[88dvh] flex flex-col rounded-t-3xl sm:rounded-3xl bg-white dark:bg-[#111111] border-t sm:border border-black/[0.08] dark:border-white/[0.1] shadow-2xl overflow-hidden will-change-transform"
          >
        <div className="w-10 h-1 rounded-full bg-black/15 dark:bg-white/20 mx-auto mt-3 sm:hidden shrink-0" />

        <div className="px-5 pt-4 pb-3 flex items-center justify-between gap-3 border-b border-black/[0.07] dark:border-white/[0.08] shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#1A73E8]/12 dark:bg-[#4C8DF6]/15 text-[#1A73E8] dark:text-[#7CACF8] flex items-center justify-center shrink-0">
              <Terminal className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="font-display text-base font-semibold text-[#111318] dark:text-[#EDEDED] truncate">
                Termux Backend
              </h2>
              <p className="text-xs text-[#5F6368] dark:text-[#9AA0A6] truncate">
                Point this frontend to your local Termux server
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close Termux Backend settings"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-full text-[#5F6368] dark:text-[#9AA0A6] hover:bg-black/[0.05] dark:hover:bg-white/[0.06] cursor-pointer shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Segmented tabs */}
        <div className="px-5 pt-3 shrink-0">
          <div className="grid grid-cols-4 gap-1 p-1 rounded-xl bg-[#F2F4F8] dark:bg-[#080808]">
            {(
              [
                { id: "connect", label: "Endpoints" },
                { id: "remote", label: "Remote" },
                { id: "contract", label: "API" },
                { id: "shell", label: "Shell" },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`relative min-h-[38px] rounded-lg text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                  tab === item.id
                    ? "text-[#111318] dark:text-[#EDEDED]"
                    : "text-[#5F6368] dark:text-[#9AA0A6] hover:text-[#111318] dark:hover:text-[#EDEDED]"
                }`}
              >
                {tab === item.id && (
                  <motion.span
                    layoutId="bridge-sheet-tab-pill"
                    transition={{ type: "spring", stiffness: 440, damping: 34 }}
                    className="absolute inset-0 rounded-lg bg-white dark:bg-[#1C1C1C] shadow-xs"
                  />
                )}
                <span className="relative z-10">{item.label}</span>
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4 pb-safe chat-scroll">
          {tab === "connect" && (
            <form onSubmit={handleSaveAndTest} className="space-y-4">
              {health && (
                <div
                  className={`p-3.5 rounded-2xl border text-sm flex items-start gap-2.5 ${
                    health.ok
                      ? "bg-emerald-500/[0.08] border-emerald-500/25 text-emerald-800 dark:text-emerald-200"
                      : "bg-rose-500/[0.08] border-rose-500/25 text-rose-700 dark:text-rose-300"
                  }`}
                >
                  {health.ok ? (
                    <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" />
                  ) : (
                    <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
                  )}
                  <div className="min-w-0 space-y-1">
                    {health.ok ? (
                      <>
                        <p className="font-medium">
                          Connected
                          {health.hostname ? ` · ${health.hostname}` : ""}
                        </p>
                        {health.cwd && (
                          <p className="text-xs font-mono opacity-85 truncate">
                            {health.cwd}
                          </p>
                        )}
                      </>
                    ) : (
                      <p>{health.error}</p>
                    )}
                  </div>
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-[#5F6368] dark:text-[#9AA0A6] mb-1.5">
                  Backend Base URL
                </label>
                <input
                  type="url"
                  value={draft.url}
                  onChange={(e) => setDraft({ ...draft, url: e.target.value })}
                  placeholder="http://127.0.0.1:8787"
                  className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#F4F6FA] dark:bg-[#0A0A0A] border border-black/[0.08] dark:border-white/[0.1] text-sm font-mono text-[#111318] dark:text-[#E8EAED] focus:outline-none focus:border-[#1A73E8] dark:focus:border-[#4C8DF6]"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#5F6368] dark:text-[#9AA0A6] mb-1.5">
                    Chat route (POST)
                  </label>
                  <input
                    type="text"
                    value={draft.chatPath}
                    onChange={(e) =>
                      setDraft({ ...draft, chatPath: e.target.value })
                    }
                    placeholder="/chat"
                    className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#F4F6FA] dark:bg-[#0A0A0A] border border-black/[0.08] dark:border-white/[0.1] text-sm font-mono text-[#111318] dark:text-[#E8EAED] focus:outline-none focus:border-[#1A73E8] dark:focus:border-[#4C8DF6]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#5F6368] dark:text-[#9AA0A6] mb-1.5">
                    Health route (GET)
                  </label>
                  <input
                    type="text"
                    value={draft.healthPath}
                    onChange={(e) =>
                      setDraft({ ...draft, healthPath: e.target.value })
                    }
                    placeholder="/health"
                    className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#F4F6FA] dark:bg-[#0A0A0A] border border-black/[0.08] dark:border-white/[0.1] text-sm font-mono text-[#111318] dark:text-[#E8EAED] focus:outline-none focus:border-[#1A73E8] dark:focus:border-[#4C8DF6]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#5F6368] dark:text-[#9AA0A6] mb-1.5">
                    Shell exec route (POST)
                  </label>
                  <input
                    type="text"
                    value={draft.execPath}
                    onChange={(e) =>
                      setDraft({ ...draft, execPath: e.target.value })
                    }
                    placeholder="/exec"
                    className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#F4F6FA] dark:bg-[#0A0A0A] border border-black/[0.08] dark:border-white/[0.1] text-sm font-mono text-[#111318] dark:text-[#E8EAED] focus:outline-none focus:border-[#1A73E8] dark:focus:border-[#4C8DF6]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#5F6368] dark:text-[#9AA0A6] mb-1.5">
                    Files route (GET)
                  </label>
                  <input
                    type="text"
                    value={draft.filesPath}
                    onChange={(e) =>
                      setDraft({ ...draft, filesPath: e.target.value })
                    }
                    placeholder="/files"
                    className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#F4F6FA] dark:bg-[#0A0A0A] border border-black/[0.08] dark:border-white/[0.1] text-sm font-mono text-[#111318] dark:text-[#E8EAED] focus:outline-none focus:border-[#1A73E8] dark:focus:border-[#4C8DF6]"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#5F6368] dark:text-[#9AA0A6] mb-1.5">
                    CLI command
                  </label>
                  <input
                    type="text"
                    value={draft.cliCmd}
                    onChange={(e) =>
                      setDraft({ ...draft, cliCmd: e.target.value })
                    }
                    placeholder="agy"
                    className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#F4F6FA] dark:bg-[#0A0A0A] border border-black/[0.08] dark:border-white/[0.1] text-sm font-mono text-[#111318] dark:text-[#E8EAED] focus:outline-none focus:border-[#1A73E8] dark:focus:border-[#4C8DF6]"
                  />
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#5F6368] dark:text-[#9AA0A6] mb-1.5">
                    Working directory (optional)
                  </label>
                  <input
                    type="text"
                    value={draft.cwd}
                    onChange={(e) => setDraft({ ...draft, cwd: e.target.value })}
                    placeholder="~/projects"
                    className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#F4F6FA] dark:bg-[#0A0A0A] border border-black/[0.08] dark:border-white/[0.1] text-sm font-mono text-[#111318] dark:text-[#E8EAED] focus:outline-none focus:border-[#1A73E8] dark:focus:border-[#4C8DF6]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#5F6368] dark:text-[#9AA0A6] mb-1.5">
                  Bearer token (optional)
                </label>
                <input
                  type="password"
                  value={draft.token}
                  onChange={(e) => setDraft({ ...draft, token: e.target.value })}
                  placeholder="Sent as Authorization: Bearer <token>"
                  className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#F4F6FA] dark:bg-[#0A0A0A] border border-black/[0.08] dark:border-white/[0.1] text-sm font-mono text-[#111318] dark:text-[#E8EAED] focus:outline-none focus:border-[#1A73E8] dark:focus:border-[#4C8DF6]"
                />
              </div>

              <div className="flex items-center gap-2 pt-1">
                <button
                  type="submit"
                  disabled={testing}
                  className="flex-1 min-h-[46px] px-4 rounded-xl bg-[#1A73E8] dark:bg-[#4C8DF6] text-white dark:text-[#0B0D11] text-sm font-medium inline-flex items-center justify-center gap-2 hover:opacity-90 transition-opacity cursor-pointer disabled:opacity-60"
                >
                  {testing && <Loader2 className="w-4 h-4 animate-spin" />}
                  <span>{testing ? "Testing..." : "Save & Test"}</span>
                </button>
                <button
                  type="button"
                  onClick={handleSaveOnly}
                  className="min-h-[46px] px-4 rounded-xl bg-[#F2F4F8] dark:bg-[#1C1C1C] text-[#111318] dark:text-[#E8EAED] text-sm font-medium hover:bg-[#E7ECF4] dark:hover:bg-[#262626] transition-colors cursor-pointer"
                >
                  Save
                </button>
              </div>
            </form>
          )}

          {tab === "remote" && (
            <div className="space-y-4 text-sm">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs text-[#5F6368] dark:text-[#9AA0A6]">
                  Remotely start <code className="font-mono">agy</code>, restart the bridge, or install 1-tap Termux launchers.
                </p>
                <button
                  type="button"
                  disabled={loadingControl}
                  onClick={() => void refreshControlStatus(draft)}
                  className="min-h-[34px] px-2.5 rounded-lg inline-flex items-center gap-1.5 text-xs font-medium text-[#1A73E8] dark:text-[#7CACF8] hover:bg-black/[0.04] dark:hover:bg-white/[0.06] cursor-pointer disabled:opacity-50 shrink-0"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingControl ? "animate-spin" : ""}`} />
                  <span>Refresh</span>
                </button>
              </div>

              {isAndroidApk && (
                <div className="p-3.5 rounded-2xl bg-[#1A73E8]/[0.07] dark:bg-[#4C8DF6]/[0.1] border border-[#1A73E8]/25 dark:border-[#4C8DF6]/25 space-y-2.5">
                  <div className="flex items-center gap-2">
                    <Smartphone className="w-4 h-4 text-[#1A73E8] dark:text-[#7CACF8] shrink-0" />
                    <span className="text-xs font-semibold text-[#111318] dark:text-[#E8EAED]">
                      Android APK → Termux Direct Wake
                    </span>
                  </div>
                  <p className="text-xs text-[#4A4E54] dark:text-[#B0B6C0] leading-relaxed">
                    Launch the bridge server or <code className="font-mono">agy</code> directly in Termux without leaving the app.
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleNativeStartServer}
                      className="min-h-[38px] px-3.5 rounded-xl bg-[#1A73E8] dark:bg-[#4C8DF6] text-white dark:text-[#0B0D11] text-xs font-medium inline-flex items-center gap-1.5 hover:opacity-90 cursor-pointer"
                    >
                      <Power className="w-3.5 h-3.5" />
                      <span>Start Termux Server</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleNativeStartAgy}
                      className="min-h-[38px] px-3.5 rounded-xl bg-white dark:bg-[#1A1A1A] border border-black/[0.08] dark:border-white/[0.1] text-xs font-medium text-[#111318] dark:text-[#E8EAED] inline-flex items-center gap-1.5 hover:bg-[#ECEFF4] dark:hover:bg-[#242424] cursor-pointer"
                    >
                      <Radio className="w-3.5 h-3.5" />
                      <span>Start agy Remote</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => openTermuxNative()}
                      className="min-h-[38px] px-3 rounded-xl text-xs font-medium text-[#1A73E8] dark:text-[#7CACF8] hover:bg-black/[0.04] dark:hover:bg-white/[0.06] cursor-pointer"
                    >
                      Open Termux
                    </button>
                  </div>
                  {nativeNotice && (
                    <p className="text-xs text-[#3C4043] dark:text-[#C4C7C5]">
                      {nativeNotice}
                    </p>
                  )}
                </div>
              )}

              {controlError && (
                <div className="p-3.5 rounded-2xl bg-rose-500/[0.08] border border-rose-500/25 text-xs text-rose-700 dark:text-rose-300 space-y-2">
                  <p>{controlError}</p>
                  <p className="opacity-85">
                    Browsers cannot launch Termux processes while the bridge is stopped. Start it once with your Termux:Widget shortcut, Termux:Boot auto-start, or SSH below, then tap Refresh.
                  </p>
                </div>
              )}

              {controlStatus && (
                <>
                  {/* Bridge Server card */}
                  <div className="p-3.5 rounded-2xl bg-[#F4F6FA] dark:bg-[#0A0A0A] border border-black/[0.07] dark:border-white/[0.09] space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <Power className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                        <span className="text-xs font-semibold text-[#111318] dark:text-[#E8EAED]">
                          Bridge Server Online
                        </span>
                      </div>
                      <button
                        type="button"
                        disabled={restartingServer}
                        onClick={() => void handleRestartServer()}
                        className="min-h-[32px] px-3 rounded-lg bg-white dark:bg-[#1A1A1A] border border-black/[0.08] dark:border-white/[0.1] text-xs font-medium text-[#111318] dark:text-[#E8EAED] inline-flex items-center gap-1.5 hover:bg-[#ECEFF4] dark:hover:bg-[#242424] cursor-pointer disabled:opacity-50"
                      >
                        {restartingServer ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <RefreshCw className="w-3.5 h-3.5" />
                        )}
                        <span>{restartingServer ? "Restarting..." : "Restart"}</span>
                      </button>
                    </div>
                    <div className="text-xs font-mono text-[#5F6368] dark:text-[#9AA0A6] space-y-0.5">
                      <p>
                        PID {controlStatus.server.pid} · Port {controlStatus.server.port} · Uptime {controlStatus.server.uptimeSeconds}s
                      </p>
                      {controlStatus.server.lanUrls.length > 0 && (
                        <p className="truncate">
                          LAN: {controlStatus.server.lanUrls.join(", ")}
                        </p>
                      )}
                    </div>
                  </div>

                  {/* Antigravity CLI Remote Control daemon */}
                  <div className="p-3.5 rounded-2xl bg-[#F4F6FA] dark:bg-[#0A0A0A] border border-black/[0.07] dark:border-white/[0.09] space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <Radio
                          className={`w-4 h-4 shrink-0 ${
                            controlStatus.remoteControl.running
                              ? "text-emerald-600 dark:text-emerald-400"
                              : "text-[#5F6368] dark:text-[#9AA0A6]"
                          }`}
                        />
                        <span className="text-xs font-semibold text-[#111318] dark:text-[#E8EAED]">
                          Antigravity CLI (`agy`) Remote Control
                        </span>
                      </div>
                      <span
                        className={`text-[11px] font-medium px-2 py-0.5 rounded-full ${
                          controlStatus.remoteControl.running
                            ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                            : "bg-black/[0.06] dark:bg-white/[0.08] text-[#5F6368] dark:text-[#9AA0A6]"
                        }`}
                      >
                        {controlStatus.remoteControl.running ? "Active" : "Stopped"}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={agyRemoteBusy !== null}
                        onClick={() => void handleAgyRemoteAction("start")}
                        className="min-h-[38px] px-3.5 rounded-xl bg-[#1A73E8] dark:bg-[#4C8DF6] text-white dark:text-[#0B0D11] text-xs font-medium inline-flex items-center gap-1.5 hover:opacity-90 cursor-pointer disabled:opacity-50"
                      >
                        {agyRemoteBusy === "start" ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Play className="w-3.5 h-3.5" />
                        )}
                        <span>Start agy Remote</span>
                      </button>

                      <button
                        type="button"
                        disabled={agyRemoteBusy !== null}
                        onClick={() => void handleAgyRemoteAction("stop")}
                        className="min-h-[38px] px-3.5 rounded-xl bg-white dark:bg-[#1A1A1A] border border-black/[0.08] dark:border-white/[0.1] text-xs font-medium text-[#111318] dark:text-[#E8EAED] inline-flex items-center gap-1.5 hover:bg-[#ECEFF4] dark:hover:bg-[#242424] cursor-pointer disabled:opacity-50"
                      >
                        {agyRemoteBusy === "stop" ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Square className="w-3 h-3" />
                        )}
                        <span>Stop</span>
                      </button>

                      {agyRemoteUrl && (
                        <a
                          href={agyRemoteUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="min-h-[38px] px-3 rounded-xl text-xs font-medium text-[#1A73E8] dark:text-[#7CACF8] inline-flex items-center hover:underline"
                        >
                          Open Remote URL
                        </a>
                      )}
                    </div>

                    {(agyRemoteLog || controlStatus.remoteControl.output) && (
                      <pre className="p-2.5 rounded-xl bg-white dark:bg-[#111111] border border-black/[0.06] dark:border-white/[0.07] font-mono text-[11px] whitespace-pre-wrap break-words text-[#3C4043] dark:text-[#C4C7C5] max-h-36 overflow-y-auto chat-scroll">
                        {agyRemoteLog || controlStatus.remoteControl.output}
                      </pre>
                    )}
                  </div>

                  {/* Termux:Widget + Termux:Boot 1-tap launchers */}
                  <div className="p-3.5 rounded-2xl bg-[#F4F6FA] dark:bg-[#0A0A0A] border border-black/[0.07] dark:border-white/[0.09] space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <Smartphone className="w-4 h-4 text-[#1A73E8] dark:text-[#7CACF8] shrink-0" />
                        <span className="text-xs font-semibold text-[#111318] dark:text-[#E8EAED]">
                          1-Tap Home Screen &amp; Boot Auto-Start
                        </span>
                      </div>
                      <button
                        type="button"
                        disabled={installingLaunchers}
                        onClick={() => void handleInstallLaunchers()}
                        className="min-h-[32px] px-3 rounded-lg bg-[#1A73E8] dark:bg-[#4C8DF6] text-white dark:text-[#0B0D11] text-xs font-medium inline-flex items-center gap-1.5 hover:opacity-90 cursor-pointer disabled:opacity-50 shrink-0"
                      >
                        {installingLaunchers && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                        <span>
                          {controlStatus.launchers.widgetWebInstalled &&
                          controlStatus.launchers.bootScriptInstalled
                            ? "Reinstall"
                            : "Install"}
                        </span>
                      </button>
                    </div>
                    <p className="text-xs text-[#5F6368] dark:text-[#9AA0A6] leading-relaxed">
                      Installs <strong>Termux:Widget</strong> shortcuts in <code className="font-mono">~/.shortcuts/</code> (starts the bridge &amp; opens Chrome in 1 tap) and a <strong>Termux:Boot</strong> script in <code className="font-mono">~/.termux/boot/</code> so the server auto-starts when your phone boots.
                    </p>
                    <div className="space-y-1 text-xs font-mono">
                      {[
                        {
                          label: "Antigravity Web.sh (Widget)",
                          ok: controlStatus.launchers.widgetWebInstalled,
                        },
                        {
                          label: "Start agy Remote.sh (Widget)",
                          ok: controlStatus.launchers.widgetAgyInstalled,
                        },
                        {
                          label: "start-antigravity-bridge.sh (Boot)",
                          ok: controlStatus.launchers.bootScriptInstalled,
                        },
                      ].map((item) => (
                        <div
                          key={item.label}
                          className="flex items-center justify-between text-[#3C4043] dark:text-[#C4C7C5]"
                        >
                          <span className="truncate">{item.label}</span>
                          <span
                            className={
                              item.ok
                                ? "text-emerald-600 dark:text-emerald-400"
                                : "text-[#868E96]"
                            }
                          >
                            {item.ok ? "Installed" : "Not installed"}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                </>
              )}

              {/* Copyable Remote Start Commands (always visible even when offline) */}
              <div className="p-3.5 rounded-2xl bg-[#F4F6FA] dark:bg-[#0A0A0A] border border-black/[0.07] dark:border-white/[0.09] space-y-2.5">
                <p className="text-xs font-semibold text-[#111318] dark:text-[#E8EAED]">
                  Start from Termux or Remotely via SSH
                </p>
                {[
                  {
                    id: "cmd-termux",
                    label: "Start server in background (Termux)",
                    cmd:
                      controlStatus?.remoteCommands.termuxStart ||
                      "cd ~/projects/Antigravity-CLI-Termux-web-app- && ./start-termux.sh --daemon",
                  },
                  {
                    id: "cmd-ssh-srv",
                    label: "Remote-start server over SSH",
                    cmd:
                      controlStatus?.remoteCommands.sshStartServer ||
                      "ssh -p 8022 <user>@<phone-ip> 'cd ~/projects/Antigravity-CLI-Termux-web-app- && ./start-termux.sh --daemon'",
                  },
                  {
                    id: "cmd-ssh-agy",
                    label: "Remote-start agy daemon over SSH",
                    cmd:
                      controlStatus?.remoteCommands.sshStartAgy ||
                      "ssh -p 8022 <user>@<phone-ip> 'agy remote-control start'",
                  },
                ].map((item) => (
                  <div key={item.id} className="space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] text-[#5F6368] dark:text-[#9AA0A6]">
                        {item.label}
                      </span>
                      <button
                        type="button"
                        onClick={() => copyText(item.id, item.cmd)}
                        className="min-h-[26px] px-2 rounded-md inline-flex items-center gap-1 text-[11px] text-[#1A73E8] dark:text-[#7CACF8] hover:bg-black/[0.04] dark:hover:bg-white/[0.06] cursor-pointer"
                      >
                        {copiedId === item.id ? (
                          <Check className="w-3 h-3" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        <span>{copiedId === item.id ? "Copied" : "Copy"}</span>
                      </button>
                    </div>
                    <pre className="p-2.5 rounded-xl bg-white dark:bg-[#111111] border border-black/[0.06] dark:border-white/[0.07] font-mono text-[11px] overflow-x-auto text-[#1F2328] dark:text-[#E2E6EC]">
                      {item.cmd}
                    </pre>
                  </div>
                ))}
              </div>
            </div>
          )}

          {tab === "contract" && (
            <div className="space-y-4 text-sm">
              <p className="text-[#4A4E54] dark:text-[#B0B6C0] leading-relaxed">
                This frontend handles <strong>SSE</strong>, <strong>WebSocket</strong> (<code className="font-mono text-xs">ws://</code> / <code className="font-mono text-xs">wss://</code>), <strong>NDJSON</strong>, <strong>JSON</strong>, or <strong>plain text stdout</strong> streams. Emit <code className="font-mono text-xs">event: step</code> frames as each sub-task runs and resolves—the UI templates labels from tool/result data (or uses your <code className="font-mono text-xs">label</code>) and collapses automatically once answer tokens start streaming.
              </p>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-xs font-medium text-[#111318] dark:text-[#E8EAED]">
                    POST {draft.chatPath || "/chat"} request body
                  </span>
                  <button
                    type="button"
                    onClick={() => copyText("req", REQUEST_EXAMPLE)}
                    className="min-h-[32px] px-2.5 rounded-lg inline-flex items-center gap-1.5 text-xs text-[#1A73E8] dark:text-[#7CACF8] hover:bg-black/[0.04] dark:hover:bg-white/[0.06] cursor-pointer"
                  >
                    {copiedId === "req" ? (
                      <Check className="w-3.5 h-3.5" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    <span>{copiedId === "req" ? "Copied" : "Copy"}</span>
                  </button>
                </div>
                <pre className="p-3 rounded-xl bg-[#F3F5F8] dark:bg-[#0A0A0A] border border-black/[0.06] dark:border-white/[0.08] font-mono text-xs overflow-x-auto text-[#1F2328] dark:text-[#E2E6EC]">
                  {REQUEST_EXAMPLE}
                </pre>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-xs font-medium text-[#111318] dark:text-[#E8EAED]">
                    Option A: SSE / WebSocket step &amp; text stream
                  </span>
                  <button
                    type="button"
                    onClick={() => copyText("sse", SSE_RESPONSE_EXAMPLE)}
                    className="min-h-[32px] px-2.5 rounded-lg inline-flex items-center gap-1.5 text-xs text-[#1A73E8] dark:text-[#7CACF8] hover:bg-black/[0.04] dark:hover:bg-white/[0.06] cursor-pointer"
                  >
                    {copiedId === "sse" ? (
                      <Check className="w-3.5 h-3.5" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    <span>{copiedId === "sse" ? "Copied" : "Copy"}</span>
                  </button>
                </div>
                <pre className="p-3 rounded-xl bg-[#F3F5F8] dark:bg-[#0A0A0A] border border-black/[0.06] dark:border-white/[0.08] font-mono text-xs overflow-x-auto text-[#1F2328] dark:text-[#E2E6EC]">
                  {SSE_RESPONSE_EXAMPLE}
                </pre>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-xs font-medium text-[#111318] dark:text-[#E8EAED]">
                    Option B: Single JSON response (or raw text/plain)
                  </span>
                  <button
                    type="button"
                    onClick={() => copyText("json", JSON_RESPONSE_EXAMPLE)}
                    className="min-h-[32px] px-2.5 rounded-lg inline-flex items-center gap-1.5 text-xs text-[#1A73E8] dark:text-[#7CACF8] hover:bg-black/[0.04] dark:hover:bg-white/[0.06] cursor-pointer"
                  >
                    {copiedId === "json" ? (
                      <Check className="w-3.5 h-3.5" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    <span>{copiedId === "json" ? "Copied" : "Copy"}</span>
                  </button>
                </div>
                <pre className="p-3 rounded-xl bg-[#F3F5F8] dark:bg-[#0A0A0A] border border-black/[0.06] dark:border-white/[0.08] font-mono text-xs overflow-x-auto text-[#1F2328] dark:text-[#E2E6EC]">
                  {JSON_RESPONSE_EXAMPLE}
                </pre>
              </div>

              <div className="p-3.5 rounded-2xl bg-[#F4F6FA] dark:bg-[#0A0A0A] border border-black/[0.06] dark:border-white/[0.08] text-xs space-y-1.5 text-[#4A4E54] dark:text-[#A8AEB8]">
                <p className="font-medium text-[#111318] dark:text-[#E8EAED]">
                  Optional helper endpoints
                </p>
                <p className="font-mono">
                  GET {draft.healthPath || "/health"} → {"{ ok: true, cwd }"}
                </p>
                <p className="font-mono">
                  POST {draft.execPath || "/exec"} → {"{ exitCode, stdout, stderr }"}
                </p>
                <p className="font-mono">
                  GET {draft.filesPath || "/files"} → {"{ cwd, parent, items }"}
                </p>
              </div>
            </div>
          )}

          {tab === "shell" && (
            <div className="space-y-4">
              <form onSubmit={handleRunShell} className="space-y-3">
                <div>
                  <label className="block text-xs font-medium text-[#5F6368] dark:text-[#9AA0A6] mb-1.5">
                    Execute shell command via POST {draft.execPath || "/exec"}
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={shellCmd}
                      onChange={(e) => setShellCmd(e.target.value)}
                      placeholder="git status -s"
                      className="flex-1 min-h-[44px] px-3.5 rounded-xl bg-[#F4F6FA] dark:bg-[#0A0A0A] border border-black/[0.08] dark:border-white/[0.1] text-sm font-mono text-[#111318] dark:text-[#E8EAED] focus:outline-none focus:border-[#1A73E8] dark:focus:border-[#4C8DF6]"
                    />
                    <button
                      type="submit"
                      disabled={runningShell}
                      className="min-h-[44px] px-4 rounded-xl bg-[#1A73E8] dark:bg-[#4C8DF6] text-white dark:text-[#0B0D11] text-sm font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60 shrink-0"
                    >
                      {runningShell ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Play className="w-4 h-4" />
                      )}
                      <span>Run</span>
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {["pwd", "ls -la", "git status -s", "command -v agy"].map(
                    (preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setShellCmd(preset)}
                        className="min-h-[34px] px-3 rounded-lg bg-[#F2F4F8] dark:bg-[#1C1C1C] text-xs font-mono text-[#4A4E54] dark:text-[#C4C7C5] hover:bg-[#E6EBF3] dark:hover:bg-[#262626] cursor-pointer"
                      >
                        {preset}
                      </button>
                    )
                  )}
                </div>
              </form>

              {shellError && (
                <div className="p-3.5 rounded-2xl bg-rose-500/10 border border-rose-500/20 text-xs text-rose-700 dark:text-rose-300">
                  {shellError}
                </div>
              )}

              {shellOutput && (
                <div className="rounded-2xl bg-[#F3F5F8] dark:bg-[#0A0A0A] border border-black/[0.07] dark:border-white/[0.08] overflow-hidden">
                  <div className="px-3.5 py-2 border-b border-black/[0.06] dark:border-white/[0.06] flex items-center justify-between text-xs font-mono text-[#5F6368] dark:text-[#9AA0A6]">
                    <span>Output</span>
                    <span
                      className={
                        shellOutput.exitCode === 0
                          ? "text-emerald-600 dark:text-emerald-400"
                          : "text-rose-600 dark:text-rose-400"
                      }
                    >
                      exit {shellOutput.exitCode}
                    </span>
                  </div>
                  <pre className="p-3.5 text-xs font-mono whitespace-pre-wrap break-words text-[#1F2328] dark:text-[#E2E6EC] max-h-60 overflow-y-auto chat-scroll">
                    {shellOutput.stdout || shellOutput.stderr || "(no output)"}
                  </pre>
                </div>
              )}
            </div>
          )}
        </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
