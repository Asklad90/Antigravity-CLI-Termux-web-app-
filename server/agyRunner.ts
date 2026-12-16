import path from "node:path";
import type { ServerConfig } from "./config.ts";
import { expandHomePath, resolveAgyBinary } from "./config.ts";
import { resolveModelSlugSync } from "./models.ts";
import type { SessionStore } from "./sessions.ts";
import type { AgyWorkerPool } from "./workerPool.ts";
import {
  formatAttachmentsForPrompt,
  materializeAttachments,
  type IncomingAttachment,
} from "./attachments.ts";

export interface IncomingChatMessage {
  role: "user" | "model" | "assistant";
  text: string;
  attachments?: IncomingAttachment[];
}

export interface ChatRequestBody {
  sessionId?: string;
  prompt?: string;
  messages?: IncomingChatMessage[];
  attachments?: IncomingAttachment[];
  profile?: string;
  systemInstruction?: string;
  mode?: "Plan" | "Ask" | "Build" | string;
  modelId?: string;
  modelName?: string;
  effort?: string;
  autoMode?: boolean;
  capabilities?: string[];
  thinkingLevel?: string;
  enableSearch?: boolean;
  modifier?: "shorter" | "longer" | "simpler" | "technical" | string;
  cwd?: string;
  cliCmd?: string;
}

export interface SseEmitter {
  send: (event: string, data: Record<string, unknown>) => void;
  comment: (text: string) => void;
  isClosed: () => boolean;
}

const MODIFIER_PROMPTS: Record<string, string> = {
  shorter:
    "Rewrite your immediately preceding response to be noticeably shorter and more concise while preserving the essential information and code.",
  longer:
    "Expand your immediately preceding response with deeper explanation, concrete examples, and helpful edge-case details.",
  simpler:
    "Rewrite your immediately preceding response in simpler, clearer language that is easy to follow quickly on mobile.",
  technical:
    "Rewrite your immediately preceding response to be more technically rigorous, precise, and implementation-focused.",
};

const CAPABILITY_HINTS: Record<string, string> = {
  shell: "Use shell/terminal commands when helpful to verify or execute steps.",
  codebase: "Inspect the repository structure, files, and git state thoroughly.",
  canvas: "Provide clean, complete code blocks or clear diffs.",
  deep_research: "Perform thorough multi-step web/docs verification when needed.",
  agent_plan: "Structure your work into a clear, actionable step-by-step plan.",
};

function normalizeToolName(rawTool: string): string {
  const lower = rawTool.toLowerCase();
  if (lower === "view_file") return "read_file";
  if (lower === "write_to_file") return "write_file";
  if (
    lower === "replace_file_content" ||
    lower === "multi_replace_file_content" ||
    lower === "sed_file"
  ) {
    return "edit_file";
  }
  if (lower === "find_by_name") return "find_files";
  if (lower === "list_dir") return "list_files";
  return rawTool;
}

function asString(value: unknown): string | undefined {
  if (typeof value === "string") {
    const t = value.trim();
    return t ? t : undefined;
  }
  return undefined;
}

function extractUrlsAsSources(
  text: string
): Array<{ title: string; uri: string }> {
  const sources: Array<{ title: string; uri: string }> = [];
  const seen = new Set<string>();

  const mdRegex = /\[([^\]]{1,120})\]\((https?:\/\/[^\s)]+)\)/g;
  let match: RegExpExecArray | null;
  while ((match = mdRegex.exec(text)) !== null) {
    const title = match[1].trim();
    const uri = match[2].replace(/[.,;:!?]+$/, "");
    if (!seen.has(uri)) {
      seen.add(uri);
      sources.push({ title: title || uri, uri });
    }
  }

  if (sources.length === 0) {
    const bareRegex = /\bhttps?:\/\/[^\s"'<>)\]]+/g;
    while ((match = bareRegex.exec(text)) !== null) {
      const uri = match[0].replace(/[.,;:!?]+$/, "");
      if (!seen.has(uri)) {
        seen.add(uri);
        try {
          const host = new URL(uri).hostname.replace(/^www\./, "");
          sources.push({ title: host, uri });
        } catch {
          sources.push({ title: uri, uri });
        }
      }
      if (sources.length >= 8) break;
    }
  }

  return sources.slice(0, 8);
}

function buildStepPayload(stepUpdate: Record<string, unknown>): {
  step: Record<string, unknown>;
  sources?: Array<{ title: string; uri: string }>;
} {
  const stepIndex = stepUpdate.step_index ?? 0;
  const rawToolName =
    asString(stepUpdate.tool_name) ||
    asString((stepUpdate.tool_info as Record<string, unknown> | undefined)?.name) ||
    "tool";
  const tool = normalizeToolName(rawToolName);

  const rawState = (asString(stepUpdate.state) || "ACTIVE").toUpperCase();
  const status =
    rawState === "ERROR" || rawState === "FAILED" || rawState === "CANCELLED"
      ? "error"
      : rawState === "DONE" || rawState === "COMPLETED" || rawState === "SUCCESS"
        ? "done"
        : "running";

  const toolInfo =
    (stepUpdate.tool_info as Record<string, unknown> | undefined) || {};
  const params =
    (toolInfo.parameters as Record<string, unknown> | undefined) || {};
  const rawOutput =
    asString(toolInfo.output) ||
    asString(stepUpdate.output) ||
    asString(toolInfo.stdout) ||
    asString(toolInfo.result) ||
    "";
  const rawStderr = asString(toolInfo.stderr) || "";
  const output = rawStderr
    ? rawOutput
      ? `${rawOutput}\n${rawStderr}`
      : rawStderr
    : rawOutput;

  const pathArg = asString(
    params.Path ??
      params.TargetFile ??
      params.AbsolutePath ??
      params.DirectoryPath ??
      params.SearchPath ??
      params.path ??
      params.file
  );
  const commandArg = asString(
    params.CommandLine ?? params.command ?? params.cmd
  );
  const queryArg = asString(
    params.Query ?? params.query ?? params.Pattern ?? params.pattern
  );
  const urlArg = asString(params.Url ?? params.url);
  const summaryArg = asString(params.toolSummary ?? params.Description);

  const payload: Record<string, unknown> = {
    id: `agy_step_${stepIndex}`,
    tool,
    status,
  };

  if (pathArg) payload.path = pathArg;
  if (commandArg) payload.command = commandArg;
  if (queryArg) payload.query = queryArg;
  if (urlArg) payload.url = urlArg;
  if (output) {
    payload.output =
      output.length > 12_000
        ? `…[earlier output truncated]\n${output.slice(-12_000)}`
        : output;
  }

  // Prefer human-friendly toolSummary when provided by agy (e.g. "Build frontend", "Run tests")
  if (summaryArg && rawToolName.toLowerCase() === "run_command") {
    payload.label = status === "running" ? `${summaryArg}...` : summaryArg;
  } else if (commandArg && rawToolName.toLowerCase() === "run_command") {
    const lowerCmd = commandArg.toLowerCase();
    if (/\b(npm|pnpm|yarn|bun)\s+(run\s+)?build\b|\bvite\s+build\b|\bgradle\s+assemble/.test(lowerCmd)) {
      payload.label = status === "running" ? "Building project..." : "Built project";
    } else if (/\b(npm|pnpm|yarn|bun|pip)\s+install\b/.test(lowerCmd)) {
      payload.label = status === "running" ? "Installing dependencies..." : "Installed dependencies";
    } else if (/\b(pytest|vitest|jest|npm\s+test|cargo\s+test|go\s+test)\b/.test(lowerCmd)) {
      payload.label = status === "running" ? "Running tests..." : "Ran tests";
    }
  } else if (!pathArg && !commandArg && !queryArg && !urlArg && summaryArg) {
    payload.target = summaryArg;
  }

  let sources: Array<{ title: string; uri: string }> | undefined;

  if (status !== "running" && output) {
    const exitMatch = output.match(/Command exited with code (\d+)/i);
    if (exitMatch) {
      const code = Number(exitMatch[1]);
      payload.exitCode = code;
      if (code !== 0) {
        payload.status = "error";
      }
    }

    const linesMatch = output.match(/Showing lines \d+-(\d+) of (\d+)/i);
    if (linesMatch) {
      payload.lines = Number(linesMatch[2]);
    }

    const lowerTool = rawToolName.toLowerCase();
    if (
      lowerTool.includes("search_web") ||
      lowerTool.includes("read_url") ||
      lowerTool.includes("browser")
    ) {
      const found = extractUrlsAsSources(output);
      if (found.length > 0) {
        sources = found;
      }
    }
  }

  return { step: payload, sources };
}

function buildPrompt(params: {
  body: ChatRequestBody;
  isContinuing: boolean;
  attachmentsText: string;
}): string {
  const { body, isContinuing, attachmentsText } = params;
  const rawPrompt = (body.prompt || "").trim();
  const modifier = (body.modifier || "").trim().toLowerCase();

  if (modifier && MODIFIER_PROMPTS[modifier] && isContinuing) {
    return `${MODIFIER_PROMPTS[modifier]}${attachmentsText}`;
  }

  if (isContinuing) {
    const core = rawPrompt || "Please analyze the attached file(s).";
    return `${core}${attachmentsText}`;
  }

  const sections: string[] = [];
  const contextLines: string[] = [
    "Formatting: Never output walls of text. Separate every step or status update with a blank line (\\n\\n), use bold short headers, and list actions as concise bullet points.",
  ];

  if (
    body.profile &&
    body.profile !== "antigravity-default" &&
    body.systemInstruction
  ) {
    contextLines.push(`Profile (${body.profile}): ${body.systemInstruction.trim()}`);
  }

  if (body.mode === "Ask") {
    contextLines.push(
      "Mode: Ask — answer questions and inspect files read-only; do not edit files or run destructive commands unless explicitly asked."
    );
  } else if (body.mode === "Plan") {
    contextLines.push(
      "Mode: Plan — focus on inspecting the workspace and producing a clear, ordered implementation plan before making edits."
    );
  }

  if (Array.isArray(body.capabilities) && body.capabilities.length > 0) {
    const hints = body.capabilities
      .map((c) => CAPABILITY_HINTS[c])
      .filter(Boolean);
    if (hints.length > 0) {
      contextLines.push(`Requested capabilities: ${hints.join(" ")}`);
    }
  }

  if (contextLines.length > 0) {
    sections.push(`[Session context]\n${contextLines.join("\n")}`);
  }

  const messages = Array.isArray(body.messages) ? body.messages : [];
  if (modifier && MODIFIER_PROMPTS[modifier] && messages.length > 0) {
    const recent = messages.slice(-8);
    const transcript = recent
      .map((m) => `${m.role === "user" ? "User" : "Assistant"}: ${m.text}`)
      .join("\n\n");
    sections.push(`[Conversation so far]\n${transcript}`);
    sections.push(`${MODIFIER_PROMPTS[modifier]}${attachmentsText}`);
    return sections.join("\n\n");
  }

  if (messages.length > 1) {
    const prior = messages.slice(0, -1).slice(-8);
    if (prior.length > 0) {
      const transcript = prior
        .map((m) => `${m.role === "user" ? "User" : "Assistant"}: ${m.text}`)
        .join("\n\n");
      sections.push(`[Prior conversation context]\n${transcript}`);
    }
  }

  const core = rawPrompt || "Please analyze the attached file(s).";
  sections.push(`${core}${attachmentsText}`);

  return sections.join("\n\n");
}

export async function runAgyChatTurn(params: {
  body: ChatRequestBody;
  config: ServerConfig;
  sessions: SessionStore;
  workerPool: AgyWorkerPool;
  emitter: SseEmitter;
  signal: AbortSignal;
}): Promise<void> {
  const { body, config, sessions, workerPool, emitter, signal } = params;
  const sessionId = (body.sessionId || `sess_${Date.now()}`).trim();
  const { binary, displayCmd } = resolveAgyBinary(body.cliCmd);

  if (!binary) {
    emitter.send("error", {
      message: `Antigravity CLI ("${body.cliCmd || "agy"}") was not found in Termux PATH. Install or verify agy in Termux.`,
    });
    emitter.send("done", {});
    return;
  }

  const resolvedCwd = expandHomePath(body.cwd, config.defaultCwd);
  // Instant (<1ms) resolution from pre-seeded/background-refreshed cache
  const resolvedModel = resolveModelSlugSync({
    modelId: body.modelId,
    modelName: body.modelName,
    effort: body.effort,
    thinkingLevel: body.thinkingLevel,
    autoMode: body.autoMode,
    cliCmd: body.cliCmd,
  });

  const agyMode: "plan" | "auto" | undefined =
    body.mode === "Plan" ? "plan" : body.mode === "Build" ? "auto" : undefined;

  const existingSession = sessions.get(sessionId);
  const incomingCount = Array.isArray(body.messages) ? body.messages.length : 1;
  const isModifier = Boolean(body.modifier);
  const canResume = Boolean(
    existingSession &&
      existingSession.conversationId &&
      (isModifier || incomingCount > existingSession.messageCount) &&
      path.resolve(existingSession.cwd) === path.resolve(resolvedCwd)
  );

  const materialized = materializeAttachments(
    config.uploadsDir,
    sessionId,
    body.attachments
  );
  const attachmentsText = formatAttachmentsForPrompt(materialized);

  const runOnPool = async (
    resumeConversationId: string | undefined,
    forceFresh: boolean
  ): Promise<{ staleConversationError: boolean }> => {
    const { worker, wasWarm } = workerPool.acquire({
      sessionId,
      spec: {
        binary,
        model: resolvedModel,
        agyMode,
        cwd: resolvedCwd,
        dangerouslySkipPermissions: config.dangerouslySkipPermissions,
      },
      resumeConversationId,
      forceFresh,
    });

    const isContinuing = Boolean(resumeConversationId);
    const prompt = buildPrompt({
      body,
      isContinuing,
      attachmentsText,
    });

    // Show immediate progress step if starting a cold worker so UI feels alive right away
    let showedBootStep = false;
    if (!wasWarm && !worker.ready) {
      showedBootStep = true;
      emitter.send("step", {
        id: "agy_boot",
        label: `Starting ${displayCmd}...`,
        status: "running",
      });
    }

    let streamedText = false;
    let streamedAnyContent = false;
    let emittedDone = false;
    let capturedConversationId = resumeConversationId || worker.conversationId || "";
    const collectedSources: Array<{ title: string; uri: string }> = [];
    let staleConversationError = false;
    let needsParagraphBreak = false;
    let lastTextTail = "";
    let lastAgentStepIndex: number | undefined;

    const emitTextChunk = (rawChunk: string) => {
      if (!rawChunk) return;
      let chunkToSend = rawChunk;

      if (needsParagraphBreak && streamedText) {
        needsParagraphBreak = false;
        const trimmedStart = chunkToSend.replace(/^[ \t]+/, "");
        const trailingNewlines = (lastTextTail.match(/\n+$/)?.[0] || "").length;
        const leadingNewlines = (trimmedStart.match(/^\n+/)?.[0] || "").length;
        const existingNewlines = trailingNewlines + leadingNewlines;
        if (existingNewlines < 2) {
          const pad = "\n".repeat(2 - existingNewlines);
          chunkToSend = `${pad}${trimmedStart}`;
        }
      } else {
        needsParagraphBreak = false;
      }

      streamedText = true;
      streamedAnyContent = true;
      lastTextTail = (lastTextTail + chunkToSend).slice(-4);
      emitter.send("text", { text: chunkToSend });
    };

    const keepalive = setInterval(() => {
      if (!emitter.isClosed()) {
        emitter.comment("keepalive");
      }
    }, 15_000);

    try {
      await worker.runTurn(
        prompt,
        {
          onInit: ({ conversationId, model }) => {
            if (conversationId) capturedConversationId = conversationId;
            if (showedBootStep) {
              showedBootStep = false;
              emitter.send("step", {
                id: "agy_boot",
                label: `${displayCmd} ready`,
                status: "done",
              });
            }
            const modeLabel = body.mode || "Build";
            emitter.send("status", {
              text: `${modeLabel} · ${model || resolvedModel || "default"}`,
            });
          },
          onEvent: (parsed) => {
            if (emitter.isClosed()) return;
            const eventType = asString(parsed.event) || "";

            if (eventType === "step_update") {
              const su =
                (parsed.step_update as Record<string, unknown> | undefined) || {};
              const convId = asString(su.conversation_id);
              if (convId) capturedConversationId = convId;

              const stepType = (asString(su.step_type) || "").toLowerCase();

              if (stepType === "tool") {
                streamedAnyContent = true;
                if (streamedText) {
                  needsParagraphBreak = true;
                }
                const { step, sources } = buildStepPayload(su);
                emitter.send("step", step);
                if (sources && sources.length > 0) {
                  const existingUris = new Set(collectedSources.map((s) => s.uri));
                  for (const src of sources) {
                    if (!existingUris.has(src.uri)) {
                      existingUris.add(src.uri);
                      collectedSources.push(src);
                    }
                  }
                  emitter.send("sources", { sources: collectedSources });
                }
                return;
              }

              if (stepType === "thinking" || stepType === "thought") {
                const thoughtChunk =
                  asString(su.thought_delta) ||
                  asString(su.thinking_delta) ||
                  asString(su.text_delta) ||
                  asString(su.thought);
                if (thoughtChunk) {
                  streamedAnyContent = true;
                  emitter.send("thought", { text: thoughtChunk });
                }
                return;
              }

              if (stepType === "agent_response") {
                const currentStepIndex =
                  typeof su.step_index === "number" ? su.step_index : undefined;
                if (
                  streamedText &&
                  currentStepIndex !== undefined &&
                  lastAgentStepIndex !== undefined &&
                  currentStepIndex !== lastAgentStepIndex
                ) {
                  needsParagraphBreak = true;
                }

                const thoughtChunk =
                  (typeof su.thought_delta === "string" && su.thought_delta) ||
                  (typeof su.thinking_delta === "string" && su.thinking_delta) ||
                  (typeof su.thought === "string" && su.thought) ||
                  "";
                if (thoughtChunk) {
                  streamedAnyContent = true;
                  emitter.send("thought", { text: thoughtChunk });
                }

                const textChunk =
                  typeof su.text_delta === "string" ? su.text_delta : "";
                if (textChunk) {
                  if (currentStepIndex !== undefined) {
                    lastAgentStepIndex = currentStepIndex;
                  }
                  emitTextChunk(textChunk);
                }
                return;
              }
              return;
            }

            if (eventType === "result") {
              const resObj =
                (parsed.result as Record<string, unknown> | undefined) || {};
              const convId = asString(resObj.conversation_id);
              if (convId) capturedConversationId = convId;

              const status = (asString(resObj.status) || "").toUpperCase();
              const errText = asString(resObj.error);

              if (status === "ERROR" || errText) {
                if (
                  resumeConversationId &&
                  !streamedAnyContent &&
                  errText &&
                  /conversation|not found|resume|invalid/i.test(errText)
                ) {
                  staleConversationError = true;
                  return;
                }
                emitter.send("error", {
                  message: errText || "Antigravity CLI returned an error.",
                });
                emitter.send("done", { conversationId: capturedConversationId });
                emittedDone = true;
                return;
              }

              const finalText =
                typeof resObj.response === "string" ? resObj.response : "";
              if (!streamedText && finalText) {
                streamedText = true;
                streamedAnyContent = true;
                emitter.send("text", { text: finalText });
              }

              if (capturedConversationId) {
                sessions.upsert(sessionId, {
                  conversationId: capturedConversationId,
                  messageCount: incomingCount + 1,
                  cwd: resolvedCwd,
                  model: resolvedModel,
                });
              }

              emitter.send("done", {
                conversationId: capturedConversationId,
                usage: resObj.usage,
                durationSeconds: resObj.duration_seconds,
              });
              emittedDone = true;
            }
          },
          onStderrError: (errMsg) => {
            if (
              resumeConversationId &&
              !streamedAnyContent &&
              /conversation|not found|resume|invalid/i.test(errMsg)
            ) {
              staleConversationError = true;
              return;
            }
            if (!emitter.isClosed() && !emittedDone) {
              emitter.send("error", { message: errMsg });
              emitter.send("done", { conversationId: capturedConversationId });
              emittedDone = true;
            }
          },
        },
        signal
      );
    } catch (err) {
      if (!signal.aborted && !emitter.isClosed() && !emittedDone) {
        const msg = err instanceof Error ? err.message : String(err);
        if (
          resumeConversationId &&
          !streamedAnyContent &&
          /conversation|not found|resume|invalid/i.test(msg)
        ) {
          staleConversationError = true;
        } else {
          emitter.send("error", { message: msg });
          emitter.send("done", {});
          emittedDone = true;
        }
      }
    } finally {
      clearInterval(keepalive);
    }

    if (!staleConversationError && !signal.aborted && !emitter.isClosed() && !emittedDone) {
      emitter.send("done", { conversationId: capturedConversationId });
    }

    return { staleConversationError };
  };

  const firstAttempt = await runOnPool(
    canResume ? existingSession?.conversationId : undefined,
    !canResume
  );

  if (firstAttempt.staleConversationError && !signal.aborted && !emitter.isClosed()) {
    sessions.delete(sessionId);
    workerPool.evictSession(sessionId);
    await runOnPool(undefined, true);
  }

  // Replenish standby worker only after the turn finishes so it never contends with active replies
  setTimeout(() => workerPool.ensureStandbyWhenIdle(), 800).unref();
}
