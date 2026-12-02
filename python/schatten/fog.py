"""Nebelmeer aus der Wettervorhersage ICON-CH1-EPS von MeteoSchweiz (Open Data).

Idee: Das Modell liefert die tiefe Bewölkung (CLCL) auf 1 km. Wo Nebel an einem Hang endet, liegt seine
Obergrenze zwischen der Höhe der letzten Nebelzelle und der ersten freien, höheren Zelle. Diese Randwerte
werden in die Nebelfläche hinein gemittelt. Die App vergleicht dann ihr feines Gelände (2 m) mit dieser
Obergrenze: tiefer = im Nebel. Das gibt ein Nebelmeer, das viel feiner ist als das 1-km-Modell.

Ausgabe je Prognosestunde ein PNG auf einem regelmässigen Lon/Lat-Gitter:
R,G = Nebelobergrenze in m ü. M. (16 bit, 0 = kein Nebel), B = tiefe Bewölkung in %, A = 255.
Dazu index.json mit Gitter, Modelllauf und Stunden.
"""
from __future__ import annotations

import io
import json
import math
import time
import urllib.request
from dataclasses import dataclass

import numpy as np
from scipy import ndimage
from scipy.spatial import cKDTree

STAC = "https://data.geo.admin.ch/api/stac/v1"
COLLECTION = "ch.meteoschweiz.ogd-forecasting-icon-ch1"
FOG_LIMIT = 50.0   # tiefe Bewölkung ab der eine Zelle als Nebel gilt (%)
SIGMA = 8.0        # Glättung der Obergrenze (Gitterzellen, ~8 km)
GROW = 2           # Nebelgebiet um so viele Zellen erweitern (schmale Täler im feinen Gelände)


@dataclass(frozen=True)
class Grid:
    """Regelmässiges Gitter, Zeile 0 = Norden."""
    lon0: float = 5.80
    lat0: float = 47.95
    d: float = 0.01
    nx: int = 491
    ny: int = 226

    def lonlat(self):
        lon = self.lon0 + self.d * (np.arange(self.nx) + 0.5)
        lat = self.lat0 - self.d * (np.arange(self.ny) + 0.5)
        return np.meshgrid(lon, lat)

    def meta(self):
        return {"lon0": self.lon0, "lat0": self.lat0, "d": self.d, "nx": self.nx, "ny": self.ny}


# ---------------------------------------------------------------- Obergrenze schätzen (reine Rechnung, getestet)
def estimate_fog_top(clcl: np.ndarray, hs: np.ndarray, limit: float = FOG_LIMIT,
                     sigma: float = SIGMA, grow: int = GROW) -> np.ndarray:
    """Nebelobergrenze (m ü. M.) je Zelle, 0 = kein Nebel.

    clcl: tiefe Bewölkung in %, hs: Modellgelände in m (beide gleiches Gitter, NaN = ausserhalb).
    """
    valid = np.isfinite(clcl) & np.isfinite(hs)
    fog = valid & (clcl >= limit)
    if not fog.any():
        return np.zeros(clcl.shape, np.float32)
    h = np.where(valid, hs, np.nan)
    # Randwerte: Nebelzelle neben freier, höher gelegener Zelle → Mitte der beiden Höhen (kleinster Wert der Nachbarn)
    cand = np.full(h.shape, np.inf)
    ny, nx = h.shape
    for dy in (-1, 0, 1):
        for dx in (-1, 0, 1):
            if dy == 0 and dx == 0:
                continue
            sh = np.full(h.shape, np.nan)
            sf = np.zeros(h.shape, bool)
            ys, yd = (slice(max(dy, 0), ny + min(dy, 0)), slice(max(-dy, 0), ny + min(-dy, 0)))
            xs, xd = (slice(max(dx, 0), nx + min(dx, 0)), slice(max(-dx, 0), nx + min(-dx, 0)))
            sh[yd, xd] = h[ys, xs]
            sf[yd, xd] = (valid & ~fog)[ys, xs]
            ok = fog & sf & (sh > h)
            cand = np.where(ok, np.minimum(cand, (h + sh) / 2), cand)
    has = np.isfinite(cand)
    # Randwerte in die Fläche mitteln (gewichtet, Gauss)
    w = ndimage.gaussian_filter(has.astype(np.float64), sigma, mode="constant")
    s = ndimage.gaussian_filter(np.where(has, cand, 0.0), sigma, mode="constant")
    top = np.where(w > 1e-3, s / np.maximum(w, 1e-12), np.nan)
    if np.isfinite(top).any():
        # weiter weg vom Hangrand (Mitte eines grossen Nebelmeers): Wert des nächsten geschätzten Orts
        _, (iy, ix) = ndimage.distance_transform_edt(~np.isfinite(top), return_indices=True)
        top = top[iy, ix]
    else:
        # nirgends ein Hangrand (ganz bedeckt, Ebene): höchste Nebelzelle der Umgebung + 50 m
        top = ndimage.maximum_filter(np.where(fog, h, -1e4), size=15) + 50.0
    # Eine Nebelzelle liegt mindestens 30 m unter der Obergrenze
    top = np.where(fog, np.maximum(top, h + 30), top)
    area = ndimage.binary_dilation(fog, iterations=grow) & valid
    out = np.where(area, top, 0.0)
    return np.clip(np.nan_to_num(out), 0, 65535).astype(np.float32)


def preview_png(path, top, clcl, hs):
    """Kontrollbild: Gelände grau, tiefe Bewölkung blau, Gelände unter der Obergrenze violett."""
    from PIL import Image
    g = np.clip((np.nan_to_num(hs) - 200) / 3000, 0, 1)
    rgb = np.dstack([g, g, g]) * 200 + 40
    c = np.nan_to_num(clcl) / 100
    rgb[..., 2] += c * 60
    infog = (top > 0) & (np.nan_to_num(hs) < top)
    rgb[infog] = [150, 110, 200]
    Image.fromarray(np.clip(rgb, 0, 255).astype(np.uint8)).resize((top.shape[1] * 2, top.shape[0] * 2)).save(path)


def encode_png(top: np.ndarray, clcl: np.ndarray) -> bytes:
    from PIL import Image
    t = np.round(np.clip(top, 0, 65535)).astype(np.uint16)
    c = np.round(np.clip(np.nan_to_num(clcl), 0, 100)).astype(np.uint8)
    rgba = np.dstack([(t >> 8).astype(np.uint8), (t & 255).astype(np.uint8), c, np.full(t.shape, 255, np.uint8)])
    buf = io.BytesIO()
    Image.fromarray(rgba, "RGBA").save(buf, "PNG", optimize=True)
    return buf.getvalue()


# ---------------------------------------------------------------- Daten holen (MeteoSchweiz STAC, GRIB2)
def _post(url, body):
    req = urllib.request.Request(url, json.dumps(body).encode(), {"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.load(r)


def _get(url, tries=3):
    for i in range(tries):
        try:
            with urllib.request.urlopen(url, timeout=120) as r:
                return r.read()
        except Exception:
            if i == tries - 1:
                raise
            time.sleep(3 * (i + 1))


def search(body):
    """Alle Treffer einer STAC-Suche (mit Seiten)."""
    out, b = [], dict(body, collections=[COLLECTION], limit=100)
    while True:
        d = _post(f"{STAC}/search", b)
        out += d.get("features", [])
        nxt = next((l for l in d.get("links", []) if l.get("rel") == "next"), None)
        if not nxt:
            return out
        b = {**b, **nxt.get("body", {})} if nxt.get("merge") else nxt.get("body", b)


def horizon_h(s: str) -> int:
    """'P1DT09H00M00S' → 33"""
    d = int(s[1:s.index("D")])
    hh = int(s[s.index("T") + 1:s.index("H")])
    return 24 * d + hh


def latest_complete_run(var="CLCL", need=34):
    items = search({"forecast:variable": var, "forecast:perturbed": False})
    runs = {}
    for f in items:
        runs.setdefault(f["properties"]["forecast:reference_datetime"], []).append(f)
    for ref in sorted(runs, reverse=True):
        by_h = {}
        for f in sorted(runs[ref], key=lambda f: f["properties"].get("updated", "")):
            by_h[horizon_h(f["properties"]["forecast:horizon"])] = f  # doppelte Einträge: neuster zählt
        if len(by_h) >= need:
            return ref, [by_h[k] for k in sorted(by_h)]
    raise RuntimeError("kein vollständiger Modelllauf gefunden")


def grib_messages(data: bytes):
    import eccodes
    msgs = []
    with io.BytesIO(data) as f:
        while True:
            h = eccodes.codes_new_from_file(f, eccodes.CODES_PRODUCT_GRIB)
            if h is None:
                break
            try:
                msgs.append((eccodes.codes_get(h, "shortName"), eccodes.codes_get_values(h)))
            finally:
                eccodes.codes_release(h)
    return msgs


def grib_messages_file(data: bytes):
    """eccodes liest nur aus echten Dateien – Zwischendatei."""
    import tempfile, os
    import eccodes
    fd, path = tempfile.mkstemp(suffix=".grib2")
    os.write(fd, data); os.close(fd)
    msgs = []
    try:
        with open(path, "rb") as f:
            while True:
                h = eccodes.codes_new_from_file(f, eccodes.CODES_PRODUCT_GRIB)
                if h is None:
                    break
                try:
                    msgs.append((eccodes.codes_get(h, "shortName"), eccodes.codes_get_values(h)))
                finally:
                    eccodes.codes_release(h)
    finally:
        os.remove(path)
    return msgs


def constants():
    """Zellmittelpunkte (Grad) und Modellgelände der ICON-CH1-Zellen."""
    with urllib.request.urlopen(f"{STAC}/collections/{COLLECTION}/assets", timeout=60) as r:
        assets = json.load(r)
    href = next(a["href"] for a in assets.get("assets", assets) if "horizontal_constants" in a.get("id", ""))
    msgs = grib_messages_file(_get(href))
    names = [m[0] for m in msgs]
    print("Konstanten:", names, flush=True)
    pick = lambda *keys: next(v for n, v in msgs if n.lower() in keys)
    lat, lon = pick("clat", "tlat"), pick("clon", "tlon")
    if np.nanmax(np.abs(lat)) < 3.2:  # Radiant
        lat, lon = np.degrees(lat), np.degrees(lon)
    hs = pick("hsurf", "h", "orog")
    return lat, lon, hs


class Regrid:
    def __init__(self, lat, lon, grid: Grid):
        lon_g, lat_g = grid.lonlat()
        c = math.cos(math.radians(46.8))
        sel = (lon > grid.lon0 - 0.1) & (lon < grid.lon0 + grid.d * grid.nx + 0.1) \
            & (lat < grid.lat0 + 0.1) & (lat > grid.lat0 - grid.d * grid.ny - 0.1)
        self.sel = np.flatnonzero(sel)
        tree = cKDTree(np.c_[lon[sel] * c, lat[sel]])
        dist, self.idx = tree.query(np.c_[lon_g.ravel() * c, lat_g.ravel()])
        self.far = dist > 0.02  # keine Modellzelle in der Nähe (Rand)
        self.shape = lon_g.shape

    def __call__(self, v):
        out = v[self.sel][self.idx].astype(np.float32)
        out[self.far] = np.nan
        return out.reshape(self.shape)


def build(out_dir: str, grid: Grid = Grid(), preview: bool = False):
    import os
    os.makedirs(out_dir, exist_ok=True)
    ref, items = latest_complete_run()
    print("Modelllauf", ref, "–", len(items), "Stunden", flush=True)
    lat, lon, hs_cells = constants()
    rg = Regrid(lat, lon, grid)
    hs = rg(hs_cells)
    hours = []
    for f in items:
        p = f["properties"]
        asset = next(iter(f["assets"].values()))
        msgs = grib_messages_file(_get(asset["href"]))
        cl = rg(msgs[0][1])
        if np.nanmax(cl) <= 1.01:
            cl = cl * 100
        top = estimate_fog_top(cl, hs)
        t = int(np.datetime64(p["datetime"].replace("Z", "")).astype("datetime64[s]").astype(int))
        name = f"h{horizon_h(p['forecast:horizon']):02d}.png"
        with open(os.path.join(out_dir, name), "wb") as fh:
            fh.write(encode_png(top, cl))
        if preview:
            preview_png(os.path.join(out_dir, f"preview_{name}"), top, cl, hs)
        hours.append({"t": t, "file": name, "fog": round(float((top > 0).mean()), 3)})
    idx = {"run": ref, "made": int(time.time()), "grid": grid.meta(), "hours": hours,
           "source": "MeteoSchweiz ICON-CH1-EPS (Kontrolllauf), tiefe Bewölkung CLCL"}
    with open(os.path.join(out_dir, "index.json"), "w") as fh:
        json.dump(idx, fh)
    print("fertig:", len(hours), "Stunden", flush=True)
    return idx
