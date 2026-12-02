import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeFog, sampleTop, mixTop, hourPair, fogLayout, fogGrid } from '../src/fog.js';

test('PNG-Werte: R·256+G', () => {
  assert.deepEqual([...decodeFog(new Uint8Array([3, 132, 100, 255, 0, 0, 0, 255]), 2, 1)], [900, 0]);
});

test('Rand: Obergrenze wird nicht zu 0 hin verwässert', () => {
  const top = new Float32Array([900, 0, 900, 0]); // 2×2
  assert.equal(sampleTop(top, 2, 2, 1, 1), 900);        // Mitte: halbes Gewicht auf Nebel → Nebelwert
  assert.equal(sampleTop(top, 2, 2, 1.5, 0.5), 0);      // Zellmitte ohne Nebel
  assert.equal(sampleTop(top, 2, 2, 0.5, 0.5), 900);
});

test('zeitlich mischen', () => {
  assert.equal(mixTop(800, 1000, 0.5), 900);
  assert.equal(mixTop(800, 0, 0.3), 800);
  assert.equal(mixTop(800, 0, 0.7), 0);
  const hours = [{ t: 0 }, { t: 3600 }, { t: 7200 }];
  assert.deepEqual(hourPair(hours, 5400), { i0: 1, i1: 2, f: 0.5 });
  assert.deepEqual(hourPair(hours, 7200), { i0: 1, i1: 2, f: 1 });
  assert.equal(hourPair(hours, 7201), null);
});

test('Ebene: Gitter in Lon/Lat abbilden', () => {
  const g = { lon0: 8, lat0: 47, d: 0.01, nx: 20, ny: 20 };
  const top = new Float32Array(400).fill(0);
  for (let r = 0; r < 10; r++) for (let c = 0; c < 20; c++) top[r * 20 + c] = 700; // nördliche Hälfte Nebel
  // «Projektion»: E,N in Metern = Grad·1000 (nur Test)
  const lay = fogLayout([8000, 46800, 8200, 47000], (E, N) => ({ lon: E / 1000, lat: N / 1000 }), g, 20);
  const idx = { grid: g, hours: [{ t: 0 }, { t: 3600 }] };
  const fg = fogGrid(lay, idx, [top, top], 1800);
  assert.ok(fg.any);
  assert.equal(fg.top[2 * lay.w + 5], 700);                 // weit im Norden
  assert.equal(fg.top[(lay.h - 3) * lay.w + 5], 0);         // weit im Süden
  assert.equal(fogGrid(lay, idx, [top, null], 1800), null);  // Stunde fehlt noch
});
