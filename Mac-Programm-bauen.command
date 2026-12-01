#!/bin/bash
# Lucerna – Mac-Programm bauen
# Doppelklick (beim ersten Mal: Rechtsklick > Öffnen) oder im Terminal: bash Mac-Programm-bauen.command
cd "$(dirname "$0")" || exit 1
echo ""
echo "  =============================================="
echo "   Lucerna - Mac-Programm bauen"
echo "  =============================================="
echo ""

if ! command -v node >/dev/null 2>&1; then
  echo "  Node.js ist nicht installiert."
  echo "  Bitte die LTS-Version von https://nodejs.org installieren"
  echo "  (oder per Homebrew: brew install node) und dieses Skript erneut starten."
  read -n 1 -s -r -p "  Taste drücken zum Beenden …"; exit 1
fi
echo "  Node.js gefunden: $(node --version)"

case "$PWD" in *OneDrive*|*"Library/Mobile Documents"*)
  echo ""; echo "  HINWEIS: Der Ordner liegt in einer Cloud (OneDrive/iCloud). Das kann den Build stören."
  echo "  Besser z. B. nach ~/Lucerna-Build verschieben."; echo "";;
esac

TARGET="vendor/libraw/mac"
mkdir -p "$TARGET"
echo ""
echo "  [1/3] LibRaw für die RAW-Entwicklung einrichten …"
if [ -x "$TARGET/dcraw_emu" ]; then
  echo "  LibRaw ist bereits vorhanden."
else
  TMP="$(mktemp -d)"
  OK=0
  for V in 0.22.3 0.22.2 0.22.1 0.22.0; do
    URL="https://www.libraw.org/data/LibRaw-$V-macOS.zip"
    echo "  Lade LibRaw $V …"
    if curl -fsSL "$URL" -o "$TMP/libraw.zip"; then
      unzip -q -o "$TMP/libraw.zip" -d "$TMP" || continue
      EXE="$(find "$TMP" -type f -name dcraw_emu -perm -u+x 2>/dev/null | head -n 1)"
      [ -z "$EXE" ] && EXE="$(find "$TMP" -type f -name dcraw_emu 2>/dev/null | head -n 1)"
      if [ -n "$EXE" ]; then
        cp "$EXE" "$TARGET/"
        find "$(dirname "$EXE")" -maxdepth 1 -name '*.dylib' -exec cp {} "$TARGET/" \; 2>/dev/null
        for L in COPYRIGHT LICENSE.LGPL LICENSE.CDDL; do F="$(find "$TMP" -maxdepth 2 -name "$L" | head -n 1)"; [ -n "$F" ] && cp "$F" "$TARGET/"; done
        chmod +x "$TARGET/dcraw_emu"
        xattr -cr "$TARGET" 2>/dev/null
        echo "LibRaw $V (libraw.org)" > "$TARGET/VERSION.txt"
        echo "  LibRaw $V eingerichtet."; OK=1; break
      fi
    fi
  done
  rm -rf "$TMP"
  if [ "$OK" != "1" ]; then
    # Alternative: Homebrew
    if command -v brew >/dev/null 2>&1; then
      echo "  Versuche Homebrew (brew install libraw) …"
      brew install libraw >/dev/null 2>&1
      for P in /opt/homebrew/bin/dcraw_emu /usr/local/bin/dcraw_emu; do [ -x "$P" ] && { cp "$P" "$TARGET/"; OK=1; echo "  LibRaw aus Homebrew übernommen."; break; }; done
    fi
  fi
  if [ "$OK" != "1" ]; then
    echo ""
    echo "  LibRaw konnte nicht automatisch eingerichtet werden."
    echo "  Bitte von https://www.libraw.org/download das macOS-Paket laden und"
    echo "  dcraw_emu nach $PWD/$TARGET kopieren – oder 'brew install libraw' ausführen."
    echo "  Lucerna wird trotzdem gebaut; RAW-Dateien zeigt es dann nur als Vorschau."
    echo ""
  fi
fi

echo ""
echo "  [2/3] Pakete installieren (npm install) …"
npm install || { echo "  npm install ist fehlgeschlagen."; read -n 1 -s -r -p "  Taste drücken …"; exit 1; }

echo ""
echo "  [3/3] Programm bauen …"
if [ "$(uname -m)" = "arm64" ]; then npm run dist:mac; else npm run dist:mac-intel; fi || { echo "  Der Build ist fehlgeschlagen."; read -n 1 -s -r -p "  Taste drücken …"; exit 1; }

echo ""
echo "  Fertig! Die Datei Lucerna-*.dmg liegt im Ordner \"dist\"."
echo "  Öffnen, Lucerna in den Programme-Ordner ziehen."
echo "  Beim ersten Start: Rechtsklick auf Lucerna > Öffnen (das Programm ist nicht signiert)."
open dist 2>/dev/null
read -n 1 -s -r -p "  Taste drücken zum Beenden …"
