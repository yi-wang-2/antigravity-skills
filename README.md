# Antigravity Skills

个人维护的 **Google Antigravity** 可移植 Skills 集合，零外部依赖、支持 Windows / macOS / Linux，便于在多台设备间快速同步与部署。

## 已收录 Skills

| Skill 名称 | 目录 | 简介 |
| :--- | :--- | :--- |
| **multi-model-hub** | [`skills/multi-model-hub`](./skills/multi-model-hub) | v2.0 多平台硬分流调度：整合 **Google AI Pro（Antigravity）** + **ChatGPT Plus（原生 Codex MCP：`codex_implement / codex_review / codex_ask`）** + **MiniMax Coding Plan（文件直通 `context_files / output_path`）**，自带统一 JSONL 用量账本与离线可视化 HTML 看板。 |
| **gpu-orchestrator** | [`skills/gpu-orchestrator`](./skills/gpu-orchestrator) | 跨项目调度分散在云端（如智星云）与内网的 PyTorch GPU 算力池：提交/监控实验、免 SSH 查看实时日志、一行命令内网并网及瘦身 Checkpoint 规范（零密钥薄 Skill）。 |

---

## 新机器快速部署（3 步）

### 前置要求
- 已安装 **Node.js 18+** 与 **Git**
- 已安装 **Antigravity 桌面端** 或 **`agy` CLI**

### 1. 克隆仓库并同步到本机全局 Skills 目录

```bash
git clone https://github.com/yi-wang-2/antigravity-skills.git
cd antigravity-skills
node sync-to-local.mjs
```

> `sync-to-local.mjs` 会自动将本仓库 `skills/` 下的所有 Skill 复制到本机 `~/.gemini/config/skills/`（Windows 为 `%USERPROFILE%\.gemini\config\skills\`）。

### 2. 初始化 `multi-model-hub`（配置 MCP 与全局回执规则）

```bash
# 国内版 MiniMax Coding Plan（minimaxi.com）
node ~/.gemini/config/skills/multi-model-hub/scripts/setup.mjs --region cn

# 国际版 MiniMax Coding Plan（minimax.io）
node ~/.gemini/config/skills/multi-model-hub/scripts/setup.mjs --region global
```

### 3. 完成本机个人账号授权（密钥仅存本机，不进仓库）

1. **GPT Plus（Codex CLI）**：
   ```bash
   npm install -g @openai/codex
   codex login
   ```
2. **MiniMax Coding Plan**：
   编辑 `~/.gemini/config/mcp_config.json`，将 `MINIMAX_API_KEY` 替换为 Coding Plan 专用密钥（`sk-cp-...`），然后在 Antigravity 中刷新 MCP Servers（或重启桌面端）即可。

---

## 双向同步维护指南

- **将本仓库最新 Skill 覆盖同步到本机 Antigravity**：
  ```bash
  node sync-to-local.mjs
  ```
- **将本机修改过的 Skill 拉回本仓库准备提交 GitHub**：
  ```bash
  node sync-to-local.mjs --pull
  git status
  ```

---

## 安全与隐私说明

- 本仓库**不包含任何 API Key、登录凭证或个人调用日志**。
- 所有密钥仅保存在本地 `~/.gemini/config/mcp_config.json` 与 `~/.codex/`；用量账本与可视化看板默认保存在 `~/.gemini/antigravity/scratch/multi-model-hub/`。
