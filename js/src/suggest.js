// Sonnige Runde vorschlagen: reine Bausteine (getestet in test/suggest.test.mjs). Ablauf in app.js:
// 1) Wege im Ausschnitt alle ~50 m abtasten (sampleEdges), Sonne je Abtastpunkt und 5-min-Schritt auf der Grafikkarte;
// 2) Kandidaten-Runden: Start + 2 Zwischenpunkte in verschiedenen Richtungen/Grössen (loopWaypoints),
//    Wegsuche mit Aufschlag für schattige Wege (edgeSunFraction), exakte Bewertung mit Zeitplan;
// 3) die besten, deutlich verschiedenen Runden (pickDistinct). Koordinaten: LV95 in Metern.

/** Wegstücke abtasten: je Stück mindestens ein Punkt (Mitte), sonst alle ~step Meter.
 *  Rückgabe {E, N: Float64Array, edge: Int32Array} */
export function sampleEdges(edges, ids, step = 50) {
  const E = [], N = [], edge = [];
  for (const id of ids) {
    const p = edges[id].pts, n = p.length / 2;
    let len = 0;
    const seg = [];
    for (let k = 1; k < n; k++) { const l = Math.hypot(p[2 * k] - p[2 * k - 2], p[2 * k + 1] - p[2 * k - 1]); seg.push(l); len += l; }
    const cnt = Math.max(1, Math.round(len / step));
    for (let j = 0; j < cnt; j++) {
      let d = ((j + 0.5) / cnt) * len, k = 0;
      while (k < seg.length - 1 && d > seg[k]) { d -= seg[k]; k++; }
      const f = seg[k] > 0 ? Math.min(1, d / seg[k]) : 0;
      E.push(p[2 * k] + f * (p[2 * k + 2] - p[2 * k])); N.push(p[2 * k + 1] + f * (p[2 * k + 3] - p[2 * k + 1])); edge.push(id);
    }
  }
  return { E: Float64Array.from(E), N: Float64Array.from(N), edge: Int32Array.from(edge) };
}

/** Rasterindex für «nächster Abtastpunkt». */
export class PointIndex {
  constructor(E, N, cell = 40) {
    this.E = E; this.N = N; this.cell = cell; this.map = new Map();
    for (let i = 0; i < E.length; i++) {
      const k = this._key(Math.floor(E[i] / cell), Math.floor(N[i] / cell));
      let a = this.map.get(k); if (!a) this.map.set(k, a = []); a.push(i);
    }
  }
  _key(x, y) { return x * 100003 + y; }
  /** Index des nächsten Punkts innerhalb maxD, sonst -1. */
  nearest(x, y, maxD = 80) {
    const c = this.cell, cx = Math.floor(x / c), cy = Math.floor(y / c), r = Math.ceil(maxD / c);
    let best = -1, bd = maxD;
    for (let dx = -r; dx <= r; dx++) for (let dy = -r; dy <= r; dy++) {
      const a = this.map.get(this._key(cx + dx, cy + dy));
      if (a) for (const i of a) { const d = Math.hypot(this.E[i] - x, this.N[i] - y); if (d < bd) { bd = d; best = i; } }
    }
    return best;
  }
}

/** Sonnenanteil je Wegstück im Zeitfenster [k0, k1] (Indizes der 5-min-Schritte); lit[k][i]: 2 = Sonne. */
export function edgeSunFraction(nEdges, sampEdge, lit, k0, k1) {
  const sun = new Float32Array(nEdges), cnt = new Float32Array(nEdges);
  for (let k = Math.max(0, k0); k <= Math.min(lit.length - 1, k1); k++) {
    const row = lit[k];
    for (let i = 0; i < sampEdge.length; i++) { cnt[sampEdge[i]]++; if (row[i] === 2) sun[sampEdge[i]]++; }
  }
  for (let e = 0; e < nEdges; e++) sun[e] = cnt[e] ? sun[e] / cnt[e] : 0;
  return sun;
}

/** Zwei Zwischenpunkte für eine Runde ab Start S in Richtung theta (rad, 0 = Nord, im Uhrzeigersinn):
 *  gleichschenkliges Dreieck mit Öffnungswinkel 2·alpha und Umfang ≈ length (Luftlinie). */
export function loopWaypoints(S, length, theta, alpha = Math.PI / 6) {
  const r = length / (2 * (1 + Math.sin(alpha)));
  const P = a => [S[0] + r * Math.sin(a), S[1] + r * Math.cos(a)];
  return [P(theta - alpha), P(theta + alpha)];
}

/** Anteil der Strecke, die doppelt begangen wird (hin und zurück auf demselben Weg). */
export function overlapFraction(coords, cell = 8) {
  const seen = new Map(); // Zelle → Nummer des letzten Abtastpunkts dort
  let total = 0, twice = 0, idx = 0;
  for (let i = 1; i < coords.length; i++) {
    const [x0, y0] = coords[i - 1], [x1, y1] = coords[i], l = Math.hypot(x1 - x0, y1 - y0);
    const n = Math.max(1, Math.round(l / cell));
    for (let k = 0; k < n; k++) {
      const f = (k + 0.5) / n, key = `${Math.round((x0 + f * (x1 - x0)) / cell)},${Math.round((y0 + f * (y1 - y0)) / cell)}`;
      const last = seen.get(key);
      if (last !== undefined && idx - last > 4) twice += l / n; // nur echte Rückkehr, nicht der eigene Nachbarpunkt
      seen.set(key, idx++);
      total += l / n;
    }
  }
  return total ? twice / total : 0;
}

/** Punktzahl einer Runde: Sonnenminuten, abzüglich Abweichung von der Wunschdauer und doppelter Strecke. */
export function score(c, targetMin) {
  return c.sun - 0.6 * Math.abs(c.dur - targetMin) - 60 * Math.max(0, c.overlap - 0.1) - (c.ok ? 0 : 1000);
}

/** Die besten n Runden, die sich deutlich unterscheiden (Richtung mind. minDeg auseinander). */
export function pickDistinct(cands, n = 3, minDeg = 60) {
  const out = [];
  for (const c of [...cands].sort((a, b) => b.score - a.score)) {
    if (out.every(o => angDiff(o.theta, c.theta) >= minDeg * Math.PI / 180)) out.push(c);
    if (out.length >= n) break;
  }
  return out;
}
const angDiff = (a, b) => { const d = Math.abs(a - b) % (2 * Math.PI); return Math.min(d, 2 * Math.PI - d); };

/** Wegpunkte für den Zeichenmodus aus einer Runde: Start, Punkte etwa alle every Meter, Ziel = Start. */
export function waypointsAlong(coords, every) {
  return splitAlong(coords, every).map(i => coords[i]);
}
/** Indizes der Wegpunkte (Start, etwa alle every Meter, Ziel) in coords. */
export function splitAlong(coords, every) {
  const out = [0];
  let acc = 0;
  for (let i = 1; i < coords.length; i++) {
    acc += Math.hypot(coords[i][0] - coords[i - 1][0], coords[i][1] - coords[i - 1][1]);
    if (acc >= every && i < coords.length - 1) { out.push(i); acc = 0; }
  }
  out.push(coords.length - 1);
  return out;
}
