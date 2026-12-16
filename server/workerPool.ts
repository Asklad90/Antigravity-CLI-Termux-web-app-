import { spawn, type ChildProcess } from "node:child_process";
import path from "node:path";

export interface WorkerSpec {
  binary: string;
  model?: string;
  agyMode?: "plan" | "auto";
  cwd: string;
  dangerouslySkipPermissions: boolean;
  resumeConversationId?: string;
}

export interface TurnCallbacks {
  onInit?: (init: { conversationId: string; model?: string }) => void;
  onEvent: (parsed: Record<string, unknown>) => void;
  onStderrError: (message: string) => void;
}

interface ActiveTurn {
  callbacks: TurnCallbacks;
  resolve: () => void;
}

function extractMeaningfulStderr(raw: string): string {
  const lines = raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .filter(
      (line) =>
        !/^warning:\s+--mode\s+auto\s+is\s+not\s+available:.*continuing\s+in\s+the\s+default\s+mode\.?$/i.test(
          line
        )
    );
  const joined = lines.join("\n").trim();
  if (!joined) return "";
  return joined.length > 600 ? `…${joined.slice(-600)}` : joined;
}

export class WarmAgyWorker {
  readonly spec: WorkerSpec;
  private child: ChildProcess;
  private stdoutBuffer = "";
  private stderrBuffer = "";
  private activeTurn: ActiveTurn | null = null;
  private readyResolve!: () => void;
  private readyReject!: (err: Error) => void;

  readonly readyPromise: Promise<void>;
  ready = false;
  dead = false;
  conversationId = "";
  actualModel = "";
  lastUsedAt = Date.now();

  constructor(spec: WorkerSpec) {
    this.spec = spec;
    this.readyPromise = new Promise<void>((resolve, reject) => {
      this.readyResolve = resolve;
      this.readyReject = reject;
    });
    // Prevent unhandled rejection when standby worker dies while idle
    this.readyPromise.catch(() => {});

    const args: string[] = [
      "--input-format",
      "stream-json",
      "--output-format",
      "stream-json",
    ];
    if (spec.resumeConversationId) {
      args.push("--conversation", spec.resumeConversationId);
    }
    if (spec.model) {
      args.push("--model", spec.model);
    }
    if (spec.agyMode) {
      args.push("--mode", spec.agyMode);
    }
    if (spec.dangerouslySkipPermissions) {
      args.push("--dangerously-skip-permissions");
    }

    this.child = spawn(spec.binary, args, {
      cwd: spec.cwd,
      stdio: ["pipe", "pipe", "pipe"],
      env: {
        ...process.env,
        NO_COLOR: "1",
      },
    });

    this.child.stdout?.on("data", (chunk: Buffer) => {
      this.stdoutBuffer += chunk.toString("utf8");
      const lines = this.stdoutBuffer.split(/\r?\n/);
      this.stdoutBuffer = lines.pop() || "";
      for (const line of lines) {
        this.handleLine(line);
      }
    });

    this.child.stderr?.on("data", (chunk: Buffer) => {
      this.stderrBuffer += chunk.toString("utf8");
      if (this.stderrBuffer.length > 16_000) {
        this.stderrBuffer = this.stderrBuffer.slice(-16_000);
      }
    });

    this.child.on("error", (err) => {
      this.dead = true;
      if (!this.ready) {
        this.readyReject(err);
      }
      if (this.activeTurn) {
        const turn = this.activeTurn;
        this.activeTurn = null;
        turn.callbacks.onStderrError(`Could not execute agy: ${err.message}`);
        turn.resolve();
      }
    });

    this.child.on("close", (code, signal) => {
      if (this.stdoutBuffer.trim()) {
        this.handleLine(this.stdoutBuffer);
        this.stdoutBuffer = "";
      }
      this.dead = true;
      const meaningfulStderr = extractMeaningfulStderr(this.stderrBuffer);
      const exitDetail = signal
        ? `signal ${signal}`
        : `code ${code ?? "unknown"}`;

      let errMsg: string;
      if (meaningfulStderr) {
        errMsg = `${meaningfulStderr} (${exitDetail})`;
      } else if (signal === "SIGKILL") {
        errMsg =
          "Antigravity CLI was killed by the OS (SIGKILL — usually Android memory/process limit). Any file edits already made are saved; try continuing the chat.";
      } else {
        errMsg = `Antigravity CLI exited unexpectedly (${exitDetail}).`;
      }

      if (this.activeTurn || !this.ready) {
        console.error(
          `[workerPool] agy worker exited (${exitDetail}, model=${this.actualModel || this.spec.model || "default"}, conv=${this.conversationId || "none"}): ${meaningfulStderr || this.stderrBuffer.trim().slice(-300) || "(no stderr)"}`
        );
      }

      if (!this.ready) {
        this.readyReject(new Error(errMsg));
      }
      if (this.activeTurn) {
        const turn = this.activeTurn;
        this.activeTurn = null;
        turn.callbacks.onStderrError(errMsg);
        turn.resolve();
      }
    });
  }

  get isBusy(): boolean {
    return this.activeTurn !== null;
  }

  matches(spec: Omit<WorkerSpec, "resumeConversationId">): boolean {
    return (
      !this.dead &&
      this.spec.binary === spec.binary &&
      (this.spec.model || "") === (spec.model || "") &&
      (this.spec.agyMode || "") === (spec.agyMode || "") &&
      this.spec.dangerouslySkipPermissions === spec.dangerouslySkipPermissions &&
      path.resolve(this.spec.cwd) === path.resolve(spec.cwd)
    );
  }

  private handleLine(line: string): void {
    const trimmed = line.trim();
    if (!trimmed) return;

    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(trimmed) as Record<string, unknown>;
    } catch {
      return;
    }

    const eventType = typeof parsed.event === "string" ? parsed.event : "";

    if (eventType === "init") {
      if (typeof parsed.conversation_id === "string" && parsed.conversation_id) {
        this.conversationId = parsed.conversation_id;
      }
      const initObj = (parsed.init as Record<string, unknown> | undefined) || {};
      if (typeof initObj.model === "string" && initObj.model) {
        this.actualModel = initObj.model;
      }
      if (!this.ready) {
        this.ready = true;
        this.readyResolve();
      }
      this.activeTurn?.callbacks.onInit?.({
        conversationId: this.conversationId,
        model: this.actualModel || this.spec.model,
      });
      return;
    }

    if (this.activeTurn) {
      this.activeTurn.callbacks.onEvent(parsed);
      if (eventType === "result") {
        this.lastUsedAt = Date.now();
        const turn = this.activeTurn;
        this.activeTurn = null;
        turn.resolve();
      }
    }
  }

  async runTurn(
    prompt: string,
    callbacks: TurnCallbacks,
    signal: AbortSignal
  ): Promise<void> {
    if (this.dead) {
      throw new Error("Worker process is no longer running.");
    }
    if (this.isBusy) {
      throw new Error("Worker is already busy with another turn.");
    }

    this.lastUsedAt = Date.now();

    // Wait for `init` if still warming up (0ms when already warm!)
    if (!this.ready) {
      await new Promise<void>((resolve, reject) => {
        const onAbort = () => reject(new Error("Aborted"));
        if (signal.aborted) {
          onAbort();
          return;
        }
        signal.addEventListener("abort", onAbort, { once: true });
        this.readyPromise.then(
          () => {
            signal.removeEventListener("abort", onAbort);
            resolve();
          },
          (err) => {
            signal.removeEventListener("abort", onAbort);
            reject(err);
          }
        );
      });
    }

    if (this.dead || signal.aborted) {
      return;
    }

    // Clear stale stderr from worker boot or previous turns before starting this turn
    this.stderrBuffer = "";

    // Immediately inform caller of the active model/conversation from init
    callbacks.onInit?.({
      conversationId: this.conversationId,
      model: this.actualModel || this.spec.model,
    });

    await new Promise<void>((resolve) => {
      const handleAbort = () => {
        if (this.activeTurn) {
          const turn = this.activeTurn;
          this.activeTurn = null;
          this.kill();
          turn.resolve();
        }
      };

      if (signal.aborted) {
        this.kill();
        resolve();
        return;
      }

      this.activeTurn = {
        callbacks,
        resolve: () => {
          signal.removeEventListener("abort", handleAbort);
          resolve();
        },
      };

      signal.addEventListener("abort", handleAbort, { once: true });

      const frame = JSON.stringify({
        event: "user",
        message: { content: prompt },
      });

      try {
        this.child.stdin?.write(`${frame}\n`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        const turn = this.activeTurn;
        this.activeTurn = null;
        this.kill();
        turn?.callbacks.onStderrError(`Failed to send prompt to agy: ${msg}`);
        turn?.resolve();
      }
    });
  }

  kill(): void {
    this.dead = true;
    try {
      this.child.stdin?.end();
    } catch {
      // ignore
    }
    if (!this.child.killed && this.child.exitCode === null) {
      this.child.kill("SIGTERM");
      setTimeout(() => {
        if (this.child.exitCode === null && !this.child.killed) {
          this.child.kill("SIGKILL");
        }
      }, 1500).unref();
    }
  }
}

export class AgyWorkerPool {
  private sessionWorkers = new Map<string, WarmAgyWorker>();
  private standbyWorker: WarmAgyWorker | null = null;
  private standbySpec: Omit<WorkerSpec, "resumeConversationId"> | null = null;
  private maxSessionWorkers =
    Number(process.env.BRIDGE_MAX_WORKERS) ||
    (process.platform === "android" ? 1 : 3);
  private idleTtlMs =
    process.platform === "android" ? 8 * 60 * 1000 : 15 * 60 * 1000;
  private reaperTimer: NodeJS.Timeout;

  constructor() {
    this.reaperTimer = setInterval(() => this.reapIdle(), 60_000);
    this.reaperTimer.unref();
  }

  prewarmStandby(spec: Omit<WorkerSpec, "resumeConversationId">): void {
    this.standbySpec = spec;
    if (this.standbyWorker && !this.standbyWorker.dead && this.standbyWorker.matches(spec)) {
      return;
    }
    if (this.standbyWorker) {
      this.standbyWorker.kill();
      this.standbyWorker = null;
    }
    try {
      this.standbyWorker = new WarmAgyWorker(spec);
    } catch {
      this.standbyWorker = null;
    }
  }

  acquire(params: {
    sessionId: string;
    spec: Omit<WorkerSpec, "resumeConversationId">;
    resumeConversationId?: string;
    forceFresh?: boolean;
  }): { worker: WarmAgyWorker; wasWarm: boolean } {
    const { sessionId, spec, resumeConversationId, forceFresh } = params;

    // 1. Reuse existing warm worker for this session
    const existing = this.sessionWorkers.get(sessionId);
    if (existing) {
      if (!forceFresh && !existing.dead && !existing.isBusy && existing.matches(spec)) {
        return { worker: existing, wasWarm: existing.ready };
      }
      if (!existing.isBusy) {
        existing.kill();
      }
      this.sessionWorkers.delete(sessionId);
    }

    // 2. Claim pre-warmed standby worker for brand-new conversations
    if (
      !resumeConversationId &&
      this.standbyWorker &&
      !this.standbyWorker.dead &&
      !this.standbyWorker.isBusy &&
      this.standbyWorker.matches(spec)
    ) {
      const claimed = this.standbyWorker;
      this.standbyWorker = null;
      this.evictIfFull();
      this.sessionWorkers.set(sessionId, claimed);
      return { worker: claimed, wasWarm: claimed.ready };
    }

    // 3. Spawn a new persistent worker (resuming conversation if provided)
    // On Android/Termux, release any unused standby worker before spawning a new one
    // to keep RAM and child process count low during active turns (replenished when idle).
    if (process.platform === "android" && this.standbyWorker && !this.standbyWorker.isBusy) {
      this.standbyWorker.kill();
      this.standbyWorker = null;
    }
    this.evictIfFull();
    const worker = new WarmAgyWorker({
      ...spec,
      resumeConversationId,
    });
    this.sessionWorkers.set(sessionId, worker);
    return { worker, wasWarm: false };
  }

  evictSession(sessionId: string): void {
    const existing = this.sessionWorkers.get(sessionId);
    if (existing) {
      existing.kill();
      this.sessionWorkers.delete(sessionId);
    }
  }

  /**
   * Replenishes the standby worker ONLY when no active chat turn is running,
   * avoiding CPU/IPC contention on Termux during user prompts.
   */
  ensureStandbyWhenIdle(): void {
    if (!this.standbySpec || (this.standbyWorker && !this.standbyWorker.dead)) {
      return;
    }
    for (const worker of this.sessionWorkers.values()) {
      if (worker.isBusy) return;
    }
    this.prewarmStandby(this.standbySpec);
  }

  stats(): { warmSessions: number; standbyReady: boolean } {
    let warmSessions = 0;
    for (const worker of this.sessionWorkers.values()) {
      if (!worker.dead) warmSessions++;
    }
    return {
      warmSessions,
      standbyReady: Boolean(this.standbyWorker && !this.standbyWorker.dead && this.standbyWorker.ready),
    };
  }

  private evictIfFull(): void {
    // Clean dead workers first
    for (const [id, worker] of this.sessionWorkers.entries()) {
      if (worker.dead) this.sessionWorkers.delete(id);
    }
    if (this.sessionWorkers.size < this.maxSessionWorkers) return;

    // Evict oldest idle worker
    const idle = Array.from(this.sessionWorkers.entries())
      .filter(([, w]) => !w.isBusy)
      .sort((a, b) => a[1].lastUsedAt - b[1].lastUsedAt);
    if (idle.length > 0) {
      const [oldestId, oldestWorker] = idle[0];
      oldestWorker.kill();
      this.sessionWorkers.delete(oldestId);
    }
  }

  private reapIdle(): void {
    const now = Date.now();
    for (const [id, worker] of this.sessionWorkers.entries()) {
      if (worker.dead || (!worker.isBusy && now - worker.lastUsedAt > this.idleTtlMs)) {
        worker.kill();
        this.sessionWorkers.delete(id);
      }
    }
  }

  shutdown(): void {
    clearInterval(this.reaperTimer);
    if (this.standbyWorker) {
      this.standbyWorker.kill();
      this.standbyWorker = null;
    }
    for (const worker of this.sessionWorkers.values()) {
      worker.kill();
    }
    this.sessionWorkers.clear();
  }
}
