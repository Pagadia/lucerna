# Fremdkomponenten in Lucerna

Lucerna selbst steht unter der GNU General Public License v3.0. Folgende Komponenten anderer Urheber werden mitgeliefert oder zur Laufzeit genutzt:

| Komponente | Zweck | Lizenz | Quelle |
|---|---|---|---|
| LibRaw (libraw.dll, dcraw_emu.exe) | RAW-Entwicklung | LGPL 2.1 **oder** CDDL 1.0 (Wahl des Nutzers) | https://www.libraw.org |
| U²-Net (u2net.onnx) | KI-Motivauswahl, wird beim ersten Gebrauch heruntergeladen | Apache 2.0 | https://github.com/xuebinqin/U-2-Net |
| ONNX Runtime (onnxruntime-node) | Ausführen des KI-Modells | MIT | https://github.com/microsoft/onnxruntime |
| sharp / libvips | Bildverarbeitung | Apache 2.0 / LGPL 3.0 | https://sharp.pixelplumbing.com |
| Electron | Programmgerüst | MIT | https://www.electronjs.org |

## Hinweise

- **LibRaw** wird als eigenständige Bibliothek (`libraw.dll`) mitgeliefert und nicht fest in Lucerna einkompiliert. Die vollständigen Lizenztexte liegen im Ordner `vendor/libraw/win` (`LICENSE.LGPL`, `LICENSE.CDDL`, `COPYRIGHT`). Der Quellcode von LibRaw ist unter https://www.libraw.org/download erhältlich.
- **U²-Net** ist nicht Teil dieses Repositorys. Lucerna lädt das Modell erst nach Rückfrage herunter.
- Die Lizenzen von Electron und Chromium werden vom Installer automatisch mitgeliefert (`LICENSE.electron.txt`, `LICENSES.chromium.html`).
- Alle übrigen npm-Pakete und ihre Lizenzen lassen sich mit `npx license-checker --production --summary` auflisten.
