const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld(
  'cureDesktop',
  Object.freeze({
    isDesktop: true,
    platform: process.platform,
    arch: process.arch,
    appName: 'PROJECT C.U.R.E.',
    organization: 'I.R.A.I. Corp',
    getDesktopInfo: () => ipcRenderer.invoke('cure:get-desktop-info'),
    openConfigFile: () => ipcRenderer.invoke('cure:open-config-file'),
    openDataFolder: () => ipcRenderer.invoke('cure:open-data-folder'),
    restartApp: () => ipcRenderer.invoke('cure:restart-app'),
    checkForUpdates: () => ipcRenderer.invoke('cure:check-updates'),
    installUpdate: () => ipcRenderer.invoke('cure:install-update'),
    onUpdateEvent: (listener) => {
      if (typeof listener !== 'function') return () => {};
      const wrapped = (_event, payload) => listener(payload);
      ipcRenderer.on('cure:update-event', wrapped);
      return () => ipcRenderer.removeListener('cure:update-event', wrapped);
    },
  })
);
