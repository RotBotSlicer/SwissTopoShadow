import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { decodeTile, Graph, costFactor, tilesAround, CLS } from '../src/wegnetz.js';

// Kachel wie python/schatten/wegnetz.py encode_tile
function encode(edges) {
  const np = edges.reduce((s, e) => s + e.pts.length, 0);
  const buf = new ArrayBuffer(12 + 4 * edges.length + edges.reduce((s, e) => s + 8 + 4 * (e.pts.length - 1), 0));
  const dv = new DataView(buf);
  dv.setUint32(0, 0x31474557, true); dv.setUint32(4, edges.length, true); dv.setUint32(8, np, true);
  let off = 12 + 4 * edges.length;
  edges.forEach((e, i) => {
    dv.setUint8(12 + 4 * i, e.cls); dv.setUint8(13 + 4 * i, e.flags); dv.setUint16(14 + 4 * i, e.pts.length, true);
    const q = e.pts.map(([x, y]) => [Math.round(x * 4), Math.round(y * 4)]);
    dv.setInt32(off, q[0][0], true); dv.setInt32(off + 4, q[0][1], true); off += 8;
    for (let k = 1; k < q.length; k++) { dv.setInt16(off, q[k][0] - q[k - 1][0], true); dv.setInt16(off + 2, q[k][1] - q[k - 1][1], true); off += 4; }
  });
  return buf;
}
const O = [2600000, 1200000], P = (x, y) => [O[0] + x, O[1] + y];
// Quadrat: unten Hauptstrasse (direkt), oben Umweg über Wanderweg; rechts/links Verbindungen
const sq = [
  { cls: CLS.s10, flags: 0, pts: [P(0, 0), P(500, 0), P(1000, 0)] },      // Hauptstrasse direkt
  { cls: CLS.w2, flags: 1, pts: [P(0, 0), P(0, 200)] },                   // Wanderweg hoch
  { cls: CLS.w2, flags: 1, pts: [P(0, 200), P(1000, 200)] },              // Wanderweg oben
  { cls: CLS.w2, flags: 1, pts: [P(1000, 200), P(1000, 0)] },
  { cls: CLS.w1, flags: 32, pts: [P(500, 0), P(500, -300)] },             // gesperrt
];

test('Kachel lesen', () => {
  const e = decodeTile(encode(sq));
  assert.equal(e.length, 5);
  assert.deepEqual([...e[0].pts], [...P(0, 0), ...P(500, 0), ...P(1000, 0)]);
  assert.equal(e[4].flags, 32);
});

test('Wandern: lieber Wanderweg als Hauptstrasse, Velo: Strasse; Gesperrtes nie', () => {
  const g = new Graph(); g.addTile('t', decodeTile(encode(sq)));
  const s = g.nearest(...P(-5, 3), 'hike'), z = g.nearest(...P(1003, 2), 'hike');
  const hike = g.route(s, z, 'hike');
  assert.ok(hike.len > 1300 && hike.ww > 1300, `Wandern ${hike.len}`);
  const sb = g.nearest(...P(-5, 3), 'bike'), zb = g.nearest(...P(1003, 2), 'bike');
  const bike = g.route(sb, zb, 'bike');
  assert.ok(Math.abs(bike.len - 1000) < 10, `Velo ${bike.len}`);
  assert.ok(!isFinite(costFactor({ cls: CLS.w1, flags: 32 }, 'hike')));
  const bad = g.nearest(...P(500, -290), 'hike');            // gesperrtes Stück wird nicht gewählt
  assert.ok(bad.edge !== 4 && bad.d > 200);
});

test('Start und Ziel auf demselben Wegstück, Mitte eines Stücks', () => {
  const g = new Graph(); g.addTile('t', decodeTile(encode(sq)));
  const a = g.nearest(...P(200, 205), 'hike'), b = g.nearest(...P(700, 195), 'hike');
  const r = g.route(a, b, 'hike');
  assert.ok(Math.abs(r.len - 500) < 1e-6);
  assert.deepEqual(r.coords[0], P(200, 200));
  const back = g.route(b, a, 'hike');
  assert.deepEqual(back.coords[0], P(700, 200));
});

test('Kacheln um Punkte', () => {
  assert.deepEqual(tilesAround([[2601000, 1201000]], 500), ['520_240']);
  assert.equal(tilesAround([[2601000, 1201000], [2611000, 1201000]], 1000).length, 3);
});

const real = '/tmp/wegnetz/539_251.bin';
test('echtes Wegnetz Sennhof–Kyburg (falls Kacheln vorhanden)', { skip: !existsSync(real) }, () => {
  const g = new Graph();
  for (const k of tilesAround([[2699000, 1257800]], 3000)) {
    const f = `/tmp/wegnetz/${k}.bin`;
    if (existsSync(f)) { const b = readFileSync(f); g.addTile(k, decodeTile(b.buffer.slice(b.byteOffset, b.byteOffset + b.length))); }
  }
  // Sennhof (Bahnhof) → Schloss Kyburg, LV95
  const s = g.nearest(2699541, 1258418, 'hike'), z = g.nearest(2698430, 1257176, 'hike');
  const r = g.route(s, z, 'hike');
  assert.ok(r && r.len > 1600 && r.len < 4000, `Länge ${r?.len}`);
});
