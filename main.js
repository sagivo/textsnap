import {
  app, BrowserWindow, Tray, Menu, globalShortcut,
  ipcMain, clipboard, nativeImage,
} from 'electron';
import { generateText } from 'ai';
import { createOpenAI } from '@ai-sdk/openai';
import { createAnthropic } from '@ai-sdk/anthropic';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { exec, execFile, execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

let tray = null;
let settingsWindow = null;
let currentAbortController = null;
let config = null;
let sourceApp = null;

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
    trigger: 'CommandOrControl+Shift+I',
  },
};

function loadConfig() {
  try {
    if (fs.existsSync(CONFIG_PATH)) {
      const data = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf-8'));
      config = { ...DEFAULT_CONFIG, ...data };
      if (!config.prompts?.length) config.prompts = DEFAULT_CONFIG.prompts;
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

function createModel(modelConfig) {
  const { provider, apiKey, baseURL, modelId } = modelConfig;
  switch (provider) {
    case 'openai': {
      const opts = { apiKey };
      if (baseURL) opts.baseURL = baseURL;
      return createOpenAI(opts)(modelId);
    }
    case 'openai-compatible': {
      const opts = { apiKey, compatibility: 'compatible' };
      if (baseURL) opts.baseURL = baseURL;
      return createOpenAI(opts)(modelId);
    }
    case 'anthropic':
      return createAnthropic({ apiKey })(modelId);
    case 'google':
      return createGoogleGenerativeAI({ apiKey })(modelId);
    default:
      throw new Error(`Unknown provider: ${provider}`);
  }
}

// --------------- Settings Window ---------------

function createSettingsWindow() {
  if (settingsWindow) {
    settingsWindow.focus();
    return;
  }

  settingsWindow = new BrowserWindow({
    width: 660,
    height: 560,
    title: 'Text Improver — Settings',
    titleBarStyle: 'hiddenInset',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      acceptFirstMouse: true,
    },
  });

  settingsWindow.loadFile('settings.html');
  settingsWindow.on('closed', () => {
    settingsWindow = null;
  });
}

// --------------- Tray ---------------

function ensureTrayIcon() {
  const iconDir = path.join(app.getPath('userData'), 'tray-icons');
  const iconPath = path.join(iconDir, 'iconTemplate.png');
  const icon2xPath = path.join(iconDir, 'iconTemplate@2x.png');

  if (fs.existsSync(iconPath) && fs.existsSync(icon2xPath)) return iconPath;

  fs.mkdirSync(iconDir, { recursive: true });

  const makePng = (w, h, drawFn) => {
    const px = new Uint8Array(w * h * 4);
    const set = (x, y, a = 255) => {
      if (x >= 0 && x < w && y >= 0 && y < h) {
        const i = (y * w + x) * 4;
        px[i] = 0; px[i + 1] = 0; px[i + 2] = 0; px[i + 3] = a;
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
    const thick = (x0, y0, x1, y1, t = 1) => {
      const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1);
      for (let i = 0; i <= steps; i++) {
        const frac = i / steps;
        const cx = Math.round(x0 + (x1 - x0) * frac);
        const cy = Math.round(y0 + (y1 - y0) * frac);
        for (let dx = -t; dx <= t; dx++)
          for (let dy = -t; dy <= t; dy++)
            set(cx + dx, cy + dy);
      }
    };
    const r = Math.round;
    thick(r(17 * s), r(3 * s), r(6 * s), r(14 * s), r(1.5 * s));
    thick(r(5 * s), r(15 * s), r(3 * s), r(17 * s), r(0.8 * s));
    set(r(2 * s), r(18 * s)); set(r(3 * s), r(18 * s));
    thick(r(18 * s), r(2 * s), r(19 * s), r(3 * s), r(1.5 * s));
    for (let x = r(2 * s); x <= r(19 * s); x++) { set(x, r(20 * s)); set(x, r(19 * s)); }
  };

  fs.writeFileSync(iconPath, makePng(22, 22, drawIcon));
  fs.writeFileSync(icon2xPath, makePng(44, 44, drawIcon));
  return iconPath;
}

function createTray() {
  let iconPath = path.join(__dirname, 'assets', 'iconTemplate.png');
  if (!fs.existsSync(iconPath)) {
    iconPath = ensureTrayIcon();
  }

  let icon = nativeImage.createFromPath(iconPath);
  if (icon.isEmpty()) {
    const userIconPath = ensureTrayIcon();
    icon = nativeImage.createFromPath(userIconPath);
  }

  icon.setTemplateImage(true);
  tray = new Tray(icon);
  tray.setTitle(' Improve');
  tray.setToolTip('Text Improver');

  const contextMenu = Menu.buildFromTemplate([
    { label: 'Improve Text', accelerator: config.shortcuts.trigger, click: () => triggerImprove() },
    { type: 'separator' },
    { label: 'Settings…', click: () => createSettingsWindow() },
    { type: 'separator' },
    { label: 'Quit', click: () => app.quit() },
  ]);

  tray.setContextMenu(contextMenu);
  tray.on('click', () => createSettingsWindow());
}

// --------------- Shortcuts ---------------

function registerShortcuts() {
  globalShortcut.unregisterAll();
  try {
    globalShortcut.register(config.shortcuts.trigger, triggerImprove);
  } catch (e) {
    console.error('Failed to register shortcut:', e.message);
  }
}

// --------------- Text Capture & Improve ---------------

function triggerImprove() {
  const savedClipboard = clipboard.readText();

  try {
    const stdout = execSync(
      'osascript -e \'tell application "System Events" to get name of first application process whose frontmost is true\'',
      { encoding: 'utf8' },
    );
    if (stdout) {
      const appName = stdout.trim();
      if (appName !== 'Electron' && appName !== app.name) {
        sourceApp = appName;
      }
    }
  } catch {
    // Ignore
  }

  setTimeout(() => {
    exec(
      'osascript -e \'tell application "System Events" to keystroke "c" using command down\'',
      () => {
        setTimeout(async () => {
          const selectedText = clipboard.readText();
          clipboard.writeText(savedClipboard);

          if (selectedText && selectedText !== savedClipboard) {
            await improveAndReplace(selectedText);
          }
        }, 250);
      },
    );
  }, 150);
}

async function improveAndReplace(text) {
  const modelConfig = config.models.find((m) => m.id === config.activeModelId);
  if (!modelConfig) {
    console.error('No model configured');
    return;
  }

  const prompt = config.prompts.find((p) => p.id === config.activePromptId);
  if (!prompt) {
    console.error('No prompt selected');
    return;
  }

  if (currentAbortController) {
    currentAbortController.abort();
  }
  currentAbortController = new AbortController();

  try {
    const model = createModel(modelConfig);

    const { text: result } = await generateText({
      model,
      system: prompt.system,
      prompt: prompt.template.replace('{text}', text),
      abortSignal: currentAbortController.signal,
    });

    if (result && sourceApp) {
      clipboard.writeText(result);
      execFile('osascript', [
        '-e', `tell application "${sourceApp}" to activate`,
        '-e', 'delay 0.3',
        '-e', 'tell application "System Events" to keystroke "v" using command down',
      ]);
    }
  } catch (e) {
    if (e.name !== 'AbortError') {
      console.error('Improve failed:', e.message);
    }
  } finally {
    currentAbortController = null;
  }
}

// --------------- IPC ---------------

ipcMain.handle('get-config', () => config);

ipcMain.handle('save-config', (_, newConfig) => {
  config = newConfig;
  saveConfig();
  registerShortcuts();
  return true;
});

ipcMain.handle('open-settings', () => createSettingsWindow());

// --------------- App Lifecycle ---------------

app.whenReady().then(() => {
  if (app.dock) app.dock.hide();

  loadConfig();
  createTray();
  registerShortcuts();

  if (!config.models.length) {
    createSettingsWindow();
  }
});

app.on('activate', () => {
  createSettingsWindow();
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
});

app.on('window-all-closed', () => {
  // keep running — menu bar app
});
