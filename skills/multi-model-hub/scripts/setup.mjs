#!/usr/bin/env node
/**
 * One-command portable bootstrapper for the `multi-model-hub` Antigravity Skill.
 * Safely configures ~/.gemini/config/mcp_config.json and global receipt rule
 * on any Windows, macOS, or Linux machine without leaking or overwriting keys.
 *
 * Usage:
 *   node scripts/setup.mjs [--region cn|global] [--model MiniMax-M4] [--key sk-cp-...]
 */

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { generateDashboard, getDashboardPath, getLogPath, toFileUrl } from "./tracker.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PLACEHOLDER_KEY = "YOUR_MINIMAX_CODING_PLAN_API_KEY";

function parseArgs(argv) {
  const opts = {
    region: "",
    model: "",
    key: "",
    skipRule: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--region" && argv[i + 1]) opts.region = argv[++i].toLowerCase();
    else if (a === "--model" && argv[i + 1]) opts.model = argv[++i];
    else if (a === "--key" && argv[i + 1]) opts.key = argv[++i];
    else if (a === "--skip-rule") opts.skipRule = true;
  }
  return opts;
}

function isRealKey(k) {
  return Boolean(k && k !== PLACEHOLDER_KEY && !String(k).includes("YOUR_MINIMAX"));
}

function checkCodexInstalled() {
  const res =
    process.platform === "win32"
      ? spawnSync("cmd.exe", ["/d", "/c", "codex.cmd", "--version"], { encoding: "utf8" })
      : spawnSync("codex", ["--version"], { encoding: "utf8" });
  if (res.status === 0) {
    const ver = (res.stdout || "").trim().split(/\r?\n/).pop();
    return { installed: true, version: ver || "unknown" };
  }
  return { installed: false, version: "" };
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const homeDir = os.homedir();
  const configDir = path.join(homeDir, ".gemini", "config");
  const mcpConfigPath = path.join(configDir, "mcp_config.json");
  const rulesDir = path.join(configDir, "rules");
  const receiptRulePath = path.join(rulesDir, "external-model-receipt.md");
  const mcpScriptPath = path.join(__dirname, "minimax-mcp.mjs");

  fs.mkdirSync(configDir, { recursive: true });

  // 1. Safely load & merge mcp_config.json (preserve existing servers and existing API key)
  let mcpCfg = { mcpServers: {} };
  if (fs.existsSync(mcpConfigPath)) {
    const raw = fs.readFileSync(mcpConfigPath, "utf8").trim();
    if (raw) {
      try {
        mcpCfg = JSON.parse(raw);
      } catch (err) {
        process.stderr.write(`[setup] Existing mcp_config.json is invalid JSON: ${err.message}\n`);
        process.exit(1);
      }
    }
  }
  if (!mcpCfg.mcpServers || typeof mcpCfg.mcpServers !== "object") {
    mcpCfg.mcpServers = {};
  }

  const prevEnv = mcpCfg.mcpServers["minimax-coding-plan"]?.env || {};
  let baseUrl = prevEnv.MINIMAX_BASE_URL || "https://api.minimaxi.com/anthropic";
  if (opts.region === "cn") baseUrl = "https://api.minimaxi.com/anthropic";
  else if (opts.region === "global") baseUrl = "https://api.minimax.io/anthropic";

  const model = opts.model || prevEnv.MINIMAX_MODEL || "MiniMax-M4";
  const apiKey = opts.key || (isRealKey(prevEnv.MINIMAX_API_KEY) ? prevEnv.MINIMAX_API_KEY : PLACEHOLDER_KEY);

  mcpCfg.mcpServers["minimax-coding-plan"] = {
    command: process.execPath,
    args: [mcpScriptPath],
    env: {
      MINIMAX_BASE_URL: baseUrl,
      MINIMAX_MODEL: model,
      MINIMAX_API_KEY: apiKey,
    },
  };

  fs.writeFileSync(mcpConfigPath, `${JSON.stringify(mcpCfg, null, 2)}\n`, "utf8");

  // 2. Write / refresh global receipt rule with this machine's dashboard path
  const dashboardPath = generateDashboard();
  const dashboardUrl = toFileUrl(dashboardPath);

  if (!opts.skipRule) {
    fs.mkdirSync(rulesDir, { recursive: true });
    const ruleContent = `---
trigger: always_on
description: 多模型主动分流策略与外部模型（MiniMax / Codex）调用透明回执规则
---

# 多模型分流与透明回执规则

## 1. 主动分流策略（节省 Google AI Pro 额度）

- **Antigravity 主控大脑**：负责需求澄清、任务拆解、复杂架构推理、多文件整合与最终质量把关。
- **MiniMax MCP（\`minimax_code_task\` / \`minimax_ask\`）**：优先承接高 Token、低复杂度的“体力活”——样板代码脚手架、单元测试草稿、类型/DTO 定义、批量注释与 README 文档、长日志/大段文本初筛与翻译。回收结果由你快速复核后再落盘；简单几行问答不必强行绕道。
- **OpenAI Codex CLI（\`multi-model-hub\` 技能的 \`run-codex.mjs\`）**：用于独立 Code Review、重要架构/方案交叉复核，或久攻不下的疑难 Bug 第二视角排查（默认 \`read-only\` 只读模式）。

## 2. 外部模型调用透明回执

- 若本次对话回合调用了 **MiniMax（\`minimax-coding-plan\` MCP）** 或 **OpenAI Codex CLI（\`run-codex.mjs\` / \`codex exec\`）**，请在最终回复的最底部用一行引用块注明调用明细，例如：
  > **外部模型调度回执**：MiniMax 1 次（1,240 tokens）｜ Codex 1 次（5,320 tokens）
- 若用户明确询问调用统计、额度分流情况或想看历史记录，优先调用 \`usage_report\` MCP 工具汇总统计，并附上本地看板链接 [dashboard.html](${dashboardUrl})。
- 若本次回合仅为普通问答且未调用任何外部模型，无需额外刷屏，保持回复简洁。
`;
    fs.writeFileSync(receiptRulePath, ruleContent, "utf8");
  }

  // 3. Check Codex CLI presence & login file
  const codexCheck = checkCodexInstalled();
  const codexAuthExists = fs.existsSync(path.join(homeDir, ".codex", "auth.json"));

  const report = [
    "=== multi-model-hub 初始化完成 ===",
    `Node 路径      : ${process.execPath}`,
    `MCP 脚本路径   : ${mcpScriptPath}`,
    `MCP 配置文件   : ${mcpConfigPath}`,
    `MiniMax 接口   : ${baseUrl} (默认模型: ${model})`,
    `MiniMax Key    : ${isRealKey(apiKey) ? "已配置 (已保留现有密钥)" : "待填写 (请编辑 mcp_config.json 填入 sk-cp-... 密钥)"}`,
    `回执全局规则   : ${opts.skipRule ? "已跳过" : receiptRulePath}`,
    `用量账本       : ${getLogPath()}`,
    `可视化看板     : ${dashboardPath}`,
    `Codex CLI      : ${codexCheck.installed ? `已安装 (${codexCheck.version})` : "未安装 (执行 npm install -g @openai/codex)"}`,
    `Codex 登录状态 : ${codexAuthExists ? "检测到本地 auth.json" : "尚未登录 (请执行 codex login)"}`,
    "",
    "下一步：在 Antigravity 中刷新 MCP Servers（或重启桌面端）并新开对话即可使用。",
  ];

  process.stdout.write(`${report.join("\n")}\n`);
}

main();
