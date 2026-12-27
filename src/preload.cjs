// Yalnız ekran paylaşımı kaynak seçici sayfası kullanır (yüklenen web
// uygulaması değil): postacim.onSources / pick / cancelShare. Ana pencere
// hiçbir köprü kullanmaz — yüklenen koda yüzey açılmaz.
// .cjs: package "type":"module" altında CommonJS kalmalı (preload ESM'siz).
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('postacim', {
  version: ipcRenderer.sendSync('postacim:version'),
  onSources: (cb) => {
    const listener = (_e, list, audio) => cb(list, audio);
    ipcRenderer.on('postacim:sources', listener);
    return () => ipcRenderer.removeListener('postacim:sources', listener);
  },
  pick: (id) => ipcRenderer.invoke('postacim:pick-source', id),
  cancelShare: () => ipcRenderer.invoke('postacim:cancel-share'),
});

// One-way preference only. No new callable API in the page.
ipcRenderer.on('postacim:tray-sound', (_event, enabled) => {
  document.documentElement.dataset.traySound = enabled ? 'on' : 'off';
});
