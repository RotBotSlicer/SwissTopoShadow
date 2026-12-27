// Web-App: Karte, Ort antippen -> Sonnenzeiten; Ausschnitt -> Schatten über den Tag (WebGL).
// Zwei Gebiete: Schweiz (swisstopo, hochauflösend, LV95) und Weltweit (Copernicus 30 m, OpenTopoMap, lokale TM).
import { Pyramid } from './lib/tiles.js';
import { loadTerrainLod, lodForPixelSize, withSurface, LOD_DEFAULT } from './lib/loaders.js';
import { loadTerrainWorld, lodWorldForPixelSize } from './lib/copernicus.js';
import { pointHorizonDetail, litTimeline, intervals } from './lib/horizon.js';
import { loadBuildingMask } from './lib/buildings.js';
import { searchPlaces } from './lib/search.js';
import { cloudUrl, parseClouds, splitSun } from './lib/clouds.js';
import { decodeFog, fogLayout, fogGrid, hourPair, sampleTop, mixTop } from './lib/fog.js';
import { ACTIVITIES, parseGpx, resample, smoothEle, timeline, climb, routeStates, stateMinutes } from './lib/route.js';
import { Graph, decodeTile, tilesAround, costFactor } from './lib/wegnetz.js';
import { sampleEdges, PointIndex, edgeSunFraction, loopWaypoints, overlapFraction, score as loopScore, pickDistinct, splitAlong } from './lib/suggest.js';
import { sunPosition, sunPositionGrid, sunPositionGridGrad } from './lib/sun.js';
import { LV95, localTM } from './lib/coords.js';
import { mercatorGrid, gridSizeFor } from './lib/area.js';
import { ShadowRenderer } from './lib/gpu.js';
import { tzlookup } from 'tz-lookup';
import { MapView } from './mapview.js';
import { heightsCH, heightsWorld, encodeTerrarium } from './lib/demtiles.js';
import { t, setLang, applyStatic, LANG, LOCALE } from './i18n.js';
applyStatic();

const $ = id => document.getElementById(id);
// Fehler sichtbar machen (z. B. auf dem Handy ohne Entwicklerwerkzeuge)
const showError = e => { const el = document.getElementById('status'); if (el) el.textContent = t('error', { m: e?.message ?? e }); };
window.addEventListener('error', ev => showError(ev.error ?? ev.message));
window.addEventListener('unhandledrejection', ev => showError(ev.reason));
const VERSION = (document.querySelector('meta[name="app-version"]')?.content ?? '').slice(0, 7);
const R_MAX = 30000, STEP_MIN = 5, MAX_AREA_M = 50000, GRID_PX = 900, GRID_PX_NEAR3D = 1400;
const store = { get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { } } };

// ------------------------------------------------------------ Gebiet
let region = store.get('region') === 'world' ? 'world' : 'ch';
const isCH = () => region === 'ch';
// grobe Umgebung der Schweiz (swisstopo-Daten vorhanden); ausserhalb -> Weltweit nötig
const inCH = (lat, lon) => lat > 45.8 && lat < 47.85 && lon > 5.9 && lon < 10.55;
/** Projektion für einen Ort: Schweiz LV95, sonst lokale Transversale Mercator um den Ort */
const projFor = (lat, lon) => (isCH() ? LV95 : localTM(+lat.toFixed(4), +lon.toFixed(4)));
const lodName = lod => {
  if (!isCH()) return `${lod[0].res} m`;
  const g = lod.find(l => l.ground) ?? lod[0];
  const base = g.src === 'alti3d' ? '2 m' : g.src === 'regio' ? '10 m' : `${g.res} m`;
  return lod.some(l => l.src === 'surface') ? `${base} + ${t('forest')}` : base;
};
const surfaceOn = () => isCH() && $('surface').checked;
/** Gelände-Schema für einen Ausschnitt mit Pixelgrösse px (Wald/Gebäude nur Schweiz und feines Gelände) */
const areaLod = px => {
  if (!isCH()) return lodWorldForPixelSize(px);
  const l = lodForPixelSize(px); return surfaceOn() ? withSurface(l) : l;
};

// Zeitzone: Schweiz fix, weltweit aus der Lage (Ausschnitt-Mitte bzw. Punkt)
let TZ = 'Europe/Zurich';
const setTZ = (lat, lon) => { TZ = isCH() ? 'Europe/Zurich' : (tzlookup(lat, lon) || 'UTC'); };
const fmtTime = u => new Date(u * 1000).toLocaleTimeString(LOCALE(), { hour: '2-digit', minute: '2-digit', timeZone: TZ });
const status = t => { $('status').textContent = t; };
/** Kurzer Hinweis über der Karte (verschwindet nach einigen Sekunden oder beim Antippen). */
function toast(text, ms = 7000) {
  const el = $('toast'); el.textContent = text; el.hidden = false;
  clearTimeout(toast.t); toast.t = setTimeout(() => { el.hidden = true; }, ms);
  el.onclick = () => { el.hidden = true; };
}

// ------------------------------------------------------------ Karte
let base = store.get('base') === 'air' ? 'air' : 'map';
const start = store.get('view') ?? { lat: 45.9700, lon: 7.6586, z: 13 }; // erster Besuch: Matterhorn (etwas südlich, damit der Gipfel über dem Menü in der Mitte steht)
const mv = new MapView('map', {
  lat: start.lat, lon: start.lon, zoom: start.z,
  // Höhenkacheln für 3D: Schweiz aus Pyramide/swissALTIRegio (+ feines Gelände des Ausschnitts), sonst Copernicus
  dem: {
    ch: async (z, x, y) => encodeTerrarium(await heightsCH(z, x, y, await pyramid(), area && isCH() ? area.terrain.ground : null)),
    world: async (z, x, y) => encodeTerrarium(await heightsWorld(z, x, y)),
  },
});
applyStatic(); // Texte der Kartenknöpfe (3D-Steuerung)
mv.onMoveEnd(() => { const c = mv.center(); store.set('view', { lat: c.lat, lon: c.lon, z: mv.zoom() }); updateAreaButton(); });

function applyRegion() {
  mv.setRegion(region);
  $('base-seg').hidden = !isCH();
  mv.setBase(isCH() ? base : 'map');
  $('base-map').setAttribute('aria-checked', String(base === 'map')); $('base-air').setAttribute('aria-checked', String(base === 'air'));
  $('reg-ch').setAttribute('aria-checked', String(isCH())); $('reg-world').setAttribute('aria-checked', String(!isCH()));
  $('surface-row').hidden = !isCH(); $('trails-row').hidden = !isCH(); $('clouds-lbl').textContent = t(isCH() ? 'cloudsToggle' : 'cloudsToggleWorld'); if (typeof applyBuildings === 'function') applyBuildings(); $('world-note').hidden = isCH();
  $('credits').innerHTML = isCH()
    ? `<a href="./hilfe.html">${t('helpLink')}</a> · ${t('noWarranty')} · ${t('creditsCH')} · <a href="https://github.com/RotBotSlicer/SwissTopoShadow">Code</a> · Version ${VERSION}`
    : `<a href="./hilfe.html">${t('helpLink')}</a> · ${t('noWarranty')} · ${t('creditsWorld')} · <a href="https://github.com/RotBotSlicer/SwissTopoShadow">Code</a> · Version ${VERSION}`;
  updateAreaButton();
}
function setRegion(r) {
  if (r === region) return;
  region = r; store.set('region', r);
  // Ausschnitt und Punkt gehören zum alten Gebiet
  mv.removeOverlay(); for (const k in renderers) delete renderers[k];
  area = null; buildings?.setShadowMaps([]); chartMarkU = null; $('timebox').hidden = true; $('legend').hidden = true; $('area-status').textContent = '';
  applyRegion();
  if (pointTerrain) showPoint(pointTerrain.lat, pointTerrain.lon);
  if (sketch && !isCH()) endDraw(false);
  $('route-draw').hidden = !isCH() || !!sketch;
  $('route-suggest').hidden = !isCH();
  if (sug && !isCH()) endSuggest();
  if (route?.src?.type === 'gpx') loadRoute(route.src.text, { fit: false });
  else if (route && !isCH()) clearRoute();
}

// ------------------------------------------------------------ Datum / Zeiten
function todayStr() { return new Date().toLocaleDateString('sv-SE', { timeZone: TZ }); }
$('date').value = store.get('date') && store.get('dateSet') === todayStr() ? store.get('date') : todayStr();
/** Versatz der Zeitzone TZ zu UTC [s] zum Zeitpunkt unix */
function tzOffset(unix) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: TZ, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
    .formatToParts(new Date(unix * 1000)).map(x => [x.type, x.value]));
  return (Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) / 1000) - unix;
}
/** Unix-Sekunden von 00:00 Ortszeit (TZ) am gewählten Datum */
function dayStart(day) {
  const midUtc = Date.parse(`${day}T00:00:00Z`) / 1000;
  return midUtc - tzOffset(midUtc + 12 * 3600);
}

// ------------------------------------------------------------ Daten
let pyramidP = null;
const pyramid = () => (pyramidP ??= Pyramid.open('./data/pyramid'));

// ------------------------------------------------------------ Punkt
let pointTerrain = null;
async function showPoint(lat, lon) {
  if (isCH() && !inCH(lat, lon)) { status(t('outsideCH')); return; }
  store.set('point', { lat, lon }); // beim nächsten Öffnen wieder anzeigen
  setTZ(lat, lon);
  const proj = projFor(lat, lon);
  const { E, N } = proj.fromLatLon(lat, lon);
  mv.setMarker(lat, lon);
  $('hint').hidden = true; $('point').hidden = false;
  $('where').textContent = t('computing');
  $('summary').textContent = ''; $('ivs').textContent = ''; $('chart').innerHTML = '';
  expand();
  try {
    let terrain = area?.terrain;
    const key = `${lat},${lon},${region},${surfaceOn()}`;
    if (ptCache?.key === key) terrain = ptCache.terrain; // gleicher Punkt (z. B. nur Höhe geändert): nicht neu laden
    // Gelände des Ausschnitts nur wiederverwenden, wenn es das feine 2-m-Modell ohne Oberfläche ist
    // (mit Wald lädt der Punkt die Oberfläche zusätzlich in 1 m)
    const inArea = ptCache?.key === key || terrain && isCH() && !surfaceOn() && area.lod === LOD_DEFAULT && E > area.grid.bboxLv95[0] && E < area.grid.bboxLv95[2] && N > area.grid.bboxLv95[1] && N < area.grid.bboxLv95[3];
    if (!inArea) {
      status(t('loadingPoint'));
      if (isCH()) {
        const lod = surfaceOn() ? withSurface(LOD_DEFAULT, { point: true }) : LOD_DEFAULT;
        terrain = await loadTerrainLod([E - 50, N - 50, E + 50, N + 50], await pyramid(), { rMax: R_MAX, lod });
      } else {
        terrain = await loadTerrainWorld([E - 50, N - 50, E + 50, N + 50], proj, { rMax: R_MAX });
      }
    }
    ptCache = { key, terrain };
    const az = Array.from({ length: 1440 }, (_, i) => i * 0.25);
    const det = pointHorizonDetail(terrain, E, N, az, { eye: eyeHeight(), rMax: R_MAX });
    const h = det.h;
    // Was bestimmt den Horizont? 0 Gelände, 1 Wald/Bäume, 2 Gebäude (nur mit Oberflächenmodell)
    const cls = new Uint8Array(az.length);
    if (terrain.groundLevel > 0) {
      const reach = terrain.levels[terrain.groundLevel - 1].until + 50;
      const bm = await loadBuildingMask([E - reach, N - reach, E + reach, N + reach]).catch(() => null);
      for (let k = 0; k < az.length; k++) {
        if (det.hitObj[k] > 2 && h[k] - det.bare[k] > 0.05) cls[k] = bm?.near(det.hitE[k], det.hitN[k]) ? 2 : 1;
      }
    }
    const z = terrain.ground.sample(E, N), top = terrain.fine.sample(E, N);
    pointTerrain = { E, N, lat, lon, proj, az, h, bare: det.bare, cls, z, canopy: terrain.groundLevel > 0 ? top - z : null };
    renderPoint();
    status('');
  } catch (e) { console.error(e); status('Fehler: ' + e.message); }
}

// Beobachterhöhe über dem Boden (Gelände ohne Wald/Gebäude), z. B. 1.7 m stehend, 10 m Balkon, 25 m über den Baumkronen
var ptCache = null; // var: wird in showPoint (weiter oben) verwendet
const eyeHeight = () => { const v = parseFloat($('eye').value); return Number.isFinite(v) && v >= 0 ? Math.min(v, 500) : 1.7; };
$('eye').value = store.get('eye') ?? 1.7;
$('eye').onchange = () => {
  $('eye').value = eyeHeight(); store.set('eye', eyeHeight());
  if (pointTerrain) showPoint(pointTerrain.lat, pointTerrain.lon);
  if (sketch && !isCH()) endDraw(false);
  $('route-draw').hidden = !isCH() || !!sketch;
  $('route-suggest').hidden = !isCH();
  if (sug && !isCH()) endSuggest();
  if (route?.src?.type === 'gpx') loadRoute(route.src.text, { fit: false });
  else if (route && !isCH()) clearRoute();
};

function renderPoint() {
  if (!pointTerrain) return;
  const { E, N, lat, lon, proj, az, h, z } = pointTerrain, day = $('date').value;
  setTZ(lat, lon);
  const t0 = dayStart(day);
  const times = Array.from({ length: 1440 }, (_, i) => t0 + 60 * i);
  const lit = litTimeline(az, h, times, E, N, proj);
  const mins = lit.filter(Boolean).length;
  $('where').textContent = isCH() ? `${Math.round(E)} / ${Math.round(N)}, ${Math.round(z)} ${t('masl')}`
    : `${lat.toFixed(5)}, ${lon.toFixed(5)}, ${Math.round(z)} ${t('masl')} · ${t('timesIn', { tz: TZ })}`;
  $('summary').textContent = mins ? t('sunHM', { h: Math.floor(mins / 60), m: String(mins % 60).padStart(2, '0') }) : t('noSun');
  $('ivs').innerHTML = intervals(times, lit).map(([a, b]) => `☀︎ ${fmtTime(a)} – ${fmtTime(b)}`).join('<br>');
  const cp = pointTerrain.canopy;
  $('canopy').textContent = !isCH() ? t('copNote') : cp == null ? t('noSurface')
    : cp > 3 ? (eyeHeight() > cp ? t('aboveCanopy', { h: Math.round(cp) }) : t('underCanopy', { h: Math.round(cp) })) : t('withSurface');
  $('psum').textContent = `${$('summary').textContent} · ${intervals(times, lit).map(([a, b]) => `${fmtTime(a)}–${fmtTime(b)}`).join(', ') || '–'}`;
  const wx = cloudsForPoint(lat, lon, times, lit);
  drawChart(az, h, times, E, N, lit, proj, { ...pointTerrain, cloudCls: wx?.cls });
}

// ------------------------------------------------------------ Wolken- und Nebelprognose am Punkt
// Nur für Tage mit Prognose (gestern bis +5 Tage). Abfrage bei Open-Meteo (Schweiz: ICON-CH1/CH2 von MeteoSchweiz),
// Koordinaten auf ≈ 1 km gerundet, 30 min zwischengespeichert. Die Sonne selbst bleibt die eigene Horizontrechnung.
const cloudCache = new Map();
const CLOUD_TTL = 30 * 60 * 1000;
function fmtDur(min) { return min >= 60 ? `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')} min` : `${min} min`; }
function cloudsForPoint(lat, lon, times, lit) {
  const box = $('clouds'), now = Date.now() / 1000;
  box.hidden = true;
  if (!$('cloudsOn').checked) return null; // ausgeschaltet: nichts abfragen, nichts zeigen
  if (times[0] < now - 2 * 86400 || times[0] > now + 5.5 * 86400) return null; // keine Prognose für diesen Tag
  const swiss = isCH(), url = cloudUrl(lat, lon, swiss);
  let e = cloudCache.get(url);
  if (!e || Date.now() - e.at > CLOUD_TTL) {
    e = { at: Date.now(), data: null, err: false };
    cloudCache.set(url, e);
    const get = u => fetch(u).then(r => { if (!r.ok) throw new Error(r.status); return r.json(); }).then(parseClouds);
    // Schweizer Modell ohne brauchbare Werte (z. B. Variable fehlt) → Standardmodell von Open-Meteo
    get(url).then(c => (swiss && !c.low.some(v => v != null) ? get(cloudUrl(lat, lon, false)) : c))
      .then(c => { e.data = c; }).catch(err => { console.warn('Wolkenprognose:', err); e.err = true; })
      .finally(() => { if (pointTerrain?.lat === lat && pointTerrain?.lon === lon) renderPoint(); });
  }
  // Schweiz: Nebel aus der Nebelkarte (Höhe des Punkts gegen Nebelobergrenze) – gleich wie in der Karte
  const fogAt = swiss ? pointFogAt(lat, lon, pointTerrain.z + eyeHeight()) : null;
  if (fogAt) for (let k = 0; k < times.length; k += 60) fogAt(times[k]); // Stunden des Tages laden, «used» setzen
  const src = [e.data && t(swiss ? 'cloudsCH' : 'cloudsWorld'), fogAt?.used() && t('fogPointSrc', { run: fogRunText() })].filter(Boolean);
  const srcHtml = `<span class="src">${(src.length ? src : [t(e.err ? 'cloudNA' : 'cloudLoading')]).join('<br>')}</span>`;
  if (!e.data && !fogAt?.used()) { box.innerHTML = srcHtml; box.hidden = false; return null; } // lädt noch / nicht erreichbar
  const sp = splitSun(times, lit, e.data, fogAt);
  if (!sp) { box.innerHTML = `${t('cloudNoDay')}<br>${srcHtml}`; box.hidden = false; return null; }
  const parts = [];
  if (sp.fog) parts.push('☁︎ ' + t('cloudFog', { t: fmtDur(sp.fog) }));
  if (sp.cloudy) parts.push('☁︎ ' + t('cloudCloudy', { t: fmtDur(sp.cloudy) }));
  box.innerHTML = (parts.length ? parts.join('<br>') : (lit.some(Boolean) ? t('cloudClear') : '')) + (parts.length || lit.some(Boolean) ? '<br>' : '') + srcHtml;
  box.hidden = false;
  const short = [sp.fog && `☁︎ ${fmtDur(sp.fog)} ${t('lgFog')}`, sp.cloudy && `☁︎ ${fmtDur(sp.cloudy)} ${t('lgCloudy')}`].filter(Boolean);
  if (short.length) $('psum').textContent += ' · ' + short.join(', ');
  return sp;
}

/** Nebel am Punkt aus der Nebelkarte: u → true (im Nebel) / false / null (keine Daten für diese Zeit). */
function pointFogAt(lat, lon, zObs) {
  if (!fogWanted()) return null;
  fogRefresh();
  if (!fog.idx) return null;
  const g = fog.idx.grid, fx = (lon - g.lon0) / g.d, fy = (g.lat0 - lat) / g.d;
  if (fx < 0 || fy < 0 || fx > g.nx || fy > g.ny) return null;
  let used = false;
  const f = u => {
    const hp = hourPair(fog.idx.hours, u);
    if (!hp) return null;
    const A = fog.fields[hp.i0], B = fog.fields[hp.i1];
    if (!A || !B) { fogLoadHour(hp.i0); fogLoadHour(hp.i1); return null; }
    used = true;
    const top = mixTop(sampleTop(A, g.nx, g.ny, fx, fy), sampleTop(B, g.nx, g.ny, fx, fy), hp.f);
    return top > 0 && zObs < top;
  };
  f.used = () => used;
  return f;
}
function fogRunText() {
  return fog.idx ? new Date(fog.idx.run).toLocaleString(LOCALE(), { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: TZ }) : '';
}

// ------------------------------------------------------------ Profil (Horizont + Sonnenbahnen)
const profileOn = () => $('ptoggle').getAttribute('aria-pressed') === 'true';
function setProfile(on) {
  $('ptoggle').setAttribute('aria-pressed', String(on)); store.set('profile', on);
  updateProfileVisibility();
}
function updateProfileVisibility() {
  const show = profileOn() && !!pointTerrain;
  $('profile').hidden = !show;
  document.body.classList.toggle('has-profile', show);
  if (show) document.body.style.setProperty('--ph', `${$('profile').offsetHeight}px`);
}

/** Tage mit längstem und kürzestem Tag im Jahr des gewählten Datums (am Ort, nach Tageslänge). */
function extremeDays(year, E, N, proj) {
  const len = day => {
    const t0 = dayStart(day); let n = 0;
    for (let m = 0; m < 1440; m += 10) if (sunPositionGrid(t0 + 60 * m, E, N, proj).el > -0.833) n++;
    return n;
  };
  // Sonnenwende = Tag mit extremer Deklination (ortsunabhängig): Sonnenhöhe am Nordpol ≈ Deklination
  const scan = mon => {
    let best = null;
    for (let d = 16; d <= 26; d++) {
      const day = `${year}-${mon}-${String(d).padStart(2, '0')}`;
      const decl = sunPosition(Date.parse(`${day}T12:00:00Z`) / 1000, 90, 0, false).el;
      if (!best || (mon === '06' ? decl > best.decl : decl < best.decl)) best = { day, decl };
    }
    return best.day;
  };
  const jun = scan('06'), dec = scan('12');
  return len(jun) >= len(dec) ? { long: jun, short: dec } : { long: dec, short: jun }; // Südhalbkugel: umgekehrt
}

let chartGeom = null, chartData = null, chartView = null, chartMarkU = null;
const CLOUD_DOT = ['#e8820c', '#a9a9a2', '#8f6fc0']; // Sonnenpunkte: klar, bewölkt, Nebel/tiefe Wolken (eigene Farbe: violett)
const CW = 640, CH_ = 230, CL = 30, CB = 22, CT = 6, CR = 6; // Grafikmasse (viewBox) und Ränder

/** Daten fürs Profil vorbereiten (teuer), danach renderChart (bei Zoom/Verschieben nur dieses). */
function drawChart(az, h, times, E, N, lit, proj, pt = {}) {
  const lat = proj.toLatLon(E, N).lat;
  const center = lat >= 0 ? 180 : 0; // Mitte der Grafik: Süden (Nordhalbkugel) bzw. Norden
  const rel = a => ((a - center + 540) % 360) - 180;
  const year = $('date').value.slice(0, 4), ex = extremeDays(year, E, N, proj);
  const path = day => { const t0 = dayStart(day); return Array.from({ length: 1440 / 2 }, (_, i) => ({ u: t0 + 120 * i, ...sunPositionGrid(t0 + 120 * i, E, N, proj) })); };
  const sLong = path(ex.long), sShort = path(ex.short);
  const suns = times.map(u => ({ u, ...sunPositionGrid(u, E, N, proj) }));
  const up = [...sLong, ...suns].filter(s => s.el > -1).map(s => rel(s.az));
  const r0 = Math.max(-180, Math.min(-90, Math.floor((Math.min(...up) - 8) / 15) * 15));
  const r1 = Math.min(180, Math.max(90, Math.ceil((Math.max(...up) + 8) / 15) * 15));
  const vis = az.map((a, i) => (rel(a) >= r0 && rel(a) <= r1 ? h[i] : 0));
  const maxEl = Math.ceil((Math.max(30, ...sLong.map(s => s.el), ...vis) + 3) / 10) * 10;
  // Horizont nach relativem Azimut sortiert: [r, h, Gelände allein, Klasse]
  const bare = pt.bare ?? h, cls = pt.cls ?? new Uint8Array(az.length);
  const hz = az.map((a, i) => [rel(a), h[i], bare[i], cls[i]]).sort((p, q) => p[0] - q[0]);
  hz.unshift([hz[hz.length - 1][0] - 360, ...hz[hz.length - 1].slice(1)]); hz.push([hz[1][0] + 360, ...hz[1].slice(1)]); // Rand schliessen
  chartData = { rel, center, r0, r1, maxEl, hz, sLong, sShort, suns, lit, E, N, proj, ccls: pt.cloudCls ?? null };
  chartView = null;
  renderChart();
  const fd = day => new Date(`${day}T12:00:00Z`).toLocaleDateString(LOCALE(), { day: 'numeric', month: 'numeric', timeZone: 'UTC' });
  const has = k => hz.some(p => p[3] === k && p[0] >= r0 && p[0] <= r1);
  $('lg-obj').innerHTML = `<span class="sw sw-ter"></span>${t('terrain')}`
    + (has(1) ? `<span class="sw sw-tree"></span>${t('trees')}` : '') + (has(2) ? `<span class="sw sw-bld"></span>${t('buildings')}` : '');
  const cc = pt.cloudCls, hasC = k => cc && suns.some((p, i) => p.el > -0.5 && cc[i] === k);
  $('lg-cloud').innerHTML = cc ? `<span class="dot" style="background:${CLOUD_DOT[0]}"></span>${t(hasC(1) || hasC(2) ? 'lgSunDot' : 'lgClear')}`
    + (hasC(1) ? `<span class="dot" style="background:${CLOUD_DOT[1]}"></span>${t('lgCloudy')}` : '')
    + (hasC(2) ? `<span class="dot" style="background:${CLOUD_DOT[2]}"></span>${t('lgFog')}` : '') : '';
  $('lg-day').textContent = fd($('date').value); $('lg-sum').textContent = t('longestOn', { d: fd(ex.long) }); $('lg-win').textContent = t('shortestOn', { d: fd(ex.short) });
  updateProfileVisibility();
}

/** Sichtbarer Bereich: ganzer Bereich, oder gezoomt {k, ca, ce} (Faktor, Mitte Azimut/Höhe) – im Rahmen gehalten. */
function chartRange() {
  const { r0, r1, maxEl } = chartData;
  if (!chartView) return { a0: r0, a1: r1, e0: 0, e1: maxEl, k: 1 };
  const k = chartView.k, sa = (r1 - r0) / k, se = maxEl / k;
  const ca = Math.min(r1 - sa / 2, Math.max(r0 + sa / 2, chartView.ca)), ce = Math.min(maxEl - se / 2, Math.max(se / 2, chartView.ce));
  chartView.ca = ca; chartView.ce = ce;
  return { a0: ca - sa / 2, a1: ca + sa / 2, e0: ce - se / 2, e1: ce + se / 2, k };
}

function renderChart() {
  if (!chartData) return;
  const { rel, center, hz, sLong, sShort, suns, lit, E, N, proj, ccls } = chartData;
  const { a0, a1, e0, e1, k } = chartRange();
  const W = CW, H = CH_, L0 = CL, B = CB, T = CT, R = CR;
  const x = r => L0 + (r - a0) / (a1 - a0) * (W - L0 - R), y = e => H - B - (e - e0) / (e1 - e0) * (H - B - T);
  chartGeom = { x, y, rel, E, N, proj, e0 };
  const inA = r => r >= a0 - 2 && r <= a1 + 2;
  const P = (r, v) => `${x(r).toFixed(1)},${y(v).toFixed(1)}`;
  const vz = hz.filter(p => inA(p[0])), yb = y(e0) + 2;
  let d = vz.length ? `M${x(vz[0][0]).toFixed(1)},${yb}` : '';
  vz.forEach(([r, , b]) => { d += `L${P(r, b)}`; }); if (vz.length) d += `L${x(vz[vz.length - 1][0]).toFixed(1)},${yb}Z`;
  // Grau: Gelände allein; darüber farbig, was Wald/Bäume (grün) bzw. Gebäude (rot) zusätzlich verdecken
  const objPaths = { 1: '', 2: '' }, half = 0.125;
  for (let i = 0; i < vz.length;) {
    const c = vz[i][3];
    if (!c) { i++; continue; }
    let j = i; while (j + 1 < vz.length && vz[j + 1][3] === c) j++;
    const run = vz.slice(i, j + 1), ra = run[0][0] - half, rb = run[run.length - 1][0] + half;
    objPaths[c] += `M${P(ra, run[0][2])}L${P(ra, run[0][1])}` + run.map(([r, v]) => `L${P(r, v)}`).join('')
      + `L${P(rb, run[run.length - 1][1])}L${P(rb, run[run.length - 1][2])}` + [...run].reverse().map(([r, , b]) => `L${P(r, b)}`).join('') + 'Z';
    i = j + 1;
  }
  const line = list => { let s = '', prev = null; list.forEach(p => { if (p.el < -0.5) { prev = null; return; } const r = rel(p.az); s += (prev === null || Math.abs(r - prev) > 90 ? 'M' : 'L') + P(r, p.el); prev = r; }); return s; };
  // Wolkenprognose: breites Band entlang der Sonnenbahn (grau bewölkt, violett Nebel/tiefe Wolken)
  const cloudBand = k => {
    if (!ccls) return '';
    let s = '', prev = null;
    suns.forEach((p, i) => {
      if (p.el < -0.5 || ccls[i] !== k) { prev = null; return; }
      const r = rel(p.az); s += (prev === null || Math.abs(r - prev) > 90 ? 'M' : 'L') + P(r, p.el); prev = r;
    });
    return s ? `<path d="${s}" fill="none" stroke="${CLOUD_DOT[k]}" stroke-width="9" stroke-linecap="round" stroke-linejoin="round" opacity=".45"/>` : '';
  };
  // Sonnenpunkte und Zeitmarken: gezoomt dichter (stündlich → viertelstündlich → alle 5 min)
  const tStep = k >= 8 ? 5 : k >= 3 ? 15 : 60, dStep = k >= 3 ? 1 : 3;
  let dots = '', ticks = '', axes = '';
  suns.forEach((p, i) => {
    if (p.el < -0.5) return;
    const r = rel(p.az);
    if (r < a0 || r > a1 || p.el < e0 || p.el > e1) return;
    if (lit[i] && i % dStep === 0) dots += `<circle cx="${x(r).toFixed(1)}" cy="${y(p.el).toFixed(1)}" r="2.6" fill="${CLOUD_DOT[ccls?.[i] ?? 0]}"/>`;
    if (i % tStep === 0) ticks += `<text x="${x(r).toFixed(1)}" y="${(y(p.el) - 6).toFixed(1)}" font-size="11" text-anchor="middle" fill="#3d4a42">${tStep === 60 ? fmtTime(p.u).slice(0, 2) + 'h' : fmtTime(p.u)}</text>`;
  });
  // Achsen: Himmelsrichtungen, gezoomt zusätzlich Grad
  const names = LANG === 'de' ? { 0: 'N', 45: 'NO', 90: 'O', 135: 'SO', 180: 'S', 225: 'SW', 270: 'W', 315: 'NW' }
    : { 0: 'N', 45: 'NE', 90: 'E', 135: 'SE', 180: 'S', 225: 'SW', 270: 'W', 315: 'NW' };
  const aStep = [45, 15, 10, 5, 2, 1].find(s => (a1 - a0) / s >= 4) ?? 1;
  for (let r = Math.ceil(a0 / aStep) * aStep; r <= a1; r += aStep) {
    const az = ((r + center) % 360 + 360) % 360;
    const lab = names[az] ?? (aStep < 45 ? `${az}°` : null);
    if (lab) axes += `<text x="${x(r).toFixed(1)}" y="${H - 5}" font-size="11" text-anchor="middle" fill="#5d6a62">${lab}</text>`;
  }
  const eStep = [10, 5, 2, 1, 0.5].find(s => (e1 - e0) / s >= 3) ?? 0.5;
  for (let ev = Math.ceil(e0 / eStep) * eStep; ev <= e1 + 1e-9; ev += eStep) {
    axes += `<line x1="${L0}" x2="${W - R}" y1="${y(ev).toFixed(1)}" y2="${y(ev).toFixed(1)}" stroke="#e6e6e0"/><text x="${L0 - 4}" y="${(y(ev) + 4).toFixed(1)}" font-size="10" text-anchor="end" fill="#5d6a62">${+ev.toFixed(1)}°</text>`;
  }
  $('chart').innerHTML = `<defs><clipPath id="plotclip"><rect x="${L0}" y="0" width="${W - L0 - R}" height="${H - B}"/></clipPath></defs>${axes}`
    + `<g clip-path="url(#plotclip)"><path d="${d}" fill="#9b9d96" opacity=".85"/>`
    + `<path d="${objPaths[1]}" fill="#5f9a4e" opacity=".9"/><path d="${objPaths[2]}" fill="#c8473a" opacity=".9"/>`
    + `<path d="${line(sLong)}" fill="none" stroke="#c9a227" stroke-width="1.4" stroke-dasharray="4 3"/>`
    + `<path d="${line(sShort)}" fill="none" stroke="#5a7fb0" stroke-width="1.4" stroke-dasharray="4 3"/>`
    + cloudBand(1) + cloudBand(2)
    + `<path d="${line(suns)}" fill="none" stroke="#d9822b" stroke-width="1.6"/>${dots}${ticks}<g id="nowmark"></g></g>`;
  $('preset').hidden = !chartView;
  if (chartMarkU !== null) markProfile(chartMarkU);
}

// Zoomen im Profil: zwei Finger (Pinch), Mausrad; mit einem Finger verschieben; Doppeltipp oder ⟲ = ganzer Bereich
{
  const svg = $('chart'), pts = new Map();
  let start = null, lastTap = 0, tap = null;
  const toData = (cx, cy) => { // Bildschirm -> Azimut/Höhe im aktuellen Bereich
    const b = svg.getBoundingClientRect(), { a0, a1, e0, e1 } = chartRange();
    const sx = (cx - b.left) / b.width * CW, sy = (cy - b.top) / b.height * CH_;
    return { a: a0 + (sx - CL) / (CW - CL - CR) * (a1 - a0), e: e0 + (CH_ - CB - sy) / (CH_ - CB - CT) * (e1 - e0) };
  };
  const zoomAt = (k, cx, cy, ref) => { // Faktor k, Punkt ref (Daten) bleibt unter (cx, cy)
    const { r0, r1, maxEl } = chartData;
    k = Math.min((r1 - r0) / 3, Math.max(1, k));
    if (k <= 1.001) { chartView = null; renderChart(); return; }
    chartView = { k, ca: 0, ce: 0 };
    const b = svg.getBoundingClientRect(), sx = (cx - b.left) / b.width * CW, sy = (cy - b.top) / b.height * CH_;
    const fa = (sx - CL) / (CW - CL - CR), fe = (CH_ - CB - sy) / (CH_ - CB - CT);
    chartView.ca = ref.a - (fa - 0.5) * (r1 - r0) / k; chartView.ce = ref.e - (fe - 0.5) * maxEl / k;
    renderChart();
  };
  const reset = () => { chartView = null; renderChart(); };
  svg.style.touchAction = 'none';
  svg.addEventListener('pointerdown', ev => {
    if (!chartData) return;
    svg.setPointerCapture(ev.pointerId); pts.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    tap = pts.size === 1 ? { t: Date.now(), x: ev.clientX, y: ev.clientY } : null; // Doppeltipp erkennen
    const p = [...pts.values()], k = chartView?.k ?? 1;
    if (p.length === 2) {
      const cx = (p[0].x + p[1].x) / 2, cy = (p[0].y + p[1].y) / 2;
      start = { mode: 'pinch', k, dist: Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y) || 1, ref: toData(cx, cy) };
    } else if (p.length === 1) start = { mode: 'pan', ref: toData(p[0].x, p[0].y) };
  });
  svg.addEventListener('pointermove', ev => {
    if (!pts.has(ev.pointerId) || !start) return;
    pts.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    const p = [...pts.values()];
    if (start.mode === 'pinch' && p.length === 2) {
      const dist = Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y);
      zoomAt(start.k * dist / start.dist, (p[0].x + p[1].x) / 2, (p[0].y + p[1].y) / 2, start.ref);
    } else if (start.mode === 'pan' && p.length === 1 && chartView) {
      zoomAt(chartView.k, p[0].x, p[0].y, start.ref);
    }
  });
  const up = ev => {
    pts.delete(ev.pointerId);
    if (tap && !pts.size && Date.now() - tap.t < 250 && Math.hypot(ev.clientX - tap.x, ev.clientY - tap.y) < 8) {
      if (Date.now() - lastTap < 350) { reset(); lastTap = 0; } else lastTap = Date.now();
    }
    if (pts.size) tap = null;
    const p = [...pts.values()];
    start = p.length === 1 ? { mode: 'pan', ref: toData(p[0].x, p[0].y) } : null; // nach Pinch mit einem Finger weiter verschieben
  };
  svg.addEventListener('pointerup', up); svg.addEventListener('pointercancel', up);
  svg.addEventListener('wheel', ev => {
    if (!chartData) return;
    ev.preventDefault();
    zoomAt((chartView?.k ?? 1) * Math.exp(-ev.deltaY * 0.002), ev.clientX, ev.clientY, toData(ev.clientX, ev.clientY));
  }, { passive: false });
  $('preset').onclick = reset;
}

/** Markiert den Sonnenstand zur Zeit u (Zeitschieber) im Profil. */
function markProfile(u) {
  const g = document.getElementById('nowmark');
  chartMarkU = u;
  if (!g || !chartGeom) return;
  const { x, y, rel, E, N, proj, e0 } = chartGeom, s = sunPositionGrid(u, E, N, proj);
  g.innerHTML = s.el > -0.5 ? `<line x1="${x(rel(s.az))}" x2="${x(rel(s.az))}" y1="${y(Math.max(0, e0))}" y2="${y(s.el)}" stroke="#d4442e" stroke-width="1" stroke-dasharray="2 2"/><circle cx="${x(rel(s.az))}" cy="${y(s.el)}" r="5" fill="none" stroke="#d4442e" stroke-width="2"/>` : '';
}

mv.onClick((lat, lon) => { if (sug) { sugMoveStart(lat, lon); return; } if (!drawClick(lat, lon)) showPoint(lat, lon); });

// ------------------------------------------------------------ Ausschnitt / Schatten
// Ein Ausschnitt besteht aus 1–2 Ebenen: 'near' (fein, im 2D der ganze Ausschnitt) und in schräger 3D-Ansicht
// zusätzlich 'far' (grob, ganzer sichtbarer Boden bis zum Horizont, unter near liegend, mit Loch unter near).
let area = null, suns = [], playing = false, hours = null, selectedMinute = null;
const renderers = {}; // id -> ShadowRenderer (werden wiederverwendet)

/** Feiner Bereich. In 3D möglichst weit (bis 2.5 km hinter dem unteren Bildrand), aber nur so weit, dass die Pixel
 *  höchstens 4 m gross bleiben – sonst fielen Wald und Gebäude (2-m-Oberflächenmodell) weg. */
function viewBounds() {
  if (!mv.is3D || mv.map.getPitch() < 1) return mv.nearBounds();
  let b;
  for (const reach of [2500, 1800, 1200, 800]) {
    b = mv.nearBounds(reach);
    const s = gridSizeFor(b, minPx(), gridPx(), viewProj());
    if (Math.max(s.widthM / s.w, s.heightM / s.h) <= 4) break;
  }
  return b;
}
const gridPx = () => (mv.is3D && mv.map.getPitch() >= 1 ? GRID_PX_NEAR3D : GRID_PX);
const minPx = () => (isCH() ? 3 : 10); // weltweit: Daten 30 m, feinere Pixel bringen nichts
const FAR_MIN_PX = 20;
function viewProj() { const c = mv.center(); return projFor(c.lat, c.lon); }
const farLod = px => (isCH() ? lodForPixelSize(px) : lodWorldForPixelSize(px)); // fern: ohne Wald/Gebäude
function updateAreaButton() {
  if (!$('area')) return;
  const c = mv.center();
  if (isCH() && !inCH(c.lat, c.lon)) {
    $('area').disabled = true; $('area').textContent = t('outsideBtn');
    $('region-info').textContent = t('chooseWorld'); return;
  }
  $('region-info').textContent = isCH() ? t('infoCH') : t('infoWorld');
  const b = viewBounds(), s = gridSizeFor(b, minPx(), gridPx(), viewProj());
  const big = Math.max(s.widthM, s.heightM) > MAX_AREA_M;
  const px = Math.max(s.widthM / s.w, s.heightM / s.h);
  $('area').disabled = big;
  const stale = !big && area && !viewCovered();
  $('area').textContent = big ? t('zoomCloser')
    : (stale ? t('recompute') + ' · ' : '') + t('shadowBtn', { lod: lodName(areaLod(px)) }) + (wantFar(b) ? t('farPart') : '');
  $('area').classList.toggle('stale', !!stale);
}
/** Deckt der gerechnete Schatten die aktuelle Ansicht ab? (Stichproben des sichtbaren Bodens) */
function viewCovered() {
  if (!area) return false;
  const v = mv.viewBounds(), pts = mv.is3D && mv.map.getPitch() >= 1 ? mv._footprint(0.15, 1, R_MAX)
    : [0, 0.5, 1].flatMap(i => [0, 0.5, 1].map(j => ({ lat: v.south + (v.north - v.south) * i, lng: v.west + (v.east - v.west) * j })));
  if (!pts.length) return true;
  const inside = p => area.layers.some(({ b }) => p.lat >= b.south - 1e-4 && p.lat <= b.north + 1e-4 && p.lng >= b.west - 1e-4 && p.lng <= b.east + 1e-4);
  return pts.filter(inside).length >= 0.9 * pts.length;
}
/** Fernbereich nur, wenn die 3D-Ansicht deutlich mehr Boden zeigt als der feine Bereich. */
function wantFar(near) {
  if (!mv.is3D || mv.map.getPitch() < 15) return null;
  const far = mv.farBounds(near, R_MAX);
  const f = (b) => (b.north - b.south) * (b.east - b.west);
  return f(far) > 1.5 * f(near) ? far : null;
}
const mercX = lon => (lon + 180) / 360;
const mercY = lat => { const s = Math.sin(lat * Math.PI / 180); return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI); };
/** Pixelrechteck von inner im Gitter outer (beide Web-Mercator), 1 Pixel nach innen versetzt. */
function holeRect(outer, inner, w, h) {
  const x = lon => (mercX(lon) - mercX(outer.west)) / (mercX(outer.east) - mercX(outer.west)) * w;
  const y = lat => (mercY(lat) - mercY(outer.north)) / (mercY(outer.south) - mercY(outer.north)) * h;
  return { c0: Math.ceil(x(inner.west)) + 1, c1: Math.floor(x(inner.east)) - 1, r0: Math.ceil(y(inner.north)) + 1, r1: Math.floor(y(inner.south)) - 1 };
}

async function loadLayer(id, b, proj, targetPx, lodOf, label, maxPx = GRID_PX) {
  const { w, h } = gridSizeFor(b, targetPx, maxPx, proj);
  const grid = mercatorGrid(b, w, h, proj), lod = lodOf(grid.pixelSize);
  const terrain = isCH()
    ? await loadTerrainLod(grid.bboxLv95, await pyramid(), {
      rMax: R_MAX, lod, onProgress: (n, tot) => { $('area-status').textContent = t('loadingTiles', { l: label, n, t: tot }); },
    })
    : await loadTerrainWorld(grid.bboxLv95, proj, { rMax: R_MAX, lod });
  const r = renderers[id] ??= new ShadowRenderer(document.createElement('canvas'));
  r.setTerrain(terrain, grid.center);
  r.setGrid(grid);
  r.setHole(null);
  return { id, b, grid, terrain, lod, renderer: r, suns: [] };
}

async function computeArea() {
  const b = viewBounds(), proj = viewProj(), farB = wantFar(b);
  const c = mv.center(); setTZ(c.lat, c.lon);
  $('area').disabled = true;
  try {
    $('area-status').textContent = t('loadingDem');
    const near = await loadLayer('near', b, proj, minPx(), areaLod, t('near'), gridPx());
    const layers = [near];
    if (farB) {
      $('area-status').textContent = t('loadingDemFar');
      const far = await loadLayer('far', farB, proj, FAR_MIN_PX, farLod, t('far'));
      far.renderer.setHole(holeRect(farB, b, far.grid.w, far.grid.h));
      layers.unshift(far); // zuerst (unten) zeichnen
    }
    area = { layers, near, proj, tz: TZ, grid: near.grid, terrain: near.terrain, lod: near.lod };
    hours = null;
    mv.removeOverlay();
    for (const L of layers) await mv.setOverlay(L.id, L.renderer.canvas, L.b);
    await mv.setOutline([layers[0].b]); // nur die äussere Grenze (Fernbereich, sonst der einzige Bereich)
    prepareDay();
    const g = near.grid, fr = layers.length > 1 ? layers[0] : null;
    area.statusText = () => t('areaInfo', { w: g.w, h: g.h, px: g.pixelSize.toFixed(1), lod: lodName(near.lod) })
      + (fr ? t('farInfo', { km: (Math.max(fr.grid.w * fr.grid.pixelSize, fr.grid.h * fr.grid.pixelSize) / 1000).toFixed(0), px: fr.grid.pixelSize.toFixed(0) }) : '');
    $('area-status').textContent = area.statusText();
    $('sheet').classList.add('collapsed'); // Karte freigeben, Zeitschieber bleibt sichtbar
  } catch (e) {
    console.error(e); $('area-status').textContent = 'Fehler: ' + e.message;
  } finally { updateAreaButton(); }
}

function prepareDay() {
  if (!area) return;
  TZ = area.tz;
  const t0 = dayStart($('date').value), { E, N } = area.near.grid.center;
  suns = [];
  for (const L of area.layers) L.suns = [];
  for (let m = 0; m < 1440; m += STEP_MIN) {
    const u = t0 + 60 * m, s = sunPositionGridGrad(u, E, N, area.proj);
    if (s.el > -1.5) {
      suns.push({ u, ...s });
      // gleiche Zeitschritte für alle Ebenen, Sonnenrichtung je Ebenenmitte
      for (const L of area.layers) {
        L.suns.push(L === area.near ? { u, ...s } : { u, ...sunPositionGridGrad(u, L.grid.center.E, L.grid.center.N, area.proj) });
      }
    }
  }
  $('timebox').hidden = false;
  const tEl = $('time');
  tEl.max = Math.max(0, suns.length - 1);
  // gleiche Uhrzeit wie bisher beibehalten, sonst jetzt, sonst Mittag
  const keep = selectedMinute ?? ((Date.now() / 1000 - t0) / 60);
  const i = suns.findIndex(s => (s.u - t0) / 60 >= keep);
  tEl.value = i > 0 ? i : Math.floor(suns.length / 2);
  hours = null;
  draw();
}

let pending = false;
function draw() {
  if (pending || !area) return;
  pending = true;
  requestAnimationFrame(() => {
    pending = false;
    const mode = $('mode').value;
    $('legend').hidden = mode !== 'hours';
    if (mode === 'hours') {
      $('timelbl').textContent = t('day');
      buildings?.setShadowMaps([]);
      const mx = suns.length * STEP_MIN / 60;
      $('legend').innerHTML = `<span>0 h</span><span class="ramp" style="background:linear-gradient(90deg,#29337a,#338c8c,#f2d94d,#ed731a)"></span><span>${mx.toFixed(1)} h</span>`;
      if (hours === null) computeHours(mx);
      else if (hours.done) { for (const L of area.layers) L.renderer.showSunHours(STEP_MIN, mx); mv.overlayChanged(); }
      return;
    }
    const i = +$('time').value, s = suns[i];
    if (!s) return;
    TZ = area.tz;
    const fogInfo = applyFog(s.u);
    for (const L of area.layers) {
      const t = L.suns[i], o = { rMax: R_MAX, grad: t.grad };
      // Für die 3D-Häuser: Schatten auf der Oberfläche (Standort Dach statt Boden), nur im Nahbereich mit Oberflächenmodell
      if (buildings?.on && L === area.near && L.terrain.groundLevel > 0) {
        L.renderer.renderShadow(t.az, t.el, { ...o, ground: 0, eye: 0.3 });
        const c = L.renderer.canvas, sc = (L.surf ??= document.createElement('canvas'));
        if (sc.width !== c.width || sc.height !== c.height) { sc.width = c.width; sc.height = c.height; }
        const g = sc.getContext('2d'); g.clearRect(0, 0, sc.width, sc.height); g.drawImage(c, 0, 0);
        L.surfI = i;
      }
      L.renderer.renderShadow(t.az, t.el, o);
    }
    mv.overlayChanged();
    updateBuildingSun();
    selectedMinute = (s.u - dayStart($('date').value)) / 60;
    $('timelbl').textContent = fmtTime(s.u);
    if (area.statusText) $('area-status').textContent = area.statusText() + (fogInfo ? ' · ' + fogInfo : '');
    if (pointTerrain) { const tz = TZ; markProfile(s.u); TZ = tz; }
  });
}

// ------------------------------------------------------------ Nebelmeer (Prognose MeteoSchweiz ICON-CH1, nur Schweiz)
// fog/index.json + PNG je Stunde werden von der GitHub Action alle 3 h erzeugt (tools/fog_build.py).
const fog = { idx: null, at: 0, fields: [], loading: new Set(), bad: new Set(), failed: false };
function fogWanted() { return $('cloudsOn').checked && isCH(); }
function fogRefresh() {
  if (fog.failed && Date.now() - fog.at < 10 * 60e3) return;
  if (fog.idx && Date.now() - fog.at < 30 * 60e3) return;
  if (fog.loading.has('idx')) return;
  fog.loading.add('idx');
  fetch('fog/index.json', { cache: 'no-cache' }).then(r => { if (!r.ok) throw new Error(r.status); return r.json(); })
    .then(j => { if (j.run !== fog.idx?.run) { fog.fields = []; fog.bad.clear(); area?.layers.forEach(L => { L.fogLayout = null; }); if (hours?.done) hours = null; } fog.idx = j; fog.failed = false; })
    .catch(e => { console.warn('Nebel:', e); fog.failed = true; })
    .finally(() => { fog.at = Date.now(); fog.loading.delete('idx'); draw(); pointAfterFog(); });
}
function fogLoadHour(i) {
  if (fog.fields[i] || fog.loading.has(i) || fog.bad.has(i)) return;
  fog.loading.add(i);
  const run = fog.idx.run;
  fetch(`fog/${fog.idx.hours[i].file}?r=${encodeURIComponent(run)}`).then(r => { if (!r.ok) throw new Error(r.status); return r.blob(); })
    .then(b => createImageBitmap(b, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }))
    .then(img => {
      const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
      const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0);
      if (fog.idx?.run === run) fog.fields[i] = decodeFog(g.getImageData(0, 0, c.width, c.height).data, c.width, c.height);
    })
    .catch(e => { console.warn('Nebel Stunde', i, e); if (fog.idx?.run === run) fog.bad.add(i); })
    .finally(() => { fog.loading.delete(i); draw(); pointAfterFog(); });
}
let pointFogTimer = 0;
function pointAfterFog() { // mehrere Stunden kommen kurz nacheinander: einmal neu rechnen
  clearTimeout(pointFogTimer);
  pointFogTimer = setTimeout(() => { if (pointTerrain && isCH()) renderPoint(); if (route?.st && isCH()) routeUpdate(); }, 250);
}
/** Nebel für Zeitpunkt u auf alle Ebenen legen; liefert den Hinweistext für die Statuszeile oder ''. */
function applyFog(u) {
  const off = () => { area.layers.forEach(L => L.renderer.setFog(null)); };
  if (!fogWanted()) { off(); return ''; }
  fogRefresh();
  if (!fog.idx) { off(); return ''; }
  const hp = hourPair(fog.idx.hours, u);
  if (!hp) { off(); return t('fogNone'); }
  fogLoadHour(hp.i0); fogLoadHour(hp.i1);
  // die übrigen Stunden des Tages im Hintergrund nachladen (flüssiges Abspielen)
  fog.idx.hours.forEach((h, k) => { if (Math.abs(h.t - u) < 14 * 3600) fogLoadHour(k); });
  let any = false;
  for (const L of area.layers) {
    L.fogLayout ??= fogLayout(L.grid.bboxLv95, (E, N) => area.proj.toLatLon(E, N), fog.idx.grid);
    const g = fogGrid(L.fogLayout, fog.idx, fog.fields, u);
    L.renderer.setFog(g);
    if (g?.any) any = true;
  }
  const run = fogRunText();
  return any ? t('fogInfo', { run }) : t('fogClear', { run });
}

// Sonnenstunden in Paketen pro Bild rechnen, damit die Oberfläche bedienbar bleibt
function computeHours(mx) {
  const job = hours = { done: false, i: 0, fog: false, t0: Date.now() };
  // Nebel: erst alle Stunden des Tages laden (höchstens ~15 s warten, danach ohne die fehlenden)
  const fogReady = () => {
    if (!fogWanted() || !suns.length) return true;
    fogRefresh();
    if (!fog.idx) return fog.failed || Date.now() - job.t0 > 15e3;
    let missing = false;
    for (const s of [suns[0], suns[suns.length - 1]]) {
      const hp = hourPair(fog.idx.hours, s.u);
      if (hp) { fogLoadHour(hp.i0); fogLoadHour(hp.i1); }
    }
    fog.idx.hours.forEach((h, k) => {
      if (h.t >= suns[0].u - 3600 && h.t <= suns[suns.length - 1].u + 3600) { fogLoadHour(k); if (!fog.fields[k]) missing = true; }
    });
    return !missing || Date.now() - job.t0 > 15e3;
  };
  const fogAt = (L, u) => {
    if (!fogWanted() || !fog.idx) return null;
    L.fogLayout ??= fogLayout(L.grid.bboxLv95, (E, N) => area.proj.toLatLon(E, N), fog.idx.grid);
    const g = fogGrid(L.fogLayout, fog.idx, fog.fields, u);
    if (g?.any) job.fog = true;
    return g;
  };
  let started = false;
  const step = () => {
    if (hours !== job || $('mode').value !== 'hours') { if (hours === job) hours = null; return; }
    if (!started) {
      if (!fogReady()) { $('area-status').textContent = t('fogLoading'); setTimeout(() => requestAnimationFrame(step), 300); return; }
      for (const L of area.layers) L.renderer.beginSunHours();
      started = true;
    }
    const n = Math.min(6, suns.length - job.i);
    for (const L of area.layers) {
      L.renderer.addSunHours(L.suns.slice(job.i, job.i + n).map(s => ({ ...s, fog: fogAt(L, s.u) })), { rMax: R_MAX });
      L.renderer.showSunHours(STEP_MIN, mx);
    }
    job.i += n;
    mv.overlayChanged();
    $('area-status').textContent = job.i < suns.length ? t('hoursPct', { p: Math.round(100 * job.i / suns.length) })
      : t('hoursFor', { d: $('date').value }) + (job.fog ? ' · ' + t('hoursFog') : '');
    if (job.i < suns.length) requestAnimationFrame(step); else job.done = true;
  };
  requestAnimationFrame(step);
}

function play() {
  if (!playing) return;
  const t = $('time');
  t.value = (+t.value + 1) % (+t.max + 1);
  draw();
  setTimeout(play, 120);
}

$('area').onclick = computeArea;
$('time').oninput = () => { if ($('mode').value !== 'shadow') $('mode').value = 'shadow'; draw(); };
$('mode').onchange = sketch;
$('surface').checked = store.get('surface') ?? true;
// 3D-Gebäude (Prototyp): nur Schweiz und nur in 3D; Bibliothek wird erst beim Einschalten geladen
var buildings = null; // var: applyRegion ruft applyBuildings schon vor dieser Zeile auf
/** Häuser nach dem Sonnenstand beleuchten: Zeit der Zeitleiste (sonst gewählte Minute bzw. Mittag) an der Kartenmitte. */
function updateBuildingSun() {
  if (!buildings?.on) return;
  const i = +$('time').value, s = area && suns[i];
  const u = s ? s.u : dayStart($('date').value) + 60 * (selectedMinute ?? 12 * 60);
  const c = mv.center(), p = sunPosition(u, c.lat, c.lon);
  buildings.setSun(p.az, p.el);
  // unsere Schattenkarte auch auf die Häuser (Nahbereich zuerst); nicht im Modus Sonnenstunden
  // Nahbereich: Oberflächen-Schatten (Dächer), sonst nichts – die Bodenkarte hätte unter jedem Dach «Schatten»
  const near = area?.near, ok = s && $('mode').value !== 'hours' && (near?.terrain.groundLevel > 0 ? near.surfI === i : true);
  const maps = ok ? [{ canvas: near.surf ?? near.renderer.canvas, b: near.b }, ...area.layers.filter(L => L !== near).map(L => ({ canvas: L.renderer.canvas, b: L.b }))] : [];
  buildings.setShadowMaps(maps);
}
async function applyBuildings() {
  $('bld-row').hidden = !(isCH() && mv.is3D);
  const want = $('bld').checked && isCH() && mv.is3D;
  if (!want && !buildings) return;
  if (!buildings) { const { Buildings } = await import('./buildings3d.js'); buildings ??= new Buildings(mv.map); }
  try { await buildings.set(want); if (want && area) draw(); else updateBuildingSun(); } catch (e) { console.error(e); status(t('error', { m: e.message })); }
}
$('bld').checked = store.get('buildings3d') ?? true;
$('bld').onchange = () => { store.set('buildings3d', $('bld').checked); applyBuildings(); };
$('trails').checked = store.get('trails') ?? true;
mv.setTrails($('trails').checked);
$('trails').onchange = () => { store.set('trails', $('trails').checked); mv.setTrails($('trails').checked); };
$('cloudsOn').checked = store.get('clouds') ?? true;
$('cloudsOn').onchange = () => { store.set('clouds', $('cloudsOn').checked); hours = null; if (pointTerrain) renderPoint(); draw(); routeUpdate(); };
$('ptoggle').setAttribute('aria-pressed', String(store.get('profile') ?? true));
$('ptoggle').onclick = () => setProfile(!profileOn());
$('pclose').onclick = () => setProfile(false);
$('reg-ch').onclick = () => setRegion('ch');
$('base-map').onclick = () => { base = 'map'; store.set('base', base); applyRegion(); };
$('base-air').onclick = () => { base = 'air'; store.set('base', base); applyRegion(); };
$('t3d').onclick = () => {
  const on = $('t3d').getAttribute('aria-pressed') !== 'true';
  $('t3d').setAttribute('aria-pressed', String(on)); mv.set3D(on).then(applyBuildings); updateAreaButton();
  if (on) toast(t(matchMedia('(pointer: fine)').matches ? 'hint3dDesk' : 'hint3dTouch'));
};
$('reg-world').onclick = () => setRegion('world');
$('surface').onchange = () => {
  store.set('surface', surfaceOn());
  updateAreaButton();
  if (area) computeArea();
  if (pointTerrain) showPoint(pointTerrain.lat, pointTerrain.lon); // gleiche Koordinaten, kein Umrechnungsfehler
};
$('play').onclick = () => {
  playing = !playing; $('play').textContent = playing ? '❚❚' : '▶';
  if (playing) { $('mode').value = 'shadow'; play(); }
};
$('date').onchange = () => { store.set('date', $('date').value); store.set('dateSet', todayStr()); prepareDay(); renderPoint(); routeUpdate(); };
$('today').onclick = () => { $('date').value = todayStr(); $('date').onchange(); };
$('locate').onclick = () => {
  if (!navigator.geolocation) return status(t('noGeo'));
  status(t('locating'));
  navigator.geolocation.getCurrentPosition(p => {
    mv.setView(p.coords.latitude, p.coords.longitude, Math.max(mv.zoom(), 15));
    showPoint(p.coords.latitude, p.coords.longitude);
  }, err => status(t('geoErr', { m: err.message })), { enableHighAccuracy: true, timeout: 15000 });
};

// Bottom-Sheet ein-/ausklappen
function expand() { $('sheet').classList.remove('collapsed'); }
$('grip').onclick = () => $('sheet').classList.toggle('collapsed');

applyRegion();
// Für Tests: Zustand von aussen lesbar
// ------------------------------------------------------------ Ortssuche
{
  const box = $('search'), q = $('sq'), list = $('sres'), info = $('sinfo');
  let results = [], ctrl = null, timer = null;
  const open = () => { box.hidden = false; q.focus(); q.select(); };
  const close = () => { box.hidden = true; ctrl?.abort(); clearTimeout(timer); };
  const render = () => {
    list.replaceChildren(...results.map((r, i) => {
      const li = document.createElement('li'), n = document.createElement('div'), d = document.createElement('div');
      li.setAttribute('role', 'option'); if (i === 0) li.className = 'sel';
      n.className = 'sn'; n.textContent = r.name;
      d.className = 'sd'; d.textContent = [r.kind, r.detail].filter(Boolean).join(' · ');
      li.append(n, d); li.onclick = () => choose(r);
      return li;
    }));
  };
  async function run() {
    ctrl?.abort(); ctrl = new AbortController();
    const text = q.value;
    if (text.trim().length < 2) { results = []; render(); info.textContent = ''; return; }
    info.textContent = t('searching');
    try {
      const c = mv.center();
      results = await searchPlaces(text, { region, lang: LANG, near: { lat: c.lat, lon: c.lon }, signal: ctrl.signal });
      if (text !== q.value) return;
      render();
      info.textContent = results.length ? '' : t('notFound');
    } catch (e) {
      if (e.name !== 'AbortError') { info.textContent = t('searchDown'); console.error(e); }
    }
  }
  function choose(r) {
    close();
    if (isCH() && !r.ch) { pointTerrain = null; setRegion('world'); } // Ort ausserhalb: auf weltweit wechseln
    mv.setView(r.lat, r.lon, r.zoom);
    showPoint(r.lat, r.lon);
  }
  $('sbtn').onclick = open;
  $('sclose').onclick = close;
  q.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(run, 300); });
  q.addEventListener('keydown', e => {
    if (e.key === 'Escape') close();
    if (e.key === 'Enter') { e.preventDefault(); clearTimeout(timer); run().then(() => { if (results[0] && !box.hidden) choose(results[0]); }); }
  });
}

// ------------------------------------------------------------ Sprache
function showLang() {
  $('lang-de').setAttribute('aria-checked', String(LANG === 'de')); $('lang-en').setAttribute('aria-checked', String(LANG === 'en'));
}
// ------------------------------------------------------------ Route (GPX): Sonne, Schatten und Nebel unterwegs
// 1) GPX lesen, alle 25 m abtasten; 2) Gelände für die Umgebung laden, Höhen aus dem Höhenmodell;
// 3) für den ganzen Tag alle 5 min auf der Grafikkarte prüfen, welche Routenpunkte Sonne haben (Tabelle);
// 4) Zeitplan aus Aktivität, Tempo und Steigung → Zustand je Punkt zur Ankunftszeit. Startzeit und Tempo ändern nur 4).
const ROUTE_STEP = 25, ROUTE_EYE = 1.7, RC = { 0: '#6b6b6b', 1: '#34479a', 2: '#f0a020', 3: '#9b7fd0' };
var route = null, routeJob = 0; // var: wird schon in setRegion (weiter oben) verwendet
const routeRenderer = () => (routeRenderer.r ??= new ShadowRenderer(document.createElement('canvas')));

function routeStatus(msg) { $('route-status').textContent = msg ?? ''; }
function setActivity(a, keepSpeed = false) {
  $('act').value = a;
  const A = ACTIVITIES[a], sp = $('speed');
  sp.min = A.vMin; sp.max = A.vMax;
  if (!keepSpeed) sp.value = A.v;
}
async function loadRoute(text, opts = {}) {
  try {
    const g = parseGpx(text);
    await loadRoutePoints(g.name, g.points, { type: 'gpx', text }, opts);
  } catch (e) { console.error(e); routeStatus(t('routeErr', { m: e.message })); }
}
/** Route aus Punkten [{lat, lon, ele?, time?}] rechnen; src merkt sich die Herkunft (GPX-Text oder Wegpunkte). */
async function loadRoutePoints(name, points, src, { fit = true } = {}) {
  const job = ++routeJob;
  try {
    const pts = resample(points, ROUTE_STEP);
    const mid = pts[Math.floor(pts.length / 2)];
    if (isCH() && !pts.every(p => inCH(p.lat, p.lon))) { routeStatus(t('routeOutside')); return; }
    route = { name, src, pts, proj: projFor(mid.lat, mid.lon), table: null, z: null };
    try {
      localStorage.removeItem('routeGpx'); localStorage.removeItem('routeDraw');
      if (src.type === 'gpx') localStorage.setItem('routeGpx', src.text); else localStorage.setItem('routeDraw', JSON.stringify(src.wps));
    } catch { }
    $('route-opts').hidden = false; $('route-clear').hidden = false; $('route-gpx').hidden = false;
    $('route-name').textContent = (name ? name + ' · ' : '') + `${(pts[pts.length - 1].d / 1000).toFixed(1)} km`;
    mv.setRoute(routeFeatures(null), fit);
    await routeTerrain(job);
    if (job === routeJob) routeTable(job);
  } catch (e) { console.error(e); routeStatus(t('routeErr', { m: e.message })); }
}
function clearRoute() {
  routeJob++; route = null;
  try { localStorage.removeItem('routeGpx'); localStorage.removeItem('routeDraw'); } catch { }
  $('route-opts').hidden = true; $('route-clear').hidden = true; $('route-gpx').hidden = true; $('gpx').value = '';
  if (sketch) endDraw(false);
  mv.setRoute(null); mv.setWaypoints([]); routeStatus('');
}

// ------------------------------------------------------------ Route zeichnen: Wegpunkte, Weg folgt dem Wegnetz (swissTLM3D)
// Kacheln unter /wegnetz/ (Workflow «Wegnetz bauen»); Wegsuche im Browser (lib/wegnetz.js).
const net = { idx: null, graph: new Graph(), loading: new Map() };
var sketch = null; // { wps: [{lat, lon}], legs: [{key, coords:[[E,N]], ww, ok}] } während des Zeichnens
async function netIndex() {
  if (!net.idx) net.idx = fetch('wegnetz/index.json').then(r => { if (!r.ok) throw new Error(r.status); return r.json(); })
    .then(j => ({ ...j, have: new Set(j.tiles) })).catch(e => { net.idx = null; throw e; });
  return net.idx;
}
async function netLoad(keys) {
  const idx = await netIndex();
  await Promise.all(keys.filter(k => idx.have.has(`${k}.bin`) && !net.graph.tiles.has(k)).map(k => {
    if (!net.loading.has(k)) net.loading.set(k, fetch(`wegnetz/${k}.bin`).then(r => r.arrayBuffer()).then(b => net.graph.addTile(k, decodeTile(b))).finally(() => net.loading.delete(k)));
    return net.loading.get(k);
  }));
}
/** Weg zwischen zwei Wegpunkten (LV95); bei Misserfolg gerade Linie mit ok=false. */
async function routeLeg(a, b, act) {
  const A = LV95.fromLatLon(a.lat, a.lon), B = LV95.fromLatLon(b.lat, b.lon), d = Math.hypot(A.E - B.E, A.N - B.N);
  for (const margin of [Math.max(1000, 0.3 * d), Math.max(3000, d)]) {
    await netLoad(tilesAround([[A.E, A.N], [B.E, B.N]], margin));
    const s = net.graph.nearest(A.E, A.N, act), g = net.graph.nearest(B.E, B.N, act);
    if (!s || !g || s.d > 400 || g.d > 400) return { coords: [[A.E, A.N], [B.E, B.N]], ww: 0, ok: false, far: true };
    const r = net.graph.route(s, g, act);
    if (r) return { ...r, ok: true };
  }
  return { coords: [[A.E, A.N], [B.E, B.N]], ww: 0, ok: false };
}
function startDraw() {
  if (!isCH()) { routeStatus(t('drawOnlyCH')); return; }
  routeJob++;
  const wps = route?.src?.type === 'draw' ? route.src.wps.slice() : [];
  sketch = { wps, legs: [] };
  document.body.classList.add('drawing');
  $('draw-float').hidden = false; $('route-draw').hidden = true; $('route-opts').hidden = true; $('draw-msg').textContent = '';
  drawUpdate();
}
function endDraw(apply = true) {
  const d = sketch; sketch = null;
  document.body.classList.remove('drawing');
  $('draw-float').hidden = true; $('route-draw').hidden = false;
  expand(); // Menü wieder zeigen (Ergebnis der Route)
  mv.setWaypoints([]);
  if (!apply || !d || d.wps.length < 2 || d.legs.length < d.wps.length - 1) { if (route) { $('route-opts').hidden = false; mv.setRoute(routeFeatures(route.st ?? null)); } else mv.setRoute(null); return; }
  const pts = [];
  d.legs.forEach((l, i) => l.coords.forEach((c, k) => { if (i && !k) return; const ll = LV95.toLatLon(c[0], c[1]); pts.push({ lat: ll.lat, lon: ll.lon, ele: null, time: null }); }));
  loadRoutePoints(t('drawName'), pts, { type: 'draw', wps: d.wps }, { fit: false });
}
let drawSeq = 0;
async function drawUpdate() {
  const d = sketch;
  if (!d) return;
  const seq = ++drawSeq, act = $('act').value;
  mv.setWaypoints(d.wps, (i, lat, lon) => { d.wps[i] = { lat, lon }; drawUpdate(); }, i => { d.wps.splice(i, 1); drawUpdate(); });
  $('draw-hint').textContent = t(d.wps.length ? 'drawHint1' : 'drawHint0');
  $('draw-undo').disabled = !d.wps.length; $('draw-done').disabled = d.wps.length < 2; $('draw-loop').disabled = d.wps.length < 2;
  const legs = [];
  let msg = '';
  for (let i = 0; i + 1 < d.wps.length; i++) {
    const a = d.wps[i], b = d.wps[i + 1], key = `${a.lat},${a.lon},${b.lat},${b.lon},${act}`;
    let leg = d.legs.find(l => l.key === key);
    if (!leg) {
      $('draw-msg').textContent = t('drawRouting');
      try { leg = { key, ...(await routeLeg(a, b, act)) }; }
      catch (e) { console.warn('Wegnetz:', e); leg = { key, coords: [], ww: 0, ok: false }; }
      if (seq !== drawSeq || sketch !== d) return; // inzwischen geändert
    }
    if (!leg.ok) msg = leg.far ? t('drawNoWay') : t('drawNoPath', { a: i ? i : 'A', b: i + 2 === d.wps.length ? 'B' : i + 1 });
    legs.push(leg);
  }
  d.legs = legs;
  const feats = legs.filter(l => l.coords.length > 1).map(l => ({ type: 'Feature', properties: { c: l.ok ? '#d9822b' : '#999999' },
    geometry: { type: 'LineString', coordinates: l.coords.map(([E, N]) => { const ll = LV95.toLatLon(E, N); return [ll.lon, ll.lat]; }) } }));
  mv.setRoute({ type: 'FeatureCollection', features: feats });
  const len = legs.reduce((s, l) => s + (l.len ?? 0), 0), ww = legs.reduce((s, l) => s + l.ww, 0);
  $('draw-msg').textContent = msg || (legs.length ? t('drawSum', { km: (len / 1000).toFixed(1), ww: (ww / 1000).toFixed(1) }) : '');
}
function drawClick(lat, lon) {
  if (!sketch) return false;
  sketch.wps.push({ lat, lon }); drawUpdate();
  return true;
}
// ------------------------------------------------------------ Sonnige Runde vorschlagen (Schweiz)
// Wege im Ausschnitt abtasten → Sonne je Abtastpunkt und 5-min-Schritt (Grafikkarte) → Kandidaten-Runden mit
// Aufschlag für schattige Wege suchen → mit echtem Zeitplan bewerten → 3 verschiedene zeigen → im Zeichenmodus anpassen.
var sug = null; // { S:{lat,lon}, cands, sel, busy }
const sleep0 = () => new Promise(r => setTimeout(r, 0));
function startSuggest() {
  if (!isCH()) { routeStatus(t('drawOnlyCH')); return; }
  if (sketch) endDraw(false);
  routeJob++;
  const c = mv.center();
  sug = { S: { lat: c.lat, lon: c.lon }, cands: [], sel: 0, job: 0 };
  document.body.classList.add('drawing');
  $('suggest-float').hidden = false; $('sg-take').hidden = true; $('sg-go').hidden = false; $('sg-list').innerHTML = '';
  $('sg-hint').textContent = t('sgHint'); $('sg-hint').hidden = false; $('sg-msg').textContent = '';
  $('sg-start').value = $('start').value || '10:00'; $('sg-act').value = $('act').value;
  $('sg-dur').value = String(store.get('sgDur') ?? 90);
  mv.setRoute(null); mv.setWaypoints([]);
  mv.setStartMarker(sug.S, (lat, lon) => sugMoveStart(lat, lon));
}
function sugMoveStart(lat, lon) {
  if (!sug) return;
  sug.S = { lat, lon }; sug.job++; sug.cands = [];
  mv.setStartMarker(sug.S, (a, b) => sugMoveStart(a, b));
  $('sg-list').innerHTML = ''; $('sg-take').hidden = true; $('sg-go').hidden = false; $('sg-msg').textContent = ''; mv.setRoute(null); $('sg-hint').hidden = false;
}
function endSuggest() {
  if (!sug) return;
  sug.job++; sug = null;
  document.body.classList.remove('drawing');
  $('suggest-float').hidden = true;
  mv.setStartMarker(null);
  expand();
  if (route) mv.setRoute(routeFeatures(route.st ?? null)); else mv.setRoute(null);
}
/** Nebel an Punkten (lat/lon, Beobachterhöhe) zur Zeit u – wie routeFogAt. */
function fogAtPoints(pts, zObs) {
  if (!fogWanted()) return null;
  fogRefresh();
  if (!fog.idx) return null;
  const g = fog.idx.grid;
  return (i, u) => {
    const hp = hourPair(fog.idx.hours, u);
    if (!hp) return null;
    const A = fog.fields[hp.i0], B = fog.fields[hp.i1];
    if (!A || !B) { fogLoadHour(hp.i0); fogLoadHour(hp.i1); return null; }
    const p = pts[i], fx = (p.lon - g.lon0) / g.d, fy = (g.lat0 - p.lat) / g.d;
    const top = mixTop(sampleTop(A, g.nx, g.ny, fx, fy), sampleTop(B, g.nx, g.ny, fx, fy), hp.f);
    return top > 0 && zObs[i] < top;
  };
}
async function runSuggest() {
  const S0 = sug; if (!S0) return;
  const job = ++S0.job, alive = () => sug === S0 && S0.job === job;
  const msg = m => { if (alive()) $('sg-msg').textContent = m; };
  const act = $('sg-act').value, A = ACTIVITIES[act], v = act === $('act').value ? Math.min(A.vMax, Math.max(A.vMin, +$('speed').value || A.v)) : A.v;
  const durMin = +$('sg-dur').value, [hh, mm] = ($('sg-start').value || '10:00').split(':').map(Number);
  store.set('sgDur', durMin);
  const date = $('date').value, t0 = dayStart(date), start = t0 + 60 * (hh * 60 + mm);
  const L = (durMin / 60) * v * 1000; // Strecke bei flachem Gelände
  // Suchgebiet: Quadrat um den Start (höchstens 10 × 10 km), geschnitten mit dem sichtbaren Ausschnitt
  const Sp = LV95.fromLatLon(S0.S.lat, S0.S.lon), half = Math.min(5000, L / 2 + 800), vb = mv.viewBox();
  const c1 = LV95.fromLatLon(vb.south, vb.west), c2 = LV95.fromLatLon(vb.north, vb.east);
  const bbox = [Math.max(Sp.E - half, Math.min(c1.E, c2.E)), Math.max(Sp.N - half, Math.min(c1.N, c2.N)),
    Math.min(Sp.E + half, Math.max(c1.E, c2.E)), Math.min(Sp.N + half, Math.max(c1.N, c2.N))];
  const inBox = (E, N) => E >= bbox[0] && E <= bbox[2] && N >= bbox[1] && N <= bbox[3];
  $('sg-go').disabled = true; $('sg-list').innerHTML = ''; $('sg-take').hidden = true;
  try {
    // 1) Wegnetz und Abtastpunkte
    msg(t('sgNet'));
    await netLoad(tilesAround([[bbox[0], bbox[1]], [bbox[2], bbox[3]]], 300));
    if (!alive()) return;
    const G = net.graph, ids = [];
    for (let id = 0; id < G.edges.length; id++) {
      const e = G.edges[id], p = e.pts, k = (p.length / 4 | 0) * 2;
      if (isFinite(costFactor(e, act)) && inBox(p[k], p[k + 1])) ids.push(id);
    }
    const samp = sampleEdges(G.edges, ids, ids.length > 40000 ? 80 : 50), n = samp.E.length;
    if (!n) { msg(t('sgNone')); return; }
    // 2) Gelände und Sonne je Abtastpunkt im Zeitfenster
    msg(t('sgTerrain'));
    const px = Math.max(minPx(), Math.max(bbox[2] - bbox[0], bbox[3] - bbox[1]) / 3000);
    const terrain = await loadTerrainLod([bbox[0] - 200, bbox[1] - 200, bbox[2] + 200, bbox[3] + 200], await pyramid(), { rMax: R_MAX, lod: areaLod(px) });
    if (!alive()) return;
    const center = { E: (bbox[0] + bbox[2]) / 2, N: (bbox[1] + bbox[3]) / 2 }, r = routeRenderer();
    r.setTerrain(terrain, center);
    const w = Math.min(n, 1024), h = Math.ceil(n / w), coords = new Float64Array(2 * w * h);
    for (let k = 0; k < w * h; k++) { const i = Math.min(k, n - 1); coords[2 * k] = samp.E[i]; coords[2 * k + 1] = samp.N[i]; }
    r.setGrid({ w, h, coords });
    const k0 = Math.max(0, Math.floor((start - t0) / 60 / STEP_MIN) - 1), k1 = Math.min(1440 / STEP_MIN - 1, Math.ceil((start - t0 + durMin * 60 * 1.8) / 60 / STEP_MIN) + 1);
    const lit = [];
    let last = performance.now();
    for (let k = 0; k < 1440 / STEP_MIN; k++) {
      if (k < k0 || k > k1) { lit.push(null); continue; }
      const u = t0 + 60 * STEP_MIN * k, sp = sunPositionGridGrad(u, center.E, center.N, LV95);
      const row = new Uint8Array(n);
      if (sp.el >= -0.833) { const m = r.litMask(sp.az, sp.el, { rMax: R_MAX, grad: sp.grad, eye: ROUTE_EYE }); for (let i = 0; i < n; i++) row[i] = m[i] ? 2 : 1; }
      lit.push(row);
      if (performance.now() - last > 30) { msg(t('sgSun', { p: Math.round(100 * (k - k0) / (k1 - k0 + 1)) })); await sleep0(); last = performance.now(); if (!alive()) return; }
    }
    // 3) Kandidaten: Aufschlag für Schatten je Wegstück im Wunsch-Zeitfenster
    const kEnd = Math.min(k1, k0 + Math.ceil(durMin / STEP_MIN) + 1);
    const sunFrac = edgeSunFraction(G.edges.length, samp.edge, lit.map(x => x ?? new Uint8Array(n)), k0, kEnd);
    const inArea = new Uint8Array(G.edges.length); for (const id of ids) inArea[id] = 1;
    const mult = id => (inArea[id] ? 1 + 1.2 * (1 - sunFrac[id]) : 3);
    const index = new PointIndex(samp.E, samp.N, 40);
    const evalPath = c => {
      const ll = c.map(([E, N]) => { const q = LV95.toLatLon(E, N); return { lat: q.lat, lon: q.lon, ele: null, time: null }; });
      const pts = resample(ll, ROUTE_STEP), P = pts.map(p => LV95.fromLatLon(p.lat, p.lon));
      const raw = P.map(q => { const z = terrain.ground.sample(q.E, q.N); return z > -1000 ? z : 0; });
      const z = smoothEle(raw, ROUTE_STEP, 50), tl = timeline(pts, act, v, z), at = Array.from(tl, x => start + x);
      const zObs = raw.map(x => x + ROUTE_EYE), fogF = fogAtPoints(pts, zObs);
      const st = new Uint8Array(pts.length);
      for (let i = 0; i < pts.length; i++) {
        const k = Math.round((at[i] - t0) / 60 / STEP_MIN), j = index.nearest(P[i].E, P[i].N, 80);
        if (fogF && fogF(i, at[i]) === true) { st[i] = 3; continue; }
        st[i] = j < 0 || !lit[k] ? 1 : lit[k][j];
      }
      const mins = stateMinutes(st, at);
      return { pts, z, at, st, sun: mins[2], dur: tl[tl.length - 1] / 60, len: pts[pts.length - 1].d, overlap: overlapFraction(c) };
    };
    const cands = [], dirs = 12;
    const sNear = G.nearest(Sp.E, Sp.N, act);
    if (!sNear || sNear.d > 400) { msg(t('drawNoWay')); return; }
    for (let i = 0; i < dirs; i++) {
      const theta = (2 * Math.PI * i) / dirs;
      let Lair = L / 1.35;
      for (let tries = 0; tries < 2; tries++) {
        const [w1, w2] = loopWaypoints([Sp.E, Sp.N], Lair, theta);
        if (!inBox(...w1) || !inBox(...w2)) { Lair *= 0.75; continue; }
        const a = G.nearest(w1[0], w1[1], act), b = G.nearest(w2[0], w2[1], act);
        if (!a || !b || a.d > 300 || b.d > 300) break;
        const legs = [G.route(sNear, a, act, { mult }), G.route(a, b, act, { mult }), G.route(b, sNear, act, { mult })];
        if (legs.some(l => !l)) break;
        const c = legs[0].coords.concat(legs[1].coords.slice(1), legs[2].coords.slice(1));
        const ev = evalPath(c);
        const cand = { theta, coords: c, ...ev, ok: true, ww: legs.reduce((x, l) => x + l.ww, 0), wlen: legs.reduce((x, l) => x + l.len, 0) };
        cand.score = loopScore(cand, durMin);
        cands.push(cand);
        if (Math.abs(ev.dur - durMin) / durMin < 0.2) break;
        Lair *= durMin / ev.dur; // Grösse anpassen und nochmals
      }
      msg(t('sgSearch', { p: Math.round(100 * (i + 1) / dirs) }));
      await sleep0(); if (!alive()) return;
    }
    S0.cands = pickDistinct(cands, 3, 60);
    if (!S0.cands.length) { msg(t('sgNone')); return; }
    S0.date = date; S0.act = act; S0.start = $('sg-start').value;
    msg(t('sgPick'));
    $('sg-list').innerHTML = S0.cands.map((c, i) => `<button data-i="${i}">${'ABC'[i]} · ${t('sgOpt', { dur: fmtDur(Math.round(c.dur)), sun: fmtDur(c.sun) })}</button>`).join('');
    $('sg-list').querySelectorAll('button').forEach(b => { b.onclick = () => sugShow(+b.dataset.i); });
    sugShow(0);
    $('sg-go').hidden = true; $('sg-take').hidden = false; $('sg-hint').hidden = true;
  } catch (e) { console.error(e); msg(t('routeErr', { m: e.message })); }
  finally { $('sg-go').disabled = false; }
}
function sugShow(i) {
  if (!sug?.cands[i]) return;
  sug.sel = i;
  $('sg-list').querySelectorAll('button').forEach((b, k) => b.classList.toggle('sel', k === i));
  const c = sug.cands[i], feats = [];
  for (let a = 0; a < c.pts.length - 1;) {
    let b = a; while (b < c.pts.length - 1 && c.st[b] === c.st[a]) b++;
    feats.push({ type: 'Feature', properties: { c: RC[c.st[a]] }, geometry: { type: 'LineString', coordinates: c.pts.slice(a, b + 1).map(p => [p.lon, p.lat]) } });
    a = b;
  }
  mv.setRoute({ type: 'FeatureCollection', features: feats });
}
/** Vorschlag übernehmen: als Wegpunkte in den Zeichenmodus (dort anpassen, «Fertig» rechnet wie gewohnt). */
function sugTake() {
  const c = sug?.cands[sug.sel];
  if (!c) return;
  // Wegpunkte entlang des Vorschlags; die Teilstrecken werden übernommen (sonst würde die normale Wegsuche abkürzen)
  const ix = splitAlong(c.coords, Math.max(700, c.len / 6)), act = sug.act;
  const wps = ix.map(i => { const q = LV95.toLatLon(c.coords[i][0], c.coords[i][1]); return { lat: q.lat, lon: q.lon }; });
  const legs = [];
  for (let k = 0; k + 1 < ix.length; k++) {
    const part = c.coords.slice(ix[k], ix[k + 1] + 1), len = part.reduce((x, p, i) => i ? x + Math.hypot(p[0] - part[i - 1][0], p[1] - part[i - 1][1]) : 0, 0);
    const a = wps[k], b = wps[k + 1];
    legs.push({ key: `${a.lat},${a.lon},${b.lat},${b.lon},${act}`, coords: part, len, ww: c.wlen ? c.ww * len / c.wlen : 0, ok: true });
  }
  $('start').value = sug.start; $('start').onchange();
  if ($('act').value !== act) { setActivity(act); store.set('routeAct', act); }
  endSuggest();
  startDraw();
  sketch.wps = wps; sketch.legs = legs;
  drawUpdate();
}

/** Route als GPX-Datei herunterladen (Höhen aus dem Höhenmodell). */
function exportGpx() {
  if (!route) return;
  const esc = x => String(x).replace(/[<&>]/g, c => ({ '<': '&lt;', '&': '&amp;', '>': '&gt;' })[c]);
  const pts = route.pts.map((p, i) => `<trkpt lat="${p.lat.toFixed(6)}" lon="${p.lon.toFixed(6)}">${route.z ? `<ele>${route.z[i].toFixed(1)}</ele>` : ''}</trkpt>`).join('\n');
  const gpx = `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="bergschatten.ch" xmlns="http://www.topografix.com/GPX/1/1">\n<trk><name>${esc(route.name || 'Route')}</name><trkseg>\n${pts}\n</trkseg></trk></gpx>\n`;
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([gpx], { type: 'application/gpx+xml' }));
  a.download = `bergschatten-${$('date').value}.gpx`;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
/** Gelände laden und Höhen (geglättet) aus dem Höhenmodell; GPX-Höhen nur, wo das Modell nichts hat. */
async function routeTerrain(job) {
  const R = route, { proj } = R;
  routeStatus(t('routeLoading'));
  R.E = new Float64Array(R.pts.length); R.N = new Float64Array(R.pts.length);
  let e0 = Infinity, n0 = Infinity, e1 = -Infinity, n1 = -Infinity;
  R.pts.forEach((p, i) => { const c = proj.fromLatLon(p.lat, p.lon); R.E[i] = c.E; R.N[i] = c.N; e0 = Math.min(e0, c.E); e1 = Math.max(e1, c.E); n0 = Math.min(n0, c.N); n1 = Math.max(n1, c.N); });
  const pad = 300, bbox = [e0 - pad, n0 - pad, e1 + pad, n1 + pad];
  const px = Math.max(minPx(), Math.max(bbox[2] - bbox[0], bbox[3] - bbox[1]) / 3000);
  const terrain = isCH()
    ? await loadTerrainLod(bbox, await pyramid(), { rMax: R_MAX, lod: areaLod(px), onProgress: (n, tot) => routeStatus(`${t('routeLoading')} ${n}/${tot}`) })
    : await loadTerrainWorld(bbox, proj, { rMax: R_MAX, lod: lodWorldForPixelSize(px) });
  if (job !== routeJob) return;
  R.terrain = terrain; R.center = { E: (bbox[0] + bbox[2]) / 2, N: (bbox[1] + bbox[3]) / 2 };
  const raw = R.pts.map((p, i) => { const z = terrain.ground.sample(R.E[i], R.N[i]); return z > -1000 ? z : p.ele ?? 0; });
  R.z = smoothEle(raw, ROUTE_STEP, 50);
  R.zObs = Float64Array.from(raw, z => z + ROUTE_EYE);
  const c = climb(R.z); R.up = c.up; R.down = c.down;
  const r = routeRenderer();
  r.setTerrain(terrain, R.center);
  const n = R.pts.length, w = Math.min(n, 1024), h = Math.ceil(n / w), coords = new Float64Array(2 * w * h);
  for (let k = 0; k < w * h; k++) { const i = Math.min(k, n - 1); coords[2 * k] = R.E[i]; coords[2 * k + 1] = R.N[i]; }
  R.grid = { w, h, coords };
  r.setGrid(R.grid);
}
/** Sonnentabelle für das gewählte Datum: alle 5 min, je Punkt 0 Sonne unter Horizont, 1 Schatten, 2 Sonne. */
async function routeTable(job) {
  const R = route;
  if (!R?.terrain) return;
  routeStatus(t('routeSun'));
  for (const id of ['route-sum', 'route-chart']) $(id).classList.add('stale'); // altes Ergebnis bis zum neuen abgedunkelt
  const r = routeRenderer(), n = R.pts.length, mid = R.pts[Math.floor(n / 2)];
  r.setTerrain(R.terrain, R.center); r.setGrid(R.grid); // der Renderer wird auch von «Sonnige Runde» benutzt
  setTZ(mid.lat, mid.lon);
  const date = $('date').value, t0 = dayStart(date), times = [], lit = [];
  // in Portionen rechnen und dazwischen dem Browser Zeit lassen: sonst hängt die Bedienung (v. a. auf dem iPhone)
  let last = performance.now();
  for (let m = 0; m < 1440; m += STEP_MIN) {
    const u = t0 + 60 * m, s = sunPositionGridGrad(u, R.center.E, R.center.N, R.proj);
    times.push(u);
    if (s.el < -1.5) { lit.push(new Uint8Array(n)); continue; }
    const mask = r.litMask(s.az, s.el, { rMax: R_MAX, grad: s.grad, eye: ROUTE_EYE });
    const row = new Uint8Array(n);
    for (let i = 0; i < n; i++) row[i] = s.el < -0.833 ? 0 : mask[i] ? 2 : 1;
    lit.push(row);
    if (performance.now() - last > 30) {
      routeStatus(`${t('routeSun')} ${Math.round(100 * m / 1440)} %`);
      await new Promise(res => setTimeout(res, 0));
      last = performance.now();
      if (job !== routeJob || route !== R) return; // inzwischen andere Route oder abgebrochen
    }
  }
  if (job !== routeJob || route !== R) return;
  R.table = { date, times, lit };
  routeStatus('');
  for (const id of ['route-sum', 'route-chart']) $(id).classList.remove('stale');
  routeUpdate();
}
/** Zeitplan und Zustände neu (schnell): bei Startzeit, Aktivität, Tempo, Nebel. */
function routeUpdate() {
  const R = route;
  if (!R?.table || !R.z) return;
  if (R.table.date !== $('date').value) { if (!R.tableBusy) { R.tableBusy = true; routeTable(routeJob).finally(() => { R.tableBusy = false; }); } return; }
  const act = $('act').value, A = ACTIVITIES[act];
  const v = Math.min(A.vMax, Math.max(A.vMin, +$('speed').value || A.v));
  const tl = timeline(R.pts, act, v, R.z);
  const [hh, mm] = ($('start').value || '09:00').split(':').map(Number);
  const start = dayStart($('date').value) + 60 * (hh * 60 + mm);
  const at = Array.from(tl, x => start + x);
  const fogAt = routeFogAt(R);
  R.st = routeStates(R.table.times, R.table.lit, at, fogAt);
  R.at = at;
  const mins = stateMinutes(R.st, at), dur = Math.round(tl[tl.length - 1] / 60);
  $('route-sum').innerHTML = t('routeSum', { km: (R.pts[R.pts.length - 1].d / 1000).toFixed(1), up: Math.round(R.up), down: Math.round(R.down), dur: fmtDur(dur), a: fmtTime(at[0]), b: fmtTime(at[at.length - 1]) })
    + '<br>' + [[2, 'rSun', '☀︎'], [1, 'rShade', '◐'], [3, 'rFog', '☁︎'], [0, 'rNight', '☾']].filter(([k]) => mins[k] > 0)
      .map(([k, key, sym]) => `<span style="color:${RC[k]}">${sym}</span> ${fmtDur(mins[k])} ${t(key)}`).join(' · ');
  $('route-legend').innerHTML = [[2, 'rSun'], [1, 'rShade'], [3, 'rFog'], [0, 'rNight']].filter(([k]) => R.st.includes(k))
    .map(([k, key]) => `<span class="sq" style="background:${RC[k]}"></span>${t(key)}`).join('') + `<span class="mut">&nbsp;· ${t('routeNote')}</span>`;
  mv.setRoute(routeFeatures(R.st));
  routeChart();
}
/** Nebel am Routenpunkt (Schweiz, Schalter an): Punkthöhe gegen Nebelobergrenze. */
function routeFogAt(R) {
  if (!fogWanted()) return null;
  fogRefresh();
  if (!fog.idx) return null;
  const g = fog.idx.grid;
  return (i, u) => {
    const hp = hourPair(fog.idx.hours, u);
    if (!hp) return null;
    const A = fog.fields[hp.i0], B = fog.fields[hp.i1];
    if (!A || !B) { fogLoadHour(hp.i0); fogLoadHour(hp.i1); return null; }
    const p = R.pts[i], fx = (p.lon - g.lon0) / g.d, fy = (g.lat0 - p.lat) / g.d;
    const top = mixTop(sampleTop(A, g.nx, g.ny, fx, fy), sampleTop(B, g.nx, g.ny, fx, fy), hp.f);
    return top > 0 && R.zObs[i] < top;
  };
}
function routeFeatures(st) {
  const P = route.pts, feats = [];
  if (!st) return { type: 'FeatureCollection', features: [{ type: 'Feature', properties: { c: '#d9822b' }, geometry: { type: 'LineString', coordinates: P.map(p => [p.lon, p.lat]) } }] };
  for (let i = 0; i < P.length - 1;) {
    let j = i; while (j < P.length - 1 && st[j] === st[i]) j++;
    feats.push({ type: 'Feature', properties: { c: RC[st[i]] }, geometry: { type: 'LineString', coordinates: P.slice(i, j + 1).map(p => [p.lon, p.lat]) } });
    i = j;
  }
  return { type: 'FeatureCollection', features: feats };
}
/** Höhenprofil über die Distanz, Fläche nach Zustand eingefärbt, Uhrzeiten oben. */
function routeChart() {
  const R = route, W = 640, H = 150, L = 34, B = 18, T = 16, Rr = 6, n = R.pts.length, dTot = R.pts[n - 1].d;
  let zmin = Math.min(...R.z), zmax = Math.max(...R.z);
  const pad = Math.max(20, (zmax - zmin) * 0.1); zmin -= pad; zmax += pad;
  const x = d => L + (d / dTot) * (W - L - Rr), y = z => H - B - (z - zmin) / (zmax - zmin) * (H - B - T);
  let bars = '';
  for (let i = 0; i < n - 1;) {
    let j = i; while (j < n - 1 && R.st[j] === R.st[i]) j++;
    let d = `M${x(R.pts[i].d).toFixed(1)},${y(zmin).toFixed(1)}`;
    for (let k = i; k <= j; k++) d += `L${x(R.pts[k].d).toFixed(1)},${y(R.z[k]).toFixed(1)}`;
    d += `L${x(R.pts[j].d).toFixed(1)},${y(zmin).toFixed(1)}Z`;
    bars += `<path d="${d}" fill="${RC[R.st[i]]}" opacity=".85"/>`;
    i = j;
  }
  let axes = '';
  const zs = [10, 20, 50, 100, 200, 500].find(s => (zmax - zmin) / s <= 5) ?? 1000;
  for (let z = Math.ceil(zmin / zs) * zs; z <= zmax; z += zs) axes += `<line x1="${L}" x2="${W - Rr}" y1="${y(z).toFixed(1)}" y2="${y(z).toFixed(1)}" stroke="#e6e6e0"/><text x="${L - 3}" y="${(y(z) + 3).toFixed(1)}" font-size="10" text-anchor="end" fill="#5d6a62">${z}</text>`;
  const ks = [1, 2, 5, 10, 20, 50].find(s => dTot / 1000 / s <= 8) ?? 100;
  for (let k = 0; k <= dTot / 1000; k += ks) axes += `<text x="${x(k * 1000).toFixed(1)}" y="${H - 4}" font-size="10" text-anchor="middle" fill="#5d6a62">${k} km</text>`;
  // Uhrzeiten oben: volle Stunden
  let ticks = '';
  for (let i = 1; i < n; i++) {
    const a = Math.floor(R.at[i - 1] / 3600), b = Math.floor(R.at[i] / 3600);
    if (b > a) { const xx = x(R.pts[i].d).toFixed(1); ticks += `<line x1="${xx}" x2="${xx}" y1="${T - 2}" y2="${H - B}" stroke="#3d4a42" stroke-opacity=".25"/><text x="${xx}" y="${T - 5}" font-size="10" text-anchor="middle" fill="#3d4a42">${fmtTime(b * 3600).slice(0, 2)}h</text>`; }
  }
  $('route-chart').innerHTML = axes + bars + `<path d="${R.z.reduce((s, z, i) => s + (i ? 'L' : 'M') + x(R.pts[i].d).toFixed(1) + ',' + y(z).toFixed(1), '')}" fill="none" stroke="#2b3530" stroke-width="1.2"/>` + ticks;
}
function startFromRange() {
  const m = +$('start-range').value;
  $('start').value = `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}
$('gpx').onchange = async () => { const f = $('gpx').files?.[0]; if (f) loadRoute(await f.text()); };
$('route-clear').onclick = clearRoute;
$('route-draw').onclick = startDraw;
$('route-suggest').onclick = startSuggest;
$('sg-go').onclick = runSuggest;
$('sg-take').onclick = sugTake;
$('sg-cancel').onclick = endSuggest;
for (const id of ['sg-dur', 'sg-start', 'sg-act']) $(id).onchange = () => { if (sug?.cands.length) sugMoveStart(sug.S.lat, sug.S.lon); };
$('route-gpx').onclick = exportGpx;
$('draw-undo').onclick = () => { sketch?.wps.pop(); drawUpdate(); };
$('draw-loop').onclick = () => { if (sketch?.wps.length >= 2) { sketch.wps.push({ ...sketch.wps[0] }); drawUpdate(); } };
$('draw-done').onclick = () => endDraw(true);
$('draw-cancel').onclick = () => endDraw(false);
$('act').onchange = () => {
  setActivity($('act').value); store.set('routeAct', $('act').value); store.set('routeSpeed', +$('speed').value);
  if (route?.src?.type === 'draw') { // Wegsuche hängt von der Aktivität ab: neu suchen
    const wps = route.src.wps; startDraw(); sketch.wps = wps.slice(); drawUpdate().then(() => { if (sketch?.legs.length === wps.length - 1) endDraw(true); });
  } else routeUpdate();
};
$('speed').onchange = () => { store.set('routeSpeed', +$('speed').value); routeUpdate(); };
$('start').onchange = () => {
  const [h, m] = ($('start').value || '09:00').split(':').map(Number); $('start-range').value = h * 60 + m;
  store.set('routeStart', $('start').value); routeUpdate();
};
$('start-range').oninput = () => { startFromRange(); routeUpdate(); };
$('start-range').onchange = () => store.set('routeStart', $('start').value);
setActivity(store.get('routeAct') ?? 'hike', true);
$('speed').value = store.get('routeSpeed') ?? ACTIVITIES[$('act').value].v;
if (store.get('routeStart')) { $('start').value = store.get('routeStart'); $('start').onchange(); }
{
  let txt = null, wps = null;
  try { txt = localStorage.getItem('routeGpx'); wps = JSON.parse(localStorage.getItem('routeDraw') || 'null'); } catch { }
  if (txt) loadRoute(txt, { fit: false });
  else if (wps?.length >= 2 && isCH()) { startDraw(); sketch.wps = wps; drawUpdate().then(() => endDraw(true)); }
}

function switchLang(l) {
  if (l === LANG) return;
  setLang(l); showLang();
  applyRegion(); // Quellenangabe, Knopf Ausschnitt
  if (pointTerrain) renderPoint(); else if (chartData) renderChart();
  if (area?.statusText && !hours) $('area-status').textContent = area.statusText();
  if (area) { hours = hours?.done ? hours : null; draw(); }
}
$('lang-de').onclick = () => switchLang('de');
$('lang-en').onclick = () => switchLang('en');
showLang();

// Zuletzt angetippten Punkt wiederherstellen (Karte steht schon an der letzten Stelle)
{
  const p0 = store.get('point');
  if (p0 && Number.isFinite(p0.lat) && Number.isFinite(p0.lon)) mv.ready.then(() => showPoint(p0.lat, p0.lon));
}

window.__app = { mv, setView: (lat, lon, z) => mv.setView(lat, lon, z), get area() { return area; }, get suns() { return suns; }, get point() { return pointTerrain; }, showPoint, computeArea, setRegion, shadeDebug: d => import('./buildings3d.js').then(m => m._shadeDebug(d)) };
