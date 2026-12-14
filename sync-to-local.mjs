#!/usr/bin/env node
/**
 * Cross-platform sync helper between this Git repo's `skills/` directory
 * and local Antigravity global skills directory (`~/.gemini/config/skills/`).
 *
 * Usage:
 *   node sync-to-local.mjs          # Repo -> ~/.gemini/config/skills/
 *   node sync-to-local.mjs --pull   # ~/.gemini/config/skills/<name> -> Repo (for existing tracked skills)
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoSkillsDir = path.join(__dirname, "skills");
const localSkillsDir = path.join(os.homedir(), ".gemini", "config", "skills");

const IGNORE_NAMES = new Set([".git", "node_modules", ".DS_Store", "Thumbs.db", "usage-log.jsonl", "dashboard.html"]);

function copyDirRecursive(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (IGNORE_NAMES.has(entry.name)) continue;
    const srcPath = path.join(src, entry.name);
    const dstPath = path.join(dst, entry.name);
    if (entry.isDirectory()) {
      copyDirRecursive(srcPath, dstPath);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, dstPath);
    }
  }
}

function listSkillDirs(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && fs.existsSync(path.join(dir, d.name, "SKILL.md")))
    .map((d) => d.name);
}

const pullMode = process.argv.includes("--pull");
const repoSkills = listSkillDirs(repoSkillsDir);

if (repoSkills.length === 0) {
  process.stderr.write(`No skills found under ${repoSkillsDir}\n`);
  process.exit(1);
}

if (pullMode) {
  for (const name of repoSkills) {
    const src = path.join(localSkillsDir, name);
    const dst = path.join(repoSkillsDir, name);
    if (!fs.existsSync(src)) {
      process.stdout.write(`[skip] Local skill not found: ${src}\n`);
      continue;
    }
    fs.rmSync(dst, { recursive: true, force: true });
    copyDirRecursive(src, dst);
    process.stdout.write(`[pull] ${src} -> ${dst}\n`);
  }
  process.stdout.write("\n已从本机拉回仓库，请运行 git status / git diff 检查后再提交。\n");
} else {
  fs.mkdirSync(localSkillsDir, { recursive: true });
  for (const name of repoSkills) {
    const src = path.join(repoSkillsDir, name);
    const dst = path.join(localSkillsDir, name);
    copyDirRecursive(src, dst);
    process.stdout.write(`[sync] ${src} -> ${dst}\n`);
  }
  process.stdout.write(`\n已同步 ${repoSkills.length} 个 Skill 到 ${localSkillsDir}\n`);
}
