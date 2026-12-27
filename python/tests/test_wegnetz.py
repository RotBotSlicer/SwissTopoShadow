import numpy as np
from schatten.wegnetz import classify, flags, simplify, quantize, encode_tile, decode_tile


def test_klassen_und_merkmale():
    assert classify("Autobahn") is None and classify("Einfahrt") is None
    assert classify("2m Weg") == 5 and classify("1m Wegfragment") == classify("2m Wegfragment")
    f = flags("Bergwanderweg", "Natur", "Bruecke mit Treppe", "Keine", "Falsch")
    assert f & 3 == 2 and f & 4 and f & 8 and not f & 32
    assert flags("", "Hart", "Tunnel", "Gesperrt", "Wahr") == 16 | 32 | 64


def test_vereinfachen_behaelt_endpunkte():
    x = np.linspace(0, 100, 101)
    p = np.c_[x, 0.2 * np.sin(x)]
    s = simplify(p, 1.5)
    assert len(s) == 2 and (s[0] == p[0]).all() and (s[-1] == p[-1]).all()
    knick = np.array([[0, 0], [50, 10], [100, 0.0]])
    assert len(simplify(knick, 1.5)) == 3


def test_kachel_rundweg_und_lange_schritte():
    a = quantize(np.array([[2600000.13, 1200000.0], [2600010.0, 1200005.0]]))
    b = quantize(np.array([[2600000.0, 1200000.0], [2620000.0, 1200000.0]]))  # 20 km: wird unterteilt
    assert len(b) == 4 and np.abs(np.diff(b, axis=0)).max() <= 32000
    edges = decode_tile(encode_tile([(5, 1, a), (3, 0, b)]))
    assert edges[0][:2] == (5, 1) and np.allclose(edges[0][2][0], [2600000.25, 1200000.0])
    assert np.allclose(edges[1][2][-1], [2620000.0, 1200000.0])
