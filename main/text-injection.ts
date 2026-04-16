import { clipboard } from "electron";

let koffi: typeof import("koffi") | null = null;
let user32: {
  GetForegroundWindow: () => number;
  SetForegroundWindow: (hwnd: number) => number;
  SendInput: (count: number, inputs: Buffer, size: number) => number;
} | null = null;

let savedHwnd: number = 0;

export function initWin32(): boolean {
  if (user32) return true;
  try {
    koffi = require("koffi") as typeof import("koffi");
    const lib = koffi.load("user32.dll");

    // Use intptr for HWND — works on both 32 and 64 bit
    user32 = {
      GetForegroundWindow: lib.func("intptr __stdcall GetForegroundWindow()"),
      SetForegroundWindow: lib.func("int __stdcall SetForegroundWindow(intptr hwnd)"),
      SendInput: lib.func("uint32 __stdcall SendInput(uint32 cInputs, void *pInputs, int cbSize)")
    };

    // Test it immediately
    const testHwnd = user32.GetForegroundWindow();
    console.log(`Win32 loaded. Test GetForegroundWindow: ${testHwnd}`);
    return true;
  } catch (err) {
    console.warn("koffi not available:", err);
    user32 = null;
    return false;
  }
}

export function saveForegroundWindow(): void {
  if (!user32) {
    console.warn("saveForegroundWindow: Win32 not loaded");
    return;
  }
  try {
    savedHwnd = user32.GetForegroundWindow();
    console.log(`Saved HWND: ${savedHwnd}`);
  } catch (err) {
    console.warn("GetForegroundWindow failed:", err);
    savedHwnd = 0;
  }
}

export function getForegroundHwndId(): number | null {
  if (!user32) return null;
  try {
    return user32.GetForegroundWindow();
  } catch {
    return null;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const INPUT_KEYBOARD = 1;
const KEYEVENTF_KEYUP = 0x0002;

function buildKeyInput(vk: number, flags: number): Buffer {
  // INPUT struct: type(4) + pad(4) + KEYBDINPUT(wVk:2 + wScan:2 + dwFlags:4 + time:4 + dwExtraInfo:8) + pad(8) = 40 bytes on x64
  const buf = Buffer.alloc(40, 0);
  buf.writeUInt32LE(INPUT_KEYBOARD, 0); // type
  buf.writeUInt16LE(vk, 8);             // wVk
  buf.writeUInt16LE(0, 10);             // wScan
  buf.writeUInt32LE(flags, 12);         // dwFlags
  return buf;
}

function simulateCtrlV(): boolean {
  if (!user32) return false;

  try {
    // Release any stuck modifier keys first
    const releaseMods = Buffer.concat([
      buildKeyInput(0x11, KEYEVENTF_KEYUP), // VK_CONTROL
      buildKeyInput(0x10, KEYEVENTF_KEYUP), // VK_SHIFT
      buildKeyInput(0x5B, KEYEVENTF_KEYUP), // VK_LWIN
      buildKeyInput(0x5C, KEYEVENTF_KEYUP), // VK_RWIN
      buildKeyInput(0x12, KEYEVENTF_KEYUP), // VK_MENU (Alt)
    ]);
    user32.SendInput(5, releaseMods, 40);

    // Send Ctrl+V
    const ctrlV = Buffer.concat([
      buildKeyInput(0x11, 0),               // Ctrl down
      buildKeyInput(0x56, 0),               // V down
      buildKeyInput(0x56, KEYEVENTF_KEYUP), // V up
      buildKeyInput(0x11, KEYEVENTF_KEYUP), // Ctrl up
    ]);
    const sent = user32.SendInput(4, ctrlV, 40);
    console.log(`Ctrl+V sent: ${sent} inputs`);
    return sent === 4;
  } catch (err) {
    console.warn("SendInput failed:", err);
    return false;
  }
}

const incQueue: string[] = [];
let incPumping = false;

async function pasteChunk(text: string): Promise<void> {
  if (!user32 || savedHwnd === 0) return;
  clipboard.writeText(text);
  try {
    user32.SetForegroundWindow(savedHwnd);
    await sleep(30);
    simulateCtrlV();
  } catch (err) {
    console.warn("pasteChunk error:", err);
  }
}

export async function injectIncremental(text: string): Promise<void> {
  if (!text) return;
  incQueue.push(text);
  if (incPumping) return;
  incPumping = true;
  try {
    while (incQueue.length) {
      const chunk = incQueue.shift()!;
      await pasteChunk(chunk);
    }
  } finally {
    incPumping = false;
  }
}

export async function injectText(text: string): Promise<void> {
  // Single newline for paragraphs (Word adds extra spacing for \n\n)
  // Add trailing space so next typed text doesn't glue
  const pasteText = text.replace(/\n{2,}/g, "\n") + " ";
  clipboard.writeText(pasteText);
  console.log(`Clipboard: ${text.length} chars`);

  if (!user32 || savedHwnd === 0) {
    console.log(`No target window (user32=${!!user32}, hwnd=${savedHwnd})`);
    return;
  }

  try {
    // Restore focus
    const result = user32.SetForegroundWindow(savedHwnd);
    console.log(`SetForegroundWindow(${savedHwnd}): ${result}`);

    // Minimal wait for focus switch
    await sleep(50);

    // Paste
    simulateCtrlV();
  } catch (err) {
    console.warn("injectText error:", err);
  }
}
