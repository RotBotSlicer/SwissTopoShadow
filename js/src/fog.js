// Nebelmeer: Obergrenze des Nebels je Stunde (aufbereitet aus ICON-CH1 von MeteoSchweiz, siehe python/schatten/fog.py).
// Daten: fog/index.json + PNG je Stunde auf einem Lon/Lat-Gitter, R·256+G = Obergrenze m ü. M. (0 = kein Nebel).
// Hier: Werte lesen, zeitlich und räumlich interpolieren und auf das Gitter einer Kartenebene übertragen.

/** PNG-Pixel (RGBA) → Obergrenzen als Float32Array (Zeile 0 = Norden). */
export function decodeFog(rgba, w, h) {
  const out = new Float32Array(w * h);
  for (let i = 0; i < w * h; i++) out[i] = rgba[4 * i] * 256 + rgba[4 * i + 1];
  return out;
}

/** Bilinear, aber nur über Zellen mit Nebel: am Rand wird die Obergrenze nicht zu 0 hin verwässert.
 *  Liefert 0, wenn weniger als die Hälfte des Gewichts auf Nebelzellen liegt. */
export function sampleTop(top, w, h, fx, fy) {
  const x = fx - 0.5, y = fy - 0.5;
  const x0 = Math.floor(x), y0 = Math.floor(y), ax = x - x0, ay = y - y0;
  let s = 0, wt = 0;
  for (const [dx, dy, k] of [[0, 0, (1 - ax) * (1 - ay)], [1, 0, ax * (1 - ay)], [0, 1, (1 - ax) * ay], [1, 1, ax * ay]]) {
    const c = x0 + dx, r = y0 + dy;
    if (c < 0 || r < 0 || c >= w || r >= h) continue;
    const v = top[r * w + c];
    if (v > 0) { s += v * k; wt += k; }
  }
  return wt >= 0.5 ? s / wt : 0;
}

/** Zeitlich: zwischen zwei Stunden mischen; wo nur eine Stunde Nebel hat, gilt die nähere. */
export function mixTop(a, b, f) {
  if (a > 0 && b > 0) return a + (b - a) * f;
  return f < 0.5 ? a : b;
}

/** Stunden um den Zeitpunkt u: {i0, i1, f} oder null ausserhalb der Prognose. */
export function hourPair(hours, u) {
  if (!hours.length || u < hours[0].t || u > hours[hours.length - 1].t) return null;
  let i = 0;
  while (i < hours.length - 2 && hours[i + 1].t <= u) i++;
  const j = Math.min(i + 1, hours.length - 1), dt = hours[j].t - hours[i].t;
  return { i0: i, i1: j, f: dt > 0 ? (u - hours[i].t) / dt : 0 };
}

/** Gitter für eine Kartenebene vorbereiten: Lage jeder Zelle im Nebelgitter (einmal pro Ausschnitt).
 *  bbox: [E0, N0, E1, N1] im Projektionssystem, toLatLon: (E, N) → {lat, lon}, n: Zellen der längeren Seite. */
export function fogLayout(bbox, toLatLon, g, n = 128) {
  const [E0, N0, E1, N1] = bbox, res = Math.max(E1 - E0, N1 - N0) / n;
  const w = Math.max(2, Math.ceil((E1 - E0) / res) + 1), h = Math.max(2, Math.ceil((N1 - N0) / res) + 1);
  const fx = new Float32Array(w * h), fy = new Float32Array(w * h);
  for (let r = 0; r < h; r++) for (let c = 0; c < w; c++) {
    const { lat, lon } = toLatLon(E0 + c * res, N1 - r * res); // Zellmitte = Knoten, Zeile 0 = Norden
    fx[r * w + c] = (lon - g.lon0) / g.d; fy[r * w + c] = (g.lat0 - lat) / g.d;
  }
  // Knoten bei E0 + c·res: als Pixelraster mit Ursprung eine halbe Zelle davor
  return { x0: E0 - res / 2, y0: N1 + res / 2, res, w, h, fx, fy };
}

/** Obergrenze je Zelle der Ebene für Zeitpunkt u. fields[i] = Float32Array oder null (noch nicht geladen). */
export function fogGrid(layout, idx, fields, u) {
  const hp = hourPair(idx.hours, u);
  if (!hp) return null;
  const A = fields[hp.i0], B = fields[hp.i1];
  if (!A || !B) return null;
  const gw = idx.grid.nx, gh = idx.grid.ny;
  const out = new Float32Array(layout.w * layout.h);
  let any = false;
  for (let i = 0; i < out.length; i++) {
    const a = sampleTop(A, gw, gh, layout.fx[i], layout.fy[i]), b = sampleTop(B, gw, gh, layout.fx[i], layout.fy[i]);
    const v = mixTop(a, b, hp.f);
    out[i] = v; if (v > 0) any = true;
  }
  return { x0: layout.x0, y0: layout.y0, res: layout.res, w: layout.w, h: layout.h, top: out, any };
}
