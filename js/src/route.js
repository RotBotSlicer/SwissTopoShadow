// Route aus GPX: einlesen, gleichmässig abtasten, Höhen glätten, Gehzeit/Fahrzeit nach Aktivität und Steigung.
// Reine Rechnung (ohne Browser), getestet in test/route.test.mjs. Sonne/Schatten entlang der Route: app.js.

const R_EARTH = 6371000, D = Math.PI / 180, G = 9.81, RHO = 1.2;

/** Aktivitäten: v = vorgeschlagene Geschwindigkeit in der Ebene (km/h). Steigung:
 *  Wandern nach DIN 33466 (4 km/h, 300 Hm/h auf, 500 Hm/h ab; Zeit = grösserer + halber kleinerer Anteil,
 *  alles mit der gewählten Geschwindigkeit skaliert); Velo und Langlauf nach Leistung
 *  (Roll-/Gleitreibung, Luftwiderstand, Hangabtrieb), bergauf etwas mehr Leistung als in der Ebene. */
export const ACTIVITIES = {
  hike: { v: 4, vMin: 1, vMax: 8, model: 'din', up: 300, down: 500 },
  bike: { v: 18, vMin: 5, vMax: 40, model: 'power', m: 90, cr: 0.008, cda: 0.6, climb: 1.8, vCap: 40 },
  xc: { v: 10, vMin: 3, vMax: 25, model: 'power', m: 75, cr: 0.035, cda: 0.5, climb: 1.4, vCap: 30 },
};

/** GPX-Text → [{lat, lon, ele|null, time|null (s)}]. Spuren (trkpt), sonst Route (rtept). */
export function parseGpx(text) {
  const pick = tag => {
    const out = [], re = new RegExp(`<(?:\\w+:)?${tag}\\b([^>]*?)(?:/>|>([\\s\\S]*?)</(?:\\w+:)?${tag}>)`, 'g');
    let m;
    while ((m = re.exec(text))) {
      const attr = m[1], body = m[2] ?? '';
      const lat = +(/\blat\s*=\s*["']([^"']+)["']/.exec(attr)?.[1]), lon = +(/\blon\s*=\s*["']([^"']+)["']/.exec(attr)?.[1]);
      if (!isFinite(lat) || !isFinite(lon)) continue;
      const ele = /<(?:\w+:)?ele>\s*([^<]+?)\s*</.exec(body)?.[1], time = /<(?:\w+:)?time>\s*([^<]+?)\s*</.exec(body)?.[1];
      const ts = time ? Date.parse(time) / 1000 : NaN;
      out.push({ lat, lon, ele: ele != null && isFinite(+ele) ? +ele : null, time: isFinite(ts) ? ts : null });
    }
    return out;
  };
  let pts = pick('trkpt');
  if (pts.length < 2) pts = pick('rtept');
  if (pts.length < 2) throw new Error('keine Route in der GPX-Datei');
  const name = /<(?:\w+:)?name>\s*(?:<!\[CDATA\[)?([^<\]]+)/.exec(text)?.[1]?.trim() ?? '';
  return { name, points: pts };
}

export function haversine(a, b) {
  const dLat = (b.lat - a.lat) * D, dLon = (b.lon - a.lon) * D;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * D) * Math.cos(b.lat * D) * Math.sin(dLon / 2) ** 2;
  return 2 * R_EARTH * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Gleichmässig alle step Meter abtasten (lineare Interpolation, auch Höhe und GPX-Zeit). */
export function resample(points, step = 25) {
  const cum = [0];
  for (let i = 1; i < points.length; i++) cum.push(cum[i - 1] + haversine(points[i - 1], points[i]));
  const total = cum[cum.length - 1], n = Math.max(2, Math.round(total / step) + 1);
  const out = [];
  let j = 0;
  for (let k = 0; k < n; k++) {
    const d = (total * k) / (n - 1);
    while (j < points.length - 2 && cum[j + 1] < d) j++;
    const a = points[j], b = points[j + 1], seg = cum[j + 1] - cum[j], f = seg > 0 ? (d - cum[j]) / seg : 0;
    const L = (x, y) => (x == null || y == null ? (f < 0.5 ? x : y) : x + (y - x) * f);
    out.push({ lat: L(a.lat, b.lat), lon: L(a.lon, b.lon), d, ele: L(a.ele, b.ele), time: L(a.time, b.time) });
  }
  return out;
}

/** Höhen über ±halfM Meter mitteln (GPX-/Modellhöhen rauschen; sonst wird jede Stufe zur Steigung). */
export function smoothEle(z, step, halfM = 50) {
  const k = Math.max(0, Math.round(halfM / step)), out = new Float64Array(z.length);
  for (let i = 0; i < z.length; i++) {
    let s = 0, n = 0;
    for (let j = Math.max(0, i - k); j <= Math.min(z.length - 1, i + k); j++) { s += z[j]; n++; }
    out[i] = s / n;
  }
  return out;
}

/** Geschwindigkeit (km/h) bei Steigung g (Höhe/Strecke, + bergauf) für Aktivität act mit vFlat (km/h) in der Ebene. */
export function speedAt(act, vFlat, g) {
  const a = ACTIVITIES[act];
  if (a.model === 'din') { // Zeit für 1 km Strecke mit Steigung g, Raten skaliert mit vFlat/4 km/h
    const k = vFlat / 4, th = 1 / vFlat, dh = Math.abs(g) * 1000;
    const tv = g >= 0 ? dh / (a.up * k) : dh / (a.down * k);
    return 1 / (Math.max(th, tv) + Math.min(th, tv) / 2);
  }
  const v0 = vFlat / 3.6, cos = 1 / Math.sqrt(1 + g * g), sin = g * cos;
  const p0 = a.cr * a.m * G * v0 + 0.5 * RHO * a.cda * v0 ** 3;
  const p = p0 * (1 + (a.climb - 1) * Math.min(1, Math.max(0, g / 0.05)));
  const h = v => (a.cr * cos + sin) * a.m * G * v + 0.5 * RHO * a.cda * v ** 3 - p;
  const cap = Math.max(a.vCap, vFlat) / 3.6;
  if (h(cap) <= 0) return cap * 3.6; // steil bergab: Höchsttempo (bremsen)
  let lo = 0.01, hi = cap;
  for (let i = 0; i < 60; i++) { const m = (lo + hi) / 2; if (h(m) < 0) lo = m; else hi = m; }
  return Math.max(0.5, ((lo + hi) / 2) * 3.6);
}

/** Zeitplan: zu jedem Punkt Sekunden ab Start. pts mit d und z (geglättet), Schrittweite step. */
export function timeline(pts, act, vFlat, z) {
  const t = new Float64Array(pts.length);
  for (let i = 1; i < pts.length; i++) {
    const ds = pts[i].d - pts[i - 1].d;
    const g = ds > 0 ? (z[i] - z[i - 1]) / ds : 0;
    t[i] = t[i - 1] + ds / (speedAt(act, vFlat, g) / 3.6);
  }
  return t;
}

/** Auf- und Abstieg (m) aus geglätteten Höhen. */
export function climb(z) {
  let up = 0, down = 0;
  for (let i = 1; i < z.length; i++) { const d = z[i] - z[i - 1]; if (d > 0) up += d; else down -= d; }
  return { up, down };
}

/** Zustand je Punkt aus der Sonnentabelle: lit[k] = Uint8Array je Zeitschritt k (Punkte), times[k] in s.
 *  fogAt(i, u) → true/false/null. Rückgabe 0 Nacht/Sonne unter Horizont, 1 Schatten, 2 Sonne, 3 Nebel. */
export function routeStates(times, lit, at, fogAt = null) {
  const n = at.length, st = new Uint8Array(n), dt = times.length > 1 ? times[1] - times[0] : 300;
  for (let i = 0; i < n; i++) {
    const k = Math.round((at[i] - times[0]) / dt);
    if (k < 0 || k >= times.length) { st[i] = 0; continue; }
    if (fogAt && fogAt(i, at[i]) === true) { st[i] = 3; continue; }
    st[i] = lit[k][i] === 2 ? 2 : lit[k][i] === 1 ? 1 : 0;
  }
  return st;
}

/** Minuten je Zustand entlang der Route (Zeit zwischen den Punkten dem Zustand des Anfangspunkts zugeschlagen). */
export function stateMinutes(st, at) {
  const m = [0, 0, 0, 0];
  for (let i = 0; i < st.length - 1; i++) m[st[i]] += (at[i + 1] - at[i]) / 60;
  return m.map(Math.round);
}
