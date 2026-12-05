'use strict';
/*
 * Lucerna – steuert den Hilfsprozess für Miniaturen
 * Startet ihn bei Bedarf und nach einem Absturz neu. Bilder, die beim Absturz in Arbeit waren,
 * werden danach einzeln nachgeholt – so wird nur das Bild übersprungen, das den Absturz wirklich
 * auslöst, statt das ganze Programm mitzureißen.
 * © Daniel Grüssing
 */
const path = require('path');

const JOB_TIMEOUT = 90 * 1000;
const MAX_CRASHES_PER_MINUTE = 10;

class ThumbHost {
  /**
   * @param {object} o
   *   fork(script)  startet den Prozess; Rückgabe mit postMessage(), on('message'|'exit'), kill()
   *   config        wird nach jedem Start an den Prozess geschickt (resourcesDir …)
   *   log(level, text)
   */
  constructor(o) {
    this.fork = o.fork;
    this.config = o.config || {};
    this.log = o.log || (() => {});
    this.script = o.script || path.join(__dirname, 'thumb-proc.js');
    this.child = null;
    this.pending = new Map(); // im Hilfsprozess in Arbeit
    this.waiting = [];        // normale Aufträge
    this.isolated = [];       // nach einem Absturz einzeln nachzuholen
    this.nextId = 1;
    this.crashTimes = [];
    this.badFiles = new Set();
  }

  start() {
    const child = this.fork(this.script);
    this.child = child;
    child.on('message', (m) => this.onMessage(m));
    child.on('exit', (code) => this.onExit(child, code));
    child.postMessage(Object.assign({ type: 'config' }, this.config));
    return child;
  }

  fail(job, text) {
    const e = new Error(text || 'Vorschau für diese Datei nicht möglich'); e.code = 'THUMB_CRASH';
    job.reject(e);
  }

  send(job) {
    if (!this.child) this.start();
    job.child = this.child;
    job.id = this.nextId++;
    this.pending.set(job.id, job);
    job.timer = setTimeout(() => {
      // hängt der Prozess, wird er beendet; onExit verteilt die Aufträge neu
      if (this.pending.has(job.id) && job.child) {
        this.log('warn', 'Miniatur dauert zu lange, Hilfsprozess wird neu gestartet: ' + job.file);
        try { job.child.kill(); } catch (_) {}
      }
    }, JOB_TIMEOUT);
    this.child.postMessage({ type: 'thumb', id: job.id, file: job.file, out: job.out, big: job.big, dcrawPath: job.dcrawPath });
  }

  dispatch() {
    // Läuft gerade ein einzeln nachgeholtes Bild, kommt nichts dazu
    for (const j of this.pending.values()) if (j.alone) return;
    if (this.isolated.length) {
      // Einzeln: erst wenn nichts anderes mehr läuft
      if (this.pending.size === 0) this.send(this.isolated.shift());
      return;
    }
    while (this.waiting.length) this.send(this.waiting.shift());
  }

  onMessage(m) {
    if (!m || m.type === 'ready' || m.id == null) return;
    const job = this.pending.get(m.id);
    if (!job) return;
    this.pending.delete(m.id);
    clearTimeout(job.timer);
    if (m.ok) job.resolve(job.out);
    else { const e = new Error(m.error || 'Vorschau fehlgeschlagen'); if (m.code) e.code = m.code; job.reject(e); }
    this.dispatch();
  }

  onExit(child, code) {
    if (this.child === child) this.child = null;
    if (child._stopping) return;
    const jobs = [...this.pending.values()].filter((j) => j.child === child);
    for (const j of jobs) { this.pending.delete(j.id); clearTimeout(j.timer); }
    if (!jobs.length) { this.dispatch(); return; }
    const now = Date.now();
    this.crashTimes = this.crashTimes.filter((t) => now - t < 60000).concat(now);
    this.log('warn', `Miniaturen-Hilfsprozess beendet (Code ${code}), ${jobs.length} Bild(er) in Arbeit: ${jobs.map((j) => path.basename(j.file)).slice(0, 6).join(', ')}`);

    if (this.crashTimes.length > MAX_CRASHES_PER_MINUTE) {
      // Notbremse: zu viele Abstürze – offene Aufträge ohne Vorschau beenden
      this.log('error', 'Zu viele Abstürze des Miniaturen-Hilfsprozesses – Vorschauen werden vorerst übersprungen.');
      for (const j of [...jobs, ...this.isolated, ...this.waiting]) this.fail(j, 'Vorschau vorübergehend nicht möglich');
      this.isolated = []; this.waiting = [];
      return;
    }
    if (jobs.length === 1) {
      const j = jobs[0];
      j.aloneCrashes = (j.aloneCrashes || 0) + (j.alone ? 1 : 0);
      if (j.aloneCrashes >= 2) {
        this.badFiles.add(j.file);
        this.log('error', 'Keine Vorschau möglich (Hilfsprozess stürzt bei dieser Datei ab): ' + j.file);
        this.fail(j);
      } else { j.alone = true; this.isolated.unshift(j); }
    } else {
      // Unklar, welches Bild schuld war: alle einzeln nachholen
      for (const j of jobs) { j.alone = true; this.isolated.push(j); }
    }
    this.dispatch();
  }

  render(file, out, big, opts = {}) {
    if (this.badFiles.has(file)) {
      const e = new Error('Vorschau für diese Datei nicht möglich'); e.code = 'THUMB_CRASH';
      return Promise.reject(e);
    }
    return new Promise((resolve, reject) => {
      this.waiting.push({ file, out, big: !!big, dcrawPath: opts.dcrawPath || '', resolve, reject });
      this.dispatch();
    });
  }

  stop() {
    if (this.child) { this.child._stopping = true; try { this.child.kill(); } catch (_) {} this.child = null; }
  }
}

module.exports = { ThumbHost };
