LUCERNA FÜR MAC – INSTALLATION
==============================

Lucerna ist ein schlankes Programm zum Sichten, Entwickeln und Exportieren von
Fotos – RAW-Dateien (z. B. Sony ARW) ebenso wie JPEG, PNG, TIFF und WebP.
Die Originalfotos werden dabei nie verändert.


1. VORAUSSETZUNGEN
------------------
- macOS 12 (Monterey) oder neuer
- Die passende Version für den Mac:
    Apple-Chip (M1, M2, M3, M4 …):  Lucerna-1.8.3-arm64.dmg
    Intel-Prozessor:                 Lucerna-1.8.3.dmg
  Download: https://github.com/Pagadia/lucerna/releases/latest
  Welcher Chip verbaut ist, steht unter  > „Über diesen Mac“
  bei „Chip“ bzw. „Prozessor“.
- Mindestens 8 GB Arbeitsspeicher, empfohlen 16 GB
  (für RAW-Dateien mit sehr hoher Auflösung, z. B. 61 Megapixel)
- Etwa 500 MB freier Speicherplatz
- Internet wird nicht benötigt. Nur die KI-Funktion „Motiv auswählen“ lädt
  beim ersten Gebrauch einmalig ein KI-Modell (ca. 170 MB) herunter.
  Fotos werden niemals ins Internet übertragen.


2. INSTALLIEREN
---------------
1. Die DMG-Datei doppelklicken. Es öffnet sich ein Fenster mit dem
   Lucerna-Symbol.
2. Lucerna auf den Ordner „Programme“ ziehen (bzw. im Finder in den Ordner
   „Programme“ kopieren).
3. Das Fenster schließen und die DMG im Finder links bei „Orte“ auswerfen.
   Die DMG-Datei kann danach gelöscht werden.

Der RAW-Entwickler (LibRaw) ist im Programm enthalten, es muss nichts
zusätzlich installiert werden.


3. ERSTER START
---------------
Lucerna ist nicht über ein kostenpflichtiges Apple-Entwicklerkonto beglaubigt.
macOS fragt deshalb beim ersten Start nach. Das ist nur einmal nötig.

macOS 15 (Sequoia) und neuer:
  1. Lucerna im Ordner „Programme“ doppelklicken. Es erscheint eine Meldung,
     dass Lucerna nicht geöffnet werden kann – auf „Fertig“ bzw. „OK“ klicken.
  2. Systemeinstellungen > Datenschutz & Sicherheit öffnen und nach unten
     scrollen. Bei „Lucerna wurde blockiert …“ auf „Dennoch öffnen“ klicken.
  3. Mit dem Mac-Passwort bzw. Touch ID bestätigen und nochmals
     „Dennoch öffnen“ wählen.

macOS 12 bis 14:
  Im Ordner „Programme“ mit der rechten Maustaste (oder Ctrl-Klick) auf
  Lucerna klicken > „Öffnen“ > in der Meldung nochmals „Öffnen“.

Meldung „Lucerna ist beschädigt und kann nicht geöffnet werden“:
  Das ist eine Schutzmarkierung von macOS für heruntergeladene Programme,
  das Programm ist nicht wirklich beschädigt. Das Programm „Terminal“ öffnen
  (Programme > Dienstprogramme), folgende Zeile eingeben und Enter drücken:

      xattr -cr /Applications/Lucerna.app

  Danach startet Lucerna normal.

Auf von einer Firma verwalteten Macs kann das Öffnen fremder Programme
gesperrt sein – dann die IT-Abteilung fragen.


4. ZUGRIFF AUF ORDNER UND NAS
-----------------------------
- Beim ersten Öffnen von Ordnern wie „Bilder“, „Dokumente“, „Schreibtisch“
  oder von Netzlaufwerken fragt macOS, ob Lucerna darauf zugreifen darf –
  mit „Erlauben“ bestätigen.
  Später änderbar unter Systemeinstellungen > Datenschutz & Sicherheit >
  Dateien und Ordner.
- NAS verbinden: im Finder ⌘K drücken, die Adresse eingeben, z. B.
  smb://NAS/Fotos, und mit den NAS-Zugangsdaten anmelden
  („Im Schlüsselbund sichern“ ankreuzen). Die Freigabe erscheint dann unter
  /Volumes.
  In Lucerna auf „Pfad…“ klicken und z. B.  /Volumes/Fotos  eingeben, oder den
  Ordner über „Ordner öffnen…“ auswählen. Mit „+“ bei „Favoriten“ merken.


5. ERSTE SCHRITTE
-----------------
- Links „Ordner öffnen…“ wählen, Doppelklick auf ein Foto zum Bearbeiten.
- Fotos von der Speicherkarte: Knopf „Importieren…“ (oder ⌘I).
- Mit der rechten Maustaste (oder Ctrl-Klick) gibt es überall ein Menü mit
  den wichtigsten Befehlen.
- Tastenkürzel: Wo in der Anleitung „Strg“ steht, auf dem Mac die
  Befehlstaste ⌘ verwenden. Aussortieren: ⌘ + Rückschritt.
- Bearbeitungen werden automatisch gespeichert – als kleine Datei
  „Dateiname.lucerna.json“ neben jedem Foto. Diese Dateien sind mit der
  Windows-Version austauschbar: Auf Mac und PC lässt sich also am selben
  NAS-Ordner weiterarbeiten.


6. UPDATE AUF EINE NEUE VERSION
-------------------------------
Lucerna beenden (⌘Q), die neue DMG öffnen und Lucerna erneut in „Programme“
ziehen – bei der Nachfrage „Ersetzen“ wählen. Bearbeitungen, Vorgaben und
Einstellungen bleiben erhalten. Beim ersten Start der neuen Version ggf.
Schritt 3 wiederholen.

UMSTIEG VON „LUMEN“: Bis Version 1.7 hieß das Programm „Lumen“. Lucerna
landet als neues Programm neben „Lumen“ in „Programme“ und übernimmt beim ersten Start
automatisch Einstellungen, Vorgaben und das KI-Modell. Vorhandene
Bearbeitungen (*.lumen.json neben den Fotos) werden weiter gelesen und beim
nächsten Speichern in *.lucerna.json umbenannt. Danach „Lumen“ in den
Papierkorb ziehen.


7. DEINSTALLIEREN
-----------------
Lucerna aus dem Ordner „Programme“ in den Papierkorb ziehen.

Danach bleiben erhalten (und können bei Bedarf von Hand gelöscht werden):
- Einstellungen, Vorgaben, Vorschau-Speicher und KI-Modell im Ordner
  ~/Library/Application Support/Lucerna
  (im Finder: Gehe zu > Gehe zum Ordner … und den Pfad eingeben)
- die Bearbeitungsdateien *.lucerna.json neben den Fotos
Die Fotos selbst werden nie verändert oder gelöscht.


8. HILFE BEI PROBLEMEN
----------------------
RAW-Dateien werden nur als kleine Vorschau angezeigt
  - Unter Einstellungen (Zahnrad oben rechts) nachsehen, ob
    „LibRaw gefunden“ angezeigt wird.
  - Falls nicht: im Terminal  brew install libraw  ausführen (benötigt
    Homebrew, https://brew.sh) und Lucerna neu starten, oder dcraw_emu aus dem
    macOS-Paket von https://www.libraw.org über die Einstellungen auswählen.

Ordner auf der NAS sind leer oder nicht erreichbar
  - Prüfen, ob die NAS im Finder verbunden ist (siehe Abschnitt 4) und Lucerna
    den Zugriff erlaubt wurde.

Das Programm reagiert nicht wie erwartet
  - ⌘R lädt die Oberfläche neu. F12 (ggf. fn+F12) öffnet die
    Entwicklerwerkzeuge – ein Bildschirmfoto davon hilft bei der Fehlersuche.


9. LUCERNA SELBST AUS DEM QUELLCODE BAUEN (OPTIONAL)
-------------------------------------------------
Nur nötig, wenn keine fertige DMG vorliegt:
1. Node.js (LTS) von https://nodejs.org installieren.
2. Den Lucerna-Projektordner z. B. nach ~/Lucerna-Build entpacken
   (nicht in iCloud oder OneDrive).
3. Mit der rechten Maustaste auf „Mac-Programm-bauen.command“ > „Öffnen“
   (oder im Terminal im Ordner:  bash Mac-Programm-bauen.command).
   Die DMG entsteht im Ordner „dist“ – passend zum Mac, auf dem gebaut wird.
Details stehen in der Datei LIESMICH.txt im Projektordner.


© 2026 Daniel Grüssing. Lizenz: GNU General Public License v3.0 (GPL-3.0).
Lucerna verwendet LibRaw (LGPL 2.1 / CDDL 1.0), sharp/libvips (Apache 2.0 /
LGPL 3.0), ONNX Runtime (MIT) und das Modell U²-Net (Apache 2.0).
