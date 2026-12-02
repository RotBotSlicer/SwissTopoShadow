"""Nebel-Daten für die Webseite erzeugen: python3 tools/fog_build.py _site/fog
Lädt den neusten vollständigen Lauf ICON-CH1-EPS (MeteoSchweiz Open Data) und schreibt PNG je Stunde + index.json."""
import os, sys
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "python"))
from schatten.fog import build

if __name__ == "__main__":
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    build(args[0] if args else "_site/fog", preview="--preview" in sys.argv)
