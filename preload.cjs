const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  getConfig: () => ipcRenderer.invoke('get-config'),
  getDefaultPrompts: () => ipcRenderer.invoke('get-default-prompts'),
  getAppInfo: () => ipcRenderer.invoke('get-app-info'),
  saveConfig: (cfg) => ipcRenderer.invoke('save-config', cfg),
  setShortcut: (accelerator) => ipcRenderer.invoke('set-shortcut', accelerator),
  suspendShortcuts: (suspended) => ipcRenderer.invoke('suspend-shortcuts', suspended),
  getLoginItem: () => ipcRenderer.invoke('get-login-item'),
  setLoginItem: (openAtLogin) => ipcRenderer.invoke('set-login-item', openAtLogin),
  checkForUpdates: () => ipcRenderer.invoke('check-for-updates'),
  testModel: (model) => ipcRenderer.invoke('test-model', model),
  openSettings: (pane) => ipcRenderer.invoke('open-settings', pane),
  openExternal: (url) => ipcRenderer.invoke('open-external', url),
  checkAccessibility: () => ipcRenderer.invoke('check-accessibility'),
  promptAccessibility: () => ipcRenderer.invoke('prompt-accessibility'),
  openAccessibilitySettings: () => ipcRenderer.invoke('open-accessibility-settings'),
  relaunchApp: () => ipcRenderer.invoke('relaunch-app'),
  improveText: (text, opts) => ipcRenderer.invoke('improve-text', text, opts),
  setTutorialActive: (active) => ipcRenderer.invoke('set-tutorial-active', active),
  onTutorialShortcut: (cb) => {
    ipcRenderer.on('tutorial-shortcut', () => cb());
  },
  onImproveChunk: (cb) => {
    ipcRenderer.on('improve-chunk', (_, text) => cb(text));
  },
  onConfigChanged: (cb) => {
    ipcRenderer.on('config-changed', (_, cfg) => cb(cfg));
  },
  onShowPane: (cb) => {
    ipcRenderer.on('show-pane', (_, pane) => cb(pane));
  },
});
