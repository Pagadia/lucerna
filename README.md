# Lucerna

Lucerna ist ein schlankes, kostenloses Fotoprogramm für Windows zum Sichten und Bearbeiten von JPEG- und RAW-Dateien. Es ist bewusst übersichtlich gehalten: Ordner öffnen, Bilder filtern, entwickeln, exportieren.

<!-- Hier 1–3 Screenshots einfügen, z. B.: ![Bibliothek](docs/screenshot-bibliothek.png) -->

## Funktionen

- Ordneransicht mit Filtern, auch für Netzwerkordner (NAS)
- RAW-Entwicklung über LibRaw, dazu JPEG und weitere Bildformate
- Belichtung, Kontrast, Lichter/Tiefen, Weißabgleich und mehr
- Automatische Objektivkorrektur aus den Kameradaten (Verzeichnung, Vignettierung, Farbsäume)
- Auto-Korrektur per Knopfdruck
- Masken: Pinsel, Verlauf, Radial
- Lokale KI-Auswahl für Motiv und Himmel – läuft komplett auf dem eigenen PC, es werden keine Fotos ins Internet übertragen
- Export in verschiedene Formate

## Download

Den aktuellen Windows-Installer findest du unter **[Releases](../../releases/latest)**.
Datei `Lucerna Setup x.y.z.exe` herunterladen und per Doppelklick installieren.

### Hinweis zur Windows-Warnung

Lucerna ist derzeit noch nicht digital signiert. Windows zeigt deshalb beim ersten Start eventuell die Meldung „Der Computer wurde durch Windows geschützt“. Klicke auf **Weitere Informationen** und dann auf **Trotzdem ausführen**. Der komplette Quellcode ist hier einsehbar.

## Selbst bauen

Voraussetzung: [Node.js](https://nodejs.org) (Version 20 oder neuer).

```
npm ci
npm start          # Programm direkt starten
npm run dist       # Windows-Installer bauen (landet im Ordner dist)
```

## Lizenz

Lucerna steht unter der [MIT-Lizenz](LICENSE).
Verwendete Fremdkomponenten und deren Lizenzen: [THIRD-PARTY-LICENSES.md](THIRD-PARTY-LICENSES.md).

© 2026 Daniel Grüssing
