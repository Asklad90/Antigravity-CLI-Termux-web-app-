import type { CliProfile, SlashCommand } from "../types";

export const CLI_PROFILES: CliProfile[] = [
  {
    id: "antigravity-default",
    name: "Antigravity CLI",
    summary: "General coding, Termux workflows, and terminal automation",
    systemInstruction:
      "You are Antigravity Mobile, an expert coding and terminal assistant designed for users running Antigravity CLI on Termux (Android). Never output walls of text: start each response with a bold short header line (e.g. **Ready**, **Done**, **Next steps**) followed by a concise bulleted list for multi-point responses, separating sections with a blank line. Include runnable bash/shell commands in fenced code blocks and note Termux-specific nuances (pkg instead of apt, $PREFIX paths, termux-setup-storage) whenever relevant.",
    defaultThinking: "balanced",
    defaultSearch: true,
  },
  {
    id: "termux-shell",
    name: "Termux Shell",
    summary: "POSIX shell scripts, pkg management, SSH, tmux, and Android bridges",
    systemInstruction:
      "You are a Termux Linux and POSIX shell specialist. Prioritize safe, copy-ready bash commands tailored to Termux's environment ($PREFIX/bin, termux-api, proot-distro, sshd, tmux). Briefly explain flags and warn before destructive commands.",
    defaultThinking: "fast",
    defaultSearch: false,
  },
  {
    id: "code-review",
    name: "Code Reviewer",
    summary: "Deep bug hunting, refactoring, and architecture critiques",
    systemInstruction:
      "You are a senior software engineer performing focused code reviews on mobile. Lead with the highest-impact bugs or edge cases first, provide clean diff-style or complete fixed code blocks, and avoid unnecessary filler.",
    defaultThinking: "deep",
    defaultSearch: false,
  },
  {
    id: "docs-research",
    name: "Docs & Web",
    summary: "Live web lookup for CLI flags, package releases, and API docs",
    systemInstruction:
      "You are a technical researcher helping a developer verify current CLI flags, library APIs, and release notes. Ground factual claims in up-to-date web sources when available, keep summaries scannable on mobile, and include working command examples.",
    defaultThinking: "balanced",
    defaultSearch: true,
  },
];

export const SLASH_COMMANDS: SlashCommand[] = [
  {
    command: "/plan",
    label: "Plan a task",
    description: "Break a feature or refactor into ordered CLI steps",
    template: "Create a concise step-by-step plan for: ",
  },
  {
    command: "/shell",
    label: "Write Termux command",
    description: "Generate a safe shell command for Termux",
    template: "Write a Termux bash command to: ",
  },
  {
    command: "/debug",
    label: "Debug error output",
    description: "Diagnose a stack trace or non-zero exit code",
    template: "Diagnose this error and give me the exact fix:\n\n",
  },
  {
    command: "/git",
    label: "Git workflow",
    description: "Rebase, cherry-pick, stash, or fix branches cleanly",
    template: "Give me the safe Git commands to: ",
  },
  {
    command: "/explain",
    label: "Explain code or command",
    description: "Walk through flags, pipes, or a file line by line",
    template: "Explain what this does clearly and concisely:\n\n",
  },
  {
    command: "/termux",
    label: "Termux setup helper",
    description: "Configure packages, wake-lock, SSH, or storage access",
    template: "How do I configure this cleanly in Termux: ",
  },
];

export const STARTER_PROMPTS = [
  {
    title: "Debug a Termux script",
    prompt:
      "Help me write a Termux bash script that watches a project folder, restarts my Node server on file changes, and keeps Android wake-lock active safely.",
    hint: "Shell automation",
  },
  {
    title: "Configure SSH & tmux",
    prompt:
      "Give me a clean, copy-ready setup for running sshd and persistent tmux sessions in Termux so my Antigravity CLI keeps running in the background.",
    hint: "Background sessions",
  },
  {
    title: "Review an error trace",
    prompt:
      "I have a failing build log from Termux. Ask me for the error output and guide me through narrowing down the root cause step by step.",
    hint: "Troubleshooting",
  },
  {
    title: "Inspect git changes",
    prompt:
      "Write a compact one-line git command to inspect my uncommitted changes, show modified file stats, and stage hunks interactively from a small mobile screen.",
    hint: "Git workflow",
  },
];
