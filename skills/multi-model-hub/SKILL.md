---
name: multi-model-hub
description: >-
  Unified multi-platform AI model orchestration and usage analytics skill. Use
  when the user wants to: (1) offload boilerplate, unit tests, docs,
  translations, or repetitive coding tasks to MiniMax Coding Plan via the
  minimax-coding-plan MCP server to save Google AI Pro quota; (2) consult GPT /
  ChatGPT Plus / OpenAI Codex CLI for a second opinion, independent code review,
  or algorithm cross-check; (3) view usage statistics, token consumption, or the
  local HTML dashboard across MiniMax and Codex; or (4) bootstrap this setup on
  a new machine.
---

# Multi-Model Hub（多平台模型协同与用量看板）

本 Skill 将 **Google AI Pro（Antigravity 主控）** + **GPT Plus（官方 Codex CLI）** + **MiniMax Coding Plan（本地零依赖 MCP Server）** 与 **统一用量记账看板** 打包为一个可跨机器直接移植的自包含技能包。

> 所有脚本均位于本 Skill 目录的 `./scripts/` 下，零外部依赖，兼容 Windows / macOS / Linux，且不包含任何个人密钥或日志数据。

---

## 一、核心分工策略

1. **Antigravity 主代理（Google AI Pro：Gemini 4 / Claude 5.5）**：负责全局架构理解、复杂多文件调度、最终质量把关与文件落盘。
2. **MiniMax Coding Plan（`minimax-coding-plan` MCP）**：负责高性价比、高吞吐的编程与文本分流任务（CRUD 样板、单元测试草稿、注释/README 撰写、文档翻译、局部重构草案），帮 Pro 节省 5 小时配额。
3. **OpenAI Codex CLI（ChatGPT Plus）**：负责独立 Code Review、方案挑刺、复杂算法复核与第二视角排查（全部走官方未篡改 CLI，安全合规）。

---

## 二、调用 MiniMax Coding Plan（MCP 工具）

直接调用已注册的 `minimax-coding-plan` MCP 工具（每次调用均自动写入统一账本并刷新看板）：

- **`minimax_code_task`**：传入 `task`、`language`、可选 `code_context` 与 `workspace`，生成代码/单测/重构草稿。
- **`minimax_ask`**：通用技术问答、文档撰写或翻译，可指定 `model`（默认 `MiniMax-M4`，更轻快可用 `MiniMax-M3.1-Flash`）。
- **`minimax_status`**：检查当前接口地址、默认模型、Key 配置状态以及账本/看板路径。
- **`usage_report`**：按 `today` / `7d` / `30d` / `all` 与 `all` / `minimax` / `codex` 汇总调用次数、Token 消耗与最近明细。

若提示 `MINIMAX_API_KEY` 未配置，引导用户编辑 `~/.gemini/config/mcp_config.json` 填入 MiniMax Coding Plan 专用密钥（`sk-cp-...`）并重载 MCP Servers。

---

## 三、调用 OpenAI Codex CLI（GPT Plus 第二视角）

**务必通过本 Skill 的包装脚本 [run-codex.mjs](./scripts/run-codex.mjs) 调用**，以确保 UTF-8 编码正确、精确解析 `--json` 中的 Token 用量并自动记入同一份账本与看板。

> 注意：Codex 需要访问本机 `~/.codex/` 凭证和 OpenAI 网络；在沙箱中若遇权限或网络拦截，请申请非沙箱执行。若提示未登录，请提醒用户在本机终端运行 `codex login` 完成 ChatGPT Plus 登录。

### 1. 仓库独立代码审查（只读，推荐）

```bash
# 审查当前未提交改动（默认 --uncommitted）
node <SKILL_DIR>/scripts/run-codex.mjs --mode review --cwd "<工作区路径>" --uncommitted --summary "独立代码审查"

# 对比指定基准分支（如 main）
node <SKILL_DIR>/scripts/run-codex.mjs --mode review --cwd "<工作区路径>" --base main --summary "分支改动审查"

# 审查指定提交（注意：--uncommitted / --base / --commit 与自定义 prompt 互斥；如需自定义审查要求请去掉范围参数或改用 --mode exec）
node <SKILL_DIR>/scripts/run-codex.mjs --mode review --cwd "<工作区路径>" --commit <sha> --summary "单次提交审查"
```

### 2. 第二意见 / 方案挑刺 / 疑难分析（只读，不改文件）

将提示词写入临时 UTF-8 文件（避免终端转义问题），再通过 `--prompt-file` 传入：

- **Windows PowerShell 5.1**：
  ```powershell
  $pf = Join-Path $env:TEMP "codex-prompt.txt"
  @"
  请独立审查以下方案/代码，重点指出逻辑漏洞、边界条件与风险（简体中文）：
  <上下文或文件路径>
  "@ | Set-Content -Path $pf -Encoding UTF8
  node "<SKILL_DIR>\scripts\run-codex.mjs" --cwd "<工作区路径>" --sandbox read-only --skip-git-repo-check --prompt-file $pf --summary "<简短任务摘要>"
  ```
- **macOS / Linux**：
  ```bash
  cat <<'EOF' > /tmp/codex-prompt.txt
  请独立审查以下方案/代码，重点指出逻辑漏洞、边界条件与风险（简体中文）：
  <上下文或文件路径>
  EOF
  node "<SKILL_DIR>/scripts/run-codex.mjs" --cwd "<工作区路径>" --sandbox read-only --skip-git-repo-check --prompt-file /tmp/codex-prompt.txt --summary "<简短任务摘要>"
  ```

### 3. 明确委托 Codex 改代码（仅当用户明确要求时）

将 `--sandbox` 改为 `workspace-write` 并加上 `--approve-for-me`，完成后由 Antigravity 核对 `git diff` 并运行测试。

---

## 四、用量统计与可视化看板

- **对话内快速查看**：优先调用 MCP 工具 `usage_report`；若当前会话尚未挂载 MCP，可直接执行：
  ```bash
  node "<SKILL_DIR>/scripts/tracker.mjs" report 7d
  ```
- **刷新并打开图形看板**：
  ```bash
  node "<SKILL_DIR>/scripts/open-dashboard.mjs"
  ```
- **默认数据目录**（与 Skill 本体隔离，同步 Skill 时不会带走隐私日志）：
  `~/.gemini/antigravity/scratch/multi-model-hub/`（内含 `usage-log.jsonl` 与 `dashboard.html`；可通过环境变量 `MULTI_MODEL_DATA_DIR` 自定义）。

---

## 五、新机器一键初始化（移植落地）

当用户把本 Skill 文件夹复制到另一台电脑的 `~/.gemini/config/skills/multi-model-hub/` 后，执行 [setup.mjs](./scripts/setup.mjs) 即可自动适配新机器的 Node 路径、用户目录、MCP 配置与全局回执规则：

```bash
# 国内版 MiniMax（默认 https://api.minimaxi.com/anthropic）
node "<SKILL_DIR>/scripts/setup.mjs" --region cn

# 国际版 MiniMax（https://api.minimax.io/anthropic）
node "<SKILL_DIR>/scripts/setup.mjs" --region global
```

随后按脚本提示完成：
1. 若未安装 Codex CLI：`npm install -g @openai/codex`，并运行 `codex login` 登录 ChatGPT Plus；
2. 在 `~/.gemini/config/mcp_config.json` 中填入 MiniMax Coding Plan 专用密钥（`sk-cp-...`）；
3. 在 Antigravity 中刷新 MCP Servers（或重启桌面端）并新开对话即可。
