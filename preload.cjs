const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  getConfig: () => ipcRenderer.invoke('get-config'),
  saveConfig: (cfg) => ipcRenderer.invoke('save-config', cfg),
  openSettings: () => ipcRenderer.invoke('open-settings'),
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
});
