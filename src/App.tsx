/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ArrowDown, Menu, SquarePen, Terminal } from "lucide-react";
import type {
  Attachment,
  BridgeHealth,
  ChatMessage,
  ChatSession,
  ResponseModifier,
  TermuxBridgeConfig,
  ThinkingDepth,
} from "./types";
import { CLI_PROFILES } from "./lib/profiles";
import {
  exportSessionAsMarkdown,
  loadBridgeConfig,
  loadOrbPreset,
  loadSessions,
  loadTheme,
  saveBridgeConfig,
  saveOrbPreset,
  saveSessions,
  saveTheme,
  type ThinkingOrbPresetId,
} from "./lib/storage";
import {
  deleteTermuxSession,
  streamTermuxChat,
  testTermuxBridge,
} from "./lib/termuxBridge";
import { isNativeAndroidApp } from "./lib/androidBridge";
import {
  resolveRunningSteps,
  upsertThinkingStep,
} from "./lib/thinkingSteps";
import { Sidebar } from "./components/Sidebar";
import { WelcomeScreen } from "./components/WelcomeScreen";
import { MessageItem } from "./components/MessageItem";
import { TermuxBridgeSheet } from "./components/TermuxBridgeSheet";
import { PreviewPanel } from "./components/PreviewPanel";
import { extractLocalUrlsFromMessages } from "./lib/preview";
import AIComposer, {
  type AIComposerSubmission,
  type AntigravityCapabilityId,
  type ComposerMode,
  type EffortLevel,
} from "./components/ui/ai-prompt-composer-with-model-selector";

function makeId(prefix: string): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
}

function deriveTitle(text: string): string {
  const cleaned = text.replace(/\s+/g, " ").trim();
  if (!cleaned) return "New conversation";
  return cleaned.length > 44 ? `${cleaned.slice(0, 44)}…` : cleaned;
}

function effortToThinking(effort: EffortLevel): ThinkingDepth {
  if (effort === "Low") return "fast";
  if (effort === "Medium") return "balanced";
  return "deep";
}

function fileToBase64(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || "");
      const idx = result.indexOf(",");
      resolve(idx >= 0 ? result.slice(idx + 1) : result);
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function isTextLikeFile(file: File): boolean {
  if (file.type.startsWith("text/")) return true;
  const ext = file.name.split(".").pop()?.toLowerCase() || "";
  return [
    "ts",
    "tsx",
    "js",
    "jsx",
    "mjs",
    "cjs",
    "json",
    "md",
    "txt",
    "log",
    "sh",
    "bash",
    "zsh",
    "py",
    "go",
    "rs",
    "c",
    "cpp",
    "h",
    "java",
    "kt",
    "yaml",
    "yml",
    "toml",
    "env",
    "ini",
    "conf",
    "css",
    "html",
    "sql",
  ].includes(ext);
}

async function convertFilesToAttachments(files: File[]): Promise<Attachment[]> {
  const results: Attachment[] = [];
  for (const file of files) {
    const id = makeId("att");
    if (file.type.startsWith("image/")) {
      const base64Data = await fileToBase64(file);
      results.push({
        id,
        name: file.name,
        mimeType: file.type,
        size: file.size,
        kind: "image",
        previewUrl: `data:${file.type};base64,${base64Data}`,
        base64Data,
      });
    } else if (isTextLikeFile(file) && file.size < 400_000) {
      const textContent = await file.text();
      results.push({
        id,
        name: file.name,
        mimeType: file.type || "text/plain",
        size: file.size,
        kind: "text",
        textContent,
      });
    } else {
      const base64Data = await fileToBase64(file);
      results.push({
        id,
        name: file.name,
        mimeType: file.type || "application/octet-stream",
        size: file.size,
        kind: "document",
        base64Data,
      });
    }
  }
  return results;
}

interface LastSubmissionMeta {
  mode: ComposerMode;
  modelId: string;
  modelName: string;
  effort: EffortLevel;
  autoMode: boolean;
  capabilities?: AntigravityCapabilityId[];
}

export default function App() {
  const [theme, setTheme] = useState<"dark" | "light">(() => loadTheme());
  const [orbPresetId, setOrbPresetId] = useState<ThinkingOrbPresetId>(() =>
    loadOrbPreset()
  );
  const [sessions, setSessions] = useState<ChatSession[]>(() => loadSessions());
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [activeProfileId, setActiveProfileId] = useState<string>(
    CLI_PROFILES[0].id
  );

  // Active top-level workspace tab & layout drawers
  const [activeTab, setActiveTab] = useState<"chat" | "preview">("chat");
  const [hasOpenedPreview, setHasOpenedPreview] = useState(false);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [desktopSidebarOpen, setDesktopSidebarOpen] = useState(true);
  const [bridgeSheetOpen, setBridgeSheetOpen] = useState(false);

  const handleSelectTab = useCallback((tab: "chat" | "preview") => {
    setActiveTab(tab);
    if (tab === "preview") {
      setHasOpenedPreview(true);
    }
  }, []);

  // Last composer routing metadata (used for regenerate / edit / starter prompts)
  const [lastMeta, setLastMeta] = useState<LastSubmissionMeta>({
    mode: "Build",
    modelId: "gemini-4-carbon",
    modelName: "Gemini 4 Carbon",
    effort: "Low",
    autoMode: false,
  });
  const [isGenerating, setIsGenerating] = useState(false);

  // Termux backend config & health
  const [bridgeConfig, setBridgeConfig] = useState<TermuxBridgeConfig>(() =>
    loadBridgeConfig()
  );
  const [bridgeHealth, setBridgeHealth] = useState<BridgeHealth | null>(null);
  const [testingBridge, setTestingBridge] = useState(false);

  // Scroll & toast state
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const isNearBottomRef = useRef(true);
  const abortControllerRef = useRef<AbortController | null>(null);
  const [showScrollDown, setShowScrollDown] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((curr) => (curr === msg ? null : curr));
    }, 2200);
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === "dark") {
      root.classList.add("dark");
    } else {
      root.classList.remove("dark");
    }
    root.dataset.theme = theme;
    saveTheme(theme);
  }, [theme]);

  useEffect(() => {
    saveSessions(sessions);
  }, [sessions]);

  useEffect(() => {
    saveBridgeConfig(bridgeConfig);
  }, [bridgeConfig]);

  useEffect(() => {
    saveOrbPreset(orbPresetId);
  }, [orbPresetId]);

  const activeSession = useMemo(
    () => sessions.find((s) => s.id === activeSessionId) || null,
    [sessions, activeSessionId]
  );

  const activeProfile = useMemo(
    () =>
      CLI_PROFILES.find(
        (p) => p.id === (activeSession?.profileId || activeProfileId)
      ) || CLI_PROFILES[0],
    [activeSession, activeProfileId]
  );

  const scrollToBottom = useCallback((smooth = true) => {
    const el = scrollContainerRef.current;
    if (!el) return;
    el.scrollTo({
      top: el.scrollHeight,
      behavior: smooth ? "smooth" : "auto",
    });
  }, []);

  const handleScroll = () => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    isNearBottomRef.current = distance < 140;
    setShowScrollDown(distance > 180);
  };

  const handleTestBridge = useCallback(async (cfg: TermuxBridgeConfig) => {
    setTestingBridge(true);
    const result = await testTermuxBridge(cfg);
    setBridgeHealth(result);
    setTestingBridge(false);
  }, []);

  // Auto-check Termux backend connectivity on startup (with retries inside Android APK while Termux wakes)
  useEffect(() => {
    let cancelled = false;
    const runChecks = async () => {
      setTestingBridge(true);
      let result = await testTermuxBridge(bridgeConfig);
      if (!cancelled) setBridgeHealth(result);

      if (!result.ok && isNativeAndroidApp()) {
        for (const delayMs of [1500, 2500]) {
          if (cancelled) break;
          await new Promise((r) => window.setTimeout(r, delayMs));
          result = await testTermuxBridge(bridgeConfig);
          if (!cancelled) setBridgeHealth(result);
          if (result.ok) break;
        }
      }
      if (!cancelled) setTestingBridge(false);
    };
    void runChecks();
    return () => {
      cancelled = true;
    };
    // Run once on initial mount with saved config
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const updateAssistantMessage = useCallback(
    (
      sessionId: string,
      messageId: string,
      updater: (msg: ChatMessage) => ChatMessage
    ) => {
      setSessions((prev) =>
        prev.map((session) => {
          if (session.id !== sessionId) return session;
          return {
            ...session,
            updatedAt: Date.now(),
            messages: session.messages.map((m) =>
              m.id === messageId ? updater(m) : m
            ),
          };
        })
      );
    },
    []
  );

  const runAssistantTurn = useCallback(
    async (params: {
      sessionId: string;
      historyForApi: ChatMessage[];
      assistantMessageId: string;
      meta: LastSubmissionMeta;
      modifier?: ResponseModifier;
      profile: typeof activeProfile;
    }) => {
      abortControllerRef.current?.abort();
      const controller = new AbortController();
      abortControllerRef.current = controller;
      setIsGenerating(true);

      const { sessionId, historyForApi, assistantMessageId, meta, modifier, profile } =
        params;

      try {
        await streamTermuxChat({
          sessionId,
          messages: historyForApi,
          profileId: profile.id,
          systemInstruction: profile.systemInstruction,
          thinkingLevel: effortToThinking(meta.effort),
          enableSearch:
            profile.defaultSearch ||
            Boolean(meta.capabilities?.includes("deep_research")),
          mode: meta.mode,
          modelId: meta.modelId,
          modelName: meta.modelName,
          effort: meta.effort,
          autoMode: meta.autoMode,
          capabilities: meta.capabilities,
          modifier,
          config: bridgeConfig,
          signal: controller.signal,
          callbacks: {
            onStep: (step) => {
              const now = Date.now();
              updateAssistantMessage(sessionId, assistantMessageId, (m) => ({
                ...m,
                thinkingStartedAt: m.thinkingStartedAt ?? now,
                thinkingSteps: upsertThinkingStep(m.thinkingSteps, step, now),
              }));
            },
            onStatus: (status) => {
              updateAssistantMessage(sessionId, assistantMessageId, (m) => ({
                ...m,
                statusNote: status,
              }));
            },
            onThought: (chunk) => {
              const now = Date.now();
              updateAssistantMessage(sessionId, assistantMessageId, (m) => ({
                ...m,
                thinkingStartedAt: m.thinkingStartedAt ?? now,
                thought: (m.thought || "") + chunk,
              }));
            },
            onText: (chunk) => {
              const now = Date.now();
              updateAssistantMessage(sessionId, assistantMessageId, (m) => {
                const isFirstTextChunk = !m.text && chunk.length > 0;
                return {
                  ...m,
                  text: m.text + chunk,
                  thinkingEndedAt: isFirstTextChunk
                    ? (m.thinkingEndedAt ?? now)
                    : m.thinkingEndedAt,
                  thinkingSteps: isFirstTextChunk
                    ? resolveRunningSteps(m.thinkingSteps, now)
                    : m.thinkingSteps,
                };
              });
            },
            onSources: (sources) => {
              updateAssistantMessage(sessionId, assistantMessageId, (m) => ({
                ...m,
                sources,
              }));
            },
            onError: (message) => {
              const now = Date.now();
              updateAssistantMessage(sessionId, assistantMessageId, (m) => ({
                ...m,
                error: message,
                thinkingEndedAt: m.thinkingEndedAt ?? now,
                isStreaming: false,
              }));
            },
            onDone: () => {
              const now = Date.now();
              updateAssistantMessage(sessionId, assistantMessageId, (m) => ({
                ...m,
                thinkingEndedAt: m.thinkingEndedAt ?? now,
                thinkingSteps: resolveRunningSteps(m.thinkingSteps, now),
                isStreaming: false,
              }));
            },
          },
        });
      } catch (err) {
        const now = Date.now();
        if (err instanceof DOMException && err.name === "AbortError") {
          updateAssistantMessage(sessionId, assistantMessageId, (m) => ({
            ...m,
            isStreaming: false,
            thinkingEndedAt: m.thinkingEndedAt ?? now,
            text: m.text || "_Generation stopped._",
          }));
        } else {
          const message =
            err instanceof Error ? err.message : "Request failed.";
          updateAssistantMessage(sessionId, assistantMessageId, (m) => ({
            ...m,
            error: message,
            thinkingEndedAt: m.thinkingEndedAt ?? now,
            isStreaming: false,
          }));
        }
      } finally {
        const now = Date.now();
        updateAssistantMessage(sessionId, assistantMessageId, (m) => ({
          ...m,
          thinkingEndedAt: m.thinkingEndedAt ?? now,
          thinkingSteps: resolveRunningSteps(m.thinkingSteps, now),
          isStreaming: false,
        }));
        setIsGenerating(false);
        abortControllerRef.current = null;
      }
    },
    [bridgeConfig, updateAssistantMessage]
  );

  const dispatchMessage = useCallback(
    async (
      promptText: string,
      attachments: Attachment[],
      meta: LastSubmissionMeta
    ) => {
      if ((!promptText && attachments.length === 0) || isGenerating) return;

      setLastMeta(meta);

      const routingNote = meta.autoMode
        ? `${meta.mode} · Auto`
        : `${meta.mode} · ${meta.modelName} ${meta.effort}`;

      const userMsg: ChatMessage = {
        id: makeId("u"),
        role: "user",
        text: promptText,
        attachments: attachments.length > 0 ? attachments : undefined,
        createdAt: Date.now(),
      };

      const now = Date.now();
      const assistantMsg: ChatMessage = {
        id: makeId("a"),
        role: "model",
        text: "",
        thinkingSteps: [],
        thinkingStartedAt: now,
        statusNote: routingNote,
        createdAt: now,
        isStreaming: true,
      };

      let targetSessionId = activeSessionId;
      let historyForApi: ChatMessage[] = [];
      let sessionProfile = activeProfile;

      if (!targetSessionId || !activeSession) {
        targetSessionId = makeId("chat");
        const newSession: ChatSession = {
          id: targetSessionId,
          title: deriveTitle(promptText || attachments[0]?.name || "New chat"),
          profileId: activeProfile.id,
          messages: [userMsg, assistantMsg],
          createdAt: Date.now(),
          updatedAt: Date.now(),
        };
        setSessions((prev) => [newSession, ...prev]);
        setActiveSessionId(targetSessionId);
        historyForApi = [userMsg];
      } else {
        sessionProfile =
          CLI_PROFILES.find((p) => p.id === activeSession.profileId) ||
          activeProfile;
        historyForApi = [...activeSession.messages, userMsg];
        setSessions((prev) =>
          prev.map((s) =>
            s.id === targetSessionId
              ? {
                  ...s,
                  title:
                    s.messages.length === 0
                      ? deriveTitle(promptText)
                      : s.title,
                  updatedAt: Date.now(),
                  messages: [...s.messages, userMsg, assistantMsg],
                }
              : s
          )
        );
      }

      requestAnimationFrame(() => scrollToBottom(true));

      await runAssistantTurn({
        sessionId: targetSessionId,
        historyForApi,
        assistantMessageId: assistantMsg.id,
        meta,
        profile: sessionProfile,
      });
    },
    [
      activeProfile,
      activeSession,
      activeSessionId,
      isGenerating,
      runAssistantTurn,
      scrollToBottom,
    ]
  );

  const handleComposerSubmit = useCallback(
    async (submission: AIComposerSubmission) => {
      const converted = await convertFilesToAttachments(submission.files);
      const mergedAttachments = [
        ...converted,
        ...(submission.termuxAttachments || []),
      ];
      await dispatchMessage(submission.prompt, mergedAttachments, {
        mode: submission.mode,
        modelId: submission.modelId,
        modelName: submission.modelName,
        effort: submission.effort,
        autoMode: submission.autoMode,
        capabilities: submission.capabilities,
      });
    },
    [dispatchMessage]
  );

  const handleStop = () => {
    abortControllerRef.current?.abort();
  };

  const handleRegenerate = async (assistantMessageId: string) => {
    if (!activeSession || isGenerating) return;
    const idx = activeSession.messages.findIndex((m) => m.id === assistantMessageId);
    if (idx <= 0) return;

    const historyBefore = activeSession.messages.slice(0, idx);
    const now = Date.now();
    const freshAssistant: ChatMessage = {
      id: makeId("a"),
      role: "model",
      text: "",
      thinkingSteps: [],
      thinkingStartedAt: now,
      statusNote: lastMeta.autoMode
        ? `${lastMeta.mode} · Auto`
        : `${lastMeta.mode} · ${lastMeta.modelName} ${lastMeta.effort}`,
      createdAt: now,
      isStreaming: true,
    };

    setSessions((prev) =>
      prev.map((s) =>
        s.id === activeSession.id
          ? {
              ...s,
              updatedAt: Date.now(),
              messages: [...historyBefore, freshAssistant],
            }
          : s
      )
    );

    await runAssistantTurn({
      sessionId: activeSession.id,
      historyForApi: historyBefore,
      assistantMessageId: freshAssistant.id,
      meta: lastMeta,
      profile: activeProfile,
    });
  };

  const handleModify = async (
    assistantMessageId: string,
    modifier: ResponseModifier
  ) => {
    if (!activeSession || isGenerating) return;
    const idx = activeSession.messages.findIndex((m) => m.id === assistantMessageId);
    if (idx < 0) return;

    const historyUpToAndIncluding = activeSession.messages.slice(0, idx + 1);
    const now = Date.now();
    const freshAssistant: ChatMessage = {
      id: makeId("a"),
      role: "model",
      text: "",
      thinkingSteps: [],
      thinkingStartedAt: now,
      statusNote: `Modified · ${modifier}`,
      createdAt: now,
      isStreaming: true,
    };

    setSessions((prev) =>
      prev.map((s) =>
        s.id === activeSession.id
          ? {
              ...s,
              updatedAt: Date.now(),
              messages: [...activeSession.messages.slice(0, idx), freshAssistant],
            }
          : s
      )
    );

    await runAssistantTurn({
      sessionId: activeSession.id,
      historyForApi: historyUpToAndIncluding,
      assistantMessageId: freshAssistant.id,
      meta: lastMeta,
      modifier,
      profile: activeProfile,
    });
  };

  const handleEditUserMessage = async (userMessageId: string, newText: string) => {
    if (!activeSession || isGenerating) return;
    const idx = activeSession.messages.findIndex((m) => m.id === userMessageId);
    if (idx < 0) return;

    const editedUser: ChatMessage = {
      ...activeSession.messages[idx],
      text: newText,
      createdAt: Date.now(),
    };
    const historyForApi = [...activeSession.messages.slice(0, idx), editedUser];
    const now = Date.now();
    const freshAssistant: ChatMessage = {
      id: makeId("a"),
      role: "model",
      text: "",
      thinkingSteps: [],
      thinkingStartedAt: now,
      statusNote: lastMeta.autoMode
        ? `${lastMeta.mode} · Auto`
        : `${lastMeta.mode} · ${lastMeta.modelName} ${lastMeta.effort}`,
      createdAt: now,
      isStreaming: true,
    };

    setSessions((prev) =>
      prev.map((s) =>
        s.id === activeSession.id
          ? {
              ...s,
              updatedAt: Date.now(),
              messages: [...historyForApi, freshAssistant],
            }
          : s
      )
    );

    await runAssistantTurn({
      sessionId: activeSession.id,
      historyForApi,
      assistantMessageId: freshAssistant.id,
      meta: lastMeta,
      profile: activeProfile,
    });
  };

  const handleNewChat = () => {
    if (isGenerating) {
      abortControllerRef.current?.abort();
    }
    setActiveSessionId(null);
    setActiveTab("chat");
  };

  const handleSelectProfile = (profileId: string) => {
    const profile = CLI_PROFILES.find((p) => p.id === profileId);
    if (!profile) return;
    setActiveProfileId(profile.id);
    setActiveTab("chat");
    if (activeSession && activeSession.messages.length > 0) {
      setActiveSessionId(null);
    }
  };

  const handleExportSession = (id: string) => {
    const session = sessions.find((s) => s.id === id);
    if (!session) return;
    const md = exportSessionAsMarkdown(session);
    const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${session.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 40) || "chat"}.md`;
    a.click();
    URL.revokeObjectURL(url);
    showToast("Exported conversation as Markdown");
  };

  const handleCopyText = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      showToast("Copied to clipboard");
    } catch {
      // Ignore clipboard error
    }
  };

  const bridgeConnected = Boolean(bridgeHealth?.ok);
  const messages = activeSession?.messages || [];
  const lastMessage = messages[messages.length - 1];
  const streamingScrollTrigger = lastMessage
    ? `${lastMessage.id}:${lastMessage.text.length}:${lastMessage.thinkingSteps?.length ?? 0}`
    : "";

  // Smoothly follow incoming steps & tokens while user is near the bottom
  useEffect(() => {
    if (!isGenerating || !isNearBottomRef.current) return;
    const el = scrollContainerRef.current;
    if (!el) return;
    const id = requestAnimationFrame(() => {
      el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
    });
    return () => cancelAnimationFrame(id);
  }, [isGenerating, streamingScrollTrigger]);
  const chatPreviewUrls = useMemo(
    () => extractLocalUrlsFromMessages(messages),
    [messages]
  );
  const lastAssistantId = [...messages]
    .reverse()
    .find((m) => m.role === "model")?.id;

  return (
    <div className="h-dvh w-full flex overflow-hidden bg-white dark:bg-black text-[#111318] dark:text-[#EDEDED]">
      <Sidebar
        openMobile={mobileSidebarOpen}
        openDesktop={desktopSidebarOpen}
        onCloseMobile={() => setMobileSidebarOpen(false)}
        onCloseDesktop={() => setDesktopSidebarOpen(false)}
        sessions={sessions}
        activeSessionId={activeSessionId}
        profiles={CLI_PROFILES}
        activeProfileId={activeProfile.id}
        bridgeConnected={bridgeConnected}
        bridgeUrl={bridgeConfig.url}
        bridgeCwd={bridgeHealth?.cwd || bridgeConfig.cwd}
        theme={theme}
        orbPresetId={orbPresetId}
        activeTab={activeTab}
        onSelectTab={handleSelectTab}
        onNewChat={handleNewChat}
        onSelectSession={(id) => {
          if (isGenerating) abortControllerRef.current?.abort();
          setActiveSessionId(id);
          setActiveTab("chat");
        }}
        onSelectProfile={handleSelectProfile}
        onRenameSession={(id, title) =>
          setSessions((prev) =>
            prev.map((s) => (s.id === id ? { ...s, title } : s))
          )
        }
        onTogglePinSession={(id) =>
          setSessions((prev) =>
            prev.map((s) => (s.id === id ? { ...s, pinned: !s.pinned } : s))
          )
        }
        onDeleteSession={(id) => {
          setSessions((prev) => prev.filter((s) => s.id !== id));
          if (activeSessionId === id) setActiveSessionId(null);
          void deleteTermuxSession(bridgeConfig, id);
        }}
        onExportSession={handleExportSession}
        onOpenBridge={() => setBridgeSheetOpen(true)}
        onSetTheme={setTheme}
        onChangeOrbPreset={setOrbPresetId}
      />

      {/* Main workspace stage */}
      <div className="flex-1 flex flex-col min-w-0 h-full relative">
        <header className="h-14 shrink-0 px-2 sm:px-4 pt-safe flex items-center justify-between gap-2 border-b border-black/[0.06] dark:border-white/[0.07] bg-white/90 dark:bg-black/90 backdrop-blur-md z-20">
          <div className="flex items-center gap-1 min-w-0">
            <button
              type="button"
              onClick={() => {
                if (window.innerWidth < 1024) {
                  setMobileSidebarOpen(true);
                } else {
                  setDesktopSidebarOpen((v) => !v);
                }
              }}
              aria-label="Toggle navigation menu"
              className="min-h-[44px] min-w-[44px] rounded-full flex items-center justify-center text-[#4A4E54] dark:text-[#C4C7C5] hover:bg-black/[0.05] dark:hover:bg-white/[0.06] transition-all duration-150 active:scale-90 cursor-pointer shrink-0"
            >
              <Menu className="w-5 h-5" />
            </button>

            <span className="hidden min-[400px]:inline px-1.5 font-display text-[15px] sm:text-base font-semibold tracking-tight text-[#111318] dark:text-[#E8EAED] whitespace-nowrap shrink-0">
              Antigravity
            </span>
          </div>

          {/* Chat / Preview segmented tab switcher */}
          <div
            role="tablist"
            aria-label="Workspace view"
            className="inline-flex items-center p-0.5 rounded-full bg-black/[0.045] dark:bg-white/[0.08] border border-black/[0.05] dark:border-white/[0.07] shrink-0"
          >
            {(["chat", "preview"] as const).map((tabKey) => {
              const selected = activeTab === tabKey;
              return (
                <button
                  key={tabKey}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => handleSelectTab(tabKey)}
                  className={`relative h-8 px-3.5 rounded-full text-xs font-medium transition-colors duration-150 cursor-pointer whitespace-nowrap shrink-0 ${
                    selected
                      ? "text-[#111318] dark:text-[#F5F7FA]"
                      : "text-[#5F6368] dark:text-[#9AA0A6] hover:text-[#111318] dark:hover:text-[#E8EAED]"
                  }`}
                >
                  {selected && (
                    <motion.span
                      layoutId="workspace-tab-pill"
                      transition={{ type: "spring", stiffness: 440, damping: 34 }}
                      className="absolute inset-0 rounded-full bg-white dark:bg-[#1E1E1E] shadow-[0_1px_2px_rgba(0,0,0,0.08)]"
                    />
                  )}
                  <span className="relative z-10 capitalize">{tabKey}</span>
                </button>
              );
            })}
          </div>

          <div className="flex items-center gap-0.5 sm:gap-1 shrink-0">
            <button
              type="button"
              onClick={() => setBridgeSheetOpen(true)}
              aria-label="Configure Termux backend"
              className="min-h-[44px] min-w-[44px] md:px-3 rounded-full flex items-center justify-center gap-1.5 text-xs font-medium text-[#4A4E54] dark:text-[#C4C7C5] hover:bg-black/[0.05] dark:hover:bg-white/[0.06] transition-all duration-150 active:scale-95 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Terminal
                className={`w-4 h-4 transition-colors duration-200 ${
                  bridgeConnected
                    ? "text-emerald-600 dark:text-emerald-400"
                    : "text-[#5F6368] dark:text-[#9AA0A6]"
                }`}
              />
              <span className="hidden md:inline">
                {bridgeConnected ? "Connected" : "Backend"}
              </span>
            </button>

            <button
              type="button"
              onClick={handleNewChat}
              aria-label="New chat"
              className="min-h-[44px] min-w-[44px] md:px-3.5 rounded-full flex items-center justify-center gap-2 text-sm font-medium text-[#4A4E54] dark:text-[#C4C7C5] hover:bg-black/[0.05] dark:hover:bg-white/[0.06] transition-all duration-150 active:scale-95 cursor-pointer whitespace-nowrap shrink-0"
            >
              <SquarePen className="w-4 h-4" />
              <span className="hidden md:inline">New chat</span>
            </button>
          </div>
        </header>

        {/* Chat view */}
        <div
          className={
            activeTab === "chat"
              ? "flex-1 min-h-0 flex flex-col relative"
              : "hidden"
          }
        >
          <main
            ref={scrollContainerRef}
            onScroll={handleScroll}
            className="flex-1 overflow-y-auto chat-scroll flex flex-col"
          >
            {messages.length === 0 ? (
              <WelcomeScreen />
            ) : (
              <div className="w-full max-w-3xl mx-auto px-3.5 sm:px-6 pt-3 pb-4 space-y-1">
                {messages.map((msg) => (
                  <MessageItem
                    key={msg.id}
                    message={msg}
                    isLastAssistant={msg.id === lastAssistantId}
                    isGenerating={isGenerating}
                    bridgeConfig={bridgeConfig}
                    bridgeConnected={bridgeConnected}
                    orbPresetId={orbPresetId}
                    onCopyText={handleCopyText}
                    onRegenerate={handleRegenerate}
                    onModify={handleModify}
                    onEditUserMessage={handleEditUserMessage}
                    onOpenBridge={() => setBridgeSheetOpen(true)}
                  />
                ))}
              </div>
            )}
          </main>

          <AnimatePresence>
            {showScrollDown && messages.length > 0 && (
              <motion.button
                type="button"
                initial={{ opacity: 0, y: 12, scale: 0.88 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 10, scale: 0.88 }}
                transition={{ type: "spring", stiffness: 440, damping: 30 }}
                onClick={() => scrollToBottom(true)}
                aria-label="Scroll to latest message"
                className="absolute right-4 sm:right-8 bottom-32 z-20 h-11 w-11 rounded-full bg-white dark:bg-[#161616] border border-black/[0.1] dark:border-white/[0.12] shadow-lg flex items-center justify-center text-[#111318] dark:text-[#EDEDED] hover:bg-[#F3F5F8] dark:hover:bg-[#222222] active:scale-90 transition-colors cursor-pointer"
              >
                <ArrowDown className="w-4 h-4" />
              </motion.button>
            )}
          </AnimatePresence>

          <AIComposer
            embedded
            initialTheme={theme}
            showUpgradeBanner={false}
            showWalkthroughControl={false}
            isGenerating={isGenerating}
            onStop={handleStop}
            bridgeConfig={bridgeConfig}
            bridgeConnected={bridgeConnected}
            onOpenBridge={() => setBridgeSheetOpen(true)}
            onSubmit={handleComposerSubmit}
          />
        </div>

        {/* Preview view — mounted on first open and kept alive when switching back to Chat */}
        {hasOpenedPreview && (
          <div
            className={
              activeTab === "preview"
                ? "flex-1 min-h-0 flex flex-col overflow-hidden"
                : "hidden"
            }
          >
            <PreviewPanel chatUrls={chatPreviewUrls} onNotify={showToast} />
          </div>
        )}
      </div>

      <TermuxBridgeSheet
        open={bridgeSheetOpen}
        config={bridgeConfig}
        health={bridgeHealth}
        testing={testingBridge}
        onClose={() => setBridgeSheetOpen(false)}
        onUpdateConfig={setBridgeConfig}
        onTestConnection={handleTestBridge}
      />

      <AnimatePresence>
        {toast && (
          <motion.div
            role="status"
            initial={{ opacity: 0, y: -12, scale: 0.94 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -8, scale: 0.94 }}
            transition={{ type: "spring", stiffness: 440, damping: 32 }}
            className="fixed top-16 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-full bg-[#111318] dark:bg-[#EDEDED] text-white dark:text-black text-xs font-medium shadow-lg whitespace-nowrap"
          >
            {toast}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
