#!/usr/bin/env node
/**
 * Portable Zero-Dependency MCP Server (stdio) for MiniMax Coding Plan
 * + Unified Multi-Model Usage Reporting (MiniMax + Codex)
 */

import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import {
  appendUsageRecord,
  buildUsageReportText,
  generateDashboard,
  getDashboardPath,
  getLogPath,
} from "./tracker.mjs";

const SERVER_INFO = {
  name: "minimax-coding-plan",
  version: "1.3.0",
};

const DEFAULT_BASE_URL = "https://api.minimaxi.com/anthropic";
const DEFAULT_MODEL = "MiniMax-M4";
const PLACEHOLDER_KEY = "YOUR_MINIMAX_CODING_PLAN_API_KEY";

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

const TOOLS = [
  {
    name: "minimax_status",
    description:
      "Check MiniMax Coding Plan MCP server configuration status (base URL, default model, API key status, usage log and dashboard paths).",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "minimax_ask",
    description:
      "Send a prompt to MiniMax Coding Plan (Anthropic-compatible API) for coding assistance, docs, translation, or general technical questions. Automatically logs usage and refreshes dashboard.",
    inputSchema: {
      type: "object",
      properties: {
        prompt: { type: "string", description: "The user prompt or task instructions for MiniMax." },
        system: { type: "string", description: "Optional system prompt." },
        model: {
          type: "string",
          description: "MiniMax model ID (e.g., MiniMax-M4, MiniMax-M3.1-Flash, MiniMax-M3).",
        },
        max_tokens: { type: "integer", description: "Maximum output tokens (default: 4096)." },
        temperature: {
          type: "number",
          description: "Optional sampling temperature in (0, 1.0].",
        },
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
      "Offload a focused coding task (boilerplate generation, unit tests, refactoring draft, code explanation, or docstrings) to MiniMax Coding Plan. Automatically logs usage and refreshes dashboard.",
    inputSchema: {
      type: "object",
      properties: {
        task: { type: "string", description: "Clear description of the coding task to perform." },
        language: { type: "string", description: "Programming language or framework." },
        code_context: { type: "string", description: "Relevant existing code snippets or context." },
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
    const parts = [];
    for (const block of blocks) {
      if (block.type === "thinking" && includeThinking && block.thinking) {
        parts.push(`<thinking>\n${block.thinking}\n</thinking>`);
      } else if (block.type === "text" && block.text) {
        parts.push(block.text);
      }
    }

    let outputText = parts.join("\n\n");
    if (!outputText) {
      if (data?.stop_reason === "max_tokens") {
        outputText = "(MiniMax 在思考阶段已耗尽本次 max_tokens 预算，请调大 max_tokens 后重试。)";
      } else {
        outputText = rawText || "(MiniMax returned empty content)";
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
      task_preview: taskPreview || prompt,
    });

    const usageFooter = `\n\n---\n[MiniMax | model: ${resolvedModel} | input_tokens: ${inputTokens}, output_tokens: ${outputTokens}, duration: ${(durationMs / 1000).toFixed(2)}s | 已记账]`;
    return { isError: false, text: `${outputText}${usageFooter}` };
  } catch (err) {
    const durationMs = Date.now() - startedAt;
    const message =
      err?.name === "AbortError"
        ? `MiniMax API 请求超时 (${cfg.timeoutMs}ms)`
        : `MiniMax API 网络异常: ${err?.message || String(err)}`;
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

async function handleToolCall(name, args = {}) {
  if (name === "minimax_status") {
    const cfg = getConfig();
    const lines = [
      `Server: ${SERVER_INFO.name} v${SERVER_INFO.version}`,
      `Base URL: ${cfg.baseUrl}`,
      `Endpoint: ${resolveMessagesEndpoint(cfg.baseUrl)}`,
      `Default Model: ${cfg.defaultModel}`,
      `API Key: ${maskKey(cfg.apiKey)}`,
      `Ready: ${isKeyConfigured(cfg.apiKey) ? "YES" : "NO (请在 mcp_config.json 中填写 MINIMAX_API_KEY)"}`,
      `Usage Log: ${getLogPath()}`,
      `Dashboard: ${getDashboardPath()}`,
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
    const result = await callMiniMax({
      toolName: "minimax_ask",
      prompt: args.prompt,
      system: args.system,
      model: args.model,
      maxTokens: args.max_tokens ?? 4096,
      temperature: args.temperature,
      includeThinking: Boolean(args.include_thinking),
      workspace: args.workspace,
      taskPreview: args.prompt,
    });
    return { content: [{ type: "text", text: result.text }], isError: result.isError };
  }

  if (name === "minimax_code_task") {
    if (!args.task || typeof args.task !== "string") {
      return { content: [{ type: "text", text: "Missing required string parameter: task" }], isError: true };
    }
    const promptParts = [];
    if (args.language) promptParts.push(`语言/技术栈：${args.language}`);
    promptParts.push(`任务要求：\n${args.task}`);
    if (args.constraints) promptParts.push(`规范与约束：\n${args.constraints}`);
    if (args.code_context) promptParts.push(`参考代码上下文：\n\`\`\`\n${args.code_context}\n\`\`\``);
    const result = await callMiniMax({
      toolName: "minimax_code_task",
      prompt: promptParts.join("\n\n"),
      system:
        "你是一位经验丰富的软件工程师。请直接输出高质量、可维护、符合最佳实践的代码与简洁中文说明，避免冗长客套。",
      model: args.model,
      maxTokens: args.max_tokens ?? 8192,
      includeThinking: Boolean(args.include_thinking),
      workspace: args.workspace,
      taskPreview: args.language ? `[${args.language}] ${args.task}` : args.task,
    });
    return { content: [{ type: "text", text: result.text }], isError: result.isError };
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
