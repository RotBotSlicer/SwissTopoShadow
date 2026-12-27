// Sprache: Deutsch / Englisch. t('key', {a: 1}) setzt {a} ein. Statische Texte im HTML über data-i18n* Attribute.
const DICT = {
  de: {
    title: 'Schatten – swisstopo',
    region: 'Gebiet', ch: 'Schweiz', world: 'Weltweit', background: 'Hintergrund', map: 'Karte', aerial: 'Luftbild',
    view3d: '3D-Ansicht', date: 'Datum', today: 'Heute', myLocation: 'Mein Standort', profileToggle: 'Profil ein-/ausblenden',
    profile: 'Profil', areaBtn: 'Schatten für Ausschnitt', display: 'Anzeige', modeShadow: 'Schatten', modeHours: 'Sonnenstunden',
    eyeHeight: 'Höhe über Boden', buildings3d: '3D-Gebäude', buildings3dNote: '(swissBUILDINGS3D, nur in 3D)', trails: 'Wanderwege', cloudsToggle: 'Nebel und Wolken (Prognose)', cloudsToggleWorld: 'Wolken am Punkt (Prognose)', fogLoading: 'Lade Nebelprognose …', hoursFog: 'mit Nebelprognose', surface: 'Wald und Gebäude', surfaceNote: '(swissSURFACE3D, nur bei feinem Gelände)',
    worldNote: 'Weltweit: Copernicus-Höhenmodell 30 m (Oberfläche, Wald grob enthalten) · Karte OpenTopoMap',
    hint: 'Tippe auf die Karte, um die Sonnenzeiten an einem Ort zu sehen.',
    play: 'Abspielen', time: 'Uhrzeit', closeProfile: 'Profil ausblenden', resetZoom: 'Ganzen Horizont zeigen',
    chartLabel: 'Horizont und Sonnenbahn', chosenDay: 'gewählter Tag', longestDay: 'längster Tag', shortestDay: 'kürzester Tag',
    longestOn: 'längster Tag ({d})', shortestOn: 'kürzester Tag ({d})',
    terrain: 'Gelände', trees: 'Wald/Bäume', buildings: 'Gebäude',
    search: 'Ort suchen', searchPh: 'Ort, Berg, Hütte, Adresse …', closeSearch: 'Suche schliessen',
    searching: 'Suche …', notFound: 'Nichts gefunden', searchDown: 'Suche nicht erreichbar', language: 'Sprache',
    error: 'Fehler: {m}', outsideCH: 'Ausserhalb der Schweiz: oben auf „Weltweit“ umschalten.', computing: 'rechne…',
    loadingPoint: 'Lade Höhendaten für den Punkt…', masl: 'm ü. M.', timesIn: 'Zeiten in {tz}',
    sunHM: '{h} h {m} min Sonne', noSun: 'Keine direkte Sonne',
    routeLoad: 'Route laden (GPX)', routeDraw: 'Route zeichnen', routeSuggest: 'Sonnige Runde', sgDur: 'Dauer', sgGo: 'Vorschlagen', sgTake: 'Übernehmen', sgHint: 'Startpunkt (S) verschieben oder auf der Karte antippen, Dauer und Startzeit wählen. Gesucht wird im sichtbaren Ausschnitt.', sgNet: 'Lade Wegnetz …', sgTerrain: 'Lade Gelände …', sgSun: 'Rechne Sonne auf den Wegen … {p} %', sgSearch: 'Suche Runden … {p} %', sgNone: 'Keine passende Runde gefunden – Ausschnitt vergrössern oder Start verschieben.', sgPick: 'Vorschlag wählen, dann „Übernehmen“ zum Anpassen.', sgOpt: '{dur} · ☀︎ {sun}', sgName: 'Sonnige Runde', routeExport: 'GPX speichern', drawUndo: 'Rückgängig', drawLoop: 'Rundweg', drawDone: 'Fertig', drawCancel: 'Abbrechen', drawHint0: 'Tippe auf der Karte den Startpunkt an.', drawHint1: 'Weitere Punkte antippen. Punkte verschieben: ziehen; löschen: antippen.', drawRouting: 'Suche Weg …', drawNoWay: 'Kein Weg in der Nähe dieses Punkts.', drawNoPath: 'Kein Weg zwischen Punkt {a} und {b} gefunden – gerade Linie.', drawName: 'Gezeichnete Route', drawOnlyCH: 'Route zeichnen gibt es nur in der Schweiz (Wegnetz swisstopo).', drawSum: '{km} km, davon {ww} km auf Wanderwegen', routeClear: 'Route entfernen', activity: 'Aktivität', actHike: 'Wandern', actBike: 'Velo', actXc: 'Langlauf',
    kmhFlat: 'km/h in der Ebene', start: 'Start', routeLoading: 'Lade Gelände für die Route …', routeSun: 'Rechne Sonne entlang der Route …',
    routeOutside: 'Die Route liegt ausserhalb der Schweiz: oben auf „Weltweit“ umschalten.', routeErr: 'Route: {m}',
    routeSum: '{km} km · ↑ {up} m ↓ {down} m · {dur} ({a}–{b})', rSun: 'Sonne', rShade: 'Schatten', rFog: 'Nebel', rNight: 'Sonne unter dem Horizont',
    routeNote: 'Gehzeit ohne Pausen · Wandern nach DIN 33466, Velo/Langlauf nach Leistung · Höhen aus dem Höhenmodell',
    cloudFog: '{t} davon unter Nebel / tiefen Wolken', cloudCloudy: '{t} davon bewölkt', cloudClear: 'Prognose: kaum Nebel oder dichte Wolken',
    cloudsCH: 'Wolkenprognose MeteoSchweiz (via Open-Meteo)', fogPointSrc: 'Nebel: Nebelkarte MeteoSchweiz (Lauf {run}), Punkthöhe gegen Nebelobergrenze', cloudsWorld: 'Wolkenprognose Open-Meteo', cloudNA: 'Wolkenprognose nicht erreichbar',
    lgSunDot: 'Sonne', lgClear: 'Prognose: klar', fogInfo: 'Nebel violett: Prognose MeteoSchweiz (Lauf {run})', fogClear: 'kein Nebel erwartet (MeteoSchweiz, Lauf {run})', fogNone: 'keine Nebelprognose für diese Zeit', cloudLoading: 'Wolkenprognose wird geladen …', cloudNoDay: 'Keine Wolkenprognose für diesen Tag', lgCloudy: 'bewölkt', lgFog: 'Nebel / tiefe Wolken',
    copNote: 'Copernicus 30 m (Oberflächenmodell, Wald grob enthalten)', noSurface: 'ohne Wald und Gebäude',
    withSurface: 'mit Wald und Gebäude',
    aboveCanopy: 'mit Wald und Gebäude · Blick über Baumkronen bzw. Dach (Oberfläche {h} m über Boden)',
    underCanopy: 'mit Wald und Gebäude · der Punkt liegt unter Bäumen oder an einem Gebäude (Oberfläche {h} m über Boden – für den Blick darüber die Höhe unten grösser wählen)',
    helpLink: 'Hilfe, Datenschutz & Impressum', noWarranty: 'Berechnungen ohne Gewähr, nicht für Sicherheitsentscheide',
    creditsCH: 'Karte und Höhendaten © swisstopo', creditsWorld: 'Höhen: produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014, © Airbus Defence and Space GmbH 2014-2018, Copernicus/EU/ESA · Karte © OpenTopoMap (CC-BY-SA), © OpenStreetMap-Mitwirkende',
    outsideBtn: 'Ausserhalb der Schweiz', chooseWorld: '→ „Weltweit“ wählen', infoCH: 'swisstopo, bis 2 m', infoWorld: 'Copernicus 30 m',
    recompute: 'Ansicht geändert ↻', zoomCloser: 'Für Schatten näher zoomen', shadowBtn: 'Schatten · {lod}', farPart: ' + Fernbereich', forest: 'Wald',
    near: 'Nah', far: 'Fern', loadingTiles: '{l}: lade 2-m-Kacheln {n}/{t}…', loadingDem: 'Lade Höhendaten…',
    loadingDemFar: 'Lade Höhendaten Fernbereich…', areaInfo: '{w}×{h} Pixel à {px} m · Gelände {lod}',
    farInfo: ' · Fernbereich {km} km à {px} m', day: 'Tag', hoursPct: 'Sonnenstunden {p} %', hoursFor: 'Sonnenstunden für {d}',
    orbitLeft: 'Nach links drehen', orbitRight: 'Nach rechts drehen', tiltUp: 'Zum Horizont kippen', tiltDown: 'Mehr von oben ansehen',
    hint3dTouch: '3D: mit zwei Fingern drehen und kippen – oder die Knöpfe rechts (gedrückt halten).',
    hint3dDesk: '3D: Trackpad mit zwei Fingern drehen · ⇧ + scrollen kippt · ⌥ + scrollen dreht · oder die Knöpfe rechts (gedrückt halten).',
    noGeo: 'Standort nicht verfügbar', locating: 'Suche Standort…', geoErr: 'Standort: {m}',
  },
  en: {
    title: 'Shadows – terrain sun & shade',
    region: 'Region', ch: 'Switzerland', world: 'Worldwide', background: 'Background', map: 'Map', aerial: 'Aerial',
    view3d: '3D view', date: 'Date', today: 'Today', myLocation: 'My location', profileToggle: 'Show/hide profile',
    profile: 'Profile', areaBtn: 'Shadows for view', display: 'Display', modeShadow: 'Shadows', modeHours: 'Sun hours',
    eyeHeight: 'Height above ground', buildings3d: '3D buildings', buildings3dNote: '(swissBUILDINGS3D, 3D only)', trails: 'Hiking trails', cloudsToggle: 'Fog and clouds (forecast)', cloudsToggleWorld: 'Clouds at point (forecast)', fogLoading: 'Loading fog forecast …', hoursFog: 'incl. fog forecast', surface: 'Forest and buildings', surfaceNote: '(swissSURFACE3D, fine terrain only)',
    worldNote: 'Worldwide: Copernicus elevation model 30 m (surface, forest roughly included) · Map OpenTopoMap',
    hint: 'Tap the map to see the sun times at a place.',
    play: 'Play', time: 'Time of day', closeProfile: 'Hide profile', resetZoom: 'Show whole horizon',
    chartLabel: 'Horizon and sun path', chosenDay: 'selected day', longestDay: 'longest day', shortestDay: 'shortest day',
    longestOn: 'longest day ({d})', shortestOn: 'shortest day ({d})',
    terrain: 'Terrain', trees: 'Forest/trees', buildings: 'Buildings',
    search: 'Search place', searchPh: 'Place, peak, hut, address …', closeSearch: 'Close search',
    searching: 'Searching …', notFound: 'Nothing found', searchDown: 'Search unavailable', language: 'Language',
    error: 'Error: {m}', outsideCH: 'Outside Switzerland: switch to “Worldwide” above.', computing: 'computing…',
    loadingPoint: 'Loading elevation data for the point…', masl: 'm a.s.l.', timesIn: 'times in {tz}',
    sunHM: '{h} h {m} min sun', noSun: 'No direct sun',
    routeLoad: 'Load route (GPX)', routeDraw: 'Draw route', routeSuggest: 'Sunny loop', sgDur: 'Duration', sgGo: 'Suggest', sgTake: 'Use', sgHint: 'Drag the start (S) or tap the map, choose duration and start time. Searches within the visible map.', sgNet: 'Loading path network …', sgTerrain: 'Loading terrain …', sgSun: 'Computing sun on the paths … {p} %', sgSearch: 'Searching loops … {p} %', sgNone: 'No suitable loop found – zoom out or move the start.', sgPick: 'Pick a suggestion, then “Use” to adjust it.', sgOpt: '{dur} · ☀︎ {sun}', sgName: 'Sunny loop', routeExport: 'Save GPX', drawUndo: 'Undo', drawLoop: 'Loop', drawDone: 'Done', drawCancel: 'Cancel', drawHint0: 'Tap the starting point on the map.', drawHint1: 'Tap more points. Move a point: drag; delete: tap it.', drawRouting: 'Finding the way …', drawNoWay: 'No path near this point.', drawNoPath: 'No way found between point {a} and {b} – straight line.', drawName: 'Drawn route', drawOnlyCH: 'Drawing routes is only available in Switzerland (swisstopo path network).', drawSum: '{km} km, {ww} km of it on hiking trails', routeClear: 'Remove route', activity: 'Activity', actHike: 'Hiking', actBike: 'Cycling', actXc: 'Cross-country skiing',
    kmhFlat: 'km/h on the flat', start: 'Start', routeLoading: 'Loading terrain for the route …', routeSun: 'Computing sun along the route …',
    routeOutside: 'The route is outside Switzerland: switch to “Worldwide” above.', routeErr: 'Route: {m}',
    routeSum: '{km} km · ↑ {up} m ↓ {down} m · {dur} ({a}–{b})', rSun: 'sun', rShade: 'shade', rFog: 'fog', rNight: 'sun below horizon',
    routeNote: 'Moving time without breaks · hiking per DIN 33466, cycling/skiing by power · heights from the elevation model',
    cloudFog: '{t} of it under fog / low clouds', cloudCloudy: '{t} of it overcast', cloudClear: 'Forecast: hardly any fog or thick clouds',
    cloudsCH: 'Cloud forecast MeteoSwiss (via Open-Meteo)', fogPointSrc: 'Fog: MeteoSwiss fog map (run {run}), point height vs. fog top', cloudsWorld: 'Cloud forecast Open-Meteo', cloudNA: 'Cloud forecast unavailable',
    lgSunDot: 'sun', lgClear: 'forecast: clear', fogInfo: 'fog violet: MeteoSwiss forecast (run {run})', fogClear: 'no fog expected (MeteoSwiss, run {run})', fogNone: 'no fog forecast for this time', cloudLoading: 'Loading cloud forecast …', cloudNoDay: 'No cloud forecast for this day', lgCloudy: 'overcast', lgFog: 'fog / low clouds',
    copNote: 'Copernicus 30 m (surface model, forest roughly included)', noSurface: 'without forest and buildings',
    withSurface: 'with forest and buildings',
    aboveCanopy: 'with forest and buildings · view above treetops or roof (surface {h} m above ground)',
    underCanopy: 'with forest and buildings · the point is under trees or next to a building (surface {h} m above ground – raise the height below to look over it)',
    helpLink: 'Help, privacy & imprint', noWarranty: 'computed results without warranty, not for safety decisions',
    creditsCH: 'Map and elevation data © swisstopo', creditsWorld: 'Elevation: produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014, © Airbus Defence and Space GmbH 2014-2018, Copernicus/EU/ESA · Map © OpenTopoMap (CC-BY-SA), © OpenStreetMap contributors',
    outsideBtn: 'Outside Switzerland', chooseWorld: '→ choose “Worldwide”', infoCH: 'swisstopo, down to 2 m', infoWorld: 'Copernicus 30 m',
    recompute: 'View changed ↻', zoomCloser: 'Zoom in for shadows', shadowBtn: 'Shadows · {lod}', farPart: ' + far range', forest: 'forest',
    near: 'Near', far: 'Far', loadingTiles: '{l}: loading 2 m tiles {n}/{t}…', loadingDem: 'Loading elevation data…',
    loadingDemFar: 'Loading elevation data (far range)…', areaInfo: '{w}×{h} pixels of {px} m · terrain {lod}',
    farInfo: ' · far range {km} km at {px} m', day: 'Day', hoursPct: 'Sun hours {p} %', hoursFor: 'Sun hours for {d}',
    orbitLeft: 'Rotate left', orbitRight: 'Rotate right', tiltUp: 'Tilt toward horizon', tiltDown: 'View more from above',
    hint3dTouch: '3D: rotate and tilt with two fingers – or use the buttons on the right (press and hold).',
    hint3dDesk: '3D: rotate with two fingers on the trackpad · ⇧ + scroll tilts · ⌥ + scroll rotates · or use the buttons on the right (press and hold).',
    noGeo: 'Location not available', locating: 'Finding location…', geoErr: 'Location: {m}',
  },
};

const pick = () => {
  try { const s = JSON.parse(localStorage.getItem('lang')); if (s === 'de' || s === 'en') return s; } catch { }
  return (navigator.language ?? 'de').toLowerCase().startsWith('de') ? 'de' : 'en';
};
export let LANG = pick();
export const LOCALE = () => (LANG === 'de' ? 'de-CH' : 'en-GB');

export function t(key, p = {}) {
  const s = DICT[LANG][key] ?? DICT.de[key] ?? key;
  return s.replace(/\{(\w+)\}/g, (_, k) => (p[k] ?? `{${k}}`));
}

/** Sprache setzen (gespeichert) und statische Texte übersetzen. */
export function setLang(l) {
  LANG = l === 'en' ? 'en' : 'de';
  try { localStorage.setItem('lang', JSON.stringify(LANG)); } catch { }
  applyStatic();
}

/** data-i18n (Text), data-i18n-aria, data-i18n-title, data-i18n-ph (Platzhalter) */
export function applyStatic(root = document) {
  document.documentElement.lang = LANG;
  document.title = t('title');
  for (const el of root.querySelectorAll('[data-i18n]')) el.textContent = t(el.dataset.i18n);
  for (const el of root.querySelectorAll('[data-i18n-aria]')) el.setAttribute('aria-label', t(el.dataset.i18nAria));
  for (const el of root.querySelectorAll('[data-i18n-title]')) el.title = t(el.dataset.i18nTitle);
  for (const el of root.querySelectorAll('[data-i18n-ph]')) el.placeholder = t(el.dataset.i18nPh);
}

export const KEYS = DICT; // für Tests
