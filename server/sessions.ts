import fs from "node:fs";

export interface StoredSession {
  sessionId: string;
  conversationId: string;
  messageCount: number;
  cwd: string;
  model?: string;
  title?: string;
  pinned?: boolean;
  createdAt: number;
  updatedAt: number;
}

export class SessionStore {
  private filePath: string;
  private map: Map<string, StoredSession>;

  constructor(filePath: string) {
    this.filePath = filePath;
    this.map = new Map();
    this.load();
  }

  private load(): void {
    try {
      if (!fs.existsSync(this.filePath)) return;
      const raw = fs.readFileSync(this.filePath, "utf8");
      const parsed = JSON.parse(raw) as Record<string, StoredSession>;
      if (parsed && typeof parsed === "object") {
        for (const [key, value] of Object.entries(parsed)) {
          if (value && typeof value.conversationId === "string") {
            this.map.set(key, value);
          }
        }
      }
    } catch {
      // Ignore corrupt cache and start clean
    }
  }

  private persist(): void {
    try {
      const obj: Record<string, StoredSession> = {};
      // Keep most recent 200 sessions
      const entries = Array.from(this.map.entries())
        .sort((a, b) => b[1].updatedAt - a[1].updatedAt)
        .slice(0, 200);
      for (const [k, v] of entries) {
        obj[k] = v;
      }
      fs.writeFileSync(this.filePath, JSON.stringify(obj, null, 2), "utf8");
    } catch {
      // Ignore disk write errors gracefully
    }
  }

  get(sessionId: string): StoredSession | undefined {
    return this.map.get(sessionId);
  }

  upsert(
    sessionId: string,
    data: Omit<StoredSession, "sessionId" | "createdAt" | "updatedAt">
  ): StoredSession {
    const existing = this.map.get(sessionId);
    const now = Date.now();
    const record: StoredSession = {
      sessionId,
      conversationId: data.conversationId,
      messageCount: data.messageCount,
      cwd: data.cwd,
      model: data.model,
      title: data.title ?? existing?.title,
      pinned: data.pinned ?? existing?.pinned,
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
    };
    this.map.set(sessionId, record);
    this.persist();
    return record;
  }

  patch(
    sessionId: string,
    updates: Partial<Pick<StoredSession, "title" | "pinned">>
  ): StoredSession | undefined {
    const existing = this.map.get(sessionId);
    if (!existing) return undefined;
    const updated: StoredSession = {
      ...existing,
      ...(typeof updates.title === "string" ? { title: updates.title } : {}),
      ...(typeof updates.pinned === "boolean" ? { pinned: updates.pinned } : {}),
    };
    this.map.set(sessionId, updated);
    this.persist();
    return updated;
  }

  delete(sessionId: string): boolean {
    const deleted = this.map.delete(sessionId);
    if (deleted) this.persist();
    return deleted;
  }

  list(): StoredSession[] {
    return Array.from(this.map.values()).sort(
      (a, b) => b.updatedAt - a.updatedAt
    );
  }

  size(): number {
    return this.map.size;
  }
}
