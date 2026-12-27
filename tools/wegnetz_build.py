"""Wegnetz-Kacheln bauen: python3 tools/wegnetz_build.py <ausgabeordner>
Holt aus dem neusten swissTLM3D (data.geo.admin.ch) nur die Strassen und Wege (TLM_STRASSE, ~0.5 GB statt 3.6 GB)
per Range-Anfragen aus dem ZIP und schreibt die Kacheln (siehe python/schatten/wegnetz.py)."""
import json, os, shutil, sys, tempfile, urllib.request, zipfile
sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "python"))
from schatten.httpzip import HttpFile
from schatten.wegnetz import build

STAC = "https://data.geo.admin.ch/api/stac/v0.9/collections/ch.swisstopo.swisstlm3d/items?limit=100"

def newest_shp_zip():
    items = json.load(urllib.request.urlopen(STAC, timeout=60))["features"]
    item = max(items, key=lambda f: f["id"])
    href = next(a["href"] for k, a in item["assets"].items() if k.endswith(".shp.zip"))
    return item["id"], href

if __name__ == "__main__":
    out = sys.argv[1] if len(sys.argv) > 1 else "wegnetz"
    rel, url = newest_shp_zip()
    print("Quelle:", rel, url, flush=True)
    tmp = tempfile.mkdtemp()
    z = zipfile.ZipFile(HttpFile(url, block=8 << 20))
    for ext in ("shp", "shx", "dbf", "prj", "cpg"):
        name = next(i.filename for i in z.infolist() if i.filename.replace("\\", "/").endswith("/swissTLM3D_TLM_STRASSE." + ext))
        with z.open(name) as src, open(os.path.join(tmp, "TLM_STRASSE." + ext), "wb") as dst:
            shutil.copyfileobj(src, dst, 1 << 22)
    build(os.path.join(tmp, "TLM_STRASSE"), out, rel)
    shutil.rmtree(tmp)
