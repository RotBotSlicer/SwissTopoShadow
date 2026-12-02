import test from 'node:test';
import assert from 'node:assert/strict';
import { parseGpx, resample, smoothEle, speedAt, timeline, climb, routeStates, stateMinutes, haversine, ACTIVITIES } from '../src/route.js';

const gpx = `<?xml version="1.0"?><gpx xmlns="http://www.topografix.com/GPX/1/1"><trk><name>Test <![CDATA[x]]></name><trkseg>
<trkpt lat="47.0000" lon="8.0000"><ele>500</ele><time>2026-12-02T08:00:00Z</time></trkpt>
<trkpt lon="8.0100" lat="47.0000"><ele>600</ele></trkpt>
<trkpt lat='47.0100' lon='8.0100'/>
</trkseg></trk></gpx>`;

test('GPX lesen: Attribute in beliebiger Reihenfolge, Höhe/Zeit optional', () => {
  const r = parseGpx(gpx);
  assert.equal(r.points.length, 3);
  assert.deepEqual(r.points[1], { lat: 47, lon: 8.01, ele: 600, time: null });
  assert.equal(r.points[0].time, Date.parse('2026-12-02T08:00:00Z') / 1000);
  assert.equal(r.points[2].ele, null);
  assert.throws(() => parseGpx('<gpx></gpx>'));
  const rte = parseGpx('<gpx><rte><rtept lat="1" lon="2"/><rtept lat="1.01" lon="2"/></rte></gpx>');
  assert.equal(rte.points.length, 2);
});

test('gleichmässig abtasten', () => {
  const pts = resample(parseGpx(gpx).points, 25);
  const total = haversine({ lat: 47, lon: 8 }, { lat: 47, lon: 8.01 }) + haversine({ lat: 47, lon: 8.01 }, { lat: 47.01, lon: 8.01 });
  assert.ok(Math.abs(pts[pts.length - 1].d - total) < 1e-6);
  const mid = pts.find(p => Math.abs(p.d - 380) < 13);
  assert.ok(mid.ele > 540 && mid.ele < 560, mid.ele); // halbe erste Strecke: ~550 m
});

test('Glätten entfernt Rauschen', () => {
  const z = Array.from({ length: 100 }, (_, i) => 500 + (i % 2 ? 3 : -3));
  const s = smoothEle(z, 25, 50);
  assert.ok(Math.abs(s[50] - 500) < 1);
});

test('Wandern nach DIN 33466: Ebene, 1 km mit 100 Hm auf = 27.5 min, ab = 21 min', () => {
  assert.ok(Math.abs(speedAt('hike', 4, 0) - 4) < 1e-9);
  assert.ok(Math.abs(60 / speedAt('hike', 4, 0.1) - 27.5) < 1e-9);
  assert.ok(Math.abs(60 / speedAt('hike', 4, -0.1) - 21) < 1e-9);
  assert.ok(Math.abs(speedAt('hike', 5, 0.1) / speedAt('hike', 4, 0.1) - 1.25) < 1e-9); // skaliert mit Tempo
});

test('Velo und Langlauf: Ebene stimmt, bergauf deutlich langsamer, bergab begrenzt', () => {
  for (const a of ['bike', 'xc']) {
    const v = ACTIVITIES[a].v;
    assert.ok(Math.abs(speedAt(a, v, 0) - v) < 0.05, a);
    assert.ok(speedAt(a, v, 0.06) < v * 0.6, a);
    assert.ok(speedAt(a, v, -0.15) <= Math.max(ACTIVITIES[a].vCap, v) + 1e-6, a);
  }
  const b6 = speedAt('bike', 18, 0.06);
  assert.ok(b6 > 5 && b6 < 11, `Velo 6 %: ${b6}`);
});

test('Zeitplan: 1 km flach zu Fuss mit 4 km/h = 15 min; Auf-/Abstieg', () => {
  const pts = Array.from({ length: 41 }, (_, i) => ({ d: 25 * i }));
  const t = timeline(pts, 'hike', 4, new Float64Array(41).fill(500));
  assert.ok(Math.abs(t[40] - 900) < 1e-6);
  assert.deepEqual(climb([500, 510, 505, 520]), { up: 25, down: 5 });
});

test('Zustand je Punkt aus Sonnentabelle und Nebel', () => {
  const times = [0, 300, 600];
  const lit = [new Uint8Array([2, 1, 0]), new Uint8Array([1, 2, 2]), new Uint8Array([2, 2, 2])];
  const at = [0, 300, 600];
  assert.deepEqual([...routeStates(times, lit, at)], [2, 2, 2]);
  assert.deepEqual([...routeStates(times, lit, [0, 0, 0])], [2, 1, 0]);
  assert.deepEqual([...routeStates(times, lit, at, i => i === 1)], [2, 3, 2]);
  assert.deepEqual(stateMinutes(new Uint8Array([2, 1, 1]), [0, 600, 1200]), [0, 10, 10, 0]);
});
