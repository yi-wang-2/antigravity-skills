#!/usr/bin/env node
/**
 * Portable Unified AI Usage Tracker & Offline HTML Dashboard Generator
 * Zero external dependencies. Works on Windows, macOS, and Linux.
 *
 * Default data directory (kept outside the Skill folder so the Skill can be
 * copied or Git-synced cleanly without leaking personal logs):
 *   ~/.gemini/antigravity/scratch/multi-model-hub/
 * Override via env: MULTI_MODEL_DATA_DIR, USAGE_LOG_PATH, USAGE_DASHBOARD_PATH
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export function getDataDir() {
  if (process.env.MULTI_MODEL_DATA_DIR) {
    return path.resolve(process.env.MULTI_MODEL_DATA_DIR);
  }
  return path.join(os.homedir(), ".gemini", "antigravity", "scratch", "multi-model-hub");
}

export function getLogPath() {
  if (process.env.USAGE_LOG_PATH) return path.resolve(process.env.USAGE_LOG_PATH);
  return path.join(getDataDir(), "usage-log.jsonl");
}

export function getDashboardPath() {
  if (process.env.USAGE_DASHBOARD_PATH) return path.resolve(process.env.USAGE_DASHBOARD_PATH);
  return path.join(getDataDir(), "dashboard.html");
}

export function toFileUrl(filePath) {
  const abs = path.resolve(filePath).replace(/\\/g, "/");
  return abs.startsWith("/") ? `file://${abs}` : `file:///${abs}`;
}

function formatLocalIso(date = new Date()) {
  const tzOffsetMin = -date.getTimezoneOffset();
  const sign = tzOffsetMin >= 0 ? "+" : "-";
  const absMin = Math.abs(tzOffsetMin);
  const pad = (n) => String(n).padStart(2, "0");
  const hh = pad(Math.floor(absMin / 60));
  const mm = pad(absMin % 60);
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}${sign}${hh}:${mm}`
  );
}

function toInt(v) {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : 0;
}

function cleanPreview(text, maxLen = 120) {
  if (!text) return "";
  const single = String(text).replace(/\s+/g, " ").trim();
  return single.length > maxLen ? `${single.slice(0, maxLen)}…` : single;
}

export function normalizeRecord(raw = {}) {
  const inputTokens = toInt(raw.input_tokens);
  const cachedInputTokens = toInt(raw.cached_input_tokens);
  const outputTokens = toInt(raw.output_tokens);
  const totalTokens =
    raw.total_tokens !== undefined && raw.total_tokens !== null
      ? toInt(raw.total_tokens)
      : inputTokens + outputTokens;

  return {
    id: raw.id || `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    timestamp: raw.timestamp || formatLocalIso(new Date()),
    provider: String(raw.provider || "unknown").toLowerCase(),
    tool: String(raw.tool || "unknown"),
    model: String(raw.model || "unknown"),
    status: raw.status === "error" ? "error" : "ok",
    input_tokens: inputTokens,
    cached_input_tokens: cachedInputTokens,
    output_tokens: outputTokens,
    total_tokens: totalTokens,
    duration_ms: toInt(raw.duration_ms),
    workspace: String(raw.workspace || ""),
    task_preview: cleanPreview(raw.task_preview || "", 160),
    error: cleanPreview(raw.error || "", 240),
  };
}

export function readUsageRecords() {
  const logPath = getLogPath();
  if (!fs.existsSync(logPath)) return [];
  const raw = fs.readFileSync(logPath, "utf8");
  const records = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      records.push(normalizeRecord(JSON.parse(trimmed)));
    } catch {
      // Ignore malformed lines
    }
  }
  return records;
}

export function appendUsageRecord(rawRecord) {
  const record = normalizeRecord(rawRecord);
  const logPath = getLogPath();
  fs.mkdirSync(path.dirname(logPath), { recursive: true });
  fs.appendFileSync(logPath, `${JSON.stringify(record)}\n`, "utf8");
  try {
    generateDashboard();
  } catch (err) {
    process.stderr.write(`[multi-model-hub] Failed to refresh dashboard: ${err?.message || err}\n`);
  }
  return record;
}

export function filterRecords(records, { range = "7d", provider = "all" } = {}) {
  const now = new Date();
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  let cutoff = 0;
  if (range === "today") cutoff = todayStart;
  else if (range === "7d") cutoff = todayStart - 6 * 86400 * 1000;
  else if (range === "30d") cutoff = todayStart - 29 * 86400 * 1000;

  return records.filter((r) => {
    if (provider && provider !== "all" && r.provider !== provider) return false;
    if (cutoff > 0) {
      const t = new Date(r.timestamp).getTime();
      if (Number.isNaN(t) || t < cutoff) return false;
    }
    return true;
  });
}

export function summarizeRecords(records) {
  const byProvider = {};
  const byModel = {};
  let totalCalls = 0;
  let okCalls = 0;
  let errorCalls = 0;
  let totalInput = 0;
  let totalCached = 0;
  let totalOutput = 0;
  let totalTokens = 0;
  let totalDuration = 0;

  for (const r of records) {
    totalCalls += 1;
    if (r.status === "ok") okCalls += 1;
    else errorCalls += 1;
    totalInput += r.input_tokens;
    totalCached += r.cached_input_tokens;
    totalOutput += r.output_tokens;
    totalTokens += r.total_tokens;
    totalDuration += r.duration_ms;

    if (!byProvider[r.provider]) {
      byProvider[r.provider] = {
        calls: 0,
        ok: 0,
        error: 0,
        input_tokens: 0,
        cached_input_tokens: 0,
        output_tokens: 0,
        total_tokens: 0,
        duration_ms: 0,
      };
    }
    const p = byProvider[r.provider];
    p.calls += 1;
    if (r.status === "ok") p.ok += 1;
    else p.error += 1;
    p.input_tokens += r.input_tokens;
    p.cached_input_tokens += r.cached_input_tokens;
    p.output_tokens += r.output_tokens;
    p.total_tokens += r.total_tokens;
    p.duration_ms += r.duration_ms;

    const mKey = `${r.provider} / ${r.model}`;
    if (!byModel[mKey]) {
      byModel[mKey] = { provider: r.provider, model: r.model, calls: 0, total_tokens: 0 };
    }
    byModel[mKey].calls += 1;
    byModel[mKey].total_tokens += r.total_tokens;
  }

  return {
    total_calls: totalCalls,
    ok_calls: okCalls,
    error_calls: errorCalls,
    success_rate: totalCalls > 0 ? Number(((okCalls / totalCalls) * 100).toFixed(1)) : 100,
    input_tokens: totalInput,
    cached_input_tokens: totalCached,
    output_tokens: totalOutput,
    total_tokens: totalTokens,
    avg_duration_ms: totalCalls > 0 ? Math.round(totalDuration / totalCalls) : 0,
    by_provider: byProvider,
    by_model: Object.values(byModel).sort((a, b) => b.calls - a.calls),
  };
}

function fmtNum(n) {
  return Number(n || 0).toLocaleString("en-US");
}

export function buildUsageReportText({ range = "7d", provider = "all", limit = 15 } = {}) {
  const allRecords = readUsageRecords();
  const filtered = filterRecords(allRecords, { range, provider });
  const summary = summarizeRecords(filtered);
  const rangeLabels = { today: "今日", "7d": "近 7 天", "30d": "近 30 天", all: "全部历史" };
  const label = rangeLabels[range] || range;

  const lines = [
    `## 外部模型调用统计（${label} | 筛选: ${provider}）`,
    `- **总调用次数**：${summary.total_calls} 次（成功 ${summary.ok_calls} / 失败 ${summary.error_calls}，成功率 ${summary.success_rate}%）`,
    `- **总 Token 消耗**：${fmtNum(summary.total_tokens)}（输入 ${fmtNum(summary.input_tokens)} / 缓存 ${fmtNum(summary.cached_input_tokens)} / 输出 ${fmtNum(summary.output_tokens)}）`,
    `- **平均耗时**：${(summary.avg_duration_ms / 1000).toFixed(2)}s`,
    "",
    "### 按平台汇总",
  ];

  const providers = Object.entries(summary.by_provider);
  if (providers.length === 0) {
    lines.push("- 当前时间范围内暂无外部模型调用记录。");
  } else {
    for (const [prov, s] of providers) {
      const avgSec = s.calls > 0 ? (s.duration_ms / s.calls / 1000).toFixed(2) : "0.00";
      lines.push(
        `- **${prov}**：${s.calls} 次（成功 ${s.ok} / 失败 ${s.error}）｜ 总计 ${fmtNum(s.total_tokens)} tokens（入 ${fmtNum(s.input_tokens)} / 出 ${fmtNum(s.output_tokens)}）｜ 平均 ${avgSec}s`
      );
    }
  }

  if (summary.by_model.length > 0) {
    lines.push("", "### 按模型分布");
    for (const m of summary.by_model) {
      lines.push(`- \`${m.model}\` (${m.provider})：${m.calls} 次，${fmtNum(m.total_tokens)} tokens`);
    }
  }

  const recent = filtered.slice(-Math.max(1, Math.min(limit, 50))).reverse();
  if (recent.length > 0) {
    lines.push("", `### 最近 ${recent.length} 条调用明细`);
    for (const r of recent) {
      const timeStr = r.timestamp.replace("T", " ").slice(0, 19);
      const icon = r.status === "ok" ? "✅" : "❌";
      const preview = r.task_preview || "(无摘要)";
      lines.push(
        `- ${icon} [${timeStr}] **${r.provider}** / \`${r.model}\` (${r.tool}) · ${fmtNum(r.total_tokens)} tokens · ${(r.duration_ms / 1000).toFixed(1)}s — ${preview}`
      );
    }
  }

  lines.push(
    "",
    `- **可视化看板**：${getDashboardPath()}`,
    `- **原始账本**：${getLogPath()}`
  );

  return lines.join("\n");
}

function safeJsonForScript(obj) {
  return JSON.stringify(obj)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

export function generateDashboard() {
  const records = readUsageRecords();
  const dashboardPath = getDashboardPath();
  const logPath = getLogPath();
  const generatedAt = formatLocalIso(new Date());

  const payload = {
    generatedAt,
    logPath,
    dashboardPath,
    hostname: os.hostname(),
    records,
  };

  const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Antigravity 多模型调度看板（Codex & MiniMax）</title>
  <style>
    :root {
      --bg: #0b1020;
      --surface: #12192e;
      --surface-2: #18223d;
      --border: #253358;
      --text: #e6ecf8;
      --muted: #8ea0c6;
      --minimax: #38bdf8;
      --minimax-soft: rgba(56, 189, 248, 0.16);
      --codex: #a78bfa;
      --codex-soft: rgba(167, 139, 250, 0.16);
      --ok: #34d399;
      --ok-soft: rgba(52, 211, 153, 0.16);
      --err: #fb7185;
      --err-soft: rgba(251, 113, 133, 0.16);
      --radius: 14px;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: "Segoe UI", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif;
      background: radial-gradient(circle at top right, #162245 0%, var(--bg) 52%);
      color: var(--text);
      min-height: 100vh;
      line-height: 1.5;
    }
    .wrap { max-width: 1280px; margin: 0 auto; padding: 28px 24px 48px; }
    header { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: flex-end; gap: 16px; margin-bottom: 24px; }
    .title-group h1 { margin: 0; font-size: 24px; font-weight: 700; display: flex; align-items: center; gap: 10px; }
    .dot-live { width: 10px; height: 10px; border-radius: 50%; background: var(--ok); box-shadow: 0 0 12px var(--ok); display: inline-block; }
    .subtitle { margin: 6px 0 0; color: var(--muted); font-size: 13px; }
    .controls { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; }
    .seg { display: inline-flex; background: var(--surface); border: 1px solid var(--border); border-radius: 10px; padding: 3px; gap: 2px; }
    .seg button { background: transparent; border: none; color: var(--muted); padding: 6px 12px; border-radius: 7px; font-size: 13px; cursor: pointer; transition: all 0.15s ease; }
    .seg button:hover { color: var(--text); }
    .seg button.active { background: #24345c; color: #fff; font-weight: 600; }
    .btn-refresh { background: var(--surface); border: 1px solid var(--border); color: var(--text); padding: 8px 14px; border-radius: 10px; font-size: 13px; cursor: pointer; }
    .btn-refresh:hover { background: var(--surface-2); }
    .kpi-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 16px; margin-bottom: 20px; }
    @media (max-width: 960px) { .kpi-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
    @media (max-width: 560px) { .kpi-grid { grid-template-columns: 1fr; } }
    .card { background: rgba(18, 25, 46, 0.92); border: 1px solid var(--border); border-radius: var(--radius); padding: 18px 20px; box-shadow: 0 10px 30px rgba(0, 0, 0, 0.25); }
    .kpi-label { color: var(--muted); font-size: 12px; text-transform: uppercase; letter-spacing: 0.6px; }
    .kpi-value { font-size: 28px; font-weight: 700; margin: 6px 0 4px; font-variant-numeric: tabular-nums; }
    .kpi-sub { color: var(--muted); font-size: 12px; }
    .split-bar { display: flex; height: 7px; border-radius: 999px; overflow: hidden; background: #1f2b4d; margin-top: 10px; }
    .split-minimax { background: var(--minimax); }
    .split-codex { background: var(--codex); }
    .charts-grid { display: grid; grid-template-columns: 2fr 1fr; gap: 16px; margin-bottom: 20px; }
    @media (max-width: 960px) { .charts-grid { grid-template-columns: 1fr; } }
    .card-head { display: flex; justify-content: space-between; align-items: center; gap: 12px; margin-bottom: 14px; }
    .card-title { font-size: 15px; font-weight: 600; margin: 0; }
    .legend { display: flex; gap: 14px; font-size: 12px; color: var(--muted); align-items: center; }
    .legend-item { display: inline-flex; align-items: center; gap: 6px; }
    .swatch { width: 10px; height: 10px; border-radius: 3px; display: inline-block; }
    .chart-box { width: 100%; min-height: 230px; display: flex; align-items: center; justify-content: center; }
    .donut-wrap { display: flex; flex-direction: column; align-items: center; gap: 16px; }
    .model-list { width: 100%; display: flex; flex-direction: column; gap: 8px; }
    .model-row { display: flex; justify-content: space-between; align-items: center; font-size: 13px; padding: 6px 10px; background: var(--surface-2); border-radius: 8px; }
    .model-row .m-name { display: flex; align-items: center; gap: 8px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .model-row .m-stat { color: var(--muted); font-variant-numeric: tabular-nums; white-space: nowrap; margin-left: 8px; }
    .table-tools { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 12px; margin-bottom: 14px; }
    .search-input { background: var(--surface-2); border: 1px solid var(--border); color: var(--text); padding: 8px 12px; border-radius: 9px; font-size: 13px; min-width: 240px; outline: none; }
    .search-input:focus { border-color: var(--minimax); }
    .table-wrap { overflow-x: auto; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th { text-align: left; color: var(--muted); font-weight: 600; padding: 10px 12px; border-bottom: 1px solid var(--border); white-space: nowrap; }
    td { padding: 11px 12px; border-bottom: 1px solid rgba(37, 51, 88, 0.55); vertical-align: top; }
    tr:hover td { background: rgba(36, 52, 92, 0.25); }
    .badge { display: inline-block; padding: 2px 9px; border-radius: 999px; font-size: 12px; font-weight: 600; white-space: nowrap; }
    .b-minimax { background: var(--minimax-soft); color: var(--minimax); }
    .b-codex { background: var(--codex-soft); color: var(--codex); }
    .b-ok { background: var(--ok-soft); color: var(--ok); }
    .b-err { background: var(--err-soft); color: var(--err); }
    .mono { font-family: ui-monospace, "Cascadia Code", Consolas, monospace; font-size: 12px; }
    .preview-cell { max-width: 360px; word-break: break-word; color: #d6e1f7; }
    .err-note { color: var(--err); font-size: 12px; margin-top: 4px; }
    .empty { color: var(--muted); text-align: center; padding: 36px 12px; font-size: 14px; }
    footer { margin-top: 20px; color: var(--muted); font-size: 12px; display: flex; flex-wrap: wrap; justify-content: space-between; gap: 8px; }
  </style>
</head>
<body>
  <div class="wrap">
    <header>
      <div class="title-group">
        <h1><span class="dot-live"></span>Antigravity 多模型调度看板</h1>
        <p class="subtitle" id="metaLine">追踪 MiniMax Coding Plan（MCP）与 OpenAI Codex CLI（GPT Plus）的每一次真实调用</p>
      </div>
      <div class="controls">
        <div class="seg" id="rangeSeg">
          <button data-range="today">今日</button>
          <button data-range="7d" class="active">近 7 天</button>
          <button data-range="30d">近 30 天</button>
          <button data-range="all">全部</button>
        </div>
        <div class="seg" id="providerSeg">
          <button data-provider="all" class="active">全部平台</button>
          <button data-provider="minimax">MiniMax</button>
          <button data-provider="codex">Codex</button>
        </div>
        <button class="btn-refresh" onclick="location.reload()">刷新数据 (F5)</button>
      </div>
    </header>
    <section class="kpi-grid">
      <div class="card">
        <div class="kpi-label">总调用次数</div>
        <div class="kpi-value" id="kpiCalls">0</div>
        <div class="kpi-sub" id="kpiCallsSub">MiniMax 0 · Codex 0</div>
        <div class="split-bar">
          <div class="split-minimax" id="barMinimax" style="width:50%"></div>
          <div class="split-codex" id="barCodex" style="width:50%"></div>
        </div>
      </div>
      <div class="card">
        <div class="kpi-label">总 Token 消耗</div>
        <div class="kpi-value" id="kpiTokens">0</div>
        <div class="kpi-sub" id="kpiTokensSub">输入 0 · 输出 0</div>
      </div>
      <div class="card">
        <div class="kpi-label">调用成功率</div>
        <div class="kpi-value" id="kpiSuccess">100%</div>
        <div class="kpi-sub" id="kpiSuccessSub">成功 0 · 失败 0</div>
      </div>
      <div class="card">
        <div class="kpi-label">平均响应耗时</div>
        <div class="kpi-value" id="kpiLatency">0.0s</div>
        <div class="kpi-sub" id="kpiLatencySub">按当前筛选区间统计</div>
      </div>
    </section>
    <section class="charts-grid">
      <div class="card">
        <div class="card-head">
          <h2 class="card-title">每日调用趋势</h2>
          <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;">
            <div class="legend">
              <span class="legend-item"><span class="swatch" style="background:var(--minimax)"></span>MiniMax</span>
              <span class="legend-item"><span class="swatch" style="background:var(--codex)"></span>Codex</span>
            </div>
            <div class="seg" id="metricSeg">
              <button data-metric="calls" class="active">次数</button>
              <button data-metric="tokens">Tokens</button>
            </div>
          </div>
        </div>
        <div class="chart-box" id="trendChart"></div>
      </div>
      <div class="card">
        <div class="card-head"><h2 class="card-title">模型分布</h2></div>
        <div class="donut-wrap">
          <div id="donutChart"></div>
          <div class="model-list" id="modelList"></div>
        </div>
      </div>
    </section>
    <section class="card">
      <div class="table-tools">
        <h2 class="card-title" id="tableTitle">调用明细</h2>
        <input class="search-input" id="searchInput" type="search" placeholder="搜索模型、工具、工作区或任务摘要…" />
      </div>
      <div class="table-wrap">
        <table>
          <thead>
            <tr>
              <th>时间</th><th>平台</th><th>模型 / 工具</th><th>Tokens (入 / 缓 / 出)</th><th>耗时</th><th>状态</th><th>任务摘要</th>
            </tr>
          </thead>
          <tbody id="recordsBody"></tbody>
        </table>
      </div>
    </section>
    <footer>
      <span id="footGenerated"></span>
      <span id="footPath" class="mono"></span>
    </footer>
  </div>
  <script id="usage-data" type="application/json">${safeJsonForScript(payload)}</script>
  <script>
    const DATA = JSON.parse(document.getElementById("usage-data").textContent);
    let state = { range: "7d", provider: "all", metric: "calls", query: "" };
    function fmtNum(n) { return Number(n || 0).toLocaleString("en-US"); }
    function fmtCompact(n) {
      n = Number(n || 0);
      if (n >= 1e6) return (n / 1e6).toFixed(2) + "M";
      if (n >= 1e3) return (n / 1e3).toFixed(1) + "K";
      return String(n);
    }
    function esc(s) {
      return String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
    }
    function localDayKey(ts) {
      const d = new Date(ts);
      if (isNaN(d.getTime())) return String(ts).slice(0, 10);
      const p = (x) => String(x).padStart(2, "0");
      return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate());
    }
    function getFiltered() {
      const now = new Date();
      const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
      let cutoff = 0;
      if (state.range === "today") cutoff = todayStart;
      else if (state.range === "7d") cutoff = todayStart - 6 * 86400000;
      else if (state.range === "30d") cutoff = todayStart - 29 * 86400000;
      const q = state.query.trim().toLowerCase();
      return DATA.records.filter((r) => {
        if (state.provider !== "all" && r.provider !== state.provider) return false;
        if (cutoff > 0) {
          const t = new Date(r.timestamp).getTime();
          if (isNaN(t) || t < cutoff) return false;
        }
        if (q) {
          const hay = [r.provider, r.model, r.tool, r.workspace, r.task_preview, r.error].join(" ").toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
    }
    function renderTrend(rows) {
      const box = document.getElementById("trendChart");
      const now = new Date();
      const daysCount = state.range === "today" ? 1 : state.range === "30d" ? 14 : 7;
      const buckets = new Map();
      if (state.range === "all") {
        for (const r of rows) {
          const k = localDayKey(r.timestamp);
          if (!buckets.has(k)) buckets.set(k, { minimax: 0, codex: 0 });
        }
        if (buckets.size === 0) buckets.set(localDayKey(now.toISOString()), { minimax: 0, codex: 0 });
      } else {
        for (let i = daysCount - 1; i >= 0; i--) {
          const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
          buckets.set(localDayKey(d.toISOString()), { minimax: 0, codex: 0 });
        }
      }
      for (const r of rows) {
        const k = localDayKey(r.timestamp);
        if (!buckets.has(k)) buckets.set(k, { minimax: 0, codex: 0 });
        const val = state.metric === "tokens" ? r.total_tokens : 1;
        if (r.provider === "minimax") buckets.get(k).minimax += val;
        else if (r.provider === "codex") buckets.get(k).codex += val;
      }
      const entries = Array.from(buckets.entries()).sort((a, b) => a[0].localeCompare(b[0])).slice(-14);
      const maxVal = Math.max(1, ...entries.map(([, v]) => v.minimax + v.codex));
      const W = 720, H = 220, padL = 46, padR = 16, padT = 18, padB = 34;
      const plotW = W - padL - padR, plotH = H - padT - padB;
      const step = plotW / Math.max(1, entries.length);
      const barW = Math.min(36, Math.max(12, step * 0.52));
      let svg = '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" height="220" role="img">';
      for (let i = 0; i <= 4; i++) {
        const y = padT + (plotH * i) / 4;
        const labelVal = Math.round(maxVal * (1 - i / 4));
        svg += '<line x1="' + padL + '" y1="' + y + '" x2="' + (W - padR) + '" y2="' + y + '" stroke="#223055" stroke-dasharray="3,3" />';
        svg += '<text x="' + (padL - 8) + '" y="' + (y + 4) + '" text-anchor="end" fill="#8ea0c6" font-size="11">' + fmtCompact(labelVal) + '</text>';
      }
      entries.forEach(([day, v], idx) => {
        const cx = padL + step * idx + step / 2, x = cx - barW / 2;
        const hMini = (v.minimax / maxVal) * plotH, hCodex = (v.codex / maxVal) * plotH;
        const yMini = padT + plotH - hMini, yCodex = yMini - hCodex, total = v.minimax + v.codex;
        if (hMini > 0) svg += '<rect x="' + x + '" y="' + yMini + '" width="' + barW + '" height="' + hMini + '" rx="3" fill="#38bdf8"><title>' + day + ' MiniMax: ' + fmtNum(v.minimax) + '</title></rect>';
        if (hCodex > 0) svg += '<rect x="' + x + '" y="' + yCodex + '" width="' + barW + '" height="' + hCodex + '" rx="3" fill="#a78bfa"><title>' + day + ' Codex: ' + fmtNum(v.codex) + '</title></rect>';
        if (total > 0) svg += '<text x="' + cx + '" y="' + Math.max(12, yCodex - 5) + '" text-anchor="middle" fill="#cfd9ef" font-size="10">' + fmtCompact(total) + '</text>';
        svg += '<text x="' + cx + '" y="' + (H - 12) + '" text-anchor="middle" fill="#8ea0c6" font-size="11">' + day.slice(5) + '</text>';
      });
      svg += "</svg>";
      box.innerHTML = svg;
    }
    function renderDonut(rows) {
      const box = document.getElementById("donutChart"), list = document.getElementById("modelList");
      const map = new Map();
      for (const r of rows) {
        const k = r.provider + "|" + r.model;
        if (!map.has(k)) map.set(k, { provider: r.provider, model: r.model, calls: 0, tokens: 0 });
        const item = map.get(k); item.calls += 1; item.tokens += r.total_tokens;
      }
      const items = Array.from(map.values()).sort((a, b) => b.calls - a.calls);
      const total = items.reduce((s, x) => s + x.calls, 0);
      const palette = ["#38bdf8", "#a78bfa", "#34d399", "#fbbf24", "#fb7185", "#60a5fa"];
      const R = 58, C = 2 * Math.PI * R;
      let offset = 0, circles = "";
      if (total === 0) {
        circles = '<circle cx="75" cy="75" r="' + R + '" fill="none" stroke="#223055" stroke-width="18" />';
      } else {
        items.forEach((item, i) => {
          const color = item.provider === "minimax" ? palette[0] : item.provider === "codex" ? palette[1] : palette[i % palette.length];
          const dash = (item.calls / total) * C;
          circles += '<circle cx="75" cy="75" r="' + R + '" fill="none" stroke="' + color + '" stroke-width="18" stroke-dasharray="' + dash + ' ' + C + '" stroke-dashoffset="' + (-offset) + '" transform="rotate(-90 75 75)"><title>' + esc(item.model) + ': ' + item.calls + ' 次</title></circle>';
          offset += dash;
        });
      }
      box.innerHTML = '<svg width="150" height="150" viewBox="0 0 150 150">' + circles + '<text x="75" y="72" text-anchor="middle" fill="#e6ecf8" font-size="22" font-weight="700">' + total + '</text><text x="75" y="90" text-anchor="middle" fill="#8ea0c6" font-size="11">总调用</text></svg>';
      list.innerHTML = items.length === 0
        ? '<div class="empty" style="padding:12px;">暂无数据</div>'
        : items.map((item, i) => {
            const color = item.provider === "minimax" ? palette[0] : item.provider === "codex" ? palette[1] : palette[i % palette.length];
            return '<div class="model-row"><span class="m-name"><span class="swatch" style="background:' + color + '"></span><span class="mono">' + esc(item.model) + '</span></span><span class="m-stat">' + item.calls + ' 次 · ' + fmtCompact(item.tokens) + ' tok</span></div>';
          }).join("");
    }
    function render() {
      const rows = getFiltered();
      const totalCalls = rows.length;
      const miniCalls = rows.filter((r) => r.provider === "minimax").length;
      const codexCalls = rows.filter((r) => r.provider === "codex").length;
      const okCalls = rows.filter((r) => r.status === "ok").length;
      const errCalls = totalCalls - okCalls;
      const inTok = rows.reduce((s, r) => s + r.input_tokens, 0);
      const cachedTok = rows.reduce((s, r) => s + r.cached_input_tokens, 0);
      const outTok = rows.reduce((s, r) => s + r.output_tokens, 0);
      const totTok = rows.reduce((s, r) => s + r.total_tokens, 0);
      const avgMs = totalCalls > 0 ? rows.reduce((s, r) => s + r.duration_ms, 0) / totalCalls : 0;
      document.getElementById("kpiCalls").textContent = fmtNum(totalCalls);
      document.getElementById("kpiCallsSub").textContent = "MiniMax " + miniCalls + " 次 · Codex " + codexCalls + " 次";
      const miniPct = totalCalls > 0 ? (miniCalls / totalCalls) * 100 : 50;
      document.getElementById("barMinimax").style.width = miniPct + "%";
      document.getElementById("barCodex").style.width = (100 - miniPct) + "%";
      document.getElementById("kpiTokens").textContent = fmtNum(totTok);
      document.getElementById("kpiTokensSub").textContent = "入 " + fmtCompact(inTok) + " · 缓 " + fmtCompact(cachedTok) + " · 出 " + fmtCompact(outTok);
      const rate = totalCalls > 0 ? ((okCalls / totalCalls) * 100).toFixed(1) : "100.0";
      document.getElementById("kpiSuccess").textContent = rate + "%";
      document.getElementById("kpiSuccessSub").textContent = "成功 " + okCalls + " · 失败 " + errCalls;
      document.getElementById("kpiLatency").textContent = (avgMs / 1000).toFixed(2) + "s";
      document.getElementById("kpiLatencySub").textContent = "共 " + totalCalls + " 条记录平均耗时";
      renderTrend(rows);
      renderDonut(rows);
      document.getElementById("tableTitle").textContent = "调用明细（" + rows.length + " 条）";
      const tbody = document.getElementById("recordsBody");
      tbody.innerHTML = rows.length === 0
        ? '<tr><td colspan="7" class="empty">当前筛选条件下暂无调用记录。在 Antigravity 中调用 MiniMax 或 Codex 后刷新即可显示。</td></tr>'
        : rows.slice().reverse().slice(0, 200).map((r) => {
            const t = esc(r.timestamp.replace("T", " ").slice(0, 19));
            const pBadge = r.provider === "minimax" ? '<span class="badge b-minimax">MiniMax</span>' : '<span class="badge b-codex">Codex</span>';
            const sBadge = r.status === "ok" ? '<span class="badge b-ok">成功</span>' : '<span class="badge b-err">失败</span>';
            const errHtml = r.error ? '<div class="err-note">' + esc(r.error) + '</div>' : "";
            const wsHtml = r.workspace ? '<div style="color:var(--muted);font-size:11px;margin-top:2px;">' + esc(r.workspace) + '</div>' : "";
            return "<tr><td class='mono' style='white-space:nowrap;'>" + t + "</td><td>" + pBadge + "</td><td><div class='mono'>" + esc(r.model) + "</div><div style='color:var(--muted);font-size:11px;'>" + esc(r.tool) + "</div></td><td class='mono' style='white-space:nowrap;'><strong>" + fmtNum(r.total_tokens) + "</strong><div style='color:var(--muted);font-size:11px;'>" + fmtCompact(r.input_tokens) + " / " + fmtCompact(r.cached_input_tokens) + " / " + fmtCompact(r.output_tokens) + "</div></td><td class='mono' style='white-space:nowrap;'>" + (r.duration_ms / 1000).toFixed(2) + "s</td><td>" + sBadge + "</td><td class='preview-cell'>" + esc(r.task_preview || "(无摘要)") + wsHtml + errHtml + "</td></tr>";
          }).join("");
      document.getElementById("footGenerated").textContent = "机器：" + (DATA.hostname || "local") + " ｜ 最后刷新：" + DATA.generatedAt.replace("T", " ").slice(0, 19);
      document.getElementById("footPath").textContent = "账本路径：" + DATA.logPath;
    }
    document.querySelectorAll("#rangeSeg button").forEach((btn) => btn.addEventListener("click", () => {
      document.querySelectorAll("#rangeSeg button").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active"); state.range = btn.dataset.range; render();
    }));
    document.querySelectorAll("#providerSeg button").forEach((btn) => btn.addEventListener("click", () => {
      document.querySelectorAll("#providerSeg button").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active"); state.provider = btn.dataset.provider; render();
    }));
    document.querySelectorAll("#metricSeg button").forEach((btn) => btn.addEventListener("click", () => {
      document.querySelectorAll("#metricSeg button").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active"); state.metric = btn.dataset.metric; render();
    }));
    document.getElementById("searchInput").addEventListener("input", (e) => { state.query = e.target.value; render(); });
    render();
  </script>
</body>
</html>
`;

  fs.mkdirSync(path.dirname(dashboardPath), { recursive: true });
  fs.writeFileSync(dashboardPath, html, "utf8");
  return dashboardPath;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  const cmd = process.argv[2] || "build";
  if (cmd === "build") {
    const out = generateDashboard();
    process.stdout.write(`Dashboard generated: ${out}\n`);
  } else if (cmd === "report") {
    const range = process.argv[3] || "7d";
    const provider = process.argv[4] || "all";
    process.stdout.write(`${buildUsageReportText({ range, provider })}\n`);
  } else if (cmd === "paths") {
    process.stdout.write(
      JSON.stringify(
        {
          dataDir: getDataDir(),
          logPath: getLogPath(),
          dashboardPath: getDashboardPath(),
          dashboardUrl: toFileUrl(getDashboardPath()),
        },
        null,
        2
      ) + "\n"
    );
  }
}
