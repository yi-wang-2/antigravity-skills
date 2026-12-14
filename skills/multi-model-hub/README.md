# Multi-Model Hub v2 — Antigravity 多平台硬分流调度与用量看板 Skill

将 **Google AI Pro（Antigravity 主控）**、**ChatGPT Plus（官方 Codex CLI）** 与 **MiniMax Coding Plan（MCP Server）** 深度整合为一个可移植 Skill，核心目标：**最大化利用 Codex 与 MiniMax 配额，把稀缺的 Google AI Pro 5 小时额度消耗压到最低**。

## v2 核心优化亮点

1. **MiniMax 文件直通（Pass-by-Path）**：`minimax_ask` / `minimax_code_task` 原生支持 `context_files`（直读磁盘）与 `output_path`（直写磁盘并自动剥离代码围栏），避免主模型当“Token 搬运工”。
2. **Codex 原生 MCP 化（免沙箱摩擦 + 解放写码能力）**：同一个本地 MCP Server 直接暴露 `codex_implement`（独立多文件开发/重构/排障）、`codex_review`（独立审查）、`codex_ask`（只读第二视角），全部调用官方未篡改 Codex CLI 并统一入账。
3. **带硬阈值与未分流自证的全局规则**：`setup.mjs` 自动写入全局规则，明确 >40 行生成走 MiniMax、>300 行日志/文档走 MiniMax 直读、多文件独立开发走 `codex_implement`，且工程任务未分流时需在回执中自证原因。

## 目录结构（纯代码，不含密钥与个人日志）

```text
multi-model-hub/
├── SKILL.md                    # Antigravity Skill 主指令
├── README.md                   # 本移植与使用说明
└── scripts/
    ├── setup.mjs               # 新机器一键初始化脚本（自动合并 mcp_config.json 与硬分流规则）
    ├── minimax-mcp.mjs         # 零依赖多模型 MCP Server（MiniMax 文件直通 + Codex 原生工具 + usage_report）
    ├── run-codex.mjs           # 跨平台官方 Codex CLI 执行引擎与 CLI 包装器
    ├── tracker.mjs             # 统一 JSONL 记账与离线 HTML 看板生成器
    └── open-dashboard.mjs      # 跨平台一键刷新并打开看板
```

## 移植到其他机器（3 步完成）

### 第 1 步：复制或克隆到全局 Skills 目录
- **Windows**：`%USERPROFILE%\.gemini\config\skills\multi-model-hub`
- **macOS / Linux**：`~/.gemini/config/skills/multi-model-hub`

### 第 2 步：运行一键初始化脚本

```bash
# 国内版 MiniMax（minimaxi.com，默认）
node scripts/setup.mjs --region cn

# 国际版 MiniMax（minimax.io）
node scripts/setup.mjs --region global
```

### 第 3 步：完成本机个人账号授权
1. **GPT Plus（Codex CLI）**：`npm install -g @openai/codex` → `codex login`
2. **MiniMax Coding Plan**：在 `~/.gemini/config/mcp_config.json` 中填入 Coding Plan 密钥（`sk-cp-...`），然后刷新 Antigravity MCP Servers（或重启桌面端）并新开对话。

## 搭配建议（进一步压低 Gemini 额度消耗）

当主要编码与长文工作已分流给 Codex 与 MiniMax 时，日常可将 Antigravity 模型选择器调整为 **Gemini 4 Hydrogen** 或 **Gemini 4 Neon (Low/Medium)**；仅在超大架构设计时开启 `High`，或切换至独立配额池的 **Claude 5.5**。
