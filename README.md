# Lucerna

Lucerna ist ein schlankes, kostenloses Fotoprogramm für Windows, Mac und Linux zum Sichten und Bearbeiten von JPEG- und RAW-Dateien. Es ist bewusst übersichtlich gehalten: Ordner öffnen, Bilder filtern, entwickeln, exportieren.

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
- Objektivkorrektur (Verzeichnung, Vignettierung, Farbsäume) aus den Kameradaten oder automatisch per Objektivprofil aus der Lensfun-Datenbank – rund 1.500 Objektive aller großen Hersteller, auch von Hand wählbar
- **Negative umwandeln**: eingescannte Farb- und Schwarzweiß-Negative in Positive umwandeln, Filmmaske automatisch oder per Filmrand-Pipette
- **Perspektive**: stürzende Linien aufrichten, manuell per Regler oder geführt mit Hilfslinien
- Auto-Korrektur per Knopfdruck
- **Ebenen**: Einstellungsebenen mit Maske (Pinsel – auch oval und drehbar –, Verlauf, Radial, KI) und Deckkraft, dazu Text- und Bildebenen für Wasserzeichen und Logos mit Füllmethoden
- Lokale KI-Auswahl für Motiv und Himmel per Rahmen – läuft komplett auf dem eigenen PC, es werden keine Fotos ins Internet übertragen
- Retusche (Sensorflecken entfernen), Zuschneiden mit festen Seitenverhältnissen
- **Fokus-Stacking und HDR**: mehrere Fotos automatisch ausrichten und zusammenführen
- Vergleichsansicht, Import von der Speicherkarte, Aussortieren ohne Löschen
- Export und „Speichern als“ in JPEG, TIFF, PNG, WebP und AVIF
- Menüband, Rechtsklick-Menüs und eingebaute, bebilderte Anleitung für Einsteiger

<p align="center"><img src="docs/screenshots/6-zusammenfuehren.png" width="520" alt="Dialog Zusammenführen für Fokus-Stacking und HDR"></p>

## Download

Die aktuelle Version findest du unter **[Releases](../../releases/latest)**:

| System | Datei |
|---|---|
| Windows 10/11 | `Lucerna Setup x.y.z.exe` – herunterladen und per Doppelklick installieren |
| Mac mit Apple-Chip (M1, M2, M3, M4 …) | `Lucerna-x.y.z-arm64.dmg` |
| Mac mit Intel-Prozessor | `Lucerna-x.y.z.dmg` |
| Linux (Ubuntu, Debian, Mint …) | `lucerna_x.y.z_amd64.deb` |
| Linux (alle anderen) | `Lucerna-x.y.z-x86_64.AppImage` |

Auf dem Mac die DMG öffnen und Lucerna in den Ordner „Programme“ ziehen. Ausführliche Anleitungen: [README-Windows.txt](README-Windows.txt), [README-Mac.txt](README-Mac.txt) und [README-Linux.txt](README-Linux.txt).

### Hinweis zur Windows-Warnung

Lucerna ist derzeit noch nicht digital signiert. Windows zeigt deshalb beim ersten Start eventuell die Meldung „Der Computer wurde durch Windows geschützt“. Klicke auf **Weitere Informationen** und dann auf **Trotzdem ausführen**. Der komplette Quellcode ist hier einsehbar.

### Hinweis für den Mac

Lucerna ist nicht über ein Apple-Entwicklerkonto beglaubigt. Beim ersten Start unter macOS 15 oder neuer: **Systemeinstellungen → Datenschutz & Sicherheit → „Dennoch öffnen“**. Unter macOS 12–14: Rechtsklick auf Lucerna → **Öffnen**. Meldet macOS „Lucerna ist beschädigt“, hilft im Terminal einmalig:

```
xattr -cr /Applications/Lucerna.app
```

### Hinweis für Linux

> **Experimentell:** Die Linux-Version ist neu und noch kaum getestet. Rückmeldungen – ob es läuft oder wo es hakt – gern als [Issue](../../issues) oder im Forum.

**Ubuntu, Debian, Linux Mint:** Am besten das `.deb`-Paket verwenden. Per Doppelklick installieren oder im Terminal:

```
sudo apt install ./lucerna_x.y.z_amd64.deb
```

Lucerna erscheint danach im Anwendungsmenü unter *Grafik*.

**Andere Distributionen:** Das AppImage ausführbar machen und starten:

```
chmod +x Lucerna-x.y.z-x86_64.AppImage
./Lucerna-x.y.z-x86_64.AppImage
```

Falls das AppImage nicht startet:
- **Fehlermeldung zu FUSE / `libfuse.so.2`:** Paket nachinstallieren – Ubuntu 24.04: `sudo apt install libfuse2t64`, ältere Ubuntu/Debian: `sudo apt install libfuse2`, Fedora: `sudo dnf install fuse-libs`.
- **Meldung zur „SUID sandbox“** (z. B. Ubuntu 24.04): das `.deb`-Paket verwenden oder das AppImage mit `--no-sandbox` starten.

Speicherkarten, USB-Sticks und eingehängte NAS-Freigaben (`/media`, `/run/media`, `/mnt`) erscheinen in Lucerna links bei den Ordnern. Einstellungen und Vorgaben liegen in `~/.config/Lucerna`. Ausführliche Anleitung: [README-Linux.txt](README-Linux.txt)


## Selbst bauen

Voraussetzung: [Node.js](https://nodejs.org) (Version 20 oder neuer).

```
npm ci
npm start          # Programm direkt starten
npm run dist:win oder dist:mac       # Windows-Installer oder Mac-Programm bauen (landet im Ordner dist)
```

## Lizenz

Lucerna steht unter der [GNU General Public License v3.0](LICENSE).
Du darfst das Programm frei nutzen, verändern und weitergeben. Wer es weitergibt oder verändert anbietet, muss den Quellcode ebenfalls unter der GPL-3.0 offenlegen.

Der Name „Lucerna“ und das Logo sind nicht Teil der Lizenz.

Die Objektivprofile stammen aus der [Lensfun](https://lensfun.github.io)-Datenbank (CC BY-SA 3.0).

Verwendete Fremdkomponenten und deren Lizenzen: [THIRD-PARTY-LICENSES.md](THIRD-PARTY-LICENSES.md).

© 2026 Daniel Grüssing
