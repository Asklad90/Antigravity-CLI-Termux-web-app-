import { useMemo, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  ArrowLeftToLine,
  Check,
  ChevronDown,
  ChevronRight,
  Download,
  Folder,
  Home,
  Inbox,
  LayoutGrid,
  MessageSquare,
  Monitor,
  MoreHorizontal,
  Pencil,
  Pin,
  Plus,
  Search,
  Trash2,
} from "lucide-react";
import type { ChatSession, CliProfile } from "../types";
import { AntigravityMark } from "./AntigravityMark";
import { ThinkingOrb, type OrbLook } from "./ui/thinking-orbs";
import { LiquidToggle, NimbusToggleIcons } from "./ui/liquid-glass-toggle";
import {
  getOrbPreset,
  THINKING_ORB_PRESETS,
  type ThinkingOrbPresetId,
} from "../lib/storage";

interface SidebarProps {
  openMobile: boolean;
  openDesktop: boolean;
  onCloseMobile: () => void;
  onCloseDesktop: () => void;
  sessions: ChatSession[];
  activeSessionId: string | null;
  profiles: CliProfile[];
  activeProfileId: string;
  bridgeConnected: boolean;
  bridgeUrl: string;
  bridgeCwd?: string;
  theme: "dark" | "light";
  orbPresetId: ThinkingOrbPresetId;
  activeTab: "chat" | "preview";
  onSelectTab: (tab: "chat" | "preview") => void;
  onNewChat: () => void;
  onSelectSession: (id: string) => void;
  onSelectProfile: (profileId: string) => void;
  onRenameSession: (id: string, title: string) => void;
  onTogglePinSession: (id: string) => void;
  onDeleteSession: (id: string) => void;
  onExportSession: (id: string) => void;
  onOpenBridge: () => void;
  onSetTheme: (theme: "dark" | "light") => void;
  onChangeOrbPreset: (id: ThinkingOrbPresetId) => void;
}

export function Sidebar({
  openMobile,
  openDesktop,
  onCloseMobile,
  onCloseDesktop,
  sessions,
  activeSessionId,
  profiles,
  activeProfileId,
  bridgeConnected,
  bridgeUrl,
  bridgeCwd,
  theme,
  orbPresetId,
  activeTab,
  onSelectTab,
  onNewChat,
  onSelectSession,
  onSelectProfile,
  onRenameSession,
  onTogglePinSession,
  onDeleteSession,
  onExportSession,
  onOpenBridge,
  onSetTheme,
  onChangeOrbPreset,
}: SidebarProps) {
  const [query, setQuery] = useState("");
  const [profilesExpanded, setProfilesExpanded] = useState(true);
  const [recentExpanded, setRecentExpanded] = useState(true);
  const [menuSessionId, setMenuSessionId] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [showOrbPicker, setShowOrbPicker] = useState(false);

  const currentOrb = getOrbPreset(orbPresetId);
  const isSearching = query.trim().length > 0;

  const filteredSessions = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q
      ? sessions.filter(
          (s) =>
            s.title.toLowerCase().includes(q) ||
            s.messages.some((m) => m.text.toLowerCase().includes(q))
        )
      : sessions;

    return [...list].sort((a, b) => {
      if (Boolean(a.pinned) !== Boolean(b.pinned)) {
        return a.pinned ? -1 : 1;
      }
      return b.updatedAt - a.updatedAt;
    });
  }, [sessions, query]);

  const commitRename = (id: string) => {
    const trimmed = renameDraft.trim();
    if (trimmed) {
      onRenameSession(id, trimmed);
    }
    setRenamingId(null);
  };

  const handleCollapse = () => {
    onCloseMobile();
    onCloseDesktop();
  };

  const sidebarCard = (
    <div
      className="h-full flex flex-col rounded-[28px] overflow-hidden bg-white/80 dark:bg-[#101010]/88 backdrop-blur-2xl backdrop-saturate-150 border border-black/[0.08] dark:border-white/[0.11] shadow-[0_20px_50px_-18px_rgba(15,23,42,0.16),inset_0_1px_0_rgba(255,255,255,0.92)] dark:shadow-[0_24px_56px_-18px_rgba(0,0,0,0.88),inset_0_1px_0_rgba(255,255,255,0.08)]"
    >
      {/* Top workspace header */}
      <div className="px-4 pt-4 pb-3 flex items-center justify-between gap-2.5 shrink-0">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-[11px] bg-black/[0.055] dark:bg-white/[0.08] flex items-center justify-center text-[#111318] dark:text-[#F1F3F6] shrink-0">
            <AntigravityMark className="w-[22px] h-[22px]" />
          </div>
          <span className="font-display text-[15.5px] font-semibold tracking-[-0.015em] text-[#111318] dark:text-[#F1F3F6] truncate">
            Antigravity
          </span>
        </div>

        <button
          type="button"
          onClick={handleCollapse}
          aria-label="Collapse side panel"
          className="min-h-[38px] min-w-[38px] rounded-xl flex items-center justify-center text-[#1D1F23] dark:text-[#D5D9E0] hover:bg-black/[0.05] dark:hover:bg-white/[0.07] transition-colors cursor-pointer shrink-0"
        >
          <ArrowLeftToLine className="w-[18px] h-[18px]" strokeWidth={1.7} />
        </button>
      </div>

      {/* Search field */}
      <div className="px-4 pb-3.5 shrink-0">
        <div className="relative flex items-center">
          <Search
            className="w-[17px] h-[17px] absolute left-3.5 text-[#1D1F23] dark:text-[#C5CBD3] pointer-events-none"
            strokeWidth={1.75}
          />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Find a chat"
            className="w-full h-[44px] pl-10 pr-3.5 rounded-[14px] bg-white/60 dark:bg-white/[0.05] border border-black/[0.09] dark:border-white/[0.1] text-[14.5px] text-[#111318] dark:text-[#F1F3F6] placeholder:text-[#3C4043]/75 dark:placeholder:text-[#9AA0A6] focus:outline-none focus:border-black/[0.22] dark:focus:border-white/[0.24] transition-colors"
          />
        </div>
      </div>

      {/* Scrollable Workspace + More navigation */}
      <div className="flex-1 overflow-y-auto px-3 pb-3 chat-scroll">
        <p className="px-2.5 mb-1.5 text-[12.5px] font-semibold tracking-[-0.01em] text-[#181A1F] dark:text-[#DCE0E8]">
          Workspace
        </p>

        <nav aria-label="Workspace navigation" className="space-y-0.5">
          {/* Home */}
          <button
            type="button"
            onClick={() => {
              onSelectTab("chat");
              onNewChat();
              onCloseMobile();
            }}
            className={`w-full min-h-[42px] px-3 rounded-full flex items-center justify-between gap-2.5 text-[14.5px] transition-colors cursor-pointer ${
              activeTab === "chat" && activeSessionId === null
                ? "bg-black/[0.06] dark:bg-white/[0.09] font-semibold text-[#111318] dark:text-[#F5F7FA]"
                : "font-normal text-[#1F2328] dark:text-[#D5D9E0] hover:bg-black/[0.04] dark:hover:bg-white/[0.05]"
            }`}
          >
            <span className="inline-flex items-center gap-3 min-w-0">
              <Home className="w-[17px] h-[17px] shrink-0" strokeWidth={1.65} />
              <span className="truncate">Home</span>
            </span>
            {activeTab === "chat" && activeSessionId === null && (
              <span
                aria-hidden="true"
                className="w-[5px] h-[5px] rounded-full bg-[#111318] dark:bg-[#F5F7FA] shrink-0 mr-0.5"
              />
            )}
          </button>

          {/* Preview */}
          <button
            type="button"
            onClick={() => {
              onSelectTab("preview");
              onCloseMobile();
            }}
            className={`w-full min-h-[42px] px-3 rounded-full flex items-center justify-between gap-2.5 text-[14.5px] transition-colors cursor-pointer ${
              activeTab === "preview"
                ? "bg-black/[0.06] dark:bg-white/[0.09] font-semibold text-[#111318] dark:text-[#F5F7FA]"
                : "font-normal text-[#1F2328] dark:text-[#D5D9E0] hover:bg-black/[0.04] dark:hover:bg-white/[0.05]"
            }`}
          >
            <span className="inline-flex items-center gap-3 min-w-0">
              <Monitor className="w-[17px] h-[17px] shrink-0" strokeWidth={1.65} />
              <span className="truncate">Preview</span>
            </span>
            {activeTab === "preview" && (
              <span
                aria-hidden="true"
                className="w-[5px] h-[5px] rounded-full bg-[#111318] dark:bg-[#F5F7FA] shrink-0 mr-0.5"
              />
            )}
          </button>

          {/* Profiles collapsible tree */}
          <div>
            <button
              type="button"
              onClick={() => setProfilesExpanded((v) => !v)}
              aria-expanded={profilesExpanded}
              className="w-full min-h-[42px] px-3 rounded-full flex items-center justify-between gap-2.5 text-[14.5px] font-normal text-[#1F2328] dark:text-[#D5D9E0] hover:bg-black/[0.04] dark:hover:bg-white/[0.05] transition-colors cursor-pointer"
            >
              <span className="inline-flex items-center gap-3 min-w-0">
                <Folder className="w-[17px] h-[17px] shrink-0" strokeWidth={1.65} />
                <span className="truncate">Profiles</span>
              </span>
              {profilesExpanded ? (
                <ChevronDown className="w-4 h-4 text-[#1D1F23] dark:text-[#C5CBD3] shrink-0" strokeWidth={1.75} />
              ) : (
                <ChevronRight className="w-4 h-4 text-[#1D1F23] dark:text-[#C5CBD3] shrink-0" strokeWidth={1.75} />
              )}
            </button>

            <AnimatePresence initial={false}>
              {profilesExpanded && (
                <motion.div
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: "auto", opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
                  className="overflow-hidden"
                >
                  <div className="relative ml-[21px] pl-3 mt-0.5 mb-1 space-y-0.5 border-l border-black/[0.09] dark:border-white/[0.1]">
                    {profiles.map((profile, idx) => {
                      const active = profile.id === activeProfileId;
                      return (
                        <button
                          key={profile.id}
                          type="button"
                          onClick={() => {
                            onSelectProfile(profile.id);
                            onCloseMobile();
                          }}
                          className={`w-full min-h-[42px] px-3.5 -ml-1.5 rounded-full flex items-center justify-between gap-2.5 text-[14px] text-left transition-all duration-150 active:scale-[0.98] cursor-pointer ${
                            active
                              ? "bg-black/[0.065] dark:bg-white/[0.095] font-semibold text-[#111318] dark:text-[#F5F7FA]"
                              : "font-normal text-[#24282E] dark:text-[#CFD4DC] hover:bg-black/[0.04] dark:hover:bg-white/[0.05]"
                          }`}
                        >
                          <span className="inline-flex items-center gap-2.5 min-w-0">
                            {idx === 0 || active ? (
                              <LayoutGrid
                                className="w-[16px] h-[16px] shrink-0"
                                strokeWidth={1.65}
                              />
                            ) : (
                              <Folder
                                className="w-[16px] h-[16px] shrink-0"
                                strokeWidth={1.65}
                              />
                            )}
                            <span className="truncate">{profile.name}</span>
                          </span>
                          {active && (
                            <span
                              aria-hidden="true"
                              className="w-[5px] h-[5px] rounded-full bg-[#111318] dark:bg-[#F5F7FA] shrink-0"
                            />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* New chat (+ Create style) */}
          <button
            type="button"
            onClick={() => {
              onNewChat();
              onCloseMobile();
            }}
            className="w-full min-h-[42px] px-3 rounded-full flex items-center gap-3 text-[14.5px] font-normal text-[#1F2328] dark:text-[#D5D9E0] hover:bg-black/[0.04] dark:hover:bg-white/[0.05] transition-colors cursor-pointer"
          >
            <Plus className="w-[17px] h-[17px] shrink-0" strokeWidth={1.7} />
            <span className="truncate">New chat</span>
          </button>

          {/* Recent chats (Inbox • style) */}
          <div>
            <button
              type="button"
              onClick={() => setRecentExpanded((v) => !v)}
              aria-expanded={recentExpanded || isSearching}
              className="w-full min-h-[42px] px-3 rounded-full flex items-center justify-between gap-2.5 text-[14.5px] font-normal text-[#1F2328] dark:text-[#D5D9E0] hover:bg-black/[0.04] dark:hover:bg-white/[0.05] transition-colors cursor-pointer"
            >
              <span className="inline-flex items-center gap-3 min-w-0">
                <Inbox className="w-[17px] h-[17px] shrink-0" strokeWidth={1.65} />
                <span className="truncate">Recent</span>
                {sessions.length > 0 && (
                  <span
                    aria-hidden="true"
                    className="w-[6px] h-[6px] rounded-full bg-[#111318] dark:bg-[#F1F3F6] shrink-0"
                  />
                )}
              </span>
              {sessions.length > 0 && (
                recentExpanded || isSearching ? (
                  <ChevronDown className="w-4 h-4 text-[#5F6368] dark:text-[#8E95A2] shrink-0" strokeWidth={1.75} />
                ) : (
                  <ChevronRight className="w-4 h-4 text-[#5F6368] dark:text-[#8E95A2] shrink-0" strokeWidth={1.75} />
                )
              )}
            </button>

            {(recentExpanded || isSearching) && (
              <div className="relative ml-[21px] pl-3 mt-0.5 space-y-0.5 border-l border-black/[0.09] dark:border-white/[0.1]">
                {filteredSessions.length === 0 ? (
                  <p className="px-3 py-2 text-xs text-[#6B7280] dark:text-[#8E95A2]">
                    {isSearching ? "No matching chats." : "Your chats appear here."}
                  </p>
                ) : (
                  filteredSessions.map((session) => {
                    const isActive =
                      activeTab === "chat" && session.id === activeSessionId;
                    const isRenaming = renamingId === session.id;
                    const isMenuOpen = menuSessionId === session.id;

                    return (
                      <div key={session.id} className="relative group -ml-1.5">
                        {isRenaming ? (
                          <form
                            onSubmit={(e) => {
                              e.preventDefault();
                              commitRename(session.id);
                            }}
                            className="flex items-center gap-1 px-2 py-1"
                          >
                            <input
                              type="text"
                              value={renameDraft}
                              onChange={(e) => setRenameDraft(e.target.value)}
                              onBlur={() => commitRename(session.id)}
                              autoFocus
                              className="flex-1 min-h-[34px] px-3 rounded-full bg-white/90 dark:bg-[#0A0A0A] border border-black/[0.18] dark:border-white/[0.2] text-[13.5px] text-[#111318] dark:text-[#EDEDED] focus:outline-none"
                            />
                            <button
                              type="submit"
                              aria-label="Save name"
                              className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-full text-[#111318] dark:text-[#E8EAED] hover:bg-black/[0.06] dark:hover:bg-white/[0.08] cursor-pointer"
                            >
                              <Check className="w-3.5 h-3.5" />
                            </button>
                          </form>
                        ) : (
                          <div
                            className={`flex items-center rounded-full transition-colors ${
                              isActive
                                ? "bg-black/[0.065] dark:bg-white/[0.095] text-[#111318] dark:text-[#F5F7FA]"
                                : "text-[#24282E] dark:text-[#CFD4DC] hover:bg-black/[0.04] dark:hover:bg-white/[0.05]"
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => {
                                onSelectSession(session.id);
                                onCloseMobile();
                              }}
                              className={`flex-1 min-h-[40px] pl-3.5 pr-1.5 py-1.5 flex items-center gap-2.5 text-left min-w-0 cursor-pointer text-[13.5px] ${
                                isActive ? "font-semibold" : "font-normal"
                              }`}
                            >
                              {session.pinned ? (
                                <Pin className="w-3.5 h-3.5 shrink-0 opacity-80" strokeWidth={1.7} />
                              ) : (
                                <MessageSquare className="w-3.5 h-3.5 shrink-0 opacity-60" strokeWidth={1.65} />
                              )}
                              <span className="truncate">{session.title}</span>
                            </button>

                            <div className="flex items-center pr-2 shrink-0">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setMenuSessionId(isMenuOpen ? null : session.id);
                                }}
                                aria-label="Chat options"
                                className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-full text-[#5F6368] dark:text-[#9AA0A6] opacity-75 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100 hover:bg-black/[0.06] dark:hover:bg-white/[0.08] cursor-pointer"
                              >
                                <MoreHorizontal className="w-4 h-4" />
                              </button>
                              {isActive && (
                                <span
                                  aria-hidden="true"
                                  className="w-[5px] h-[5px] rounded-full bg-[#111318] dark:bg-[#F5F7FA] ml-0.5 mr-1 shrink-0"
                                />
                              )}
                            </div>
                          </div>
                        )}

                        {isMenuOpen && (
                          <>
                            <div
                              className="fixed inset-0 z-20"
                              onClick={() => setMenuSessionId(null)}
                            />
                            <div className="absolute right-2 top-10 z-30 w-44 py-1.5 rounded-2xl bg-white/95 dark:bg-[#161616]/95 backdrop-blur-xl border border-black/[0.09] dark:border-white/[0.12] shadow-xl">
                              <button
                                type="button"
                                onClick={() => {
                                  setMenuSessionId(null);
                                  onTogglePinSession(session.id);
                                }}
                                className="w-full min-h-[38px] px-3.5 flex items-center gap-2.5 text-[13.5px] text-[#111318] dark:text-[#E8EAED] hover:bg-black/[0.05] dark:hover:bg-white/[0.06] cursor-pointer"
                              >
                                <Pin className="w-3.5 h-3.5" />
                                <span>{session.pinned ? "Unpin" : "Pin"}</span>
                              </button>

                              <button
                                type="button"
                                onClick={() => {
                                  setMenuSessionId(null);
                                  setRenameDraft(session.title);
                                  setRenamingId(session.id);
                                }}
                                className="w-full min-h-[38px] px-3.5 flex items-center gap-2.5 text-[13.5px] text-[#111318] dark:text-[#E8EAED] hover:bg-black/[0.05] dark:hover:bg-white/[0.06] cursor-pointer"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                                <span>Rename</span>
                              </button>

                              <button
                                type="button"
                                onClick={() => {
                                  setMenuSessionId(null);
                                  onExportSession(session.id);
                                }}
                                className="w-full min-h-[38px] px-3.5 flex items-center gap-2.5 text-[13.5px] text-[#111318] dark:text-[#E8EAED] hover:bg-black/[0.05] dark:hover:bg-white/[0.06] cursor-pointer"
                              >
                                <Download className="w-3.5 h-3.5" />
                                <span>Export .md</span>
                              </button>

                              <button
                                type="button"
                                onClick={() => {
                                  setMenuSessionId(null);
                                  onDeleteSession(session.id);
                                }}
                                className="w-full min-h-[38px] px-3.5 flex items-center gap-2.5 text-[13.5px] text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                <span>Delete</span>
                              </button>
                            </div>
                          </>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            )}
          </div>
        </nav>

        {/* Hairline divider + More section */}
        <div className="my-3.5 mx-2 h-px bg-black/[0.07] dark:bg-white/[0.08]" />

        <p className="px-2.5 mb-1.5 text-[12.5px] font-semibold tracking-[-0.01em] text-[#181A1F] dark:text-[#DCE0E8]">
          More
        </p>

        <div className="space-y-1">
          {/* Appearance row with LiquidToggle */}
          <div className="w-full min-h-[44px] px-3 rounded-full flex items-center justify-between gap-2 text-[14px] text-[#1F2328] dark:text-[#D5D9E0]">
            <div className="flex flex-col leading-tight">
              <span>Appearance</span>
              <span className="text-[11px] text-[#6B7280] dark:text-[#8E95A2]">
                {theme === "dark" ? "Dark" : "Light"}
              </span>
            </div>
            <LiquidToggle
              checked={theme === "dark"}
              onCheckedChange={(isDark) => onSetTheme(isDark ? "dark" : "light")}
              tone={theme}
              size={28}
              sound
              icons={{
                off: NimbusToggleIcons.sun,
                on: NimbusToggleIcons.moon,
              }}
              label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
            />
          </div>

          {/* Thinking orb selector */}
          <div>
            <button
              type="button"
              onClick={() => setShowOrbPicker((v) => !v)}
              className="w-full min-h-[42px] px-3 rounded-full flex items-center justify-between gap-2 text-[14px] text-[#1F2328] dark:text-[#D5D9E0] hover:bg-black/[0.04] dark:hover:bg-white/[0.05] transition-colors cursor-pointer"
            >
              <span className="inline-flex items-center gap-2.5">
                <span className="text-[#1D1F23] dark:text-[#D5D9E0]">
                  <ThinkingOrb
                    {...({
                      state: currentOrb.state,
                      variant: currentOrb.variant,
                    } as OrbLook)}
                    size={17}
                  />
                </span>
                <span>Thinking orb</span>
              </span>
              <span className="text-xs text-[#6B7280] dark:text-[#8E95A2]">
                {currentOrb.label}
              </span>
            </button>

            <AnimatePresence initial={false}>
              {showOrbPicker && (
                <motion.div
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: "auto", opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
                  className="overflow-hidden"
                >
                  <div className="mt-1.5 mx-1 p-1.5 rounded-2xl bg-white/70 dark:bg-white/[0.04] border border-black/[0.07] dark:border-white/[0.08] grid grid-cols-2 gap-1">
                    {THINKING_ORB_PRESETS.map((preset) => {
                      const selected = preset.id === orbPresetId;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => {
                            onChangeOrbPreset(preset.id);
                            setShowOrbPicker(false);
                          }}
                          className={`min-h-[36px] px-2.5 rounded-xl flex items-center gap-2 text-xs font-medium transition-all duration-150 active:scale-[0.97] cursor-pointer ${
                            selected
                              ? "bg-black/[0.07] dark:bg-white/[0.11] text-[#111318] dark:text-[#F5F7FA]"
                              : "text-[#4A4E54] dark:text-[#B4BAC4] hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"
                          }`}
                        >
                          <ThinkingOrb
                            {...({
                              state: preset.state,
                              variant: preset.variant,
                            } as OrbLook)}
                            size={16}
                          />
                          <span className="truncate">{preset.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </div>
      </div>

      {/* Bottom workspace / Termux anchor row */}
      <div className="px-3 pt-2.5 pb-3 border-t border-black/[0.07] dark:border-white/[0.08] shrink-0">
        <button
          type="button"
          onClick={() => {
            onOpenBridge();
            onCloseMobile();
          }}
          className="w-full min-h-[54px] px-2 py-1.5 rounded-2xl flex items-center justify-between gap-3 text-left hover:bg-black/[0.04] dark:hover:bg-white/[0.05] transition-colors cursor-pointer"
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="relative w-10 h-10 rounded-full bg-black/[0.06] dark:bg-white/[0.09] flex items-center justify-center shrink-0">
              <span className="font-display text-[13px] font-semibold tracking-tight text-[#111318] dark:text-[#F1F3F6]">
                AG
              </span>
              {bridgeConnected && (
                <span
                  aria-label="Connected"
                  className="absolute right-0 bottom-0 w-2.5 h-2.5 rounded-full bg-emerald-500 ring-2 ring-white dark:ring-[#101010]"
                />
              )}
            </div>

            <div className="min-w-0">
              <div className="font-display text-[14.5px] font-semibold leading-tight text-[#111318] dark:text-[#F1F3F6] truncate">
                Termux Backend
              </div>
              <div className="text-[12px] leading-snug text-[#5F6368] dark:text-[#9AA0A6] truncate mt-0.5">
                {bridgeConnected
                  ? bridgeCwd || "Connected workspace"
                  : bridgeUrl || "Configure endpoint"}
              </div>
            </div>
          </div>

          <ChevronRight
            className="w-4 h-4 text-[#1D1F23] dark:text-[#C5CBD3] shrink-0"
            strokeWidth={1.8}
          />
        </button>
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop floating frosted side panel */}
      <aside
        className={`hidden lg:block h-full shrink-0 transition-[width,padding,opacity] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] overflow-hidden ${
          openDesktop ? "w-[300px] p-2.5 pr-1 opacity-100" : "w-0 p-0 opacity-0"
        }`}
      >
        <div className="w-[286px] h-full">{sidebarCard}</div>
      </aside>

      {/* Mobile floating frosted side panel drawer */}
      <AnimatePresence>
        {openMobile && (
          <div className="fixed inset-0 z-50 lg:hidden flex p-2.5 pt-safe pb-safe">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2, ease: "easeOut" }}
              className="fixed inset-0 bg-black/35 dark:bg-black/55 backdrop-blur-[3px]"
              onClick={onCloseMobile}
            />
            <motion.aside
              initial={{ x: "-105%", opacity: 0.7 }}
              animate={{ x: 0, opacity: 1 }}
              exit={{ x: "-105%", opacity: 0.7 }}
              transition={{ type: "spring", stiffness: 380, damping: 36, mass: 0.9 }}
              className="relative z-10 w-[86vw] max-w-[310px] h-full will-change-transform"
            >
              {sidebarCard}
            </motion.aside>
          </div>
        )}
      </AnimatePresence>
    </>
  );
}
