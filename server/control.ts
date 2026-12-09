import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import {
  findExecutableInPath,
  resolveAgyBinary,
  type ServerConfig,
} from "./config.ts";

const execFileAsync = promisify(execFile);

export interface ControlStatus {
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

function getLanIps(): string[] {
  const ips: string[] = [];
  const ifaces = os.networkInterfaces();
  for (const entries of Object.values(ifaces)) {
    if (!entries) continue;
    for (const entry of entries) {
      if (entry.family === "IPv4" && !entry.internal && entry.address) {
        ips.push(entry.address);
      }
    }
  }
  return Array.from(new Set(ips));
}

function stripAnsi(text: string): string {
  return text.replace(/\x1b\[[0-9;?]*[a-zA-Z]/g, "").trim();
}

export async function runAgyRemoteControl(
  action: "start" | "status" | "stop",
  options?: { name?: string; cliCmd?: string }
): Promise<{
  ok: boolean;
  exitCode: number;
  stdout: string;
  stderr: string;
  running?: boolean;
  url?: string;
}> {
  const { binary } = resolveAgyBinary(options?.cliCmd);
  if (!binary) {
    return {
      ok: false,
      exitCode: 127,
      stdout: "",
      stderr: "Antigravity CLI (agy) was not found in Termux PATH.",
    };
  }

  const args = ["remote-control", action];
  if (action === "start" && options?.name?.trim()) {
    args.push("--name", options.name.trim().slice(0, 64));
  }

  try {
    const { stdout, stderr } = await execFileAsync(binary, args, {
      timeout: 15_000,
      env: { ...process.env, NO_COLOR: "1" },
    });
    const cleanOut = stripAnsi(stdout || "");
    const cleanErr = stripAnsi(stderr || "");
    const combined = `${cleanOut}\n${cleanErr}`;
    const urlMatch = combined.match(/https?:\/\/[^\s"'<>]+/i);
    const running =
      action === "start"
        ? true
        : action === "stop"
          ? false
          : /\b(running|active|connected|online|started)\b/i.test(combined) &&
            !/\b(not running|stopped|inactive|offline)\b/i.test(combined);

    return {
      ok: true,
      exitCode: 0,
      stdout: cleanOut,
      stderr: cleanErr,
      running,
      url: urlMatch ? urlMatch[0] : undefined,
    };
  } catch (err: unknown) {
    const e = err as {
      code?: number | string;
      stdout?: string;
      stderr?: string;
      message?: string;
    };
    const cleanOut = stripAnsi(e.stdout || "");
    const cleanErr = stripAnsi(e.stderr || e.message || "Command failed");
    return {
      ok: false,
      exitCode: typeof e.code === "number" ? e.code : 1,
      stdout: cleanOut,
      stderr: cleanErr,
      running: false,
    };
  }
}

function getLauncherPaths() {
  const home = os.homedir();
  return {
    shortcutsDir: path.join(home, ".shortcuts"),
    bootDir: path.join(home, ".termux", "boot"),
    widgetWebPath: path.join(home, ".shortcuts", "Antigravity Web.sh"),
    widgetAgyPath: path.join(home, ".shortcuts", "Start agy Remote.sh"),
    bootScriptPath: path.join(
      home,
      ".termux",
      "boot",
      "start-antigravity-bridge.sh"
    ),
  };
}

function getBashShebang(): string {
  const termuxEnv = "/data/data/com.termux/files/usr/bin/env";
  if (fs.existsSync(termuxEnv)) {
    return `#!${termuxEnv} bash`;
  }
  return "#!/usr/bin/env bash";
}

export function installTermuxLaunchers(
  projectRoot: string,
  config: ServerConfig
): {
  ok: boolean;
  installed: Array<{ label: string; path: string }>;
} {
  const paths = getLauncherPaths();
  fs.mkdirSync(paths.shortcutsDir, { recursive: true });
  fs.mkdirSync(paths.bootDir, { recursive: true });

  const shebang = getBashShebang();
  const port = config.port;
  const escapedRoot = projectRoot.replace(/"/g, '\\"');

  const widgetWebScript = `${shebang}
set -euo pipefail
export PATH="/data/data/com.termux/files/usr/bin:$PATH"
if command -v termux-wake-lock >/dev/null 2>&1; then
  termux-wake-lock || true
fi
cd "${escapedRoot}"
./start-termux.sh --daemon
for _ in 1 2 3 4 5 6 7 8 9 10; do
  if curl -fsS "http://127.0.0.1:${port}/health" >/dev/null 2>&1; then
    break
  fi
  sleep 0.5
done
if command -v termux-open-url >/dev/null 2>&1; then
  termux-open-url "http://127.0.0.1:${port}"
fi
`;

  const widgetAgyScript = `${shebang}
set -euo pipefail
export PATH="/data/data/com.termux/files/usr/bin:$PATH"
if command -v termux-wake-lock >/dev/null 2>&1; then
  termux-wake-lock || true
fi
agy remote-control start
`;

  const bootScript = `${shebang}
export PATH="/data/data/com.termux/files/usr/bin:$PATH"
if command -v termux-wake-lock >/dev/null 2>&1; then
  termux-wake-lock || true
fi
cd "${escapedRoot}" && ./start-termux.sh --daemon
`;

  fs.writeFileSync(paths.widgetWebPath, widgetWebScript, { mode: 0o700 });
  fs.writeFileSync(paths.widgetAgyPath, widgetAgyScript, { mode: 0o700 });
  fs.writeFileSync(paths.bootScriptPath, bootScript, { mode: 0o700 });

  return {
    ok: true,
    installed: [
      { label: "Termux:Widget — Antigravity Web", path: paths.widgetWebPath },
      { label: "Termux:Widget — Start agy Remote", path: paths.widgetAgyPath },
      { label: "Termux:Boot — Auto-Start Bridge", path: paths.bootScriptPath },
    ],
  };
}

export async function getControlStatus(
  projectRoot: string,
  config: ServerConfig,
  startedAtMs: number
): Promise<ControlStatus> {
  const { binary, displayCmd } = resolveAgyBinary(config.defaultCliCmd);
  const lanIps = getLanIps();
  const lanUrls = lanIps.map((ip) => `http://${ip}:${config.port}`);
  const primaryIp = lanIps[0] || "<phone-ip>";

  let username = "u0_a301";
  try {
    username = os.userInfo().username || username;
  } catch {
    // Keep fallback
  }

  const paths = getLauncherPaths();
  const remoteRes = binary
    ? await runAgyRemoteControl("status", { cliCmd: displayCmd })
    : { running: false, stdout: "", stderr: "agy not found" };

  return {
    server: {
      pid: process.pid,
      uptimeSeconds: Math.max(0, Math.floor((Date.now() - startedAtMs) / 1000)),
      port: config.port,
      host: config.host,
      projectRoot,
      lanUrls,
      user: username,
      sshdAvailable: Boolean(findExecutableInPath("sshd")),
      wakeLockAvailable: Boolean(findExecutableInPath("termux-wake-lock")),
      openUrlAvailable: Boolean(findExecutableInPath("termux-open-url")),
    },
    agy: {
      available: Boolean(binary),
      binary: binary || undefined,
      displayCmd,
    },
    remoteControl: {
      running: Boolean(remoteRes.running),
      output: remoteRes.stdout || remoteRes.stderr || "Not running",
    },
    launchers: {
      widgetWebPath: paths.widgetWebPath,
      widgetWebInstalled: fs.existsSync(paths.widgetWebPath),
      widgetAgyPath: paths.widgetAgyPath,
      widgetAgyInstalled: fs.existsSync(paths.widgetAgyPath),
      bootScriptPath: paths.bootScriptPath,
      bootScriptInstalled: fs.existsSync(paths.bootScriptPath),
    },
    remoteCommands: {
      termuxStart: `cd "${projectRoot}" && ./start-termux.sh --daemon`,
      sshStartServer: `ssh -p 8022 ${username}@${primaryIp} 'cd "${projectRoot}" && ./start-termux.sh --daemon'`,
      sshStartAgy: `ssh -p 8022 ${username}@${primaryIp} 'agy remote-control start'`,
    },
  };
}

export function scheduleServerRestart(
  projectRoot: string,
  config: ServerConfig
): void {
  const logFile = path.join(config.dataDir, "server.log");
  const outFd = fs.openSync(logFile, "a");

  setTimeout(() => {
    const child = spawn(
      "bash",
      [
        "-lc",
        `sleep 0.6 && exec node "${path.join(projectRoot, "server", "index.ts")}"`,
      ],
      {
        cwd: projectRoot,
        detached: true,
        stdio: ["ignore", outFd, outFd],
        env: process.env,
      }
    );
    child.unref();
    process.exit(0);
  }, 200);
}
