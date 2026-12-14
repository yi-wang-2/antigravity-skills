#!/usr/bin/env node
/**
 * Portable Tracked Wrapper & Reusable Engine for official OpenAI Codex CLI
 * (`codex exec` & `codex exec review`).
 * Zero external dependencies. Cross-platform (Windows, macOS, Linux).
 *
 * Can be imported by `minimax-mcp.mjs` (`executeCodex`) or run directly as a CLI.
 * On Windows, directly locates `@openai/codex/bin/codex.js` and spawns `node` with
 * `shell: false` to avoid `cmd.exe` quoting bugs on paths with spaces or `&`.
 */

import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { appendUsageRecord } from "./tracker.mjs";

export function detectDefaultCodexModel() {
  try {
    const codexHome = process.env.CODEX_HOME || path.join(os.homedir(), ".codex");
    const cfgPath = path.join(codexHome, "config.toml");
    if (!fs.existsSync(cfgPath)) return "codex-default";
    const text = fs.readFileSync(cfgPath, "utf8");
    const m = text.match(/^\s*model\s*=\s*"([^"]+)"/m);
    if (m && m[1]) return m[1];
  } catch {
    // Ignore read errors
  }
  return "codex-default";
}

export function resolveCodexRunner() {
  if (process.platform !== "win32") {
    return { command: "codex", prefixArgs: [] };
  }

  const pathDirs = (process.env.PATH || "").split(path.delimiter).filter(Boolean);
  const candidateDirs = [...pathDirs];
  if (process.env.APPDATA) {
    candidateDirs.push(path.join(process.env.APPDATA, "npm"));
  }

  for (const dir of candidateDirs) {
    const codexJs = path.join(dir, "node_modules", "@openai", "codex", "bin", "codex.js");
    if (fs.existsSync(codexJs)) {
      return { command: process.execPath, prefixArgs: [codexJs] };
    }
  }

  for (const dir of candidateDirs) {
    const directExe = path.join(dir, "codex.exe");
    if (fs.existsSync(directExe)) {
      return { command: directExe, prefixArgs: [] };
    }
  }

  return {
    command: process.env.ComSpec || "cmd.exe",
    prefixArgs: ["/d", "/c", "codex.cmd"],
  };
}

export function getCodexStatus() {
  const runner = resolveCodexRunner();
  const res = spawnSync(runner.command, [...runner.prefixArgs, "--version"], {
    encoding: "utf8",
    shell: false,
    timeout: 10000,
  });
  const installed = res.status === 0;
  const version = installed ? (res.stdout || "").trim().split(/\r?\n/).pop() || "unknown" : "";
  const codexHome = process.env.CODEX_HOME || path.join(os.homedir(), ".codex");
  const authExists = fs.existsSync(path.join(codexHome, "auth.json"));
  return {
    installed,
    version,
    authExists,
    defaultModel: detectDefaultCodexModel(),
  };
}

function getGitChangedFiles(cwd) {
  try {
    const res = spawnSync("git", ["-C", cwd, "status", "--short"], {
      encoding: "utf8",
      shell: false,
      timeout: 5000,
    });
    if (res.status === 0 && res.stdout) {
      return res.stdout
        .split(/\r?\n/)
        .map((l) => l.trimEnd())
        .filter(Boolean);
    }
  } catch {
    // Not a git repo or git unavailable
  }
  return [];
}

/**
 * Execute official Codex CLI non-interactively, parse JSONL usage events,
 * record to unified `usage-log.jsonl`, and refresh `dashboard.html`.
 */
export async function executeCodex(rawOpts = {}) {
  const opts = {
    mode: rawOpts.mode || "exec", // exec | review
    cwd: rawOpts.cwd || process.cwd(),
    sandbox: rawOpts.sandbox || "read-only",
    model: rawOpts.model || "",
    prompt: rawOpts.prompt || "",
    outFile: rawOpts.outFile || "",
    approveForMe: Boolean(rawOpts.approveForMe),
    skipGitCheck: Boolean(rawOpts.skipGitCheck),
    uncommitted: Boolean(rawOpts.uncommitted),
    base: rawOpts.base || "",
    commit: rawOpts.commit || "",
    title: rawOpts.title || "",
    summary: rawOpts.summary || "",
    toolTag: rawOpts.toolTag || "",
    timeoutMs: Number(rawOpts.timeoutMs || process.env.CODEX_TIMEOUT_MS || 300000),
    dryRun: Boolean(rawOpts.dryRun),
  };

  const trimmedPrompt = String(opts.prompt || "").trim();
  if (opts.mode !== "review" && !trimmedPrompt) {
    return {
      ok: false,
      exitCode: 2,
      error: "Provide a prompt (or use mode='review').",
    };
  }

  const resolvedCwd = path.resolve(opts.cwd);
  if (!fs.existsSync(resolvedCwd)) {
    return {
      ok: false,
      exitCode: 2,
      error: `Working directory does not exist: ${resolvedCwd}`,
    };
  }

  const codexArgs = ["exec", "-C", resolvedCwd, "-s", opts.sandbox, "--ephemeral", "--json"];
  if (opts.model) codexArgs.push("-m", opts.model);
  if (opts.approveForMe) codexArgs.push("--approve-for-me");
  if (opts.skipGitCheck) codexArgs.push("--skip-git-repo-check");

  let sendPromptToStdin = false;
  if (opts.mode === "review") {
    const scopeFlags = [
      opts.base ? "--base" : "",
      opts.commit ? "--commit" : "",
      opts.uncommitted ? "--uncommitted" : "",
    ].filter(Boolean);

    if (scopeFlags.length > 1) {
      return {
        ok: false,
        exitCode: 2,
        error: `review mode accepts only one of --uncommitted, --base, or --commit (got: ${scopeFlags.join(", ")}).`,
      };
    }

    if (scopeFlags.length > 0 && trimmedPrompt) {
      return {
        ok: false,
        exitCode: 2,
        error:
          `Codex CLI does not allow combining ${scopeFlags[0]} with a custom prompt in \`codex exec review\`. ` +
          "Omit the prompt for built-in diff review, omit the scope flag for custom review instructions, or use codex_ask / `--mode exec --sandbox read-only`.",
      };
    }

    codexArgs.push("review");
    if (opts.base) {
      codexArgs.push("--base", opts.base);
    } else if (opts.commit) {
      codexArgs.push("--commit", opts.commit);
    } else if (trimmedPrompt) {
      codexArgs.push("-");
      sendPromptToStdin = true;
    } else {
      codexArgs.push("--uncommitted");
    }
    if (opts.title) {
      codexArgs.push("--title", opts.title);
    }
  } else {
    codexArgs.push("-");
    sendPromptToStdin = true;
  }

  const runner = resolveCodexRunner();
  const fullArgs = [...runner.prefixArgs, ...codexArgs];

  if (opts.dryRun) {
    return {
      ok: true,
      exitCode: 0,
      dryRunInfo: { command: runner.command, args: fullArgs, cwd: resolvedCwd, sendPromptToStdin },
    };
  }

  const startedAt = Date.now();
  const child = spawn(runner.command, fullArgs, {
    cwd: resolvedCwd,
    shell: false,
    stdio: ["pipe", "pipe", "pipe"],
  });

  if (sendPromptToStdin) {
    child.stdin.write(opts.prompt, "utf8");
  }
  child.stdin.end();

  let stdoutBuf = "";
  let stderrBuf = "";
  const agentMessages = [];
  let inputTokens = 0;
  let cachedInputTokens = 0;
  let outputTokens = 0;
  let errorMsg = "";
  let timedOut = false;

  const timer =
    opts.timeoutMs > 0
      ? setTimeout(() => {
          timedOut = true;
          errorMsg = `Codex CLI execution timed out after ${opts.timeoutMs}ms`;
          try {
            child.kill();
          } catch {
            // Ignore kill error
          }
        }, opts.timeoutMs)
      : null;

  function processLine(line) {
    const trimmed = line.trim();
    if (!trimmed) return;
    try {
      const evt = JSON.parse(trimmed);
      if (evt.type === "item.completed" && evt.item?.type === "agent_message" && evt.item?.text) {
        agentMessages.push(evt.item.text);
      } else if (evt.type === "turn.completed" && evt.usage) {
        inputTokens += Number(evt.usage.input_tokens || 0);
        cachedInputTokens += Number(evt.usage.cached_input_tokens || 0);
        outputTokens += Number(evt.usage.output_tokens || 0);
      } else if (evt.type === "error" || evt.type === "turn.failed") {
        errorMsg = evt.message || evt.error?.message || JSON.stringify(evt);
      }
    } catch {
      // Ignore non-JSON diagnostic lines
    }
  }

  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk) => {
    stdoutBuf += chunk;
    const lines = stdoutBuf.split(/\r?\n/);
    stdoutBuf = lines.pop() ?? "";
    for (const l of lines) processLine(l);
  });

  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (chunk) => {
    stderrBuf += chunk;
  });

  const exitCode = await new Promise((resolve) => {
    child.on("close", (code) => resolve(code ?? 1));
    child.on("error", (err) => {
      errorMsg = err.message;
      resolve(1);
    });
  });

  if (timer) clearTimeout(timer);
  if (stdoutBuf.trim()) processLine(stdoutBuf);

  const durationMs = Date.now() - startedAt;
  const resolvedModel = opts.model || detectDefaultCodexModel();
  const finalReply = agentMessages.join("\n\n").trim();
  const status = !timedOut && exitCode === 0 && !errorMsg ? "ok" : "error";

  if (status === "error" && !errorMsg) {
    errorMsg = stderrBuf.trim().slice(0, 240) || `codex exited with code ${exitCode}`;
  }

  const reviewTag = opts.base
    ? `base:${opts.base}`
    : opts.commit
      ? `commit:${opts.commit}`
      : "uncommitted";

  const toolName =
    opts.toolTag ||
    (opts.mode === "review"
      ? "codex_review"
      : opts.sandbox === "workspace-write"
        ? "codex_implement"
        : "codex_exec");

  const totalTokens = inputTokens + outputTokens;

  appendUsageRecord({
    provider: "codex",
    tool: toolName,
    model: resolvedModel,
    status,
    input_tokens: inputTokens,
    cached_input_tokens: cachedInputTokens,
    output_tokens: outputTokens,
    total_tokens: totalTokens,
    duration_ms: durationMs,
    workspace: path.basename(resolvedCwd),
    task_preview:
      opts.summary ||
      (opts.mode === "review" ? `Repository code review (${reviewTag})` : trimmedPrompt),
    error: status === "error" ? errorMsg : "",
  });

  if (opts.outFile && finalReply) {
    fs.writeFileSync(opts.outFile, finalReply, "utf8");
  }

  const authHint =
    status === "error" && /login|auth|unauthorized|401|credential|sign in/i.test(`${errorMsg}\n${stderrBuf}`)
      ? "检测到未登录或登录已过期，请在本机终端运行 `codex login` 使用 ChatGPT Plus 账号完成登录。"
      : "";

  const changedFiles = opts.sandbox === "workspace-write" ? getGitChangedFiles(resolvedCwd) : [];

  return {
    ok: status === "ok",
    exitCode: status === "ok" ? 0 : exitCode || 1,
    status,
    tool: toolName,
    model: resolvedModel,
    reply: finalReply,
    input_tokens: inputTokens,
    cached_input_tokens: cachedInputTokens,
    output_tokens: outputTokens,
    total_tokens: totalTokens,
    duration_ms: durationMs,
    error: status === "error" ? errorMsg : "",
    authHint,
    changedFiles,
  };
}

function parseCliArgs(argv) {
  const opts = {
    mode: "exec",
    cwd: process.cwd(),
    sandbox: "read-only",
    model: "",
    prompt: "",
    promptFile: "",
    outFile: "",
    approveForMe: false,
    skipGitCheck: false,
    uncommitted: false,
    base: "",
    commit: "",
    title: "",
    summary: "",
    dryRun: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--mode" && argv[i + 1]) opts.mode = argv[++i];
    else if ((a === "--cwd" || a === "-C") && argv[i + 1]) opts.cwd = argv[++i];
    else if ((a === "--sandbox" || a === "-s") && argv[i + 1]) opts.sandbox = argv[++i];
    else if ((a === "--model" || a === "-m") && argv[i + 1]) opts.model = argv[++i];
    else if (a === "--prompt" && argv[i + 1]) opts.prompt = argv[++i];
    else if (a === "--prompt-file" && argv[i + 1]) opts.promptFile = argv[++i];
    else if ((a === "--out" || a === "-o") && argv[i + 1]) opts.outFile = argv[++i];
    else if (a === "--summary" && argv[i + 1]) opts.summary = argv[++i];
    else if (a === "--base" && argv[i + 1]) opts.base = argv[++i];
    else if (a === "--commit" && argv[i + 1]) opts.commit = argv[++i];
    else if (a === "--title" && argv[i + 1]) opts.title = argv[++i];
    else if (a === "--uncommitted") opts.uncommitted = true;
    else if (a === "--approve-for-me") opts.approveForMe = true;
    else if (a === "--skip-git-repo-check") opts.skipGitCheck = true;
    else if (a === "--dry-run") opts.dryRun = true;
  }
  return opts;
}

async function readStdinIfPiped() {
  if (process.stdin.isTTY) return "";
  let data = "";
  process.stdin.setEncoding("utf8");
  for await (const chunk of process.stdin) data += chunk;
  return data;
}

async function cliMain() {
  const opts = parseCliArgs(process.argv.slice(2));
  let promptText = opts.prompt;
  if (promptText === "-") {
    promptText = opts.dryRun ? "<stdin>" : await readStdinIfPiped();
  } else if (!promptText && opts.promptFile) {
    promptText = fs.readFileSync(opts.promptFile, "utf8");
  }
  if (!promptText && opts.mode !== "review" && !opts.dryRun) {
    promptText = await readStdinIfPiped();
  }

  const res = await executeCodex({ ...opts, prompt: promptText });

  if (opts.dryRun) {
    if (!res.ok) {
      process.stderr.write(`Error: ${res.error}\n`);
      process.exit(res.exitCode || 2);
    }
    process.stdout.write(`${JSON.stringify(res.dryRunInfo, null, 2)}\n`);
    process.exit(0);
  }

  if (res.reply) {
    process.stdout.write(`${res.reply}\n`);
  }

  if (res.model) {
    process.stdout.write(
      `\n---\n[Codex | model: ${res.model} | input_tokens: ${res.input_tokens} (cached: ${res.cached_input_tokens}), output_tokens: ${res.output_tokens}, total: ${res.total_tokens}, duration: ${(res.duration_ms / 1000).toFixed(2)}s | 已记账]\n`
    );
  }

  if (!res.ok) {
    if (res.authHint) {
      process.stderr.write(`[codex] 提示：${res.authHint}\n`);
    }
    process.stderr.write(`${res.error}\n`);
    process.exit(res.exitCode || 1);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  void cliMain();
}
