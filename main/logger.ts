import { app } from "electron";
import fs from "node:fs";
import path from "node:path";

let logFilePath: string | null = null;

function getLogPath(): string {
  if (logFilePath) return logFilePath;
  const dir = app.getPath("userData");
  if (!fs.existsSync(dir)) {
    try { fs.mkdirSync(dir, { recursive: true }); } catch { /* ignore */ }
  }
  logFilePath = path.join(dir, "radflow.log");
  return logFilePath;
}

function write(level: string, args: unknown[]): void {
  const ts = new Date().toISOString();
  const msg = args.map(a => {
    if (a instanceof Error) return `${a.message}\n${a.stack ?? ""}`;
    if (typeof a === "object") {
      try { return JSON.stringify(a); } catch { return String(a); }
    }
    return String(a);
  }).join(" ");
  const line = `[${ts}] [${level}] ${msg}\n`;
  try {
    // Truncate if file gets large (>1 MB)
    const file = getLogPath();
    try {
      const stat = fs.statSync(file);
      if (stat.size > 1024 * 1024) fs.truncateSync(file, 0);
    } catch { /* file might not exist yet */ }
    fs.appendFileSync(file, line, "utf-8");
  } catch { /* ignore log failures */ }
  // Also mirror to console for dev
  if (level === "ERROR") console.error(line.trim());
  else console.log(line.trim());
}

export const logger = {
  info: (...args: unknown[]) => write("INFO", args),
  warn: (...args: unknown[]) => write("WARN", args),
  error: (...args: unknown[]) => write("ERROR", args),
  getLogPath
};
