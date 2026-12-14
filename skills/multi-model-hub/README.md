# Multi-Model Hub — Antigravity 多平台模型调度与用量看板 Skill

将 **Google AI Pro（Antigravity）**、**ChatGPT Plus（官方 Codex CLI）** 与 **MiniMax Coding Plan（MCP Server）** 统一编排在一个可移植的 Skill 包中，内置零依赖统一记账本与离线可视化 HTML 看板。

## 目录结构（纯代码，不含密钥与个人日志）

```text
multi-model-hub/
├── SKILL.md                    # Antigravity Skill 主指令
├── README.md                   # 本移植与使用说明
└── scripts/
    ├── setup.mjs               # 新机器一键初始化脚本（自动合并 mcp_config.json 与回执规则）
    ├── minimax-mcp.mjs         # 零依赖 MiniMax Coding Plan MCP Server（含 usage_report）
    ├── run-codex.mjs           # 跨平台官方 Codex CLI 记账包装器
    ├── tracker.mjs             # 统一 JSONL 记账与离线 HTML 看板生成器
    └── open-dashboard.mjs      # 跨平台一键刷新并打开看板
```

## 移植到其他机器（3 步完成）

### 前置要求
- 已安装 **Node.js 18+**（推荐 20/22/24）
- 已安装 Antigravity 桌面端或 `agy` CLI

### 第 1 步：复制整个 `multi-model-hub` 文件夹
直接打包复制（或用 Git 同步）到目标机器的全局 Skills 目录：
- **Windows**：`%USERPROFILE%\.gemini\config\skills\multi-model-hub`
- **macOS / Linux**：`~/.gemini/config/skills/multi-model-hub`

### 第 2 步：运行一键初始化脚本
在目标机器终端中进入该目录并运行：

```bash
# 国内版 MiniMax（minimaxi.com，默认）
node scripts/setup.mjs --region cn

# 国际版 MiniMax（minimax.io）
node scripts/setup.mjs --region global
```

脚本会自动完成：
1. 读取本机 Node.js 绝对路径与当前用户目录，**安全合并**写入 `~/.gemini/config/mcp_config.json`（保留已有其他 MCP 配置与已填密钥）；
2. 自动生成全局调用回执规则 `~/.gemini/config/rules/external-model-receipt.md`；
3. 初始化离线可视化看板 `~/.gemini/antigravity/scratch/multi-model-hub/dashboard.html`；
4. 检查本机 Codex CLI 安装与登录状态。

### 第 3 步：完成两项个人账号授权
1. **GPT Plus（Codex CLI）**：
   ```bash
   npm install -g @openai/codex
   codex login
   ```
2. **MiniMax Coding Plan**：
   打开 `~/.gemini/config/mcp_config.json`，将 `MINIMAX_API_KEY` 替换为 Coding Plan 专属密钥（`sk-cp-...`），然后重启 Antigravity 或刷新 MCP Servers 即可。

## 日常常用命令

```bash
# 刷新并在默认浏览器打开图形看板
node scripts/open-dashboard.mjs

# 终端直接查看近 7 天 / 今日 / 全部统计
node scripts/tracker.mjs report 7d
node scripts/tracker.mjs report today
node scripts/tracker.mjs report all

# 查看账本与看板实际文件路径
node scripts/tracker.mjs paths
```

## 隐私与安全说明
- 本 Skill 目录本身**绝不存放 API Key 和调用日志**，可直接提交至个人仓库同步。
- 密钥仅保存在目标机器本地 `~/.gemini/config/mcp_config.json`；Codex 登录态仅由官方 CLI 保存在 `~/.codex/`。
- 用量账本与看板默认保存在 `~/.gemini/antigravity/scratch/multi-model-hub/`（可通过环境变量 `MULTI_MODEL_DATA_DIR` 修改）。
