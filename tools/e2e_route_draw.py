"""Route zeichnen: Wegpunkte antippen (Sennhof → Kyburg → zurück), Weg folgt dem Wegnetz, Fertig rechnet Sonne/Schatten;
Rückgängig, Punkt löschen, GPX speichern; nach Neuladen wieder da. Braucht Wegnetz-Kacheln (WEGNETZ, Standard /tmp/wegnetz)."""
import functools, http.server, os, shutil, threading
from playwright.sync_api import sync_playwright
base = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
root = os.path.join(base, "_site")
src = os.environ.get("WEGNETZ", "/tmp/wegnetz")
if not os.path.exists(os.path.join(root, "wegnetz", "index.json")):
    shutil.copytree(src, os.path.join(root, "wegnetz"), dirs_exist_ok=True)
srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(http.server.SimpleHTTPRequestHandler, directory=root))
srv.RequestHandlerClass.log_message = lambda *a: None
threading.Thread(target=srv.serve_forever, daemon=True).start()
WPS = [(47.4690, 8.7590), (47.4580, 8.7440), (47.4640, 8.7480)]  # Sennhof, Kyburg, Zwischenpunkt
with sync_playwright() as p:
    br = p.chromium.launch(executable_path="/usr/bin/google-chrome", headless=True, args=["--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
                           proxy={"server": os.environ["HTTPS_PROXY"], "bypass": "127.0.0.1"})
    ctx = br.new_context(viewport={"width": 390, "height": 844}, locale="de-CH", accept_downloads=True)
    pg = ctx.new_page(); errs = []
    pg.on("pageerror", lambda e: (errs.append(str(e)), print("  STACK:", e.stack[:600], flush=True))); pg.on("console", lambda m: m.type in ("error","warning") and "GL Driver" not in m.text and print("  console:", m.text[:200], flush=True))
    pg.route("**/api.open-meteo.com/**", lambda r: r.fulfill(status=500, body="x"))
    u = f"http://127.0.0.1:{srv.server_port}/"
    pg.goto(u); pg.wait_for_timeout(1000)
    pg.evaluate("localStorage.clear(); localStorage.setItem('buildings3d','false'); localStorage.setItem('clouds','false'); localStorage.setItem('drawSun','false')"); pg.goto(u); pg.wait_for_timeout(1500)
    pg.fill("#date", "2026-12-16"); pg.dispatch_event("#date", "change")
    pg.evaluate("__app.setView(47.4635, 8.7515, 13.9)"); pg.wait_for_timeout(2500)
    pg.click("#route-draw"); assert pg.is_visible("#draw-float") and pg.is_hidden("#sheet")
    def tap(lat, lon):
        xy = pg.evaluate(f"(()=>{{const p=__app.mv.map.project([{lon},{lat}]); const r=__app.mv.map.getCanvas().getBoundingClientRect(); return [p.x+r.left, p.y+r.top]}})()")
        hit = pg.evaluate(f"(()=>{{const e=document.elementFromPoint({xy[0]},{xy[1]}); return (e.className.baseVal ?? e.className) + '|' + e.tagName + '|' + e.id + '|' + (e.closest('[id]')||{{}}).id}})()")
        assert "maplibregl" in str(hit), f"Punkt verdeckt: {hit} bei {xy}"
        pg.mouse.click(*xy); pg.wait_for_timeout(600)
    pg.evaluate("__app.mv.map.on('click', () => window.__c = (window.__c || 0) + 1); document.addEventListener('mouseup', () => window.__m = (window.__m||0)+1, true)")
    for w in WPS: tap(*w)
    print("  clicks:", pg.evaluate("[window.__c, window.__m]"))
    print("  hit:", [pg.evaluate(f"(()=>{{const p=__app.mv.map.project([{w[1]},{w[0]}]); const e=document.elementFromPoint(p.x,p.y); return e.tagName+'|'+e.id+'|'+e.className}})()") for w in WPS])
    print("  xy:", [pg.evaluate(f"(()=>{{const p=__app.mv.map.project([{w[1]},{w[0]}]); return [Math.round(p.x),Math.round(p.y)]}})()") for w in WPS], pg.evaluate("[innerWidth, innerHeight, JSON.stringify(__app.mv.map.getCanvas().getBoundingClientRect())]"))
    [print("  status:", repr(pg.inner_text("#draw-msg")), pg.evaluate("document.querySelectorAll('.wp-marker').length"), errs[-1:] , flush=True) or pg.wait_for_timeout(3000) for _ in range(3)]
    pg.wait_for_function("document.getElementById('draw-msg').textContent.includes('km')", timeout=60000)
    print("3 Punkte:", pg.inner_text("#draw-msg"), "| Marker:", pg.evaluate("document.querySelectorAll('.wp-marker').length"))
    import base64
    d = pg.evaluate("new Promise(r=>{const m=__app.mv.map; m.once('render',()=>r(m.getCanvas().toDataURL())); m.triggerRepaint();})")
    open("/tmp/draw_map.png", "wb").write(base64.b64decode(d.split(",")[1]))
    pg.screenshot(path="/tmp/draw_phone.png")
    pg.click("#draw-undo"); pg.wait_for_timeout(1500); s2 = pg.inner_text("#draw-msg"); print("Rückgängig:", s2)
    assert pg.evaluate("document.querySelectorAll('.wp-marker').length") == 2
    pg.click("#draw-loop"); pg.wait_for_timeout(1500); print("Rundweg:", pg.inner_text("#draw-msg"))
    pg.click("#draw-done"); assert pg.is_visible("#sheet") and pg.is_hidden("#draw-float")
    pg.wait_for_function("document.getElementById('route-sum').textContent.includes('km')", timeout=600000)
    s = pg.inner_text("#route-sum"); print("Fertig:", pg.inner_text("#route-name"), "|", s.replace("\n", " | "))
    assert "Gezeichnete Route" in pg.inner_text("#route-name")
    pg.wait_for_timeout(5000); pg.screenshot(path="/tmp/draw_panel.png", full_page=True)
    with pg.expect_download() as dl: pg.click("#route-gpx")
    path = dl.value.path(); txt = open(path).read(); print("GPX:", dl.value.suggested_filename, txt.count("<trkpt"), "Punkte")
    assert txt.count("<trkpt") > 50 and "<ele>" in txt
    shutil.copy(path, "/tmp/draw_export.gpx")
    pg.reload(); pg.wait_for_function("document.getElementById('route-sum').textContent.includes('km')", timeout=600000)
    print("nach Neuladen:", pg.inner_text("#route-name"))
    print("Fehler:", errs); br.close()
assert not errs
