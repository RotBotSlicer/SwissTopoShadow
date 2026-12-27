"""Wegnetz für die Wegsuche im Browser: swissTLM3D Strassen und Wege → kleine Binärkacheln (5 × 5 km, LV95).

Jede Strecke (TLM_STRASSE) wird der Kachel ihres Mittelpunkts zugeordnet. Knoten sind die Endpunkte
(auf 0.25 m gerundet); weil swissTLM3D topologisch sauber ist, treffen sich verbundene Strecken genau dort,
auch über Kachelgrenzen hinweg. Die Linien werden für die Anzeige vereinfacht (Endpunkte bleiben exakt).

Kachel-Format (little endian), Datei wegnetz/<tx>_<ty>.bin mit tx = floor(E/5000), ty = floor(N/5000):
  u32 'WEG1', u32 Anzahl Strecken, u32 Anzahl Punkte
  je Strecke: u8 Klasse, u8 Merkmale, u16 Anzahl Punkte
  Punkte aller Strecken nacheinander: erster Punkt jeder Strecke i32 E, i32 N (Einheit 0.25 m, absolut),
  weitere Punkte i16 dE, i16 dN (Differenz zum vorigen Punkt).
Merkmale (Bits): 0-1 Wanderweg (0 keiner, 1 Wanderweg, 2 Bergwanderweg, 3 Alpinwanderweg), 2 Naturbelag,
  3 Treppe, 4 Tunnel/Galerie, 5 gesperrt/nicht begehbar (Panzerpiste, Renn-/Teststrecke, gesperrt), 6 Einbahn.
"""
from __future__ import annotations

import json
import math
import os
import struct
from collections import defaultdict

import numpy as np

TILE = 5000.0
Q = 4.0  # Punkte in 0.25-m-Schritten
SIMPLIFY = 1.5  # Toleranz der Vereinfachung in m

# Klassen (Reihenfolge = Code); fehlende Objektarten (Autobahn, Ein-/Ausfahrt …) kommen nicht ins Wegnetz
CLASSES = ["10m Strasse", "8m Strasse", "6m Strasse", "4m Strasse", "3m Strasse", "2m Weg", "1m Weg",
           "Wegfragment", "Markierte Spur", "Verbindung", "Platz", "Zufahrt", "Klettersteig"]
_CLS = {n: i for i, n in enumerate(CLASSES)}
_CLS.update({"1m Wegfragment": _CLS["Wegfragment"], "2m Wegfragment": _CLS["Wegfragment"],
             "Dienstzufahrt": _CLS["Zufahrt"]})
_WW = {"Wanderweg": 1, "Bergwanderweg": 2, "Alpinwanderweg": 3}
_BLOCK = {"Panzerpiste", "Rennstrecke", "Teststrecke", "Gesperrt", "Allgemeines Fahrverbot__nicht_fuer_fuss"}


def classify(objektart: str):
    """Code der Klasse oder None (nicht ins Wegnetz)."""
    return _CLS.get(objektart)


def flags(wanderwege: str, belag: str, kunstbaute: str, beschraenkung: str, einbahn: str) -> int:
    f = _WW.get(wanderwege, 0)
    if belag == "Natur":
        f |= 4
    if "Treppe" in (kunstbaute or ""):
        f |= 8
    if kunstbaute in ("Tunnel", "Galerie", "Bruecke mit Galerie"):
        f |= 16
    if beschraenkung in ("Panzerpiste", "Rennstrecke", "Teststrecke", "Gesperrt"):
        f |= 32
    if einbahn == "Wahr":
        f |= 64
    return f


def simplify(pts: np.ndarray, tol: float = SIMPLIFY) -> np.ndarray:
    """Douglas-Peucker (2D), Endpunkte bleiben."""
    if len(pts) <= 2:
        return pts
    keep = np.zeros(len(pts), bool)
    keep[0] = keep[-1] = True
    stack = [(0, len(pts) - 1)]
    while stack:
        a, b = stack.pop()
        if b <= a + 1:
            continue
        p, q = pts[a], pts[b]
        d = q - p
        L = math.hypot(*d)
        seg = pts[a + 1:b] - p
        dist = np.abs(seg[:, 0] * d[1] - seg[:, 1] * d[0]) / L if L > 0 else np.hypot(seg[:, 0], seg[:, 1])
        i = int(np.argmax(dist))
        if dist[i] > tol:
            m = a + 1 + i
            keep[m] = True
            stack += [(a, m), (m, b)]
    return pts[keep]


def quantize(pts: np.ndarray) -> np.ndarray:
    """Auf 0.25 m gerundete ganze Zahlen; zu lange Schritte (über i16) werden unterteilt."""
    q = np.round(pts * Q).astype(np.int64)
    out = [q[0]]
    for p in q[1:]:
        d = p - out[-1]
        n = int(max(1, math.ceil(np.abs(d).max() / 32000)))
        for k in range(1, n + 1):
            out.append(out[-1 - (k - 1)] + (d * k) // n if k < n else p)
    return np.array(out, np.int64)


def encode_tile(edges) -> bytes:
    """edges: Liste (Klasse, Merkmale, Punkte als int-Array n×2 in 0.25 m)."""
    head = struct.pack("<4sII", b"WEG1", len(edges), sum(len(e[2]) for e in edges))
    meta = b"".join(struct.pack("<BBH", c, f, len(p)) for c, f, p in edges)
    pts = bytearray()
    for _, _, p in edges:
        pts += struct.pack("<ii", int(p[0][0]), int(p[0][1]))
        if len(p) > 1:
            pts += np.diff(p, axis=0).astype("<i2").tobytes()
    return head + meta + bytes(pts)


def decode_tile(data: bytes):
    """Gegenstück (für Tests): Liste (Klasse, Merkmale, Punkte in m)."""
    magic, ne, _ = struct.unpack_from("<4sII", data, 0)
    assert magic == b"WEG1"
    meta = [struct.unpack_from("<BBH", data, 12 + 4 * i) for i in range(ne)]
    off, out = 12 + 4 * ne, []
    for c, f, n in meta:
        x, y = struct.unpack_from("<ii", data, off)
        off += 8
        d = np.frombuffer(data, "<i2", 2 * (n - 1), off).reshape(-1, 2).astype(np.int64)
        off += 4 * (n - 1)
        p = np.vstack([[x, y], np.cumsum(d, axis=0) + [x, y]]) if n > 1 else np.array([[x, y]])
        out.append((c, f, p / Q))
    return out


def build(shp: str, out_dir: str, release: str = ""):
    import shapefile
    os.makedirs(out_dir, exist_ok=True)
    r = shapefile.Reader(shp)
    names = [f[0] for f in r.fields[1:]]
    need = ["OBJEKTART", "WANDERWEGE", "BELAGSART", "KUNSTBAUTE", "VERKEHRSBE", "RICHTUNGSG"]
    ix = [names.index(k) for k in need]
    tiles = defaultdict(list)
    n_in = n_out = n_pts = 0
    for sr in r.iterShapeRecords():
        n_in += 1
        rec = sr.record
        oa, ww, bel, kb, vb, rg = (rec[i] for i in ix)
        c = classify(oa)
        if c is None or not sr.shape.points:
            continue
        pts = np.asarray(sr.shape.points, float)[:, :2]
        if len(pts) < 2:
            continue
        q = quantize(simplify(pts))
        mid = pts[len(pts) // 2]
        tiles[(int(mid[0] // TILE), int(mid[1] // TILE))].append((c, flags(ww, bel, kb, vb, rg), q))
        n_out += 1
        n_pts += len(q)
        if n_in % 200000 == 0:
            print(f"{n_in} Strecken gelesen", flush=True)
    sizes = {}
    for (tx, ty), edges in tiles.items():
        b = encode_tile(edges)
        name = f"{tx}_{ty}.bin"
        with open(os.path.join(out_dir, name), "wb") as fh:
            fh.write(b)
        sizes[name] = len(b)
    idx = {"version": 1, "release": release, "tile": TILE, "q": Q, "classes": CLASSES,
           "tiles": sorted(sizes), "edges": n_out, "points": n_pts,
           "source": "swissTLM3D Strassen und Wege, © swisstopo"}
    with open(os.path.join(out_dir, "index.json"), "w") as fh:
        json.dump(idx, fh)
    total = sum(sizes.values())
    print(f"{n_out} von {n_in} Strecken, {n_pts} Punkte, {len(sizes)} Kacheln, {total / 1e6:.1f} MB "
          f"(grösste {max(sizes.values()) / 1e3:.0f} kB)", flush=True)
    return idx
