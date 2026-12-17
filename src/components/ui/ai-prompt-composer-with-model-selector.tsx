import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowUp,
  BookOpen,
  Camera,
  Check,
  ChevronDown,
  ChevronRight,
  Clipboard,
  Clock,
  CornerDownLeft,
  FileCode2,
  FileText,
  FolderGit2,
  FolderOpen,
  ImagePlus,
  Link2,
  Mic,
  Orbit,
  Paperclip,
  Plus,
  Search,
  Sparkles,
  Square,
  Star,
  Terminal,
  X,
} from 'lucide-react';
import type { Attachment, TermuxBridgeConfig, TermuxFileEntry } from '../../types';
import { SLASH_COMMANDS } from '../../lib/profiles';
import { convertFileToAttachment } from '../../lib/fileAttachments';
import {
  attachmentToPastedBlock,
  createPastedAttachment,
  isPastedAttachment,
  shouldInterceptAsPastedBlock,
} from '../../lib/pastedContent';
import { loadComposerDraft, saveComposerDraft } from '../../lib/storage';
import { listTermuxFiles, readTermuxFile } from '../../lib/termuxBridge';

export type ThemeMode = 'dark' | 'light';
export type ComposerMode = 'Plan' | 'Ask' | 'Build';
export type EffortLevel = 'Low' | 'Medium' | 'High' | 'Max';
export type AntigravityCapabilityId =
  | 'shell'
  | 'codebase'
  | 'deep_research'
  | 'canvas'
  | 'agent_plan';
type ProviderType = 'gemini' | 'claude' | 'antigravity';
type ModelFilterTab = 'fav' | 'all';

export interface AIComposerSubmission {
  prompt: string;
  mode: ComposerMode;
  modelId: string;
  modelName: string;
  effort: EffortLevel;
  autoMode: boolean;
  capabilities?: AntigravityCapabilityId[];
  attachedFiles: string[];
  files: File[];
  preloadedAttachments?: Attachment[];
  termuxAttachments?: Attachment[];
}

export interface QueuedPromptPill {
  id: string;
  text: string;
  attachmentCount?: number;
}

export interface AIComposerProps {
  /** Theme applied on mount and whenever the prop changes. */
  initialTheme?: ThemeMode;
  /** Render compactly inside an existing chat layout instead of a full-screen demo canvas. */
  embedded?: boolean;
  /** Show the optional upgrade banner below the composer. */
  showUpgradeBanner?: boolean;
  /** Show the interactive walkthrough button. */
  showWalkthroughControl?: boolean;
  /** Whether a response is currently streaming. */
  isGenerating?: boolean;
  /** Stop active generation. */
  onStop?: () => void;
  /** Queued messages waiting to run next or be injected into the active session. */
  queuedMessages?: QueuedPromptPill[];
  /** Remove a queued message pill. */
  onRemoveQueued?: (id: string) => void;
  /** Interrupt the active run and send this queued message immediately. */
  onSendQueuedNow?: (id: string) => void;
  /** Optional Termux backend config for browsing workspace files from the composer. */
  bridgeConfig?: TermuxBridgeConfig;
  bridgeConnected?: boolean;
  onOpenBridge?: () => void;
  /** Session key used to persist & restore unsent prompt drafts across reloads. */
  draftKey?: string | null;
  /** External request to restore a prompt (e.g. from a failed turn) back into the composer. */
  restoreRequest?: { id: number; text: string } | null;
  /** Receives the prompt and selected browser File objects; return false or throw to preserve the draft. */
  onSubmit?: (submission: AIComposerSubmission) => boolean | void | Promise<boolean | void>;
}

interface ModelOption {
  id: string;
  name: string;
  effort: EffortLevel;
  provider: ProviderType;
  isFav: boolean;
  efforts: EffortLevel[];
}

interface ContextTagOption {
  tag: string;
  category: string;
}

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  0: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionErrorEventLike {
  error: string;
}

interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: ((ev: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

const INITIAL_MODELS: ModelOption[] = [
  {
    id: 'gemini-4-carbon',
    name: 'Gemini 4 Carbon',
    effort: 'Low',
    provider: 'gemini',
    isFav: true,
    efforts: ['Low', 'Medium', 'High'],
  },
  {
    id: 'gemini-4-neon',
    name: 'Gemini 4 Neon',
    effort: 'Medium',
    provider: 'gemini',
    isFav: true,
    efforts: ['Low', 'Medium', 'High', 'Max'],
  },
  {
    id: 'gemini-4-hydrogen',
    name: 'Gemini 4 Hydrogen',
    effort: 'High',
    provider: 'gemini',
    isFav: false,
    efforts: ['Low', 'Medium', 'High', 'Max'],
  },
  {
    id: 'orchestrator',
    name: 'Orchestrator',
    effort: 'High',
    provider: 'antigravity',
    isFav: false,
    efforts: ['Low', 'Medium', 'High'],
  },
  {
    id: 'claude-sonnet-5-5',
    name: 'Claude Sonnet 5.5',
    effort: 'High',
    provider: 'claude',
    isFav: true,
    efforts: ['Low', 'Medium', 'High'],
  },
  {
    id: 'claude-opus-5-5',
    name: 'Claude Opus 5.5',
    effort: 'High',
    provider: 'claude',
    isFav: false,
    efforts: ['Low', 'Medium', 'High'],
  },
];

const DEFAULT_MODEL_STORAGE_KEY = 'ai_composer_default_model_v1';

interface SavedModelSelection {
  modelId: string;
  effort?: EffortLevel;
  autoMode?: boolean;
  effortsByModel?: Record<string, EffortLevel>;
}

function loadSavedModelSelection(): SavedModelSelection | null {
  try {
    const raw = localStorage.getItem(DEFAULT_MODEL_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SavedModelSelection;
    if (parsed && typeof parsed.modelId === 'string') {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

function saveModelSelection(selection: SavedModelSelection): void {
  try {
    localStorage.setItem(DEFAULT_MODEL_STORAGE_KEY, JSON.stringify(selection));
  } catch {
    // Ignore storage errors
  }
}

const CONTEXT_OPTIONS: ContextTagOption[] = [
  { tag: '@codebase', category: 'Workspace' },
  { tag: '@docs', category: 'References' },
  { tag: '@terminal', category: 'Last output' },
];

const ALL_MODES: ComposerMode[] = ['Plan', 'Ask', 'Build'];

interface AntigravityCapabilityOption {
  id: AntigravityCapabilityId;
  title: string;
  subtitle: string;
  chipLabel: string;
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
  suggestedMode?: ComposerMode;
}

const ANTIGRAVITY_CAPABILITIES: AntigravityCapabilityOption[] = [
  {
    id: 'shell',
    title: 'Run shell',
    subtitle: 'Execute commands in Termux',
    chipLabel: 'Shell',
    icon: Terminal,
    suggestedMode: 'Build',
  },
  {
    id: 'codebase',
    title: 'Codebase index',
    subtitle: 'Inspect repo, git diff, and symbols',
    chipLabel: 'Codebase',
    icon: FolderGit2,
  },
  {
    id: 'canvas',
    title: 'Canvas & diffs',
    subtitle: 'Draft code, patches, or specs',
    chipLabel: 'Canvas',
    icon: FileCode2,
    suggestedMode: 'Build',
  },
  {
    id: 'deep_research',
    title: 'Deep research',
    subtitle: 'Multi-step docs and web analysis',
    chipLabel: 'Deep research',
    icon: Orbit,
  },
  {
    id: 'agent_plan',
    title: 'Agent plan',
    subtitle: 'Step-by-step architecture and tasks',
    chipLabel: 'Agent plan',
    icon: BookOpen,
    suggestedMode: 'Plan',
  },
];

function ProviderBadgeIcon({ provider }: { provider: ProviderType }) {
  if (provider === 'gemini') {
    // Official Google Gemini 4-point sparkle with brand gradient
    return (
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <defs>
          <linearGradient id="gemini-sparkle-grad" x1="2" y1="2" x2="22" y2="22" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#4285F4" />
            <stop offset="50%" stopColor="#9B72CB" />
            <stop offset="100%" stopColor="#D96570" />
          </linearGradient>
        </defs>
        <path
          d="M12 2C12 7.523 16.477 12 22 12C16.477 12 12 16.477 12 22C12 16.477 7.523 12 2 12C7.523 12 12 7.523 12 2Z"
          fill="url(#gemini-sparkle-grad)"
        />
      </svg>
    );
  }

  if (provider === 'claude') {
    // Official Anthropic Claude terracotta starburst
    return (
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path
          d="M12 2.2v6.6M12 15.2v6.6M2.2 12h6.6M15.2 12h6.6M4.9 4.9l4.7 4.7M14.4 14.4l4.7 4.7M19.1 4.9l-4.7 4.7M9.6 14.4l-4.7 4.7M8.2 2.9l2.6 6.1M13.2 15l2.6 6.1M2.9 15.8l6.1-2.6M15 10.8l6.1-2.6"
          stroke="#D97757"
          strokeWidth="1.9"
          strokeLinecap="round"
        />
      </svg>
    );
  }

  // Antigravity Orchestrator mark
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id="ag-orch-grad" x1="3" y1="20" x2="21" y2="4" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#38BDF8" />
          <stop offset="100%" stopColor="#818CF8" />
        </linearGradient>
      </defs>
      <path
        d="M5.5 18.5L12 4.5L18.5 18.5"
        stroke="url(#ag-orch-grad)"
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M8.5 14.2C10.4 12.6 13.6 12.6 15.5 14.2"
        stroke="url(#ag-orch-grad)"
        strokeWidth="1.9"
        strokeLinecap="round"
      />
    </svg>
  );
}

function CheckmarkIcon() {
  return (
    <svg
      width="15"
      height="15"
      viewBox="0 0 16 16"
      fill="none"
      className="shrink-0 text-[var(--aic-text-primary)]"
      aria-hidden="true"
    >
      <path
        d="M3.2 8.5L6.5 11.8L13 4.5"
        stroke="currentColor"
        strokeWidth="1.65"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export default function AIComposer({
  initialTheme,
  embedded = false,
  showUpgradeBanner = false,
  showWalkthroughControl = false,
  isGenerating = false,
  onStop,
  queuedMessages = [],
  onRemoveQueued,
  onSendQueuedNow,
  bridgeConfig,
  bridgeConnected = false,
  onOpenBridge,
  draftKey = null,
  restoreRequest = null,
  onSubmit,
}: AIComposerProps = {}) {
  const [theme, setThemeState] = useState<ThemeMode>(initialTheme ?? 'dark');
  const [promptText, setPromptText] = useState<string>(() =>
    loadComposerDraft(draftKey)
  );
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [mode, setMode] = useState<ComposerMode>('Build');
  const [modeMenuOpen, setModeMenuOpen] = useState<boolean>(false);

  const initialSelection = useMemo(() => loadSavedModelSelection(), []);

  const [autoMode, setAutoMode] = useState<boolean>(() => Boolean(initialSelection?.autoMode));
  const [modelMenuOpen, setModelMenuOpen] = useState<boolean>(false);
  const [searchRevealed, setSearchRevealed] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [modelFilterTab, setModelFilterTab] = useState<ModelFilterTab>('fav');
  const [models, setModels] = useState<ModelOption[]>(() => {
    const savedEfforts = initialSelection?.effortsByModel;
    return INITIAL_MODELS.map((m) => {
      const savedEffort = savedEfforts?.[m.id];
      if (savedEffort && m.efforts.includes(savedEffort)) {
        return { ...m, effort: savedEffort };
      }
      if (
        initialSelection?.modelId === m.id &&
        initialSelection.effort &&
        m.efforts.includes(initialSelection.effort)
      ) {
        return { ...m, effort: initialSelection.effort };
      }
      return m;
    });
  });
  const [activeModelId, setActiveModelId] = useState<string>(() => {
    if (
      initialSelection?.modelId &&
      INITIAL_MODELS.some((m) => m.id === initialSelection.modelId)
    ) {
      return initialSelection.modelId;
    }
    return 'gemini-4-carbon';
  });
  const [hoveredModelId, setHoveredModelId] = useState<string | null>(null);
  const [modelMenuPointerReady, setModelMenuPointerReady] = useState<boolean>(false);
  const [autoPillHovered, setAutoPillHovered] = useState<boolean>(false);

  const [localAttachments, setLocalAttachments] = useState<Attachment[]>([]);
  const [readingFilesCount, setReadingFilesCount] = useState<number>(0);
  const [termuxAttachments, setTermuxAttachments] = useState<Attachment[]>([]);
  const [activeCapabilities, setActiveCapabilities] = useState<AntigravityCapabilityId[]>([]);
  const [attachMenuOpen, setAttachMenuOpen] = useState<boolean>(false);

  // Termux workspace browser modal
  const [showTermuxBrowser, setShowTermuxBrowser] = useState<boolean>(false);
  const [termuxDir, setTermuxDir] = useState<string>('');
  const [termuxParent, setTermuxParent] = useState<string>('');
  const [termuxItems, setTermuxItems] = useState<TermuxFileEntry[]>([]);
  const [loadingFiles, setLoadingFiles] = useState<boolean>(false);
  const [filesError, setFilesError] = useState<string | null>(null);

  const [isRecording, setIsRecording] = useState<boolean>(false);
  const [recordingSeconds, setRecordingSeconds] = useState<number>(0);

  const [bannerDismissed, setBannerDismissed] = useState<boolean>(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [contextMenuOpen, setContextMenuOpen] = useState<boolean>(false);

  // Walkthrough tour state
  const [isPlayingTour, setIsPlayingTour] = useState<boolean>(false);
  const [tourHoverAutoPill, setTourHoverAutoPill] = useState<boolean>(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const promptInputRef = useRef<HTMLTextAreaElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const basePromptBeforeVoiceRef = useRef<string>('');
  const isHoveringModelRowRef = useRef<boolean>(false);
  const isHoveringEffortMenuRef = useRef<boolean>(false);
  const hideEffortTimerRef = useRef<number | null>(null);
  const tourTimersRef = useRef<number[]>([]);
  const isSubmittingRef = useRef<boolean>(false);
  const promptTextRef = useRef<string>(promptText);
  promptTextRef.current = promptText;
  const draftKeyRef = useRef<string | null>(draftKey);
  const prevDraftKeyRef = useRef<string | null>(draftKey);
  const lastRestoreIdRef = useRef<number | null>(null);

  // Sync draft bucket when switching between chats (without saving a just-submitted prompt back to __new__)
  useEffect(() => {
    const prevKey = prevDraftKeyRef.current;
    if (prevKey !== draftKey) {
      if (!isSubmittingRef.current) {
        saveComposerDraft(prevKey, promptTextRef.current);
      }
      prevDraftKeyRef.current = draftKey;
      draftKeyRef.current = draftKey;
      if (!isSubmittingRef.current) {
        setPromptText(loadComposerDraft(draftKey));
      }
    }
  }, [draftKey]);

  // Auto-save unsent draft to localStorage so refreshes or mobile WebView kills never lose long prompts
  useEffect(() => {
    const id = window.setTimeout(() => {
      saveComposerDraft(draftKeyRef.current, promptText);
    }, 180);
    return () => window.clearTimeout(id);
  }, [promptText]);

  // Flush draft immediately when tab is hidden or unloaded
  useEffect(() => {
    const flushDraft = () => {
      const liveText = promptInputRef.current?.value ?? promptTextRef.current;
      saveComposerDraft(draftKeyRef.current, liveText);
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flushDraft();
    };
    window.addEventListener('pagehide', flushDraft);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', flushDraft);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  // Support restoring a prompt back into the composer (e.g. from a failed turn)
  useEffect(() => {
    if (!restoreRequest || restoreRequest.id === lastRestoreIdRef.current) return;
    lastRestoreIdRef.current = restoreRequest.id;
    const textToRestore = restoreRequest.text || '';
    if (!textToRestore) return;
    setPromptText((prev) => {
      const existing = prev.trim();
      if (!existing) return textToRestore;
      if (existing === textToRestore.trim()) return prev;
      return `${prev}\n\n${textToRestore}`;
    });
    saveComposerDraft(draftKeyRef.current, textToRestore);
    window.requestAnimationFrame(() => {
      const el = promptInputRef.current;
      if (el) {
        el.focus();
        const len = el.value.length;
        el.setSelectionRange(len, len);
      }
    });
  }, [restoreRequest]);

  // Load saved favorite models on mount
  useEffect(() => {
    try {
      const savedFavs = localStorage.getItem('ai_composer_fav_models');
      if (savedFavs) {
        const parsed: unknown = JSON.parse(savedFavs);
        if (Array.isArray(parsed)) {
          setModels((prev) => {
            const hasAnyMatch = prev.some((m) => parsed.includes(m.id));
            if (!hasAnyMatch) return prev;
            return prev.map((m) => ({
              ...m,
              isFav: parsed.includes(m.id),
            }));
          });
        }
      }
    } catch {
      // Ignore storage access errors
    }
  }, []);

  // Persist selected default model, effort levels, and autoMode across reloads & new chats
  useEffect(() => {
    if (isPlayingTour) return;
    const current = models.find((m) => m.id === activeModelId) || models[0];
    const effortsByModel: Record<string, EffortLevel> = {};
    for (const m of models) {
      effortsByModel[m.id] = m.effort;
    }
    saveModelSelection({
      modelId: current.id,
      effort: current.effort,
      autoMode,
      effortsByModel,
    });
  }, [activeModelId, autoMode, models, isPlayingTour]);

  useEffect(() => {
    if (initialTheme) setThemeState(initialTheme);
  }, [initialTheme]);

  // Auto-resize textarea
  useEffect(() => {
    const el = promptInputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 168)}px`;
  }, [promptText]);

  // Recording interval
  useEffect(() => {
    if (!isRecording) return;
    const intervalId = window.setInterval(() => {
      setRecordingSeconds((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(intervalId);
  }, [isRecording]);

  // Auto-dismiss local toast
  useEffect(() => {
    if (!toastMessage) return;
    const id = window.setTimeout(() => setToastMessage(null), 2600);
    return () => window.clearTimeout(id);
  }, [toastMessage]);

  // Cleanup recognition on unmount
  useEffect(() => {
    return () => {
      recognitionRef.current?.abort();
    };
  }, []);

  // Global click-outside handler to close open popovers
  useEffect(() => {
    const handleGlobalClick = () => {
      setModeMenuOpen(false);
      setModelMenuOpen(false);
      setHoveredModelId(null);
      setContextMenuOpen(false);
      setAttachMenuOpen(false);
    };
    window.addEventListener('click', handleGlobalClick);
    return () => window.removeEventListener('click', handleGlobalClick);
  }, []);

  const clearHideEffortTimeout = useCallback(() => {
    if (hideEffortTimerRef.current !== null) {
      window.clearTimeout(hideEffortTimerRef.current);
      hideEffortTimerRef.current = null;
    }
  }, []);

  const scheduleHideEffortSubmenu = useCallback(() => {
    clearHideEffortTimeout();
    hideEffortTimerRef.current = window.setTimeout(() => {
      if (!isHoveringEffortMenuRef.current && !isHoveringModelRowRef.current) {
        setHoveredModelId(null);
      }
    }, 80);
  }, [clearHideEffortTimeout]);

  const orderedModes = useMemo(() => {
    const inactive = ALL_MODES.filter((m) => m !== mode);
    return [...inactive, mode];
  }, [mode]);

  const activeModel = useMemo(
    () => models.find((m) => m.id === activeModelId) || models[0],
    [models, activeModelId]
  );

  const favCount = useMemo(() => models.filter((m) => m.isFav).length, [models]);

  const visibleModels = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return models.filter((m) => {
      const matchesTab = modelFilterTab === 'fav' ? m.isFav : true;
      const matchesSearch =
        m.name.toLowerCase().includes(q) || m.effort.toLowerCase().includes(q);
      return matchesTab && matchesSearch;
    });
  }, [models, modelFilterTab, searchQuery]);

  const hoveredModel = useMemo(
    () => (hoveredModelId ? models.find((m) => m.id === hoveredModelId) || null : null),
    [models, hoveredModelId]
  );

  const effortBottomOffsetPx = useMemo(() => {
    if (!hoveredModelId) return 0;
    const idx = visibleModels.findIndex((m) => m.id === hoveredModelId);
    if (idx < 0) return 0;
    const rowsFromBottom = visibleModels.length - 1 - idx;
    return rowsFromBottom <= 1 ? 0 : Math.min(96, (rowsFromBottom - 1) * 24);
  }, [visibleModels, hoveredModelId]);

  const isEffortMenuVisible =
    modelMenuOpen && searchQuery.trim().length === 0 && hoveredModel !== null;

  const showSlashMenu =
    promptText.startsWith('/') && !promptText.includes(' ') && !promptText.includes('\n');
  const filteredSlash = showSlashMenu
    ? SLASH_COMMANDS.filter((c) =>
        c.command.toLowerCase().startsWith(promptText.toLowerCase())
      )
    : [];

  const handleToggleFavStar = (e: React.MouseEvent, targetId: string) => {
    e.stopPropagation();
    setModels((prev) => {
      const updated = prev.map((m) => {
        if (m.id !== targetId) return m;
        return { ...m, isFav: !m.isFav };
      });
      const targetAfter = updated.find((m) => m.id === targetId);
      if (targetAfter?.isFav) {
        setActiveModelId(targetId);
        setAutoMode(false);
      }
      try {
        const favIds = updated.filter((m) => m.isFav).map((m) => m.id);
        localStorage.setItem('ai_composer_fav_models', JSON.stringify(favIds));
      } catch {
        // Ignore storage errors
      }
      return updated;
    });
  };

  const handleSelectModel = (e: React.MouseEvent, modelId: string) => {
    e.stopPropagation();
    setActiveModelId(modelId);
    setAutoMode(false);
    setModelMenuOpen(false);
    setHoveredModelId(null);
  };

  const handleSelectEffort = (
    e: React.MouseEvent,
    targetModelId: string,
    effort: EffortLevel
  ) => {
    e.stopPropagation();
    setModels((prev) =>
      prev.map((m) => (m.id === targetModelId ? { ...m, effort } : m))
    );
    setActiveModelId(targetModelId);
    setAutoMode(false);
  };

  const handleOpenModelMenu = (e: React.MouseEvent) => {
    e.stopPropagation();
    setModeMenuOpen(false);
    setContextMenuOpen(false);
    setAttachMenuOpen(false);

    const nextOpen = !modelMenuOpen;
    setModelMenuOpen(nextOpen);
    if (nextOpen) {
      setModelFilterTab('fav');
      setHoveredModelId(null);
      setModelMenuPointerReady(false);
      setSearchRevealed(false);
      setSearchQuery('');
      window.setTimeout(() => {
        setSearchRevealed(true);
      }, 120);
    }
  };

  const handleToggleAutoInMenu = (e: React.MouseEvent) => {
    e.stopPropagation();
    const nextAuto = !autoMode;
    setAutoMode(nextAuto);
    if (nextAuto) {
      window.setTimeout(() => {
        setModelMenuOpen(false);
        setHoveredModelId(null);
      }, 160);
    }
  };

  const handlePromptChange = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    const val = e.target.value;
    setPromptText(val);
    setContextMenuOpen(/(?:^|\s)@$/.test(val));
  };

  const handleInsertContextTag = (e: React.MouseEvent, tag: string) => {
    e.stopPropagation();
    setPromptText((prev) => prev.replace(/@$/, `${tag} `));
    setContextMenuOpen(false);
    promptInputRef.current?.focus();
  };

  const ingestLocalFiles = async (incoming: File[], resetInput?: () => void) => {
    setReadingFilesCount((c) => c + incoming.length);
    const loaded: Attachment[] = [];
    const failedNames: string[] = [];

    try {
      for (let idx = 0; idx < incoming.length; idx++) {
        const file = incoming[idx];
        const fallbackName =
          file.name || `image-${Date.now()}-${idx + 1}.png`;
        try {
          // Read bytes IMMEDIATELY while Android's content:// picker grant is fresh
          const att = await convertFileToAttachment(file, fallbackName);
          loaded.push(att);
        } catch {
          failedNames.push(fallbackName);
        }
      }
    } finally {
      // Only reset <input type="file"> AFTER reading completes so Chromium Android
      // never revokes the underlying File/content URI mid-read.
      resetInput?.();
      setReadingFilesCount((c) => Math.max(0, c - incoming.length));
    }

    if (loaded.length > 0) {
      setLocalAttachments((prev) => [...prev, ...loaded]);
    }
    if (failedNames.length > 0) {
      setToastMessage(
        failedNames.length === 1
          ? `Could not read "${failedNames[0]}". Try picking it again.`
          : `Could not read ${failedNames.length} files. Try picking them again.`
      );
    }
  };

  const handleLocalFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const input = e.target;
    const fileList = input.files;
    if (!fileList || fileList.length === 0) return;
    const incoming = Array.from(fileList).slice(0, 6);
    setAttachMenuOpen(false);
    void ingestLocalFiles(incoming, () => {
      input.value = '';
    });
  };

  const handleTextareaPaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.items;
    const pastedFiles: File[] = [];
    if (items && items.length > 0) {
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        if (item.kind === 'file') {
          const file = item.getAsFile();
          if (file) pastedFiles.push(file);
        }
      }
    }
    if (pastedFiles.length > 0) {
      e.preventDefault();
      const incoming = pastedFiles.slice(0, 6);
      void ingestLocalFiles(incoming);
      return;
    }

    const pastedText = e.clipboardData?.getData('text/plain') || '';
    if (shouldInterceptAsPastedBlock(pastedText)) {
      e.preventDefault();
      const pastedAtt = createPastedAttachment(pastedText);
      setLocalAttachments((prev) => [...prev, pastedAtt]);
    }
  };

  const handleRemoveLocalAttachment = (id: string) => {
    setLocalAttachments((prev) => prev.filter((att) => att.id !== id));
  };

  const openTermuxDirectory = async (dir?: string) => {
    setAttachMenuOpen(false);
    if (!bridgeConfig || !bridgeConnected) {
      onOpenBridge?.();
      return;
    }
    setShowTermuxBrowser(true);
    setLoadingFiles(true);
    setFilesError(null);
    try {
      const res = await listTermuxFiles(bridgeConfig, dir);
      setTermuxDir(res.cwd);
      setTermuxParent(res.parent);
      setTermuxItems(res.items);
    } catch (err) {
      setFilesError(
        err instanceof Error ? err.message : 'Could not list Termux directory.'
      );
    } finally {
      setLoadingFiles(false);
    }
  };

  const handleAttachTermuxFile = async (entry: TermuxFileEntry) => {
    if (!bridgeConfig) return;
    if (entry.isDir) {
      openTermuxDirectory(entry.path);
      return;
    }
    setLoadingFiles(true);
    setFilesError(null);
    try {
      const file = await readTermuxFile(bridgeConfig, entry.path);
      setTermuxAttachments((prev) => [
        ...prev,
        {
          id: `tfile_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          name: file.name,
          mimeType: 'text/plain',
          size: file.content.length,
          kind: 'text',
          textContent: file.content,
        },
      ]);
      setShowTermuxBrowser(false);
    } catch (err) {
      setFilesError(
        err instanceof Error ? err.message : 'Failed to read file from Termux.'
      );
    } finally {
      setLoadingFiles(false);
    }
  };

  const handleToggleCapability = (option: AntigravityCapabilityOption) => {
    setActiveCapabilities((prev) => {
      const exists = prev.includes(option.id);
      if (exists) {
        return prev.filter((id) => id !== option.id);
      }
      if (option.suggestedMode) {
        setMode(option.suggestedMode);
      }
      return [...prev, option.id];
    });
    setAttachMenuOpen(false);
    promptInputRef.current?.focus();
  };

  const handleRecordClick = () => {
    if (!isRecording) {
      setRecordingSeconds(0);
      setIsRecording(true);
      const Ctor = getSpeechRecognitionCtor();
      if (Ctor) {
        try {
          const recognition = new Ctor();
          recognition.continuous = true;
          recognition.interimResults = true;
          recognition.lang = navigator.language || 'en-US';
          basePromptBeforeVoiceRef.current = promptText;
          recognition.onresult = (event) => {
            let combined = '';
            for (let i = 0; i < event.results.length; i++) {
              combined += event.results[i][0].transcript;
            }
            const prefix = basePromptBeforeVoiceRef.current.trim();
            const spoken = combined.trim();
            setPromptText(prefix ? `${prefix} ${spoken}` : spoken);
          };
          recognition.onerror = (ev) => {
            if (ev.error !== 'aborted') {
              setToastMessage(
                ev.error === 'not-allowed'
                  ? 'Microphone permission denied.'
                  : `Voice input error: ${ev.error}`
              );
            }
            setIsRecording(false);
          };
          recognition.onend = () => {
            setIsRecording(false);
          };
          recognitionRef.current = recognition;
          recognition.start();
        } catch {
          // Keep timer recording state if browser blocks speech API
        }
      }
    } else {
      recognitionRef.current?.stop();
      setIsRecording(false);
      promptInputRef.current?.focus();
    }
  };

  const handleSubmitPrompt = async () => {
    if (isSubmittingRef.current) return;

    if (isRecording) {
      const rec = recognitionRef.current;
      if (rec) {
        rec.onresult = null;
        rec.onerror = null;
        rec.onend = null;
        try {
          rec.stop();
        } catch {
          // Ignore speech stop errors
        }
      }
      setIsRecording(false);
    }

    if (readingFilesCount > 0) {
      setToastMessage('Still loading attached file — try again in a moment.');
      return;
    }

    // Read directly from textarea DOM as fallback so uncommitted mobile IME words are never lost
    const liveText =
      promptInputRef.current && promptInputRef.current.value.length > 0
        ? promptInputRef.current.value
        : promptText;
    const trimmed = liveText.trim();
    if (!trimmed && localAttachments.length === 0 && termuxAttachments.length === 0) {
      setToastMessage('Enter a prompt or attach a file to continue.');
      return;
    }

    const activeDraftKey = draftKeyRef.current;
    // Persist the draft synchronously right before submit as a crash-proof backup
    if (liveText.length > 0) {
      saveComposerDraft(activeDraftKey, liveText);
    }

    const submission: AIComposerSubmission = {
      prompt: trimmed,
      mode,
      modelId: activeModel.id,
      modelName: activeModel.name,
      effort: activeModel.effort,
      autoMode,
      capabilities: activeCapabilities.length > 0 ? [...activeCapabilities] : undefined,
      attachedFiles: [
        ...localAttachments.map((a) => a.name),
        ...termuxAttachments.map((t) => t.name),
      ],
      files: [],
      preloadedAttachments: [...localAttachments],
      termuxAttachments: [...termuxAttachments],
    };

    isSubmittingRef.current = true;
    setIsSubmitting(true);

    try {
      const accepted = await onSubmit?.(submission);
      if (accepted === false) {
        setToastMessage('Message could not be sent — your prompt was kept.');
        return;
      }
    } catch (err) {
      const msg =
        err instanceof Error && err.message
          ? err.message
          : 'Could not submit prompt. Your draft was kept.';
      setToastMessage(msg);
      return;
    } finally {
      isSubmittingRef.current = false;
      setIsSubmitting(false);
    }

    // Only clear input & saved draft AFTER the submission was safely committed
    saveComposerDraft(activeDraftKey, '');
    if (draftKeyRef.current !== activeDraftKey) {
      saveComposerDraft(draftKeyRef.current, '');
    }
    promptTextRef.current = '';
    setPromptText('');
    setLocalAttachments([]);
    setTermuxAttachments([]);
    setContextMenuOpen(false);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === 'Enter' && !e.shiftKey) {
      const isTouch = window.matchMedia('(pointer: coarse)').matches;
      if (!isTouch) {
        e.preventDefault();
        if (isSubmitReady && !isSubmittingRef.current) {
          void handleSubmitPrompt();
        }
      }
    }
  };

  const clearWalkthroughTimers = useCallback(() => {
    tourTimersRef.current.forEach((id) => window.clearTimeout(id));
    tourTimersRef.current = [];
    setIsPlayingTour(false);
    setTourHoverAutoPill(false);
  }, []);

  const runVideoWalkthrough = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (isPlayingTour) {
      clearWalkthroughTimers();
      return;
    }

    clearWalkthroughTimers();
    setIsPlayingTour(true);
    setMode('Build');
    setModeMenuOpen(false);
    setAutoMode(false);
    setModelMenuOpen(false);
    setActiveModelId('gemini-4-neon');
    setHoveredModelId(null);
    setSearchQuery('');
    setSearchRevealed(false);

    const schedule = (fn: () => void, delayMs: number) => {
      const timerId = window.setTimeout(fn, delayMs);
      tourTimersRef.current.push(timerId);
    };

    schedule(() => setModeMenuOpen(true), 2100);
    schedule(() => {
      setMode('Plan');
      setModeMenuOpen(false);
    }, 3100);
    schedule(() => {
      setMode('Build');
      setModelMenuOpen(true);
      setModelFilterTab('all');
      setHoveredModelId('gemini-4-neon');
      setSearchRevealed(true);
    }, 3800);
    schedule(() => setHoveredModelId('claude-opus-5-5'), 4700);
    schedule(() => setHoveredModelId('orchestrator'), 5300);
    schedule(() => setAutoMode(true), 6200);
    schedule(() => {
      setModelMenuOpen(false);
      setHoveredModelId(null);
      setTourHoverAutoPill(true);
    }, 6800);
    schedule(() => {
      setTourHoverAutoPill(false);
      setAutoMode(false);
      setIsPlayingTour(false);
    }, 8000);
  };

  const formattedRecordingTime = useMemo(() => {
    const mins = Math.floor(recordingSeconds / 60);
    const secs = String(recordingSeconds % 60).padStart(2, '0');
    return `${mins}:${secs}`;
  }, [recordingSeconds]);

  const totalAttachmentsCount = localAttachments.length + termuxAttachments.length;
  const isSubmitReady =
    readingFilesCount === 0 &&
    (promptText.trim().length > 0 || totalAttachmentsCount > 0);
  const showInlineAutoToggle = autoMode && (autoPillHovered || tourHoverAutoPill);

  return (
    <div
      data-theme={theme}
      aria-label="AI prompt composer"
      className={`aic-root w-full text-[var(--aic-text-primary)] ${
        embedded
          ? 'shrink-0 px-3 sm:px-6 pt-2 pb-safe bg-white dark:bg-[#0a0a0a]'
          : 'min-h-screen flex flex-col items-center justify-center p-4 sm:p-8 bg-[#0a0a0a]'
      }`}
    >
      <div className="w-full max-w-3xl mx-auto relative">
        {/* Local feedback toast */}
        {toastMessage && (
          <div className="mb-2 px-3.5 py-2 rounded-2xl bg-[#f4f4f6] dark:bg-[#161618] border border-[#e4e4e7] dark:border-[#26262a] text-xs text-[var(--aic-text-secondary)] flex items-center justify-between gap-2">
            <span>{toastMessage}</span>
            <button
              type="button"
              onClick={() => setToastMessage(null)}
              aria-label="Dismiss notice"
              className="p-1 text-[var(--aic-text-muted)] hover:text-[var(--aic-text-primary)] cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* @ Context mention popover */}
        {contextMenuOpen && (
          <div
            onClick={(e) => e.stopPropagation()}
            className="absolute left-0 bottom-full mb-2 w-60 rounded-2xl bg-white dark:bg-[#161618] border border-[#e4e4e7] dark:border-[#26262a] p-1.5 z-40"
          >
            <div className="px-2.5 py-1 text-[11px] font-medium text-[var(--aic-text-muted)]">
              Add context
            </div>
            {CONTEXT_OPTIONS.map((item) => (
              <button
                key={item.tag}
                type="button"
                onClick={(e) => handleInsertContextTag(e, item.tag)}
                className="w-full min-h-[40px] px-2.5 rounded-xl flex items-center justify-between gap-2 text-left hover:bg-[var(--aic-row-hover)] transition-colors cursor-pointer"
              >
                <span className="font-mono text-xs font-medium text-[var(--aic-accent)]">
                  {item.tag}
                </span>
                <span className="text-xs text-[var(--aic-text-muted)]">
                  {item.category}
                </span>
              </button>
            ))}
          </div>
        )}

        {/* / Slash command quick picker */}
        {!contextMenuOpen && filteredSlash.length > 0 && (
          <div
            onClick={(e) => e.stopPropagation()}
            className="absolute left-0 right-0 bottom-full mb-2 rounded-2xl bg-white dark:bg-[#161618] border border-[#e4e4e7] dark:border-[#26262a] overflow-hidden p-1.5 z-40"
          >
            {filteredSlash.map((cmd) => (
              <button
                key={cmd.command}
                type="button"
                onClick={() => {
                  setPromptText(cmd.template);
                  promptInputRef.current?.focus();
                }}
                className="w-full min-h-[44px] px-3 py-2 rounded-xl flex items-center justify-between gap-3 text-left hover:bg-[var(--aic-row-hover)] transition-colors cursor-pointer"
              >
                <div className="min-w-0">
                  <span className="font-mono text-xs font-medium text-[var(--aic-accent)]">
                    {cmd.command}
                  </span>
                  <span className="ml-2 text-sm text-[var(--aic-text-primary)]">
                    {cmd.label}
                  </span>
                </div>
                <span className="hidden sm:inline text-xs text-[var(--aic-text-muted)] truncate">
                  {cmd.description}
                </span>
              </button>
            ))}
          </div>
        )}

        {/* Queued mid-run messages pill strip */}
        <AnimatePresence initial={false}>
          {queuedMessages.length > 0 && (
            <motion.div
              key="queued-messages-strip"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 6 }}
              transition={{ duration: 0.16 }}
              className="mb-2 flex flex-wrap items-center gap-1.5 px-1"
            >
              {queuedMessages.map((item, idx) => (
                <motion.div
                  key={item.id}
                  layout
                  initial={{ opacity: 0, scale: 0.94 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.94 }}
                  transition={{ duration: 0.14 }}
                  className="inline-flex items-center gap-1.5 pl-2.5 pr-1.5 py-1 rounded-full bg-[#f4f4f6] dark:bg-[#161618] border border-[#e4e4e7] dark:border-[#26262a] text-xs max-w-full"
                >
                  <Clock className="w-3.5 h-3.5 shrink-0 text-[var(--aic-accent)]" />
                  <span className="text-[10.5px] font-semibold uppercase tracking-wide text-[var(--aic-accent)] shrink-0">
                    {queuedMessages.length > 1 ? `Next #${idx + 1}` : 'Queued'}
                  </span>
                  <span className="truncate max-w-[170px] sm:max-w-[290px] text-[var(--aic-text-primary)]">
                    {item.text || 'Attached file(s)'}
                  </span>
                  {item.attachmentCount && item.attachmentCount > 0 ? (
                    <span className="px-1.5 py-0.5 rounded-full bg-[#e8e8ec] dark:bg-[#222226] text-[10px] font-mono text-[var(--aic-text-muted)] shrink-0">
                      +{item.attachmentCount}
                    </span>
                  ) : null}
                  {onSendQueuedNow && (
                    <button
                      type="button"
                      onClick={() => onSendQueuedNow(item.id)}
                      title={
                        isGenerating
                          ? 'Stop current run and send now'
                          : 'Send queued message now'
                      }
                      aria-label="Send queued message now"
                      className="p-1 rounded-full text-[var(--aic-accent)] hover:bg-[#e8e8ec] dark:hover:bg-[#242428] transition-colors cursor-pointer shrink-0"
                    >
                      <CornerDownLeft className="w-3.5 h-3.5" />
                    </button>
                  )}
                  {onRemoveQueued && (
                    <button
                      type="button"
                      onClick={() => onRemoveQueued(item.id)}
                      title="Remove from queue"
                      aria-label="Remove queued message"
                      className="p-1 rounded-full text-[var(--aic-text-muted)] hover:text-[var(--aic-text-primary)] hover:bg-[#e8e8ec] dark:hover:bg-[#242428] transition-colors cursor-pointer shrink-0"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </motion.div>
              ))}
            </motion.div>
          )}
        </AnimatePresence>

        {/* Solid Flat Full-Width Rounded Pill Input Bar */}
        <div
          className="rounded-[26px] bg-[#f4f4f6] dark:bg-[#161618] border border-[#e4e4e7] dark:border-[#26262a] focus-within:border-[#d4d4d8] dark:focus-within:border-[#38383f] transition-colors"
        >
          {/* Active capabilities, pasted content cards & attached files strip */}
          {(totalAttachmentsCount > 0 ||
            readingFilesCount > 0 ||
            activeCapabilities.length > 0) && (
            <div className="flex flex-wrap items-center gap-1.5 px-3.5 pt-3">
              {activeCapabilities.map((capId) => {
                const cap = ANTIGRAVITY_CAPABILITIES.find((c) => c.id === capId);
                if (!cap) return null;
                const CapIcon = cap.icon;
                return (
                  <div
                    key={cap.id}
                    className="inline-flex items-center gap-1.5 pl-2.5 pr-1.5 py-1 rounded-full bg-[#1A73E8]/10 dark:bg-[#4C8DF6]/15 border border-[#1A73E8]/25 dark:border-[#4C8DF6]/25 text-xs font-medium text-[#1A73E8] dark:text-[#8AB4F8]"
                  >
                    <CapIcon className="w-3.5 h-3.5 shrink-0" strokeWidth={1.85} />
                    <span>{cap.chipLabel}</span>
                    <button
                      type="button"
                      onClick={() =>
                        setActiveCapabilities((prev) =>
                          prev.filter((id) => id !== cap.id)
                        )
                      }
                      aria-label={`Disable ${cap.title}`}
                      className="p-0.5 rounded-full hover:bg-black/[0.06] dark:hover:bg-white/[0.1] cursor-pointer"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                );
              })}

              {localAttachments.map((att) => {
                if (isPastedAttachment(att)) {
                  const block = attachmentToPastedBlock(att);
                  const PastedIcon =
                    block.kind === 'url'
                      ? Link2
                      : block.kind === 'command'
                        ? Terminal
                        : Clipboard;
                  return (
                    <div
                      key={att.id}
                      className="inline-flex items-center gap-2 pl-2.5 pr-1.5 py-1.5 rounded-2xl bg-[#eaeaee] dark:bg-[#202024] border border-[#dcdce0] dark:border-[#2c2c32] text-xs text-[var(--aic-text-primary)] max-w-[260px]"
                      title={block.content}
                    >
                      <PastedIcon className="w-3.5 h-3.5 shrink-0 text-[var(--aic-text-secondary)]" />
                      <div className="min-w-0 flex flex-col">
                        <span className="text-[10.5px] font-medium text-[var(--aic-text-secondary)] leading-tight">
                          {block.title} · {block.metaLabel}
                        </span>
                        <span className="truncate font-mono text-[11px] text-[var(--aic-text-primary)] leading-tight">
                          {block.preview}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRemoveLocalAttachment(att.id)}
                        aria-label={`Remove ${block.title}`}
                        className="p-1 rounded-full text-[var(--aic-text-muted)] hover:text-[var(--aic-text-primary)] hover:bg-[#dcdce0] dark:hover:bg-[#2c2c32] cursor-pointer shrink-0"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  );
                }

                return (
                  <div
                    key={att.id}
                    className="inline-flex items-center gap-1.5 pl-2 pr-1.5 py-1 rounded-full bg-[var(--aic-pill-bg)] border border-[var(--aic-pill-border)] text-xs text-[var(--aic-text-primary)] max-w-[200px]"
                  >
                    {att.kind === 'image' && att.previewUrl ? (
                      <img
                        src={att.previewUrl}
                        alt={att.name}
                        className="w-5 h-5 rounded-full object-cover shrink-0 border border-black/10 dark:border-white/10"
                      />
                    ) : (
                      <FileText className="w-3.5 h-3.5 shrink-0 text-[var(--aic-accent)]" />
                    )}
                    <span className="truncate font-mono">{att.name}</span>
                    <button
                      type="button"
                      onClick={() => handleRemoveLocalAttachment(att.id)}
                      aria-label={`Remove ${att.name}`}
                      className="p-0.5 rounded-full text-[var(--aic-text-muted)] hover:text-[var(--aic-text-primary)] cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })}
              {readingFilesCount > 0 && (
                <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[var(--aic-pill-bg)] border border-[var(--aic-pill-border)] text-xs text-[var(--aic-text-muted)]">
                  <span>Loading file…</span>
                </div>
              )}
              {termuxAttachments.map((att) => (
                <div
                  key={att.id}
                  className="inline-flex items-center gap-1.5 pl-2.5 pr-1.5 py-1 rounded-full bg-[var(--aic-pill-bg)] border border-[var(--aic-pill-border)] text-xs text-[var(--aic-text-primary)] max-w-[200px]"
                >
                  <FolderOpen className="w-3.5 h-3.5 shrink-0 text-emerald-500" />
                  <span className="truncate font-mono">{att.name}</span>
                  <button
                    type="button"
                    onClick={() =>
                      setTermuxAttachments((prev) =>
                        prev.filter((item) => item.id !== att.id)
                      )
                    }
                    aria-label={`Remove ${att.name}`}
                    className="p-0.5 rounded-full text-[var(--aic-text-muted)] hover:text-[var(--aic-text-primary)] cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}

          {/* Textarea */}
          <div className="px-4 pt-3 pb-1">
            <textarea
              ref={promptInputRef}
              value={promptText}
              onChange={handlePromptChange}
              onKeyDown={handleKeyDown}
              onPaste={handleTextareaPaste}
              rows={1}
              placeholder={
                isRecording
                  ? 'Listening… tap mic to stop'
                  : 'Type a follow-up to queue next…'
              }
              className="w-full bg-transparent text-[15px] leading-relaxed text-[var(--aic-text-primary)] placeholder:text-[var(--aic-text-muted)] focus:outline-none resize-none min-h-[26px] max-h-[168px] chat-scroll"
            />
          </div>

          {/* Bottom Controls Row: flat line icons with no glass buttons behind them */}
          <div className="px-2.5 pb-2 pt-0.5 flex items-center justify-between gap-1.5">
            {/* Left controls: +, Build dropdown, Sparkle model dropdown */}
            <div className="flex items-center gap-0.5 min-w-0">
              {/* + Attach / Capabilities trigger */}
              <div className="relative shrink-0">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setModeMenuOpen(false);
                    setModelMenuOpen(false);
                    setContextMenuOpen(false);
                    setAttachMenuOpen((v) => !v);
                  }}
                  aria-label="Attach files and tools"
                  aria-expanded={attachMenuOpen}
                  className="h-9 w-9 rounded-full bg-transparent hover:bg-[#e6e6ea] dark:hover:bg-[#232327] inline-flex items-center justify-center text-[var(--aic-text-secondary)] hover:text-[var(--aic-text-primary)] transition-colors active:scale-95 cursor-pointer shrink-0"
                >
                  <Plus
                    className={`w-[18px] h-[18px] shrink-0 transition-transform duration-200 ${
                      attachMenuOpen ? 'rotate-45' : ''
                    }`}
                    strokeWidth={1.9}
                  />
                </button>
              </div>

              {/* Mode Selector ("Build" dropdown) */}
              <div className="relative shrink-0">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setModelMenuOpen(false);
                    setContextMenuOpen(false);
                    setAttachMenuOpen(false);
                    setModeMenuOpen((v) => !v);
                  }}
                  aria-haspopup="menu"
                  aria-expanded={modeMenuOpen}
                  className="h-9 px-2.5 rounded-full bg-transparent hover:bg-[#e6e6ea] dark:hover:bg-[#232327] inline-flex items-center gap-1 text-[13px] font-medium text-[var(--aic-text-secondary)] hover:text-[var(--aic-text-primary)] transition-colors active:scale-95 cursor-pointer whitespace-nowrap"
                >
                  <span>{mode}</span>
                  <ChevronDown
                    className={`w-3.5 h-3.5 text-[var(--aic-text-muted)] transition-transform duration-150 ${
                      modeMenuOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>

                {modeMenuOpen && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    className="absolute left-0 bottom-11 z-40 w-36 p-1.5 rounded-2xl bg-white dark:bg-[#161618] border border-[#e4e4e7] dark:border-[#26262a] space-y-0.5"
                  >
                    {orderedModes.map((m) => {
                      const active = m === mode;
                      return (
                        <button
                          key={m}
                          type="button"
                          onClick={() => {
                            setMode(m);
                            setModeMenuOpen(false);
                          }}
                          className="w-full min-h-[38px] px-3 rounded-xl flex items-center justify-between gap-2 text-xs font-medium text-[var(--aic-text-primary)] hover:bg-[var(--aic-row-hover)] transition-colors cursor-pointer"
                        >
                          <span>{m}</span>
                          {active && <CheckmarkIcon />}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Sparkle-icon Model / Tool Selector Dropdown */}
              <div
                className="relative min-w-0"
                onMouseEnter={() => setAutoPillHovered(true)}
                onMouseLeave={() => setAutoPillHovered(false)}
              >
                <div className="h-9 rounded-full bg-transparent hover:bg-[#e6e6ea] dark:hover:bg-[#232327] inline-flex items-center transition-colors max-w-full">
                  <button
                    type="button"
                    onClick={handleOpenModelMenu}
                    aria-haspopup="menu"
                    aria-expanded={modelMenuOpen}
                    aria-label={
                      autoMode
                        ? 'Model selector: Auto'
                        : `Model selector: ${activeModel.name} (${activeModel.effort})`
                    }
                    title={
                      autoMode
                        ? 'Auto model routing'
                        : `${activeModel.name} · ${activeModel.effort}`
                    }
                    className="h-9 px-2 inline-flex items-center gap-1 text-xs font-medium text-[var(--aic-text-secondary)] hover:text-[var(--aic-text-primary)] cursor-pointer whitespace-nowrap min-w-0"
                  >
                    <Sparkles
                      className={`w-[16px] h-[16px] shrink-0 ${
                        autoMode
                          ? 'text-[var(--aic-accent)]'
                          : 'text-[var(--aic-text-secondary)]'
                      }`}
                      strokeWidth={1.85}
                    />
                    <span className="hidden min-[380px]:inline text-[12.5px] font-medium text-[var(--aic-text-secondary)] truncate max-w-[84px]">
                      {autoMode
                        ? 'Auto'
                        : activeModel.name
                            .replace(/^Gemini 4\s+/i, '')
                            .replace(/^Claude\s+/i, '')}
                    </span>
                    <ChevronDown
                      className={`w-3.5 h-3.5 text-[var(--aic-text-muted)] shrink-0 transition-transform duration-150 ${
                        modelMenuOpen ? 'rotate-180' : ''
                      }`}
                    />
                  </button>

                  {showInlineAutoToggle && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setAutoMode(false);
                        setAutoPillHovered(false);
                      }}
                      aria-label="Disable Auto model routing"
                      className="mr-2 w-7 h-4 rounded-full bg-[var(--aic-accent)] p-0.5 flex items-center justify-end transition-colors cursor-pointer shrink-0"
                    >
                      <span className="w-3 h-3 rounded-full bg-white" />
                    </button>
                  )}
                </div>

                {/* Model Selector Popover + Gliding Effort Submenu */}
                {modelMenuOpen && (
                  <div
                    onClick={(e) => e.stopPropagation()}
                    onMouseMove={() => {
                      if (!modelMenuPointerReady) setModelMenuPointerReady(true);
                    }}
                    className="absolute left-1/2 -translate-x-1/2 sm:left-0 sm:translate-x-0 bottom-11 z-40 w-[272px] max-w-[calc(100vw-1.5rem)] rounded-2xl bg-white dark:bg-[#161618] border border-[#e4e4e7] dark:border-[#26262a] p-2"
                  >
                    {/* Animated Search Reveal */}
                    <div
                      className={`overflow-hidden transition-all duration-200 ${
                        searchRevealed
                          ? 'max-h-12 opacity-100 mb-2'
                          : 'max-h-0 opacity-0 mb-0'
                      }`}
                    >
                      <div
                        className="relative flex items-center"
                        onMouseEnter={() => {
                          isHoveringModelRowRef.current = false;
                          setHoveredModelId(null);
                        }}
                      >
                        <Search className="w-3.5 h-3.5 absolute left-2.5 text-[var(--aic-text-muted)] pointer-events-none" />
                        <input
                          ref={searchInputRef}
                          type="text"
                          value={searchQuery}
                          onChange={(e) => setSearchQuery(e.target.value)}
                          placeholder="Search models..."
                          className="w-full h-9 pl-8 pr-7 rounded-xl bg-[var(--aic-input-bg)] border border-[var(--aic-divider)] text-xs text-[var(--aic-text-primary)] placeholder:text-[var(--aic-text-muted)] focus:outline-none focus:border-[var(--aic-accent)]"
                        />
                        {searchQuery && (
                          <button
                            type="button"
                            onClick={() => setSearchQuery('')}
                            aria-label="Clear search"
                            className="absolute right-2 text-[var(--aic-text-muted)] hover:text-[var(--aic-text-primary)] cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Auto Toggle Row */}
                    <div
                      onMouseEnter={() => {
                        isHoveringModelRowRef.current = false;
                        setHoveredModelId(null);
                      }}
                      className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl hover:bg-[var(--aic-row-hover)] transition-colors mb-1.5"
                    >
                      <div>
                        <div className="text-xs font-medium text-[var(--aic-text-primary)]">
                          Auto
                        </div>
                        <div className="text-[11px] text-[var(--aic-text-muted)]">
                          Route to best model automatically
                        </div>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={autoMode}
                        onClick={handleToggleAutoInMenu}
                        className={`w-9 h-5 rounded-full p-0.5 flex items-center transition-colors cursor-pointer shrink-0 ${
                          autoMode
                            ? 'bg-[var(--aic-accent)] justify-end'
                            : 'bg-[var(--aic-pill-bg)] border border-[var(--aic-pill-border)] justify-start'
                        }`}
                      >
                        <span className="w-4 h-4 rounded-full bg-white shadow-xs" />
                      </button>
                    </div>

                    {/* Favorites / All segmented tabs */}
                    <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-[var(--aic-input-bg)] mb-1.5">
                      <button
                        type="button"
                        onClick={() => setModelFilterTab('fav')}
                        className={`h-7 rounded-lg text-[11px] font-medium transition-colors cursor-pointer ${
                          modelFilterTab === 'fav'
                            ? 'bg-[var(--aic-pill-bg)] text-[var(--aic-text-primary)] shadow-xs'
                            : 'text-[var(--aic-text-muted)] hover:text-[var(--aic-text-primary)]'
                        }`}
                      >
                        Favorites ({favCount})
                      </button>
                      <button
                        type="button"
                        onClick={() => setModelFilterTab('all')}
                        className={`h-7 rounded-lg text-[11px] font-medium transition-colors cursor-pointer ${
                          modelFilterTab === 'all'
                            ? 'bg-[var(--aic-pill-bg)] text-[var(--aic-text-primary)] shadow-xs'
                            : 'text-[var(--aic-text-muted)] hover:text-[var(--aic-text-primary)]'
                        }`}
                      >
                        All ({models.length})
                      </button>
                    </div>

                    {/* Model Rows */}
                    <div className="space-y-0.5 max-h-56 overflow-y-auto chat-scroll">
                      {visibleModels.length === 0 ? (
                        <div className="py-5 text-center text-xs text-[var(--aic-text-muted)]">
                          No models match &ldquo;{searchQuery}&rdquo;
                        </div>
                      ) : (
                        visibleModels.map((m) => {
                          const isSelected = !autoMode && m.id === activeModelId;
                          const isHovered = hoveredModelId === m.id;
                          return (
                            <div
                              key={m.id}
                              onMouseEnter={() => {
                                isHoveringModelRowRef.current = true;
                                clearHideEffortTimeout();
                                if (modelMenuPointerReady || isPlayingTour) {
                                  setHoveredModelId(m.id);
                                }
                              }}
                              onMouseLeave={() => {
                                isHoveringModelRowRef.current = false;
                                scheduleHideEffortSubmenu();
                              }}
                              className={`rounded-xl transition-colors ${
                                isHovered
                                  ? 'bg-[var(--aic-row-hover)]'
                                  : 'hover:bg-[var(--aic-row-hover)]'
                              }`}
                            >
                              <div className="min-h-[40px] px-2 flex items-center justify-between gap-1.5">
                                <button
                                  type="button"
                                  onClick={(e) => handleSelectModel(e, m.id)}
                                  className="flex-1 min-h-[38px] flex items-center gap-2 text-left min-w-0 cursor-pointer"
                                >
                                  <span className="w-6 h-6 rounded-lg bg-[var(--aic-pill-bg)] border border-[var(--aic-pill-border)] flex items-center justify-center shrink-0 text-[var(--aic-text-primary)]">
                                    <ProviderBadgeIcon provider={m.provider} />
                                  </span>
                                  <div className="min-w-0 flex-1">
                                    <div className="text-xs font-medium text-[var(--aic-text-primary)] truncate">
                                      {m.name}
                                    </div>
                                    <div className="text-[11px] text-[var(--aic-text-muted)]">
                                      {m.effort} effort
                                    </div>
                                  </div>
                                </button>

                                <div className="flex items-center gap-0.5 shrink-0">
                                  <button
                                    type="button"
                                    onClick={(e) => handleToggleFavStar(e, m.id)}
                                    aria-label={
                                      m.isFav
                                        ? `Remove ${m.name} from favorites`
                                        : `Add ${m.name} to favorites`
                                    }
                                    className="w-7 h-7 rounded-lg flex items-center justify-center hover:bg-black/10 dark:hover:bg-white/10 transition-colors cursor-pointer"
                                  >
                                    <Star
                                      className={`w-3.5 h-3.5 ${
                                        m.isFav
                                          ? 'fill-amber-400 text-amber-400'
                                          : 'text-[var(--aic-text-muted)]'
                                      }`}
                                    />
                                  </button>

                                  {isSelected ? (
                                    <span className="w-5 flex items-center justify-center">
                                      <CheckmarkIcon />
                                    </span>
                                  ) : (
                                    <ChevronRight className="w-3.5 h-3.5 text-[var(--aic-text-muted)] hidden sm:block" />
                                  )}
                                </div>
                              </div>

                              {/* Mobile inline effort switcher for active model */}
                              {isSelected && (
                                <div className="sm:hidden px-2 pb-2 flex items-center gap-1">
                                  {m.efforts.map((ef) => (
                                    <button
                                      key={ef}
                                      type="button"
                                      onClick={(e) =>
                                        handleSelectEffort(e, m.id, ef)
                                      }
                                      className={`flex-1 h-7 rounded-lg text-[11px] font-medium transition-colors cursor-pointer ${
                                        m.effort === ef
                                          ? 'bg-[var(--aic-accent)] text-white'
                                          : 'bg-[var(--aic-input-bg)] text-[var(--aic-text-secondary)]'
                                      }`}
                                    >
                                      {ef}
                                    </button>
                                  ))}
                                </div>
                              )}
                            </div>
                          );
                        })
                      )}
                    </div>

                    {/* Desktop Gliding Effort Submenu */}
                    {isEffortMenuVisible && hoveredModel && (
                      <div
                        onMouseEnter={() => {
                          isHoveringEffortMenuRef.current = true;
                          clearHideEffortTimeout();
                        }}
                        onMouseLeave={() => {
                          isHoveringEffortMenuRef.current = false;
                          scheduleHideEffortSubmenu();
                        }}
                        style={{ bottom: `${effortBottomOffsetPx}px` }}
                        className="hidden sm:block absolute left-full ml-2 w-36 p-1.5 rounded-2xl bg-white dark:bg-[#161618] border border-[#e4e4e7] dark:border-[#26262a] transition-all duration-150"
                      >
                        <div className="px-2.5 py-1 text-[11px] font-medium text-[var(--aic-text-muted)]">
                          Reasoning effort
                        </div>
                        {hoveredModel.efforts.map((effort) => {
                          const selectedEffort = hoveredModel.effort === effort;
                          return (
                            <button
                              key={effort}
                              type="button"
                              onClick={(e) =>
                                handleSelectEffort(e, hoveredModel.id, effort)
                              }
                              className="w-full min-h-[34px] px-2.5 rounded-xl flex items-center justify-between gap-2 text-xs font-medium text-[var(--aic-text-primary)] hover:bg-[var(--aic-row-hover)] transition-colors cursor-pointer"
                            >
                              <span>{effort}</span>
                              {selectedEffort && <CheckmarkIcon />}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Right controls: flat mic icon, flat red Stop (running), flat Send/Queue arrow */}
            <div className="flex items-center gap-1 shrink-0">
              {!isGenerating && (
                <button
                  type="button"
                  onClick={handleRecordClick}
                  aria-label={isRecording ? 'Stop recording' : 'Voice dictation'}
                  className={`h-9 rounded-full inline-flex items-center justify-center gap-1.5 text-xs font-medium transition-colors active:scale-95 cursor-pointer whitespace-nowrap ${
                    isRecording
                      ? 'px-3 bg-[#ef4444] text-white'
                      : 'w-9 bg-transparent hover:bg-[#e6e6ea] dark:hover:bg-[#232327] text-[var(--aic-text-secondary)] hover:text-[var(--aic-text-primary)]'
                  }`}
                >
                  <Mic className="w-[17px] h-[17px] shrink-0" strokeWidth={1.9} />
                  {isRecording && (
                    <span className="font-mono text-xs">
                      {formattedRecordingTime}
                    </span>
                  )}
                </button>
              )}

              {/* Prominent flat solid circular red stop button shown while agent is running */}
              {isGenerating && (
                <button
                  type="button"
                  onClick={onStop}
                  aria-label="Stop generation"
                  title="Stop generation"
                  className="h-9 w-9 rounded-full bg-[#ef4444] hover:bg-[#dc2626] text-white flex items-center justify-center active:scale-95 transition-colors cursor-pointer shrink-0"
                >
                  <Square className="w-3.5 h-3.5 fill-current" />
                </button>
              )}

              {/* Flat send/up-arrow button */}
              {(!isGenerating || isSubmitReady) && (
                <button
                  type="button"
                  onClick={() => void handleSubmitPrompt()}
                  disabled={!isSubmitReady || isSubmitting}
                  aria-label={
                    isGenerating ? 'Queue message to send next' : 'Send prompt'
                  }
                  title={
                    isGenerating ? 'Queue message to send next' : 'Send prompt'
                  }
                  className={`h-9 w-9 rounded-full flex items-center justify-center transition-colors shrink-0 ${
                    isSubmitReady && !isSubmitting
                      ? 'bg-[var(--aic-submit-bg)] text-[var(--aic-submit-fg)] hover:opacity-90 active:scale-95 cursor-pointer'
                      : 'bg-transparent text-[var(--aic-submit-disabled-fg)] cursor-not-allowed'
                  }`}
                >
                  <ArrowUp className="w-[18px] h-[18px]" strokeWidth={2.1} />
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Optional Upgrade Banner (off by default in embedded chat) */}
        {showUpgradeBanner && !bannerDismissed && (
          <div className="mt-2.5 px-4 py-2.5 rounded-2xl bg-[var(--aic-card-bg)] border border-[var(--aic-card-border)] flex items-center justify-between gap-3 text-xs">
            <span className="text-[var(--aic-text-secondary)]">
              Unlock higher rate limits and priority routing with Pro.
            </span>
            <button
              type="button"
              onClick={() => setBannerDismissed(true)}
              aria-label="Dismiss banner"
              className="p-1 text-[var(--aic-text-muted)] hover:text-[var(--aic-text-primary)] cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Optional Walkthrough Control */}
        {showWalkthroughControl && (
          <div className="mt-3 flex justify-center">
            <button
              type="button"
              onClick={runVideoWalkthrough}
              className="h-9 px-3.5 rounded-full bg-[var(--aic-pill-bg)] border border-[var(--aic-pill-border)] text-xs font-medium text-[var(--aic-text-secondary)] hover:text-[var(--aic-text-primary)] cursor-pointer"
            >
              {isPlayingTour ? 'Stop Walkthrough' : 'Play Walkthrough'}
            </button>
          </div>
        )}

        <input
          ref={fileInputRef}
          type="file"
          multiple
          className="hidden"
          onChange={handleLocalFileChange}
        />
        <input
          ref={photoInputRef}
          type="file"
          accept="image/*"
          multiple
          className="hidden"
          onChange={handleLocalFileChange}
        />
        <input
          ref={cameraInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          onChange={handleLocalFileChange}
        />
      </div>

      {/* Gemini-style Antigravity Capabilities & Attachments Bottom Sheet (portaled to body so pointer-events and z-index are never trapped) */}
      {typeof document !== 'undefined' &&
        createPortal(
          <AnimatePresence>
            {attachMenuOpen && (
              <div
                onClick={(e) => e.stopPropagation()}
                className="fixed inset-0 z-50 pointer-events-auto flex items-end sm:items-center justify-center"
              >
                <motion.div
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.18 }}
                  className="fixed inset-0 bg-black/45 dark:bg-black/65"
                  onClick={() => setAttachMenuOpen(false)}
                />

                <motion.div
                  role="dialog"
                  aria-modal="true"
                  aria-label="Antigravity tools and attachments"
                  initial={{ y: '100%' }}
                  animate={{ y: 0 }}
                  exit={{ y: '100%' }}
                  transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
                  className="relative z-10 w-full sm:max-w-[420px] max-h-[86dvh] flex flex-col rounded-t-[28px] sm:rounded-[28px] bg-white dark:bg-[#141416] border-t sm:border border-[#e4e4e7] dark:border-[#26262a] overflow-hidden pb-safe will-change-transform"
                >
                  {/* Drag handle */}
                  <div className="pt-2.5 pb-3.5 flex justify-center shrink-0">
                    <div className="w-11 h-1 rounded-full bg-black/25 dark:bg-white/25" />
                  </div>

                  <div className="flex-1 overflow-y-auto chat-scroll pb-3">
                    {/* Top 3 large rounded squircle media/file tiles */}
                    <div className="grid grid-cols-3 gap-2.5 px-4 mb-4">
                      <button
                        type="button"
                        onClick={() => {
                          photoInputRef.current?.click();
                          setAttachMenuOpen(false);
                        }}
                        className="h-[104px] rounded-[28px] bg-[#F1F2F4]/85 dark:bg-white/[0.07] hover:bg-[#E7E9EE] dark:hover:bg-white/[0.12] border border-black/[0.05] dark:border-white/[0.09] active:scale-[0.98] flex flex-col items-center justify-center gap-2 transition-all cursor-pointer"
                      >
                        <ImagePlus
                          className="w-6 h-6 text-[#111318] dark:text-[#F1F3F6]"
                          strokeWidth={1.7}
                        />
                        <span className="text-[13.5px] font-medium text-[#111318] dark:text-[#F1F3F6]">
                          Photos
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          cameraInputRef.current?.click();
                          setAttachMenuOpen(false);
                        }}
                        className="h-[104px] rounded-[28px] bg-[#F1F2F4]/85 dark:bg-white/[0.07] hover:bg-[#E7E9EE] dark:hover:bg-white/[0.12] border border-black/[0.05] dark:border-white/[0.09] active:scale-[0.98] flex flex-col items-center justify-center gap-2 transition-all cursor-pointer"
                      >
                        <Camera
                          className="w-6 h-6 text-[#111318] dark:text-[#F1F3F6]"
                          strokeWidth={1.7}
                        />
                        <span className="text-[13.5px] font-medium text-[#111318] dark:text-[#F1F3F6]">
                          Camera
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          fileInputRef.current?.click();
                          setAttachMenuOpen(false);
                        }}
                        className="h-[104px] rounded-[28px] bg-[#F1F2F4]/85 dark:bg-white/[0.07] hover:bg-[#E7E9EE] dark:hover:bg-white/[0.12] border border-black/[0.05] dark:border-white/[0.09] active:scale-[0.98] flex flex-col items-center justify-center gap-2 transition-all cursor-pointer"
                      >
                        <Paperclip
                          className="w-6 h-6 text-[#111318] dark:text-[#F1F3F6]"
                          strokeWidth={1.7}
                        />
                        <span className="text-[13.5px] font-medium text-[#111318] dark:text-[#F1F3F6]">
                          Files
                        </span>
                      </button>
                    </div>

                    {/* Antigravity CLI capabilities list */}
                    <div className="px-2 space-y-0.5">
                      {/* Termux Workspace file browser action */}
                      <button
                        type="button"
                        onClick={() => openTermuxDirectory()}
                        className="w-full min-h-[60px] px-4 py-2.5 rounded-2xl flex items-center justify-between gap-4 text-left hover:bg-black/[0.04] dark:hover:bg-white/[0.05] transition-colors cursor-pointer"
                      >
                        <div className="flex items-center gap-4 min-w-0">
                          <FolderOpen
                            className="w-[22px] h-[22px] shrink-0 text-[#111318] dark:text-[#F1F3F6]"
                            strokeWidth={1.7}
                          />
                          <div className="min-w-0">
                            <div className="text-[15.5px] font-medium text-[#111318] dark:text-[#F1F3F6] leading-snug">
                              Termux workspace
                            </div>
                            <div className="text-[13.5px] text-[#6B7280] dark:text-[#8E95A2] leading-snug">
                              {bridgeConnected
                                ? 'Browse and attach local files'
                                : 'Connect Termux backend to browse'}
                            </div>
                          </div>
                        </div>
                        <ChevronRight className="w-4 h-4 shrink-0 text-[#9AA0A6]" />
                      </button>

                      {ANTIGRAVITY_CAPABILITIES.map((cap) => {
                        const Icon = cap.icon;
                        const active = activeCapabilities.includes(cap.id);
                        return (
                          <button
                            key={cap.id}
                            type="button"
                            onClick={() => handleToggleCapability(cap)}
                            aria-pressed={active}
                            className={`w-full min-h-[60px] px-4 py-2.5 rounded-2xl flex items-center justify-between gap-4 text-left transition-colors cursor-pointer ${
                              active
                                ? 'bg-black/[0.05] dark:bg-white/[0.07]'
                                : 'hover:bg-black/[0.04] dark:hover:bg-white/[0.05]'
                            }`}
                          >
                            <div className="flex items-center gap-4 min-w-0">
                              <Icon
                                className={`w-[22px] h-[22px] shrink-0 ${
                                  active
                                    ? 'text-[#1A73E8] dark:text-[#7CACF8]'
                                    : 'text-[#111318] dark:text-[#F1F3F6]'
                                }`}
                                strokeWidth={1.7}
                              />
                              <div className="min-w-0">
                                <div className="text-[15.5px] font-medium text-[#111318] dark:text-[#F1F3F6] leading-snug">
                                  {cap.title}
                                </div>
                                <div className="text-[13.5px] text-[#6B7280] dark:text-[#8E95A2] leading-snug">
                                  {cap.subtitle}
                                </div>
                              </div>
                            </div>
                            {active && (
                              <Check
                                className="w-4 h-4 shrink-0 text-[#1A73E8] dark:text-[#7CACF8]"
                                strokeWidth={2.2}
                              />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </motion.div>
              </div>
            )}
          </AnimatePresence>,
          document.body
        )}

      {/* Termux Directory File Browser Sheet (portaled to body) */}
      {typeof document !== 'undefined' &&
        showTermuxBrowser &&
        createPortal(
          <div className="fixed inset-0 z-50 pointer-events-auto flex items-end sm:items-center justify-center">
            <div
              className="fixed inset-0 bg-black/55"
              onClick={() => setShowTermuxBrowser(false)}
            />
            <div className="relative z-10 w-full sm:max-w-lg max-h-[80dvh] flex flex-col rounded-t-3xl sm:rounded-3xl bg-white dark:bg-[#141416] border-t sm:border border-[#e4e4e7] dark:border-[#26262a] overflow-hidden">
              <div className="p-4 border-b border-black/[0.07] dark:border-white/[0.08] flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <h2 className="font-display text-base font-semibold text-[#111318] dark:text-[#E8EAED]">
                    Termux Workspace
                  </h2>
                  <p className="text-xs font-mono text-[#5F6368] dark:text-[#9AA0A6] truncate mt-0.5">
                    {termuxDir || bridgeConfig?.cwd || '~/'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowTermuxBrowser(false)}
                  aria-label="Close file browser"
                  className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-full text-[#5F6368] dark:text-[#9AA0A6] hover:bg-black/[0.05] dark:hover:bg-white/[0.06] cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-2 chat-scroll">
                {termuxParent && termuxParent !== termuxDir && (
                  <button
                    type="button"
                    onClick={() => openTermuxDirectory(termuxParent)}
                    className="w-full min-h-[48px] px-3 rounded-xl flex items-center gap-3 text-left text-sm font-mono text-[#5F6368] dark:text-[#9AA0A6] hover:bg-black/[0.04] dark:hover:bg-white/[0.06] cursor-pointer"
                  >
                    <FolderOpen className="w-4 h-4 shrink-0" />
                    <span>..</span>
                  </button>
                )}

                {loadingFiles ? (
                  <div className="py-10 text-center text-sm text-[#5F6368] dark:text-[#9AA0A6]">
                    Reading directory...
                  </div>
                ) : filesError ? (
                  <div className="p-4 text-sm text-rose-600 dark:text-rose-400">
                    {filesError}
                  </div>
                ) : termuxItems.length === 0 ? (
                  <div className="py-10 text-center text-sm text-[#5F6368] dark:text-[#9AA0A6]">
                    Directory is empty.
                  </div>
                ) : (
                  termuxItems.map((item) => (
                    <button
                      key={item.path}
                      type="button"
                      onClick={() => handleAttachTermuxFile(item)}
                      className="w-full min-h-[48px] px-3 rounded-xl flex items-center justify-between gap-3 text-left hover:bg-black/[0.04] dark:hover:bg-white/[0.06] transition-colors cursor-pointer"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        {item.isDir ? (
                          <FolderOpen className="w-4 h-4 shrink-0 text-[#1A73E8] dark:text-[#7CACF8]" />
                        ) : (
                          <FileText className="w-4 h-4 shrink-0 text-[#5F6368] dark:text-[#9AA0A6]" />
                        )}
                        <span className="text-sm font-mono truncate text-[#111318] dark:text-[#E8EAED]">
                          {item.name}
                        </span>
                      </div>
                      {!item.isDir && (
                        <span className="text-xs font-mono text-[#5F6368] dark:text-[#9AA0A6] shrink-0">
                          {item.size < 1024
                            ? `${item.size} B`
                            : `${(item.size / 1024).toFixed(1)} KB`}
                        </span>
                      )}
                    </button>
                  ))
                )}
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
