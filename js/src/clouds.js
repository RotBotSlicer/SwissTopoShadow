// Wolken- und Nebelprognose für einen Punkt (Open-Meteo; in der Schweiz Modell ICON-CH1/CH2 von MeteoSchweiz).
// Nur Prognose/Klassierung – die Sonne selbst kommt weiterhin aus der eigenen Horizontrechnung.

export const CLOUD_API = 'https://api.open-meteo.com/v1/forecast';
/** Ab diesem Anteil tiefer Bewölkung zählt eine Minute als «Nebel / tiefe Wolken». */
export const LOW_LIMIT = 50;
/** Ab diesem Anteil Gesamtbewölkung (ohne viel tiefe Wolken) zählt sie als «bewölkt». */
export const TOTAL_LIMIT = 80;

/** Anfrage-URL. Koordinaten auf 0.01° gerundet (≈ 1 km, Modellgitter) – genauer braucht es nicht. */
export function cloudUrl(lat, lon, swiss) {
  const p = new URLSearchParams({
    latitude: lat.toFixed(2), longitude: lon.toFixed(2),
    hourly: 'cloud_cover_low,cloud_cover', timeformat: 'unixtime',
    past_days: '1', forecast_days: '6',
  });
  if (swiss) p.set('models', 'meteoswiss_icon_seamless');
  return `${CLOUD_API}?${p}`;
}

/** Antwort von Open-Meteo → { t: [s UTC], low: [% | null], total: [% | null] } */
export function parseClouds(json) {
  const h = json?.hourly;
  if (!h?.time?.length) throw new Error('keine Wolkendaten');
  const num = v => (typeof v === 'number' && isFinite(v) ? v : null);
  return { t: h.time.map(Number), low: (h.cloud_cover_low ?? []).map(num), total: (h.cloud_cover ?? []).map(num) };
}

/** Bewölkung zum Zeitpunkt u (linear zwischen den Stunden). null ausserhalb der Prognose oder bei Lücken. */
export function cloudsAt(c, u) {
  const { t } = c;
  if (!t.length || u < t[0] || u > t[t.length - 1]) return null;
  let i = Math.min(t.length - 2, Math.max(0, Math.floor((u - t[0]) / (t[1] - t[0] || 3600))));
  while (i > 0 && t[i] > u) i--;
  while (i < t.length - 2 && t[i + 1] < u) i++;
  const f = t.length > 1 ? (u - t[i]) / (t[i + 1] - t[i]) : 0;
  const mix = a => (a[i] == null || a[i + 1] == null ? null : a[i] + (a[i + 1] - a[i]) * f);
  const low = mix(c.low), total = mix(c.total);
  return low == null || total == null ? null : { low, total };
}

/** Klasse einer Minute: 0 klar/teilweise bewölkt, 1 bewölkt, 2 Nebel/tiefe Wolken, null unbekannt. */
export function cloudClass(v) {
  if (!v) return null;
  if (v.low >= LOW_LIMIT) return 2;
  if (v.total >= TOTAL_LIMIT) return 1;
  return 0;
}

/** Für eine Zeitreihe (optional mit Nebelkarte, siehe unten): Klassen je Zeitpunkt und die Minuten mit direkter Sonne nach Klasse.
 *  Liefert null, wenn für den Tag (fast) keine Prognose vorliegt. */
export function splitSun(times, lit, c, fogAt = null) {
  // fogAt(u): true/false aus der Nebelkarte (genauer: Punkthöhe gegen Nebelobergrenze) oder null = keine Angabe.
  // Mit Angabe ersetzt sie die tiefe Bewölkung; «bewölkt» kommt weiterhin aus der Gesamtbewölkung.
  const cls = times.map(u => {
    const v = c ? cloudsAt(c, u) : null, f = fogAt ? fogAt(u) : null;
    if (f === true) return 2;
    if (f === false) return v && v.total >= TOTAL_LIMIT ? 1 : 0;
    return cloudClass(v);
  });
  const known = cls.filter(k => k != null).length;
  if (known < times.length * 0.5) return null;
  const sun = [0, 0, 0, 0]; // klar, bewölkt, Nebel, unbekannt
  lit.forEach((l, i) => { if (l) sun[cls[i] ?? 3]++; });
  return { cls, clear: sun[0], cloudy: sun[1], fog: sun[2], unknown: sun[3] };
}
