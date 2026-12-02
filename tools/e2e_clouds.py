"""Nebel/Wolken am Punkt: Prognose (Open-Meteo, hier nachgebildet) teilt die Sonnenzeit auf,
färbt das Profil (Band entlang der Sonnenbahn, violett = Nebel) und lässt sich ausschalten (dann keine Abfrage)."""
import functools, http.server, os, threading, json, datetime, time
from playwright.sync_api import sync_playwright
root = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "_site")
srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(http.server.SimpleHTTPRequestHandler, directory=root))
srv.RequestHandlerClass.log_message = lambda *a: None
threading.Thread(target=srv.serve_forever, daemon=True).start()
today = datetime.date.today()
t0 = int(datetime.datetime(today.year, today.month, today.day, tzinfo=datetime.timezone.utc).timestamp()) - 86400
hours = [t0 + 3600 * i for i in range(24 * 7)]
# Hochnebel bis 11 Uhr UTC (12 Uhr Ortszeit), dann klar, ab 14 Uhr UTC bewölkt
hod = lambda u: (u - t0) // 3600 % 24
fake = {"hourly": {"time": hours, "cloud_cover_low": [100 if hod(u) <= 10 else 0 for u in hours],
                   "cloud_cover": [100 if hod(u) <= 10 else 90 if hod(u) >= 14 else 10 for u in hours]}}
calls = []
def api(route):
    calls.append(route.request.url)
    route.fulfill(status=200, content_type="application/json", headers={"Access-Control-Allow-Origin": "*"}, body=json.dumps(fake))
with sync_playwright() as p:
    b = p.chromium.launch(executable_path="/usr/bin/google-chrome", headless=True, args=["--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
                          proxy={"server": os.environ["HTTPS_PROXY"], "bypass": "127.0.0.1"})
    pg = b.new_page(viewport={"width": 420, "height": 800}, locale="de-CH"); errs = []
    pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.route("**/api.open-meteo.com/**", api)
    u = f"http://127.0.0.1:{srv.server_port}/"
    pg.goto(u); pg.wait_for_timeout(1500); pg.evaluate("localStorage.clear(); localStorage.setItem('buildings3d','false'); localStorage.setItem('profile','true')"); pg.goto(u); pg.wait_for_timeout(1500)
    pg.fill("#date", today.isoformat()); pg.dispatch_event("#date", "change")
    lat, lon = 47.3663, 8.5458  # Sechseläutenplatz Zürich (offen)
    pg.evaluate(f"__app.setView({lat},{lon},14)"); pg.evaluate(f"__app.showPoint({lat},{lon})")
    pg.wait_for_function("!document.getElementById('clouds').hidden", timeout=600000)
    pg.wait_for_timeout(1500); txt = pg.inner_text("#clouds"); print("Wolken:", txt.replace("\n", " | "), "| Sonne:", pg.inner_text("#summary"), pg.inner_text("#ivs"))
    assert "Nebel" in txt and "bewölkt" in txt and "MeteoSchweiz" in txt
    assert "models=meteoswiss_icon_seamless" in calls[0] and "latitude=47.37" in calls[0], calls
    svg = pg.inner_html("#chart")
    violet, grey = svg.count('stroke="#8f6fc0"'), svg.count('stroke="#a9a9a2"')
    vdots = svg.count('fill="#8f6fc0"'); print("Band Nebel:", violet, "| Band bewölkt:", grey, "| violette Punkte:", vdots, "| Legende:", pg.inner_text("#lg-cloud"))
    assert violet == 1 and grey == 1 and vdots > 0 and "Nebel" in pg.inner_text("#lg-cloud")
    pg.screenshot(path="/tmp/clouds_on.png")
    # ausschalten: nichts mehr anzeigen, keine neue Abfrage
    n = len(calls); pg.evaluate("localStorage.removeItem('x')")
    pg.uncheck("#cloudsOn"); pg.wait_for_timeout(800)
    svg = pg.inner_html("#chart")
    assert pg.is_hidden("#clouds") and 'stroke="#8f6fc0"' not in svg and 'fill="#8f6fc0"' not in svg and pg.inner_text("#lg-cloud") == ""
    pg.fill("#date", (today + datetime.timedelta(days=1)).isoformat()); pg.dispatch_event("#date", "change"); pg.wait_for_timeout(1500)
    assert len(calls) == n, "Abfrage trotz ausgeschalteter Prognose"
    pg.reload(); pg.wait_for_timeout(1500); assert not pg.is_checked("#cloudsOn")
    # Tag ohne Prognose: keine Abfrage
    pg.check("#cloudsOn"); pg.fill("#date", (today + datetime.timedelta(days=30)).isoformat()); pg.dispatch_event("#date", "change"); pg.wait_for_timeout(3000)
    print("Abfragen:", len(calls)); assert pg.is_hidden("#clouds")
    print("Fehler:", errs); assert not errs
    b.close()
