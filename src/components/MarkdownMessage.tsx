import { useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Check, Copy, Play, Loader2, Terminal } from "lucide-react";
import type { TermuxBridgeConfig } from "../types";
import { execTermuxCommand } from "../lib/termuxBridge";

interface MarkdownMessageProps {
  content: string;
  bridgeConfig: TermuxBridgeConfig;
  bridgeConnected: boolean;
  onOpenBridge: () => void;
}

const SHELL_LANGS = new Set([
  "bash",
  "sh",
  "shell",
  "zsh",
  "termux",
  "console",
  "fish",
]);

interface CodeBlockProps {
  language: string;
  code: string;
  bridgeConfig: TermuxBridgeConfig;
  bridgeConnected: boolean;
  onOpenBridge: () => void;
}

function CodeBlock({
  language,
  code,
  bridgeConfig,
  bridgeConnected,
  onOpenBridge,
}: CodeBlockProps) {
  const [copied, setCopied] = useState(false);
  const [running, setRunning] = useState(false);
  const [execResult, setExecResult] = useState<{
    exitCode: number;
    stdout: string;
    stderr: string;
  } | null>(null);
  const [execError, setExecError] = useState<string | null>(null);

  const isShell = SHELL_LANGS.has(language.toLowerCase());

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard fallback ignored
    }
  };

  const handleRunInTermux = async () => {
    if (!bridgeConnected) {
      onOpenBridge();
      return;
    }
    setRunning(true);
    setExecError(null);
    try {
      const res = await execTermuxCommand(bridgeConfig, code);
      setExecResult({
        exitCode: res.exitCode,
        stdout: res.stdout,
        stderr: res.stderr,
      });
    } catch (err) {
      setExecError(err instanceof Error ? err.message : "Failed to run command");
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="my-3 rounded-2xl overflow-hidden bg-[#F3F5F8] dark:bg-[#15171C] border border-black/[0.08] dark:border-white/[0.08]">
      <div className="flex items-center justify-between gap-2 px-3.5 py-2 border-b border-black/[0.06] dark:border-white/[0.06]">
        <span className="text-xs font-mono text-[#5F6368] dark:text-[#9AA0A6] truncate">
          {language || "text"}
        </span>
        <div className="flex items-center gap-1 shrink-0">
          {isShell && (
            <button
              type="button"
              onClick={handleRunInTermux}
              disabled={running}
              className="min-h-[36px] px-2.5 inline-flex items-center gap-1.5 rounded-lg text-xs font-medium text-[#1A73E8] dark:text-[#7CACF8] hover:bg-[#1A73E8]/10 dark:hover:bg-[#4C8DF6]/15 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
              title={
                bridgeConnected
                  ? "Execute snippet via Termux Bridge"
                  : "Connect Termux Bridge to execute commands"
              }
            >
              {running ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Play className="w-3.5 h-3.5" />
              )}
              <span>{bridgeConnected ? "Run" : "Termux"}</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleCopy}
            className="min-h-[36px] px-2.5 inline-flex items-center gap-1.5 rounded-lg text-xs font-medium text-[#5F6368] dark:text-[#9AA0A6] hover:text-[#111318] dark:hover:text-[#E8EAED] hover:bg-black/[0.05] dark:hover:bg-white/[0.06] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {copied ? (
              <>
                <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                <span>Copied</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" />
                <span>Copy</span>
              </>
            )}
          </button>
        </div>
      </div>

      <pre className="p-3.5 overflow-x-auto text-[13px] leading-relaxed font-mono text-[#1F2328] dark:text-[#E2E6EC] chat-scroll">
        <code>{code}</code>
      </pre>

      {(execResult || execError) && (
        <div className="border-t border-black/[0.08] dark:border-white/[0.08] bg-[#EAEEF3] dark:bg-[#0D0F13] px-3.5 py-2.5 text-xs font-mono">
          <div className="flex items-center justify-between gap-2 mb-1.5 text-[#5F6368] dark:text-[#9AA0A6]">
            <span className="inline-flex items-center gap-1.5">
              <Terminal className="w-3.5 h-3.5" />
              <span>Termux output</span>
            </span>
            {execResult && (
              <span
                className={
                  execResult.exitCode === 0
                    ? "text-emerald-600 dark:text-emerald-400"
                    : "text-rose-600 dark:text-rose-400"
                }
              >
                exit {execResult.exitCode}
              </span>
            )}
          </div>
          {execError ? (
            <p className="text-rose-600 dark:text-rose-400 whitespace-pre-wrap break-words">
              {execError}
            </p>
          ) : (
            <pre className="whitespace-pre-wrap break-words text-[#1F2328] dark:text-[#D5DAE2] max-h-56 overflow-y-auto chat-scroll">
              {execResult?.stdout || execResult?.stderr || "(no output)"}
            </pre>
          )}
        </div>
      )}
    </div>
  );
}

export function MarkdownMessage({
  content,
  bridgeConfig,
  bridgeConnected,
  onOpenBridge,
}: MarkdownMessageProps) {
  return (
    <div className="md-prose text-[#111318] dark:text-[#E8EAED]">
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          code({ className, children, ...props }) {
            const match = /language-([\w-]+)/.exec(className || "");
            const rawText = String(children).replace(/\n$/, "");
            const isBlock = Boolean(match) || rawText.includes("\n");

            if (isBlock) {
              return (
                <CodeBlock
                  language={match?.[1] || ""}
                  code={rawText}
                  bridgeConfig={bridgeConfig}
                  bridgeConnected={bridgeConnected}
                  onOpenBridge={onOpenBridge}
                />
              );
            }

            return (
              <code
                className="px-1.5 py-0.5 rounded-md bg-black/[0.06] dark:bg-white/[0.09] text-[0.86em] font-mono text-[#111318] dark:text-[#E8EAED]"
                {...props}
              >
                {children}
              </code>
            );
          },
          pre({ children }) {
            return <>{children}</>;
          },
          table({ children }) {
            return (
              <div className="my-3 overflow-x-auto chat-scroll rounded-xl border border-black/[0.08] dark:border-white/[0.08]">
                <table>{children}</table>
              </div>
            );
          },
          a({ href, children }) {
            return (
              <a
                href={href}
                target="_blank"
                rel="noopener noreferrer"
                className="text-[#1A73E8] dark:text-[#7CACF8] underline underline-offset-2 hover:opacity-80"
              >
                {children}
              </a>
            );
          },
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}
