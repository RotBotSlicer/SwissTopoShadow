"""Sonnige Runde vorschlagen: Start Sennhof, 1 h ab 11:00 am 16.12.; 3 Vorschläge, wählen, übernehmen → Zeichenmodus
mit Wegpunkten → Fertig rechnet die Route. Braucht Wegnetz-Kacheln (WEGNETZ, Standard /tmp/wegnetz)."""
import functools, http.server, os, shutil, threading, base64, re
from playwright.sync_api import sync_playwright
base = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
root = os.path.join(base, "_site")
if not os.path.exists(os.path.join(root, "wegnetz", "index.json")):
    shutil.copytree(os.environ.get("WEGNETZ", "/tmp/wegnetz"), os.path.join(root, "wegnetz"), dirs_exist_ok=True)
srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(http.server.SimpleHTTPRequestHandler, directory=root))
srv.RequestHandlerClass.log_message = lambda *a: None
threading.Thread(target=srv.serve_forever, daemon=True).start()
with sync_playwright() as p:
    br = p.chromium.launch(executable_path="/usr/bin/google-chrome", headless=True, args=["--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
                           proxy={"server": os.environ["HTTPS_PROXY"], "bypass": "127.0.0.1"})
    pg = br.new_page(viewport={"width": 390, "height": 844}, locale="de-CH"); errs = []
    pg.on("pageerror", lambda e: (errs.append(str(e)), print("  STACK:", e.stack[:500], flush=True)))
    pg.route("**/api.open-meteo.com/**", lambda r: r.fulfill(status=500, body="x"))
    u = f"http://127.0.0.1:{srv.server_port}/"
    pg.goto(u); pg.wait_for_timeout(1000)
    pg.evaluate("localStorage.clear(); localStorage.setItem('buildings3d','false'); localStorage.setItem('clouds','false')"); pg.goto(u); pg.wait_for_timeout(1500)
    pg.fill("#date", "2026-12-16"); pg.dispatch_event("#date", "change")
    pg.evaluate("__app.setView(47.4690, 8.7590, 13.6)"); pg.wait_for_timeout(2500)
    pg.click("#route-suggest"); assert pg.is_visible("#suggest-float") and pg.is_hidden("#sheet")
    pg.select_option("#sg-dur", "60"); pg.fill("#sg-start", "11:00")
    pg.click("#sg-go")
    pg.wait_for_function("document.querySelectorAll('#sg-list button').length > 0 || /Keine|Kein Weg|Route:/.test(document.getElementById('sg-msg').textContent)", timeout=900000)
    opts = [b.inner_text() for b in pg.query_selector_all("#sg-list button")]
    print("Vorschläge:", opts, "|", pg.inner_text("#sg-msg"))
    assert len(opts) >= 2
    d = pg.evaluate("new Promise(r=>{const m=__app.mv.map; m.once('render',()=>r(m.getCanvas().toDataURL())); m.triggerRepaint();})")
    open("/tmp/suggest_map.png", "wb").write(base64.b64decode(d.split(",")[1]))
    pg.screenshot(path="/tmp/suggest_phone.png")
    pg.click("#sg-list button:nth-child(2)"); pg.wait_for_timeout(500)
    pg.click("#sg-take")
    assert pg.is_visible("#draw-float")
    pg.wait_for_function("document.getElementById('draw-msg').textContent.includes('Wanderwegen')", timeout=120000)
    print("Zeichenmodus:", pg.inner_text("#draw-msg"), "| Wegpunkte:", pg.evaluate("document.querySelectorAll('.wp-marker').length"))
    pg.click("#draw-done")
    pg.wait_for_function("!document.getElementById('route-sum').classList.contains('stale') && document.getElementById('route-sum').textContent.includes('km')", timeout=600000)
    s = pg.inner_text("#route-sum"); print("Route:", s.replace("\n", " | "))
    m = re.search(r"\((\d\d):(\d\d)", s); assert m and m.group(1) == "11"
    print("Fehler:", errs); br.close()
assert not errs
