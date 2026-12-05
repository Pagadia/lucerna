'use strict';
/*
 * Lucerna – Protokoll für die Fehlersuche
 * Schreibt nach <Benutzerdaten>/logs/lucerna.log (max. ca. 1 MB, danach lucerna.old.log).
 * Fotos oder Bildinhalte werden nie protokolliert, nur Dateinamen bei Fehlern.
 * © Daniel Grüssing
 */
const fs = require('fs');
const path = require('path');

let dir = null;
let file = null;
const MAX = 1024 * 1024;

function init(userDataDir) {
  dir = path.join(userDataDir, 'logs');
  try { fs.mkdirSync(dir, { recursive: true }); } catch (_) {}
  file = path.join(dir, 'lucerna.log');
}

function write(level, text) {
  const line = `${new Date().toISOString()} [${level}] ${String(text).replace(/\s+$/, '')}\n`;
  if (level !== 'info') try { process.stderr.write(line); } catch (_) {}
  if (!file) return;
  try {
    try { if (fs.statSync(file).size > MAX) fs.renameSync(file, path.join(dir, 'lucerna.old.log')); } catch (_) {}
    fs.appendFileSync(file, line);
  } catch (_) {}
}

module.exports = {
  init,
  dir: () => dir,
  info: (t) => write('info', t),
  warn: (t) => write('warn', t),
  error: (t) => write('error', t),
  write
};
