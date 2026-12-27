import test from 'node:test';
import assert from 'node:assert/strict';
import { sampleEdges, PointIndex, edgeSunFraction, loopWaypoints, overlapFraction, score, pickDistinct, waypointsAlong } from '../src/suggest.js';

const edges = [
  { pts: Float64Array.from([0, 0, 100, 0]) },          // 100 m → 2 Punkte
  { pts: Float64Array.from([0, 0, 0, 10]) },           // 10 m → 1 Punkt (Mitte)
  { pts: Float64Array.from([0, 0, 60, 0, 60, 60]) },   // Knick, 120 m → 2 Punkte
];

test('Wege abtasten', () => {
  const s = sampleEdges(edges, [0, 1, 2], 50);
  assert.deepEqual([...s.edge], [0, 0, 1, 2, 2]);
  assert.deepEqual([s.E[0], s.N[0], s.E[1]], [25, 0, 75]);
  assert.deepEqual([s.E[2], s.N[2]], [0, 5]);
  assert.deepEqual([s.E[3], s.N[3]], [30, 0]);
  assert.deepEqual([s.E[4], s.N[4]], [60, 30]);
});

test('nächster Punkt', () => {
  const s = sampleEdges(edges, [0, 1, 2], 50), ix = new PointIndex(s.E, s.N, 40);
  assert.equal(ix.nearest(70, 3), 1);
  assert.equal(ix.nearest(58, 35), 4);
  assert.equal(ix.nearest(500, 500), -1);
});

test('Sonnenanteil je Weg im Zeitfenster', () => {
  const sampEdge = Int32Array.from([0, 0, 1]);
  const lit = [Uint8Array.from([2, 1, 1]), Uint8Array.from([2, 2, 1]), Uint8Array.from([1, 1, 2])];
  assert.deepEqual([...edgeSunFraction(2, sampEdge, lit, 0, 1)], [0.75, 0]);
  assert.deepEqual([...edgeSunFraction(2, sampEdge, lit, 2, 9)], [0, 1]);
});

test('Runde: Dreieck mit gewünschtem Umfang', () => {
  const S = [1000, 1000], [a, b] = loopWaypoints(S, 6000, 0);
  const d = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]);
  assert.ok(Math.abs(d(S, a) + d(a, b) + d(b, S) - 6000) < 1e-6);
  assert.ok(a[1] > S[1] && b[1] > S[1] && a[0] < S[0] && b[0] > S[0]); // nach Norden, links und rechts
});

test('doppelte Strecke erkennen', () => {
  assert.ok(overlapFraction([[0, 0], [100, 0], [100, 100], [0, 0]]) < 0.1);
  assert.ok(Math.abs(overlapFraction([[0, 0], [100, 0], [0, 0]]) - 0.5) < 0.1); // Wendepunkt zählt nicht doppelt
});

test('Bewertung und verschiedene Vorschläge', () => {
  assert.ok(score({ sun: 60, dur: 90, overlap: 0, ok: true }, 90) > score({ sun: 60, dur: 130, overlap: 0, ok: true }, 90));
  assert.ok(score({ sun: 60, dur: 90, overlap: 0.5, ok: true }, 90) < score({ sun: 50, dur: 90, overlap: 0, ok: true }, 90));
  const c = (th, s) => ({ theta: th * Math.PI / 180, score: s });
  const p = pickDistinct([c(0, 10), c(20, 9), c(90, 8), c(180, 7), c(200, 6)], 3, 60);
  assert.deepEqual(p.map(x => Math.round(x.theta * 180 / Math.PI)), [0, 90, 180]);
});

test('Wegpunkte entlang der Runde', () => {
  const coords = Array.from({ length: 41 }, (_, i) => [i * 100, 0]);
  const w = waypointsAlong(coords, 1000);
  assert.equal(w.length, 5);
  assert.deepEqual(w[0], [0, 0]); assert.deepEqual(w[4], [4000, 0]);
});
