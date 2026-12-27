"""Sonnenstunden mit Zeitfenster: Anteil Sonne (0–100 %) im Fenster 11:00 + 1½ h; ganzer Tag bleibt in Stunden;
beim Zeichnen beginnt das Fenster bei der Ankunft am letzten Punkt. Braucht Wegnetz-Kacheln (/tmp/wegnetz)."""
import functools, http.server, os, shutil, threading, base64, re
from playwright.sync_api import sync_playwright
base = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
root = os.path.join(base, "_site")
if not os.path.exists(os.path.join(root, "wegnetz", "index.json")):
    shutil.copytree(os.environ.get("WEGNETZ", "/tmp/wegnetz"), os.path.join(root, "wegnetz"), dirs_exist_ok=True)
srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(http.server.SimpleHTTPRequestHandler, directory=root))
srv.RequestHandlerClass.log_message = lambda *a: None
threading.Thread(target=srv.serve_forever, daemon=True).start()
def canvas(pg, path):
    d = pg.evaluate("new Promise(r=>{const m=__app.mv.map; m.once('render',()=>r(m.getCanvas().toDataURL())); m.triggerRepaint();})")
    open(path, "wb").write(base64.b64decode(d.split(",")[1]))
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
    pg.click("#area"); pg.wait_for_function("document.getElementById('area-status').textContent.includes('Pixel')", timeout=900000)
    pg.evaluate("document.getElementById('sheet').classList.remove('collapsed')"); pg.select_option("#mode", "hours"); assert pg.is_visible("#hw-row")
    pg.wait_for_function("document.getElementById('area-status').textContent.includes('Sonnenstunden für')", timeout=600000)
    day = pg.inner_text("#legend"); print("ganzer Tag:", day); assert " h" in day
    pg.select_option("#hw-dur", "90"); print("  hw:", pg.evaluate("[document.getElementById('hw-from').hidden, document.getElementById('hw-dur').value, getComputedStyle(document.getElementById('hw-start')).display, JSON.stringify(document.getElementById('hw-start').getBoundingClientRect())]")); pg.evaluate("(()=>{const e=document.getElementById('hw-start'); e.value='11:00'; e.dispatchEvent(new Event('change'))})()")
    pg.wait_for_timeout(500); pg.wait_for_function("document.getElementById('area-status').textContent.includes('Sonnenstunden für')", timeout=600000)
    win = pg.inner_text("#legend"); print("Fenster:", win); assert "100 %" in win and "11:00–12:30" in win
    pg.wait_for_timeout(1500); canvas(pg, "/tmp/hw_map.png")
    # Zeichnen: Fenster ab Ankunft am letzten Punkt
    pg.click("#route-draw")
    def tap(lat, lon):
        xy = pg.evaluate(f"(()=>{{const p=__app.mv.map.project([{lon},{lat}]); const r=__app.mv.map.getCanvas().getBoundingClientRect(); return [p.x+r.left, p.y+r.top]}})()")
        pg.mouse.click(*xy); pg.wait_for_timeout(800)
    tap(47.4690, 8.7590); tap(47.4620, 8.7470)
    pg.wait_for_function("document.getElementById('draw-hint').textContent.includes('Ankunft')", timeout=120000)
    hint = pg.inner_text("#draw-hint"); print("Zeichnen:", hint, "|", pg.inner_text("#draw-msg"))
    m = re.search(r"\((\d\d):(\d\d)", hint); assert m and (int(m.group(1)), int(m.group(2))) > (11, 0)
    pg.wait_for_timeout(2500); canvas(pg, "/tmp/hw_draw.png"); pg.screenshot(path="/tmp/hw_draw_phone.png")
    pg.click("#draw-cancel"); pg.wait_for_timeout(800)
    pg.evaluate("(()=>{const m=document.getElementById('mode'); m.value='shadow'; m.dispatchEvent(new Event('change'))})()"); pg.wait_for_timeout(1000); assert pg.is_hidden("#hw-row")
    print("Fehler:", errs); br.close()
assert not errs
