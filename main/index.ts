import { app, BrowserWindow, ipcMain, Tray, Menu, screen, nativeImage, clipboard } from "electron";
import path from "node:path";
import fs from "node:fs";
import { uIOhook, UiohookKey } from "uiohook-napi";
import { startApiServer } from "./api-server";
import { saveForegroundWindow, injectText, initWin32 } from "./text-injection";
import { saveApiKey, getSelectedAudioDeviceId, saveSelectedAudioDeviceId, getAutoLaunch, saveAutoLaunch, getSoundEnabled, saveSoundEnabled, getHotkeyId, saveHotkeyId } from "./config";

// ---- Single instance lock ----
const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
}

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let apiPort = 18787;
let isRecording = false;
let lastToggleTime = 0;

// Settings
let alwaysOnTop = true;
let autoPaste = true;
let activeHotkeyId = getHotkeyId() || "ctrl+win";

const WIN_W = 480;
const WIN_H_MIN = 52;
const WIN_H_MAX = 360;
const TOGGLE_COOLDOWN_MS = 600; // prevent rapid start/stop

// ---- Hotkey definitions ----

type HotkeyMode = "toggle" | "ptt";

interface HotkeyDef {
  id: string;
  label: string;
  mode: HotkeyMode;
  keys: number[];
}

const HOTKEY_OPTIONS: HotkeyDef[] = [
  {
    id: "ctrl+win",
    label: "Ctrl + Win",
    mode: "toggle",
    keys: [UiohookKey.Ctrl, UiohookKey.Meta]
  },
  {
    id: "ctrl+space",
    label: "Ctrl + Espaco",
    mode: "toggle",
    keys: [UiohookKey.Ctrl, UiohookKey.Space]
  },
  {
    id: "f1",
    label: "F1",
    mode: "toggle",
    keys: [UiohookKey.F1]
  },
  {
    id: "f2",
    label: "F2",
    mode: "toggle",
    keys: [UiohookKey.F2]
  },
  {
    id: "f3",
    label: "F3",
    mode: "toggle",
    keys: [UiohookKey.F3]
  },
  {
    id: "f4",
    label: "F4",
    mode: "toggle",
    keys: [UiohookKey.F4]
  },
  {
    id: "f5",
    label: "F5",
    mode: "toggle",
    keys: [UiohookKey.F5]
  },
  {
    id: "f6",
    label: "F6",
    mode: "toggle",
    keys: [UiohookKey.F6]
  },
  {
    id: "ctrl+shift+space",
    label: "Ctrl+Shift+Espaco (segurar)",
    mode: "ptt",
    keys: [UiohookKey.Ctrl, UiohookKey.Shift, UiohookKey.Space]
  },
  {
    id: "ctrl+shift+r",
    label: "Ctrl+Shift+R",
    mode: "toggle",
    keys: [UiohookKey.Ctrl, UiohookKey.Shift, UiohookKey.R]
  },
];

function getActiveHotkey(): HotkeyDef {
  return HOTKEY_OPTIONS.find(h => h.id === activeHotkeyId) ?? HOTKEY_OPTIONS[0];
}

// ---- Window ----

function createWindow(): void {
  const { width: screenW } = screen.getPrimaryDisplay().workAreaSize;

  mainWindow = new BrowserWindow({
    width: WIN_W,
    height: WIN_H_MIN,
    x: Math.round((screenW - WIN_W) / 2),
    y: 40,
    transparent: true,
    frame: false,
    alwaysOnTop: true,
    skipTaskbar: false,
    resizable: false,
    show: true,
    hasShadow: true,
    focusable: true,
    webPreferences: {
      preload: path.join(__dirname, "../preload/preload.js"),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  mainWindow.setAlwaysOnTop(true, "floating");

  mainWindow.webContents.on("did-finish-load", () => {
    console.log("Renderer loaded");
  });

  if (process.env.ELECTRON_RENDERER_URL) {
    mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL);
  } else {
    mainWindow.loadFile(path.join(__dirname, "../renderer/index.html"));
  }

  console.log("Window created");
}

// ---- Recording control ----

function startRecording(): void {
  if (isRecording || !mainWindow) return;

  const now = Date.now();
  if (now - lastToggleTime < TOGGLE_COOLDOWN_MS) return;
  lastToggleTime = now;

  saveForegroundWindow();

  isRecording = true;
  mainWindow.setSize(WIN_W, WIN_H_MIN);
  mainWindow.show();
  mainWindow.moveTop();
  mainWindow.focus();
  const bounds = mainWindow.getBounds();
  console.log(`Recording started — visible:${mainWindow.isVisible()} bounds:${JSON.stringify(bounds)}`);
  mainWindow.webContents.send("widget:start-recording");
}

function stopRecording(): void {
  if (!isRecording || !mainWindow) return;

  isRecording = false;
  lastToggleTime = Date.now(); // reset cooldown so next start waits
  // DON'T hide here — wait for renderer to send final-text, then hide
  mainWindow.webContents.send("widget:stop-and-paste");
  console.log("Recording stopped, waiting for text...");
}

function toggleRecording(): void {
  if (isRecording) {
    stopRecording();
  } else {
    startRecording();
  }
}

function hideWidget(): void {
  if (mainWindow?.isVisible()) {
    mainWindow.hide();
  }
  isRecording = false;
}

// ---- Keyboard hook (uiohook-napi) ----

const pressedKeys = new Set<number>();
let pttActive = false; // separate flag to track PTT hold state

function setupKeyboardHook(): void {
  uIOhook.on("keydown", (e) => {
    pressedKeys.add(e.keycode);

    const hk = getActiveHotkey();
    const allPressed = hk.keys.every(k => pressedKeys.has(k));
    if (!allPressed) return;

    if (hk.mode === "toggle") {
      toggleRecording();
    } else if (hk.mode === "ptt") {
      if (!pttActive && !isRecording) {
        pttActive = true;
        startRecording();
      }
    }
  });

  uIOhook.on("keyup", (e) => {
    pressedKeys.delete(e.keycode);

    const hk = getActiveHotkey();

    if (hk.mode === "ptt" && pttActive) {
      const anyReleased = hk.keys.some(k => !pressedKeys.has(k));
      if (anyReleased) {
        pttActive = false;
        stopRecording();
      }
    }
  });

  uIOhook.start();
  console.log("Keyboard hook started (uiohook-napi)");
}

// ---- Tray ----

function getTrayIcon(): Electron.NativeImage {
  const candidates = [
    path.join(__dirname, "../renderer/assets/tray-icon.png"),
    path.join(__dirname, "../../renderer/assets/tray-icon.png"),
    path.join(app.getAppPath(), "out/renderer/assets/tray-icon.png"),
    path.join(app.getAppPath(), "renderer/assets/tray-icon.png")
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) {
      const icon = nativeImage.createFromPath(p);
      if (!icon.isEmpty()) return icon.resize({ width: 16, height: 16 });
    }
  }
  return nativeImage.createEmpty();
}

function rebuildTrayMenu(): void {
  if (!tray) return;

  const hotkeySubmenu = HOTKEY_OPTIONS.map(opt => ({
    label: opt.label,
    type: "radio" as const,
    checked: opt.id === activeHotkeyId,
    click: () => {
      activeHotkeyId = opt.id;
      saveHotkeyId(opt.id);
      pttActive = false;
      rebuildTrayMenu();
    }
  }));

  const contextMenu = Menu.buildFromTemplate([
    { label: "Gravar / Parar", click: toggleRecording },
    { type: "separator" },
    { label: "Atalho de gravacao", submenu: hotkeySubmenu },
    { type: "separator" },
    {
      label: "Sempre no topo",
      type: "checkbox",
      checked: alwaysOnTop,
      click: (item) => {
        alwaysOnTop = item.checked;
        mainWindow?.setAlwaysOnTop(alwaysOnTop, alwaysOnTop ? "screen-saver" : "normal");
      }
    },
    {
      label: "Colar automaticamente ao parar",
      type: "checkbox",
      checked: autoPaste,
      click: (item) => { autoPaste = item.checked; }
    },
    {
      label: "Iniciar com o Windows",
      type: "checkbox",
      checked: getAutoLaunch(),
      click: (item) => {
        saveAutoLaunch(item.checked);
        app.setLoginItemSettings({ openAtLogin: item.checked });
      }
    },
    { type: "separator" },
    { label: "Sair", click: () => app.quit() }
  ]);

  tray.setContextMenu(contextMenu);
}

function createTray(): void {
  tray = new Tray(getTrayIcon());
  tray.setToolTip("RADFLOW - Clique direito para opcoes");
  tray.on("double-click", toggleRecording);
  rebuildTrayMenu();
}

// ---- App lifecycle ----

app.on("second-instance", () => {
  if (mainWindow) {
    if (!mainWindow.isVisible()) mainWindow.show();
    mainWindow.focus();
  }
});

app.whenReady().then(async () => {
  initWin32();

  apiPort = await startApiServer();
  console.log(`RADFLOW API on port ${apiPort}`);

  // IPC handlers
  ipcMain.handle("widget:api-port", () => apiPort);

  ipcMain.on("widget:final-text", async (_event, text: string) => {
    if (text && text.trim()) {
      if (autoPaste) {
        await injectText(text);
      } else {
        clipboard.writeText(text);
      }
    }
    hideWidget();
  });

  ipcMain.on("widget:copy-text", (_event, text: string) => {
    if (text) clipboard.writeText(text);
  });

  ipcMain.on("widget:hide", () => hideWidget());

  ipcMain.on("widget:close", () => app.quit());

  ipcMain.handle("widget:has-api-key", () => true);

  ipcMain.handle("widget:save-api-key", (_event, key: string) => {
    saveApiKey(key);
    return true;
  });

  ipcMain.on("widget:resize", (_event, height: number) => {
    if (!mainWindow) return;
    const h = Math.max(WIN_H_MIN, Math.min(WIN_H_MAX, Math.round(height)));
    const [w] = mainWindow.getSize();
    mainWindow.setSize(w, h);
  });

  // Audio device selection
  ipcMain.handle("widget:get-audio-device", () => getSelectedAudioDeviceId());
  ipcMain.handle("widget:save-audio-device", (_event, id: string) => {
    saveSelectedAudioDeviceId(id);
  });

  // Sound
  ipcMain.handle("widget:get-sound-enabled", () => getSoundEnabled());
  ipcMain.handle("widget:set-sound-enabled", (_event, enabled: boolean) => {
    saveSoundEnabled(enabled);
  });

  // Hotkey
  ipcMain.handle("widget:get-hotkey", () => activeHotkeyId);
  ipcMain.handle("widget:get-hotkey-options", () =>
    HOTKEY_OPTIONS.map(h => ({ id: h.id, label: h.label, mode: h.mode }))
  );
  ipcMain.handle("widget:set-hotkey", (_event, id: string) => {
    if (HOTKEY_OPTIONS.some(h => h.id === id)) {
      activeHotkeyId = id;
      saveHotkeyId(id);
      pttActive = false;
      rebuildTrayMenu();
    }
  });

  // Auto-launch
  ipcMain.handle("widget:get-auto-launch", () => getAutoLaunch());
  ipcMain.handle("widget:set-auto-launch", (_event, enabled: boolean) => {
    saveAutoLaunch(enabled);
    app.setLoginItemSettings({ openAtLogin: enabled });
  });

  // Apply saved auto-launch setting on startup
  app.setLoginItemSettings({ openAtLogin: getAutoLaunch() });

  createWindow();
  createTray();
  setupKeyboardHook();

  console.log(`Window visible: ${mainWindow?.isVisible()}, bounds: ${JSON.stringify(mainWindow?.getBounds())}`);
});

app.on("will-quit", () => {
  uIOhook.stop();
});

app.on("window-all-closed", () => {});
