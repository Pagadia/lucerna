'use strict';
// Lucerna – sichere Brücke zwischen Oberfläche und Hauptprozess
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('lucernaNative', {
  invoke: async (name, ...args) => {
    try {
      return await ipcRenderer.invoke('lucerna', name, ...args);
    } catch (e) {
      // Electron verpackt Fehler als „Error invoking remote method …: Error: …“
      const msg = String(e && e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
      const m = msg.match(/^\[([A-Z_]+)\] (.*)$/s);
      const err = new Error(m ? m[2] : msg);
      if (m) err.code = m[1];
      throw err;
    }
  },
  on: (cb) => ipcRenderer.on('lucerna-event', (_e, ch, data) => cb(ch, data))
});
