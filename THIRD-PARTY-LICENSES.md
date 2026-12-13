# Fremdkomponenten in Lucerna

Lucerna selbst steht unter der GNU General Public License v3.0. Folgende Komponenten anderer Urheber werden mitgeliefert oder zur Laufzeit genutzt:

| Komponente | Zweck | Lizenz | Quelle |
|---|---|---|---|
| LibRaw (libraw.dll, dcraw_emu.exe) | RAW-Entwicklung | LGPL 2.1 **oder** CDDL 1.0 (Wahl des Nutzers) | https://www.libraw.org |
| U²-Net (u2net.onnx) | KI-Motivauswahl, wird beim ersten Gebrauch heruntergeladen | Apache 2.0 | https://github.com/xuebinqin/U-2-Net |
| ONNX Runtime (onnxruntime-node) | Ausführen des KI-Modells | MIT | https://github.com/microsoft/onnxruntime |
| sharp / libvips | Bildverarbeitung | Apache 2.0 / LGPL 3.0 | https://sharp.pixelplumbing.com |
| Electron | Programmgerüst | MIT | https://www.electronjs.org |
| Schriften Poppins, Crimson Text, Anton (`src/renderer/fonts`) | Text-Ebenen | SIL Open Font License 1.1 (Lizenztexte im selben Ordner) | https://fonts.google.com |
| Lensfun-Datenbank (`src/backend/data/lensfun.json`) | Objektivprofile (Verzeichnung, Vignettierung, Farbsäume) | CC BY-SA 3.0 | https://lensfun.github.io |

## Hinweise

- **LibRaw** wird als eigenständige Bibliothek (`libraw.dll`) mitgeliefert und nicht fest in Lucerna einkompiliert. Die vollständigen Lizenztexte liegen im Ordner `vendor/libraw/win` (`LICENSE.LGPL`, `LICENSE.CDDL`, `COPYRIGHT`). Der Quellcode von LibRaw ist unter https://www.libraw.org/download erhältlich.
- **Lensfun**: Die Objektivprofile stammen aus der Lensfun-Datenbank (© Lensfun-Projekt und Mitwirkende, https://github.com/lensfun/lensfun, Lizenz CC BY-SA 3.0, https://creativecommons.org/licenses/by-sa/3.0/). Lucerna hat die XML-Dateien unverändert in ihren Werten in ein kompaktes JSON-Format umgewandelt (`src/backend/data/lensfun.json`); diese aufbereitete Datei steht ebenfalls unter CC BY-SA 3.0. Die Lensfun-Programmbibliothek selbst wird nicht verwendet. Über Einstellungen → Objektivprofile kann der Nutzer die Profile von Hand neu von GitHub laden; sie werden dann ebenso umgewandelt und im Benutzerordner gespeichert (gleiche Lizenz).
- **U²-Net** ist nicht Teil dieses Repositorys. Lucerna lädt das Modell erst nach Rückfrage herunter.
- Die Lizenzen von Electron und Chromium werden vom Installer automatisch mitgeliefert (`LICENSE.electron.txt`, `LICENSES.chromium.html`).
- Alle übrigen npm-Pakete und ihre Lizenzen lassen sich mit `npx license-checker --production --summary` auflisten.
