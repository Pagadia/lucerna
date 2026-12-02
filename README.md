# Lucerna

Lucerna ist ein schlankes, kostenloses Fotoprogramm für Windows zum Sichten und Bearbeiten von JPEG- und RAW-Dateien. Es ist bewusst übersichtlich gehalten: Ordner öffnen, Bilder filtern, entwickeln, exportieren.

![Bibliothek: Ordneransicht mit Filtern, Bewertung und Bildinfo](docs/screenshots/1-bibliothek.jpg)

![Entwickeln: Regler für Belichtung, Ton, Farbe und mehr](docs/screenshots/2-entwickeln.jpg)

<table>
<tr>
<td width="50%"><img src="docs/screenshots/3-masken.jpg" alt="Masken mit ovaler, drehbarer Pinselspitze"><br><sub>Masken – Pinsel mit ovaler, drehbarer Spitze</sub></td>
<td width="50%"><img src="docs/screenshots/4-zuschneiden.jpg" alt="Zuschneiden mit Seitenverhältnis 16:10"><br><sub>Zuschneiden – auch 16:10 und 19,5:9</sub></td>
</tr>
<tr>
<td width="50%"><img src="docs/screenshots/5-vergleich.jpg" alt="Vergleichsansicht mit drei Fotos"><br><sub>Vergleich – bis zu vier Fotos nebeneinander</sub></td>
<td width="50%"><img src="docs/screenshots/7-anleitung.jpg" alt="Eingebaute Anleitung mit Bildern"><br><sub>Eingebaute Anleitung (F1)</sub></td>
</tr>
</table>

## Funktionen

- Ordneransicht mit Filtern, auch für Netzwerkordner (NAS); Sterne, Markierungen, Serien stapeln
- RAW-Entwicklung über LibRaw, dazu JPEG, PNG, TIFF, WebP und weitere Bildformate
- Belichtung, Kontrast, Lichter/Tiefen, Weißabgleich mit Pipette, Gradationskurve, Farbmischer (HSL), Dunst, Klarheit
- Rauschreduzierung mit automatischer Einstellung nach ISO-Wert
- Automatische Objektivkorrektur aus den Kameradaten (Verzeichnung, Vignettierung, Farbsäume)
- Auto-Korrektur per Knopfdruck
- Masken: Pinsel (auch oval und drehbar), Verlauf, Radial
- Lokale KI-Auswahl für Motiv und Himmel per Rahmen – läuft komplett auf dem eigenen PC, es werden keine Fotos ins Internet übertragen
- Retusche (Sensorflecken entfernen), Zuschneiden mit festen Seitenverhältnissen
- **Fokus-Stacking und HDR**: mehrere Fotos automatisch ausrichten und zusammenführen
- Vergleichsansicht, Import von der Speicherkarte, Aussortieren ohne Löschen
- Export und „Speichern als“ in JPEG, TIFF, PNG, WebP und AVIF
- Menüband, Rechtsklick-Menüs und eingebaute Anleitung mit Bildern

<p align="center"><img src="docs/screenshots/6-zusammenfuehren.png" width="520" alt="Dialog Zusammenführen für Fokus-Stacking und HDR"></p>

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
