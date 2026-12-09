import { useCallback, useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  Activity,
  Clock,
  Database,
  Loader2,
  MessageSquare,
  Puzzle,
  RefreshCw,
  Terminal,
  X,
} from "lucide-react";
import type {
  ChatSession,
  TermuxBridgeConfig,
  UsageDataResponse,
} from "../types";
import { fetchUsageData } from "../lib/termuxBridge";

interface UsageSheetProps {
  open: boolean;
  config: TermuxBridgeConfig;
  bridgeConnected: boolean;
  sessions: ChatSession[];
  onClose: () => void;
  onOpenBridge: () => void;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatResetTime(iso?: string): string | null {
  if (!iso) return null;
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;

  const diffMs = date.getTime() - Date.now();
  const formattedLocal = date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

  if (diffMs <= 0) return `Refreshing · ${formattedLocal}`;

  const totalMins = Math.round(diffMs / 60_000);
  const days = Math.floor(totalMins / (60 * 24));
  const hours = Math.floor((totalMins % (60 * 24)) / 60);
  const mins = totalMins % 60;

  const parts: string[] = [];
  if (days > 0) parts.push(`${days}d`);
  if (hours > 0) parts.push(`${hours}h`);
  if (days === 0 && mins > 0) parts.push(`${mins}m`);
  const rel = parts.length > 0 ? `in ${parts.join(" ")}` : "soon";

  return `Resets ${rel} · ${formattedLocal}`;
}

function formatFetchedAgo(iso?: string): string {
  if (!iso) return "";
  const ms = Date.now() - new Date(iso).getTime();
  if (!Number.isFinite(ms) || ms < 15_000) return "Updated just now";
  const mins = Math.floor(ms / 60_000);
  if (mins < 1) return `Updated ${Math.floor(ms / 1000)}s ago`;
  if (mins < 60) return `Updated ${mins}m ago`;
  return `Updated ${Math.floor(mins / 60)}h ago`;
}

function barColorClass(remainingPercent: number): string {
  if (remainingPercent >= 50) {
    return "bg-emerald-500 dark:bg-emerald-400";
  }
  if (remainingPercent >= 20) {
    return "bg-amber-500 dark:bg-amber-400";
  }
  return "bg-rose-500 dark:bg-rose-400";
}

function percentTextClass(remainingPercent: number): string {
  if (remainingPercent >= 50) {
    return "text-emerald-700 dark:text-emerald-300";
  }
  if (remainingPercent >= 20) {
    return "text-amber-700 dark:text-amber-300";
  }
  return "text-rose-700 dark:text-rose-300";
}

export function UsageSheet({
  open,
  config,
  bridgeConnected,
  sessions,
  onClose,
  onOpenBridge,
}: UsageSheetProps) {
  const [data, setData] = useState<UsageDataResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadUsage = useCallback(
    async (forceRefresh = false) => {
      if (forceRefresh) setRefreshing(true);
      else setLoading(true);
      setError(null);
      try {
        const res = await fetchUsageData(config, { refresh: forceRefresh });
        setData(res);
        if (!res.ok && res.error && res.groups.length === 0) {
          setError(res.error);
        }
      } catch (err) {
        setError(
          err instanceof Error ? err.message : "Unable to load usage data."
        );
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [config]
  );

  useEffect(() => {
    if (open) {
      void loadUsage(false);
    }
  }, [open, loadUsage]);

  const webAppStats = useMemo(() => {
    let totalMessages = 0;
    let userMessages = 0;
    let attachments = 0;
    for (const s of sessions) {
      totalMessages += s.messages.length;
      for (const m of s.messages) {
        if (m.role === "user") userMessages++;
        attachments += m.attachments?.length || 0;
      }
    }
    return {
      chats: sessions.length,
      totalMessages,
      userMessages,
      attachments,
    };
  }, [sessions]);

  const busy = loading || refreshing;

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
            className="relative z-10 w-full sm:max-w-xl max-h-[86dvh] flex flex-col rounded-t-3xl sm:rounded-3xl lg-sheet lg-specular border-t sm:border overflow-hidden will-change-transform"
          >
            <div className="w-10 h-1 rounded-full bg-black/15 dark:bg-white/20 mx-auto mt-2.5 sm:hidden shrink-0" />

            {/* Header */}
            <div className="px-5 pt-4 pb-3 flex items-center justify-between gap-3 border-b border-black/[0.06] dark:border-white/[0.08] shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-xl bg-black/[0.05] dark:bg-white/[0.08] flex items-center justify-center text-[#111318] dark:text-[#EDEDED] shrink-0">
                  <Activity className="w-4 h-4" strokeWidth={1.75} />
                </div>
                <div className="min-w-0">
                  <h2 className="font-display text-[15px] font-semibold text-[#111318] dark:text-[#EDEDED] truncate">
                    Usage Data
                  </h2>
                  <p className="text-[11.5px] text-[#5F6368] dark:text-[#8E95A2] truncate">
                    {busy
                      ? "Querying live Antigravity quota..."
                      : data?.fetchedAt
                        ? formatFetchedAgo(data.fetchedAt)
                        : bridgeConnected
                          ? "Antigravity account & local usage"
                          : "Bridge offline"}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void loadUsage(true)}
                  aria-label="Refresh usage data"
                  className="h-9 px-2.5 rounded-full text-xs font-medium text-[#4A4E54] dark:text-[#C4C7C5] hover:bg-black/[0.05] dark:hover:bg-white/[0.07] inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${busy ? "animate-spin" : ""}`} />
                  <span>{busy ? "Updating" : "Refresh"}</span>
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close usage data"
                  className="h-9 w-9 flex items-center justify-center rounded-full text-[#5F6368] dark:text-[#9AA0A6] hover:bg-black/[0.05] dark:hover:bg-white/[0.06] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto px-5 py-4 pb-safe chat-scroll space-y-5">
              {/* Account Quota Section */}
              <section className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-[#5F6368] dark:text-[#8E95A2]">
                    Account Quota
                  </h3>
                  {data?.cached && (
                    <span className="text-[11px] text-[#6B7280] dark:text-[#7E8592]">
                      Cached
                    </span>
                  )}
                </div>

                {loading && !data ? (
                  <div className="rounded-2xl bg-[#F7F8FA] dark:bg-white/[0.035] border border-black/[0.06] dark:border-white/[0.08] p-6 flex flex-col items-center justify-center gap-2.5 text-center">
                    <Loader2 className="w-5 h-5 animate-spin text-[#4A4E54] dark:text-[#B4BAC4]" />
                    <div className="space-y-0.5">
                      <p className="text-xs font-medium text-[#111318] dark:text-[#EDEDED]">
                        Fetching live quota from Antigravity CLI
                      </p>
                      <p className="text-[11px] text-[#6B7280] dark:text-[#8E95A2]">
                        This usually takes a few seconds on first load.
                      </p>
                    </div>
                  </div>
                ) : error && (!data || data.groups.length === 0) ? (
                  <div className="p-4 rounded-2xl bg-rose-500/[0.07] border border-rose-500/20 space-y-2.5">
                    <p className="text-xs text-rose-600 dark:text-rose-400">
                      {error}
                    </p>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void loadUsage(true)}
                        className="h-8 px-3 rounded-xl bg-black/[0.06] dark:bg-white/[0.1] text-xs font-medium text-[#111318] dark:text-[#EDEDED] cursor-pointer"
                      >
                        Retry
                      </button>
                      {!bridgeConnected && (
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onOpenBridge();
                          }}
                          className="h-8 px-3 rounded-xl border border-black/[0.1] dark:border-white/[0.12] text-xs font-medium text-[#4A4E54] dark:text-[#C4C7C5] cursor-pointer"
                        >
                          Termux settings
                        </button>
                      )}
                    </div>
                  </div>
                ) : data && data.groups.length > 0 ? (
                  <div className="space-y-3">
                    {data.error && (
                      <p className="text-xs text-amber-600 dark:text-amber-400">
                        Showing last known quota ({data.error})
                      </p>
                    )}

                    {data.groups.map((group) => (
                      <div
                        key={group.name}
                        className="rounded-2xl bg-[#F7F8FA] dark:bg-white/[0.035] border border-black/[0.06] dark:border-white/[0.08] p-4 space-y-3.5"
                      >
                        <div>
                          <h4 className="text-[13.5px] font-semibold text-[#111318] dark:text-[#F1F3F6]">
                            {group.name}
                          </h4>
                          {group.description && (
                            <p className="mt-0.5 text-[11.5px] leading-relaxed text-[#6B7280] dark:text-[#8E95A2]">
                              {group.description}
                            </p>
                          )}
                        </div>

                        <div className="space-y-3">
                          {group.buckets.map((bucket) => {
                            const resetLabel = formatResetTime(bucket.resetTime);
                            return (
                              <div key={bucket.id} className="space-y-1.5">
                                <div className="flex items-baseline justify-between gap-2">
                                  <span className="text-xs font-medium text-[#1F2328] dark:text-[#DCE0E8]">
                                    {bucket.name}
                                  </span>
                                  <div className="flex items-baseline gap-2 shrink-0">
                                    <span className="text-[11px] text-[#6B7280] dark:text-[#8E95A2]">
                                      {bucket.usedPercent}% used
                                    </span>
                                    <span
                                      className={`font-mono text-xs font-semibold ${percentTextClass(
                                        bucket.remainingPercent
                                      )}`}
                                    >
                                      {bucket.remainingPercent}% left
                                    </span>
                                  </div>
                                </div>

                                <div className="h-2 w-full rounded-full bg-black/[0.07] dark:bg-white/[0.09] overflow-hidden">
                                  <motion.div
                                    initial={{ width: 0 }}
                                    animate={{
                                      width: `${Math.max(0, Math.min(100, bucket.remainingPercent))}%`,
                                    }}
                                    transition={{
                                      duration: 0.45,
                                      ease: [0.22, 1, 0.36, 1],
                                    }}
                                    className={`h-full rounded-full ${barColorClass(
                                      bucket.remainingPercent
                                    )}`}
                                  />
                                </div>

                                {(resetLabel || bucket.description) && (
                                  <div className="flex items-center justify-between gap-2 flex-wrap text-[11px] text-[#6B7280] dark:text-[#8E95A2]">
                                    {resetLabel && (
                                      <span className="inline-flex items-center gap-1">
                                        <Clock className="w-3 h-3 shrink-0" />
                                        <span>{resetLabel}</span>
                                      </span>
                                    )}
                                    {bucket.description && !resetLabel && (
                                      <span>{bucket.description}</span>
                                    )}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    ))}

                    {data.description && (
                      <p className="text-[11.5px] leading-relaxed text-[#6B7280] dark:text-[#8E95A2] px-1">
                        {data.description}
                      </p>
                    )}
                  </div>
                ) : data?.rawText ? (
                  <pre className="p-3.5 rounded-2xl bg-[#0B0D11] text-[#E2E8F0] text-xs font-mono whitespace-pre-wrap break-words overflow-x-auto">
                    {data.rawText}
                  </pre>
                ) : null}
              </section>

              {/* Local Activity & Storage Summary */}
              <section className="space-y-2.5">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-[#5F6368] dark:text-[#8E95A2]">
                  Local Activity
                </h3>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  <div className="rounded-2xl bg-[#F7F8FA] dark:bg-white/[0.035] border border-black/[0.06] dark:border-white/[0.08] p-3">
                    <div className="flex items-center gap-1.5 text-[11px] text-[#6B7280] dark:text-[#8E95A2]">
                      <MessageSquare className="w-3.5 h-3.5" />
                      <span>Web Chats</span>
                    </div>
                    <p className="mt-1 font-mono text-base font-semibold text-[#111318] dark:text-[#F1F3F6]">
                      {webAppStats.chats}
                    </p>
                    <p className="text-[10.5px] text-[#6B7280] dark:text-[#7E8592]">
                      {webAppStats.totalMessages} messages
                    </p>
                  </div>

                  <div className="rounded-2xl bg-[#F7F8FA] dark:bg-white/[0.035] border border-black/[0.06] dark:border-white/[0.08] p-3">
                    <div className="flex items-center gap-1.5 text-[11px] text-[#6B7280] dark:text-[#8E95A2]">
                      <Terminal className="w-3.5 h-3.5" />
                      <span>CLI Sessions</span>
                    </div>
                    <p className="mt-1 font-mono text-base font-semibold text-[#111318] dark:text-[#F1F3F6]">
                      {data ? data.local.cliConversations : "—"}
                    </p>
                    <p className="text-[10.5px] text-[#6B7280] dark:text-[#7E8592]">
                      {data ? `${data.local.cliHistoryEntries} prompts` : "Loading"}
                    </p>
                  </div>

                  <div className="rounded-2xl bg-[#F7F8FA] dark:bg-white/[0.035] border border-black/[0.06] dark:border-white/[0.08] p-3 col-span-2 sm:col-span-1">
                    <div className="flex items-center gap-1.5 text-[11px] text-[#6B7280] dark:text-[#8E95A2]">
                      <Database className="w-3.5 h-3.5" />
                      <span>CLI Storage</span>
                    </div>
                    <p className="mt-1 font-mono text-base font-semibold text-[#111318] dark:text-[#F1F3F6]">
                      {data ? formatBytes(data.local.cliDiskBytes) : "—"}
                    </p>
                    <p className="text-[10.5px] text-[#6B7280] dark:text-[#7E8592] inline-flex items-center gap-1">
                      <Puzzle className="w-3 h-3" />
                      <span>
                        {data
                          ? `${data.local.installedSkillsCount} skills`
                          : "—"}
                      </span>
                    </p>
                  </div>
                </div>
              </section>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
