import io
import numpy as np
from PIL import Image
from schatten.fog import estimate_fog_top, encode_png, horizon_h, Grid, Regrid


def bowl(top=900.0, n=120):
    """Mittelland-Becken (400 m) mit Hängen bis 1500 m; Nebel bis zur Obergrenze."""
    y, x = np.mgrid[0:n, 0:n]
    r = np.hypot(x - n / 2, y - n / 2)
    hs = 400 + np.clip(r - 20, 0, None) * 30.0
    clcl = np.where(hs < top, 100.0, 0.0)
    return hs, clcl


def test_obergrenze_im_becken():
    hs, clcl = bowl(900)
    top = estimate_fog_top(clcl, hs)
    inner = top[50:70, 50:70]
    assert np.all(np.abs(inner - 900) < 40), (inner.min(), inner.max())
    assert top[0, 0] == 0  # weit weg vom Nebel: nichts


def test_kein_nebel():
    hs, _ = bowl()
    assert not estimate_fog_top(np.zeros_like(hs), hs).any()


def test_ganz_bedeckt_ohne_hangrand():
    hs = np.full((40, 40), 450.0)
    top = estimate_fog_top(np.full_like(hs, 100.0), hs)
    assert np.all(top >= 480)


def test_png_rundweg():
    hs, clcl = bowl()
    top = estimate_fog_top(clcl, hs)
    a = np.asarray(Image.open(io.BytesIO(encode_png(top, clcl))))
    back = a[..., 0].astype(int) * 256 + a[..., 1]
    assert np.abs(back - np.round(top)).max() <= 0
    assert a[60, 60, 2] == 100 and a[60, 60, 3] == 255


def test_horizont():
    assert horizon_h("P0DT03H00M00S") == 3 and horizon_h("P1DT09H00M00S") == 33


def test_regrid_naechste_zelle():
    g = Grid(lon0=8.0, lat0=47.0, d=0.01, nx=10, ny=5)
    lon, lat = np.meshgrid(np.arange(7.9, 8.2, 0.005), np.arange(46.9, 47.1, 0.005))
    rg = Regrid(lat.ravel(), lon.ravel(), g)
    v = rg(lon.ravel() * 100)
    assert v.shape == (5, 10) and abs(v[0, 0] - 800.5) < 0.6
