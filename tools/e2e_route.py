"""Route aus GPX: laden, Linie auf der Karte, Zusammenfassung, Höhenprofil; Startzeit/Aktivität ändern den Zeitplan.
Lauterbrunnen–Stechelberg: im Dezember am Vormittag fast nur Schatten, im Juni über Mittag Sonne."""
import functools, http.server, os, threading
from playwright.sync_api import sync_playwright
base = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
root = os.path.join(base, "_site")
srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(http.server.SimpleHTTPRequestHandler, directory=root))
srv.RequestHandlerClass.log_message = lambda *a: None
threading.Thread(target=srv.serve_forever, daemon=True).start()
gpx = os.path.join(base, "tools", "fixtures", "lauterbrunnen.gpx")
with sync_playwright() as p:
    br = p.chromium.launch(executable_path="/usr/bin/google-chrome", headless=True, args=["--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
                           proxy={"server": os.environ["HTTPS_PROXY"], "bypass": "127.0.0.1"})
    pg = br.new_page(viewport={"width": 420, "height": 900}, locale="de-CH"); errs = []
    pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.route("**/api.open-meteo.com/**", lambda r: r.fulfill(status=500, body="x"))
    u = f"http://127.0.0.1:{srv.server_port}/"
    pg.goto(u); pg.wait_for_timeout(1000)
    pg.evaluate("localStorage.clear(); localStorage.setItem('buildings3d','false'); localStorage.setItem('clouds','false')"); pg.goto(u); pg.wait_for_timeout(1500)
    pg.fill("#date", "2026-12-16"); pg.dispatch_event("#date", "change")
    pg.set_input_files("#gpx", gpx)
    pg.wait_for_function("document.getElementById('route-sum').textContent.includes('km')", timeout=600000)
    s1 = pg.inner_text("#route-sum"); print("Dez, Wandern 09:00:", s1.replace("\n", " | "))
    assert "Schatten" in s1
    n_path = pg.evaluate("document.querySelectorAll('#route-chart path').length"); assert n_path >= 2
    assert pg.evaluate("__app.mv.map.querySourceFeatures('route').length + (__app.mv.map.getLayer('route') ? 1 : 0)") >= 1
    pg.select_option("#act", "bike"); pg.wait_for_timeout(500)
    s2 = pg.inner_text("#route-sum"); print("Velo:", s2.replace("\n", " | "), "| Tempo", pg.input_value("#speed"))
    assert pg.input_value("#speed") == "18" and s2 != s1
    pg.select_option("#act", "hike"); pg.fill("#start", "11:00"); pg.dispatch_event("#start", "change"); pg.wait_for_timeout(500)
    s3 = pg.inner_text("#route-sum"); print("Start 11:00:", s3.replace("\n", " | "))
    assert "(11:00" in s3
    pg.wait_for_timeout(6000); pg.screenshot(path="/tmp/route_dec.png", full_page=True)
    pg.fill("#date", "2026-06-21"); pg.dispatch_event("#date", "change")
    pg.wait_for_timeout(500); pg.wait_for_function("!document.getElementById('route-sum').classList.contains('stale') && document.getElementById('route-sum').textContent.includes('Sonne')", timeout=600000)
    s4 = pg.inner_text("#route-sum"); print("Juni 11:00:", s4.replace("\n", " | "))
    pg.screenshot(path="/tmp/route_jun.png", full_page=True)
    # bleibt nach Neuladen erhalten
    pg.reload(); pg.wait_for_function("document.getElementById('route-sum').textContent.includes('km')", timeout=600000)
    print("nach Neuladen:", pg.inner_text("#route-name"))
    pg.click("#route-clear"); assert pg.is_hidden("#route-opts")
    print("Fehler:", errs); br.close()
assert not errs
