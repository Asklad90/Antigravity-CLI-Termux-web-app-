export interface NativeActionResult {
  ok: boolean;
  needsPermission?: boolean;
  message: string;
}

interface AntigravityAndroidGlobal {
  isNativeApp?: () => boolean;
  hasTermuxPermission?: () => boolean;
  requestTermuxPermission?: () => void;
  startTermuxBridge?: () => string;
  startAgyRemote?: () => string;
  openTermux?: () => boolean;
}

function getNativeBridge(): AntigravityAndroidGlobal | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { AntigravityAndroid?: AntigravityAndroidGlobal };
  return w.AntigravityAndroid || null;
}

export function isNativeAndroidApp(): boolean {
  try {
    return Boolean(getNativeBridge()?.isNativeApp?.());
  } catch {
    return false;
  }
}

function parseNativeJson(raw: string | undefined, fallbackMsg: string): NativeActionResult {
  if (!raw) return { ok: false, message: fallbackMsg };
  try {
    const parsed = JSON.parse(raw) as Partial<NativeActionResult>;
    return {
      ok: Boolean(parsed.ok),
      needsPermission: Boolean(parsed.needsPermission),
      message: parsed.message || fallbackMsg,
    };
  } catch {
    return { ok: true, message: raw };
  }
}

export function startTermuxBridgeNative(): NativeActionResult {
  const bridge = getNativeBridge();
  if (!bridge?.startTermuxBridge) {
    return { ok: false, message: "Only available inside the Antigravity Android APK." };
  }
  return parseNativeJson(bridge.startTermuxBridge(), "Could not signal Termux.");
}

export function startAgyRemoteNative(): NativeActionResult {
  const bridge = getNativeBridge();
  if (!bridge?.startAgyRemote) {
    return { ok: false, message: "Only available inside the Antigravity Android APK." };
  }
  return parseNativeJson(bridge.startAgyRemote(), "Could not start agy in Termux.");
}

export function openTermuxNative(): boolean {
  try {
    return Boolean(getNativeBridge()?.openTermux?.());
  } catch {
    return false;
  }
}
