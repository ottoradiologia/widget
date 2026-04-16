import { app } from "electron";
import fs from "node:fs";
import path from "node:path";

export type RecordingMode = "radiologia" | "geral";

interface Config {
  sonioxApiKey: string;
  selectedAudioDeviceId: string;
  autoLaunch: boolean;
  soundEnabled: boolean;
  hotkeyId: string;
  mode: RecordingMode;
  widgetOpacity: number;
  liveTypingEnabled: boolean;
}

const DEFAULTS: Config = {
  sonioxApiKey: "",
  selectedAudioDeviceId: "",
  autoLaunch: false,
  soundEnabled: true,
  hotkeyId: "ctrl+win",
  mode: "radiologia",
  widgetOpacity: 0.78,
  liveTypingEnabled: false
};

function getConfigPath(): string {
  return path.join(app.getPath("userData"), "radflow-config.json");
}

function readConfig(): Config {
  try {
    const file = getConfigPath();
    if (fs.existsSync(file)) {
      return { ...DEFAULTS, ...JSON.parse(fs.readFileSync(file, "utf-8")) };
    }
  } catch { /* ignore */ }
  return { ...DEFAULTS };
}

function writeConfig(partial: Partial<Config>): void {
  const config = { ...readConfig(), ...partial };
  const file = getConfigPath();
  const dir = path.dirname(file);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, JSON.stringify(config, null, 2), "utf-8");
}

export function getSavedApiKey(): string {
  return readConfig().sonioxApiKey.trim();
}

export function saveApiKey(key: string): void {
  writeConfig({ sonioxApiKey: key.trim() });
}

export function hasApiKey(): boolean {
  return getSavedApiKey().length > 0;
}

export function getSelectedAudioDeviceId(): string {
  return readConfig().selectedAudioDeviceId;
}

export function saveSelectedAudioDeviceId(id: string): void {
  writeConfig({ selectedAudioDeviceId: id });
}

export function getAutoLaunch(): boolean {
  return readConfig().autoLaunch;
}

export function saveAutoLaunch(enabled: boolean): void {
  writeConfig({ autoLaunch: enabled });
}

export function getSoundEnabled(): boolean {
  return readConfig().soundEnabled;
}

export function saveSoundEnabled(enabled: boolean): void {
  writeConfig({ soundEnabled: enabled });
}

export function getHotkeyId(): string {
  return readConfig().hotkeyId;
}

export function saveHotkeyId(id: string): void {
  writeConfig({ hotkeyId: id });
}

export function getMode(): RecordingMode {
  const m = readConfig().mode;
  return m === "geral" ? "geral" : "radiologia";
}

export function saveMode(mode: RecordingMode): void {
  writeConfig({ mode: mode === "geral" ? "geral" : "radiologia" });
}

export function getWidgetOpacity(): number {
  const v = readConfig().widgetOpacity;
  if (typeof v !== "number" || Number.isNaN(v)) return 0.78;
  return Math.max(0.3, Math.min(1, v));
}

export function saveWidgetOpacity(value: number): void {
  const clamped = Math.max(0.3, Math.min(1, Number(value) || 0.78));
  writeConfig({ widgetOpacity: clamped });
}

export function getLiveTypingEnabled(): boolean {
  return readConfig().liveTypingEnabled === true;
}

export function saveLiveTypingEnabled(enabled: boolean): void {
  writeConfig({ liveTypingEnabled: !!enabled });
}
