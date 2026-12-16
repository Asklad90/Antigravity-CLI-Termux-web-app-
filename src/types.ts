export type ThinkingDepth = "fast" | "balanced" | "deep";

export type ResponseModifier = "shorter" | "longer" | "simpler" | "technical";

export interface Attachment {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  kind: "image" | "text" | "document";
  previewUrl?: string;
  base64Data?: string;
  textContent?: string;
}

export interface GroundingSource {
  title: string;
  uri: string;
}

export type ThinkingStepStatus = "running" | "done" | "error";

export interface ThinkingStep {
  id: string;
  tool?: string;
  label: string;
  meta?: Record<string, unknown>;
  status: ThinkingStepStatus;
  startedAt: number;
  completedAt?: number;
}

export interface ThinkingStepEvent {
  id?: string;
  tool?: string;
  label?: string;
  target?: string;
  status?: ThinkingStepStatus;
  meta?: Record<string, unknown>;
}

export interface ChatMessage {
  id: string;
  role: "user" | "model";
  text: string;
  thought?: string;
  thinkingSteps?: ThinkingStep[];
  thinkingStartedAt?: number;
  thinkingEndedAt?: number;
  attachments?: Attachment[];
  sources?: GroundingSource[];
  statusNote?: string;
  error?: string;
  createdAt: number;
  isStreaming?: boolean;
}

export interface ChatSession {
  id: string;
  title: string;
  profileId: string;
  messages: ChatMessage[];
  pinned?: boolean;
  serverMessageCount?: number;
  createdAt: number;
  updatedAt: number;
}

export interface CliProfile {
  id: string;
  name: string;
  summary: string;
  systemInstruction: string;
  defaultThinking: ThinkingDepth;
  defaultSearch: boolean;
}

export interface TermuxBridgeConfig {
  url: string;
  chatPath: string;
  healthPath: string;
  execPath: string;
  filesPath: string;
  token: string;
  cwd: string;
  cliCmd: string;
}

export interface BridgeHealth {
  ok: boolean;
  cwd?: string;
  hostname?: string;
  platform?: string;
  cliCmd?: string;
  cliAvailable?: boolean;
  statusCode?: number;
  error?: string;
  checkedAt: number;
}

export interface TermuxFileEntry {
  name: string;
  path: string;
  isDir: boolean;
  size: number;
}

export interface SlashCommand {
  command: string;
  label: string;
  description: string;
  template: string;
}

export type SkillSource = "installed" | "workspace" | "builtin";

export interface InstalledSkill {
  id: string;
  name: string;
  description: string;
  source: SkillSource;
  path: string;
  dir: string;
  homepage?: string;
  version?: string;
  updatedAt: string;
  fileCount: number;
  hasScripts: boolean;
  hasReferences: boolean;
  hasResources: boolean;
}

export interface SkillsListResponse {
  ok: boolean;
  installedDir: string;
  builtinDir: string;
  counts: {
    installed: number;
    workspace: number;
    builtin: number;
    total: number;
  };
  skills: InstalledSkill[];
  error?: string;
}

export interface UsageBucket {
  id: string;
  name: string;
  description?: string;
  window: string;
  remainingFraction: number;
  remainingPercent: number;
  usedPercent: number;
  resetTime?: string;
}

export interface UsageGroup {
  name: string;
  description?: string;
  buckets: UsageBucket[];
}

export interface UsageDataResponse {
  ok: boolean;
  fetchedAt: string;
  cached: boolean;
  description?: string;
  groups: UsageGroup[];
  rawText?: string;
  error?: string;
  local: {
    cliConversations: number;
    cliHistoryEntries: number;
    cliDiskBytes: number;
    bridgeSessions: number;
    installedSkillsCount: number;
  };
}
