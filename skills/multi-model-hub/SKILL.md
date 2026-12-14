---
name: multi-model-hub
description: >-
  Unified multi-platform AI model orchestration and usage analytics skill. Use
  proactively on coding, debugging, refactoring, review, doc writing, and log
  analysis tasks to conserve Google AI Pro quota by offloading to: (1) MiniMax
  Coding Plan MCP with direct file pass-through (`context_files` &
  `output_path`); (2) OpenAI Codex CLI (ChatGPT Plus) via native MCP tools
  (`codex_implement`, `codex_ask`, `codex_review`); (3) unified usage reports
  and the local HTML dashboard; or (4) bootstrapping this setup on a new
  machine.
---

# Multi-Model Hub v2（高强度分流 + 文件直通 + 原生 Codex MCP）

本 Skill 将 **Google AI Pro（Antigravity 架构与调度主控）** + **ChatGPT Plus（Codex CLI 二号开发与审查）** + **MiniMax Coding Plan（文件直通代码与长文本工厂）** 与 **统一用量看板** 打包为跨平台自包含技能包。

> 所有脚本位于 `./scripts/`，零外部依赖，兼容 Windows / macOS / Linux，不含任何个人密钥或日志。

---

## 一、真·省额度三原则（避免“伪分流”）

1. **MiniMax 必须尽量走“文件直通”（`context_files` + `output_path`）**：
   - 把参考文件路径塞进 `context_files`，目标写入路径塞进 `output_path`。
   - MCP Server 直接从磁盘读取上下文、把 MiniMax 生成的完整代码剥离围栏后直接写盘，只返回紧凑的写入回执和首尾预览给主控——**彻底避免 Gemini 既当搬运工又重抄一遍输出！**
2. **解放 Codex 成为“独立干重活的二号主力开发”**：
   - 通过原生 MCP 工具 **`codex_implement`**（免终端沙箱拦截、自动走官方 `codex exec -s workspace-write --approve-for-me`），把多文件功能实现、重构、Bug 定位修复与自测整包交给 ChatGPT Plus 额度池完成；主控只在结束后验收 `git diff` 与测试结果。
3. **Antigravity 主控聚焦“轻决策 + 强验收 + 独占能力”**：
   - 仅保留需求拆解、小改动（< 25 行）、多模型验收，以及 Antigravity 独占能力（内置浏览器、图像生成、图片/视频多模态）。
   - *省额度实操建议*：当主要代码由 Codex / MiniMax 执行时，日常可将 Antigravity 主模型切换为 **Gemini 4 Hydrogen** 或 **Gemini 4 Neon (Low/Medium)**，仅在超大架构决策时调高思考档位或切至独立配额池的 **Claude 5.5**。

---

## 二、MCP 工具全览（`minimax-coding-plan` v2.0）

所有工具均通过全局 MCP Server 直接调用，**免终端沙箱拦截**，且 100% 自动写入统一账本并刷新看板：

### A. MiniMax Coding Plan（高吞吐生成 & 长文件直读）
- **`minimax_code_task`**：
  - 适用：新文件、CRUD/脚手架、单元测试、DTO/Schema、脚本、局部重构、大段文档（预计 > 40 行）。
  - **推荐调用范式**：传入 `task`、`language`、`context_files: [...]`、`output_path: "..."`，主控收到写入回执后按需微调或跑测试。
- **`minimax_ask`**：
  - 适用：大日志/大文档/多文件初筛摘要（传入 `context_files` 避免撑爆 Gemini 上下文）、文档翻译、通用问答；支持 `output_path` 直写文档。
  - 模型：`MiniMax-M4`（默认）或 `MiniMax-M3.1-Flash`（更轻快）。

### B. OpenAI Codex CLI（ChatGPT Plus 独立开发 & 审查）
- **`codex_implement`**：
  - 适用：独立功能模块开发、多文件重构、疑难 Bug 定位与修复（预计需 ≥ 3 轮探索/修改/跑测试）。
  - 传入 `cwd` 与清晰的 `task`（包含目标范围与验证命令），返回执行总结与 `git status --short` 变更清单。
- **`codex_review`**：
  - 适用：独立 Code Review。传入 `cwd`，并按需三选一：`uncommitted: true`、`base: "main"` 或 `commit: "<sha>"`（或省略范围参数、改传自定义 `prompt`）。
- **`codex_ask`**：
  - 适用：只读架构第二意见、算法推导、疑难根因分析。传入 `prompt` 与可选 `cwd`。

### C. 状态与统计
- **`minimax_status`**：同时检查 MiniMax 与 Codex CLI 的安装、默认模型、凭证就绪状态及日志/看板路径。
- **`usage_report`**：按 `today` / `7d` / `30d` / `all` 与 `all` / `minimax` / `codex` 输出调用统计、成功率、Token 消耗与最近明细。

---

## 三、命令行兜底方式（未挂载 MCP 时可用）

- **Codex CLI 包装脚本**：
  ```bash
  node "<SKILL_DIR>/scripts/run-codex.mjs" --mode review --cwd "<工作区>" --uncommitted
  node "<SKILL_DIR>/scripts/run-codex.mjs" --cwd "<工作区>" --sandbox read-only --prompt-file "<文件>"
  ```
- **终端查看统计 & 打开看板**：
  ```bash
  node "<SKILL_DIR>/scripts/tracker.mjs" report 7d
  node "<SKILL_DIR>/scripts/open-dashboard.mjs"
  ```

---

## 四、新机器一键初始化（移植落地）

```bash
# 国内版 MiniMax（默认 https://api.minimaxi.com/anthropic）
node "<SKILL_DIR>/scripts/setup.mjs" --region cn

# 国际版 MiniMax（https://api.minimax.io/anthropic）
node "<SKILL_DIR>/scripts/setup.mjs" --region global
```

随后完成本机授权：`npm install -g @openai/codex` → `codex login`，并在 `~/.gemini/config/mcp_config.json` 中填入 MiniMax Coding Plan 密钥（`sk-cp-...`），刷新 MCP Servers 即可。
