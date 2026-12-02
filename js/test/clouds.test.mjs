import test from 'node:test';
import assert from 'node:assert/strict';
import { cloudUrl, parseClouds, cloudsAt, cloudClass, splitSun } from '../src/clouds.js';

const T0 = 1764633600; // 2025-12-02 00:00 UTC
const sample = {
  hourly: {
    time: Array.from({ length: 25 }, (_, i) => T0 + 3600 * i),
    // Hochnebel bis 10 Uhr UTC, dann auflösend; ab 16 Uhr hohe Bewölkung
    cloud_cover_low: Array.from({ length: 25 }, (_, i) => (i <= 10 ? 100 : 0)),
    cloud_cover: Array.from({ length: 25 }, (_, i) => (i <= 10 ? 100 : i >= 16 ? 90 : 10)),
  },
};

test('URL: gerundete Koordinaten, Schweizer Modell nur in der Schweiz', () => {
  const ch = new URL(cloudUrl(47.33712, 8.78721, true));
  assert.equal(ch.searchParams.get('latitude'), '47.34');
  assert.equal(ch.searchParams.get('longitude'), '8.79');
  assert.equal(ch.searchParams.get('models'), 'meteoswiss_icon_seamless');
  assert.equal(ch.searchParams.get('timeformat'), 'unixtime');
  assert.equal(new URL(cloudUrl(10, 20, false)).searchParams.get('models'), null);
});

test('parse und Interpolation zwischen den Stunden', () => {
  const c = parseClouds(sample);
  assert.equal(c.t.length, 25);
  assert.deepEqual(cloudsAt(c, T0 + 3600 * 10), { low: 100, total: 100 });
  assert.deepEqual(cloudsAt(c, T0 + 3600 * 10.5), { low: 50, total: 55 });
  assert.equal(cloudsAt(c, T0 - 1), null);
  assert.equal(cloudsAt(c, T0 + 3600 * 25), null);
  assert.throws(() => parseClouds({}));
});

test('Lücken (null) ergeben «unbekannt»', () => {
  const c = parseClouds({ hourly: { time: [T0, T0 + 3600], cloud_cover_low: [null, 10], cloud_cover: [10, 10] } });
  assert.equal(cloudsAt(c, T0 + 1800), null);
  assert.equal(cloudClass(null), null);
});

test('Klassen: Nebel vor bewölkt vor klar', () => {
  assert.equal(cloudClass({ low: 80, total: 80 }), 2);
  assert.equal(cloudClass({ low: 10, total: 90 }), 1);
  assert.equal(cloudClass({ low: 10, total: 30 }), 0);
});

test('Sonnenminuten nach Wolkenklasse aufteilen', () => {
  const c = parseClouds(sample);
  const times = Array.from({ length: 1440 }, (_, i) => T0 + 60 * i);
  const lit = times.map((u, i) => i >= 8 * 60 && i < 18 * 60); // 08–18 Uhr UTC Sonne laut Horizont
  const s = splitSun(times, lit, c);
  // Nebel bis ~10:30 (Interpolation), klar bis ~15:30, danach bewölkt
  assert.ok(Math.abs(s.fog - 150) <= 2, `fog ${s.fog}`);
  assert.ok(Math.abs(s.clear - 300) <= 40, `clear ${s.clear}`);
  assert.equal(s.fog + s.clear + s.cloudy + s.unknown, 600);
  // Tag ausserhalb der Prognose → null
  assert.equal(splitSun(times.map(u => u + 86400 * 10), lit, c), null);
});

test('Nebelkarte ersetzt die tiefe Bewölkung am Punkt', () => {
  const c = parseClouds(sample);
  const times = Array.from({ length: 1440 }, (_, i) => T0 + 60 * i);
  const lit = times.map((u, i) => i >= 8 * 60 && i < 18 * 60);
  // Punkt liegt über dem Nebel (Karte: kein Nebel) → keine Nebelminuten, bewölkt bleibt
  const above = splitSun(times, lit, c, () => false);
  assert.equal(above.fog, 0);
  assert.ok(above.cloudy > 100);
  // Karte sagt Nebel bis 12 Uhr → Nebel auch, wo Open-Meteo klar meldet
  const under = splitSun(times, lit, c, u => (u < T0 + 12 * 3600 ? true : null));
  assert.equal(under.fog, 240);
  // ohne Open-Meteo, nur Karte
  assert.equal(splitSun(times, lit, null, () => true).fog, 600);
});
