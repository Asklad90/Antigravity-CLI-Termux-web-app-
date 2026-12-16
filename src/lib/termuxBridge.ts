import type {
  BridgeHealth,
  ChatMessage,
  ChatSession,
  GroundingSource,
  ResponseModifier,
  SkillsListResponse,
  TermuxBridgeConfig,
  TermuxFileEntry,
  ThinkingDepth,
  ThinkingStepEvent,
  UsageDataResponse,
} from "../types";
import { normalizeThinkingStepEvent } from "./thinkingSteps";

export interface StreamCallbacks {
  onStep?: (step: ThinkingStepEvent) => void;
  onThought?: (chunk: string) => void;
  onText?: (chunk: string) => void;
  onSources?: (sources: GroundingSource[]) => void;
  onStatus?: (status: string) => void;
  onDone?: () => void;
  onError?: (message: string) => void;
}

const STEP_EVENT_NAMES = new Set([
  "step",
  "step_start",
  "step_done",
  "step_complete",
  "step_error",
  "tool",
  "tool_start",
  "tool_call",
  "tool_result",
  "tool_done",
  "tool_error",
]);

function buildUrl(baseUrl: string, endpointPath: string): string {
  const cleanBase = baseUrl.trim().replace(/\/+$/, "");
  const cleanPath = endpointPath.trim().startsWith("/")
    ? endpointPath.trim()
    : `/${endpointPath.trim()}`;
  return `${cleanBase}${cleanPath}`;
}

function toHttpBaseUrl(baseUrl: string): string {
  return baseUrl.trim().replace(/^wss:\/\//i, "https://").replace(/^ws:\/\//i, "http://");
}

function authHeaders(token: string, json = true): HeadersInit {
  const headers: Record<string, string> = {};
  if (json) headers["Content-Type"] = "application/json";
  if (token.trim()) headers["Authorization"] = `Bearer ${token.trim()}`;
  return headers;
}

function extractTextFromJsonPayload(payload: Record<string, unknown>): string | null {
  const directKeys = ["text", "delta", "content", "reply", "output", "response", "message"];
  for (const key of directKeys) {
    if (typeof payload[key] === "string") {
      return payload[key] as string;
    }
  }
  // OpenAI-compatible SSE/JSON chunk fallback
  const choices = payload.choices as Array<Record<string, unknown>> | undefined;
  if (Array.isArray(choices) && choices[0]) {
    const delta = choices[0].delta as Record<string, unknown> | undefined;
    if (delta && typeof delta.content === "string") return delta.content;
    const msg = choices[0].message as Record<string, unknown> | undefined;
    if (msg && typeof msg.content === "string") return msg.content;
  }
  return null;
}

function dispatchStructuredEvent(
  eventName: string,
  payload: Record<string, unknown>,
  callbacks: StreamCallbacks
): void {
  const payloadType =
    typeof payload.type === "string"
      ? payload.type.toLowerCase()
      : typeof payload.event === "string"
        ? payload.event.toLowerCase()
        : "";
  const effectiveEvent =
    eventName !== "message" ? eventName.toLowerCase() : payloadType || "message";

  if (STEP_EVENT_NAMES.has(effectiveEvent)) {
    const rawStep =
      payload.step && typeof payload.step === "object" && !Array.isArray(payload.step)
        ? (payload.step as Record<string, unknown>)
        : payload;
    const step = normalizeThinkingStepEvent(rawStep, effectiveEvent);
    if (step) {
      callbacks.onStep?.(step);
    }
    return;
  }

  if (effectiveEvent === "thought") {
    const thoughtText =
      typeof payload.text === "string"
        ? payload.text
        : typeof payload.thought === "string"
          ? payload.thought
          : typeof payload.delta === "string"
            ? payload.delta
            : null;
    if (thoughtText) callbacks.onThought?.(thoughtText);
    return;
  }

  if (effectiveEvent === "status") {
    const statusText =
      typeof payload.text === "string"
        ? payload.text
        : typeof payload.status === "string"
          ? payload.status
          : null;
    if (statusText) callbacks.onStatus?.(statusText);
    return;
  }

  if (effectiveEvent === "sources" && Array.isArray(payload.sources)) {
    callbacks.onSources?.(payload.sources as GroundingSource[]);
    return;
  }

  if (effectiveEvent === "error") {
    const msg =
      typeof payload.message === "string"
        ? payload.message
        : typeof payload.error === "string"
          ? payload.error
          : "Backend returned an error.";
    callbacks.onError?.(msg);
    return;
  }

  if (effectiveEvent === "done") {
    callbacks.onDone?.();
    return;
  }

  // Generic message frame: handle embedded step, thought, sources, or text
  if (payload.step && typeof payload.step === "object" && !Array.isArray(payload.step)) {
    const step = normalizeThinkingStepEvent(
      payload.step as Record<string, unknown>,
      "step"
    );
    if (step) callbacks.onStep?.(step);
  }
  if (typeof payload.thought === "string") {
    callbacks.onThought?.(payload.thought);
  }
  if (Array.isArray(payload.sources)) {
    callbacks.onSources?.(payload.sources as GroundingSource[]);
  }
  const extracted = extractTextFromJsonPayload(payload);
  if (extracted) {
    callbacks.onText?.(extracted);
  }
}

async function consumeSseStream(
  response: Response,
  callbacks: StreamCallbacks
): Promise<void> {
  if (!response.body) {
    throw new Error("Streaming response body is unavailable.");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  const processBlock = (block: string) => {
    if (!block.trim()) return;
    let eventName = "message";
    const dataLines: string[] = [];

    for (const line of block.split(/\r?\n/)) {
      if (line.startsWith("event:")) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith("data:")) {
        dataLines.push(line.slice(5).trimStart());
      }
    }

    if (dataLines.length === 0) return;
    const rawData = dataLines.join("\n").trim();
    if (!rawData || rawData === "[DONE]") {
      if (rawData === "[DONE]") callbacks.onDone?.();
      return;
    }

    try {
      const payload = JSON.parse(rawData) as Record<string, unknown>;
      dispatchStructuredEvent(eventName, payload, callbacks);
    } catch {
      // Plain text inside SSE data line
      if (STEP_EVENT_NAMES.has(eventName.toLowerCase())) {
        const step = normalizeThinkingStepEvent({ label: rawData }, eventName);
        if (step) callbacks.onStep?.(step);
      } else if (eventName === "thought") {
        callbacks.onThought?.(rawData);
      } else if (eventName === "error") {
        callbacks.onError?.(rawData);
      } else {
        callbacks.onText?.(rawData);
      }
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const parts = buffer.split(/\r?\n\r?\n/);
    buffer = parts.pop() || "";
    for (const part of parts) {
      processBlock(part);
    }
  }

  if (buffer.trim()) {
    processBlock(buffer);
  }
}

async function consumeNdjsonStream(
  response: Response,
  callbacks: StreamCallbacks
): Promise<void> {
  if (!response.body) {
    throw new Error("Streaming response body is unavailable.");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  const processLine = (line: string) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    try {
      const payload = JSON.parse(trimmed) as Record<string, unknown>;
      dispatchStructuredEvent("message", payload, callbacks);
    } catch {
      callbacks.onText?.(trimmed + "\n");
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() || "";
    for (const line of lines) {
      processLine(line);
    }
  }

  if (buffer.trim()) {
    processLine(buffer);
  }
  callbacks.onDone?.();
}

async function consumePlainTextStream(
  response: Response,
  callbacks: StreamCallbacks
): Promise<void> {
  if (!response.body) {
    const full = await response.text();
    if (full) callbacks.onText?.(full);
    callbacks.onDone?.();
    return;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    const chunk = decoder.decode(value, { stream: true });
    if (chunk) callbacks.onText?.(chunk);
  }
  const tail = decoder.decode();
  if (tail) callbacks.onText?.(tail);
  callbacks.onDone?.();
}

async function streamViaWebSocket(
  endpoint: string,
  payload: Record<string, unknown>,
  token: string,
  signal: AbortSignal | undefined,
  callbacks: StreamCallbacks
): Promise<void> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const wsUrl = token.trim()
      ? `${endpoint}${endpoint.includes("?") ? "&" : "?"}token=${encodeURIComponent(token.trim())}`
      : endpoint;

    const ws = new WebSocket(wsUrl);

    const cleanup = () => {
      if (signal) {
        signal.removeEventListener("abort", handleAbort);
      }
    };

    const handleAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      try {
        ws.close();
      } catch {
        // Ignore close error
      }
      reject(new DOMException("Aborted", "AbortError"));
    };

    if (signal?.aborted) {
      handleAbort();
      return;
    }
    signal?.addEventListener("abort", handleAbort, { once: true });

    ws.onopen = () => {
      ws.send(JSON.stringify(payload));
    };

    ws.onmessage = (event) => {
      if (typeof event.data !== "string") return;
      const raw = event.data.trim();
      if (!raw || raw === "[DONE]") {
        if (raw === "[DONE]" && !settled) {
          settled = true;
          cleanup();
          callbacks.onDone?.();
          ws.close();
          resolve();
        }
        return;
      }

      try {
        const parsed = JSON.parse(raw) as Record<string, unknown>;
        const eventType =
          typeof parsed.event === "string"
            ? parsed.event
            : typeof parsed.type === "string"
              ? parsed.type
              : "message";
        if (eventType.toLowerCase() === "done") {
          if (!settled) {
            settled = true;
            cleanup();
            callbacks.onDone?.();
            ws.close();
            resolve();
          }
          return;
        }
        dispatchStructuredEvent(eventType, parsed, callbacks);
      } catch {
        callbacks.onText?.(raw);
      }
    };

    ws.onerror = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(
        new Error(
          `WebSocket connection to ${endpoint} failed. Ensure your Termux backend is running.`
        )
      );
    };

    ws.onclose = () => {
      if (settled) return;
      settled = true;
      cleanup();
      callbacks.onDone?.();
      resolve();
    };
  });
}

export async function streamTermuxChat(params: {
  sessionId: string;
  messages: ChatMessage[];
  profileId: string;
  systemInstruction: string;
  thinkingLevel: ThinkingDepth;
  enableSearch: boolean;
  mode?: "Plan" | "Ask" | "Build";
  modelId?: string;
  modelName?: string;
  effort?: "Low" | "Medium" | "High" | "Max";
  autoMode?: boolean;
  capabilities?: string[];
  modifier?: ResponseModifier;
  config: TermuxBridgeConfig;
  signal?: AbortSignal;
  callbacks: StreamCallbacks;
}): Promise<void> {
  const endpoint = buildUrl(params.config.url, params.config.chatPath || "/chat");
  if (!params.config.url.trim()) {
    throw new Error("Termux backend URL is not configured.");
  }

  const lastUser = [...params.messages].reverse().find((m) => m.role === "user");

  const payload = {
    sessionId: params.sessionId,
    prompt: lastUser?.text || "",
    messages: params.messages.map((m) => ({
      role: m.role,
      text: m.text,
      attachments: m.attachments?.map((a) => ({
        name: a.name,
        mimeType: a.mimeType,
        kind: a.kind,
        base64Data: a.base64Data,
        textContent: a.textContent,
      })),
    })),
    attachments: lastUser?.attachments?.map((a) => ({
      name: a.name,
      mimeType: a.mimeType,
      kind: a.kind,
      base64Data: a.base64Data,
      textContent: a.textContent,
    })),
    profile: params.profileId,
    systemInstruction: params.systemInstruction,
    mode: params.mode || "Build",
    modelId: params.modelId,
    modelName: params.modelName,
    effort: params.effort,
    autoMode: Boolean(params.autoMode),
    capabilities: params.capabilities && params.capabilities.length > 0 ? params.capabilities : undefined,
    thinkingLevel: params.thinkingLevel,
    enableSearch: params.enableSearch,
    modifier: params.modifier,
    cwd: params.config.cwd || undefined,
    cliCmd: params.config.cliCmd || "antigravity",
  };

  if (/^wss?:\/\//i.test(endpoint)) {
    await streamViaWebSocket(
      endpoint,
      payload,
      params.config.token,
      params.signal,
      params.callbacks
    );
    return;
  }

  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: "POST",
      headers: authHeaders(params.config.token, true),
      body: JSON.stringify(payload),
      signal: params.signal,
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      throw err;
    }
    throw new Error(
      `Could not reach your Termux backend at ${endpoint}. Start your backend server in Termux and check CORS headers.`
    );
  }

  if (!response.ok) {
    let errMsg = `Termux backend returned HTTP ${response.status}`;
    try {
      const json = await response.json();
      if (json.error || json.message) errMsg = json.error || json.message;
    } catch {
      const txt = await response.text().catch(() => "");
      if (txt) errMsg = txt.slice(0, 240);
    }
    throw new Error(errMsg);
  }

  const contentType = (response.headers.get("content-type") || "").toLowerCase();

  if (contentType.includes("text/event-stream")) {
    await consumeSseStream(response, params.callbacks);
    return;
  }

  if (
    contentType.includes("application/x-ndjson") ||
    contentType.includes("application/jsonl")
  ) {
    await consumeNdjsonStream(response, params.callbacks);
    return;
  }

  if (contentType.includes("application/json")) {
    const data = (await response.json()) as Record<string, unknown>;
    if (Array.isArray(data.steps)) {
      for (const item of data.steps) {
        if (item && typeof item === "object") {
          const step = normalizeThinkingStepEvent(
            item as Record<string, unknown>,
            "step_done"
          );
          if (step) params.callbacks.onStep?.(step);
        }
      }
    }
    if (typeof data.thought === "string") {
      params.callbacks.onThought?.(data.thought);
    } else if (typeof data.reasoning === "string") {
      params.callbacks.onThought?.(data.reasoning);
    }
    if (Array.isArray(data.sources)) {
      params.callbacks.onSources?.(data.sources as GroundingSource[]);
    }
    const text = extractTextFromJsonPayload(data);
    if (text !== null) {
      params.callbacks.onText?.(text);
    } else {
      params.callbacks.onText?.(JSON.stringify(data, null, 2));
    }
    params.callbacks.onDone?.();
    return;
  }

  // Raw text/stdout streaming fallback
  await consumePlainTextStream(response, params.callbacks);
}

export async function testTermuxBridge(
  config: TermuxBridgeConfig
): Promise<BridgeHealth> {
  if (!config.url.trim()) {
    return {
      ok: false,
      error: "Enter your Termux backend URL (e.g. http://127.0.0.1:8787).",
      checkedAt: Date.now(),
    };
  }

  const endpoint = buildUrl(toHttpBaseUrl(config.url), config.healthPath || "/health");
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);

  try {
    const response = await fetch(endpoint, {
      method: "GET",
      headers: authHeaders(config.token, false),
      signal: controller.signal,
    });
    clearTimeout(timeout);

    if (!response.ok) {
      const errData = await response.json().catch(() => ({}));
      return {
        ok: false,
        statusCode: response.status,
        error: errData.error || `Backend responded with HTTP ${response.status}`,
        checkedAt: Date.now(),
      };
    }

    const contentType = (response.headers.get("content-type") || "").toLowerCase();
    if (contentType.includes("application/json")) {
      const data = await response.json();
      return {
        ok: data.ok !== false,
        cwd: data.cwd,
        hostname: data.hostname,
        platform: data.platform,
        cliCmd: data.cliCmd || config.cliCmd,
        cliAvailable: data.cliAvailable,
        statusCode: response.status,
        checkedAt: Date.now(),
      };
    }

    return {
      ok: true,
      statusCode: response.status,
      cliCmd: config.cliCmd,
      checkedAt: Date.now(),
    };
  } catch (err) {
    clearTimeout(timeout);
    const isAbort = err instanceof DOMException && err.name === "AbortError";
    return {
      ok: false,
      error: isAbort
        ? `Connection to ${endpoint} timed out.`
        : `Unable to reach ${endpoint}. Ensure your Termux backend is running with CORS enabled.`,
      checkedAt: Date.now(),
    };
  }
}

export async function execTermuxCommand(
  config: TermuxBridgeConfig,
  command: string
): Promise<{ exitCode: number; stdout: string; stderr: string; cwd?: string }> {
  const endpoint = buildUrl(toHttpBaseUrl(config.url), config.execPath || "/exec");
  const response = await fetch(endpoint, {
    method: "POST",
    headers: authHeaders(config.token, true),
    body: JSON.stringify({
      command,
      cwd: config.cwd || undefined,
    }),
  });

  if (!response.ok) {
    const errData = await response.json().catch(() => ({}));
    throw new Error(errData.error || `Command execution failed (${response.status})`);
  }

  return response.json();
}

export async function listTermuxFiles(
  config: TermuxBridgeConfig,
  dir?: string
): Promise<{ cwd: string; parent: string; items: TermuxFileEntry[] }> {
  const endpoint = buildUrl(toHttpBaseUrl(config.url), config.filesPath || "/files");
  const target = dir || config.cwd || "";
  const query = target ? `?dir=${encodeURIComponent(target)}` : "";
  const response = await fetch(`${endpoint}${query}`, {
    method: "GET",
    headers: authHeaders(config.token, false),
  });

  if (!response.ok) {
    const errData = await response.json().catch(() => ({}));
    throw new Error(errData.error || `Could not list files (${response.status})`);
  }

  return response.json();
}

export async function readTermuxFile(
  config: TermuxBridgeConfig,
  filePath: string
): Promise<{ name: string; path: string; content: string }> {
  const endpoint = buildUrl(toHttpBaseUrl(config.url), "/file");
  const response = await fetch(
    `${endpoint}?path=${encodeURIComponent(filePath)}`,
    {
      method: "GET",
      headers: authHeaders(config.token, false),
    }
  );

  if (!response.ok) {
    const errData = await response.json().catch(() => ({}));
    throw new Error(errData.error || `Could not read file (${response.status})`);
  }

  return response.json();
}

export async function deleteTermuxSession(
  config: TermuxBridgeConfig,
  sessionId: string
): Promise<void> {
  if (!config.url.trim() || !sessionId.trim()) return;
  try {
    const endpoint = buildUrl(
      toHttpBaseUrl(config.url),
      `/sessions/${encodeURIComponent(sessionId)}`
    );
    await fetch(endpoint, {
      method: "DELETE",
      headers: authHeaders(config.token, false),
    });
  } catch {
    // Best-effort cleanup
  }
}

export interface ServerSessionSummary {
  sessionId: string;
  conversationId: string;
  messageCount: number;
  cwd: string;
  model?: string;
  title?: string;
  pinned?: boolean;
  hasTranscript?: boolean;
  createdAt: number;
  updatedAt: number;
}

export async function fetchTermuxSessions(
  config: TermuxBridgeConfig
): Promise<ServerSessionSummary[]> {
  if (!config.url.trim()) return [];
  const endpoint = buildUrl(toHttpBaseUrl(config.url), "/sessions");
  const response = await fetch(endpoint, {
    method: "GET",
    headers: authHeaders(config.token, false),
  });
  if (!response.ok) return [];
  const data = (await response.json()) as {
    ok?: boolean;
    sessions?: ServerSessionSummary[];
  };
  return Array.isArray(data.sessions) ? data.sessions : [];
}

export async function fetchTermuxSessionMessages(
  config: TermuxBridgeConfig,
  sessionId: string
): Promise<ChatSession | null> {
  if (!config.url.trim() || !sessionId) return null;
  const endpoint = buildUrl(
    toHttpBaseUrl(config.url),
    `/sessions/${encodeURIComponent(sessionId)}/messages`
  );
  const response = await fetch(endpoint, {
    method: "GET",
    headers: authHeaders(config.token, false),
  });
  if (!response.ok) return null;
  const data = (await response.json()) as {
    ok?: boolean;
    session?: {
      id: string;
      title: string;
      profileId?: string;
      pinned?: boolean;
      createdAt: number;
      updatedAt: number;
      messageCount?: number;
      messages?: ChatMessage[];
    };
  };
  if (!data.ok || !data.session) return null;
  return {
    id: data.session.id,
    title: data.session.title || "Recovered conversation",
    profileId: data.session.profileId || "antigravity-default",
    pinned: Boolean(data.session.pinned),
    createdAt: data.session.createdAt,
    updatedAt: data.session.updatedAt,
    serverMessageCount:
      data.session.messageCount ?? data.session.messages?.length ?? 0,
    messages: Array.isArray(data.session.messages)
      ? data.session.messages.map((m) => ({ ...m, isStreaming: false }))
      : [],
  };
}

export async function patchTermuxSession(
  config: TermuxBridgeConfig,
  sessionId: string,
  updates: { title?: string; pinned?: boolean }
): Promise<void> {
  if (!config.url.trim() || !sessionId) return;
  try {
    const endpoint = buildUrl(
      toHttpBaseUrl(config.url),
      `/sessions/${encodeURIComponent(sessionId)}`
    );
    await fetch(endpoint, {
      method: "PATCH",
      headers: authHeaders(config.token, true),
      body: JSON.stringify(updates),
    });
  } catch {
    // Best-effort sync
  }
}

export interface RemoteControlStatusResponse {
  ok: boolean;
  server: {
    pid: number;
    uptimeSeconds: number;
    port: number;
    host: string;
    projectRoot: string;
    lanUrls: string[];
    user: string;
    sshdAvailable: boolean;
    wakeLockAvailable: boolean;
    openUrlAvailable: boolean;
  };
  agy: {
    available: boolean;
    binary?: string;
    displayCmd: string;
  };
  remoteControl: {
    running: boolean;
    output: string;
  };
  launchers: {
    widgetWebPath: string;
    widgetWebInstalled: boolean;
    widgetAgyPath: string;
    widgetAgyInstalled: boolean;
    bootScriptPath: string;
    bootScriptInstalled: boolean;
  };
  remoteCommands: {
    termuxStart: string;
    sshStartServer: string;
    sshStartAgy: string;
  };
}

export async function getTermuxControlStatus(
  config: TermuxBridgeConfig
): Promise<RemoteControlStatusResponse> {
  const endpoint = buildUrl(toHttpBaseUrl(config.url), "/control/status");
  const response = await fetch(endpoint, {
    method: "GET",
    headers: authHeaders(config.token, false),
  });
  if (!response.ok) {
    const errData = await response.json().catch(() => ({}));
    throw new Error(errData.error || `Failed to load control status (${response.status})`);
  }
  return response.json();
}

export async function triggerAgyRemoteControl(
  config: TermuxBridgeConfig,
  action: "start" | "status" | "stop",
  name?: string
): Promise<{
  ok: boolean;
  exitCode: number;
  stdout: string;
  stderr: string;
  running?: boolean;
  url?: string;
}> {
  const endpoint = buildUrl(toHttpBaseUrl(config.url), "/control/agy-remote");
  const response = await fetch(endpoint, {
    method: "POST",
    headers: authHeaders(config.token, true),
    body: JSON.stringify({
      action,
      name: name?.trim() || undefined,
      cliCmd: config.cliCmd || "agy",
    }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok && data.ok !== false) {
    throw new Error(data.error || `Remote control action failed (${response.status})`);
  }
  return data;
}

export async function installTermuxLaunchersRemote(
  config: TermuxBridgeConfig
): Promise<{ ok: boolean; installed: Array<{ label: string; path: string }> }> {
  const endpoint = buildUrl(toHttpBaseUrl(config.url), "/control/install-launchers");
  const response = await fetch(endpoint, {
    method: "POST",
    headers: authHeaders(config.token, true),
    body: JSON.stringify({}),
  });
  if (!response.ok) {
    const errData = await response.json().catch(() => ({}));
    throw new Error(errData.error || `Could not install launchers (${response.status})`);
  }
  return response.json();
}

export async function restartTermuxBridgeServer(
  config: TermuxBridgeConfig
): Promise<{ ok: boolean; message: string }> {
  const endpoint = buildUrl(toHttpBaseUrl(config.url), "/control/restart-server");
  const response = await fetch(endpoint, {
    method: "POST",
    headers: authHeaders(config.token, true),
    body: JSON.stringify({}),
  });
  if (!response.ok) {
    const errData = await response.json().catch(() => ({}));
    throw new Error(errData.error || `Could not restart server (${response.status})`);
  }
  return response.json();
}

export async function fetchInstalledSkills(
  config: TermuxBridgeConfig
): Promise<SkillsListResponse> {
  const endpoint = buildUrl(toHttpBaseUrl(config.url), "/skills");
  const query = config.cwd?.trim()
    ? `?cwd=${encodeURIComponent(config.cwd.trim())}`
    : "";
  const response = await fetch(`${endpoint}${query}`, {
    method: "GET",
    headers: authHeaders(config.token, false),
  });
  if (!response.ok) {
    const errData = await response.json().catch(() => ({}));
    throw new Error(errData.error || `Failed to load skills (${response.status})`);
  }
  return response.json();
}

export async function fetchUsageData(
  config: TermuxBridgeConfig,
  options?: { refresh?: boolean }
): Promise<UsageDataResponse> {
  const endpoint = buildUrl(toHttpBaseUrl(config.url), "/usage");
  const params = new URLSearchParams();
  if (options?.refresh) params.set("refresh", "1");
  if (config.cliCmd?.trim()) params.set("cliCmd", config.cliCmd.trim());
  const qs = params.toString();
  const response = await fetch(`${endpoint}${qs ? `?${qs}` : ""}`, {
    method: "GET",
    headers: authHeaders(config.token, false),
  });
  if (!response.ok) {
    const errData = await response.json().catch(() => ({}));
    throw new Error(errData.error || `Failed to load usage data (${response.status})`);
  }
  return response.json();
}

export function isLocalImagePath(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  if (/^(https?:|data:|blob:)/i.test(trimmed)) return false;
  const clean = trimmed.replace(/^file:\/\//i, "").split(/[?#]/)[0];
  if (!clean.startsWith("/") && !clean.startsWith("~/")) return false;
  return /\.(png|jpe?g|webp|gif|svg|avif|bmp)$/i.test(clean);
}

export function normalizeLocalFilePath(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith("file://")) {
    const stripped = trimmed.slice("file://".length);
    try {
      return decodeURIComponent(stripped);
    } catch {
      return stripped;
    }
  }
  return trimmed;
}

export function buildTermuxMediaUrl(
  config: TermuxBridgeConfig,
  rawSrc: string,
  options?: { download?: boolean }
): string | null {
  const trimmed = rawSrc.trim();
  if (!trimmed) return null;

  if (/^(https?:\/\/|data:image\/|blob:)/i.test(trimmed)) {
    return trimmed;
  }

  if (!config.url.trim()) return null;

  const localPath = normalizeLocalFilePath(trimmed).split(/[?#]/)[0];
  if (!localPath.startsWith("/") && !localPath.startsWith("~/")) {
    return null;
  }

  const endpoint = buildUrl(toHttpBaseUrl(config.url), "/media");
  const params = new URLSearchParams();
  params.set("path", localPath);
  if (options?.download) params.set("download", "1");
  if (config.token.trim()) params.set("token", config.token.trim());
  return `${endpoint}?${params.toString()}`;
}

export function stripMarkdownForSpeech(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?```/g, " code snippet ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/[*_~>]+/g, "")
    .replace(/\n{2,}/g, ". ")
    .replace(/\n/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
}
