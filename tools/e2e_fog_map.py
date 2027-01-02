"""Nebelmeer in der Karte: mit Nebeldaten (Ordner FOG, z. B. aus dem Zweig fog-preview) über dem Mittelland
liegt am Morgen violetter Nebel statt Schatten; ausgeschaltet verschwindet er; Statuszeile nennt den Modelllauf."""
import functools, http.server, os, shutil, threading, io, json, datetime
from playwright.sync_api import sync_playwright
from PIL import Image
base = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
root = os.path.join(base, "_site")
src = os.environ.get("FOG", "/tmp/fogprev")
shutil.rmtree(os.path.join(root, "fog"), ignore_errors=True)
shutil.copytree(src, os.path.join(root, "fog"), ignore=shutil.ignore_patterns("preview_*", ".git"))
idx = json.load(open(os.path.join(root, "fog", "index.json")))
best = max(idx["hours"][:12], key=lambda h: h["fog"])  # Stunde mit viel Nebel (am Morgen)
day = datetime.datetime.fromtimestamp(best["t"], datetime.timezone.utc).astimezone(datetime.timezone(datetime.timedelta(hours=1)))
srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(http.server.SimpleHTTPRequestHandler, directory=root))
srv.RequestHandlerClass.log_message = lambda *a: None
threading.Thread(target=srv.serve_forever, daemon=True).start()
LAT, LON, Z = float(os.environ.get("LAT", 47.50)), float(os.environ.get("LON", 8.72)), float(os.environ.get("Z", 11.5))
def violet(png):
    im = Image.open(io.BytesIO(png)).convert("RGB")
    return sum(1 for r, g, b in im.get_flattened_data() if b > 200 and r > 170 and g < r - 8 and b > r + 10)
with sync_playwright() as p:
    br = p.chromium.launch(executable_path="/usr/bin/google-chrome", headless=True, args=["--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
                           proxy={"server": os.environ["HTTPS_PROXY"], "bypass": "127.0.0.1"})
    pg = br.new_page(viewport={"width": 700, "height": 800}, locale="de-CH"); errs = []
    pg.on("pageerror", lambda e: errs.append(str(e)))
    # Uhr der Seite auf den Tag der Nebeldaten stellen (Punkt-Prognose gibt es nur gestern bis +5 Tage)
    pg.add_init_script(f"(()=>{{const d={best['t']}*1000-Date.now(); const n=Date.now; Date.now=()=>n()+d;}})()")
    u = f"http://127.0.0.1:{srv.server_port}/"
    pg.goto(u); pg.wait_for_timeout(1500)
    pg.evaluate("localStorage.clear(); localStorage.setItem('buildings3d','false'); localStorage.setItem('profile','false')"); pg.goto(u); pg.wait_for_timeout(1500)
    pg.fill("#date", day.date().isoformat()); pg.dispatch_event("#date", "change")
    pg.evaluate(f"__app.setView({LAT},{LON},{Z})"); pg.wait_for_timeout(3000)
    pg.click("#area"); pg.wait_for_function("document.getElementById('area-status').textContent.includes('Pixel')", timeout=900000)
    pg.evaluate(f"(()=>{{const t=document.getElementById('time'); const i=__app.suns.findIndex(s=>s.u>={best['t']}); t.value=i; t.dispatchEvent(new Event('input'))}})()")
    pg.wait_for_function("document.getElementById('area-status').textContent.includes('MeteoSchweiz')", timeout=60000)
    pg.wait_for_timeout(4000)
    st = pg.inner_text("#area-status"); on = pg.screenshot(); open("/tmp/fog_map_on.png", "wb").write(on)
    n_on = violet(on); print("Zeit", day.strftime("%d.%m. %H:%M"), "| Status:", st, "| violette Pixel:", n_on)
    pg.uncheck("#cloudsOn"); pg.wait_for_timeout(3000)
    off = pg.screenshot(); open("/tmp/fog_map_off.png", "wb").write(off); n_off = violet(off)
    print("ausgeschaltet:", n_off, "|", pg.inner_text("#area-status"))
    # Sonnenstunden: mit Nebel weniger Stunden als ohne
    def hours_img():
        pg.select_option("#mode", "hours")
        pg.wait_for_function("/Sonnenstunden|Stunden/.test(document.getElementById('area-status').textContent) && !/%/.test(document.getElementById('area-status').textContent) && !/Lade/.test(document.getElementById('area-status').textContent)", timeout=1500000)
        pg.wait_for_timeout(2500); st = pg.inner_text("#area-status"); im = Image.open(io.BytesIO(pg.screenshot(clip={"x": 0, "y": 0, "width": 700, "height": 640}))).convert("RGB")
        pg.select_option("#mode", "shadow"); pg.wait_for_timeout(1000); return st, im
    st_off, h_off = hours_img()
    pg.check("#cloudsOn"); pg.wait_for_timeout(1500)
    st_fog, h_fog = hours_img(); h_fog.save("/tmp/fog_hours.png")
    diff = sum(1 for a, b in zip(h_off.get_flattened_data(), h_fog.get_flattened_data()) if sum(abs(x - y) for x, y in zip(a, b)) > 30)
    print("Sonnenstunden ohne:", st_off, "| mit:", st_fog, "| geänderte Pixel:", diff)
    # Punkt im Nebel (Thurtal bei Andelfingen): Nebel aus der Nebelkarte
    pg.route("**/api.open-meteo.com/**", lambda r: r.fulfill(status=500, body="x"))
    plat, plon = float(os.environ.get("PLAT", 47.585)), float(os.environ.get("PLON", 8.735))
    pg.evaluate(f"__app.showPoint({plat},{plon})")
    pg.wait_for_function("document.getElementById('clouds').textContent.includes('Nebelkarte')", timeout=300000)
    pg.wait_for_timeout(1500); ptxt = pg.inner_text("#clouds"); print("Punkt:", ptxt.replace("\n", " | "))
    print("Fehler:", errs); br.close()
assert not errs and n_on > 5000 and n_off < n_on / 20 and "Lauf" in st
assert "Nebelprognose" in st_fog and "Nebelprognose" not in st_off and diff > 2000
assert "Nebel / tiefen Wolken" in ptxt
