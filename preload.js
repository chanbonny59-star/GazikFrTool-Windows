const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('gazik', {
  loginOffline: name => ipcRenderer.invoke('login-offline', name),
  loginMicrosoft: () => ipcRenderer.invoke('login-microsoft'),
  launchGame: settings => ipcRenderer.invoke('launch-game', settings),
  listContent: kind => ipcRenderer.invoke('list-content', kind),
  addContent: kind => ipcRenderer.invoke('add-content', kind),
  toggleMod: name => ipcRenderer.invoke('toggle-mod', name),
  removeContent: (kind, name) => ipcRenderer.invoke('remove-content', kind, name),
  listVersions: () => ipcRenderer.invoke('list-versions'),
  openGameFolder: () => ipcRenderer.invoke('open-game-folder'),
  openExternal: url => ipcRenderer.invoke('open-external', url),
  onLog: cb => ipcRenderer.on('launcher-log', (_, v) => cb(v)),
  onProfile: cb => ipcRenderer.on('profile', (_, v) => cb(v)),
  onLaunchState: cb => ipcRenderer.on('launch-state', (_, v) => cb(v)),
  onProgress: cb => ipcRenderer.on('launch-progress', (_, v) => cb(v))
});
