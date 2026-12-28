"""Zeichnen mit Sonnenkarte: ohne vorher gerechneten Ausschnitt rechnet die App die Sonnenkarte (Zeitfenster) selbst;
Linie live nach Sonne/Schatten, Zusammenfassung mit ☀︎, Zeitmarke bei Start + Dauer, Runde schliesst sich beim Tippen
nahe A; Sonnenkarte ausschaltbar. Braucht Wegnetz-Kacheln (/tmp/wegnetz)."""
import functools, http.server, os, shutil, threading, base64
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
    pg.evaluate("localStorage.clear(); localStorage.setItem('buildings3d','false'); localStorage.setItem('clouds','false'); localStorage.setItem('surface','false')"); pg.goto(u); pg.wait_for_timeout(1500)
    pg.fill("#date", "2026-12-16"); pg.dispatch_event("#date", "change")
    pg.evaluate("__app.setView(47.4650, 8.7550, 14.2)"); pg.wait_for_timeout(2500)
    pg.click("#route-draw")
    assert pg.is_checked("#draw-sun")
    pg.select_option("#draw-dur", "30"); pg.fill("#draw-start", "11:00"); pg.dispatch_event("#draw-start", "change")
    pg.wait_for_function("document.getElementById('area-status').textContent.includes('Sonnenstunden für')", timeout=900000)
    print("Sonnenkarte:", pg.inner_text("#area-status"), "| Modus:", pg.input_value("#mode"), pg.input_value("#hw-dur"))
    def tap(lat, lon):
        xy = pg.evaluate(f"(()=>{{const p=__app.mv.map.project([{lon},{lat}]); const r=__app.mv.map.getCanvas().getBoundingClientRect(); return [p.x+r.left, p.y+r.top]}})()")
        pg.mouse.click(*xy); pg.wait_for_timeout(900)
    A = (47.4690, 8.7590)
    for w in [A, (47.4620, 8.7470), (47.4600, 8.7560)]: tap(*w)
    pg.wait_for_function("document.getElementById('draw-msg').textContent.includes('☀︎')", timeout=120000)
    print("Live:", pg.inner_text("#draw-msg"), "| Zeitmarke:", pg.evaluate("document.querySelector('.time-mark')?.textContent"))
    marks = pg.evaluate("[...document.querySelectorAll('.time-mark')].map(m=>m.textContent+(m.classList.contains('end')?'*':''))")
    widths = pg.evaluate("[...document.querySelectorAll('.time-mark')].map(m=>m.getBoundingClientRect().width)")
    print("Breiten:", widths)
    if not widths or max(widths) > 90: errs.append("Zeitmarke zu breit")
    print("Zeitmarken:", marks); assert len(marks) >= 3 and any(m.endswith("*") for m in marks) and "11:15" in marks
    # Richtung umkehren: Reihenfolge der Punkte dreht sich, Zeitmarken neu
    before = pg.evaluate("[...document.querySelectorAll('.wp-marker')].map(m=>m.style.transform)")
    print("Umkehren vorgeschlagen:", pg.evaluate("document.getElementById('draw-rev').classList.contains('hint')"), "|", pg.inner_text("#draw-msg"))
    pg.click("#draw-rev"); pg.wait_for_timeout(4000)
    after = pg.evaluate("[...document.querySelectorAll('.wp-marker')].map(m=>m.style.transform)")
    print("umgekehrt:", pg.inner_text("#draw-msg")); assert after == before[::-1]
    pg.click("#draw-rev"); pg.wait_for_timeout(4000)
    # lange drücken auf Punkt 1 löscht ihn
    box = pg.evaluate("(()=>{const r=document.querySelectorAll('.wp-marker')[1].getBoundingClientRect(); return [r.x+r.width/2, r.y+r.height/2]})()")
    pg.mouse.move(*box); pg.mouse.down(); pg.wait_for_timeout(900); pg.mouse.up(); pg.wait_for_timeout(3000)
    n2 = pg.evaluate("document.querySelectorAll('.wp-marker').length"); print("nach langem Drücken:", n2); assert n2 == 2
    # kurz tippen auf einen Punkt löscht nicht
    box = pg.evaluate("(()=>{const r=document.querySelectorAll('.wp-marker')[1].getBoundingClientRect(); return [r.x+r.width/2, r.y+r.height/2]})()")
    pg.mouse.click(*box); pg.wait_for_timeout(1500); assert pg.evaluate("document.querySelectorAll('.wp-marker').length") == 2
    tap(47.4620, 8.7470); pg.wait_for_timeout(3000)
    cols = pg.evaluate("__app.mv.map.querySourceFeatures('route').map(f=>f.properties.c)")
    print("Farben:", sorted(set(cols)))
    tap(A[0] + 0.0001, A[1] + 0.0001)  # nahe A → Runde schliesst
    pg.wait_for_timeout(6000)
    wps = pg.evaluate("[...document.querySelectorAll('.wp-marker')].map(m=>m.style.transform)")
    print("Wegpunkte:", len(wps), "| A=B:", wps[0] == wps[-1]); assert wps[0] == wps[-1]
    d = pg.evaluate("new Promise(r=>{const m=__app.mv.map; m.once('render',()=>r(m.getCanvas().toDataURL())); m.triggerRepaint();})")
    open("/tmp/draw_live.png", "wb").write(base64.b64decode(d.split(",")[1])); pg.screenshot(path="/tmp/draw_live_phone.png")
    pg.uncheck("#draw-sun"); pg.wait_for_timeout(800)
    vis = pg.evaluate("__app.mv.map.getStyle().layers.filter(l=>l.id.startsWith('shadow-')).map(l=>(l.layout||{}).visibility)")
    print("Ebenen nach Ausschalten:", vis); assert vis and all(v == "none" for v in vis)
    pg.click("#draw-done")
    pg.wait_for_function("!document.getElementById('route-sum').classList.contains('stale') && document.getElementById('route-sum').textContent.includes('km')", timeout=600000)
    print("Route:", pg.inner_text("#route-sum").replace("\n", " | "))
    print("Fehler:", errs); br.close()
assert not errs
