#!/usr/bin/env node
/**
 * Portable Zero-Dependency Multi-Model MCP Server (stdio)
 * - MiniMax Coding Plan (Anthropic-compatible API) with direct file pass-through
 *   (`context_files` & `output_path`) so the primary agent avoids re-reading and
 *   re-emitting large files.
 * - Native OpenAI Codex CLI tools (`codex_ask`, `codex_review`, `codex_implement`)
 *   using the user's unmodified official Codex CLI & ChatGPT Plus login.
 * - Unified usage tracking (`usage_report`) + offline HTML dashboard.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { executeCodex, getCodexStatus } from "./run-codex.mjs";
import {
  appendUsageRecord,
  buildUsageReportText,
  generateDashboard,
  getDashboardPath,
  getLogPath,
} from "./tracker.mjs";

const SERVER_INFO = {
  name: "minimax-coding-plan",
  version: "2.0.0",
};

const DEFAULT_BASE_URL = "https://api.minimaxi.com/anthropic";
const DEFAULT_MODEL = "MiniMax-M4";
const PLACEHOLDER_KEY = "YOUR_MINIMAX_CODING_PLAN_API_KEY";
const MAX_SINGLE_FILE_CHARS = 40000;
const MAX_TOTAL_CONTEXT_CHARS = 120000;

function getConfig() {
  const apiKey = (
    process.env.MINIMAX_API_KEY ||
    process.env.ANTHROPIC_API_KEY ||
    ""
  ).trim();
  const baseUrl = (
    process.env.MINIMAX_BASE_URL ||
    process.env.ANTHROPIC_BASE_URL ||
    DEFAULT_BASE_URL
  )
    .trim()
    .replace(/\/+$/, "");
  const defaultModel = (process.env.MINIMAX_MODEL || DEFAULT_MODEL).trim();
  const timeoutMs = Number(process.env.MINIMAX_TIMEOUT_MS || 180000);
  return { apiKey, baseUrl, defaultModel, timeoutMs };
}

function resolveMessagesEndpoint(baseUrl) {
  const cleaned = String(baseUrl || DEFAULT_BASE_URL).trim().replace(/\/+$/, "");
  if (cleaned.endsWith("/v1/messages")) return cleaned;
  if (cleaned.endsWith("/v1")) return `${cleaned}/messages`;
  return `${cleaned}/v1/messages`;
}

function isKeyConfigured(apiKey) {
  return Boolean(apiKey && apiKey !== PLACEHOLDER_KEY && !apiKey.includes("YOUR_MINIMAX"));
}

function maskKey(apiKey) {
  if (!isKeyConfigured(apiKey)) return "NOT_CONFIGURED";
  if (apiKey.length <= 10) return "***";
  return `${apiKey.slice(0, 6)}...${apiKey.slice(-4)}`;
}

function isUnsafeWriteTarget(targetPath) {
  const resolved = path.resolve(targetPath).replace(/\\/g, "/").toLowerCase();
  const home = os.homedir().replace(/\\/g, "/").toLowerCase();
  const blockedFragments = [
    `${home}/.ssh/`,
    `${home}/.codex/`,
    `${home}/.gemini/config/mcp_config.json`,
    `${home}/.aws/`,
  ];
  if (blockedFragments.some((frag) => resolved.startsWith(frag) || resolved === frag.replace(/\/$/, ""))) {
    return true;
  }
  const base = path.basename(resolved);
  if (base === ".env" || base.startsWith(".env.") || base === "auth.json") {
    return true;
  }
  return false;
}

function loadContextFiles(filePaths) {
  if (!Array.isArray(filePaths) || filePaths.length === 0) {
    return { text: "", loaded: [], skipped: [] };
  }

  let remaining = MAX_TOTAL_CONTEXT_CHARS;
  const sections = [];
  const loaded = [];
  const skipped = [];

  for (const rawPath of filePaths) {
    if (typeof rawPath !== "string" || !rawPath.trim()) continue;
    const absPath = path.resolve(rawPath.trim());
    if (remaining <= 0) {
      skipped.push(`${absPath} (skipped: total context budget ${MAX_TOTAL_CONTEXT_CHARS} chars reached)`);
      continue;
    }
    if (!fs.existsSync(absPath)) {
      skipped.push(`${absPath} (not found)`);
      continue;
    }
    try {
      const stat = fs.statSync(absPath);
      if (!stat.isFile()) {
        skipped.push(`${absPath} (not a file)`);
        continue;
      }
      const buf = fs.readFileSync(absPath);
      // Simple binary check (null byte in first 4KB)
      const probeLen = Math.min(buf.length, 4096);
      let isBinary = false;
      for (let i = 0; i < probeLen; i++) {
        if (buf[i] === 0) {
          isBinary = true;
          break;
        }
      }
      if (isBinary) {
        skipped.push(`${absPath} (binary file skipped)`);
        continue;
      }

      let content = buf.toString("utf8");
      const cap = Math.min(MAX_SINGLE_FILE_CHARS, remaining);
      let truncated = false;
      if (content.length > cap) {
        content = `${content.slice(0, cap)}\n... [truncated at ${cap} chars; total ${content.length} chars]`;
        truncated = true;
      }
      remaining -= content.length;
      loaded.push(`${absPath}${truncated ? " (truncated)" : ""}`);
      sections.push(`=== FILE: ${absPath} ===\n${content}`);
    } catch (err) {
      skipped.push(`${absPath} (read error: ${err?.message || err})`);
    }
  }

  return { text: sections.join("\n\n"), loaded, skipped };
}

function stripWrappingCodeFence(text) {
  const trimmed = String(text || "").trim();
  const match = trimmed.match(/^```[^\r\n]*\r?\n([\s\S]*?)\r?\n```$/);
  if (match) {
    return `${match[1]}\n`;
  }
  return `${trimmed}\n`;
}

function writeDirectOutput(outputPath, content, stripFence) {
  const absPath = path.resolve(outputPath);
  if (isUnsafeWriteTarget(absPath)) {
    throw new Error(`Refused to write sensitive path via output_path: ${absPath}`);
  }
  const finalContent = stripFence ? stripWrappingCodeFence(content) : content;
  fs.mkdirSync(path.dirname(absPath), { recursive: true });
  fs.writeFileSync(absPath, finalContent, "utf8");
  const lines = finalContent.split(/\r?\n/);
  const byteLen = Buffer.byteLength(finalContent, "utf8");
  const head = lines.slice(0, 8).join("\n");
  const tail = lines.length > 14 ? `\n...\n${lines.slice(-5).join("\n")}` : "";
  return {
    absPath,
    lineCount: lines.length,
    byteLen,
    preview: `${head}${tail}`,
  };
}

const TOOLS = [
  {
    name: "minimax_status",
    description:
      "Check status of BOTH MiniMax Coding Plan and OpenAI Codex CLI (endpoints, default models, auth readiness, usage log and dashboard paths).",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "minimax_ask",
    description:
      "Delegate reading/summarizing large files or logs, drafting docs, translations, or general technical questions to MiniMax Coding Plan. Supports direct `context_files` reading and optional `output_path` direct file writing to save primary Gemini tokens.",
    inputSchema: {
      type: "object",
      properties: {
        prompt: { type: "string", description: "The user prompt or task instructions for MiniMax." },
        context_files: {
          type: "array",
          items: { type: "string" },
          description:
            "Optional list of local file paths for MiniMax MCP to read directly from disk (avoids loading large files into the primary model's context).",
        },
        output_path: {
          type: "string",
          description:
            "Optional local file path to write MiniMax's response directly to disk, returning only a compact summary to save primary output tokens.",
        },
        return_full_content: {
          type: "boolean",
          description: "When output_path is set, set true to also return full text (default: false).",
        },
        system: { type: "string", description: "Optional system prompt." },
        model: {
          type: "string",
          description: "MiniMax model ID (e.g., MiniMax-M4, MiniMax-M3.1-Flash, MiniMax-M3).",
        },
        max_tokens: { type: "integer", description: "Maximum output tokens (default: 4096)." },
        temperature: { type: "number", description: "Optional sampling temperature in (0, 1.0]." },
        include_thinking: {
          type: "boolean",
          description: "Whether to include MiniMax thinking blocks in output (default: false).",
        },
        workspace: { type: "string", description: "Optional workspace name for usage attribution." },
      },
      required: ["prompt"],
      additionalProperties: false,
    },
  },
  {
    name: "minimax_code_task",
    description:
      "Offload coding tasks (new files, boilerplate, unit tests, DTOs, scripts, refactoring drafts, docs) to MiniMax Coding Plan. STRONGLY prefer passing `context_files` and `output_path` so MiniMax reads context and writes directly to disk without burning primary Gemini tokens.",
    inputSchema: {
      type: "object",
      properties: {
        task: { type: "string", description: "Clear description of the coding task to perform." },
        language: { type: "string", description: "Programming language or framework." },
        code_context: { type: "string", description: "Optional inline code snippet context." },
        context_files: {
          type: "array",
          items: { type: "string" },
          description:
            "Optional local file paths to read directly from disk as reference context for MiniMax.",
        },
        output_path: {
          type: "string",
          description:
            "Optional target file path. When set, MiniMax outputs raw file contents which are written directly to disk (code fences stripped automatically), returning only a compact write receipt + preview.",
        },
        return_full_content: {
          type: "boolean",
          description: "When output_path is set, also return full generated code (default: false).",
        },
        constraints: {
          type: "string",
          description: "Optional coding conventions, test framework, edge cases, or formatting rules.",
        },
        model: { type: "string", description: "Optional MiniMax model ID override (default: MiniMax-M4)." },
        max_tokens: { type: "integer", description: "Maximum output tokens (default: 8192)." },
        include_thinking: {
          type: "boolean",
          description: "Whether to include MiniMax thinking blocks in output (default: false).",
        },
        workspace: { type: "string", description: "Optional workspace name for usage attribution." },
      },
      required: ["task"],
      additionalProperties: false,
    },
  },
  {
    name: "codex_ask",
    description:
      "Consult OpenAI Codex CLI (ChatGPT Plus quota, read-only sandbox) for architecture second opinions, root-cause bug investigation, algorithm design, or codebase analysis. Runs natively via MCP without terminal sandbox friction and logs usage automatically.",
    inputSchema: {
      type: "object",
      properties: {
        prompt: { type: "string", description: "Question, analysis task, or investigation brief for Codex." },
        cwd: { type: "string", description: "Working directory / repository root for Codex to inspect." },
        model: { type: "string", description: "Optional Codex model override." },
        skip_git_repo_check: {
          type: "boolean",
          description: "Allow running outside a Git repository (default: true).",
        },
        summary: { type: "string", description: "Short task summary for the usage ledger." },
      },
      required: ["prompt"],
      additionalProperties: false,
    },
  },
  {
    name: "codex_review",
    description:
      "Run an independent code review via official OpenAI Codex CLI (`codex exec review`, ChatGPT Plus quota). Choose at most one of uncommitted/base/commit, or omit all three and pass a custom prompt.",
    inputSchema: {
      type: "object",
      properties: {
        cwd: { type: "string", description: "Git repository root path to review." },
        uncommitted: { type: "boolean", description: "Review staged, unstaged, and untracked changes." },
        base: { type: "string", description: "Review changes against this base branch (e.g. main)." },
        commit: { type: "string", description: "Review a specific commit SHA." },
        prompt: {
          type: "string",
          description: "Custom review instructions (mutually exclusive with uncommitted/base/commit).",
        },
        title: { type: "string", description: "Optional review title." },
        model: { type: "string", description: "Optional Codex model override." },
        summary: { type: "string", description: "Short task summary for the usage ledger." },
      },
      required: ["cwd"],
      additionalProperties: false,
    },
  },
  {
    name: "codex_implement",
    description:
      "Delegate a complete, self-contained coding, multi-file feature implementation, refactoring, or bug-fixing task to OpenAI Codex CLI (`workspace-write` + `--approve-for-me`, using ChatGPT Plus quota). Codex explores files, edits code, and runs verification, then returns a summary and changed files list for the primary agent to inspect.",
    inputSchema: {
      type: "object",
      properties: {
        task: {
          type: "string",
          description:
            "Clear, self-contained engineering specification including target files/areas, constraints, and how Codex should verify (e.g., unit tests or lint).",
        },
        cwd: { type: "string", description: "Target repository or workspace directory where Codex may edit files." },
        model: { type: "string", description: "Optional Codex model override." },
        skip_git_repo_check: {
          type: "boolean",
          description: "Allow running outside a Git repository (default: false).",
        },
        summary: { type: "string", description: "Short task summary for the usage ledger." },
      },
      required: ["task", "cwd"],
      additionalProperties: false,
    },
  },
  {
    name: "usage_report",
    description:
      "Get a unified usage report (call counts, token consumption, success rate, recent history) across both MiniMax Coding Plan and OpenAI Codex CLI, and refresh the local HTML dashboard.",
    inputSchema: {
      type: "object",
      properties: {
        range: {
          type: "string",
          enum: ["today", "7d", "30d", "all"],
          description: "Time range to aggregate (default: 7d).",
        },
        provider: {
          type: "string",
          enum: ["all", "minimax", "codex"],
          description: "Filter by provider (default: all).",
        },
        limit: {
          type: "integer",
          description: "Number of recent call entries to display (default: 15, max: 50).",
        },
      },
      additionalProperties: false,
    },
  },
];

async function callMiniMax({
  toolName,
  prompt,
  system,
  model,
  maxTokens,
  temperature,
  includeThinking,
  workspace,
  taskPreview,
  outputPath,
  stripFence,
  returnFullContent,
  loadedFiles,
  skippedFiles,
}) {
  const cfg = getConfig();
  const startedAt = Date.now();
  const targetModel = (model || cfg.defaultModel).trim();
  const mcpCfgPath = path.join(os.homedir(), ".gemini", "config", "mcp_config.json");

  if (!isKeyConfigured(cfg.apiKey)) {
    return {
      isError: true,
      text: [
        "MiniMax API Key 尚未配置。",
        `请打开 ${mcpCfgPath}，将 MINIMAX_API_KEY 替换为你的 MiniMax Coding Plan Key（sk-cp- 开头），然后在 Antigravity 中重载 MCP Servers。`,
      ].join("\n"),
    };
  }

  const endpoint = resolveMessagesEndpoint(cfg.baseUrl);
  const payload = {
    model: targetModel,
    max_tokens: Number.isInteger(maxTokens) && maxTokens > 0 ? maxTokens : 4096,
    messages: [{ role: "user", content: prompt }],
  };
  if (system && system.trim()) payload.system = system.trim();
  if (temperature !== undefined && temperature !== null && temperature !== "") {
    const t = Number(temperature);
    if (Number.isFinite(t)) {
      payload.temperature = Math.max(0.01, Math.min(1.0, t));
    }
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), cfg.timeoutMs);

  try {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": cfg.apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    const durationMs = Date.now() - startedAt;
    const rawText = await res.text();
    let data;
    try {
      data = JSON.parse(rawText);
    } catch {
      data = null;
    }

    if (!res.ok) {
      const errDetail = data ? JSON.stringify(data, null, 2) : rawText;
      appendUsageRecord({
        provider: "minimax",
        tool: toolName,
        model: targetModel,
        status: "error",
        duration_ms: durationMs,
        workspace: workspace || "",
        task_preview: taskPreview || prompt,
        error: `HTTP ${res.status}: ${data?.error?.message || rawText.slice(0, 160)}`,
      });
      return {
        isError: true,
        text: `MiniMax API 请求失败 (HTTP ${res.status} @ ${endpoint}, model=${targetModel}):\n${errDetail}`,
      };
    }

    const blocks = Array.isArray(data?.content) ? data.content : [];
    const textParts = [];
    const thinkingParts = [];
    for (const block of blocks) {
      if (block.type === "thinking" && block.thinking) {
        thinkingParts.push(block.thinking);
      } else if (block.type === "text" && block.text) {
        textParts.push(block.text);
      }
    }

    let rawOutput = textParts.join("\n\n");
    if (!rawOutput) {
      if (data?.stop_reason === "max_tokens") {
        rawOutput = "(MiniMax 在思考阶段已耗尽本次 max_tokens 预算，请调大 max_tokens 后重试。)";
      } else {
        rawOutput = rawText || "(MiniMax returned empty content)";
      }
    }

    const inputTokens = Number(data?.usage?.input_tokens || 0);
    const cachedInputTokens = Number(data?.usage?.cache_read_input_tokens || 0);
    const outputTokens = Number(data?.usage?.output_tokens || 0);
    const resolvedModel = data?.model || targetModel;

    appendUsageRecord({
      provider: "minimax",
      tool: toolName,
      model: resolvedModel,
      status: "ok",
      input_tokens: inputTokens,
      cached_input_tokens: cachedInputTokens,
      output_tokens: outputTokens,
      total_tokens: inputTokens + outputTokens,
      duration_ms: durationMs,
      workspace: workspace || "",
      task_preview: outputPath ? `[-> ${path.basename(outputPath)}] ${taskPreview || ""}` : taskPreview || prompt,
    });

    const metaNotes = [];
    if (loadedFiles && loadedFiles.length > 0) {
      metaNotes.push(`直读上下文文件 (${loadedFiles.length}): ${loadedFiles.join(", ")}`);
    }
    if (skippedFiles && skippedFiles.length > 0) {
      metaNotes.push(`跳过文件: ${skippedFiles.join("; ")}`);
    }

    const usageFooter = `\n\n---\n[MiniMax | model: ${resolvedModel} | input_tokens: ${inputTokens}, output_tokens: ${outputTokens}, total: ${inputTokens + outputTokens}, duration: ${(durationMs / 1000).toFixed(2)}s | 已记账]`;

    if (outputPath) {
      if (data?.stop_reason === "max_tokens" && textParts.length === 0) {
        return {
          isError: true,
          text: `${rawOutput}（未写入 ${outputPath}）${usageFooter}`,
        };
      }
      const written = writeDirectOutput(outputPath, rawOutput, Boolean(stripFence));
      const reportLines = [
        `✅ MiniMax 已直接写入文件：${written.absPath}`,
        `- 规模：${written.lineCount} 行 / ${written.byteLen} bytes`,
        ...metaNotes.map((n) => `- ${n}`),
        "",
        "### 首尾预览",
        "```",
        written.preview,
        "```",
      ];
      if (returnFullContent) {
        reportLines.push("", "### 完整内容", rawOutput);
      }
      return {
        isError: false,
        text: `${reportLines.join("\n")}${usageFooter}`,
      };
    }

    const displayParts = [];
    if (includeThinking && thinkingParts.length > 0) {
      displayParts.push(`<thinking>\n${thinkingParts.join("\n\n")}\n</thinking>`);
    }
    displayParts.push(rawOutput);
    const metaHeader = metaNotes.length > 0 ? `${metaNotes.map((n) => `> ${n}`).join("\n")}\n\n` : "";
    return { isError: false, text: `${metaHeader}${displayParts.join("\n\n")}${usageFooter}` };
  } catch (err) {
    const durationMs = Date.now() - startedAt;
    const message =
      err?.name === "AbortError"
        ? `MiniMax API 请求超时 (${cfg.timeoutMs}ms)`
        : `MiniMax API 异常: ${err?.message || String(err)}`;
    appendUsageRecord({
      provider: "minimax",
      tool: toolName,
      model: targetModel,
      status: "error",
      duration_ms: durationMs,
      workspace: workspace || "",
      task_preview: taskPreview || prompt,
      error: message,
    });
    return { isError: true, text: message };
  } finally {
    clearTimeout(timer);
  }
}

function formatCodexToolResponse(res) {
  const parts = [];
  if (res.reply) {
    parts.push(res.reply);
  } else if (res.ok) {
    parts.push("(Codex completed without text output.)");
  }

  if (Array.isArray(res.changedFiles) && res.changedFiles.length > 0) {
    parts.push(`### 工作区变更文件（git status --short）\n\`\`\`\n${res.changedFiles.join("\n")}\n\`\`\``);
  }

  if (!res.ok) {
    if (res.authHint) parts.push(`⚠️ ${res.authHint}`);
    if (res.error) parts.push(`❌ Codex 错误：${res.error}`);
  }

  if (res.model) {
    parts.push(
      `---\n[Codex | tool: ${res.tool} | model: ${res.model} | input_tokens: ${res.input_tokens} (cached: ${res.cached_input_tokens}), output_tokens: ${res.output_tokens}, total: ${res.total_tokens}, duration: ${(res.duration_ms / 1000).toFixed(2)}s | 已记账]`
    );
  }

  return {
    content: [{ type: "text", text: parts.join("\n\n") }],
    isError: !res.ok,
  };
}

async function handleToolCall(name, args = {}) {
  if (name === "minimax_status") {
    const cfg = getConfig();
    const codex = getCodexStatus();
    const lines = [
      `Server: ${SERVER_INFO.name} v${SERVER_INFO.version}`,
      "",
      "[MiniMax Coding Plan]",
      `  Base URL: ${cfg.baseUrl}`,
      `  Endpoint: ${resolveMessagesEndpoint(cfg.baseUrl)}`,
      `  Default Model: ${cfg.defaultModel}`,
      `  API Key: ${maskKey(cfg.apiKey)}`,
      `  Ready: ${isKeyConfigured(cfg.apiKey) ? "YES" : "NO (请在 mcp_config.json 中填写 MINIMAX_API_KEY)"}`,
      "",
      "[OpenAI Codex CLI (ChatGPT Plus)]",
      `  Installed: ${codex.installed ? `YES (${codex.version})` : "NO (npm install -g @openai/codex)"}`,
      `  Default Model: ${codex.defaultModel}`,
      `  Auth File (~/.codex/auth.json): ${codex.authExists ? "FOUND" : "NOT_FOUND (请执行 codex login)"}`,
      "",
      "[Tracking]",
      `  Usage Log: ${getLogPath()}`,
      `  Dashboard: ${getDashboardPath()}`,
    ];
    return { content: [{ type: "text", text: lines.join("\n") }], isError: false };
  }

  if (name === "usage_report") {
    try {
      generateDashboard();
    } catch {
      // Ignore refresh error during read
    }
    const text = buildUsageReportText({
      range: args.range || "7d",
      provider: args.provider || "all",
      limit: Number.isInteger(args.limit) ? args.limit : 15,
    });
    return { content: [{ type: "text", text }], isError: false };
  }

  if (name === "minimax_ask") {
    if (!args.prompt || typeof args.prompt !== "string") {
      return { content: [{ type: "text", text: "Missing required string parameter: prompt" }], isError: true };
    }
    const ctx = loadContextFiles(args.context_files);
    const fullPrompt = ctx.text
      ? `${args.prompt}\n\n以下是从磁盘直接加载的参考文件内容：\n\n${ctx.text}`
      : args.prompt;
    const result = await callMiniMax({
      toolName: "minimax_ask",
      prompt: fullPrompt,
      system: args.system,
      model: args.model,
      maxTokens: args.max_tokens ?? 4096,
      temperature: args.temperature,
      includeThinking: Boolean(args.include_thinking),
      workspace: args.workspace,
      taskPreview: args.prompt,
      outputPath: args.output_path,
      stripFence: false,
      returnFullContent: Boolean(args.return_full_content),
      loadedFiles: ctx.loaded,
      skippedFiles: ctx.skipped,
    });
    return { content: [{ type: "text", text: result.text }], isError: result.isError };
  }

  if (name === "minimax_code_task") {
    if (!args.task || typeof args.task !== "string") {
      return { content: [{ type: "text", text: "Missing required string parameter: task" }], isError: true };
    }
    const ctx = loadContextFiles(args.context_files);
    const promptParts = [];
    if (args.language) promptParts.push(`语言/技术栈：${args.language}`);
    promptParts.push(`任务要求：\n${args.task}`);
    if (args.constraints) promptParts.push(`规范与约束：\n${args.constraints}`);
    if (args.code_context) promptParts.push(`内联代码上下文：\n\`\`\`\n${args.code_context}\n\`\`\``);
    if (ctx.text) promptParts.push(`从磁盘直接加载的参考文件：\n\n${ctx.text}`);

    const directWriteMode = Boolean(args.output_path);
    const systemPrompt = directWriteMode
      ? "你是一位资深软件工程师。你的输出将被直接写入目标源码/文档文件：请只输出完整、可直接保存的文件最终内容，不要附加任何开场白、解释段落或总结文字。"
      : "你是一位经验丰富的软件工程师。请直接输出高质量、可维护、符合最佳实践的代码与简洁中文说明，避免冗长客套。";

    const result = await callMiniMax({
      toolName: directWriteMode ? "minimax_code_write" : "minimax_code_task",
      prompt: promptParts.join("\n\n"),
      system: systemPrompt,
      model: args.model,
      maxTokens: args.max_tokens ?? 8192,
      includeThinking: Boolean(args.include_thinking),
      workspace: args.workspace,
      taskPreview: args.language ? `[${args.language}] ${args.task}` : args.task,
      outputPath: args.output_path,
      stripFence: directWriteMode,
      returnFullContent: Boolean(args.return_full_content),
      loadedFiles: ctx.loaded,
      skippedFiles: ctx.skipped,
    });
    return { content: [{ type: "text", text: result.text }], isError: result.isError };
  }

  if (name === "codex_ask") {
    if (!args.prompt || typeof args.prompt !== "string") {
      return { content: [{ type: "text", text: "Missing required string parameter: prompt" }], isError: true };
    }
    const res = await executeCodex({
      mode: "exec",
      cwd: args.cwd || process.cwd(),
      sandbox: "read-only",
      model: args.model || "",
      prompt: args.prompt,
      skipGitCheck: args.skip_git_repo_check !== undefined ? Boolean(args.skip_git_repo_check) : true,
      summary: args.summary || args.prompt,
      toolTag: "codex_ask",
    });
    return formatCodexToolResponse(res);
  }

  if (name === "codex_review") {
    if (!args.cwd || typeof args.cwd !== "string") {
      return { content: [{ type: "text", text: "Missing required string parameter: cwd" }], isError: true };
    }
    const res = await executeCodex({
      mode: "review",
      cwd: args.cwd,
      sandbox: "read-only",
      model: args.model || "",
      uncommitted: Boolean(args.uncommitted),
      base: args.base || "",
      commit: args.commit || "",
      prompt: args.prompt || "",
      title: args.title || "",
      summary: args.summary || "",
      toolTag: "codex_review",
    });
    return formatCodexToolResponse(res);
  }

  if (name === "codex_implement") {
    if (!args.task || typeof args.task !== "string" || !args.cwd || typeof args.cwd !== "string") {
      return {
        content: [{ type: "text", text: "Missing required string parameters: task and cwd" }],
        isError: true,
      };
    }
    const res = await executeCodex({
      mode: "exec",
      cwd: args.cwd,
      sandbox: "workspace-write",
      approveForMe: true,
      model: args.model || "",
      prompt: args.task,
      skipGitCheck: Boolean(args.skip_git_repo_check),
      summary: args.summary || args.task,
      toolTag: "codex_implement",
    });
    return formatCodexToolResponse(res);
  }

  return { content: [{ type: "text", text: `Unknown tool: ${name}` }], isError: true };
}

function sendMessage(msg) {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}
function makeResult(id, result) {
  return { jsonrpc: "2.0", id, result };
}
function makeError(id, code, message) {
  return { jsonrpc: "2.0", id, error: { code, message } };
}

async function handleMessage(msg) {
  if (!msg || typeof msg !== "object" || Array.isArray(msg)) {
    return makeError(null, -32600, "Invalid Request");
  }
  const { id, method, params } = msg;
  const isNotification = id === undefined || id === null;

  try {
    switch (method) {
      case "initialize": {
        return makeResult(id, {
          protocolVersion: params?.protocolVersion || "2024-11-05",
          capabilities: { tools: {} },
          serverInfo: SERVER_INFO,
        });
      }
      case "notifications/initialized":
      case "notifications/cancelled":
      case "notifications/roots/list_changed":
        return null;
      case "ping":
        return isNotification ? null : makeResult(id, {});
      case "tools/list":
        return makeResult(id, { tools: TOOLS });
      case "tools/call": {
        const res = await handleToolCall(params?.name, params?.arguments);
        return makeResult(id, res);
      }
      case "resources/list":
        return makeResult(id, { resources: [] });
      case "prompts/list":
        return makeResult(id, { prompts: [] });
      default:
        return isNotification ? null : makeError(id, -32601, `Method not found: ${method}`);
    }
  } catch (err) {
    process.stderr.write(`[minimax-coding-plan] Internal error: ${err?.stack || err}\n`);
    return isNotification ? null : makeError(id, -32603, err?.message || "Internal server error");
  }
}

let pending = 0;
let stdinClosed = false;
function maybeExit() {
  if (stdinClosed && pending === 0) process.exit(0);
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let parsed;
  try {
    parsed = JSON.parse(trimmed);
  } catch (err) {
    process.stderr.write(`[minimax-coding-plan] Invalid JSON received: ${err.message}\n`);
    sendMessage(makeError(null, -32700, "Parse error"));
    return;
  }

  pending += 1;
  const work = Array.isArray(parsed)
    ? parsed.length === 0
      ? Promise.resolve(sendMessage(makeError(null, -32600, "Invalid Request")))
      : Promise.all(parsed.map((item) => handleMessage(item))).then((results) => {
          const replies = results.filter((r) => r !== null);
          if (replies.length > 0) sendMessage(replies);
        })
    : handleMessage(parsed).then((reply) => {
        if (reply !== null) sendMessage(reply);
      });

  work.finally(() => {
    pending -= 1;
    maybeExit();
  });
});
rl.on("close", () => {
  stdinClosed = true;
  maybeExit();
});
