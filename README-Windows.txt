LUCERNA FÜR WINDOWS – INSTALLATION
==================================

Lucerna ist ein schlankes Programm zum Sichten, Entwickeln und Exportieren von
Fotos – RAW-Dateien (z. B. Sony ARW) ebenso wie JPEG, PNG, TIFF und WebP.
Die Originalfotos werden dabei nie verändert.


1. VORAUSSETZUNGEN
------------------
- Windows 10 oder Windows 11 (64 Bit)
- Mindestens 8 GB Arbeitsspeicher, empfohlen 16 GB
  (für RAW-Dateien mit sehr hoher Auflösung, z. B. 61 Megapixel)
- Etwa 500 MB freier Speicherplatz für das Programm,
  dazu etwas Platz für den Vorschau-Speicher
- Internet wird nicht benötigt. Nur die KI-Funktion „Motiv auswählen“ lädt
  beim ersten Gebrauch einmalig ein KI-Modell (ca. 170 MB) herunter.
  Fotos werden niemals ins Internet übertragen.


2. INSTALLIEREN
---------------
1. Die Datei „Lucerna Setup 1.8.0.exe“ auf den PC kopieren
   (z. B. in den Ordner „Downloads“) und doppelklicken.

2. Windows zeigt eventuell die Meldung
   „Der Computer wurde durch Windows geschützt“.
   Das liegt daran, dass Lucerna nicht mit einem kostenpflichtigen Zertifikat
   signiert ist. Auf „Weitere Informationen“ klicken, dann auf
   „Trotzdem ausführen“.

3. Installationsart wählen:
   „Nur für mich“ (empfohlen, keine Administratorrechte nötig)
   oder „Für alle Benutzer dieses Computers“ (Administratorrechte nötig).

4. Den Installationsordner bestätigen (der Vorschlag passt in der Regel)
   und auf „Installieren“ klicken.

5. Auf „Fertigstellen“ klicken. Lucerna startet automatisch.
   Auf dem Desktop und im Startmenü liegt jetzt eine Verknüpfung „Lucerna“.

Der RAW-Entwickler (LibRaw) ist im Setup enthalten, es muss nichts
zusätzlich installiert werden.


3. ERSTE SCHRITTE
-----------------
- Links auf „Ordner öffnen…“ klicken und einen Fotoordner wählen.
- Fotos auf einer NAS oder im Netzwerk: auf „Pfad…“ klicken und den
  Netzwerkpfad eingeben, z. B.  \\NAS\Fotos\2026
  Häufig genutzte Ordner mit „+“ bei „Favoriten“ merken.
- Fotos von der Speicherkarte: Knopf „Importieren…“ (oder Strg+I).
- Doppelklick auf ein Foto öffnet es zum Bearbeiten.
  Mit der rechten Maustaste gibt es überall ein Menü mit den wichtigsten
  Befehlen.
- Unter Einstellungen (Zahnrad oben rechts) lässt sich prüfen, ob LibRaw
  gefunden wurde, und Name/Copyright für den Export eintragen.

Bearbeitungen werden automatisch gespeichert – als kleine Datei
„Dateiname.lucerna.json“ neben jedem Foto.


4. UPDATE AUF EINE NEUE VERSION
-------------------------------
Einfach das neue Setup starten und über die vorhandene Version installieren.
Bearbeitungen, Vorgaben und Einstellungen bleiben erhalten.

UMSTIEG VON „LUMEN“: Bis Version 1.7 hieß das Programm „Lumen“. Lucerna
installiert sich als neues Programm daneben und übernimmt beim ersten Start
automatisch Einstellungen, Vorgaben und das KI-Modell. Vorhandene
Bearbeitungen (*.lumen.json neben den Fotos) werden weiter gelesen und beim
nächsten Speichern in *.lucerna.json umbenannt. Danach „Lumen“ einfach
deinstallieren (siehe Abschnitt 5).


5. DEINSTALLIEREN
-----------------
Windows-Einstellungen > Apps > Installierte Apps > Lucerna > Deinstallieren.

Danach bleiben erhalten (und können bei Bedarf von Hand gelöscht werden):
- Einstellungen, Vorgaben, Vorschau-Speicher und KI-Modell im Ordner
  %APPDATA%\Lucerna   (in die Adresszeile des Explorers eingeben)
- die Bearbeitungsdateien *.lucerna.json neben den Fotos
Die Fotos selbst werden nie verändert oder gelöscht.


6. HILFE BEI PROBLEMEN
----------------------
Setup startet nicht / wird blockiert
  - Siehe Schritt 2 („Trotzdem ausführen“).
  - Auf Firmen-PCs (z. B. von der IT verwaltet) kann die Installation
    gesperrt sein – dann die IT-Abteilung fragen.
  - Manche Virenscanner prüfen unbekannte Programme länger. Kurz warten
    oder Lucerna im Virenscanner als vertrauenswürdig zulassen.

RAW-Dateien werden nur als kleine Vorschau angezeigt
  - In den Einstellungen nachsehen, ob „LibRaw gefunden“ angezeigt wird.
  - Falls nicht: dcraw_emu.exe aus dem LibRaw-Paket von https://www.libraw.org
    über „dcraw_emu.exe auswählen…“ einbinden.

NAS-Ordner lässt sich nicht öffnen
  - Den Pfad zuerst im Windows-Explorer öffnen und dort ggf. mit Benutzername
    und Passwort der NAS anmelden („Anmeldedaten speichern“ ankreuzen).
    Danach klappt es auch in Lucerna.

Das Programm reagiert nicht wie erwartet
  - Strg+R lädt die Oberfläche neu. F12 öffnet die Entwicklerwerkzeuge –
    ein Bildschirmfoto davon hilft bei der Fehlersuche.


7. LUCERNA SELBST AUS DEM QUELLCODE BAUEN (OPTIONAL)
-------------------------------------------------
Nur nötig, wenn kein fertiges Setup vorliegt:
1. Node.js (LTS) von https://nodejs.org installieren.
2. Den Lucerna-Projektordner lokal entpacken, z. B. nach C:\Lucerna-Build
   (nicht ins OneDrive).
3. „Windows-Programm-bauen.bat“ doppelklicken. Das Setup entsteht im
   Ordner „dist“.
Details stehen in der Datei LIESMICH.txt im Projektordner.


© 2026 Daniel Grüssing. Lizenz: GNU General Public License v3.0 (GPL-3.0).
Lucerna verwendet LibRaw (LGPL 2.1 / CDDL 1.0), sharp/libvips (Apache 2.0 /
LGPL 3.0), ONNX Runtime (MIT) und das Modell U²-Net (Apache 2.0).
