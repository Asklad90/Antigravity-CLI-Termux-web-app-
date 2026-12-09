import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  ArrowUp,
  BookOpen,
  Camera,
  Check,
  ChevronDown,
  ChevronRight,
  FileCode2,
  FileText,
  FolderGit2,
  FolderOpen,
  ImagePlus,
  Mic,
  Orbit,
  Paperclip,
  Plus,
  Search,
  Square,
  Star,
  Terminal,
  X,
} from 'lucide-react';
import type { Attachment, TermuxBridgeConfig, TermuxFileEntry } from '../../types';
import { SLASH_COMMANDS } from '../../lib/profiles';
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
type ProviderType = 'kimi' | 'openai' | 'spark';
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
  termuxAttachments?: Attachment[];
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
  /** Optional Termux backend config for browsing workspace files from the composer. */
  bridgeConfig?: TermuxBridgeConfig;
  bridgeConnected?: boolean;
  onOpenBridge?: () => void;
  /** Receives the prompt and selected browser File objects; connect this to your own AI backend. */
  onSubmit?: (submission: AIComposerSubmission) => void;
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
    effort: 'Medium',
    provider: 'spark',
    isFav: true,
    efforts: ['Low', 'Medium', 'High'],
  },
  {
    id: 'gemini-4-neon',
    name: 'Gemini 4 Neon',
    effort: 'Medium',
    provider: 'spark',
    isFav: true,
    efforts: ['Low', 'Medium', 'High', 'Max'],
  },
  {
    id: 'gemini-4-hydrogen',
    name: 'Gemini 4 Hydrogen',
    effort: 'High',
    provider: 'spark',
    isFav: false,
    efforts: ['Low', 'Medium', 'High', 'Max'],
  },
  {
    id: 'orchestrator',
    name: 'Orchestrator',
    effort: 'High',
    provider: 'openai',
    isFav: false,
    efforts: ['Low', 'Medium', 'High'],
  },
  {
    id: 'claude-sonnet-5-5',
    name: 'Claude Sonnet 5.5',
    effort: 'High',
    provider: 'kimi',
    isFav: true,
    efforts: ['Low', 'Medium', 'High'],
  },
  {
    id: 'claude-opus-5-5',
    name: 'Claude Opus 5.5',
    effort: 'High',
    provider: 'kimi',
    isFav: false,
    efforts: ['Low', 'Medium', 'High'],
  },
];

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
  if (provider === 'kimi') {
    return (
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <path
          d="M4.2 3.2V12.8M4.2 8.2L10.4 3.2M6.8 6.2L11.2 12.8"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx="12.2" cy="4.2" r="1.15" fill="currentColor" />
      </svg>
    );
  }

  if (provider === 'openai') {
    return (
      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <path
          d="M21.2 10.1c.2-1.5-.2-3.1-1.2-4.3-1.3-1.6-3.4-2.3-5.4-1.8-.9-1.1-2.3-1.8-3.8-1.8-2.1 0-3.9 1.3-4.6 3.2-1.5.3-2.8 1.2-3.6 2.5-1 1.8-.9 4 .2 5.7-.2 1.5.2 3.1 1.2 4.3 1.3 1.6 3.4 2.3 5.4 1.8.9 1.1 2.3 1.8 3.8 1.8 2.1 0 3.9-1.3 4.6-3.2 1.5-.3 2.8-1.2 3.6-2.5 1.1-1.8 1-4-.2-5.7z"
          stroke="currentColor"
          strokeWidth="1.65"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx="12" cy="12" r="2.7" stroke="currentColor" strokeWidth="1.5" />
      </svg>
    );
  }

  return (
    <svg width="15" height="15" viewBox="0 0 18 18" fill="none" aria-hidden="true">
      <g stroke="#E87B58" strokeWidth="1.35" strokeLinecap="round">
        <line x1="9" y1="2.2" x2="9" y2="15.8" />
        <line x1="2.2" y1="9" x2="15.8" y2="9" />
        <line x1="4.1" y1="4.1" x2="13.9" y2="13.9" />
        <line x1="13.9" y1="4.1" x2="4.1" y2="13.9" />
        <line x1="6.4" y1="2.7" x2="11.6" y2="15.3" />
        <line x1="2.7" y1="6.4" x2="15.3" y2="11.6" />
      </g>
      <circle cx="9" cy="9" r="1.4" fill="var(--aic-card-bg)" />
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
  bridgeConfig,
  bridgeConnected = false,
  onOpenBridge,
  onSubmit,
}: AIComposerProps = {}) {
  const [theme, setThemeState] = useState<ThemeMode>(initialTheme ?? 'dark');
  const [promptText, setPromptText] = useState<string>('');
  const [mode, setMode] = useState<ComposerMode>('Build');
  const [modeMenuOpen, setModeMenuOpen] = useState<boolean>(false);

  const [autoMode, setAutoMode] = useState<boolean>(false);
  const [modelMenuOpen, setModelMenuOpen] = useState<boolean>(false);
  const [searchRevealed, setSearchRevealed] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [modelFilterTab, setModelFilterTab] = useState<ModelFilterTab>('fav');
  const [models, setModels] = useState<ModelOption[]>(INITIAL_MODELS);
  const [activeModelId, setActiveModelId] = useState<string>('gemini-4-carbon');
  const [hoveredModelId, setHoveredModelId] = useState<string | null>(null);
  const [modelMenuPointerReady, setModelMenuPointerReady] = useState<boolean>(false);
  const [autoPillHovered, setAutoPillHovered] = useState<boolean>(false);

  const [attachedFiles, setAttachedFiles] = useState<string[]>([]);
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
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
  const [tourExpandAddFiles, setTourExpandAddFiles] = useState<boolean>(false);
  const [tourExpandRecord, setTourExpandRecord] = useState<boolean>(false);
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

  const handleLocalFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;
    const incoming = Array.from(fileList).slice(0, 6);
    setSelectedFiles((prev) => [...prev, ...incoming]);
    setAttachedFiles((prev) => [...prev, ...incoming.map((f) => f.name)]);
    e.target.value = '';
    setAttachMenuOpen(false);
  };

  const handleRemoveLocalFile = (index: number) => {
    setSelectedFiles((prev) => prev.filter((_, i) => i !== index));
    setAttachedFiles((prev) => prev.filter((_, i) => i !== index));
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

  const handleSubmitPrompt = () => {
    if (isGenerating) return;
    if (isRecording) {
      recognitionRef.current?.stop();
      setIsRecording(false);
    }

    const trimmed = promptText.trim();
    if (!trimmed && attachedFiles.length === 0 && termuxAttachments.length === 0) {
      setToastMessage('Enter a prompt or attach a file to continue.');
      return;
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
        ...attachedFiles,
        ...termuxAttachments.map((t) => t.name),
      ],
      files: [...selectedFiles],
      termuxAttachments: [...termuxAttachments],
    };

    try {
      onSubmit?.(submission);
    } catch {
      setToastMessage('Could not submit prompt. Check your backend connection.');
      return;
    }

    setPromptText('');
    setAttachedFiles([]);
    setSelectedFiles([]);
    setTermuxAttachments([]);
    setContextMenuOpen(false);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      const isTouch = window.matchMedia('(pointer: coarse)').matches;
      if (!isTouch) {
        e.preventDefault();
        if (isSubmitReady && !isGenerating) {
          handleSubmitPrompt();
        }
      }
    }
  };

  const clearWalkthroughTimers = useCallback(() => {
    tourTimersRef.current.forEach((id) => window.clearTimeout(id));
    tourTimersRef.current = [];
    setIsPlayingTour(false);
    setTourExpandAddFiles(false);
    setTourExpandRecord(false);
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

    schedule(() => setTourExpandAddFiles(true), 500);
    schedule(() => setTourExpandAddFiles(false), 1700);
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
      setTourExpandRecord(true);
    }, 8000);
    schedule(() => {
      setTourExpandRecord(false);
      setIsPlayingTour(false);
    }, 9300);
  };

  const formattedRecordingTime = useMemo(() => {
    const mins = Math.floor(recordingSeconds / 60);
    const secs = String(recordingSeconds % 60).padStart(2, '0');
    return `${mins}:${secs}`;
  }, [recordingSeconds]);

  const totalAttachmentsCount = attachedFiles.length + termuxAttachments.length;
  const isSubmitReady = promptText.trim().length > 0 || totalAttachmentsCount > 0;
  const showInlineAutoToggle = autoMode && (autoPillHovered || tourHoverAutoPill);

  return (
    <div
      data-theme={theme}
      aria-label="AI prompt composer"
      className={`aic-root w-full text-[var(--aic-text-primary)] ${
        embedded
          ? 'shrink-0 px-3 sm:px-6 pt-2 pb-safe bg-gradient-to-t from-white via-white/95 to-transparent dark:from-black dark:via-black/95 dark:to-transparent'
          : 'min-h-screen flex flex-col items-center justify-center p-4 sm:p-8 bg-black'
      }`}
    >
      <div className="w-full max-w-3xl mx-auto relative">
        {/* Local feedback toast */}
        {toastMessage && (
          <div className="mb-2 px-3.5 py-2 rounded-xl bg-[var(--aic-card-bg)] border border-[var(--aic-popover-border)] text-xs text-[var(--aic-text-secondary)] flex items-center justify-between gap-2 shadow-lg">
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
            className="absolute left-0 bottom-full mb-2 w-60 rounded-2xl border border-[var(--aic-popover-border)] bg-gradient-to-b from-[var(--aic-popover-bg-start)] to-[var(--aic-popover-bg-end)] shadow-[var(--aic-popover-shadow)] p-1.5 z-40"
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
            className="absolute left-0 right-0 bottom-full mb-2 rounded-2xl border border-[var(--aic-popover-border)] bg-gradient-to-b from-[var(--aic-popover-bg-start)] to-[var(--aic-popover-bg-end)] shadow-[var(--aic-popover-shadow)] overflow-hidden p-1.5 z-40"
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

        {/* Composer Card */}
        <div className="rounded-[24px] bg-[var(--aic-card-bg)] border border-[var(--aic-card-border)] focus-within:border-[var(--aic-card-focus-border)] shadow-[var(--aic-card-shadow)] transition-colors">
          {/* Active capabilities & attached files strip */}
          {(totalAttachmentsCount > 0 || activeCapabilities.length > 0) && (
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

              {attachedFiles.map((name, index) => (
                <div
                  key={`${name}-${index}`}
                  className="inline-flex items-center gap-1.5 pl-2.5 pr-1.5 py-1 rounded-xl bg-[var(--aic-pill-bg)] border border-[var(--aic-pill-border)] text-xs text-[var(--aic-text-primary)] max-w-[200px]"
                >
                  <FileText className="w-3.5 h-3.5 shrink-0 text-[var(--aic-accent)]" />
                  <span className="truncate font-mono">{name}</span>
                  <button
                    type="button"
                    onClick={() => handleRemoveLocalFile(index)}
                    aria-label={`Remove ${name}`}
                    className="p-0.5 rounded-full text-[var(--aic-text-muted)] hover:text-[var(--aic-text-primary)] cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
              {termuxAttachments.map((att) => (
                <div
                  key={att.id}
                  className="inline-flex items-center gap-1.5 pl-2.5 pr-1.5 py-1 rounded-xl bg-[var(--aic-pill-bg)] border border-[var(--aic-pill-border)] text-xs text-[var(--aic-text-primary)] max-w-[200px]"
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
          <div className="px-4 pt-3.5 pb-1.5">
            <textarea
              ref={promptInputRef}
              value={promptText}
              onChange={handlePromptChange}
              onKeyDown={handleKeyDown}
              rows={1}
              placeholder={
                isRecording
                  ? 'Listening... tap mic to stop'
                  : 'Ask Antigravity CLI, type @ for context or / for shortcuts...'
              }
              className="w-full bg-transparent text-[15px] leading-relaxed text-[var(--aic-text-primary)] placeholder:text-[var(--aic-text-muted)] focus:outline-none resize-none min-h-[28px] max-h-[168px] chat-scroll"
            />
          </div>

          {/* Bottom Controls Row */}
          <div className="px-2.5 pb-2.5 pt-1 flex items-center justify-between gap-1.5">
            {/* Left controls: + Capabilities & files, Mode selector, Model selector */}
            <div className="flex items-center gap-1.5 min-w-0">
              {/* + Antigravity Capabilities & Attachments Sheet Trigger */}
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
                  aria-label="Tools and attachments"
                  aria-expanded={attachMenuOpen}
                  className={`group h-10 px-2.5 rounded-full bg-[var(--aic-pill-bg)] hover:bg-[var(--aic-pill-hover-bg)] border border-[var(--aic-pill-border)] hover:border-[var(--aic-pill-hover-border)] inline-flex items-center gap-1.5 text-xs font-medium text-[var(--aic-text-secondary)] hover:text-[var(--aic-text-primary)] transition-all cursor-pointer whitespace-nowrap`}
                >
                  <Plus
                    className={`w-4 h-4 shrink-0 transition-transform duration-200 ${
                      attachMenuOpen ? 'rotate-45' : ''
                    }`}
                  />
                  <span
                    className={`overflow-hidden transition-all duration-200 ${
                      tourExpandAddFiles
                        ? 'max-w-[72px] opacity-100'
                        : 'max-w-0 opacity-0 sm:group-hover:max-w-[72px] sm:group-hover:opacity-100'
                    }`}
                  >
                    Tools
                  </span>
                </button>
              </div>

              {/* Mode Selector (Plan / Ask / Build) */}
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
                  className="h-10 px-3 rounded-full bg-[var(--aic-pill-bg)] hover:bg-[var(--aic-pill-hover-bg)] border border-[var(--aic-pill-border)] hover:border-[var(--aic-pill-hover-border)] inline-flex items-center gap-1.5 text-xs font-medium text-[var(--aic-text-primary)] transition-colors cursor-pointer whitespace-nowrap"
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
                    className="absolute left-0 bottom-12 z-40 w-36 p-1.5 rounded-2xl border border-[var(--aic-popover-border)] bg-gradient-to-b from-[var(--aic-popover-bg-start)] to-[var(--aic-popover-bg-end)] shadow-[var(--aic-popover-shadow)] space-y-0.5"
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

              {/* Model Selector (Fable 5 High v / Auto v) */}
              <div
                className="relative min-w-0"
                onMouseEnter={() => setAutoPillHovered(true)}
                onMouseLeave={() => setAutoPillHovered(false)}
              >
                <div className="h-10 rounded-full hover:bg-[var(--aic-ghost-hover-bg)] border border-transparent hover:border-[var(--aic-pill-border)] inline-flex items-center transition-colors max-w-full">
                  <button
                    type="button"
                    onClick={handleOpenModelMenu}
                    aria-haspopup="menu"
                    aria-expanded={modelMenuOpen}
                    className="h-10 px-2.5 inline-flex items-center gap-1.5 text-xs font-medium text-[var(--aic-text-primary)] cursor-pointer whitespace-nowrap min-w-0"
                  >
                    {autoMode ? (
                      <>
                        <span>Auto</span>
                        {!showInlineAutoToggle && (
                          <ChevronDown
                            className={`w-3.5 h-3.5 text-[var(--aic-text-muted)] transition-transform duration-150 ${
                              modelMenuOpen ? 'rotate-180' : ''
                            }`}
                          />
                        )}
                      </>
                    ) : (
                      <>
                        <span className="truncate max-w-[92px] sm:max-w-[140px]">
                          {activeModel.name}
                        </span>
                        <span className="text-[var(--aic-text-muted)] hidden xs:inline sm:inline">
                          {activeModel.effort}
                        </span>
                        <ChevronDown
                          className={`w-3.5 h-3.5 text-[var(--aic-text-muted)] shrink-0 transition-transform duration-150 ${
                            modelMenuOpen ? 'rotate-180' : ''
                          }`}
                        />
                      </>
                    )}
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
                      <span className="w-3 h-3 rounded-full bg-white shadow-xs" />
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
                    className="absolute left-1/2 -translate-x-1/2 sm:left-0 sm:translate-x-0 bottom-12 z-40 w-[272px] max-w-[calc(100vw-1.5rem)] rounded-2xl border border-[var(--aic-popover-border)] bg-gradient-to-b from-[var(--aic-popover-bg-start)] to-[var(--aic-popover-bg-end)] shadow-[var(--aic-popover-shadow)] p-2"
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
                        className="hidden sm:block absolute left-full ml-2 w-36 p-1.5 rounded-2xl border border-[var(--aic-popover-border)] bg-gradient-to-b from-[var(--aic-popover-bg-start)] to-[var(--aic-popover-bg-end)] shadow-[var(--aic-popover-shadow)] transition-all duration-150"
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

            {/* Right controls: Record + Submit / Stop */}
            <div className="flex items-center gap-1.5 shrink-0">
              {!isGenerating && (
                <button
                  type="button"
                  onClick={handleRecordClick}
                  aria-label={isRecording ? 'Stop recording' : 'Voice dictation'}
                  className={`group h-10 px-2.5 rounded-full border inline-flex items-center gap-1.5 text-xs font-medium transition-all cursor-pointer whitespace-nowrap ${
                    isRecording
                      ? 'bg-rose-500/15 border-rose-500/35 text-rose-500'
                      : 'bg-[var(--aic-pill-bg)] hover:bg-[var(--aic-pill-hover-bg)] border-[var(--aic-pill-border)] hover:border-[var(--aic-pill-hover-border)] text-[var(--aic-text-secondary)] hover:text-[var(--aic-text-primary)]'
                  }`}
                >
                  <Mic className="w-4 h-4 shrink-0" />
                  {isRecording ? (
                    <span className="font-mono text-xs">
                      {formattedRecordingTime}
                    </span>
                  ) : (
                    <span
                      className={`overflow-hidden transition-all duration-200 ${
                        tourExpandRecord
                          ? 'max-w-[54px] opacity-100'
                          : 'max-w-0 opacity-0 sm:group-hover:max-w-[54px] sm:group-hover:opacity-100'
                      }`}
                    >
                      Record
                    </span>
                  )}
                </button>
              )}

              {isGenerating ? (
                <button
                  type="button"
                  onClick={onStop}
                  aria-label="Stop generation"
                  className="h-10 w-10 rounded-full bg-[var(--aic-submit-bg)] text-[var(--aic-submit-fg)] flex items-center justify-center hover:opacity-90 active:scale-95 transition-transform cursor-pointer shrink-0"
                >
                  <Square className="w-3.5 h-3.5 fill-current" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleSubmitPrompt}
                  disabled={!isSubmitReady}
                  aria-label="Send prompt"
                  className={`h-10 w-10 rounded-full flex items-center justify-center transition-all shrink-0 ${
                    isSubmitReady
                      ? 'bg-[var(--aic-submit-bg)] text-[var(--aic-submit-fg)] hover:opacity-90 active:scale-95 cursor-pointer'
                      : 'bg-[var(--aic-submit-disabled-bg)] text-[var(--aic-submit-disabled-fg)] cursor-not-allowed'
                  }`}
                >
                  <ArrowUp className="w-4 h-4" />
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

      {/* Gemini-style Antigravity Capabilities & Attachments Bottom Sheet */}
      <AnimatePresence>
        {attachMenuOpen && (
          <div
            onClick={(e) => e.stopPropagation()}
            className="fixed inset-0 z-50 flex items-end sm:items-center justify-center"
          >
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.18 }}
              className="fixed inset-0 bg-black/35 dark:bg-black/60 backdrop-blur-[2px]"
              onClick={() => setAttachMenuOpen(false)}
            />

            <motion.div
              role="dialog"
              aria-modal="true"
              aria-label="Antigravity tools and attachments"
              initial={{ y: '100%', opacity: 0.9 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: '100%', opacity: 0.9 }}
              transition={{ type: 'spring', damping: 32, stiffness: 360 }}
              className="relative z-10 w-full sm:max-w-[420px] max-h-[86dvh] flex flex-col rounded-t-[32px] sm:rounded-[32px] bg-white dark:bg-[#111111] border-t sm:border border-black/[0.06] dark:border-white/[0.1] shadow-2xl overflow-hidden pb-safe"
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
                      setAttachMenuOpen(false);
                      photoInputRef.current?.click();
                    }}
                    className="h-[104px] rounded-[28px] bg-[#F1F2F4] dark:bg-[#1C1C1C] hover:bg-[#E7E9EE] dark:hover:bg-[#262626] active:scale-[0.98] flex flex-col items-center justify-center gap-2 transition-all cursor-pointer"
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
                      setAttachMenuOpen(false);
                      cameraInputRef.current?.click();
                    }}
                    className="h-[104px] rounded-[28px] bg-[#F1F2F4] dark:bg-[#1C1C1C] hover:bg-[#E7E9EE] dark:hover:bg-[#262626] active:scale-[0.98] flex flex-col items-center justify-center gap-2 transition-all cursor-pointer"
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
                      setAttachMenuOpen(false);
                      fileInputRef.current?.click();
                    }}
                    className="h-[104px] rounded-[28px] bg-[#F1F2F4] dark:bg-[#1C1C1C] hover:bg-[#E7E9EE] dark:hover:bg-[#262626] active:scale-[0.98] flex flex-col items-center justify-center gap-2 transition-all cursor-pointer"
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
      </AnimatePresence>

      {/* Termux Directory File Browser Sheet */}
      {showTermuxBrowser && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center">
          <div
            className="fixed inset-0 bg-black/50 backdrop-blur-xs"
            onClick={() => setShowTermuxBrowser(false)}
          />
          <div className="relative z-10 w-full sm:max-w-lg max-h-[80dvh] flex flex-col rounded-t-3xl sm:rounded-3xl bg-white dark:bg-[#111111] border-t sm:border border-black/[0.08] dark:border-white/[0.1] shadow-2xl overflow-hidden">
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
        </div>
      )}
    </div>
  );
}
