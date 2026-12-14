#!/usr/bin/env node
/**
 * Portable Tracked Wrapper for official OpenAI Codex CLI (`codex exec` & `codex exec review`).
 * Zero external dependencies. Cross-platform (Windows, macOS, Linux).
 *
 * On Windows, directly locates `@openai/codex/bin/codex.js` and spawns `node` with `shell: false`
 * to avoid `cmd.exe` quoting bugs on paths containing spaces, parentheses, or `&`, falling back
 * to `codex.exe` / `cmd.exe` if installed via another method.
 */

import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { appendUsageRecord } from "./tracker.mjs";

function parseArgs(argv) {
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

function detectDefaultCodexModel() {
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

function resolveCodexRunner() {
  if (process.platform !== "win32") {
    return { command: "codex", prefixArgs: [] };
  }

  const pathDirs = (process.env.PATH || "").split(path.delimiter).filter(Boolean);
  const candidateDirs = [...pathDirs];
  if (process.env.APPDATA) {
    candidateDirs.push(path.join(process.env.APPDATA, "npm"));
  }

  // Prefer launching @openai/codex's JS entrypoint directly via Node (avoids cmd.exe metacharacter issues)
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

async function readStdinIfPiped() {
  if (process.stdin.isTTY) return "";
  let data = "";
  process.stdin.setEncoding("utf8");
  for await (const chunk of process.stdin) data += chunk;
  return data;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  let promptText = opts.prompt;
  if (promptText === "-") {
    promptText = opts.dryRun ? "<stdin>" : await readStdinIfPiped();
  } else if (!promptText && opts.promptFile) {
    promptText = fs.readFileSync(opts.promptFile, "utf8");
  }
  if (!promptText && opts.mode !== "review" && !opts.dryRun) {
    promptText = await readStdinIfPiped();
  }

  const trimmedPrompt = promptText.trim();
  if (opts.mode !== "review" && !trimmedPrompt) {
    process.stderr.write("Error: Provide --prompt, --prompt-file, or stdin text (or use --mode review).\n");
    process.exit(2);
  }

  const resolvedCwd = path.resolve(opts.cwd);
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
      process.stderr.write(
        `Error: review mode accepts only one of --uncommitted, --base, or --commit (got: ${scopeFlags.join(", ")}).\n`
      );
      process.exit(2);
    }

    if (scopeFlags.length > 0 && trimmedPrompt) {
      process.stderr.write(
        `Error: Codex CLI does not allow combining ${scopeFlags[0]} with a custom prompt in \`codex exec review\`. ` +
          "Omit the prompt for built-in diff review, omit the scope flag for custom review instructions, or use `--mode exec --sandbox read-only`.\n"
      );
      process.exit(2);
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
    process.stdout.write(
      `${JSON.stringify({ command: runner.command, args: fullArgs, cwd: resolvedCwd, sendPromptToStdin }, null, 2)}\n`
    );
    process.exit(0);
  }

  const startedAt = Date.now();
  const child = spawn(runner.command, fullArgs, {
    cwd: resolvedCwd,
    shell: false,
    stdio: ["pipe", "pipe", "pipe"],
  });

  if (sendPromptToStdin) {
    child.stdin.write(promptText, "utf8");
  }
  child.stdin.end();

  let stdoutBuf = "";
  let stderrBuf = "";
  const agentMessages = [];
  let inputTokens = 0;
  let cachedInputTokens = 0;
  let outputTokens = 0;
  let errorMsg = "";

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

  if (stdoutBuf.trim()) processLine(stdoutBuf);

  const durationMs = Date.now() - startedAt;
  const resolvedModel = opts.model || detectDefaultCodexModel();
  const finalReply = agentMessages.join("\n\n").trim();
  const status = exitCode === 0 && !errorMsg ? "ok" : "error";

  if (status === "error" && !errorMsg) {
    errorMsg = stderrBuf.trim().slice(0, 240) || `codex exited with code ${exitCode}`;
  }

  const reviewTag = opts.base
    ? `base:${opts.base}`
    : opts.commit
      ? `commit:${opts.commit}`
      : "uncommitted";

  appendUsageRecord({
    provider: "codex",
    tool: opts.mode === "review" ? "codex_review" : "codex_exec",
    model: resolvedModel,
    status,
    input_tokens: inputTokens,
    cached_input_tokens: cachedInputTokens,
    output_tokens: outputTokens,
    total_tokens: inputTokens + outputTokens,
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

  if (finalReply) {
    process.stdout.write(`${finalReply}\n`);
  }
  const totalTokens = inputTokens + outputTokens;
  process.stdout.write(
    `\n---\n[Codex | model: ${resolvedModel} | input_tokens: ${inputTokens} (cached: ${cachedInputTokens}), output_tokens: ${outputTokens}, total: ${totalTokens}, duration: ${(durationMs / 1000).toFixed(2)}s | 已记账]\n`
  );

  if (status === "error") {
    if (/login|auth|unauthorized|401|credential|sign in/i.test(`${errorMsg}\n${stderrBuf}`)) {
      process.stderr.write(
        "[codex] 提示：检测到未登录或登录已过期，请在本机终端运行 `codex login` 使用 ChatGPT Plus 账号完成登录。\n"
      );
    }
    process.stderr.write(`${errorMsg}\n`);
    process.exit(exitCode || 1);
  }
}

void main();
