import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("widgetBridge", {
  onStartRecording: (cb: () => void) => {
    ipcRenderer.on("widget:start-recording", () => cb());
  },
  onStopAndPaste: (cb: () => void) => {
    ipcRenderer.on("widget:stop-and-paste", () => cb());
  },
  sendFinalText: (text: string) => {
    ipcRenderer.send("widget:final-text", text);
  },
  copyText: (text: string) => {
    ipcRenderer.send("widget:copy-text", text);
  },
  getApiServerPort: (): Promise<number> => {
    return ipcRenderer.invoke("widget:api-port");
  },
  hideWidget: () => {
    ipcRenderer.send("widget:hide");
  },
  resize: (height: number) => {
    ipcRenderer.send("widget:resize", height);
  },
  hasApiKey: (): Promise<boolean> => {
    return ipcRenderer.invoke("widget:has-api-key");
  },
  saveApiKey: (key: string): Promise<boolean> => {
    return ipcRenderer.invoke("widget:save-api-key", key);
  },
  getSelectedAudioDeviceId: (): Promise<string> => {
    return ipcRenderer.invoke("widget:get-audio-device");
  },
  saveSelectedAudioDeviceId: (id: string): Promise<void> => {
    return ipcRenderer.invoke("widget:save-audio-device", id) as Promise<void>;
  },
  getAutoLaunch: (): Promise<boolean> => {
    return ipcRenderer.invoke("widget:get-auto-launch");
  },
  setAutoLaunch: (enabled: boolean): Promise<void> => {
    return ipcRenderer.invoke("widget:set-auto-launch", enabled) as Promise<void>;
  },
  getHotkey: (): Promise<string> => {
    return ipcRenderer.invoke("widget:get-hotkey");
  },
  getHotkeyOptions: (): Promise<Array<{ id: string; label: string; mode: string; warning?: string }>> => {
    return ipcRenderer.invoke("widget:get-hotkey-options");
  },
  setHotkey: (id: string): Promise<void> => {
    return ipcRenderer.invoke("widget:set-hotkey", id) as Promise<void>;
  },
  runHotkeyTest: (): Promise<{
    detected: boolean;
    hookActive: boolean;
    hotkeyId: string;
    latencyMs?: number;
    foregroundChanged?: boolean;
    reason?: "timeout" | "cancelled";
  }> => {
    return ipcRenderer.invoke("widget:run-hotkey-test");
  },
  openLog: (): Promise<string> => {
    return ipcRenderer.invoke("widget:open-log");
  },
  getSoundEnabled: (): Promise<boolean> => {
    return ipcRenderer.invoke("widget:get-sound-enabled");
  },
  setSoundEnabled: (enabled: boolean): Promise<void> => {
    return ipcRenderer.invoke("widget:set-sound-enabled", enabled) as Promise<void>;
  },
  closeApp: () => {
    ipcRenderer.send("widget:close");
  },
  getMode: (): Promise<"radiologia" | "geral"> => {
    return ipcRenderer.invoke("widget:get-mode");
  },
  setMode: (mode: "radiologia" | "geral"): Promise<void> => {
    return ipcRenderer.invoke("widget:set-mode", mode) as Promise<void>;
  },
  getWidgetOpacity: (): Promise<number> => {
    return ipcRenderer.invoke("widget:get-opacity");
  },
  setWidgetOpacity: (value: number): Promise<void> => {
    return ipcRenderer.invoke("widget:set-opacity", value) as Promise<void>;
  },
  getLiveTyping: (): Promise<boolean> => {
    return ipcRenderer.invoke("widget:get-live-typing");
  },
  setLiveTyping: (enabled: boolean): Promise<void> => {
    return ipcRenderer.invoke("widget:set-live-typing", enabled) as Promise<void>;
  },
  injectIncremental: (text: string) => {
    ipcRenderer.send("widget:inject-incremental", text);
  }
});
