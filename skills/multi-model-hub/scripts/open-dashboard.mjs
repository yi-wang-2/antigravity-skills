#!/usr/bin/env node
/**
 * Cross-platform helper to rebuild and open the multi-model usage dashboard.
 */

import { spawn } from "node:child_process";
import { generateDashboard, toFileUrl } from "./tracker.mjs";

const dashboardPath = generateDashboard();
const openOnly = process.argv.includes("--no-open");

process.stdout.write(`Dashboard refreshed: ${dashboardPath}\n`);
process.stdout.write(`URL: ${toFileUrl(dashboardPath)}\n`);

if (!openOnly) {
  if (process.platform === "win32") {
    spawn("cmd.exe", ["/d", "/c", "start", "", dashboardPath], {
      detached: true,
      stdio: "ignore",
    }).unref();
  } else if (process.platform === "darwin") {
    spawn("open", [dashboardPath], { detached: true, stdio: "ignore" }).unref();
  } else {
    spawn("xdg-open", [dashboardPath], { detached: true, stdio: "ignore" }).unref();
  }
}
