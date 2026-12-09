import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export type SkillSource = "installed" | "workspace" | "builtin";

export interface SkillEntry {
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

export interface SkillsResponse {
  ok: true;
  installedDir: string;
  builtinDir: string;
  counts: {
    installed: number;
    workspace: number;
    builtin: number;
    total: number;
  };
  skills: SkillEntry[];
}

interface ParsedFrontmatter {
  name?: string;
  description?: string;
  homepage?: string;
  version?: string;
}

function unquoteYaml(value: string): string {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).replace(/\\"/g, '"').replace(/''/g, "'");
  }
  return trimmed;
}

function parseSkillFrontmatter(content: string): ParsedFrontmatter {
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!match) return {};

  const lines = match[1].split(/\r?\n/);
  const result: ParsedFrontmatter = {};

  let i = 0;
  let inMetadata = false;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) {
      i++;
      continue;
    }

    const indent = line.length - line.trimStart().length;
    if (indent === 0) {
      inMetadata = false;
    }

    const kv = line.match(/^(\s*)([A-Za-z0-9_-]+):\s*(.*)$/);
    if (!kv) {
      i++;
      continue;
    }

    const key = kv[2];
    const rawVal = kv[3].trim();

    if (indent === 0 && key === "metadata" && !rawVal) {
      inMetadata = true;
      i++;
      continue;
    }

    // Handle multiline YAML scalars (>, >-, |, |-)
    if (/^[>|][+-]?$/.test(rawVal)) {
      const folded = rawVal.startsWith(">");
      const blockLines: string[] = [];
      i++;
      let baseIndent: number | null = null;
      while (i < lines.length) {
        const nextLine = lines[i];
        if (!nextLine.trim()) {
          blockLines.push("");
          i++;
          continue;
        }
        const nextIndent = nextLine.length - nextLine.trimStart().length;
        if (nextIndent <= indent) break;
        if (baseIndent === null) baseIndent = nextIndent;
        blockLines.push(nextLine.slice(Math.min(baseIndent, nextIndent)).trimEnd());
        i++;
      }
      const joined = folded
        ? blockLines
            .join("\n")
            .replace(/\n{2,}/g, "\n\n")
            .replace(/(?<!\n)\n(?!\n)/g, " ")
            .trim()
        : blockLines.join("\n").trim();

      if (!inMetadata && key === "description") result.description = joined;
      else if (!inMetadata && key === "name") result.name = joined;
      continue;
    }

    const value = unquoteYaml(rawVal);
    if (inMetadata) {
      if (key === "homepage" && value) result.homepage = value;
      if (key === "version" && value) result.version = value;
    } else {
      if (key === "name" && value) result.name = value;
      else if (key === "description" && value) result.description = value;
      else if (key === "homepage" && value) result.homepage = value;
      else if (key === "version" && value) result.version = value;
    }
    i++;
  }

  return result;
}

function countSkillFiles(dirPath: string): number {
  let count = 0;
  const stack = [dirPath];
  while (stack.length > 0 && count < 500) {
    const current = stack.pop()!;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.name === ".git" || entry.name === "node_modules") continue;
      if (entry.isDirectory()) {
        stack.push(path.join(current, entry.name));
      } else {
        count++;
      }
    }
  }
  return count;
}

function scanSkillsDirectory(dirPath: string, source: SkillSource): SkillEntry[] {
  if (!fs.existsSync(dirPath)) return [];
  let dirents: fs.Dirent[];
  try {
    dirents = fs.readdirSync(dirPath, { withFileTypes: true });
  } catch {
    return [];
  }

  const results: SkillEntry[] = [];

  for (const entry of dirents) {
    if (entry.name.startsWith(".")) continue;
    const skillDir = path.join(dirPath, entry.name);
    try {
      if (!fs.statSync(skillDir).isDirectory()) continue;
    } catch {
      continue;
    }

    const skillFile = path.join(skillDir, "SKILL.md");
    if (!fs.existsSync(skillFile)) continue;

    try {
      const stat = fs.statSync(skillFile);
      const raw = fs.readFileSync(skillFile, "utf8");
      const meta = parseSkillFrontmatter(raw);

      results.push({
        id: entry.name,
        name: meta.name || entry.name,
        description:
          meta.description ||
          "Custom Antigravity skill.",
        source,
        path: skillFile,
        dir: skillDir,
        homepage: meta.homepage,
        version: meta.version,
        updatedAt: stat.mtime.toISOString(),
        fileCount: countSkillFiles(skillDir),
        hasScripts: fs.existsSync(path.join(skillDir, "scripts")),
        hasReferences: fs.existsSync(path.join(skillDir, "references")),
        hasResources: fs.existsSync(path.join(skillDir, "resources")),
      });
    } catch {
      // Skip unreadable skill files
    }
  }

  return results.sort((a, b) => a.name.localeCompare(b.name));
}

export function listInstalledSkills(cwd?: string): SkillsResponse {
  const home = os.homedir();
  const installedDir = path.join(home, ".gemini", "config", "skills");
  const builtinDir = path.join(home, ".gemini", "antigravity-cli", "builtin", "skills");

  const installed = scanSkillsDirectory(installedDir, "installed");
  const builtin = scanSkillsDirectory(builtinDir, "builtin");

  // Also check workspace-local skills if cwd has .agents/skills or .agent/skills
  const workspaceSkills: SkillEntry[] = [];
  if (cwd) {
    const candidates = [
      path.join(cwd, ".agents", "skills"),
      path.join(cwd, ".agent", "skills"),
    ];
    const seenPaths = new Set<string>();
    for (const candidate of candidates) {
      for (const skill of scanSkillsDirectory(candidate, "workspace")) {
        if (!seenPaths.has(skill.path)) {
          seenPaths.add(skill.path);
          workspaceSkills.push(skill);
        }
      }
    }
  }

  const skills = [...installed, ...workspaceSkills, ...builtin];

  return {
    ok: true,
    installedDir,
    builtinDir,
    counts: {
      installed: installed.length,
      workspace: workspaceSkills.length,
      builtin: builtin.length,
      total: skills.length,
    },
    skills,
  };
}
