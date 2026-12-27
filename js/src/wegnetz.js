// Wegsuche im Browser auf dem Wegnetz von swissTLM3D (Kacheln aus python/schatten/wegnetz.py).
// Koordinaten: LV95 in Metern. Knoten = Endpunkte der Wegstücke (auf 0.25 m genau, über Kacheln hinweg gleich).

export const TILE = 5000, Q = 4;
// Klassen wie in wegnetz.py
export const CLS = { s10: 0, s8: 1, s6: 2, s4: 3, s3: 4, w2: 5, w1: 6, frag: 7, spur: 8, verb: 9, platz: 10, zufahrt: 11, klettersteig: 12 };
const F_WW = 3, F_NATUR = 4, F_TREPPE = 8, F_TUNNEL = 16, F_GESPERRT = 32;

/** Kachel (ArrayBuffer) → [{cls, flags, pts: Float64Array [E0,N0,E1,N1,…] in m}] */
export function decodeTile(buf) {
  const dv = new DataView(buf);
  if (dv.getUint32(0, true) !== 0x31474557) throw new Error('keine Wegnetz-Kachel'); // 'WEG1'
  const ne = dv.getUint32(4, true);
  let off = 12 + 4 * ne;
  const out = new Array(ne);
  for (let i = 0; i < ne; i++) {
    const m = 12 + 4 * i, cls = dv.getUint8(m), flags = dv.getUint8(m + 1), n = dv.getUint16(m + 2, true);
    const pts = new Float64Array(2 * n);
    let x = dv.getInt32(off, true), y = dv.getInt32(off + 4, true);
    off += 8;
    pts[0] = x / Q; pts[1] = y / Q;
    for (let k = 1; k < n; k++) {
      x += dv.getInt16(off, true); y += dv.getInt16(off + 2, true); off += 4;
      pts[2 * k] = x / Q; pts[2 * k + 1] = y / Q;
    }
    out[i] = { cls, flags, pts };
  }
  return out;
}

export const tileOf = (E, N) => [Math.floor(E / TILE), Math.floor(N / TILE)];

/** Kostenfaktor je Meter (Infinity = nicht benutzen) nach Aktivität. Bevorzugt Wanderwege, meidet grosse Strassen. */
export function costFactor(e, act, opts = {}) {
  const ww = e.flags & F_WW, natur = e.flags & F_NATUR, treppe = e.flags & F_TREPPE;
  if (e.flags & F_GESPERRT || e.cls === CLS.klettersteig) return Infinity;
  if (act === 'bike') {
    if (ww >= 2 || treppe) return Infinity;           // Berg-/Alpinwanderwege und Treppen nicht mit dem Velo
    const base = [1.8, 1.5, 1.2, 1.0, 1.0, 1.5, 3, 5, 6, 1.2, 1.5, 1.3][e.cls] ?? 2;
    return base * (natur ? 1.25 : 1) * (e.flags & F_TUNNEL ? 1.5 : 1);
  }
  // Wandern / Spazieren / Langlauf (ohne Loipen-Daten): Wege und Wanderwege bevorzugt
  if (ww === 3 && !opts.alpine) return Infinity;      // Alpinwanderwege nur auf Wunsch
  if (ww === 2 && opts.noMountain) return Infinity;
  const base = [2.5, 2.2, 1.6, 1.15, 1.0, 1.0, 1.0, 1.3, 1.6, 1.1, 1.0, 1.2][e.cls] ?? 1.5;
  return base * (ww ? 0.8 : 1) * (natur ? 0.95 : 1) * (e.flags & F_TUNNEL ? 1.5 : 1) * (act === 'xc' && treppe ? 20 : 1);
}

/** Wegnetz aus geladenen Kacheln: Knoten, Kanten, nächste Stelle, A*. */
export class Graph {
  constructor() { this.nodeId = new Map(); this.nx = []; this.ny = []; this.adj = []; this.edges = []; this.tiles = new Set(); }
  _node(x, y) {
    const k = `${Math.round(x * Q)},${Math.round(y * Q)}`;
    let id = this.nodeId.get(k);
    if (id === undefined) { id = this.nx.length; this.nodeId.set(k, id); this.nx.push(x); this.ny.push(y); this.adj.push([]); }
    return id;
  }
  addTile(key, edges) {
    if (this.tiles.has(key)) return;
    this.tiles.add(key);
    for (const e of edges) {
      const p = e.pts, n = p.length / 2;
      if (n < 2) continue;
      let len = 0;
      for (let k = 1; k < n; k++) len += Math.hypot(p[2 * k] - p[2 * k - 2], p[2 * k + 1] - p[2 * k - 1]);
      const a = this._node(p[0], p[1]), b = this._node(p[2 * n - 2], p[2 * n - 1]);
      const id = this.edges.length;
      this.edges.push({ ...e, a, b, len });
      this.adj[a].push(id); this.adj[b].push(id);
    }
  }
  /** Nächste Stelle auf einem benutzbaren Wegstück: {edge, seg, t, E, N, d, along} */
  nearest(E, N, act, opts) {
    let best = null;
    for (let id = 0; id < this.edges.length; id++) {
      const e = this.edges[id];
      if (!isFinite(costFactor(e, act, opts))) continue;
      const p = e.pts;
      let along = 0;
      for (let k = 0; k < p.length / 2 - 1; k++) {
        const x0 = p[2 * k], y0 = p[2 * k + 1], dx = p[2 * k + 2] - x0, dy = p[2 * k + 3] - y0, L2 = dx * dx + dy * dy;
        const t = L2 > 0 ? Math.max(0, Math.min(1, ((E - x0) * dx + (N - y0) * dy) / L2)) : 0;
        const x = x0 + t * dx, y = y0 + t * dy, d = Math.hypot(E - x, N - y);
        if (!best || d < best.d) best = { edge: id, seg: k, t, E: x, N: y, d, along: along + t * Math.sqrt(L2) };
        along += Math.sqrt(L2);
      }
    }
    return best;
  }
  /** Weg zwischen zwei Stellen (aus nearest): {coords: [[E,N],…], len, ww} oder null.
   *  opts.mult(edgeId) ≥ 1: zusätzlicher Kostenfaktor (die Schätzung von A* bleibt gültig). */
  route(s, g, act, opts = {}) {
    const E = this.edges;
    if (s.edge === g.edge) { // gleiches Wegstück: direkt dazwischen
      const c = slice(E[s.edge].pts, s, g);
      return { coords: c, len: pathLen(c), ww: E[s.edge].flags & F_WW ? pathLen(c) : 0 };
    }
    const mul = opts.mult ?? (() => 1); // zusätzlicher Faktor je Wegstück (≥ 1), z. B. Aufschlag für Schatten
    const es = E[s.edge], eg = E[g.edge], fs = costFactor(es, act, opts) * mul(s.edge), fg = costFactor(eg, act, opts) * mul(g.edge);
    const n = this.nx.length, dist = new Float64Array(n).fill(Infinity), prev = new Int32Array(n).fill(-1), prevEdge = new Int32Array(n).fill(-1);
    const minF = act === 'bike' ? 1.0 : 0.76, h = v => Math.hypot(this.nx[v] - g.E, this.ny[v] - g.N) * minF;
    const heap = new Heap();
    // Start: von der Stelle s zu beiden Enden ihres Wegstücks
    dist[es.a] = Math.min(dist[es.a], s.along * fs); heap.push(es.a, dist[es.a] + h(es.a));
    dist[es.b] = Math.min(dist[es.b], (es.len - s.along) * fs); heap.push(es.b, dist[es.b] + h(es.b));
    const goalA = g.along * fg, goalB = (eg.len - g.along) * fg;
    let bestCost = Infinity, bestEnd = -1;
    while (heap.size) {
      const [v, f] = heap.pop();
      if (f >= bestCost) break;
      if (f - h(v) > dist[v] + 1e-9) continue;
      if (v === eg.a && dist[v] + goalA < bestCost) { bestCost = dist[v] + goalA; bestEnd = v; }
      if (v === eg.b && dist[v] + goalB < bestCost) { bestCost = dist[v] + goalB; bestEnd = v; }
      for (const id of this.adj[v]) {
        const e = E[id], cf = costFactor(e, act, opts) * mul(id);
        if (!isFinite(cf)) continue;
        const w = e.a === v ? e.b : e.a, nd = dist[v] + e.len * cf;
        if (nd < dist[w]) { dist[w] = nd; prev[w] = v; prevEdge[w] = id; heap.push(w, nd + h(w)); }
      }
    }
    if (bestEnd < 0) return null;
    // zusammensetzen: Stelle s → erster Knoten → … → bestEnd → Stelle g
    const chain = [];
    for (let v = bestEnd; prevEdge[v] >= 0; v = prev[v]) chain.push([prevEdge[v], v]);
    chain.reverse();
    const first = chain.length ? (E[chain[0][0]].a === chain[0][1] ? E[chain[0][0]].b : E[chain[0][0]].a) : bestEnd;
    let coords = slice(es.pts, s, first === es.a ? { seg: 0, t: 0, E: this.nx[es.a], N: this.ny[es.a] } : { seg: es.pts.length / 2 - 2, t: 1, E: this.nx[es.b], N: this.ny[es.b] });
    let ww = es.flags & F_WW ? pathLen(coords) : 0;
    for (const [id, to] of chain) {
      const e = E[id], c = edgeCoords(e.pts, e.b === to);
      coords = coords.concat(c.slice(1));
      if (e.flags & F_WW) ww += e.len;
    }
    const tail = slice(eg.pts, bestEnd === eg.a ? { seg: 0, t: 0, E: this.nx[eg.a], N: this.ny[eg.a] } : { seg: eg.pts.length / 2 - 2, t: 1, E: this.nx[eg.b], N: this.ny[eg.b] }, g);
    if (eg.flags & F_WW) ww += pathLen(tail);
    coords = coords.concat(tail.slice(1));
    return { coords, len: pathLen(coords), ww };
  }
}

function edgeCoords(p, forward) {
  const c = [];
  for (let k = 0; k < p.length / 2; k++) c.push([p[2 * k], p[2 * k + 1]]);
  return forward ? c : c.reverse();
}
/** Teil eines Wegstücks zwischen zwei Stellen {seg, t, E, N} (Richtung von a nach b). */
function slice(p, a, b) {
  const fwd = a.seg < b.seg || (a.seg === b.seg && a.t <= b.t);
  const [u, v] = fwd ? [a, b] : [b, a];
  const c = [[u.E, u.N]];
  for (let k = u.seg + 1; k <= v.seg; k++) c.push([p[2 * k], p[2 * k + 1]]);
  c.push([v.E, v.N]);
  const out = c.filter((q, i) => i === 0 || q[0] !== c[i - 1][0] || q[1] !== c[i - 1][1]);
  return fwd ? out : out.reverse();
}
function pathLen(c) { let s = 0; for (let i = 1; i < c.length; i++) s += Math.hypot(c[i][0] - c[i - 1][0], c[i][1] - c[i - 1][1]); return s; }

class Heap {
  constructor() { this.v = []; this.k = []; }
  get size() { return this.v.length; }
  push(v, k) {
    const a = this.v, b = this.k; let i = a.length; a.push(v); b.push(k);
    while (i > 0) { const p = (i - 1) >> 1; if (b[p] <= k) break; a[i] = a[p]; b[i] = b[p]; i = p; }
    a[i] = v; b[i] = k;
  }
  pop() {
    const a = this.v, b = this.k, top = [a[0], b[0]], lv = a.pop(), lk = b.pop();
    if (a.length) {
      let i = 0;
      for (;;) {
        let c = 2 * i + 1; if (c >= a.length) break;
        if (c + 1 < a.length && b[c + 1] < b[c]) c++;
        if (b[c] >= lk) break;
        a[i] = a[c]; b[i] = b[c]; i = c;
      }
      a[i] = lv; b[i] = lk;
    }
    return top;
  }
}

/** Kacheln (Schlüssel "tx_ty") für ein Rechteck um mehrere Punkte mit Rand margin (m). */
export function tilesAround(points, margin) {
  let e0 = Infinity, n0 = Infinity, e1 = -Infinity, n1 = -Infinity;
  for (const [E, N] of points) { e0 = Math.min(e0, E); e1 = Math.max(e1, E); n0 = Math.min(n0, N); n1 = Math.max(n1, N); }
  const [ta, tb] = tileOf(e0 - margin, n0 - margin), [tc, td] = tileOf(e1 + margin, n1 + margin), out = [];
  for (let x = ta; x <= tc; x++) for (let y = tb; y <= td; y++) out.push(`${x}_${y}`);
  return out;
}
