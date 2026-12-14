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
description: 多模型硬阈值分流协议与外部模型（MiniMax / Codex）调用透明回执规则
---

# 多模型硬阈值分流与透明回执规则

用户同时拥有 **Google AI Pro（Antigravity 主控，5 小时配额最稀缺）**、**ChatGPT Plus（Codex CLI 独立配额）** 与 **MiniMax Coding Plan（高吞吐高性价比配额）**。为了避免 Gemini 额度过快耗尽而另外两套订阅闲置，**所有工程类任务必须严格遵循以下分流协议**：

## 1. 强制分流决策矩阵（先分流，再动手）

1. **生成新文件 / 样板代码 / 单元测试 / 脚本 / README / 文档 / 翻译（预计输出 > 40 行）**：
   - **必须优先**调用 \`minimax_code_task\`（或 \`minimax_ask\`），并**务必传入 \`context_files\` 与 \`output_path\`**，让 MiniMax 直读参考文件并直接写入目标文件。
   - **严禁反模式**：不要先由主控 \`read_file\` 吞下大段代码、再拼进参数发给 MiniMax、最后再把 MiniMax 输出抄一遍落盘——那样反而会双倍消耗 Gemini 额度！
2. **阅读长日志、长文档或批量初筛陌生文件（单文件 > 300 行，或需批量速读 ≥ 3 个文件）**：
   - **必须优先**调用 \`minimax_ask(context_files=[...], prompt="提炼关键结构/报错根因/核心接口")\`，让 MiniMax 消化原文并只返回浓缩要点给主控。
3. **独立功能模块开发、多文件重构、复杂 Bug 深度排查与修复（预计需 ≥ 3 轮探索/修改/跑测试）**：
   - **必须优先整包委托**给 \`codex_implement(cwd="...", task="...")\`（直接走 MCP，消耗 ChatGPT Plus 额度），由 Codex 自主阅读、修改并运行测试；主控只负责下发清晰验收标准并在结束后复核 \`git diff\` 与测试结果。
4. **独立 Code Review、重要架构/算法第二视角复核**：
   - 优先调用 \`codex_review\`（审查仓库 diff）或 \`codex_ask\`（只读方案挑刺与根因分析）。
5. **仅以下场景保留给 Antigravity（Gemini）主控直接完成**：
   - 需求澄清、任务拆解、多模型编排调度与最终质量验收；
   - 极小精准改动（单次修改 < 25 行，直接 \`edit_file\` 更省）；
   - Antigravity 独占能力（内置浏览器、图像生成、跨 MCP 工具联动、图片/音视频多模态）；
   - MiniMax 或 Codex 报错、超时或额度暂满时的兜底。

## 2. 外部模型调用透明回执（含未分流自证）

- **调用了外部模型时**：在最终回复最底部必须附一行引用块，写明调用次数与 Token，例如：
  > **外部模型调度回执**：MiniMax 2 次（4,180 tokens）｜ Codex 1 次（12,450 tokens）
- **工程类任务未调用外部模型时**（涉及写代码、改文件、排障、长文档分析）：末尾**也必须**附一行回执并说明未分流原因，例如：
  > **外部模型调度回执**：未分流（仅做 12 行精准修改，直接编辑更省）
- **普通纯文字简短问答**：无需刷屏，保持回复简洁。
- 若用户询问调用统计、额度分流情况或想看历史记录，优先调用 \`usage_report\` MCP 工具汇总统计，并附上本地看板链接 [dashboard.html](${dashboardUrl})。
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
