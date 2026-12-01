# Lucerna

Lucerna ist ein schlankes, kostenloses Fotoprogramm für Windows zum Sichten und Bearbeiten von JPEG- und RAW-Dateien. Es ist bewusst übersichtlich gehalten: Ordner öffnen, Bilder filtern, entwickeln, exportieren.

<img width="2560" height="1392" alt="Screenshot 1" src="https://github.com/user-attachments/assets/1a299e2e-5731-4841-b477-e4ce7b834988" />

<img width="2560" height="1392" alt="Screenshot 5" src="https://github.com/user-attachments/assets/7b1d55e2-bcef-4d28-9ee5-9e5d11eb1883" />

<img width="2560" height="1392" alt="Screenshot 2" src="https://github.com/user-attachments/assets/aa942b48-0886-4d9f-bd15-4e1c5ac267bf" />

<img width="809" height="798" alt="Screenshot 3" src="https://github.com/user-attachments/assets/68f97e0c-bb12-48b0-bb06-820abf9de4d2" />

<img width="2560" height="1392" alt="Screenshot 4" src="https://github.com/user-attachments/assets/5e131cf5-b878-4dc5-9b08-28bcfdd52313" />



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

Lucerna steht unter der [GNU General Public License v3.0](LICENSE).
Du darfst das Programm frei nutzen, verändern und weitergeben. Wer es weitergibt oder verändert anbietet, muss den Quellcode ebenfalls unter der GPL-3.0 offenlegen.

Der Name „Lucerna“ und das Logo sind nicht Teil der Lizenz.

Verwendete Fremdkomponenten und deren Lizenzen: [THIRD-PARTY-LICENSES.md](THIRD-PARTY-LICENSES.md).

© 2026 Daniel Grüssing
