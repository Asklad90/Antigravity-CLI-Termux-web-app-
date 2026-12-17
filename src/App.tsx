/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ArrowDown, Menu, SquarePen } from "lucide-react";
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
  loadActiveSessionId,
  loadBridgeConfig,
  loadGlassPreset,
  loadOrbPreset,
  loadQueuedMessages,
  loadSessions,
  loadTheme,
  saveActiveSessionId,
  saveBridgeConfig,
  saveGlassPreset,
  saveOrbPreset,
  saveQueuedMessages,
  saveSessions,
  saveTheme,
  type LiquidGlassPresetId,
  type ThinkingOrbPresetId,
} from "./lib/storage";
import {
  deleteTermuxSession,
  fetchInstalledSkills,
  fetchTermuxSessionMessages,
  fetchTermuxSessions,
  patchTermuxSession,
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
import { LiveToolStatusBar } from "./components/LiveToolStatusBar";
import { TermuxBridgeSheet } from "./components/TermuxBridgeSheet";
import { SkillsSheet } from "./components/SkillsSheet";
import { UsageSheet } from "./components/UsageSheet";
import { PreviewPanel } from "./components/PreviewPanel";
import { extractLocalUrlsFromMessages } from "./lib/preview";
import { convertFilesToAttachments } from "./lib/fileAttachments";
import AIComposer, {
  type AIComposerSubmission,
  type AntigravityCapabilityId,
  type ComposerMode,
  type EffortLevel,
  type QueuedPromptPill,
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

interface LastSubmissionMeta {
  mode: ComposerMode;
  modelId: string;
  modelName: string;
  effort: EffortLevel;
  autoMode: boolean;
  capabilities?: AntigravityCapabilityId[];
}

interface QueuedMessageItem {
  id: string;
  sessionId: string | null;
  prompt: string;
  attachments: Attachment[];
  meta: LastSubmissionMeta;
  createdAt: number;
}

export default function App() {
  const [theme, setTheme] = useState<"dark" | "light">(() => loadTheme());
  const [orbPresetId, setOrbPresetId] = useState<ThinkingOrbPresetId>(() =>
    loadOrbPreset()
  );
  const [glassPresetId, setGlassPresetId] = useState<LiquidGlassPresetId>(() =>
    loadGlassPreset()
  );
  const [sessions, setSessions] = useState<ChatSession[]>(() => loadSessions());
  const [activeSessionId, setActiveSessionId] = useState<string | null>(() => {
    const savedId = loadActiveSessionId();
    if (!savedId) return null;
    const loaded = loadSessions();
    return loaded.some((s) => s.id === savedId) ? savedId : null;
  });
  const [activeProfileId, setActiveProfileId] = useState<string>(
    CLI_PROFILES[0].id
  );

  // Active top-level workspace tab & layout drawers
  const [activeTab, setActiveTab] = useState<"chat" | "preview">("chat");
  const [hasOpenedPreview, setHasOpenedPreview] = useState(false);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [desktopSidebarOpen, setDesktopSidebarOpen] = useState(true);
  const [bridgeSheetOpen, setBridgeSheetOpen] = useState(false);
  const [skillsSheetOpen, setSkillsSheetOpen] = useState(false);
  const [usageSheetOpen, setUsageSheetOpen] = useState(false);
  const [installedSkillsCount, setInstalledSkillsCount] = useState<number | undefined>(undefined);

  const handleSelectTab = useCallback((tab: "chat" | "preview") => {
    setActiveTab(tab);
    if (tab === "preview") {
      setHasOpenedPreview(true);
    }
  }, []);

  // Last composer routing metadata (seeded from saved default model)
  const [lastMeta, setLastMeta] = useState<LastSubmissionMeta>(() => {
    try {
      const raw = localStorage.getItem("ai_composer_default_model_v1");
      if (raw) {
        const saved = JSON.parse(raw) as {
          modelId?: string;
          effort?: EffortLevel;
          autoMode?: boolean;
        };
        if (saved.modelId) {
          const names: Record<string, string> = {
            "gemini-4-carbon": "Gemini 4 Carbon",
            "gemini-4-neon": "Gemini 4 Neon",
            "gemini-4-hydrogen": "Gemini 4 Hydrogen",
            orchestrator: "Orchestrator",
            "claude-sonnet-5-5": "Claude Sonnet 5.5",
            "claude-opus-5-5": "Claude Opus 5.5",
          };
          return {
            mode: "Build",
            modelId: saved.modelId,
            modelName: names[saved.modelId] || saved.modelId,
            effort: saved.effort || "Medium",
            autoMode: Boolean(saved.autoMode),
          };
        }
      }
    } catch {
      // ignore storage errors
    }
    return {
      mode: "Build",
      modelId: "gemini-4-carbon",
      modelName: "Gemini 4 Carbon",
      effort: "Low",
      autoMode: false,
    };
  });
  const [isGenerating, setIsGenerating] = useState(false);
  const isGeneratingRef = useRef(false);
  const [queuedMessages, setQueuedMessages] = useState<QueuedMessageItem[]>(() =>
    loadQueuedMessages<QueuedMessageItem>()
  );
  const queuedMessagesRef = useRef(queuedMessages);
  queuedMessagesRef.current = queuedMessages;
  const manualStopRef = useRef(false);
  const forceRunQueuedIdRef = useRef<string | null>(null);
  const [restoreRequest, setRestoreRequest] = useState<{
    id: number;
    text: string;
  } | null>(null);

  // Termux backend config & health
  const [bridgeConfig, setBridgeConfig] = useState<TermuxBridgeConfig>(() =>
    loadBridgeConfig()
  );
  const [bridgeHealth, setBridgeHealth] = useState<BridgeHealth | null>(null);
  const [testingBridge, setTestingBridge] = useState(false);

  // Scroll & toast state
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const isNearBottomRef = useRef(true);
  const scrollRafRef = useRef<number>(0);
  const abortControllerRef = useRef<AbortController | null>(null);
  const sessionsRef = useRef(sessions);
  sessionsRef.current = sessions;
  const activeSessionIdRef = useRef<string | null>(activeSessionId);
  activeSessionIdRef.current = activeSessionId;
  const [showScrollDown, setShowScrollDown] = useState(false);
  const [isScrolled, setIsScrolled] = useState(false);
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

  // Debounce localStorage persistence so high-frequency streaming chunks
  // don't synchronously serialize all 60 sessions on every token.
  useEffect(() => {
    const delay = isGenerating ? 750 : 120;
    const id = window.setTimeout(() => {
      saveSessions(sessions);
    }, delay);
    return () => window.clearTimeout(id);
  }, [sessions, isGenerating]);

  // Ensure latest sessions are flushed when hiding or leaving the app
  useEffect(() => {
    const flush = () => saveSessions(sessionsRef.current);
    const onVisibility = () => {
      if (document.visibilityState === "hidden") flush();
    };
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, []);

  useEffect(() => {
    saveActiveSessionId(activeSessionId);
  }, [activeSessionId]);

  useEffect(() => {
    saveQueuedMessages(queuedMessages);
  }, [queuedMessages]);

  useEffect(() => {
    saveBridgeConfig(bridgeConfig);
  }, [bridgeConfig]);

  useEffect(() => {
    saveOrbPreset(orbPresetId);
  }, [orbPresetId]);

  useEffect(() => {
    document.documentElement.dataset.glass = glassPresetId;
    saveGlassPreset(glassPresetId);
  }, [glassPresetId]);

  // Keep --app-height locked to the visible viewport height on mobile browsers & Android WebView
  useEffect(() => {
    if (typeof window === "undefined") return;
    const syncViewportHeight = () => {
      const vh = window.visualViewport?.height ?? window.innerHeight;
      document.documentElement.style.setProperty("--app-height", `${Math.round(vh)}px`);
    };
    syncViewportHeight();
    window.addEventListener("resize", syncViewportHeight);
    window.visualViewport?.addEventListener("resize", syncViewportHeight);
    return () => {
      window.removeEventListener("resize", syncViewportHeight);
      window.visualViewport?.removeEventListener("resize", syncViewportHeight);
    };
  }, []);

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

  const handleScroll = useCallback(() => {
    if (scrollRafRef.current) return;
    scrollRafRef.current = requestAnimationFrame(() => {
      scrollRafRef.current = 0;
      const el = scrollContainerRef.current;
      if (!el) return;
      const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
      isNearBottomRef.current = distance < 140;
      const nextShow = distance > 180;
      const nextScrolled = el.scrollTop > 8;
      setShowScrollDown((prev) => (prev === nextShow ? prev : nextShow));
      setIsScrolled((prev) => (prev === nextScrolled ? prev : nextScrolled));
    });
  }, []);

  useEffect(() => {
    return () => {
      if (scrollRafRef.current) cancelAnimationFrame(scrollRafRef.current);
    };
  }, []);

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
      isGeneratingRef.current = true;
      setIsGenerating(true);

      const { sessionId, historyForApi, assistantMessageId, meta, modifier, profile } =
        params;

      let hasStreamedText = false;
      let toolRanSinceLastText = false;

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
              if (hasStreamedText && step.id !== "agy_boot") {
                toolRanSinceLastText = true;
              }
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
              if (!chunk) return;
              const now = Date.now();
              const needsBreak = toolRanSinceLastText && hasStreamedText;
              if (needsBreak) {
                toolRanSinceLastText = false;
              }
              hasStreamedText = true;
              updateAssistantMessage(sessionId, assistantMessageId, (m) => {
                const isFirstTextChunk = !m.text && chunk.length > 0;
                let nextChunk = chunk;
                if (needsBreak && m.text.length > 0) {
                  const trimmedStart = nextChunk.replace(/^[ \t]+/, "");
                  const trailingNewlines = (m.text.match(/\n+$/)?.[0] || "").length;
                  const leadingNewlines = (trimmedStart.match(/^\n+/)?.[0] || "").length;
                  const existingNewlines = trailingNewlines + leadingNewlines;
                  if (existingNewlines < 2) {
                    nextChunk = `${"\n".repeat(2 - existingNewlines)}${trimmedStart}`;
                  }
                }
                return {
                  ...m,
                  text: m.text + nextChunk,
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
        if (abortControllerRef.current === controller) {
          isGeneratingRef.current = false;
          setIsGenerating(false);
          abortControllerRef.current = null;
        }
      }
    },
    [bridgeConfig, updateAssistantMessage]
  );

  const enqueueMessage = useCallback(
    (
      promptText: string,
      attachments: Attachment[],
      meta: LastSubmissionMeta,
      sessionIdOverride?: string | null
    ): boolean => {
      if (!promptText && attachments.length === 0) return false;
      manualStopRef.current = false;
      const queuedItem: QueuedMessageItem = {
        id: makeId("q"),
        sessionId:
          sessionIdOverride !== undefined
            ? sessionIdOverride
            : activeSessionIdRef.current,
        prompt: promptText,
        attachments,
        meta,
        createdAt: Date.now(),
      };
      const nextQueue = [...queuedMessagesRef.current, queuedItem];
      queuedMessagesRef.current = nextQueue;
      setQueuedMessages(nextQueue);
      saveQueuedMessages(nextQueue);
      showToast("Queued to send next");
      return true;
    },
    [showToast]
  );

  const dispatchMessage = useCallback(
    (
      promptText: string,
      attachments: Attachment[],
      meta: LastSubmissionMeta
    ): boolean => {
      if (!promptText && attachments.length === 0) return false;

      // Never silently drop a message if a generation is already in flight — queue it instead
      if (isGeneratingRef.current) {
        return enqueueMessage(promptText, attachments, meta);
      }

      // Claim generation slot synchronously so concurrent taps or queue drains cannot collide
      isGeneratingRef.current = true;
      setIsGenerating(true);

      manualStopRef.current = false;
      setLastMeta(meta);

      const routingNote = meta.autoMode
        ? `${meta.mode} · Auto`
        : `${meta.mode} · ${meta.modelName} ${meta.effort}`;

      const now = Date.now();
      const userMsg: ChatMessage = {
        id: makeId("u"),
        role: "user",
        text: promptText,
        attachments: attachments.length > 0 ? attachments : undefined,
        createdAt: now,
      };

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

      const currentSessions = sessionsRef.current;
      const currentActiveId = activeSessionIdRef.current;
      const existingSession = currentActiveId
        ? currentSessions.find((s) => s.id === currentActiveId) || null
        : null;

      let targetSessionId = existingSession ? existingSession.id : makeId("chat");
      let historyForApi: ChatMessage[] = [];
      let sessionProfile = activeProfile;
      let nextSessions: ChatSession[];

      if (!existingSession) {
        const newSession: ChatSession = {
          id: targetSessionId,
          title: deriveTitle(promptText || attachments[0]?.name || "New chat"),
          profileId: activeProfile.id,
          messages: [userMsg, assistantMsg],
          createdAt: now,
          updatedAt: now,
        };
        nextSessions = [newSession, ...currentSessions];
        activeSessionIdRef.current = targetSessionId;
        setActiveSessionId(targetSessionId);
        historyForApi = [userMsg];
      } else {
        sessionProfile =
          CLI_PROFILES.find((p) => p.id === existingSession.profileId) ||
          activeProfile;
        historyForApi = [...existingSession.messages, userMsg];
        const updatedSession: ChatSession = {
          ...existingSession,
          title:
            existingSession.messages.length === 0
              ? deriveTitle(promptText || attachments[0]?.name || "New chat")
              : existingSession.title,
          updatedAt: now,
          messages: [...existingSession.messages, userMsg, assistantMsg],
        };
        // Keep active session at the front so quota trimming never drops it
        nextSessions = [
          updatedSession,
          ...currentSessions.filter((s) => s.id !== targetSessionId),
        ];
      }

      // Commit synchronously to ref, React state, and localStorage BEFORE streaming begins
      sessionsRef.current = nextSessions;
      setSessions((prev) => {
        const found = prev.find((s) => s.id === targetSessionId);
        if (!found) {
          const fallbackSession = nextSessions.find((s) => s.id === targetSessionId);
          return fallbackSession ? [fallbackSession, ...prev] : prev;
        }
        if (found.messages.some((m) => m.id === userMsg.id)) {
          return prev;
        }
        const merged: ChatSession = {
          ...found,
          title:
            found.messages.length === 0
              ? deriveTitle(promptText || attachments[0]?.name || "New chat")
              : found.title,
          updatedAt: now,
          messages: [...found.messages, userMsg, assistantMsg],
        };
        return [merged, ...prev.filter((s) => s.id !== targetSessionId)];
      });
      saveSessions(nextSessions);

      requestAnimationFrame(() => scrollToBottom(true));

      void runAssistantTurn({
        sessionId: targetSessionId,
        historyForApi,
        assistantMessageId: assistantMsg.id,
        meta,
        profile: sessionProfile,
      });

      return true;
    },
    [activeProfile, enqueueMessage, runAssistantTurn, scrollToBottom]
  );

  const handleComposerSubmit = useCallback(
    async (submission: AIComposerSubmission): Promise<boolean> => {
      let converted: Attachment[] = [];
      if (submission.files.length > 0) {
        try {
          converted = await convertFilesToAttachments(submission.files);
        } catch {
          throw new Error(
            "Could not read one of the attached files. Your prompt was kept."
          );
        }
      }

      const mergedAttachments = [
        ...(submission.preloadedAttachments || []),
        ...converted,
        ...(submission.termuxAttachments || []),
      ];
      if (!submission.prompt && mergedAttachments.length === 0) {
        return false;
      }

      const meta: LastSubmissionMeta = {
        mode: submission.mode,
        modelId: submission.modelId,
        modelName: submission.modelName,
        effort: submission.effort,
        autoMode: submission.autoMode,
        capabilities: submission.capabilities,
      };

      if (isGeneratingRef.current) {
        return enqueueMessage(submission.prompt, mergedAttachments, meta);
      }

      return dispatchMessage(submission.prompt, mergedAttachments, meta);
    },
    [dispatchMessage, enqueueMessage]
  );

  const handleStop = useCallback(() => {
    manualStopRef.current = true;
    forceRunQueuedIdRef.current = null;
    abortControllerRef.current?.abort();
  }, []);

  const handleRemoveQueued = useCallback((id: string) => {
    setQueuedMessages((prev) => prev.filter((item) => item.id !== id));
    if (forceRunQueuedIdRef.current === id) {
      forceRunQueuedIdRef.current = null;
    }
  }, []);

  const handleSendQueuedNow = useCallback(
    (id: string) => {
      const target = queuedMessagesRef.current.find((item) => item.id === id);
      if (!target) return;

      manualStopRef.current = false;
      if (isGeneratingRef.current || isGenerating) {
        forceRunQueuedIdRef.current = id;
        abortControllerRef.current?.abort();
        showToast("Stopping current run to send queued message...");
      } else {
        const dispatched = dispatchMessage(
          target.prompt,
          target.attachments,
          target.meta
        );
        if (dispatched) {
          setQueuedMessages((prev) => prev.filter((item) => item.id !== id));
        }
      }
    },
    [dispatchMessage, isGenerating, showToast]
  );

  // Automatically drain queued mid-run messages once the active run finishes
  useEffect(() => {
    if (isGenerating || isGeneratingRef.current || queuedMessages.length === 0) return;
    if (manualStopRef.current && !forceRunQueuedIdRef.current) return;

    const forcedId = forceRunQueuedIdRef.current;
    const nextItem = forcedId
      ? queuedMessages.find((item) => item.id === forcedId)
      : queuedMessages.find(
          (item) => item.sessionId === activeSessionId || item.sessionId === null
        );

    if (!nextItem) {
      forceRunQueuedIdRef.current = null;
      return;
    }

    forceRunQueuedIdRef.current = null;
    const dispatched = dispatchMessage(
      nextItem.prompt,
      nextItem.attachments,
      nextItem.meta
    );
    if (dispatched) {
      setQueuedMessages((prev) => prev.filter((item) => item.id !== nextItem.id));
    }
  }, [activeSessionId, dispatchMessage, isGenerating, queuedMessages]);

  const activeQueuedPills: QueuedPromptPill[] = useMemo(
    () =>
      queuedMessages
        .filter(
          (item) => item.sessionId === activeSessionId || item.sessionId === null
        )
        .map((item) => ({
          id: item.id,
          text: item.prompt,
          attachmentCount: item.attachments.length,
        })),
    [activeSessionId, queuedMessages]
  );

  const handleRegenerate = useCallback(
    async (assistantMessageId: string) => {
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
    },
    [activeProfile, activeSession, isGenerating, lastMeta, runAssistantTurn]
  );

  const handleModify = useCallback(
    async (assistantMessageId: string, modifier: ResponseModifier) => {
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
    },
    [activeProfile, activeSession, isGenerating, lastMeta, runAssistantTurn]
  );

  const handleEditUserMessage = useCallback(
    async (userMessageId: string, newText: string) => {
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
    },
    [activeProfile, activeSession, isGenerating, lastMeta, runAssistantTurn]
  );

  const handleNewChat = useCallback(() => {
    if (isGenerating) {
      abortControllerRef.current?.abort();
    }
    setActiveSessionId(null);
    setActiveTab("chat");
  }, [isGenerating]);

  const handleSelectProfile = useCallback(
    (profileId: string) => {
      const profile = CLI_PROFILES.find((p) => p.id === profileId);
      if (!profile) return;
      setActiveProfileId(profile.id);
      setActiveTab("chat");
      if (activeSession && activeSession.messages.length > 0) {
        setActiveSessionId(null);
      }
    },
    [activeSession]
  );

  const handleExportSession = useCallback(
    (id: string) => {
      const session = sessionsRef.current.find((s) => s.id === id);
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
    },
    [showToast]
  );

  const handleCopyText = useCallback(
    async (text: string) => {
      try {
        await navigator.clipboard.writeText(text);
        showToast("Copied to clipboard");
      } catch {
        // Ignore clipboard error
      }
    },
    [showToast]
  );

  const handleCloseMobileSidebar = useCallback(() => setMobileSidebarOpen(false), []);
  const handleCloseDesktopSidebar = useCallback(() => setDesktopSidebarOpen(false), []);
  const handleOpenBridgeSheet = useCallback(() => setBridgeSheetOpen(true), []);
  const handleOpenSkillsSheet = useCallback(() => setSkillsSheetOpen(true), []);
  const handleOpenUsageSheet = useCallback(() => setUsageSheetOpen(true), []);

  const handleRestorePromptToComposer = useCallback(
    (text: string) => {
      if (!text.trim()) return;
      setRestoreRequest({ id: Date.now(), text });
      showToast("Prompt restored to input");
    },
    [showToast]
  );

  const hydrateSessionFromServer = useCallback(
    async (sessionId: string) => {
      try {
        const recovered = await fetchTermuxSessionMessages(bridgeConfig, sessionId);
        if (!recovered || recovered.messages.length === 0) return;
        setSessions((prev) => {
          const exists = prev.some((s) => s.id === sessionId);
          if (!exists) {
            return [recovered, ...prev].sort((a, b) => b.updatedAt - a.updatedAt);
          }
          return prev.map((s) => {
            if (s.id !== sessionId) return s;

            // Never clobber an active streaming turn or unsynced local messages!
            const hasStreaming = s.messages.some((m) => m.isStreaming);
            const lastRecoveredAt =
              recovered.messages[recovered.messages.length - 1]?.createdAt ?? 0;

            // Detect trailing local messages (e.g. brand-new user prompt + streaming/failed assistant reply)
            // that are not present in the recovered server transcript.
            const recoveredUserTexts = new Set(
              recovered.messages
                .filter((m) => m.role === "user")
                .map((m) => m.text.trim())
            );

            let trailingLocal: ChatMessage[] = [];
            if (hasStreaming) {
              // Find the start of the active turn (the streaming assistant message and its user prompt)
              let activeStart = s.messages.length - 1;
              while (activeStart > 0 && s.messages[activeStart].isStreaming) {
                activeStart--;
              }
              if (s.messages[activeStart]?.role !== "user") {
                activeStart = Math.max(0, s.messages.length - 1);
              }
              trailingLocal = s.messages.slice(activeStart);
            } else {
              // Preserve any newer local messages (e.g. failed turn that never reached transcript)
              let idx = s.messages.length;
              while (idx > 0) {
                const candidate = s.messages[idx - 1];
                const isNewer = candidate.createdAt > lastRecoveredAt;
                const isUnsyncedUser =
                  candidate.role === "user" &&
                  !recoveredUserTexts.has(candidate.text.trim());
                const isErroredAssistant =
                  candidate.role === "model" && Boolean(candidate.error);
                if (isNewer && (isUnsyncedUser || isErroredAssistant)) {
                  idx--;
                } else {
                  break;
                }
              }
              if (idx < s.messages.length) {
                trailingLocal = s.messages.slice(idx);
              }
            }

            // Don't clobber if local already has at least as many messages
            if (s.messages.length >= recovered.messages.length) {
              return {
                ...s,
                serverMessageCount: Math.max(
                  s.serverMessageCount ?? 0,
                  recovered.messages.length
                ),
              };
            }

            // If a local turn was sent before hydration completed, merge history + trailing local turn
            const mergedMessages =
              trailingLocal.length > 0
                ? [...recovered.messages, ...trailingLocal]
                : recovered.messages;

            return {
              ...s,
              title: s.title || recovered.title,
              messages: mergedMessages,
              serverMessageCount: recovered.messages.length,
              updatedAt: Math.max(s.updatedAt, recovered.updatedAt),
            };
          });
        });
      } catch {
        // Non-blocking recovery
      }
    },
    [bridgeConfig]
  );

  const handleSelectSession = useCallback(
    (id: string) => {
      if (isGenerating) abortControllerRef.current?.abort();
      setActiveSessionId(id);
      setActiveTab("chat");
      const target = sessionsRef.current.find((s) => s.id === id);
      if (
        target &&
        (target.messages.length === 0 ||
          (target.serverMessageCount &&
            target.messages.length < target.serverMessageCount))
      ) {
        void hydrateSessionFromServer(id);
      }
    },
    [hydrateSessionFromServer, isGenerating]
  );

  const handleRenameSession = useCallback(
    (id: string, title: string) => {
      setSessions((prev) =>
        prev.map((s) => (s.id === id ? { ...s, title } : s))
      );
      void patchTermuxSession(bridgeConfig, id, { title });
    },
    [bridgeConfig]
  );

  const handleTogglePinSession = useCallback(
    (id: string) => {
      const current = sessionsRef.current.find((s) => s.id === id);
      const nextPinned = !current?.pinned;
      setSessions((prev) =>
        prev.map((s) => (s.id === id ? { ...s, pinned: nextPinned } : s))
      );
      void patchTermuxSession(bridgeConfig, id, { pinned: nextPinned });
    },
    [bridgeConfig]
  );

  const handleDeleteSession = useCallback(
    (id: string) => {
      setSessions((prev) => prev.filter((s) => s.id !== id));
      setActiveSessionId((curr) => (curr === id ? null : curr));
      void deleteTermuxSession(bridgeConfig, id);
    },
    [bridgeConfig]
  );

  const bridgeConnected = Boolean(bridgeHealth?.ok);

  // Keep sidebar skills count badge fresh & reconcile server-side sessions once bridge is reachable
  useEffect(() => {
    if (!bridgeConnected) return;
    let cancelled = false;

    void fetchInstalledSkills(bridgeConfig)
      .then((res) => {
        if (!cancelled) {
          setInstalledSkillsCount(res.counts.installed + res.counts.workspace);
        }
      })
      .catch(() => {
        // Non-blocking badge fetch
      });

    void fetchTermuxSessions(bridgeConfig)
      .then((serverList) => {
        if (cancelled || serverList.length === 0) return;

        const existingById = new Map(sessionsRef.current.map((s) => [s.id, s]));
        const idsToHydrate: string[] = [];
        for (const srv of serverList) {
          if (!srv.hasTranscript) continue;
          const local = existingById.get(srv.sessionId);
          if (!local || local.messages.length < srv.messageCount) {
            idsToHydrate.push(srv.sessionId);
          }
        }

        setSessions((prev) => {
          const byId = new Map(prev.map((s) => [s.id, s]));
          let changed = false;

          for (const srv of serverList) {
            if (!srv.hasTranscript) continue;
            const local = byId.get(srv.sessionId);
            if (!local) {
              changed = true;
              byId.set(srv.sessionId, {
                id: srv.sessionId,
                title: srv.title || "Recovered conversation",
                profileId: CLI_PROFILES[0].id,
                messages: [],
                pinned: Boolean(srv.pinned),
                serverMessageCount: srv.messageCount,
                createdAt: srv.createdAt,
                updatedAt: srv.updatedAt,
              });
            } else if (
              local.messages.length < srv.messageCount ||
              local.serverMessageCount !== srv.messageCount
            ) {
              changed = true;
              byId.set(srv.sessionId, {
                ...local,
                serverMessageCount: srv.messageCount,
                updatedAt: Math.max(local.updatedAt, srv.updatedAt),
              });
            }
          }

          if (!changed) return prev;
          return Array.from(byId.values()).sort((a, b) => b.updatedAt - a.updatedAt);
        });

        // Pre-hydrate up to the 3 most recent missing/out-of-sync sessions right away
        for (const sid of idsToHydrate.slice(0, 3)) {
          if (!cancelled) {
            void hydrateSessionFromServer(sid);
          }
        }
      })
      .catch(() => {
        // Non-blocking session sync
      });

    return () => {
      cancelled = true;
    };
  }, [bridgeConnected, bridgeConfig, hydrateSessionFromServer]);
  const messages = activeSession?.messages || [];
  const lastMessage = messages[messages.length - 1];
  const lastStep =
    lastMessage?.thinkingSteps && lastMessage.thinkingSteps.length > 0
      ? lastMessage.thinkingSteps[lastMessage.thinkingSteps.length - 1]
      : undefined;
  const streamingScrollTrigger = lastMessage
    ? `${lastMessage.id}:${lastMessage.text.length}:${lastMessage.thinkingSteps?.length ?? 0}:${lastStep?.status ?? ""}`
    : "";

  // Follow incoming steps & tokens smoothly without fighting queued smooth-scroll animations
  useEffect(() => {
    if (!isGenerating || !isNearBottomRef.current) return;
    const el = scrollContainerRef.current;
    if (!el) return;
    const id = requestAnimationFrame(() => {
      el.scrollTop = el.scrollHeight;
    });
    return () => cancelAnimationFrame(id);
  }, [isGenerating, streamingScrollTrigger]);
  const chatPreviewUrls = useMemo(
    () => extractLocalUrlsFromMessages(messages),
    [messages]
  );
  const { lastAssistantId, prevUserPrompts } = useMemo(() => {
    let lastId: string | undefined;
    let lastUserText: string | undefined;
    const map = new Map<string, string | undefined>();
    for (const m of messages) {
      if (m.role === "user") {
        lastUserText = m.text;
      } else {
        lastId = m.id;
        map.set(m.id, lastUserText);
      }
    }
    return { lastAssistantId: lastId, prevUserPrompts: map };
  }, [messages]);

  const handleSelectWelcomeSuggestion = useCallback(
    (prompt: string) => {
      dispatchMessage(prompt, [], lastMeta);
    },
    [dispatchMessage, lastMeta]
  );

  return (
    <div className="h-full w-full flex overflow-hidden bg-white dark:bg-[#0a0a0a] text-[#111318] dark:text-[#f4f4f5]">
      <Sidebar
        openMobile={mobileSidebarOpen}
        openDesktop={desktopSidebarOpen}
        onCloseMobile={handleCloseMobileSidebar}
        onCloseDesktop={handleCloseDesktopSidebar}
        sessions={sessions}
        activeSessionId={activeSessionId}
        profiles={CLI_PROFILES}
        activeProfileId={activeProfile.id}
        bridgeConnected={bridgeConnected}
        bridgeUrl={bridgeConfig.url}
        bridgeCwd={bridgeHealth?.cwd || bridgeConfig.cwd}
        theme={theme}
        orbPresetId={orbPresetId}
        glassPresetId={glassPresetId}
        activeTab={activeTab}
        onSelectTab={handleSelectTab}
        onNewChat={handleNewChat}
        onSelectSession={handleSelectSession}
        onSelectProfile={handleSelectProfile}
        onRenameSession={handleRenameSession}
        onTogglePinSession={handleTogglePinSession}
        onDeleteSession={handleDeleteSession}
        onExportSession={handleExportSession}
        onOpenBridge={handleOpenBridgeSheet}
        onOpenSkills={handleOpenSkillsSheet}
        onOpenUsage={handleOpenUsageSheet}
        installedSkillsCount={installedSkillsCount}
        onSetTheme={setTheme}
        onChangeOrbPreset={setOrbPresetId}
        onChangeGlassPreset={setGlassPresetId}
      />

      {/* Main workspace stage */}
      <div className="flex-1 flex flex-col min-w-0 h-full relative bg-white dark:bg-[#0a0a0a]">
        {/* Solid flat top bar */}
        <header
          className={`shrink-0 bg-white dark:bg-[#0a0a0a] px-3 sm:px-4 pt-safe z-20 transition-colors border-b ${
            isScrolled && activeTab === "chat" && messages.length > 0
              ? "border-[#e4e4e7] dark:border-[#1c1c20]"
              : "border-transparent"
          }`}
        >
          <div className="h-[54px] grid grid-cols-[1fr_auto_1fr] items-center gap-2">
            {/* Left: flat circular hamburger button */}
            <div className="flex items-center justify-start">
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
                className="h-10 w-10 rounded-full bg-[#f4f4f6] dark:bg-[#161618] border border-[#e4e4e7] dark:border-[#242429] hover:bg-[#eaeaee] dark:hover:bg-[#222227] flex items-center justify-center text-[#111318] dark:text-[#e4e4e7] transition-colors duration-150 active:scale-95 cursor-pointer shrink-0"
              >
                <Menu className="w-[18px] h-[18px]" strokeWidth={2} />
              </button>
            </div>

            {/* Center: flat pill segmented control ("Chat" / "Preview") */}
            <div
              role="tablist"
              aria-label="Workspace view"
              className="bg-[#f4f4f6] dark:bg-[#161618] border border-[#e4e4e7] dark:border-[#242429] inline-flex items-center p-1 h-10 rounded-full shrink-0"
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
                    className={`relative h-8 px-4 rounded-full text-[13px] font-medium transition-colors duration-150 cursor-pointer whitespace-nowrap shrink-0 ${
                      selected
                        ? "text-[#111318] dark:text-[#ffffff]"
                        : "text-[#71717a] dark:text-[#71717a] hover:text-[#111318] dark:hover:text-[#d4d4d8]"
                    }`}
                  >
                    {selected && (
                      <motion.span
                        layoutId="workspace-tab-pill"
                        transition={{ type: "spring", stiffness: 460, damping: 34 }}
                        className="absolute inset-0 rounded-full bg-white dark:bg-[#2b2b30]"
                      />
                    )}
                    <span className="relative z-10 capitalize">{tabKey}</span>
                  </button>
                );
              })}
            </div>

            {/* Right: solid green status dot + icon button in one flat pill */}
            <div className="flex items-center justify-end">
              <div className="bg-[#f4f4f6] dark:bg-[#161618] border border-[#e4e4e7] dark:border-[#242429] rounded-full h-10 px-1.5 inline-flex items-center gap-0.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setBridgeSheetOpen(true)}
                  aria-label={
                    !bridgeConnected
                      ? "Termux offline — open bridge settings"
                      : isGenerating
                        ? "Agent working — open bridge settings"
                        : "Ready — open bridge settings"
                  }
                  title={
                    !bridgeConnected
                      ? "Offline"
                      : isGenerating
                        ? "Working…"
                        : "Idle / Ready"
                  }
                  className="h-8 w-7 rounded-full flex items-center justify-center hover:bg-[#eaeaee] dark:hover:bg-[#242428] transition-colors duration-150 active:scale-95 cursor-pointer shrink-0"
                >
                  <span
                    className={`w-2 h-2 rounded-full ${
                      !bridgeConnected
                        ? "bg-[#ef4444]"
                        : isGenerating
                          ? "bg-[#f59e0b]"
                          : "bg-[#22c55e]"
                    }`}
                  />
                </button>

                <button
                  type="button"
                  onClick={handleNewChat}
                  aria-label="New chat"
                  title="New chat"
                  className="h-8 w-8 rounded-full flex items-center justify-center text-[#111318] dark:text-[#e4e4e7] hover:bg-[#eaeaee] dark:hover:bg-[#242428] transition-colors duration-150 active:scale-95 cursor-pointer shrink-0"
                >
                  <SquarePen className="w-[16px] h-[16px]" strokeWidth={1.9} />
                </button>
              </div>
            </div>
          </div>
        </header>

        {/* Chat view */}
        <div
          className={
            activeTab === "chat"
              ? "flex-1 min-h-0 flex flex-col relative bg-white dark:bg-[#0a0a0a]"
              : "hidden"
          }
        >
          <div className="flex-1 min-h-0 relative flex flex-col">
            <main
              ref={scrollContainerRef}
              onScroll={handleScroll}
              className="flex-1 overflow-y-auto chat-scroll flex flex-col"
            >
              {messages.length === 0 ? (
                <div className="flex-1 flex flex-col py-4">
                  <WelcomeScreen
                    bridgeConnected={bridgeConnected}
                    workspaceCwd={bridgeHealth?.cwd || bridgeConfig.cwd}
                    onSelectSuggestion={handleSelectWelcomeSuggestion}
                    onOpenBridge={handleOpenBridgeSheet}
                  />
                </div>
              ) : (
                <div className="w-full max-w-3xl mx-auto px-4 sm:px-6 pt-3 pb-6 space-y-4">
                  {messages.map((msg) => (
                    <MessageItem
                      key={msg.id}
                      message={msg}
                      previousUserPrompt={
                        msg.role === "model" ? prevUserPrompts.get(msg.id) : undefined
                      }
                      isLastAssistant={msg.id === lastAssistantId}
                      isGenerating={isGenerating}
                      bridgeConfig={bridgeConfig}
                      bridgeConnected={bridgeConnected}
                      orbPresetId={orbPresetId}
                      onCopyText={handleCopyText}
                      onRegenerate={handleRegenerate}
                      onModify={handleModify}
                      onEditUserMessage={handleEditUserMessage}
                      onRestorePrompt={handleRestorePromptToComposer}
                      onOpenBridge={handleOpenBridgeSheet}
                    />
                  ))}

                  <LiveToolStatusBar
                    steps={
                      lastMessage?.role === "model" && lastMessage.text.length > 0
                        ? lastMessage.thinkingSteps
                        : undefined
                    }
                    isGenerating={isGenerating}
                  />
                </div>
              )}
            </main>

            <AnimatePresence>
              {showScrollDown && messages.length > 0 && (
                <motion.button
                  type="button"
                  initial={{ opacity: 0, y: 10, scale: 0.92 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 8, scale: 0.92 }}
                  transition={{ duration: 0.16 }}
                  onClick={() => scrollToBottom(true)}
                  aria-label="Scroll to latest message"
                  className="absolute right-4 sm:right-8 bottom-3 z-20 h-10 w-10 rounded-full bg-[#f4f4f6] dark:bg-[#1c1c20] border border-[#e4e4e7] dark:border-[#2c2c32] flex items-center justify-center text-[#111318] dark:text-[#f4f4f5] active:scale-95 transition-transform cursor-pointer"
                >
                  <ArrowDown className="w-4 h-4" />
                </motion.button>
              )}
            </AnimatePresence>
          </div>

          {/* Solid flat bottom composer dock */}
          <div className="shrink-0 bg-white dark:bg-[#0a0a0a] z-20">
            {isGenerating && (
              <div
                aria-hidden="true"
                className="h-[2px] w-full bg-[#e4e4e7] dark:bg-[#1a1a1e] overflow-hidden"
              >
                <div className="h-full w-1/3 bg-zinc-900 dark:bg-zinc-200 animate-flat-progress" />
              </div>
            )}
            <AIComposer
              embedded
              initialTheme={theme}
              showUpgradeBanner={false}
              showWalkthroughControl={false}
              isGenerating={isGenerating}
              onStop={handleStop}
              queuedMessages={activeQueuedPills}
              onRemoveQueued={handleRemoveQueued}
              onSendQueuedNow={handleSendQueuedNow}
              bridgeConfig={bridgeConfig}
              bridgeConnected={bridgeConnected}
              onOpenBridge={handleOpenBridgeSheet}
              draftKey={activeSessionId}
              restoreRequest={restoreRequest}
              onSubmit={handleComposerSubmit}
            />
          </div>
        </div>

        {/* Preview view — mounted on first open and kept alive when switching back to Chat */}
        {hasOpenedPreview && (
          <div
            className={
              activeTab === "preview"
                ? "flex-1 min-h-0 flex flex-col overflow-hidden bg-white dark:bg-[#0a0a0a]"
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

      <SkillsSheet
        open={skillsSheetOpen}
        config={bridgeConfig}
        bridgeConnected={bridgeConnected}
        onClose={() => setSkillsSheetOpen(false)}
        onOpenBridge={handleOpenBridgeSheet}
        onNotify={showToast}
        onSkillsCountChange={setInstalledSkillsCount}
      />

      <UsageSheet
        open={usageSheetOpen}
        config={bridgeConfig}
        bridgeConnected={bridgeConnected}
        sessions={sessions}
        onClose={() => setUsageSheetOpen(false)}
        onOpenBridge={handleOpenBridgeSheet}
      />

      <AnimatePresence>
        {toast && (
          <motion.div
            role="status"
            initial={{ opacity: 0, y: -12, scale: 0.94 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -8, scale: 0.94 }}
            transition={{ type: "spring", stiffness: 440, damping: 32 }}
            className="fixed top-16 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-full bg-[#f4f4f6] dark:bg-[#1c1c20] border border-[#e4e4e7] dark:border-[#2c2c32] text-[#111318] dark:text-[#f4f4f5] text-xs font-medium whitespace-nowrap"
          >
            {toast}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
