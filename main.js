import {
  app, BrowserWindow, Tray, Menu, globalShortcut,
  ipcMain, clipboard, nativeImage, shell, systemPreferences, Notification, dialog,
} from 'electron';
import { generateText, streamText } from 'ai';
import { createOpenAI } from '@ai-sdk/openai';
import { createAnthropic } from '@ai-sdk/anthropic';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { initUpdater, checkForUpdates, startUpdateChecker } from './updater.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_ICON_PATH = path.join(__dirname, 'assets', 'app-icon.png');
const APP_NAME = 'TextSnap';

// Lets a dev build run next to the installed app without sharing its config.
if (process.env.TEXTSNAP_USER_DATA) app.setPath('userData', process.env.TEXTSNAP_USER_DATA);

// A second launch (Finder, Spotlight, `open`) should surface the running
// instance instead of adding another menu bar icon.
const hasInstanceLock = app.requestSingleInstanceLock();
if (!hasInstanceLock) app.quit();

let tray = null;
let settingsWindow = null;
let updateStatus = null;
let currentAbortController = null;
let config = null;
let sourceApp = null;
let tutorialActive = false;
const TRAY_ICON_VERSION = 'v7';

// --------------- Config ---------------

const CONFIG_PATH = path.join(app.getPath('userData'), 'config.json');

const DEFAULT_CONFIG = {
  models: [],
  activeModelId: null,
  prompts: [
    {
      id: 'improve',
      name: 'Improve Writing',
      system: 'You are a concise writing assistant. Return only the improved text with no preamble or explanation.',
      template: 'Improve the following text:\n\n{text}',
    },
    {
      id: 'grammar',
      name: 'Fix Grammar',
      system: 'You are a grammar expert. Return only the corrected text with no preamble or explanation.',
      template: 'Fix the grammar and spelling in the following text:\n\n{text}',
    },
    {
      id: 'concise',
      name: 'Make Concise',
      system: 'You are a concise writing assistant. Return only the shortened text with no preamble or explanation.',
      template: 'Make the following text more concise while preserving its meaning:\n\n{text}',
    },
    {
      id: 'friendly',
      name: 'Make Friendly',
      system: 'You are a friendly writing assistant. Return only the rewritten text with no preamble or explanation.',
      template: 'Rewrite the following text in a friendlier, warmer tone:\n\n{text}',
    },
    {
      id: 'professional',
      name: 'Make Professional',
      system: 'You are a professional writing assistant. Return only the rewritten text with no preamble or explanation.',
      template: 'Rewrite the following text in a more professional tone:\n\n{text}',
    },
    {
      id: 'simplify',
      name: 'Simplify',
      system: 'You are a writing assistant that simplifies text. Return only the simplified text with no preamble or explanation.',
      template: 'Simplify the following text so it is easy to understand:\n\n{text}',
    },
  ],
  activePromptId: 'improve',
  shortcuts: {
    trigger: 'CommandOrControl+Shift+K',
  },
  onboardingStep: 'setup',
  onboardingComplete: false,
};

function loadConfig() {
  try {
    if (fs.existsSync(CONFIG_PATH)) {
      const data = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf-8'));
      config = { ...DEFAULT_CONFIG, ...data };
      if (!config.prompts?.length) config.prompts = DEFAULT_CONFIG.prompts;
      let migrated = false;
      if (config.shortcuts?.trigger === 'CommandOrControl+Shift+I') {
        config.shortcuts.trigger = 'CommandOrControl+Shift+K';
        migrated = true;
      }
      if (data.onboardingComplete === undefined && data.onboardingStep === undefined) {
        config.onboardingComplete = config.models.length > 0;
        config.onboardingStep = config.onboardingComplete ? 'done' : 'setup';
        migrated = true;
      }
      if (migrated) saveConfig();
    } else {
      config = structuredClone(DEFAULT_CONFIG);
      saveConfig();
    }
  } catch {
    config = structuredClone(DEFAULT_CONFIG);
  }
}

function saveConfig() {
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(config, null, 2));
}

// --------------- AI Provider ---------------

// AI SDK v4 always sends `temperature: 0`. Newer models (Claude Sonnet 5.5,
// GPT-6, ...) reject any non-default temperature, so drop it and let each
// provider use its own default.
async function fetchWithoutTemperature(url, init) {
  if (typeof init?.body === 'string') {
    try {
      const body = JSON.parse(init.body);
      if (body && typeof body === 'object' && 'temperature' in body) {
        delete body.temperature;
        init = { ...init, body: JSON.stringify(body) };
      }
    } catch {
      // Not JSON; send as-is.
    }
  }
  return fetch(url, init);
}

function createModel(modelConfig) {
  const { provider, apiKey, baseURL, modelId } = modelConfig;
  const fetch = fetchWithoutTemperature;
  switch (provider) {
    case 'openai': {
      const opts = { apiKey, fetch };
      if (baseURL) opts.baseURL = baseURL;
      return createOpenAI(opts)(modelId);
    }
    case 'openai-compatible': {
      const opts = { apiKey, fetch, compatibility: 'compatible' };
      if (baseURL) opts.baseURL = baseURL;
      return createOpenAI(opts)(modelId);
    }
    case 'anthropic':
      return createAnthropic({ apiKey, fetch })(modelId);
    case 'google':
      return createGoogleGenerativeAI({ apiKey, fetch })(modelId);
    default:
      throw new Error(`Unknown provider: ${provider}`);
  }
}

// --------------- Settings Window ---------------

const SETTINGS_PANES = ['general', 'models', 'prompts'];

// Menu bar apps have no Dock icon, so a settings window easily gets lost
// behind other apps. Show the Dock icon (and the app menu) only while the
// window is open, so it behaves like a normal window: ⌘Tab, ⌘W, ⌘Q, ⌘C/⌘V.
async function revealSettingsWindow() {
  if (!settingsWindow || settingsWindow.isDestroyed()) return;
  try {
    await app.dock?.show();
  } catch {
    // Dock is optional; the window still works without it.
  }
  if (!settingsWindow || settingsWindow.isDestroyed()) return;
  if (settingsWindow.isMinimized()) settingsWindow.restore();
  settingsWindow.show();
  settingsWindow.focus();
  app.focus({ steal: true });
}

function openSettings(pane) {
  const target = SETTINGS_PANES.includes(pane) ? pane : null;

  if (settingsWindow && !settingsWindow.isDestroyed()) {
    if (target) settingsWindow.webContents.send('show-pane', target);
    revealSettingsWindow();
    return;
  }

  settingsWindow = new BrowserWindow({
    width: 780,
    height: 580,
    minWidth: 660,
    minHeight: 480,
    show: false,
    title: `${APP_NAME} Settings`,
    icon: fs.existsSync(APP_ICON_PATH) ? APP_ICON_PATH : undefined,
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 18, y: 18 },
    vibrancy: 'sidebar',
    visualEffectState: 'followWindow',
    backgroundColor: '#00000000',
    fullscreenable: false,
    maximizable: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      acceptFirstMouse: true,
    },
  });

  const { webContents } = settingsWindow;
  webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  webContents.on('will-navigate', (e) => e.preventDefault());

  settingsWindow.loadFile('settings.html', target ? { query: { pane: target } } : undefined);
  settingsWindow.once('ready-to-show', revealSettingsWindow);
  settingsWindow.on('closed', () => {
    settingsWindow = null;
    tutorialActive = false;
    // Back to a pure menu bar app. Re-register in case the window was
    // closed while recording a new shortcut (which suspends it).
    app.dock?.hide();
    registerShortcuts({ silent: true });
  });
}

function notifyConfigChanged() {
  if (settingsWindow && !settingsWindow.isDestroyed()) {
    settingsWindow.webContents.send('config-changed', config);
  }
}

function buildAppMenu() {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    {
      label: APP_NAME,
      submenu: [
        { role: 'about', label: `About ${APP_NAME}` },
        { label: 'Check for Updates…', click: () => checkForUpdates({ interactive: true }) },
        { type: 'separator' },
        { label: 'Settings…', accelerator: 'CommandOrControl+,', click: () => openSettings() },
        { type: 'separator' },
        { role: 'hide', label: `Hide ${APP_NAME}` },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit', label: `Quit ${APP_NAME}` },
      ],
    },
    { role: 'editMenu' },
    {
      role: 'window',
      submenu: [
        { role: 'close' },
        { role: 'minimize' },
        { type: 'separator' },
        { role: 'front' },
      ],
    },
  ]));
}

// --------------- Tray ---------------

function ensureTrayIcon() {
  const iconDir = path.join(app.getPath('userData'), 'tray-icons');
  const iconPath = path.join(iconDir, `iconTemplate-${TRAY_ICON_VERSION}.png`);
  const icon2xPath = path.join(iconDir, `iconTemplate-${TRAY_ICON_VERSION}@2x.png`);

  fs.mkdirSync(iconDir, { recursive: true });

  const makePng = (w, h, drawFn) => {
    const px = new Uint8Array(w * h * 4);
    const set = (x, y, a = 255) => {
      if (x >= 0 && x < w && y >= 0 && y < h) {
        const i = (y * w + x) * 4;
        px[i] = 255; px[i + 1] = 255; px[i + 2] = 255; px[i + 3] = a;
      }
    };
    drawFn(set, w);

    const raw = Buffer.alloc((w * 4 + 1) * h);
    for (let y = 0; y < h; y++) {
      const r = y * (w * 4 + 1);
      raw[r] = 0;
      for (let x = 0; x < w; x++) {
        const s = (y * w + x) * 4, d = r + 1 + x * 4;
        raw[d] = px[s]; raw[d + 1] = px[s + 1]; raw[d + 2] = px[s + 2]; raw[d + 3] = px[s + 3];
      }
    }

    const crc32 = (b) => { let c = 0xffffffff; for (let i = 0; i < b.length; i++) { c ^= b[i]; for (let j = 0; j < 8; j++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0); } return (c ^ 0xffffffff) >>> 0; };
    const chunk = (type, data) => { const t = Buffer.from(type), td = Buffer.concat([t, data]), len = Buffer.alloc(4), crc = Buffer.alloc(4); len.writeUInt32BE(data.length); crc.writeUInt32BE(crc32(td)); return Buffer.concat([len, td, crc]); };
    const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;

    return Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
    ]);
  };

  const drawIcon = (set, sz) => {
    const s = sz / 22;
    const r = Math.round;
    const line = (x0, y0, x1, y1, t = 1) => {
      const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1);
      for (let i = 0; i <= steps; i++) {
        const frac = i / steps;
        const cx = Math.round(x0 + (x1 - x0) * frac);
        const cy = Math.round(y0 + (y1 - y0) * frac);
        for (let dx = -t; dx <= t; dx++) {
          for (let dy = -t; dy <= t; dy++) {
            set(cx + dx, cy + dy);
          }
        }
      }
    };

    const sparkle = (ncx, ncy, nr) => {
      const cix = r(ncx * s);
      const ciy = r(ncy * s);
      const rad = nr * s;
      const ri = Math.floor(rad) + 1;
      const exp = 2 / 3;
      const thr = Math.pow(rad, exp);
      for (let yy = -ri; yy <= ri; yy++) {
        for (let xx = -ri; xx <= ri; xx++) {
          if (Math.pow(Math.abs(xx), exp) + Math.pow(Math.abs(yy), exp) <= thr) {
            set(cix + xx, ciy + yy);
          }
        }
      }
    };

    const tText = Math.max(0, r(0.55 * s));

    // Lines of text.
    line(r(3 * s), r(12.5 * s), r(12 * s), r(12.5 * s), tText);
    line(r(3 * s), r(16 * s), r(14 * s), r(16 * s), tText);
    line(r(3 * s), r(19.5 * s), r(9 * s), r(19.5 * s), tText);
    // Magic sparkle.
    sparkle(15.5, 6.5, 5.4);
  };

  fs.writeFileSync(iconPath, makePng(22, 22, drawIcon));
  fs.writeFileSync(icon2xPath, makePng(44, 44, drawIcon));
  return iconPath;
}

function createTray() {
  // Prefer a fresh generated icon each launch to avoid stale tray icon caches.
  const icon = nativeImage.createFromPath(ensureTrayIcon());
  icon.setTemplateImage(true);
  tray = new Tray(icon);
  tray.setToolTip(APP_NAME);

  // Build the menu on every click so it always reflects the current
  // shortcut, prompt, model, permission and update state. Left and right
  // click both open it, like every other menu bar extra.
  const popUp = () => tray.popUpContextMenu(buildTrayMenu());
  tray.on('click', popUp);
  tray.on('right-click', popUp);
}

function setActiveItem(kind, id) {
  if (kind === 'prompt') config.activePromptId = id;
  else config.activeModelId = id;
  saveConfig();
  notifyConfigChanged();
}

function buildTrayMenu() {
  const needsSetup = !config.onboardingComplete || !config.models.length;
  const trusted = isAccessibilityTrusted();
  const activePrompt = config.prompts.find((p) => p.id === config.activePromptId);
  const activeModel = config.models.find((m) => m.id === config.activeModelId);
  const template = [];

  if (needsSetup) {
    template.push(
      { label: `Finish Setting Up ${APP_NAME}…`, click: () => openSettings(config.onboardingComplete ? 'models' : undefined) },
      { type: 'separator' },
    );
  } else if (!trusted) {
    template.push(
      { label: 'Allow Accessibility Access…', click: () => openAccessibilitySettings() },
      { type: 'separator' },
    );
  }

  template.push(
    {
      label: 'Improve Selected Text',
      accelerator: config.shortcuts.trigger,
      // Shown for reference only; the global shortcut does the real work.
      registerAccelerator: false,
      enabled: !needsSetup,
      click: () => triggerImprove(),
    },
    { type: 'separator' },
    {
      label: 'Prompt',
      sublabel: activePrompt?.name,
      enabled: config.prompts.length > 0,
      submenu: config.prompts.length
        ? config.prompts.map((p) => ({
          label: p.name,
          type: 'radio',
          checked: p.id === config.activePromptId,
          click: () => setActiveItem('prompt', p.id),
        }))
        : [{ label: 'No prompts', enabled: false }],
    },
    {
      label: 'Model',
      sublabel: activeModel?.name,
      submenu: [
        ...config.models.map((m) => ({
          label: m.name,
          type: 'radio',
          checked: m.id === config.activeModelId,
          click: () => setActiveItem('model', m.id),
        })),
        ...(config.models.length ? [{ type: 'separator' }] : []),
        { label: 'Manage Models…', click: () => openSettings('models') },
      ],
    },
    { type: 'separator' },
  );

  if (updateStatus) template.push({ label: updateStatus, enabled: false });
  template.push(
    { label: 'Settings…', accelerator: 'CommandOrControl+,', registerAccelerator: false, click: () => openSettings() },
    { label: 'Check for Updates…', click: () => checkForUpdates({ interactive: true }) },
    { type: 'separator' },
    { label: `Quit ${APP_NAME}`, accelerator: 'CommandOrControl+Q', registerAccelerator: false, click: () => app.quit() },
  );

  return Menu.buildFromTemplate(template);
}

// --------------- Shortcuts ---------------

function tryRegisterShortcut(accelerator) {
  try {
    return { ok: globalShortcut.register(accelerator, triggerImprove) };
  } catch (e) {
    return { ok: false, reason: e.message };
  }
}

function registerShortcuts({ silent = false } = {}) {
  globalShortcut.unregisterAll();
  const shortcut = config.shortcuts.trigger;
  const { ok, reason } = tryRegisterShortcut(shortcut);
  if (!ok && !silent) {
    reportError(
      'Shortcut not available',
      `${shortcut.replace('CommandOrControl', 'Cmd')} couldn't be registered${reason ? ` (${reason})` : ''}. Another app may be using it. Click to pick a different shortcut in Settings.`,
      () => openSettings('general'),
    );
  }
  return ok;
}

// --------------- Permissions ---------------

function isAccessibilityTrusted() {
  if (process.platform !== 'darwin') return true;
  return systemPreferences.isTrustedAccessibilityClient(false);
}

function promptAccessibilityTrust() {
  if (process.platform !== 'darwin') return true;
  return systemPreferences.isTrustedAccessibilityClient(true);
}

const ACCESSIBILITY_SETTINGS_URL =
  'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility';

// --------------- Error Reporting ---------------

const LOG_PATH = path.join(app.getPath('userData'), 'textsnap.log');
// Keep references so notifications aren't garbage-collected before a click.
const activeNotifications = new Set();

function logLine(level, message) {
  const line = `${new Date().toISOString()} [${level}] ${message}\n`;
  try {
    fs.appendFileSync(LOG_PATH, line);
  } catch {
    // Logging must never break the app.
  }
}

// Show which step of the improve flow failed and why. `onClick` lets the
// notification jump straight to the place the user can fix it.
function reportError(step, detail, onClick = () => openSettings()) {
  const message = String(detail || 'Unknown error').trim();
  console.error(`[${step}] ${message}`);
  logLine('error', `${step}: ${message}`);

  if (!Notification.isSupported()) {
    dialog.showErrorBox(`TextSnap: ${step}`, message);
    return;
  }
  const notification = new Notification({
    title: `TextSnap: ${step}`,
    body: message.length > 240 ? `${message.slice(0, 237)}...` : message,
  });
  activeNotifications.add(notification);
  const release = () => activeNotifications.delete(notification);
  notification.on('click', () => {
    release();
    onClick?.();
  });
  notification.on('close', release);
  notification.show();
}

function openAccessibilitySettings() {
  shell.openExternal(ACCESSIBILITY_SETTINGS_URL);
}

// Pull a readable reason out of AI SDK / provider errors.
function describeApiError(e, modelConfig) {
  const label = modelConfig.name || modelConfig.modelId;
  let reason = e?.message || String(e);
  if (e?.responseBody) {
    try {
      const body = JSON.parse(e.responseBody);
      reason = body?.error?.message || body?.message || reason;
    } catch {
      // Keep the SDK's message.
    }
  }
  if (e?.cause?.code) reason = `${reason} (${e.cause.code})`;
  const status = e?.statusCode ? `${e.statusCode} ` : '';
  return `${label}: ${status}${reason}`;
}

function runOsascript(script) {
  return new Promise((resolve, reject) => {
    execFile('osascript', ['-e', script], { encoding: 'utf8' }, (err, stdout, stderr) => {
      if (err) {
        reject(new Error((stderr || err.message).trim()));
      } else {
        resolve(stdout.trim());
      }
    });
  });
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// --------------- Text Capture & Improve ---------------

function triggerImprove() {
  if (tutorialActive && settingsWindow && !settingsWindow.isDestroyed()) {
    settingsWindow.webContents.send('tutorial-shortcut');
    return;
  }
  runImprove().catch((e) => reportError('Unexpected error', e?.message || e));
}

async function runImprove() {
  const modelConfig = config.models.find((m) => m.id === config.activeModelId);
  if (!modelConfig) {
    reportError('No model selected', 'Add a model in Settings and make it active. Click to open Settings.', () => openSettings('models'));
    return;
  }
  const prompt = config.prompts.find((p) => p.id === config.activePromptId);
  if (!prompt) {
    reportError('No prompt selected', 'Pick a prompt in Settings. Click to open Settings.', () => openSettings('prompts'));
    return;
  }
  if (!isAccessibilityTrusted()) {
    reportError(
      'Accessibility permission needed',
      'TextSnap needs Accessibility access to copy and paste your text. Click to open System Settings, enable TextSnap, then try again.',
      openAccessibilitySettings,
    );
    return;
  }

  // 1. Remember which app to paste back into.
  sourceApp = null;
  try {
    const appName = await runOsascript(
      'tell application "System Events" to get name of first application process whose frontmost is true',
    );
    if (appName && appName !== 'Electron' && appName !== app.name) sourceApp = appName;
  } catch (e) {
    reportError(
      'Couldn’t detect the active app',
      `${e.message}\nAllow TextSnap to control "System Events" in System Settings › Privacy & Security › Automation.`,
      openAccessibilitySettings,
    );
    return;
  }
  if (!sourceApp) {
    reportError('Couldn’t detect the active app', 'Click into the text you want to improve, then press the shortcut again.', null);
    return;
  }

  // 2. Copy the selection. Clear the clipboard first so we can tell "nothing
  // selected" apart from "selection equals what was already copied".
  const savedClipboard = clipboard.readText();
  clipboard.clear();
  let selectedText = '';
  try {
    await sleep(150);
    await runOsascript('tell application "System Events" to keystroke "c" using command down');
    await sleep(250);
    selectedText = clipboard.readText();
  } catch (e) {
    clipboard.writeText(savedClipboard);
    reportError('Couldn’t copy the selected text', e.message, openAccessibilitySettings);
    return;
  }
  clipboard.writeText(savedClipboard);

  if (!selectedText.trim()) {
    reportError('No text selected', `Select some text in ${sourceApp}, then press the shortcut again.`, null);
    return;
  }

  // 3. Ask the model.
  const result = await improveText(selectedText, modelConfig, prompt);
  if (result == null) return;

  // 4. Paste the result back.
  clipboard.writeText(result);
  try {
    await runOsascript(`tell application "${sourceApp.replace(/"/g, '\\"')}" to activate`);
    await sleep(300);
    await runOsascript('tell application "System Events" to keystroke "v" using command down');
  } catch (e) {
    reportError(
      'Couldn’t paste the result',
      `${e.message}\nThe improved text is on your clipboard. Paste it with ⌘V.`,
      null,
    );
  }
}

// Returns the improved text, or null if it failed (after reporting why).
async function improveText(text, modelConfig, prompt) {
  if (currentAbortController) {
    currentAbortController.abort();
  }
  const controller = new AbortController();
  currentAbortController = controller;

  try {
    const { text: result } = await generateText({
      model: createModel(modelConfig),
      system: prompt.system,
      prompt: prompt.template.replace('{text}', text),
      abortSignal: controller.signal,
    });
    if (!result?.trim()) {
      reportError('Empty response', `${modelConfig.name || modelConfig.modelId} returned no text. Try again or pick another model.`, () => openSettings('models'));
      return null;
    }
    return result;
  } catch (e) {
    if (e?.name === 'AbortError' || controller.signal.aborted) return null;
    reportError('AI request failed', describeApiError(e, modelConfig), () => openSettings('models'));
    return null;
  } finally {
    if (currentAbortController === controller) currentAbortController = null;
  }
}

// --------------- IPC ---------------

ipcMain.handle('get-config', () => config);
ipcMain.handle('get-default-prompts', () => structuredClone(DEFAULT_CONFIG.prompts));

ipcMain.handle('get-app-info', () => ({
  name: APP_NAME,
  version: app.getVersion(),
  isPackaged: app.isPackaged,
}));

ipcMain.handle('save-config', (_, newConfig) => {
  const previousShortcut = config.shortcuts?.trigger;
  config = newConfig;
  saveConfig();
  if (config.shortcuts?.trigger !== previousShortcut) registerShortcuts();
  return true;
});

// Validates a new shortcut by registering it. If macOS or another app
// already owns it, keep the old one and tell the settings window why.
ipcMain.handle('set-shortcut', (_, accelerator) => {
  const previous = config.shortcuts.trigger;
  globalShortcut.unregisterAll();
  const { ok, reason } = tryRegisterShortcut(accelerator);
  if (!ok) {
    tryRegisterShortcut(previous);
    if (reason) logLine('error', `Shortcut ${accelerator}: ${reason}`);
    return {
      ok: false,
      error: reason
        ? 'That key combination isn’t supported. Try another.'
        : 'That shortcut is already used by macOS or another app. Try another.',
    };
  }
  config.shortcuts.trigger = accelerator;
  saveConfig();
  return { ok: true };
});

// Pause the global shortcut while the user records a new one, so pressing
// the current combination doesn't fire a rewrite.
ipcMain.handle('suspend-shortcuts', (_, suspended) => {
  if (suspended) globalShortcut.unregisterAll();
  else registerShortcuts({ silent: true });
  return true;
});

ipcMain.handle('get-login-item', () => ({
  // Registering the dev Electron binary as a login item would be wrong.
  supported: app.isPackaged,
  openAtLogin: app.isPackaged ? app.getLoginItemSettings().openAtLogin : false,
}));

ipcMain.handle('set-login-item', (_, openAtLogin) => {
  if (!app.isPackaged) return false;
  app.setLoginItemSettings({ openAtLogin: Boolean(openAtLogin) });
  return app.getLoginItemSettings().openAtLogin;
});

ipcMain.handle('check-for-updates', () => checkForUpdates({ interactive: true }));

ipcMain.handle('test-model', async (_, modelConfig) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);
  try {
    await generateText({
      model: createModel(modelConfig),
      prompt: 'Reply with the single word: OK',
      abortSignal: controller.signal,
      maxRetries: 0,
    });
    return { ok: true };
  } catch (e) {
    if (controller.signal.aborted) return { ok: false, error: 'No response after 20 seconds.' };
    return { ok: false, error: describeApiError(e, modelConfig) };
  } finally {
    clearTimeout(timer);
  }
});

ipcMain.handle('open-settings', (_, pane) => openSettings(pane));
ipcMain.handle('open-external', (_, url) => shell.openExternal(url));

ipcMain.handle('check-accessibility', () => isAccessibilityTrusted());
ipcMain.handle('prompt-accessibility', () => promptAccessibilityTrust());
ipcMain.handle('open-accessibility-settings', () => shell.openExternal(ACCESSIBILITY_SETTINGS_URL));

ipcMain.handle('relaunch-app', () => {
  app.relaunch();
  app.exit(0);
});

ipcMain.handle('set-tutorial-active', (_, active) => {
  tutorialActive = Boolean(active);
  return true;
});

ipcMain.handle('improve-text', async (event, text, opts = {}) => {
  const modelConfig = config.models.find((m) => m.id === config.activeModelId);
  if (!modelConfig) throw new Error('No model configured');
  const prompt = config.prompts.find((p) => p.id === (opts.promptId || config.activePromptId))
    || config.prompts.find((p) => p.id === config.activePromptId);
  if (!prompt) throw new Error('No prompt selected');
  if (!text || !String(text).trim()) throw new Error('No text selected');

  if (currentAbortController) currentAbortController.abort();
  currentAbortController = new AbortController();

  try {
    const model = createModel(modelConfig);
    // streamText swallows request errors (it only calls onError and ends the
    // stream), so capture the error and rethrow it after the stream finishes.
    let streamError = null;
    const result = streamText({
      model,
      system: prompt.system,
      prompt: prompt.template.replace('{text}', text),
      abortSignal: currentAbortController.signal,
      onError: ({ error }) => { streamError = error; },
    });
    let out = '';
    for await (const delta of result.textStream) {
      out += delta;
      event.sender.send('improve-chunk', out);
    }
    if (streamError) throw streamError;
    return out.trim();
  } catch (e) {
    if (e?.name === 'AbortError') throw e;
    const message = describeApiError(e, modelConfig);
    logLine('error', `Tutorial improve: ${message}`);
    throw new Error(message);
  } finally {
    currentAbortController = null;
  }
});

// --------------- App Lifecycle ---------------

app.whenReady().then(() => {
  if (!hasInstanceLock) return;

  if (fs.existsSync(APP_ICON_PATH)) {
    const appIcon = nativeImage.createFromPath(APP_ICON_PATH);
    if (!appIcon.isEmpty()) {
      app.dock?.setIcon(appIcon);
    }
  }

  if (app.dock) app.dock.hide();

  app.setAboutPanelOptions({
    applicationName: APP_NAME,
    applicationVersion: app.getVersion(),
    copyright: 'Rewrite selected text anywhere with AI.',
  });

  loadConfig();
  buildAppMenu();
  createTray();
  registerShortcuts();
  initUpdater((message) => {
    updateStatus = message || null;
    tray?.setToolTip(message || APP_NAME);
  });
  startUpdateChecker();

  // A menu bar app should start quietly. Only open the window when there is
  // something to finish; otherwise the menu bar icon is the entry point.
  if (!config.onboardingComplete) openSettings();
});

app.on('second-instance', () => openSettings());

// Re-opening the app (Finder, Spotlight, Dock) while it runs shows Settings.
app.on('activate', () => openSettings());

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
});

app.on('window-all-closed', () => {
  // keep running — menu bar app
});
