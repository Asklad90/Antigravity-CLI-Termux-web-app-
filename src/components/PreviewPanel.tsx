import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import {
  Check,
  ChevronDown,
  ExternalLink,
  Globe,
  Loader2,
  Monitor,
  Radar,
  RotateCw,
  Smartphone,
  X,
} from "lucide-react";
import {
  COMMON_DEV_PRESETS,
  formatShortHost,
  normalizePreviewUrl,
  scanLocalPorts,
} from "../lib/preview";
import {
  loadActivePreviewUrl,
  loadPreviewHistory,
  saveActivePreviewUrl,
  savePreviewHistory,
} from "../lib/storage";

type ViewportMode = "mobile" | "desktop";

interface PreviewPanelProps {
  chatUrls: string[];
  onNotify?: (message: string) => void;
}

const MOBILE_FRAME_WIDTH = 390;
const VIRTUAL_DESKTOP_WIDTH = 1024;

export function PreviewPanel({ chatUrls, onNotify }: PreviewPanelProps) {
  const [activeUrl, setActiveUrl] = useState<string>(() =>
    loadActivePreviewUrl()
  );
  const [inputValue, setInputValue] = useState<string>(() =>
    loadActivePreviewUrl()
  );
  const [historyUrls, setHistoryUrls] = useState<string[]>(() =>
    loadPreviewHistory()
  );
  const [liveUrls, setLiveUrls] = useState<string[]>([]);
  const [isScanning, setIsScanning] = useState(false);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [viewport, setViewport] = useState<ViewportMode>(() =>
    typeof window !== "undefined" && window.innerWidth < 640
      ? "mobile"
      : "desktop"
  );
  const [reloadKey, setReloadKey] = useState(0);
  const [isLoading, setIsLoading] = useState<boolean>(() =>
    Boolean(loadActivePreviewUrl())
  );
  const [inputError, setInputError] = useState<string | null>(null);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const dropdownRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const loadTimerRef = useRef<number | null>(null);
  const hasAutoScannedRef = useRef(false);

  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });

  // Measure the preview stage so Mobile/Desktop framing stays exact with zero double-scroll
  useEffect(() => {
    const el = stageRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;

    const update = () => {
      const rect = el.getBoundingClientRect();
      setStageSize({ width: rect.width, height: rect.height });
    };
    update();

    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Close dropdown on outside pointer click or Escape
  useEffect(() => {
    if (!dropdownOpen) return;
    const handlePointerDown = (e: PointerEvent) => {
      if (
        dropdownRef.current &&
        !dropdownRef.current.contains(e.target as Node)
      ) {
        setDropdownOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDropdownOpen(false);
    };
    window.addEventListener("pointerdown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("pointerdown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [dropdownOpen]);

  // Persist active URL and history
  useEffect(() => {
    saveActivePreviewUrl(activeUrl);
  }, [activeUrl]);

  useEffect(() => {
    savePreviewHistory(historyUrls);
  }, [historyUrls]);

  // Safety timeout so loading spinner never gets stuck on unreachable cross-origin ports
  const startLoadingTimer = useCallback(() => {
    if (loadTimerRef.current !== null) {
      window.clearTimeout(loadTimerRef.current);
    }
    setIsLoading(true);
    loadTimerRef.current = window.setTimeout(() => {
      setIsLoading(false);
      loadTimerRef.current = null;
    }, 7000);
  }, []);

  useEffect(() => {
    return () => {
      if (loadTimerRef.current !== null) {
        window.clearTimeout(loadTimerRef.current);
      }
    };
  }, []);

  const loadTargetUrl = useCallback(
    (rawUrl: string) => {
      const normalized = normalizePreviewUrl(rawUrl);
      if (!normalized) {
        setInputError("Enter a valid port (e.g. 5173) or http(s) URL");
        onNotify?.("Enter a valid port or http(s) URL");
        return;
      }
      setInputError(null);
      setInputValue(normalized);
      setActiveUrl(normalized);
      setReloadKey((k) => k + 1);
      startLoadingTimer();
      setDropdownOpen(false);
      setHistoryUrls((prev) =>
        [normalized, ...prev.filter((u) => u !== normalized)].slice(0, 10)
      );
    },
    [onNotify, startLoadingTimer]
  );

  const handleScanPorts = useCallback(
    async (autoConnectIfEmpty = false) => {
      setIsScanning(true);
      const extra = [...chatUrls, ...historyUrls];
      const reachable = await scanLocalPorts(extra);
      setLiveUrls(reachable);
      setIsScanning(false);

      if (autoConnectIfEmpty && reachable.length > 0) {
        setActiveUrl((curr) => {
          if (curr) return curr;
          const first = reachable[0];
          setInputValue(first);
          setReloadKey((k) => k + 1);
          startLoadingTimer();
          return first;
        });
      } else if (!autoConnectIfEmpty) {
        onNotify?.(
          reachable.length > 0
            ? `Found ${reachable.length} active local ${
                reachable.length === 1 ? "build" : "builds"
              }`
            : "No running local servers detected"
        );
      }
    },
    [chatUrls, historyUrls, onNotify, startLoadingTimer]
  );

  // Probe local ports once on initial mount
  useEffect(() => {
    if (hasAutoScannedRef.current) return;
    hasAutoScannedRef.current = true;
    void handleScanPorts(!activeUrl);
  }, [activeUrl, handleScanPorts]);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!inputValue.trim()) {
      setActiveUrl("");
      setIsLoading(false);
      setInputError(null);
      return;
    }
    loadTargetUrl(inputValue);
    inputRef.current?.blur();
  };

  const handleReload = () => {
    if (!activeUrl) return;
    setReloadKey((k) => k + 1);
    startLoadingTimer();
  };

  const handleClear = () => {
    setInputValue("");
    setActiveUrl("");
    setIsLoading(false);
    setInputError(null);
    inputRef.current?.focus();
  };

  const handleIframeLoad = () => {
    if (loadTimerRef.current !== null) {
      window.clearTimeout(loadTimerRef.current);
      loadTimerRef.current = null;
    }
    setIsLoading(false);
  };

  // Deduplicated lists for the port/URL dropdown
  const activeDetectedUrls = useMemo(() => {
    const merged = new Set<string>([...liveUrls, ...chatUrls]);
    return Array.from(merged);
  }, [liveUrls, chatUrls]);

  const presetUrlSet = useMemo(
    () => new Set(COMMON_DEV_PRESETS.map((p) => p.url)),
    []
  );

  const customRecentUrls = useMemo(
    () =>
      historyUrls.filter(
        (u) => !presetUrlSet.has(u) && !activeDetectedUrls.includes(u)
      ),
    [historyUrls, presetUrlSet, activeDetectedUrls]
  );

  // Viewport geometry calculations
  const isNarrowStage = stageSize.width > 0 && stageSize.width < 640;
  const shouldScaleVirtualDesktop =
    viewport === "desktop" && isNarrowStage && stageSize.width > 0;
  const desktopScale = shouldScaleVirtualDesktop
    ? stageSize.width / VIRTUAL_DESKTOP_WIDTH
    : 1;
  const showCenteredMobileFrame =
    viewport === "mobile" && stageSize.width >= MOBILE_FRAME_WIDTH + 32;

  const isMixedContentRisk =
    typeof window !== "undefined" &&
    window.location.protocol === "https:" &&
    activeUrl.startsWith("http://") &&
    !activeUrl.startsWith("http://localhost") &&
    !activeUrl.startsWith("http://127.0.0.1");

  return (
    <section
      aria-label="Live build preview"
      className="flex-1 min-h-0 flex flex-col overflow-hidden bg-[#F7F8FA] dark:bg-black"
    >
      {/* Compact top toolbar */}
      <div className="shrink-0 px-2.5 sm:px-4 py-2 border-b border-black/[0.06] dark:border-white/[0.08] bg-white dark:bg-[#0B0B0B] z-20">
        <div className="max-w-6xl mx-auto flex items-center gap-1.5 sm:gap-2">
          {/* Port / URL input + dropdown switcher */}
          <div ref={dropdownRef} className="relative flex-1 min-w-0">
            <form
              onSubmit={handleSubmit}
              className={`flex items-center h-9 sm:h-10 rounded-xl bg-[#F3F4F6] dark:bg-[#161616] border transition-colors ${
                inputError
                  ? "border-rose-400 dark:border-rose-500/70"
                  : dropdownOpen
                    ? "border-black/[0.22] dark:border-white/[0.24] bg-white dark:bg-[#1A1A1A]"
                    : "border-black/[0.07] dark:border-white/[0.09] focus-within:border-black/[0.22] dark:focus-within:border-white/[0.24] focus-within:bg-white dark:focus-within:bg-[#1A1A1A]"
              }`}
            >
              <Globe className="w-3.5 h-3.5 ml-2.5 sm:ml-3 text-[#6B7280] dark:text-[#8E95A2] shrink-0" />

              <input
                ref={inputRef}
                type="text"
                inputMode="url"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                value={inputValue}
                onChange={(e) => {
                  setInputValue(e.target.value);
                  if (inputError) setInputError(null);
                }}
                onFocus={() => setDropdownOpen(true)}
                placeholder="localhost:5173 or port"
                aria-label="Local build URL or port"
                className="flex-1 min-w-0 h-full px-2 bg-transparent font-mono text-[12.5px] sm:text-[13px] text-[#111318] dark:text-[#F1F1F1] placeholder:text-[#7C828D] dark:placeholder:text-[#757A84] focus:outline-none truncate"
              />

              {inputValue && (
                <button
                  type="button"
                  onClick={handleClear}
                  aria-label="Clear preview URL"
                  className="h-7 w-7 mr-0.5 rounded-lg flex items-center justify-center text-[#6B7280] dark:text-[#8E95A2] hover:text-[#111318] dark:hover:text-[#F1F1F1] hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition-colors cursor-pointer shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}

              <button
                type="button"
                onClick={() => setDropdownOpen((v) => !v)}
                aria-label="Switch local build"
                aria-expanded={dropdownOpen}
                className="h-7 w-7 mr-1 rounded-lg flex items-center justify-center text-[#5F6368] dark:text-[#9AA0A6] hover:text-[#111318] dark:hover:text-[#F1F1F1] hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition-colors cursor-pointer shrink-0"
              >
                <ChevronDown
                  className={`w-3.5 h-3.5 transition-transform duration-150 ${
                    dropdownOpen ? "rotate-180" : ""
                  }`}
                />
              </button>
            </form>

            {/* Dropdown menu for active builds & common ports */}
            {dropdownOpen && (
              <div
                role="listbox"
                aria-label="Local build targets"
                className="absolute left-0 right-0 sm:right-auto sm:min-w-[340px] sm:max-w-[420px] top-[calc(100%+6px)] z-30 rounded-2xl bg-white dark:bg-[#141414] border border-black/[0.09] dark:border-white/[0.12] shadow-[0_16px_40px_-12px_rgba(15,23,42,0.18)] dark:shadow-[0_20px_48px_-12px_rgba(0,0,0,0.9)] overflow-hidden"
              >
                <div className="max-h-[min(60dvh,360px)] overflow-y-auto chat-scroll py-1.5">
                  {activeDetectedUrls.length > 0 && (
                    <div className="px-1.5 pb-1.5">
                      <div className="px-2.5 py-1 text-[11px] font-medium text-[#6B7280] dark:text-[#8E95A2]">
                        Active &amp; detected builds
                      </div>
                      {activeDetectedUrls.map((url) => {
                        const isLive = liveUrls.includes(url);
                        const isSelected = activeUrl === url;
                        return (
                          <button
                            key={url}
                            type="button"
                            onClick={() => loadTargetUrl(url)}
                            className={`w-full min-h-[40px] px-2.5 py-1.5 rounded-xl flex items-center justify-between gap-2 text-left transition-colors cursor-pointer ${
                              isSelected
                                ? "bg-black/[0.06] dark:bg-white/[0.09] text-[#111318] dark:text-[#F5F7FA]"
                                : "text-[#1F2328] dark:text-[#DCDFE4] hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"
                            }`}
                          >
                            <span className="font-mono text-[12.5px] truncate">
                              {formatShortHost(url)}
                            </span>
                            <span className="inline-flex items-center gap-1.5 shrink-0 text-[11px] text-[#5F6368] dark:text-[#9AA0A6]">
                              <span>{isLive ? "Active" : "From chat"}</span>
                              {isSelected && <Check className="w-3.5 h-3.5" />}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {customRecentUrls.length > 0 && (
                    <div className="px-1.5 pb-1.5 border-t border-black/[0.06] dark:border-white/[0.07] pt-1.5">
                      <div className="px-2.5 py-1 text-[11px] font-medium text-[#6B7280] dark:text-[#8E95A2]">
                        Recent
                      </div>
                      {customRecentUrls.map((url) => {
                        const isSelected = activeUrl === url;
                        return (
                          <button
                            key={url}
                            type="button"
                            onClick={() => loadTargetUrl(url)}
                            className={`w-full min-h-[38px] px-2.5 py-1.5 rounded-xl flex items-center justify-between gap-2 text-left transition-colors cursor-pointer ${
                              isSelected
                                ? "bg-black/[0.06] dark:bg-white/[0.09] text-[#111318] dark:text-[#F5F7FA]"
                                : "text-[#1F2328] dark:text-[#DCDFE4] hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"
                            }`}
                          >
                            <span className="font-mono text-[12.5px] truncate">
                              {formatShortHost(url)}
                            </span>
                            {isSelected && (
                              <Check className="w-3.5 h-3.5 shrink-0" />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  )}

                  <div
                    className={`px-1.5 ${
                      activeDetectedUrls.length > 0 ||
                      customRecentUrls.length > 0
                        ? "border-t border-black/[0.06] dark:border-white/[0.07] pt-1.5"
                        : ""
                    }`}
                  >
                    <div className="px-2.5 py-1 text-[11px] font-medium text-[#6B7280] dark:text-[#8E95A2]">
                      Common localhost ports
                    </div>
                    {COMMON_DEV_PRESETS.map((preset) => {
                      const isSelected = activeUrl === preset.url;
                      const isLive = liveUrls.includes(preset.url);
                      return (
                        <button
                          key={preset.url}
                          type="button"
                          onClick={() => loadTargetUrl(preset.url)}
                          className={`w-full min-h-[38px] px-2.5 py-1.5 rounded-xl flex items-center justify-between gap-2 text-left transition-colors cursor-pointer ${
                            isSelected
                              ? "bg-black/[0.06] dark:bg-white/[0.09] text-[#111318] dark:text-[#F5F7FA]"
                              : "text-[#1F2328] dark:text-[#DCDFE4] hover:bg-black/[0.04] dark:hover:bg-white/[0.06]"
                          }`}
                        >
                          <span className="font-mono text-[12.5px] truncate">
                            {preset.url}
                          </span>
                          <span className="inline-flex items-center gap-1.5 shrink-0 text-[11px] text-[#6B7280] dark:text-[#8E95A2]">
                            <span>
                              {isLive ? `${preset.label} · Active` : preset.label}
                            </span>
                            {isSelected && <Check className="w-3.5 h-3.5" />}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Dropdown scan footer */}
                <div className="px-2 py-1.5 border-t border-black/[0.06] dark:border-white/[0.08] bg-[#FAFAFB] dark:bg-[#101010] flex items-center justify-between">
                  <button
                    type="button"
                    disabled={isScanning}
                    onClick={() => void handleScanPorts(false)}
                    className="min-h-[34px] px-2.5 rounded-lg inline-flex items-center gap-1.5 text-xs font-medium text-[#3C4043] dark:text-[#C4C7C5] hover:bg-black/[0.05] dark:hover:bg-white/[0.07] disabled:opacity-50 transition-colors cursor-pointer"
                  >
                    {isScanning ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Radar className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {isScanning ? "Scanning ports…" : "Scan localhost ports"}
                    </span>
                  </button>
                  <span className="text-[11px] text-[#7C828D] dark:text-[#757A84] pr-1">
                    Enter to load
                  </span>
                </div>
              </div>
            )}
          </div>

          {/* Reload button */}
          <button
            type="button"
            onClick={handleReload}
            disabled={!activeUrl}
            aria-label="Reload preview"
            title="Reload preview"
            className="h-9 w-9 sm:h-10 sm:w-10 rounded-xl flex items-center justify-center border border-black/[0.07] dark:border-white/[0.09] bg-white dark:bg-[#161616] text-[#3C4043] dark:text-[#D5D9E0] hover:bg-[#F3F4F6] dark:hover:bg-[#222222] disabled:opacity-40 disabled:pointer-events-none transition-colors cursor-pointer shrink-0"
          >
            <RotateCw
              className={`w-4 h-4 ${isLoading ? "animate-spin" : ""}`}
            />
          </button>

          {/* Viewport toggle: Mobile / Desktop */}
          <div
            role="group"
            aria-label="Preview viewport width"
            className="h-9 sm:h-10 p-0.5 rounded-xl bg-[#F3F4F6] dark:bg-[#161616] border border-black/[0.07] dark:border-white/[0.09] inline-flex items-center shrink-0"
          >
            <button
              type="button"
              onClick={() => setViewport("mobile")}
              aria-pressed={viewport === "mobile"}
              aria-label="Mobile viewport"
              title="Mobile width"
              className={`h-full w-8 sm:w-9 rounded-[10px] flex items-center justify-center transition-colors cursor-pointer ${
                viewport === "mobile"
                  ? "bg-white dark:bg-[#262626] text-[#111318] dark:text-[#F5F7FA] shadow-[0_1px_2px_rgba(0,0,0,0.08)]"
                  : "text-[#6B7280] dark:text-[#8E95A2] hover:text-[#111318] dark:hover:text-[#E8EAED]"
              }`}
            >
              <Smartphone className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setViewport("desktop")}
              aria-pressed={viewport === "desktop"}
              aria-label="Desktop viewport"
              title="Desktop width"
              className={`h-full w-8 sm:w-9 rounded-[10px] flex items-center justify-center transition-colors cursor-pointer ${
                viewport === "desktop"
                  ? "bg-white dark:bg-[#262626] text-[#111318] dark:text-[#F5F7FA] shadow-[0_1px_2px_rgba(0,0,0,0.08)]"
                  : "text-[#6B7280] dark:text-[#8E95A2] hover:text-[#111318] dark:hover:text-[#E8EAED]"
              }`}
            >
              <Monitor className="w-4 h-4" />
            </button>
          </div>

          {/* Open in new tab */}
          {activeUrl ? (
            <a
              href={activeUrl}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Open preview in new tab"
              title="Open in new tab"
              className="h-9 w-9 sm:h-10 sm:w-10 rounded-xl flex items-center justify-center border border-black/[0.07] dark:border-white/[0.09] bg-white dark:bg-[#161616] text-[#3C4043] dark:text-[#D5D9E0] hover:bg-[#F3F4F6] dark:hover:bg-[#222222] transition-colors shrink-0"
            >
              <ExternalLink className="w-4 h-4" />
            </a>
          ) : (
            <button
              type="button"
              disabled
              aria-label="Open preview in new tab"
              title="Open in new tab"
              className="h-9 w-9 sm:h-10 sm:w-10 rounded-xl flex items-center justify-center border border-black/[0.07] dark:border-white/[0.09] bg-white dark:bg-[#161616] text-[#3C4043] dark:text-[#D5D9E0] opacity-40 pointer-events-none shrink-0"
            >
              <ExternalLink className="w-4 h-4" />
            </button>
          )}
        </div>

        {inputError && (
          <p className="max-w-6xl mx-auto mt-1.5 text-xs text-rose-600 dark:text-rose-400">
            {inputError}
          </p>
        )}
      </div>

      {/* Full-height preview stage — no outer scroll, prevents mobile double-scroll */}
      <div className="flex-1 min-h-0 p-2 sm:p-3 pb-safe overflow-hidden flex flex-col">
        <div
          ref={stageRef}
          className="flex-1 min-h-0 w-full flex items-center justify-center overflow-hidden"
        >
          {!activeUrl ? (
            /* Clean empty state */
            <div className="w-full h-full rounded-2xl border border-black/[0.08] dark:border-white/[0.1] bg-white dark:bg-[#0D0D0D] flex flex-col items-center justify-center px-6 text-center">
              <div className="w-12 h-12 rounded-2xl bg-[#F3F4F6] dark:bg-[#181818] border border-black/[0.06] dark:border-white/[0.08] flex items-center justify-center text-[#5F6368] dark:text-[#9AA0A6] mb-4">
                <Monitor className="w-5 h-5" strokeWidth={1.7} />
              </div>

              <p className="max-w-sm text-[14.5px] font-medium text-[#1F2328] dark:text-[#E8EAED] leading-relaxed text-balance">
                No active build detected — start a dev server or enter a
                localhost port above.
              </p>

              <div className="mt-5 flex flex-wrap items-center justify-center gap-2 max-w-md">
                {COMMON_DEV_PRESETS.slice(0, 3).map((preset) => (
                  <button
                    key={preset.url}
                    type="button"
                    onClick={() => loadTargetUrl(preset.url)}
                    className="min-h-[38px] px-3.5 rounded-xl border border-black/[0.09] dark:border-white/[0.11] bg-[#FAFAFB] dark:bg-[#161616] hover:bg-[#F1F3F6] dark:hover:bg-[#222222] text-xs font-mono text-[#1F2328] dark:text-[#E2E5EA] transition-colors cursor-pointer whitespace-nowrap"
                  >
                    localhost:{preset.port}
                  </button>
                ))}
                <button
                  type="button"
                  disabled={isScanning}
                  onClick={() => void handleScanPorts(true)}
                  className="min-h-[38px] px-3.5 rounded-xl bg-[#111318] dark:bg-[#F1F1F1] text-white dark:text-black text-xs font-medium hover:opacity-90 disabled:opacity-50 transition-opacity inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                >
                  {isScanning ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Radar className="w-3.5 h-3.5" />
                  )}
                  <span>{isScanning ? "Scanning…" : "Scan ports"}</span>
                </button>
              </div>
            </div>
          ) : (
            /* Live iframe container */
            <div
              style={
                showCenteredMobileFrame
                  ? { width: `${MOBILE_FRAME_WIDTH}px` }
                  : undefined
              }
              className={`h-full relative rounded-2xl border border-black/[0.09] dark:border-white/[0.11] bg-white dark:bg-[#0D0D0D] overflow-hidden transition-[width] duration-200 ${
                showCenteredMobileFrame
                  ? "max-w-full shadow-[0_12px_36px_-14px_rgba(15,23,42,0.16)] dark:shadow-[0_18px_44px_-14px_rgba(0,0,0,0.85)]"
                  : "w-full shadow-[0_1px_3px_rgba(15,23,42,0.05)]"
              }`}
            >
              {shouldScaleVirtualDesktop ? (
                <div className="w-full h-full overflow-hidden relative">
                  <iframe
                    key={`${activeUrl}::${reloadKey}`}
                    src={activeUrl}
                    title={`Live preview of ${activeUrl}`}
                    onLoad={handleIframeLoad}
                    referrerPolicy="no-referrer"
                    allow="clipboard-read; clipboard-write; fullscreen"
                    style={{
                      width: `${VIRTUAL_DESKTOP_WIDTH}px`,
                      height: `${Math.ceil(stageSize.height / desktopScale)}px`,
                      transform: `scale(${desktopScale})`,
                      transformOrigin: "top left",
                    }}
                    className="block border-0 bg-white"
                  />
                </div>
              ) : (
                <iframe
                  key={`${activeUrl}::${reloadKey}`}
                  src={activeUrl}
                  title={`Live preview of ${activeUrl}`}
                  onLoad={handleIframeLoad}
                  referrerPolicy="no-referrer"
                  allow="clipboard-read; clipboard-write; fullscreen"
                  className="w-full h-full block border-0 bg-white"
                />
              )}

              {/* Subtle loading spinner overlay while refreshing */}
              {isLoading && (
                <div
                  role="status"
                  aria-live="polite"
                  className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2.5 bg-white/85 dark:bg-black/85 backdrop-blur-[2px]"
                >
                  <Loader2 className="w-5 h-5 animate-spin text-[#4A4E54] dark:text-[#C4C7C5]" />
                  <span className="text-xs font-medium text-[#5F6368] dark:text-[#9AA0A6]">
                    Loading {formatShortHost(activeUrl)}…
                  </span>
                </div>
              )}

              {/* Non-intrusive mixed-content hint only when embedding non-localhost HTTP inside HTTPS */}
              {isMixedContentRisk && !isLoading && (
                <div className="absolute bottom-3 left-3 right-3 z-10 px-3 py-2 rounded-xl bg-white/95 dark:bg-[#161616]/95 border border-black/[0.08] dark:border-white/[0.12] shadow-md flex items-center justify-between gap-2 text-xs text-[#4A4E54] dark:text-[#C4C7C5]">
                  <span className="truncate">
                    HTTP previews on remote hosts may be blocked in HTTPS frames.
                  </span>
                  <a
                    href={activeUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-medium text-[#111318] dark:text-[#F1F1F1] underline underline-offset-2 shrink-0 whitespace-nowrap"
                  >
                    Open tab
                  </a>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
