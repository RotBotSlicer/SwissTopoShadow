"""Nebel-Daten für die Webseite erzeugen: python3 tools/fog_build.py _site/fog
Lädt den neusten vollständigen Lauf ICON-CH1-EPS (MeteoSchweiz Open Data) und schreibt PNG je Stunde + index.json."""
import os, sys
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "python"))
from schatten.fog import build

if __name__ == "__main__":
    build(sys.argv[1] if len(sys.argv) > 1 else "_site/fog")
