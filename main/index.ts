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
let keyboardHookStarted = false;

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

/** Non-null main window only if it still exists (avoids "Object has been destroyed"). */
function mainWindowIfAlive(): BrowserWindow | null {
  if (mainWindow !== null && !mainWindow.isDestroyed()) {
    return mainWindow;
  }
  return null;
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

  mainWindow.on("closed", () => {
    mainWindow = null;
  });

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
  const win = mainWindowIfAlive();
  if (isRecording || !win) return;

  const now = Date.now();
  if (now - lastToggleTime < TOGGLE_COOLDOWN_MS) return;
  lastToggleTime = now;

  saveForegroundWindow();

  isRecording = true;
  win.setSize(WIN_W, WIN_H_MIN);
  win.show();
  win.moveTop();
  win.focus();
  const bounds = win.getBounds();
  console.log(`Recording started — visible:${win.isVisible()} bounds:${JSON.stringify(bounds)}`);
  win.webContents.send("widget:start-recording");
}

function stopRecording(): void {
  if (!isRecording) return;

  isRecording = false;
  lastToggleTime = Date.now(); // reset cooldown so next start waits

  const win = mainWindowIfAlive();
  if (!win) return;
  // DON'T hide here — wait for renderer to send final-text, then hide
  win.webContents.send("widget:stop-and-paste");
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
  const win = mainWindowIfAlive();
  if (win?.isVisible()) {
    win.hide();
  }
  isRecording = false;
}

// ---- Keyboard hook (uiohook-napi) ----

const pressedKeys = new Set<number>();
let pttActive = false; // separate flag to track PTT hold state

/** Match uiohook keycodes; Ctrl/Shift/Alt/Win accept left or right physical key. */
function keySatisfied(keycode: number, pressed: Set<number>): boolean {
  switch (keycode) {
    case UiohookKey.Ctrl:
      return pressed.has(UiohookKey.Ctrl) || pressed.has(UiohookKey.CtrlRight);
    case UiohookKey.Shift:
      return pressed.has(UiohookKey.Shift) || pressed.has(UiohookKey.ShiftRight);
    case UiohookKey.Alt:
      return pressed.has(UiohookKey.Alt) || pressed.has(UiohookKey.AltRight);
    case UiohookKey.Meta:
      return pressed.has(UiohookKey.Meta) || pressed.has(UiohookKey.MetaRight);
    default:
      return pressed.has(keycode);
  }
}

function hotkeySatisfied(hk: HotkeyDef): boolean {
  return hk.keys.every(k => keySatisfied(k, pressedKeys));
}

function hotkeyAnyKeyReleased(hk: HotkeyDef): boolean {
  return hk.keys.some(k => !keySatisfied(k, pressedKeys));
}

function setupKeyboardHook(): void {
  uIOhook.on("keydown", (e) => {
    pressedKeys.add(e.keycode);

    const hk = getActiveHotkey();
    if (!hotkeySatisfied(hk)) return;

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
      if (hotkeyAnyKeyReleased(hk)) {
        pttActive = false;
        stopRecording();
      }
    }
  });

  try {
    uIOhook.start();
    keyboardHookStarted = true;
    console.log("Keyboard hook started (uiohook-napi)");
  } catch (err) {
    console.error("Keyboard hook failed to start:", err);
  }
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
        const win = mainWindowIfAlive();
        if (win) {
          win.setAlwaysOnTop(alwaysOnTop, alwaysOnTop ? "screen-saver" : "normal");
        }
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
  const win = mainWindowIfAlive();
  if (!win) return;
  if (!win.isVisible()) win.show();
  win.focus();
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
    const win = mainWindowIfAlive();
    if (!win) return;
    const h = Math.max(WIN_H_MIN, Math.min(WIN_H_MAX, Math.round(height)));
    const [w] = win.getSize();
    win.setSize(w, h);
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

  const bootWin = mainWindowIfAlive();
  if (bootWin) {
    console.log(`Window visible: ${bootWin.isVisible()}, bounds: ${JSON.stringify(bootWin.getBounds())}`);
  }
});

app.on("will-quit", () => {
  if (!keyboardHookStarted) return;
  try {
    uIOhook.stop();
  } catch (err) {
    console.error("Keyboard hook stop failed (ignored):", err);
  }
});

app.on("window-all-closed", () => {});
