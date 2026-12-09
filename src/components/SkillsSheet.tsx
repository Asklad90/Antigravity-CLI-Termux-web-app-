import { useCallback, useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  BookOpen,
  Check,
  ChevronDown,
  Copy,
  ExternalLink,
  FolderOpen,
  Loader2,
  Puzzle,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import type {
  InstalledSkill,
  SkillsListResponse,
  TermuxBridgeConfig,
} from "../types";
import { fetchInstalledSkills, readTermuxFile } from "../lib/termuxBridge";

interface SkillsSheetProps {
  open: boolean;
  config: TermuxBridgeConfig;
  bridgeConnected: boolean;
  onClose: () => void;
  onOpenBridge: () => void;
  onNotify?: (msg: string) => void;
  onSkillsCountChange?: (count: number) => void;
}

type FilterTab = "installed" | "builtin" | "all";

function shortenPath(fullPath: string): string {
  return fullPath.replace(/^\/data\/data\/com\.termux\/files\/home/, "~");
}

function sourceBadgeLabel(source: InstalledSkill["source"]): string {
  if (source === "installed") return "Installed";
  if (source === "workspace") return "Workspace";
  return "Built-in";
}

export function SkillsSheet({
  open,
  config,
  bridgeConnected,
  onClose,
  onOpenBridge,
  onNotify,
  onSkillsCountChange,
}: SkillsSheetProps) {
  const [data, setData] = useState<SkillsListResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<FilterTab>("installed");
  const [query, setQuery] = useState("");
  const [expandedSkillPath, setExpandedSkillPath] = useState<string | null>(null);
  const [skillDocs, setSkillDocs] = useState<Record<string, string>>({});
  const [loadingDocPath, setLoadingDocPath] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const loadSkills = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchInstalledSkills(config);
      setData(res);
      onSkillsCountChange?.(res.counts.installed + res.counts.workspace);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Unable to load installed skills."
      );
    } finally {
      setLoading(false);
    }
  }, [config, onSkillsCountChange]);

  useEffect(() => {
    if (open) {
      void loadSkills();
    }
  }, [open, loadSkills]);

  const filteredSkills = useMemo(() => {
    const list = data?.skills || [];
    const byTab = list.filter((skill) => {
      if (filter === "installed") {
        return skill.source === "installed" || skill.source === "workspace";
      }
      if (filter === "builtin") {
        return skill.source === "builtin";
      }
      return true;
    });

    const q = query.trim().toLowerCase();
    if (!q) return byTab;
    return byTab.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        s.id.toLowerCase().includes(q) ||
        s.description.toLowerCase().includes(q)
    );
  }, [data, filter, query]);

  const handleToggleInspect = async (skill: InstalledSkill) => {
    if (expandedSkillPath === skill.path) {
      setExpandedSkillPath(null);
      return;
    }
    setExpandedSkillPath(skill.path);
    if (skillDocs[skill.path]) return;

    setLoadingDocPath(skill.path);
    try {
      const res = await readTermuxFile(config, skill.path);
      setSkillDocs((prev) => ({ ...prev, [skill.path]: res.content }));
    } catch (err) {
      setSkillDocs((prev) => ({
        ...prev,
        [skill.path]:
          err instanceof Error ? `Error loading SKILL.md: ${err.message}` : "Unable to read SKILL.md",
      }));
    } finally {
      setLoadingDocPath(null);
    }
  };

  const handleCopyInvoke = async (skill: InstalledSkill) => {
    const text = `/${skill.name}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(skill.path);
      onNotify?.(`Copied ${text}`);
      window.setTimeout(() => {
        setCopiedId((curr) => (curr === skill.path ? null : curr));
      }, 1500);
    } catch {
      // Ignore clipboard error
    }
  };

  const installedTotal =
    (data?.counts.installed ?? 0) + (data?.counts.workspace ?? 0);
  const builtinTotal = data?.counts.builtin ?? 0;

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
                  <Puzzle className="w-4 h-4" strokeWidth={1.75} />
                </div>
                <div className="min-w-0">
                  <h2 className="font-display text-[15px] font-semibold text-[#111318] dark:text-[#EDEDED] truncate">
                    Installed Skills
                  </h2>
                  <p className="text-[11.5px] text-[#5F6368] dark:text-[#8E95A2] truncate">
                    {data
                      ? `${installedTotal} installed · ${builtinTotal} built-in`
                      : bridgeConnected
                        ? "Scanning ~/.gemini/config/skills"
                        : "Bridge offline"}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => void loadSkills()}
                  aria-label="Refresh skills"
                  className="h-9 px-2.5 rounded-full text-xs font-medium text-[#4A4E54] dark:text-[#C4C7C5] hover:bg-black/[0.05] dark:hover:bg-white/[0.07] inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
                  <span className="hidden sm:inline">Refresh</span>
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Close installed skills"
                  className="h-9 w-9 flex items-center justify-center rounded-full text-[#5F6368] dark:text-[#9AA0A6] hover:bg-black/[0.05] dark:hover:bg-white/[0.06] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Search & filter controls */}
            <div className="px-5 pt-3 pb-2.5 space-y-2.5 border-b border-black/[0.05] dark:border-white/[0.06] shrink-0">
              <div className="relative flex items-center">
                <Search
                  className="w-4 h-4 absolute left-3 text-[#6B7280] dark:text-[#8E95A2] pointer-events-none"
                  strokeWidth={1.75}
                />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Filter skills by name or description..."
                  className="w-full h-9 pl-9 pr-3 rounded-xl bg-[#F4F6FA] dark:bg-[#0A0A0A] border border-black/[0.08] dark:border-white/[0.1] text-xs text-[#111318] dark:text-[#E8EAED] placeholder:text-[#6B7280] dark:placeholder:text-[#7E8592] focus:outline-none focus:border-black/[0.22] dark:focus:border-white/[0.24]"
                />
              </div>

              <div className="flex items-center gap-1.5">
                {(
                  [
                    { id: "installed", label: "Installed", count: installedTotal },
                    { id: "builtin", label: "Built-in", count: builtinTotal },
                    { id: "all", label: "All", count: data?.counts.total ?? 0 },
                  ] as const
                ).map((tab) => {
                  const active = filter === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setFilter(tab.id)}
                      className={`h-7 px-3 rounded-full text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                        active
                          ? "bg-[#111318] dark:bg-[#EDEDED] text-white dark:text-[#0B0D11]"
                          : "bg-black/[0.045] dark:bg-white/[0.06] text-[#4A4E54] dark:text-[#B4BAC4] hover:bg-black/[0.08] dark:hover:bg-white/[0.1]"
                      }`}
                    >
                      <span>{tab.label}</span>
                      {data && (
                        <span
                          className={`text-[10.5px] ${
                            active
                              ? "opacity-80"
                              : "text-[#6B7280] dark:text-[#8E95A2]"
                          }`}
                        >
                          {tab.count}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Skills list */}
            <div className="flex-1 overflow-y-auto px-5 py-3.5 pb-safe chat-scroll space-y-2.5">
              {loading && !data ? (
                <div className="py-12 flex flex-col items-center justify-center gap-2 text-xs text-[#6B7280] dark:text-[#8E95A2]">
                  <Loader2 className="w-5 h-5 animate-spin" />
                  <span>Loading installed skills...</span>
                </div>
              ) : error ? (
                <div className="p-4 rounded-2xl bg-rose-500/[0.07] border border-rose-500/20 space-y-2.5">
                  <p className="text-xs text-rose-600 dark:text-rose-400">
                    {error}
                  </p>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void loadSkills()}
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
              ) : filteredSkills.length === 0 ? (
                <div className="py-10 text-center space-y-1.5">
                  <p className="text-sm font-medium text-[#111318] dark:text-[#EDEDED]">
                    No matching skills
                  </p>
                  <p className="text-xs text-[#6B7280] dark:text-[#8E95A2]">
                    {query.trim()
                      ? "Try a different search term or switch filter tabs."
                      : "Skills installed under ~/.gemini/config/skills/ appear here."}
                  </p>
                </div>
              ) : (
                filteredSkills.map((skill) => {
                  const isExpanded = expandedSkillPath === skill.path;
                  const isLoadingDoc = loadingDocPath === skill.path;
                  const isCopied = copiedId === skill.path;

                  return (
                    <div
                      key={skill.path}
                      className="rounded-2xl bg-[#F7F8FA] dark:bg-white/[0.035] border border-black/[0.06] dark:border-white/[0.08] p-3.5 transition-colors"
                    >
                      <div className="flex items-start justify-between gap-2.5">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center flex-wrap gap-1.5">
                            <h3 className="font-mono text-[13.5px] font-semibold text-[#111318] dark:text-[#F1F3F6] break-all">
                              {skill.name}
                            </h3>
                            <span
                              className={`px-2 py-0.5 rounded-full text-[10.5px] font-medium ${
                                skill.source === "installed"
                                  ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300"
                                  : skill.source === "workspace"
                                    ? "bg-blue-500/12 text-blue-700 dark:text-blue-300"
                                    : "bg-black/[0.06] dark:bg-white/[0.09] text-[#4A4E54] dark:text-[#B4BAC4]"
                              }`}
                            >
                              {sourceBadgeLabel(skill.source)}
                            </span>
                            {skill.version && (
                              <span className="px-1.5 py-0.5 rounded-full bg-black/[0.05] dark:bg-white/[0.07] text-[10px] font-mono text-[#5F6368] dark:text-[#9AA0A6]">
                                v{skill.version}
                              </span>
                            )}
                          </div>

                          <p className="mt-1.5 text-xs leading-relaxed text-[#4A4E54] dark:text-[#B4BAC4] line-clamp-3">
                            {skill.description}
                          </p>
                        </div>

                        <button
                          type="button"
                          onClick={() => void handleCopyInvoke(skill)}
                          title={`Copy /${skill.name}`}
                          className="h-8 px-2.5 rounded-xl bg-white dark:bg-white/[0.06] border border-black/[0.07] dark:border-white/[0.09] text-[11px] font-medium text-[#1F2328] dark:text-[#DCE0E8] hover:bg-black/[0.04] dark:hover:bg-white/[0.1] inline-flex items-center gap-1 shrink-0 cursor-pointer"
                        >
                          {isCopied ? (
                            <Check className="w-3 h-3 text-emerald-500" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                          <span>{isCopied ? "Copied" : "Copy"}</span>
                        </button>
                      </div>

                      {/* Metadata row */}
                      <div className="mt-2.5 pt-2 border-t border-black/[0.05] dark:border-white/[0.06] flex items-center justify-between gap-2 flex-wrap">
                        <div className="flex items-center gap-1.5 flex-wrap text-[11px] text-[#6B7280] dark:text-[#8E95A2] min-w-0">
                          <span className="inline-flex items-center gap-1 font-mono truncate max-w-[210px] sm:max-w-[270px]">
                            <FolderOpen className="w-3 h-3 shrink-0" />
                            <span className="truncate">{shortenPath(skill.dir)}</span>
                          </span>
                          <span>·</span>
                          <span>{skill.fileCount} files</span>
                          {skill.hasScripts && (
                            <span className="px-1.5 py-0.2 rounded bg-black/[0.05] dark:bg-white/[0.07] text-[10px]">
                              scripts
                            </span>
                          )}
                          {skill.hasResources && (
                            <span className="px-1.5 py-0.2 rounded bg-black/[0.05] dark:bg-white/[0.07] text-[10px]">
                              resources
                            </span>
                          )}
                          {skill.hasReferences && (
                            <span className="px-1.5 py-0.2 rounded bg-black/[0.05] dark:bg-white/[0.07] text-[10px]">
                              refs
                            </span>
                          )}
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          {skill.homepage && (
                            <a
                              href={skill.homepage}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-[11px] font-medium text-[#5F6368] dark:text-[#9AA0A6] hover:text-[#111318] dark:hover:text-[#EDEDED]"
                            >
                              <span>Repo</span>
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          )}
                          <button
                            type="button"
                            onClick={() => void handleToggleInspect(skill)}
                            className="inline-flex items-center gap-1 text-[11px] font-medium text-[#111318] dark:text-[#E2E6EE] hover:opacity-80 cursor-pointer"
                          >
                            <BookOpen className="w-3 h-3" />
                            <span>SKILL.md</span>
                            <ChevronDown
                              className={`w-3 h-3 transition-transform duration-150 ${
                                isExpanded ? "rotate-180" : "rotate-0"
                              }`}
                            />
                          </button>
                        </div>
                      </div>

                      <AnimatePresence initial={false}>
                        {isExpanded && (
                          <motion.div
                            initial={{ height: 0, opacity: 0 }}
                            animate={{ height: "auto", opacity: 1 }}
                            exit={{ height: 0, opacity: 0 }}
                            transition={{ duration: 0.18 }}
                            className="overflow-hidden"
                          >
                            <div className="mt-2.5 rounded-xl bg-white dark:bg-[#0A0A0A] border border-black/[0.07] dark:border-white/[0.08] p-3">
                              {isLoadingDoc ? (
                                <div className="py-4 flex items-center justify-center gap-2 text-xs text-[#6B7280] dark:text-[#8E95A2]">
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                  <span>Reading SKILL.md...</span>
                                </div>
                              ) : (
                                <pre className="text-[11px] font-mono leading-relaxed whitespace-pre-wrap break-words text-[#24282E] dark:text-[#CFD4DC] max-h-64 overflow-y-auto chat-scroll">
                                  {skillDocs[skill.path] || ""}
                                </pre>
                              )}
                            </div>
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </div>
                  );
                })
              )}
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
