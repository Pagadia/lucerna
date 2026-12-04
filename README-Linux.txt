LUCERNA FÜR LINUX – INSTALLATION
================================

Lucerna ist ein schlankes Programm zum Sichten, Entwickeln und Exportieren von
Fotos – RAW-Dateien (z. B. Sony ARW) ebenso wie JPEG, PNG, TIFF und WebP.
Die Originalfotos werden dabei nie verändert.

Download: https://github.com/Pagadia/lucerna/releases/latest


1. VORAUSSETZUNGEN
------------------
- 64-Bit-Linux (x86_64) mit grafischer Oberfläche, z. B. Ubuntu 22.04 oder
  neuer, Debian 12, Linux Mint 21, Fedora 38, openSUSE Tumbleweed
- Mindestens 8 GB Arbeitsspeicher, empfohlen 16 GB
  (für RAW-Dateien mit sehr hoher Auflösung, z. B. 61 Megapixel)
- Etwa 500 MB freier Speicherplatz
- Internet wird nicht benötigt. Nur die KI-Funktion „Motiv auswählen“ lädt
  beim ersten Gebrauch einmalig ein KI-Modell (ca. 170 MB) herunter.
  Fotos werden niemals ins Internet übertragen.

Der RAW-Entwickler (LibRaw) ist im Programm enthalten.


2A. UBUNTU, DEBIAN, LINUX MINT: .deb-PAKET (empfohlen)
------------------------------------------------------
Datei:  lucerna_1.8.3_amd64.deb

- Doppelklick auf die Datei öffnet die Software-Verwaltung > „Installieren“.
- Oder im Terminal im Download-Ordner:

      sudo apt install ./lucerna_1.8.3_amd64.deb

Lucerna erscheint danach im Anwendungsmenü (Kategorie Grafik).
Deinstallieren:  sudo apt remove lucerna
Neue Version:    einfach die neue .deb-Datei genauso installieren.


2B. ALLE ANDEREN DISTRIBUTIONEN: AppImage
-----------------------------------------
Datei:  Lucerna-1.8.3-x86_64.AppImage

Ein AppImage ist ein einzelnes, eigenständiges Programm – keine Installation.

1. Datei z. B. nach ~/Programme verschieben.
2. Ausführbar machen: Rechtsklick > Eigenschaften > Berechtigungen >
   „Als Programm ausführen“ – oder im Terminal:

      chmod +x Lucerna-1.8.3-x86_64.AppImage

3. Doppelklick zum Starten.

Startet das AppImage nicht:
- Fehlermeldung zu FUSE / „libfuse.so.2“: das Paket libfuse2 installieren
  (Ubuntu 24.04: sudo apt install libfuse2t64,
   ältere Ubuntu/Debian: sudo apt install libfuse2,
   Fedora: sudo dnf install fuse-libs).
- Meldung zur „SUID sandbox“ / „chrome-sandbox“ (z. B. unter Ubuntu 24.04):
  das .deb-Paket verwenden – oder das AppImage so starten:

      ./Lucerna-1.8.3-x86_64.AppImage --no-sandbox


3. NAS UND SPEICHERKARTEN
-------------------------
- Speicherkarten und USB-Sticks erscheinen in Lucerna links unter den
  Ordnern, sobald sie eingehängt sind (/media/<Name>, /run/media/<Name>).
- NAS: Die Freigabe im Dateimanager verbinden (z. B. smb://NAS/Fotos) oder
  dauerhaft unter /mnt einhängen. In Lucerna über „Pfad…“ den Ordner angeben,
  z. B. /mnt/fotos, und mit „+“ bei „Favoriten“ merken.
  Hinweis: Freigaben, die nur im Dateimanager verbunden sind (GVFS), liegen
  unter /run/user/<Nummer>/gvfs/… – auch dieser Pfad funktioniert.


4. WO LIEGEN DIE DATEN?
-----------------------
- Bearbeitungen: neben jedem Foto als *.lucerna.json
- Einstellungen, Vorgaben, Vorschau-Speicher, KI-Modell:
  ~/.config/Lucerna


5. DEINSTALLIEREN
-----------------
- .deb:      sudo apt remove lucerna
- AppImage:  die Datei löschen
- Optional:  den Ordner ~/.config/Lucerna löschen


© 2026 Daniel Grüssing. Lizenz: GNU General Public License v3.0 (GPL-3.0).
