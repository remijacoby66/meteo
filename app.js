/* Tramontane — prévisions croisées multi-modèles + radar
   Données : Open-Meteo (modèles Météo-France, ECMWF, DWD, Met Office, NOAA), RainViewer (radar). */
{
const VERSION = '7.0';
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const LS = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
};
/* Prévisions gardées pour le hors-ligne : environ 300 Ko par lieu. On garde les 6 derniers lieux,
   sinon la mémoire du téléphone se remplit et même les favoris ne s'enregistrent plus. */
const CACHE_MAX = 6;
function saveCache(key, pack) {
  const idx = LS.get('mm_cachidx', {}); idx[key] = pack.at;
  const old = Object.keys(localStorage).filter(k => k.startsWith('mm_cache_') && k !== key).sort((a, b) => (idx[a] || 0) - (idx[b] || 0));
  const drop = () => { const k = old.shift(); localStorage.removeItem(k); delete idx[k]; };
  while (old.length > CACHE_MAX - 1) drop();
  const txt = JSON.stringify(pack);
  for (;;) { try { localStorage.setItem(key, txt); break; } catch (e) { if (!old.length) break; drop(); } }
  LS.set('mm_cachidx', idx);
}

/* ---------- Modèles et poids ----------
   Poids = confiance qu'on accorde au modèle. AROME (1,3 km) est le meilleur à courte échéance
   mais ne couvre que la France et 2 jours ; ECMWF est la référence à moyenne échéance. */
const MODELS = [
  { id: 'meteofrance_arome_france_hd', nom: 'AROME HD', org: 'Météo-France, 1,5 km', w: 3 },
  { id: 'ecmwf_ifs',                    nom: 'ECMWF IFS', org: 'Centre européen, 9 km', w: 2.5 },
  { id: 'meteofrance_arpege_europe',    nom: 'ARPEGE',   org: 'Météo-France, 11 km', w: 1.5 },
  { id: 'icon_seamless',                nom: 'ICON',     org: 'DWD Allemagne', w: 1.5 },
  { id: 'ukmo_seamless',                nom: 'UKMO',     org: 'Met Office R.-U.', w: 1.5 },
  { id: 'gfs_seamless',                 nom: 'GFS',      org: 'NOAA États-Unis', w: 1 },
  { id: 'ecmwf_aifs025_single',         nom: 'ECMWF AIFS', org: 'IA du Centre européen', w: 2 },
  { id: 'meteoswiss_icon_ch1',          nom: 'ICON-CH1', org: 'MétéoSuisse, 1 km', w: 2.5 }
];
/* Poids selon l'échéance (heures depuis maintenant) : chaque modèle compte là où il est le meilleur */
function LW(id, h) {
  switch (id) {
    case 'meteofrance_arome_france_hd': return h <= 24 ? 3 : h <= 48 ? 2 : 0;
    case 'meteoswiss_icon_ch1': return h <= 33 ? 2.5 : 0;
    case 'ecmwf_ifs': return h <= 48 ? 2.5 : 3;
    case 'ecmwf_aifs025_single': return h <= 48 ? 1.5 : 2.5;
    case 'meteofrance_arpege_europe': return h <= 48 ? 1.5 : 1.2;
    case 'icon_seamless': return h <= 72 ? 1.5 : 1.1;
    case 'ukmo_seamless': return 1.5;
    case 'gfs_seamless': return h <= 72 ? 0.7 : 1;
  }
  return 1;
}
/* Poids pour le vent : le relief compte énormément, les modèles fins (AROME 1,5 km, ICON-CH1 1 km)
   voient vallées et crêtes ; les modèles mondiaux lissent et sous-estiment les rafales. */
function LWW(id, h) {
  switch (id) {
    case 'meteofrance_arome_france_hd': return h <= 24 ? 4.5 : h <= 48 ? 3.5 : 0;
    case 'meteoswiss_icon_ch1': return h <= 33 ? 4 : 0;
    case 'meteofrance_arpege_europe': return h <= 48 ? 1.6 : 1.5;
    case 'ecmwf_ifs': return h <= 48 ? 1.8 : 3;
    case 'ecmwf_aifs025_single': return h <= 48 ? 0.8 : 1.8;
    case 'icon_seamless': return h <= 72 ? 1.4 : 1.1;
    case 'ukmo_seamless': return 1.2;
    case 'gfs_seamless': return h <= 72 ? 0.4 : 0.8;
  }
  return 1;
}
const VARS = ['temperature_2m','apparent_temperature','relative_humidity_2m','precipitation','snowfall','cloud_cover','wind_speed_10m','wind_direction_10m','wind_gusts_10m','weather_code','pressure_msl'];
const API = 'https://api.open-meteo.com/v1/forecast';

let place = LS.get('mm_place', null);
let favs = LS.get('mm_favs', []);
let stars = LS.get('mm_stars', null);
if (!stars) { stars = place ? [place] : []; LS.set('mm_stars', stars); }
const same = (a, b) => a && b && Math.abs(a.lat - b.lat) < 0.01 && Math.abs(a.lon - b.lon) < 0.01;
let D = null;

/* ---------- Outils ---------- */
const r0 = v => v == null || isNaN(v) ? '–' : Math.round(v);
const r1 = v => v == null || isNaN(v) ? '–' : (Math.round(v * 10) / 10).toString().replace('.', ',');
const DIRS = ['N','NE','E','SE','S','SO','O','NO'];
const dirTxt = d => d == null ? '' : DIRS[Math.round(((d % 360) + 360) % 360 / 45) % 8];
const JOURS = ['dim.','lun.','mar.','mer.','jeu.','ven.','sam.'];
const JOURS_L = ['Dimanche','Lundi','Mardi','Mercredi','Jeudi','Vendredi','Samedi'];
const MOIS = ['janv.','févr.','mars','avr.','mai','juin','juil.','août','sept.','oct.','nov.','déc.'];
const dateOf = s => { const [y, m, d] = s.slice(0, 10).split('-').map(Number); return new Date(y, m - 1, d); };
const hh = s => s.slice(11, 13) + 'h';
const tColor = t => {
  const stops = [[-15,[59,79,216]],[0,[79,150,230]],[8,[79,193,198]],[16,[160,215,120]],[23,[247,228,99]],[30,[240,140,60]],[38,[232,69,44]]];
  if (t <= stops[0][0]) return `rgb(${stops[0][1]})`;
  for (let i = 1; i < stops.length; i++) if (t <= stops[i][0]) {
    const [a, ca] = stops[i - 1], [b, cb] = stops[i], f = (t - a) / (b - a);
    return `rgb(${ca.map((c, k) => Math.round(c + (cb[k] - c) * f)).join(',')})`;
  }
  return `rgb(${stops.at(-1)[1]})`;
};

function wmean(list) { let s = 0, w = 0; for (const [v, k] of list) { s += v * k; w += k; } return w ? s / w : null; }
function wsd(list) { const m = wmean(list); if (m == null || list.length < 2) return 0; let s = 0, w = 0; for (const [v, k] of list) { s += k * (v - m) ** 2; w += k; } return Math.sqrt(s / w); }

/* ---------- Le temps qu'il va faire, en un mot ---------- */
const WCOL = { sun: '#ffd34d', few: '#ffe48a', veil: '#d9e3ff', cloud: '#b8c6e6', grey: '#9aa8c4', fog: '#c9d1dc', rain: '#5fe3ff', heavy: '#3fa9ff', snow: '#ffffff', storm: '#ff7a7a', wind: '#ffb347' };
function weatherWord(kind, cloud) {
  switch (kind) {
    case 'clear': return ['Ensoleillé', 'sun'];
    case 'partly': return cloud < 35 ? ['Peu nuageux', 'few'] : ['Voilé', 'veil'];
    case 'cloudy': return ['Nuageux', 'cloud'];
    case 'overcast': return ['Couvert', 'grey'];
    case 'fog': return ['Brouillard', 'fog'];
    case 'drizzle': return ['Averses', 'rain'];
    case 'rain': return ['Pluie', 'rain'];
    case 'heavy': return ['Forte pluie', 'heavy'];
    case 'snow': return ['Neige', 'snow'];
    case 'sleet': return ['Pluie et neige', 'snow'];
    case 'storm': return ['Orageux', 'storm'];
    case 'wind': return ['Venteux', 'wind'];
  }
  return ['Variable', 'cloud'];
}
const wTag = (kind, cloud, big) => { const [w, c] = weatherWord(kind, cloud); return `<span class="wtag${big ? ' big' : ''}" style="--wc:${WCOL[c]}">${w}</span>`; };

/* ---------- Pastilles pluie / neige ---------- */
const DROP = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z" fill="currentColor"/></svg>';
const FLAKE = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 2v20M3.3 7l17.4 10M3.3 17 20.7 7"/></svg>';
function mmBadge(pr, sn, big) {
  let h = '';
  if (sn >= 0.3) h += `<span class="mm sn${big ? ' big' : ''}">${FLAKE}${r1(sn)} cm</span>`;
  if (pr >= 0.1 && !(sn >= 0.3 && pr < sn * 0.7)) h += `<span class="mm${big ? ' big' : ''}">${DROP}${r1(pr)} mm</span>`;
  return h;
}

/* ---------- Icônes ---------- */
const SUN = '<circle cx="32" cy="28" r="10" fill="#f7e463"/><g stroke="#f7e463" stroke-width="3" stroke-linecap="round"><path d="M32 8v5M32 43v5M12 28h5M47 28h5M18 14l3.5 3.5M42.5 38.5 46 42M18 42l3.5-3.5M42.5 17.5 46 14"/></g>';
const MOON = '<path d="M38 12a16 16 0 1 0 12 26A13 13 0 0 1 38 12z" fill="#f6e3a6"/><path d="M38 12a16 16 0 1 0 12 26A13 13 0 0 1 38 12z" fill="none" stroke="#e9c46a" stroke-width="1.5"/><circle cx="48" cy="14" r="1.4" fill="#fff"/><circle cx="54" cy="24" r="1" fill="#fff"/>';
const CLOUD = (y = 0, c = '#eef2ff') => `<path transform="translate(0 ${y})" d="M20 50h26a10 10 0 0 0 0-20 14 14 0 0 0-26.5 3A8.5 8.5 0 0 0 20 50z" fill="${c}" stroke="#7f9cc8" stroke-width="1.4" opacity=".96"/>`;
const DROPS = (n, c = '#4fc1c6') => `<g stroke="${c}" stroke-width="3" stroke-linecap="round">${[22, 32, 42].slice(0, n).map(x => `<path d="M${x} 54l-3 7"/>`).join('')}</g>`;
const FLAKES = '<g fill="#eef2ff">' + [22, 32, 42].map((x, i) => `<circle cx="${x - 2}" cy="${57 + (i % 2) * 3}" r="2.6"/>`).join('') + '</g>';
const IMG = { clear: 'soleil', partly: 'soleil-nuage', cloudy: 'nuageux', overcast: 'nuageux', fog: 'brouillard', drizzle: 'averses', rain: 'pluie', heavy: 'pluie', snow: 'neige', sleet: 'neige', storm: 'orage', wind: 'vent' };
const IMG_N = { clear: 'nuit-claire', partly: 'nuit-nuages', drizzle: 'nuit-averses' }; // la nuit, la lune remplace le soleil
const imgOf = (kind, night) => (night && IMG_N[kind]) || IMG[kind];
function ic(kind, night) {
  if (imgOf(kind, night)) return `<img class="ic" src="img/${imgOf(kind, night)}.webp" alt="" decoding="async">`;
  return icSvg(kind, night);
}
function icSvg(kind, night) {
  const sky = night ? '<g transform="translate(6 -4) scale(.8)">' + MOON + '</g>' : '<g transform="translate(6 -4) scale(.8)">' + SUN + '</g>';
  const s = {
    clear: night ? '<g transform="translate(-4 2)">' + MOON + '</g>' : SUN,
    partly: sky + CLOUD(4),
    cloudy: '<g transform="translate(8 -6) scale(.7)">' + CLOUD(0, '#9aa6d6') + '</g>' + CLOUD(2),
    overcast: '<g transform="translate(10 -8) scale(.75)">' + CLOUD(0, '#7a86b8') + '</g>' + CLOUD(0, '#c3cbee'),
    fog: '<g stroke="#c3cbee" stroke-width="3.5" stroke-linecap="round"><path d="M12 26h40M8 36h44M14 46h38"/></g>',
    drizzle: CLOUD(-8) + DROPS(2),
    rain: CLOUD(-8, '#c3cbee') + DROPS(3),
    heavy: CLOUD(-8, '#9aa6d6') + DROPS(3, '#3b8fe8'),
    snow: CLOUD(-8, '#c3cbee') + FLAKES,
    sleet: CLOUD(-8, '#c3cbee') + '<g stroke="#4fc1c6" stroke-width="3" stroke-linecap="round"><path d="M22 54l-3 7M42 54l-3 7"/></g><circle cx="30" cy="58" r="2.6" fill="#eef2ff"/>',
    storm: CLOUD(-8, '#7a86b8') + '<path d="M34 44l-8 11h7l-4 10 11-14h-7l4-7z" fill="#f7e463"/>'
  }[kind] || CLOUD(0);
  return `<svg class="ic" viewBox="0 0 64 64" aria-hidden="true">${s}</svg>`;
}
const DESC = { wind: 'Vent fort', clear: 'Ciel dégagé', partly: 'Éclaircies', cloudy: 'Nuageux', overcast: 'Couvert', fog: 'Brouillard', drizzle: 'Faibles pluies', rain: 'Pluie', heavy: 'Fortes pluies', snow: 'Neige', sleet: 'Pluie et neige', storm: 'Orages' };
const ARROW = d => `<svg viewBox="0 0 24 24" aria-hidden="true" style="transform:rotate(${(d ?? 0) + 180}deg)"><path d="M12 3l6 16-6-4-6 4z" fill="currentColor"/></svg>`;

function kindOf(o) {
  if (o.thunder >= 0.3 && o.pr >= 0.3) return 'storm';
  if (o.pr >= 0.15 && o.prob >= 0.35) {
    const snowy = o.snow > 0.05 || o.temp <= 0.5;
    if (snowy) return o.temp > 1.5 ? 'sleet' : 'snow';
    return o.pr >= 2.5 ? 'heavy' : o.pr >= 0.5 ? 'rain' : 'drizzle';
  }
  if (o.fog >= 0.4) return 'fog';
  if ((o.wg || 0) >= 60 && o.cloud < 85) return 'wind';
  if (o.cloud < 20) return 'clear';
  if (o.cloud < 55) return 'partly';
  if (o.cloud < 85) return 'cloudy';
  return 'overcast';
}

/* ---------- Téléchargement ---------- */
async function getJSON(url, ms = 12000) {
  const ac = new AbortController(), t = setTimeout(() => ac.abort(), ms); // sans réponse, on abandonne au lieu d'attendre sans fin
  let r, j;
  try { r = await fetch(url, { signal: ac.signal }); j = await r.json().catch(e => { if (ac.signal.aborted) throw e; return {}; }); }
  catch (e) { throw ac.signal.aborted ? new Error('le service météo met trop de temps à répondre') : e; }
  finally { clearTimeout(t); }
  if (!r.ok || j.error) {
    const why = String(j.reason || '');
    if (r.status === 429 || /limit exceeded/i.test(why)) throw new Error('le service météo est saturé pour cette connexion, réessaie dans un moment');
    throw new Error(why || ('HTTP ' + r.status));
  }
  return j;
}
const pick = (h, v, id) => h[v + '_' + id] ?? h[v];
async function fetchModel(m, p) {
  const j = await getJSON(`${API}?latitude=${p.lat}&longitude=${p.lon}&hourly=${VARS.join(',')}&models=${m.id}&forecast_days=10&timezone=auto`);
  const h = j.hourly || {};
  const out = { id: m.id, time: h.time || [], off: j.utc_offset_seconds || 0, elev: j.elevation };
  for (const v of VARS) out[v] = fillGaps(pick(h, v, m.id) || [], /precipitation|snowfall|weather_code/.test(v) ? 0 : 6, v === 'wind_direction_10m');
  if (!out.temperature_2m.some(x => x != null)) throw new Error('pas de données ici');
  return out;
}
/* Bouche les trous des modèles 3- ou 6-horaires par interpolation (jamais pour la pluie) */
function fillGaps(a, max, circ) {
  if (!max) return a;
  const o = a.slice(); let last = -1;
  for (let i = 0; i < o.length; i++) {
    if (o[i] == null) continue;
    if (last >= 0 && i - last > 1 && i - last <= max) {
      for (let k = last + 1; k < i; k++) {
        const f = (k - last) / (i - last);
        if (circ) { let d = ((o[i] - o[last] + 540) % 360) - 180; o[k] = (o[last] + d * f + 360) % 360; }
        else o[k] = o[last] + (o[i] - o[last]) * f;
      }
    }
    last = i;
  }
  return o;
}
/* Montagne : la même prévision recalculée à plusieurs altitudes + vents et températures en altitude */
async function fetchMountain(p, elev) {
  const base = Math.max(0, Math.round(elev || 0));
  const lv = [base, ...[1000, 1500, 2000, 2500, 3000].filter(e => e > base + 250)].slice(0, 6);
  const q = n => Array(lv.length).fill(n).join(',');
  const j = await getJSON(`${API}?latitude=${q(p.lat)}&longitude=${q(p.lon)}&elevation=${lv.join(',')}&hourly=temperature_2m,precipitation,snowfall,wind_speed_10m,wind_gusts_10m,wind_direction_10m,cloud_cover,freezing_level_height,temperature_850hPa,wind_speed_850hPa,wind_direction_850hPa,wind_speed_700hPa,wind_direction_700hPa,cloud_cover_low&forecast_days=3&timezone=auto`);
  const arr = Array.isArray(j) ? j : [j];
  return { lv, sites: arr.map(x => x.hourly), off: arr[0].utc_offset_seconds || 0 };
}
/* Ensemble ECMWF : 51 scénarios pour de vraies probabilités */
async function fetchEns(p) {
  const j = await getJSON(`https://ensemble-api.open-meteo.com/v1/ensemble?latitude=${p.lat}&longitude=${p.lon}&hourly=precipitation,temperature_2m&models=ecmwf_ifs025&forecast_days=10&timezone=auto`);
  const h = j.hourly || {}, ks = Object.keys(h);
  const pr = ks.filter(k => k.startsWith('precipitation')).map(k => h[k]);
  const tp = ks.filter(k => k.startsWith('temperature_2m')).map(k => fillGaps(h[k], 6));
  if (!pr.length) throw new Error('ensemble vide');
  return { time: h.time, pr, tp };
}
async function fetchBase(p) {
  return getJSON(`${API}?latitude=${p.lat}&longitude=${p.lon}&daily=sunrise,sunset,uv_index_max,sunshine_duration&hourly=freezing_level_height,visibility,dew_point_2m,uv_index,snow_depth&forecast_days=10&timezone=auto`);
}
async function fetchNowcast(p) {
  const u = `${API}?latitude=${p.lat}&longitude=${p.lon}&minutely_15=precipitation,snowfall&forecast_days=1&timezone=auto`;
  try {
    const j = await getJSON(u + '&models=meteofrance_arome_france_hd');
    const m = j.minutely_15 || {};
    const pr = pick(m, 'precipitation', 'meteofrance_arome_france_hd') || [];
    if (pr.some(x => x != null)) return { time: m.time, pr, sn: pick(m, 'snowfall', 'meteofrance_arome_france_hd') || [], src: 'AROME HD 15 min', off: j.utc_offset_seconds };
  } catch (e) {}
  const j = await getJSON(u);
  const m = j.minutely_15 || {};
  return { time: m.time, pr: m.precipitation || [], sn: m.snowfall || [], src: 'meilleur modèle disponible', off: j.utc_offset_seconds };
}

/* ---------- Mélange des modèles ---------- */
function wmedian(list) {
  const s = list.filter(([v]) => v != null).sort((a, b) => a[0] - b[0]), tot = s.reduce((a, [, w]) => a + w, 0);
  let acc = 0; for (const [v, w] of s) { acc += w; if (acc >= tot / 2) return v; } return null;
}
function blend(raw, base, ens) {
  const ref = raw.reduce((a, b) => (b.time.length > a.time.length ? b : a));
  const T = ref.time, off = ref.off;
  const idx = raw.map(m => { const map = new Map(m.time.map((t, i) => [t, i])); return T.map(t => map.get(t)); });
  const nk = nowKey(off); let i0 = T.findIndex(t => t.slice(0, 13) === nk); if (i0 < 0) i0 = 0;
  const leadOf = i => Math.max(0, i - i0);
  // Ensemble : probabilité de pluie et fourchette de température, heure par heure
  const E = new Map();
  if (ens && ens.time) ens.time.forEach((t, j) => {
    const p = ens.pr.map(a => a[j]).filter(v => v != null), tt = ens.tp.map(a => a[j]).filter(v => v != null).sort((a, b) => a - b);
    E.set(t, { prob: p.length >= 10 ? p.filter(v => v >= 0.1).length / p.length : null, t10: tt.length >= 10 ? tt[Math.floor(tt.length * 0.1)] : null, t90: tt.length >= 10 ? tt[Math.floor(tt.length * 0.9)] : null });
  });
  const H = T.map((t, i) => {
    const L = {}; VARS.forEach(v => (L[v] = []));
    const per = {}, lead = leadOf(i);
    // modèle trop éloigné des autres : poids réduit
    const tv0 = raw.map((m, k) => { const j = idx[k][i]; return j == null ? null : m.temperature_2m[j]; });
    const okT = tv0.filter(v => v != null).sort((a, b) => a - b);
    const med = okT.length ? okT[Math.floor(okT.length / 2)] : 0;
    const mad = okT.length ? [...okT.map(v => Math.abs(v - med))].sort((a, b) => a - b)[Math.floor(okT.length / 2)] * 1.48 : 0;
    raw.forEach((m, k) => {
      const j = idx[k][i]; if (j == null) return;
      let w = LW(m.id, lead); if (!w) return;
      const tv = m.temperature_2m[j];
      if (tv == null) return;
      let ww = LWW(m.id, lead);
      if (okT.length >= 4 && Math.abs(tv - med) > Math.max(3, 3 * mad)) { w *= 0.25; ww *= 0.25; }
      per[m.id] = { temp: tv, pr: m.precipitation[j], wg: m.wind_gusts_10m[j], ws: m.wind_speed_10m[j] };
      VARS.forEach(v => { const x = m[v][j]; if (x != null) L[v].push([x, /^wind/.test(v) ? ww : w]); });
    });
    const n = L.temperature_2m.length;
    if (!n) return null;
    const totW = L.precipitation.reduce((s, [, w]) => s + w, 0) || 1;
    const wet = L.precipitation.filter(([x]) => x >= 0.1).reduce((s, [, w]) => s + w, 0) / totW;
    const codes = L.weather_code, cw = codes.reduce((s, [, w]) => s + w, 0) || 1;
    let vx = 0, vy = 0;
    raw.forEach((m, k) => { const j = idx[k][i]; if (j == null) return; const d = m.wind_direction_10m[j], s = m.wind_speed_10m[j]; if (d == null || s == null) return; const w = LWW(m.id, lead) * (s + 0.5); vx += Math.sin(d * Math.PI / 180) * w; vy += Math.cos(d * Math.PI / 180) * w; });
    const temps = L.temperature_2m.map(([x]) => x);
    const o = {
      t, n, per,
      temp: wmean(L.temperature_2m), tsd: wsd(L.temperature_2m), tmin: Math.min(...temps), tmax: Math.max(...temps),
      feels: wmean(L.apparent_temperature), rh: wmean(L.relative_humidity_2m),
      pr: L.precipitation.length ? 0.5 * wmean(L.precipitation) + 0.5 * wmedian(L.precipitation) : 0,
      prob: (E.get(t)?.prob != null && lead > 6) ? 0.6 * E.get(t).prob + 0.4 * wet : wet,
      e10: E.get(t)?.t10 ?? null, e90: E.get(t)?.t90 ?? null,
      snow: wmean(L.snowfall) || 0,
      cloud: wmean(L.cloud_cover) ?? 50, ws: wmean(L.wind_speed_10m), wg: Math.max(wmean(L.wind_gusts_10m) ?? 0, (wmean(L.wind_speed_10m) ?? 0) * 1.25),
      wgMax: L.wind_gusts_10m.length ? Math.max(...L.wind_gusts_10m.map(([x]) => x)) : null,
      wd: (Math.atan2(vx, vy) * 180 / Math.PI + 360) % 360,
      pres: wmean(L.pressure_msl),
      thunder: codes.filter(([c]) => c >= 95).reduce((s, [, w]) => s + w, 0) / cw,
      fog: codes.filter(([c]) => c === 45 || c === 48).reduce((s, [, w]) => s + w, 0) / cw
    };
    o.kind = kindOf(o);
    return o;
  });

  // Jours
  const sun = {};
  if (base && base.daily) base.daily.time.forEach((d, i) => (sun[d] = { rise: base.daily.sunrise[i], set: base.daily.sunset[i], uv: base.daily.uv_index_max[i], shine: (base.daily.sunshine_duration || [])[i] }));
  const byDay = new Map();
  H.forEach(o => { if (!o) return; const d = o.t.slice(0, 10); if (!byDay.has(d)) byDay.set(d, []); byDay.get(d).push(o); });
  const days = [];
  for (const [d, hs] of byDay) {
    if (hs.length < 20) continue;
    const per = {};
    raw.forEach(m => {
      const ii = m.time.map((t, i) => (t.startsWith(d) ? i : -1)).filter(i => i >= 0 && m.temperature_2m[i] != null);
      if (ii.length < 20) return;
      const tt = ii.map(i => m.temperature_2m[i]);
      per[m.id] = {
        tmin: Math.min(...tt), tmax: Math.max(...tt),
        pr: ii.reduce((s, i) => s + (m.precipitation[i] || 0), 0),
        sn: ii.reduce((s, i) => s + (m.snowfall[i] || 0), 0),
        wg: Math.max(...ii.map(i => m.wind_gusts_10m[i] ?? 0))
      };
    });
    const dlead = leadOf(T.indexOf(hs[0].t)) + 12;
    for (const id of Object.keys(per)) if (!LW(id, dlead)) delete per[id];
    const pl = k => Object.entries(per).map(([id, v]) => [v[k], LW(id, dlead)]);
    const pw = pl('pr'), tw = pl('tmax'), gw = Object.entries(per).map(([id, v]) => [v.wg, LWW(id, dlead)]);
    const totW = pw.reduce((s, [, w]) => s + w, 0) || 1;
    let prob = pw.filter(([x]) => x >= 1).reduce((s, [, w]) => s + w, 0) / totW;
    // ensemble : part des 51 scénarios avec au moins 1 mm, fourchette des maximales
    let ens1 = null, eMax = null;
    if (ens && ens.time) {
      const jj = ens.time.map((tt, j) => (tt.startsWith(d) ? j : -1)).filter(j => j >= 0);
      if (jj.length >= 8) {
        const sums = ens.pr.map(a => jj.reduce((s, j) => s + (a[j] || 0), 0));
        ens1 = sums.filter(v => v >= 1).length / sums.length;
        const mx = ens.tp.map(a => Math.max(...jj.map(j => a[j] ?? -99))).filter(v => v > -90).sort((a, b) => a - b);
        if (mx.length >= 10) eMax = [mx[Math.floor(mx.length * 0.1)], mx[Math.floor(mx.length * 0.9)]];
      }
    }
    if (ens1 != null) prob = dlead > 36 ? 0.65 * ens1 + 0.35 * prob : 0.35 * ens1 + 0.65 * prob;
    const temps = hs.map(o => o.temp);
    const dayH = hs.filter(o => +o.t.slice(11, 13) >= 8 && +o.t.slice(11, 13) <= 19);
    const dd = {
      d, hs, per, prob,
      tmin: wmean(pl('tmin')) ?? Math.min(...temps), tmax: wmean(tw) ?? Math.max(...temps),
      pr: pw.length ? 0.5 * wmean(pw) + 0.5 * wmedian(pw) : hs.reduce((s, o) => s + o.pr, 0),
      ens1, eMax,
      sn: wmean(pl('sn')) ?? 0,
      wg: wmean(gw) ?? Math.max(...hs.map(o => o.wg || 0)),
      ws: Math.max(...hs.map(o => o.ws || 0)),
      sun: sun[d] || null,
      n: Object.keys(per).length
    };
    const agg = {
      thunder: Math.max(...dayH.map(o => o.thunder)), pr: dd.pr / 6, prob: Math.max(prob, Math.max(...dayH.map(o => o.prob)) * 0.8),
      wg: dd.wg >= 70 ? dd.wg : 0, snow: dd.sn / 6, temp: wmean(dayH.map(o => [o.temp, 1])), fog: wmean(dayH.map(o => [o.fog, 1])), cloud: wmean(dayH.map(o => [o.cloud, 1]))
    };
    dd.cloud = agg.cloud;
    dd.kind = dd.pr >= 1 && prob >= 0.35 ? kindOf({ ...agg, pr: Math.max(agg.pr, 0.2) }) : kindOf({ ...agg, pr: 0 });
    const sdT = eMax ? Math.max(wsd(tw), (eMax[1] - eMax[0]) / 2.56) : wsd(tw);
    dd.conf = confidence(sdT, prob, dd.pr, wsd(gw), dd.n);
    days.push(dd);
  }
  return { H: H.filter(Boolean), days, off, elev: ref.elev, models: raw.map(m => m.id), ens: !!(ens && ens.time) };
}
function confidence(sdT, prob, pr, sdW, n) {
  let s = 100;
  s -= Math.min(35, sdT * 11);
  const dis = 1 - Math.abs(2 * prob - 1);
  s -= 35 * dis * (pr >= 1 ? 1 : 0.4);
  s -= Math.min(20, sdW * 0.7);
  if (n < 3) s -= 12;
  return Math.max(5, Math.min(100, Math.round(s)));
}
const confLbl = c => (c >= 75 ? 'Élevée' : c >= 50 ? 'Moyenne' : 'Faible');
const confCol = c => (c >= 75 ? '#4fc1c6' : c >= 50 ? '#f7e463' : '#e8452c');

/* ---------- Chargement ---------- */
let loading = null;
/* Un seul chargement compte : le dernier demandé. Si on change de ville en cours de route,
   la réponse de l'ancienne ville est gardée en mémoire mais jamais affichée. */
let loadingFor = null, loadSeq = 0;
function load(force) {
  if (!place) { show('lieux'); return Promise.resolve(); }
  if (loading && same(loadingFor, place)) return loading;
  const p = place, seq = ++loadSeq;
  loadingFor = p;
  const job = doLoad(force, p, () => seq === loadSeq).finally(() => { if (loading === job) loading = null; });
  return loading = job;
}
async function doLoad(force, p, actuel) {
  $('err').classList.add('hidden');
  const key = 'mm_cache_' + p.lat.toFixed(3) + '_' + p.lon.toFixed(3);
  const c = LS.get(key, null);
  const setMt = v => { if (actuel()) mtState = v; };
  try {
    let pack;
    if (!force && c && Date.now() - c.at < 10 * 60e3) {
      pack = c;
      // anciennes prévisions enregistrées sans la montagne : on va la chercher à part
      if (!c.mt && c.raw && c.raw[0]) { setMt('loading'); fetchMountain(p, c.raw[0].elev).then(mt => { c.mt = mt; saveCache(key, c); if (actuel()) { mtState = 'ok'; renderMountain(mt); } }).catch(e => { if (actuel()) { mtState = 'err:' + e.message; renderMountain(null); } }); }
    }
    else {
      if (c) render(c); // affiche l'ancien en attendant
      else if (D) { // autre ville encore à l'écran : on l'estompe pour ne pas la confondre avec la nouvelle
        document.body.classList.add('attente');
        $('lieu-nom').textContent = p.name; $('lieu-sub').textContent = p.sub || ''; $('hero-t').textContent = '--°';
      }
      $('hero-desc').textContent = 'Mise à jour…';
      const res = await Promise.allSettled(MODELS.map(m => fetchModel(m, p)));
      const raw = res.filter(r => r.status === 'fulfilled').map(r => r.value);
      if (!raw.length) throw new Error(res[0].reason?.message || 'le service météo ne répond pas');
      setMt('loading');
      let mtErr = null;
      const [base, nc, ens, mt] = await Promise.all([fetchBase(p).catch(() => null), fetchNowcast(p).catch(() => null), fetchEns(p).catch(() => null), fetchMountain(p, raw[0].elev).catch(e => { mtErr = e; return null; })]);
      setMt(mtErr ? 'err:' + mtErr.message : 'ok');
      pack = { at: Date.now(), raw, base, nc, ens, mt };
      saveCache(key, pack);
    }
    if (actuel()) render(pack);
  } catch (e) {
    if (!actuel()) return;
    if (c) { render(c); err('Mise à jour impossible : affichage des dernières prévisions enregistrées (' + new Date(c.at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) + ').'); }
    else { $('hero-desc').textContent = 'Météo indisponible'; err('Impossible de charger la météo : ' + e.message + '. Touche le bouton Actualiser en haut pour réessayer.'); }
  }
}
function err(t) { const e = $('err'); e.textContent = t; e.classList.remove('hidden'); }

/* ---------- Affichage ---------- */
function nowKey(off) { return new Date(Date.now() + off * 1000).toISOString().slice(0, 13); }
function isNight(t, day) {
  if (!day || !day.sun) { const h = +t.slice(11, 13); return h < 7 || h >= 19; }
  const k = t.slice(0, 13);
  return k < day.sun.rise.slice(0, 13) || k > day.sun.set.slice(0, 13);
}
function render(pack) {
  D = blend(pack.raw, pack.base, pack.ens);
  document.body.classList.remove('attente');
  D.nc = pack.nc; D.at = pack.at;
  const H = D.H, nk = nowKey(D.off);
  let i0 = H.findIndex(o => o.t.slice(0, 13) === nk); if (i0 < 0) i0 = 0;
  const cur = H[i0], today = D.days.find(d => d.d === cur.t.slice(0, 10)) || D.days[0];
  const dayOf = t => D.days.find(d => d.d === t.slice(0, 10));

  $('lieu-nom').textContent = place.name;
  $('lieu-sub').textContent = [D.elev != null ? Math.round(D.elev) + ' m' : '', place.sub].filter(Boolean).join(' · ');

  // Héros
  $('hero-t').textContent = r0(cur.temp) + '°';
  
  LS.set(sumKey(place), { t: r0(cur.temp), k: cur.kind, n: isNight(cur.t, today) });
  renderCities();
  { const nt = isNight(cur.t, today); let w = weatherWord(cur.kind, cur.cloud); if (nt && cur.kind === 'clear') w = ['Ciel clair', 'sun']; $('hero-desc').textContent = w[0]; }
  $('hero-ress').textContent = `Ressenti ${r0(cur.feels)}°, entre ${r0(today?.tmin)}° et ${r0(today?.tmax)}° aujourd’hui`;
  const next24 = H.slice(i0, i0 + 24);
  const pr24 = next24.reduce((s, o) => s + o.pr, 0);
  const chips = [
    `${ARROW(cur.wd)} Vent ${dirTxt(cur.wd)} ${r0(cur.ws)} km/h`,
    `Rafales ${r0(cur.wg)} km/h${cur.wgMax > cur.wg + 10 ? ' (jusqu’à ' + r0(cur.wgMax) + ')' : ''}`,
    `Humidité ${r0(cur.rh)} %`,
    ``,
    today?.sun ? `Soleil ${today.sun.rise.slice(11, 16)} – ${today.sun.set.slice(11, 16)}` : '',
    today?.sun?.uv != null ? `UV ${r0(today.sun.uv)}` : '',
    cur.pres ? `${r0(cur.pres)} hPa` : ''
  ].filter(Boolean);
  const sn24 = next24.reduce((s, o) => s + o.snow, 0);
  $('hero-chips').innerHTML = `<span class="chip tot">${pr24 >= 0.1 || sn24 >= 0.3 ? 'Prochaines 24 h ' + mmBadge(pr24, sn24, true) : 'Pas de pluie sur 24 h'}</span>` +
    (today && (today.pr >= 0.1 || today.sn >= 0.3) ? `<span class="chip tot">Aujourd’hui ${mmBadge(today.pr, today.sn, true)}</span>` : '') +
    chips.filter(Boolean).map(c => `<span class="chip">${c}</span>`).join('');

  $('hero-facts').innerHTML = faits([
    ['Rafales', `${ARROW(cur.wd)}<span class="${gc(cur.wg)}">${r0(cur.wg)}</span><small>km/h</small>`, `vent moyen ${r0(cur.ws)}`],
    sn24 >= 0.3 ? ['Neige', `${r1(sn24)}<small>cm</small>`, 'sur 24 h'] : ['Pluie', pr24 >= 0.1 ? `${r1(pr24)}<small>mm</small>` : 'Aucune', 'sur 24 h'],
    ['Humidité', `${r0(cur.rh)}<small>%</small>`, cur.rh >= 90 ? 'air saturé' : cur.rh <= 35 ? 'air sec' : 'normale']]);
  { const m = ['hero-t', 'hero-desc', 'hero-ress', 'hero-facts'].map(id => [id, $(id).innerHTML]);
    heroMaintenant = () => { m.forEach(([id, h]) => { $(id).innerHTML = h; }); setSky(cur, today); }; }

  // Confiance (24 h à venir)
  const sdT = wmean(next24.map(o => [o.tsd, 1])) || 0;
  const probs = next24.map(o => o.prob), pmax = Math.max(...probs);
  const cf = confidence(sdT, pmax, pr24, wmean(next24.map(o => [o.wgMax - o.wg, 1])) || 0, cur.n);
  $('conf-i').style.background = confCol(cf);
  $('conf-v').textContent = 'Confiance ' + confLbl(cf).toLowerCase();
  $('conf-txt').textContent = pmax > 0.2 && pmax < 0.8 ? 'La pluie reste incertaine sur les prochaines 24 h.' : cf >= 75 ? 'Tu peux compter dessus pour les prochaines 24 h.' : 'Ça peut encore bouger sur les prochaines 24 h.';
  renderBrief(i0, today, dayOf);
  renderPeriods(perSel, i0, dayOf);

  setSky(cur, today);
  paysage(H.slice(i0, i0 + 25), dayOf);
  renderHours(i0, dayOf);
  // Pluie dans l'heure
  renderNowcast();
  renderAlerts(i0);
  renderDetails(pack.base, cur, today, i0);
  renderMountain(pack.mt);

  // 12 h
  const hrs = H.slice(i0, i0 + 48);
  $('hours').innerHTML = strip(H.slice(i0, i0 + 13).map((o, k) => [o, k === 0, isNight(o.t, dayOf(o.t))]));
  drawChart(hrs);

  // 10 jours
  const lo = Math.min(...D.days.map(d => d.tmin)), hi = Math.max(...D.days.map(d => d.tmax)), sp = Math.max(1, hi - lo);
  if (!D.days.some(d => d.d === selDay)) selDay = D.days[0]?.d;
  $('days').innerHTML = daysStrip(D.days, cur.t.slice(0, 10), lo, hi);
  openDay();

  // Sources
  const ok = MODELS.filter(m => D.models.includes(m.id)), ko = MODELS.filter(m => !D.models.includes(m.id));
  $('sources').innerHTML = `<b style="color:var(--ink)">Modèles utilisés ici :</b> ${ok.map(m => esc(m.nom)).join(', ')}.` +
    (ko.length ? ` Non disponibles à cet endroit : ${ko.map(m => esc(m.nom)).join(', ')}.` : '') +
    `<br>Comment c'est calculé : chaque modèle compte selon l'échéance où il est le meilleur (AROME et ICON-CH1 à moins de 2 jours, ECMWF et son IA AIFS au-delà). Pour le vent, les modèles fins qui voient le relief comptent encore plus. Un modèle trop éloigné des autres est mis de côté. La pluie mélange moyenne et médiane pour ne pas suivre un modèle isolé.` +
    (D.ens ? `<br>Probabilités : 51 scénarios de l’ensemble ECMWF.` : '') + `<br>Mise à jour : ${new Date(D.at).toLocaleString('fr-FR', { weekday: 'short', hour: '2-digit', minute: '2-digit' })}.` +
    `<br>Données : <a href="https://open-meteo.com/" style="color:var(--ink)">Open-Meteo.com</a> (CC BY 4.0), Météo-France, ECMWF, DWD, Met Office, NOAA. Radar : <a href="https://www.rainviewer.com/" style="color:var(--ink)">RainViewer</a>. Version ${VERSION}.`;
}

/* ---------- La montagne des 24 heures ----------
   La ligne de crête est la courbe des températures. On fait glisser le doigt dessus :
   le ciel, le soleil ou la lune, le vent et tous les chiffres passent à l'heure choisie. */
let pay = null;
function paysage(hs, dayOf) {
  pay = { hs, dayOf, k: 0 };
  dessinePaysage();
  $('hero-now').classList.add('hidden');
}
function dessinePaysage() {
  if (!pay || !pay.hs.length) return;
  const { hs, dayOf } = pay, sv = $('crete'), W = $('hero').clientWidth + 40, n = hs.length, HT = 330;
  if (W < 100) return;
  const ts = hs.map(o => o.temp), hi = Math.max(...ts), lo = Math.min(...ts), sp = Math.max(5, hi - lo), mid = (hi + lo) / 2;
  const X = k => 24 + (W - 48) * k / Math.max(1, n - 1), Y = t => 78 - (t - mid) / sp * 88;
  const P = hs.map((o, k) => [X(k), Y(o.temp)]), f = v => v.toFixed(1);
  pay.P = P;
  const crete = P.map(p => f(p[0]) + ' ' + f(p[1])).join('L'), sol = `M-1500 ${f(P[0][1] + 24)}L-60 ${f(P[0][1] + 10)}L${crete}L${W + 60} ${f(P[n - 1][1] + 10)}L${W + 1500} ${f(P[n - 1][1] + 24)}V${HT}H-1500Z`;
  // facettes : chaque versant prend la lumière ou l'ombre
  const fac = P.slice(1).map((b, i) => { const a = P[i], d = b[1] - a[1], bas = 46 + (i * 37) % 52; return `<path d="M${f(a[0])} ${f(a[1])}L${f(b[0])} ${f(b[1])}L${f(b[0] - 9 + (i * 13) % 20)} ${f(b[1] + bas)}L${f(a[0] - 4)} ${f(a[1] + bas * .5)}Z" fill="${d > 0 || (d === 0 && i % 2) ? '#04121f' : '#fff'}" opacity="${i % 2 ? .1 : .19}"/>`; }).join('');
  const nuit = hs.map((o, k) => isNight(o.t, dayOf(o.t)) ? `<rect x="${f(X(k - .5))}" y="0" width="${f(X(1) - X(0) + .6)}" height="${HT}"/>` : '').join('');
  const pluie = hs.map((o, k) => { const q = o.pr + o.snow; if (q < 0.1) return ''; const h = Math.min(96, 22 + q * 26); return `<rect class="${o.snow > 0.05 ? 'sn' : 'pl'}" x="${f(X(k) - 4)}" y="${f(P[k][1] - h)}" width="8" height="${f(h)}" rx="4"/>`; }).join('');
  const kh = ts.indexOf(hi), kl = ts.indexOf(lo), lab = (k, t) => `<text class="pt" x="${f(Math.max(30, Math.min(W - 30, X(k))))}" y="${f(P[k][1] - 13)}">${r0(t)}°</text>`;
  const rep = []; for (let k = 2; k < n - 1; k += 4) rep.push(k);
  sv.setAttribute('viewBox', `0 0 ${W} ${HT}`);
  sv.innerHTML = `<defs><linearGradient id="gt" gradientUnits="userSpaceOnUse" x1="${X(0)}" x2="${X(n - 1)}" y1="0" y2="0">${hs.map((o, k) => `<stop offset="${(k / (n - 1)).toFixed(3)}" stop-color="${tColor(o.temp)}"/>`).join('')}</linearGradient>
    <linearGradient id="gf" x1="0" x2="0" y1="0" y2="1"><stop offset=".08" stop-color="#071a29" stop-opacity=".1"/><stop offset=".62" stop-color="#071a29"/></linearGradient>
    <linearGradient id="gp" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#bfe6ff" stop-opacity="0"/><stop offset="1" stop-color="#d9f1ff"/></linearGradient><clipPath id="cs"><path d="${sol}"/></clipPath></defs>
    ${pluie}<path d="${sol}" fill="url(#gt)"/><g clip-path="url(#cs)">${fac}<g fill="#030b1c" opacity=".42">${nuit}</g><rect x="-1500" y="0" width="${W + 3000}" height="${HT}" fill="url(#gf)"/></g>
    <path d="M${crete}" class="ligne"/>${kh > 1 && kh < n - 1 ? lab(kh, hi) : ''}${kl !== kh && kl > 1 && Math.abs(kl - kh) > 2 ? lab(kl, lo) : ''}
    <g id="curseur"><path d="M0 0V${HT}" class="fil"/><circle r="10"/><circle r="4.5" class="c"/></g>`;
  $('reperes').innerHTML = rep.map(k => `<div style="left:${(X(k) / W * 100).toFixed(2)}%">${ic(hs[k].kind, isNight(hs[k].t, dayOf(hs[k].t)))}<span>${hh(hs[k].t)}</span></div>`).join('');
  curseur();
}
function curseur() {
  const [x, y] = pay.P[pay.k], c = $('curseur'), o = pay.hs[pay.k];
  c.setAttribute('transform', `translate(${x.toFixed(1)} 0)`);
  c.querySelectorAll('circle').forEach(e => e.setAttribute('cy', y.toFixed(1)));
  c.querySelector('.fil').setAttribute('d', `M0 ${y.toFixed(1)}V200`);
  const g = $('glisse'); g.setAttribute('aria-valuemax', pay.hs.length - 1); g.setAttribute('aria-valuenow', pay.k);
  g.setAttribute('aria-valuetext', `${hh(o.t)}, ${r0(o.temp)} degrés, rafales ${r0(o.wg)} km/h`);
}
function voirHeure(k) {
  k = Math.max(0, Math.min(pay.hs.length - 1, k)); if (k === pay.k) return;
  pay.k = k; LS.set('mm_glisse', 1); $('glisse-aide').classList.add('hidden');
  if (k === 0) { const y = scrollY; heroMaintenant(); $('hero-now').classList.add('hidden'); curseur(); scrollTo(0, y); return; }
  const o = pay.hs[k], jour = pay.dayOf(o.t), nt = isNight(o.t, jour), dem = o.t.slice(0, 10) !== pay.hs[0].t.slice(0, 10);
  $('hero-t').textContent = r0(o.temp) + '°';
  $('hero-desc').textContent = nt && o.kind === 'clear' ? 'Ciel clair' : weatherWord(o.kind, o.cloud)[0];
  $('hero-ress').textContent = `${dem ? 'Demain' : 'Aujourd’hui'} à ${+o.t.slice(11, 13)} h, ressenti ${r0(o.feels)}°`;
  $('hero-facts').innerHTML = faits([
    ['Rafales', `${ARROW(o.wd)}<span class="${gc(o.wg)}">${r0(o.wg)}</span><small>km/h</small>`, `vent moyen ${r0(o.ws)}`],
    o.snow >= 0.1 ? ['Neige', `${r1(o.snow)}<small>cm</small>`, 'sur l’heure'] : ['Pluie', o.pr >= 0.1 ? `${r1(o.pr)}<small>mm</small>` : 'Aucune', 'sur l’heure'],
    ['Humidité', `${r0(o.rh)}<small>%</small>`, o.rh >= 90 ? 'air saturé' : o.rh <= 35 ? 'air sec' : 'normale']]);
  setSky(o, jour); $('hero-now').classList.remove('hidden'); curseur();
}
const faits = l => l.map(([k, v, t]) => `<div><dt>${k}</dt><dd><b>${v}</b><span>${t}</span></dd></div>`).join('');
let heroMaintenant = () => {};
{
  const g = $('glisse'); let on = false;
  const va = e => { const b = g.getBoundingClientRect(); if (pay) voirHeure(Math.round((e.clientX - b.left - 24) / (b.width - 48) * (pay.hs.length - 1))); };
  g.addEventListener('pointerdown', e => { on = true; try { g.setPointerCapture(e.pointerId); } catch (x) {} va(e); });
  g.addEventListener('pointermove', e => { if (on) va(e); });
  ['pointerup', 'pointercancel'].forEach(v => g.addEventListener(v, () => { on = false; }));
  g.addEventListener('keydown', e => { const d = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1 }[e.key]; if (d && pay) { e.preventDefault(); voirHeure(pay.k + d); } });
  $('hero-now').addEventListener('click', () => voirHeure(0));
  if (LS.get('mm_glisse', 0)) $('glisse-aide').classList.add('hidden');
  let w = 0; new ResizeObserver(() => { const v = $('hero').clientWidth; if (v && v !== w) { w = v; dessinePaysage(); } }).observe($('hero'));
}

function renderNowcast() {
  const nc = D.nc, card = $('nc-card');
  if (!nc || !nc.time) { card.classList.add('hidden'); return; }
  const now = new Date(Date.now() + (nc.off || D.off) * 1000).toISOString().slice(0, 16);
  let s = nc.time.findIndex(t => t > now); s = Math.max(0, s - 1);
  const sl = nc.time.slice(s, s + 8).map((t, k) => ({ t, pr: nc.pr[s + k] || 0, sn: nc.sn[s + k] || 0 }));
  if (!sl.length) { card.classList.add('hidden'); return; }
  if (!sl.some(o => o.pr >= 0.05 || o.sn > 0)) { card.classList.add('hidden'); return; }
  card.classList.remove('hidden');
  const mx = Math.max(0.4, ...sl.map(o => o.pr));
  $('nowcast-bars').innerHTML = sl.map(o => `<i title="${o.t.slice(11, 16)} : ${r1(o.pr)} mm" style="height:${Math.max(3, o.pr / mx * 100)}%;${o.sn > 0 ? 'background:#eef2ff' : o.pr < 0.05 ? 'background:var(--line)' : ''}"></i>`).join('');
  $('nc-axis').innerHTML = `<span>${sl[0].t.slice(11, 16)}</span><span>${sl[Math.floor(sl.length / 2)].t.slice(11, 16)}</span><span>${sl.at(-1).t.slice(11, 16)}</span>`;
  const first = sl.find(o => o.pr >= 0.05);
  const tot = sl.reduce((a, o) => a + o.pr, 0);
  $('nc-title').textContent = 'Pluie dans les 2 heures';
  $('nc-txt').textContent = first
    ? `${first.sn > 0 ? 'Neige' : 'Pluie'} ${first === sl[0] ? 'en cours' : 'vers ' + first.t.slice(11, 16)} · ${r1(tot)} mm au total`
    : 'Pas de précipitations prévues';
}

/* ---------- En bref : la journée en quelques phrases ---------- */
const isTramontaneZone = p => p && p.lat > 42.2 && p.lat < 43.4 && p.lon > 1.7 && p.lon < 3.4;
function renderBrief(i0, today, dayOf) {
  const H = D.H, nx = H.slice(i0, i0 + 24), out = [];
  const hr = o => o.t.slice(11, 13) + ' h';
  const wetH = o => (o.pr >= 0.2 && o.prob >= 0.4) || o.snow >= 0.1;
  const first = nx.findIndex(wetH);
  if (first < 0) out.push(['soleil-nuage', nx.some(o => o.pr >= 0.1) ? 'Quelques gouttes possibles, mais <b class="ok">pas de vraie pluie</b> d’ici 24 h.' : '<b class="ok">Pas de pluie</b> prévue dans les 24 prochaines heures.']);
  else {
    let end = first; while (end + 1 < nx.length && wetH(nx[end + 1])) end++;
    const seg = nx.slice(first, end + 1), tot = seg.reduce((s, o) => s + o.pr, 0), sn = seg.reduce((s, o) => s + o.snow, 0);
    const snowy = sn >= 0.5 && sn * 0.7 >= tot * 0.5, mx = Math.max(...seg.map(o => o.pr));
    const what = snowy ? 'Neige' : mx >= 4 ? 'Forte pluie' : mx >= 1 ? 'Pluie' : 'Pluie faible';
    const when = first === 0 ? 'en ce moment' : 'à partir de ' + hr(nx[first]);
    const till = end < nx.length - 1 ? ', jusqu’à ' + hr(nx[end + 1]) + ' environ' : '';
    out.push([snowy ? 'neige' : mx >= 4 ? 'pluie' : 'averses', `<b class="${snowy ? 'sn' : 'rn'}">${what}</b> ${when}${till} : <b class="${snowy ? 'sn' : 'rn'}">${snowy ? r1(sn) + ' cm' : r1(tot) + ' mm'}</b> au total.`]);
  }
  const rest = nx.filter(o => o.t.slice(0, 10) === nx[0].t.slice(0, 10)), tmx = Math.max(...nx.slice(0, 12).map(o => o.temp));
  const night = nx.filter(o => { const h = +o.t.slice(11, 13); return h >= 21 || h <= 8; }), tmn = night.length ? Math.min(...night.map(o => o.temp)) : null;
  const tc = v => `<b style="color:${tColor(v)}">${r0(v)}°</b>`;
  const tPhrase = +nx[0].t.slice(11, 13) < 15 ? `Jusqu’à ${tc(tmx)} cet après-midi` : `Encore ${tc(nx[0].temp)} en ce moment`;
  out.push(['soleil', tPhrase + (tmn != null ? `, ${tc(tmn)} au plus froid de la nuit${tmn <= 0 ? ' <b class="gl">gel</b>' : ''}.` : '.')]);
  const g = Math.max(...nx.map(o => o.wg || 0)), gi = nx.find(o => o.wg === g);
  const tram = isTramontaneZone(place) && nx.some(o => o.ws >= 25 && o.wd >= 280 && o.wd <= 350);
  if (tram) out.push(['vent', `<b class="wd">Tramontane</b> : rafales jusqu’à <b class="wd">${r0(g)} km/h</b>${gi ? ' vers ' + hr(gi) : ''}.`]);
  else if (g >= 45) out.push(['vent', `Vent de ${dirTxt(gi?.wd)} avec des rafales jusqu’à <b class="wd">${r0(g)} km/h</b>${gi ? ' vers ' + hr(gi) : ''}.`]);
  if (nx.some(o => o.thunder >= 0.3)) { const s = nx.find(o => o.thunder >= 0.3); out.push(['orage', `<b class="st">Risque d’orage</b> vers ${hr(s)}.`]); }
  if (nx.some(o => o.fog >= 0.4)) out.push(['brouillard', '<b>Brouillard</b> possible par moments.']);
  const tm = D.days.find(d => d.d > nx[0].t.slice(0, 10));
  if (tm) out.push([IMG[tm.kind] || 'soleil-nuage', `<b>Demain</b> : <b style="color:${WCOL[weatherWord(tm.kind, tm.cloud)[1]]}">${weatherWord(tm.kind, tm.cloud)[0].toLowerCase()}</b>, ${tc(tm.tmin)} à ${tc(tm.tmax)}${tm.pr >= 0.5 ? ', ' + (tm.sn >= 0.5 ? '<b class="sn">' + r1(tm.sn) + ' cm de neige</b>' : '<b class="rn">' + r1(tm.pr) + ' mm de pluie</b>') : ', <b class="ok">sec</b>'}.`]);
  $('brief').innerHTML = out.map(([im, txt]) => `<li><img src="img/${im}.webp" alt="">${'<span>' + txt + '</span>'}</li>`).join('');
}

/* ---------- Aujourd'hui / Demain par moments ---------- */
let perSel = 0;
const SLOTS = [['Matin', 6, 12], ['Après-midi', 12, 18], ['Soirée', 18, 24], ['Nuit', 24, 30]];
function renderPeriods(which, i0, dayOf) {
  const days = D.days, d0 = days.findIndex(d => d.d === D.H[i0].t.slice(0, 10)), dd = days[Math.max(0, d0) + which];
  $('periods').innerHTML = dd ? moments(dd) : '';
}
function moments(dd) {
  const all = D.H, s0 = all.findIndex(o => o.t.startsWith(dd.d)), nowT = nowKey(D.off);
  const L = SLOTS.map(([nm, a, b]) => ({ nm, hs: all.slice(s0 + a, s0 + b) })).filter(x => x.hs.length).map(({ nm, hs }) => {
    const tt = hs.map(o => o.temp), sum = k => hs.reduce((s, o) => s + o[k], 0), pr = sum('pr'), sn = sum('snow'), g = Math.max(...hs.map(o => o.wg || 0));
    const agg = { pr: pr / hs.length, prob: Math.max(...hs.map(o => o.prob)), snow: sn / hs.length, temp: wmean(hs.map(o => [o.temp, 1])), thunder: Math.max(...hs.map(o => o.thunder)), fog: wmean(hs.map(o => [o.fog, 1])), cloud: wmean(hs.map(o => [o.cloud, 1])), wg: g };
    const k = kindOf(agg), mid = hs[Math.floor(hs.length / 2)], nt = nm === 'Nuit' || (nm === 'Soirée' && isNight(mid.t, dd));
    let w = weatherWord(k, agg.cloud); if (nt && k === 'clear') w = ['Ciel clair', 'sun'];
    return { nm, k, nt, w, pr, sn, g, wd: mid.wd, t: nm === 'Nuit' ? Math.min(...tt) : Math.max(...tt), past: hs.at(-1).t.slice(0, 13) < nowT };
  });
  const lo = Math.min(...L.map(x => x.t)), sp = Math.max(4, Math.max(...L.map(x => x.t)) - lo), Y = t => 66 - (t - lo) / sp * 34, c = 400 / L.length, P = L.map((x, i) => [c / 2 + i * c, Y(x.t)]);
  const Q = [[0, P[0][1]], ...P, [400, P.at(-1)[1]]], id = 'mo' + (++stripN);
  return `<div class="mo" style="--n:${L.length}"><svg class="mo-c" viewBox="0 0 400 86" preserveAspectRatio="none" aria-hidden="true"><defs><linearGradient id="${id}">${L.map((x, i) => `<stop offset="${(i + .5) / L.length}" stop-color="${tColor(x.t)}"/>`).join('')}</linearGradient></defs><path d="M${smooth(Q)}V86H0Z" fill="url(#${id})" opacity=".16"/><path d="M${smooth(Q)}" fill="none" stroke="url(#${id})" stroke-width="3.5" vector-effect="non-scaling-stroke"/></svg>` + L.map(x => `<div class="pe${x.past ? ' past' : ''}">
      <div class="pe-n">${x.nm}</div>${ic(x.k, x.nt)}
      <div class="pe-z"><b style="top:${(Y(x.t) - 35).toFixed(1)}px">${r0(x.t)}°</b><i style="top:${(Y(x.t) - 5).toFixed(1)}px"></i></div>
      <span class="wtag" style="--wc:${WCOL[x.w[1]]}">${x.w[0]}</span>
      <div class="pe-p">${x.pr >= 0.2 || x.sn >= 0.3 ? mmBadge(x.pr, x.sn) : '<span class="mm dry">Sec</span>'}</div>
      <div class="hc-w ${gc(x.g)}">${ARROW(x.wd)}<b>${r0(x.g)}</b></div><div class="hc-g">km/h</div></div>`).join('') + '</div>';
}
$('per-sel').addEventListener('click', e => {
  const b = e.target.closest('button'); if (!b || !D) return;
  perSel = +b.dataset.p; $('per-sel').querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', x === b));
  const H = D.H, nk = nowKey(D.off); let i0 = H.findIndex(o => o.t.slice(0, 13) === nk); if (i0 < 0) i0 = 0;
  renderPeriods(perSel, i0, t => D.days.find(d => d.d === t.slice(0, 10)));
});

/* ---------- Heure par heure ---------- */
/* Ruban : une colonne par heure, reliées par la courbe des températures */
/* Couleur des rafales : orange dès 50 km/h, rouge dès 80 */
const gc = g => 'g' + (Math.round(g) >= 80 ? 3 : Math.round(g) >= 50 ? 2 : 1);
/* Courbe lissée passant par une suite de points */
const smooth = P => P.map(([x, y], i) => { if (!i) return `${x.toFixed(1)} ${y.toFixed(1)}`; const [u, v] = P[i - 1], m = (u + x) / 2; return `C${m.toFixed(1)} ${v.toFixed(1)} ${m.toFixed(1)} ${y.toFixed(1)} ${x.toFixed(1)} ${y.toFixed(1)}`; }).join('');
/* Ruban des 10 jours : la bande va de la minimale à la maximale, colorée selon la température */
const DW = 64;
function daysStrip(days, today, lo, hi) {
  const ZH = 168, sp = Math.max(6, hi - lo), Y = t => 36 + (hi - t) / sp * 92, X = i => DW / 2 + i * DW, W = days.length * DW;
  const ext = k => { const P = days.map((d, i) => [X(i), Y(d[k])]); return [[0, P[0][1]], ...P, [W, P.at(-1)[1]]]; };
  const up = ext('tmax'), dn = ext('tmin'), y0 = Y(hi), y1 = Y(hi - sp), pm = Math.max(4, ...days.map(d => Math.max(d.pr, d.sn)));
  const st = [0, .25, .5, .75, 1].map(f => `<stop offset="${f}" stop-color="${tColor(hi - sp * f)}"/>`).join('');
  return `<svg class="ds-c" width="${W}" height="${ZH}" viewBox="0 0 ${W} ${ZH}" aria-hidden="true"><defs><linearGradient id="dsg" gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="${y0}" y2="${y1}">${st}</linearGradient></defs>
    <path d="M${smooth(up)}L${smooth(dn.slice().reverse())}Z" fill="url(#dsg)" opacity=".34"/>
    <path d="M${smooth(up)}" fill="none" stroke="url(#dsg)" stroke-width="3.5"/><path d="M${smooth(dn)}" fill="none" stroke="url(#dsg)" stroke-width="3.5"/>
    ${days.map((d, i) => `<circle cx="${X(i)}" cy="${Y(d.tmax).toFixed(1)}" r="4" fill="#fff"/><circle cx="${X(i)}" cy="${Y(d.tmin).toFixed(1)}" r="4" fill="#fff"/>`).join('')}</svg>` + days.map(d => {
    const dt = dateOf(d.d), sn = d.sn >= 0.3, q = sn ? d.sn : d.pr, wet = q >= 0.3, noon = d.hs.find(o => o.t.slice(11, 13) === '14') || d.hs[0];
    return `<button class="dc" data-d="${esc(d.d)}" aria-label="${JOURS_L[dt.getDay()]} ${dt.getDate()}, ${weatherWord(d.kind, d.cloud)[0]}, de ${r0(d.tmin)} à ${r0(d.tmax)} degrés">
      <span class="dc-n"><b>${d.d === today ? 'Auj.' : JOURS_L[dt.getDay()].slice(0, 3)}</b><small>${dt.getDate()}</small></span>
      ${ic(d.kind)}
      <span class="dc-z"><b style="top:${(Y(d.tmax) - 32).toFixed(1)}px">${r0(d.tmax)}°</b><i style="top:${(Y(d.tmin) + 8).toFixed(1)}px">${r0(d.tmin)}°</i></span>
      <span class="dc-p"><i class="${sn ? 'sn' : ''}" style="height:${wet ? Math.max(4, Math.min(1, q / pm) * 30).toFixed(0) : 0}px"></i></span>
      <span class="dc-q${wet ? '' : ' sec'}">${wet ? (q >= 10 ? r0(q) : r1(q)) + (sn ? ' cm' : ' mm') : 'Sec'}</span>
      <span class="hc-w ${gc(d.wg)}">${ARROW(noon.wd)}<b>${r0(d.wg)}</b></span><span class="hc-g">km/h</span>
    </button>`;
  }).join('');
}
const HW = 62;
let stripN = 0;
function strip(list) {
  const tt = list.map(([o]) => o.temp), lo = Math.min(...tt), sp = Math.max(4, Math.max(...tt) - lo), id = 'st' + (++stripN);
  const Y = t => 66 - (t - lo) / sp * 38, X = i => HW / 2 + i * HW, W = list.length * HW;
  let d = '';
  tt.forEach((t, i) => { d += i ? `C${X(i) - HW / 2} ${Y(tt[i - 1]).toFixed(1)} ${X(i) - HW / 2} ${Y(t).toFixed(1)} ${X(i)} ${Y(t).toFixed(1)}` : `M${X(0)} ${Y(t).toFixed(1)}`; });
  const stops = tt.map((t, i) => `<stop offset="${(X(i) / W).toFixed(3)}" stop-color="${tColor(t)}"/>`).join('');
  return `<svg class="st-c" width="${W}" height="86" viewBox="0 0 ${W} 86" aria-hidden="true"><defs><linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="0" x2="${W}">${stops}</linearGradient></defs>
    <path d="M0 86V${Y(tt[0]).toFixed(1)}L${d.slice(1)}H${W}V86Z" fill="url(#${id})" opacity=".13"/><path d="${d}" fill="none" stroke="url(#${id})" stroke-width="3" stroke-linecap="round"/>
    ${tt.map((t, i) => `<circle cx="${X(i)}" cy="${Y(t).toFixed(1)}" r="${list[i][1] ? 5.5 : 3}" fill="${list[i][1] ? '#fff' : tColor(t)}"/>`).join('')}</svg>` + list.map(([o, now, night]) => hourCard(o, now, night, Y(o.temp))).join('');
}
function hourCard(o, now, night, y) {
  const snow = o.snow >= 0.05 && o.temp < 1.5, wet = o.pr >= 0.05 || snow;
  return `<div class="hc${now ? ' now' : ''}">
    <div class="hc-h">${now ? 'Maint.' : hh(o.t)}</div>
    ${ic(o.kind, night)}
    <div class="hc-z"><b style="top:${(y - 31).toFixed(1)}px">${r0(o.temp)}°</b></div>
    <div class="hc-p">${wet ? `<b class="${snow ? 'sn' : ''}">${snow ? r1(o.snow) + ' cm' : r1(o.pr) + ' mm'}</b><small>${Math.round(o.prob * 100)} %</small>` : '<small>Sec</small>'}</div>
    <div class="hc-w ${gc(o.wg)}">${ARROW(o.wd)}<b>${r0(o.wg)}</b></div>
    <div class="hc-g">moy. ${r0(o.ws)}</div>
  </div>`;
}
function renderHours(i0, dayOf) {
  const H = D.H, groups = new Map();
  for (let i = i0; i < H.length; i += (i - i0 < 72 ? 1 : 3)) { const d = H[i].t.slice(0, 10); if (!groups.has(d)) groups.set(d, []); groups.get(d).push([H[i], i === i0]); }
  let html = '';
  for (const [d, list] of groups) {
    const dt = dateOf(d), dd = D.days.find(x => x.d === d), tot = dd ? mmBadge(dd.pr, dd.sn, true) : '';
    html += `<section class="hday"><div class="hgrp"><span>${JOURS_L[dt.getDay()]} ${dt.getDate()} ${MOIS[dt.getMonth()]}</span>${dd ? `<em${tot ? '' : ' class="dryd"'}>${tot ? 'Total ' + tot : 'Journée sèche'}</em>` : ''}</div>
      ${dd ? `<div class="hsum">${ic(dd.kind)}${wTag(dd.kind, dd.cloud, true)}<b style="color:${tColor(dd.tmax)}">${r0(dd.tmax)}°</b><span class="mute">/ ${r0(dd.tmin)}°</span><span class="mute">rafales ${r0(dd.wg)} km/h</span></div>` : ''}
      <div class="band scroll"><div class="hcs">${strip(list.map(([o, now]) => [o, now, isNight(o.t, dayOf(o.t))]))}</div></div></section>`;
  }
  $('hlist').innerHTML = html;
}

/* ---------- Ciel animé ---------- */
const SKIES = {
  dayClear: ['#0c4bb0', '#1f72cb', '#74b8ec'], dayPartly: ['#1a4e9c', '#3c7fc4', '#8fb6dc'],
  dayCloudy: ['#2e4568', '#51698c', '#8fa2bd'], dayRain: ['#1d2c45', '#34496a', '#5f7593'],
  dayStorm: ['#191432', '#352a58', '#5b4c7e'], daySnow: ['#38506e', '#587393', '#9db4cb'],
  dayFog: ['#3f4c60', '#5f6d82', '#98a4b4'], golden: ['#1c2c6e', '#7b4f8f', '#f0a36a'],
  nightClear: ['#030818', '#0b1640', '#1c2c6b'], nightCloudy: ['#080d1f', '#151e3a', '#2b3656'],
  nightRain: ['#060a18', '#121b33', '#243049'], nightSnow: ['#0d1630', '#263556', '#4a5d82']
};
function setSky(cur, today) {
  const night = isNight(cur.t, today), k = cur.kind;
  let golden = false;
  if (today && today.sun && !['rain', 'heavy', 'storm', 'snow', 'sleet', 'fog', 'overcast'].includes(k)) {
    const m = s => +s.slice(11, 13) * 60 + +s.slice(14, 16), n = m(cur.t) + new Date().getMinutes();
    golden = Math.abs(n - m(today.sun.rise)) < 50 || Math.abs(n - m(today.sun.set)) < 50;
  }
  let s;
  if (golden) s = 'golden';
  else if (night) s = ['rain', 'heavy', 'drizzle', 'storm'].includes(k) ? 'nightRain' : ['snow', 'sleet'].includes(k) ? 'nightSnow' : ['clear', 'partly'].includes(k) ? 'nightClear' : 'nightCloudy';
  else s = { wind: 'dayPartly', clear: 'dayClear', partly: 'dayPartly', cloudy: 'dayCloudy', overcast: 'dayCloudy', fog: 'dayFog', drizzle: 'dayRain', rain: 'dayRain', heavy: 'dayRain', storm: 'dayStorm', snow: 'daySnow', sleet: 'daySnow' }[k] || 'dayPartly';
  scene(cur, today, night, k);
  const c = SKIES[s], r = document.documentElement.style;
  r.setProperty('--s1', c[0]); r.setProperty('--s2', c[1]); r.setProperty('--s3', c[2]);
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', c[0]);
  FX.set({
    stars: night && ['clear', 'partly'].includes(k),
    rain: ['drizzle', 'rain', 'heavy', 'storm', 'sleet'].includes(k) ? (k === 'heavy' || k === 'storm' ? 2 : k === 'drizzle' ? 0.5 : 1) : 0,
    snow: ['snow', 'sleet'].includes(k) ? (k === 'snow' ? 1 : 0.5) : 0,
    clouds: { wind: 1, clear: 0, partly: 2, cloudy: 4, overcast: 6, fog: 6, drizzle: 5, rain: 5, heavy: 6, storm: 6, snow: 5, sleet: 5 }[k] ?? 2,
    storm: k === 'storm', night, wind: cur.wg || 0, wd: cur.wd ?? 315
  });
}
/* Soleil ou lune à sa place dans le ciel, et nuages selon le temps */
const pins = $('pins'); { let d = ''; for (const [x, y, n] of [[418, 224, 5], [585, 238, 4], [748, 232, 6], [130, 226, 6], [960, 232, 7]]) for (let i = 0; i < n; i++) { const h = 13 + (i * 7) % 11, px = x + i * 8; d += `M${px - 5} ${y + 4}L${px} ${y - h}L${px + 5} ${y + 4}Z`; } pins.setAttribute('d', d); }
const NUAGES = { partly: [[58, 78, 150, 1]], wind: [[60, 96, 130, .9]], cloudy: [[42, 20, 190, 1], [66, 96, 150, .9]], overcast: [[46, 4, 195, 1], [66, 64, 165, 1]], fog: [[40, 30, 200, .55]], drizzle: [[44, 6, 200, 1], [70, 70, 130, .9]], rain: [[47, 0, 190, 1], [68, 66, 160, 1]], heavy: [[46, 0, 200, 1], [66, 62, 170, 1]], snow: [[47, 0, 190, 1], [68, 64, 160, .95]], sleet: [[47, 0, 190, 1], [68, 64, 160, .95]] };
function scene(cur, today, night, k) {
  const m = s => +s.slice(11, 13) * 60 + +s.slice(14, 16), n = m(cur.t) + new Date().getMinutes(), as = $('astre');
  let f = .5; if (!night && today?.sun) f = Math.max(0, Math.min(1, (n - m(today.sun.rise)) / (m(today.sun.set) - m(today.sun.rise))));
  const show = ['clear', 'partly', 'wind', 'cloudy'].includes(k);
  as.style.display = show ? '' : 'none';
  as.className = night ? 'lune' : 'soleil';
  as.innerHTML = night ? '<svg viewBox="0 0 120 120"><defs><radialGradient id="lg" cx=".36" cy=".3" r=".8"><stop offset="0" stop-color="#fffdf2"/><stop offset=".6" stop-color="#e9e3c8"/><stop offset="1" stop-color="#a9a88f"/></radialGradient></defs><circle cx="60" cy="60" r="46" fill="url(#lg)"/><g fill="#8f9079" opacity=".32"><circle cx="44" cy="48" r="9"/><circle cx="70" cy="38" r="5"/><circle cx="74" cy="70" r="12"/><circle cx="48" cy="78" r="6"/></g></svg>' : '<img src="img/soleil.webp" alt="">';
  as.style.setProperty('--ax', (night ? 66 : 54 + f * 22) + '%');
  as.style.setProperty('--ay', (night ? 6 : 96 - Math.sin(f * Math.PI) * 96) + 'px');
  $('nuages').className = night ? 'nuit' : '';
  $('nuages').innerHTML = k === 'storm' ? '<img src="img/orage.webp" alt="" style="left:52%;top:0;width:200px">' : (NUAGES[k] || []).map(([x, y, w, o], i) => `<img src="img/nuageux.webp" alt="" style="left:${x}%;top:${y}px;width:${w}px;opacity:${o};animation-delay:${-i * 7}s">`).join('') + (k === 'wind' ? '<img src="img/vent.webp" alt="" style="left:44%;top:10px;width:130px">' : '');
}
const FX = (() => {
  const cv = $('fx'), cx = cv.getContext('2d');
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let W = 0, Hh = 0, dpr = 1, st = {}, parts = [], clouds = [], stars = [], vents = [], raf = 0, paused = false, flash = 0, nextFlash = 0;
  function size() { dpr = Math.min(2, devicePixelRatio || 1); W = cv.clientWidth || innerWidth; Hh = cv.clientHeight || 500; cv.width = W * dpr; cv.height = Hh * dpr; cx.setTransform(dpr, 0, 0, dpr, 0, 0); build(); }
  function build() {
    stars = st.stars ? Array.from({ length: Math.round(W * Hh / 5000) }, () => ({ x: Math.random() * W, y: Math.random() * Hh * 0.7, r: Math.random() * 1.3 + 0.3, p: Math.random() * 6 })) : [];
    const nr = Math.round((st.rain || 0) * W / 4), ns = Math.round((st.snow || 0) * W / 6);
    parts = [...Array.from({ length: nr }, () => ({ k: 'r', x: Math.random() * W, y: Math.random() * Hh, v: 9 + Math.random() * 7, l: 10 + Math.random() * 14 })),
             ...Array.from({ length: ns }, () => ({ k: 's', x: Math.random() * W, y: Math.random() * Hh, v: 0.6 + Math.random() * 1.2, r: 1.2 + Math.random() * 2.4, p: Math.random() * 6 }))];
    const nw = st.wind >= 25 ? Math.min(26, Math.round(st.wind / 3.4)) : 0; // le vent se voit : plus il souffle, plus il y a de filets, et plus ils vont vite
    vents = Array.from({ length: nw }, () => ({ x: Math.random() * W, y: 90 + Math.random() * (Hh - 330), l: 60 + Math.random() * 120, v: st.wind / 14 * (.7 + Math.random() * .6), p: Math.random() * 6, a: .16 + Math.random() * .3 }));
    clouds = Array.from({ length: st.clouds || 0 }, (_, i) => ({ x: Math.random() * W, y: 40 + Math.random() * Hh * 0.45, s: 120 + Math.random() * 180, v: 0.08 + Math.random() * 0.18, a: st.night ? 0.05 : 0.09 }));
  }
  function frame(tm) {
    raf = 0; if (paused || document.hidden) return;
    cx.clearRect(0, 0, W, Hh);
    for (const s of stars) { const a = 0.45 + 0.55 * Math.sin(tm / 900 + s.p); cx.fillStyle = `rgba(255,255,255,${a})`; cx.beginPath(); cx.arc(s.x, s.y, s.r, 0, 7); cx.fill(); }
    for (const c of clouds) {
      c.x += c.v; if (c.x - c.s * 1.6 > W) c.x = -c.s * 1.6;
      for (const [dx, dy, f] of [[0, 0, 1], [c.s * .6, c.s * .1, .8], [-c.s * .6, c.s * .15, .75]]) {
        const g = cx.createRadialGradient(c.x + dx, c.y + dy, 0, c.x + dx, c.y + dy, c.s * f);
        g.addColorStop(0, `rgba(255,255,255,${c.a})`); g.addColorStop(1, 'rgba(255,255,255,0)');
        cx.fillStyle = g; cx.fillRect(c.x + dx - c.s, c.y + dy - c.s, c.s * 2, c.s * 2);
      }
    }
    const sens = Math.sin((st.wd || 0) * Math.PI / 180) > 0 ? -1 : 1; cx.lineCap = 'round';
    for (const v of vents) {
      v.x += v.v * sens; if (sens > 0 ? v.x - v.l > W : v.x + v.l < 0) { v.x = sens > 0 ? -v.l * .2 : W + v.l * .2; v.y = 90 + Math.random() * (Hh - 330); }
      const q = v.x - v.l * sens, o = Math.sin(tm / 700 + v.p) * 5, g = cx.createLinearGradient(q, 0, v.x, 0);
      g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(1, `rgba(255,255,255,${v.a})`);
      cx.strokeStyle = g; cx.lineWidth = 1.8; cx.beginPath(); cx.moveTo(q, v.y); cx.bezierCurveTo(q + v.l * .35 * sens, v.y - 7 + o, q + v.l * .65 * sens, v.y + 7 + o, v.x, v.y); cx.stroke();
    }
    cx.strokeStyle = 'rgba(200,225,255,.45)'; cx.lineWidth = 1.2; cx.beginPath();
    for (const p of parts) {
      if (p.k === 'r') { p.y += p.v; p.x -= p.v * 0.18; if (p.y > Hh) { p.y = -p.l; p.x = Math.random() * W * 1.2; } cx.moveTo(p.x, p.y); cx.lineTo(p.x + p.l * 0.18, p.y - p.l); }
    }
    cx.stroke();
    cx.fillStyle = 'rgba(255,255,255,.85)';
    for (const p of parts) if (p.k === 's') { p.y += p.v; p.x += Math.sin(tm / 1200 + p.p) * 0.5; if (p.y > Hh) { p.y = -5; p.x = Math.random() * W; } cx.beginPath(); cx.arc(p.x, p.y, p.r, 0, 7); cx.fill(); }
    if (st.storm) {
      if (tm > nextFlash) { flash = 1; nextFlash = tm + 5000 + Math.random() * 8000; }
      if (flash > 0) { cx.fillStyle = `rgba(230,225,255,${flash * 0.35})`; cx.fillRect(0, 0, W, Hh); flash -= 0.06; }
    }
    raf = requestAnimationFrame(frame);
  }
  function go() { if (!raf && !paused && !reduce) raf = requestAnimationFrame(frame); }
  addEventListener('resize', () => { size(); if (reduce) still(); });
  document.addEventListener('visibilitychange', go);
  function still() { const r = raf; cancelAnimationFrame(r); raf = 0; frame(0); cancelAnimationFrame(raf); raf = 0; }
  return {
    set(s) { st = s; size(); if (reduce) { paused = false; frame(0); cancelAnimationFrame(raf); raf = 0; } else go(); },
    pause(p) { paused = p; if (!p) go(); }
  };
})();

/* ---------- Montagne ---------- */
let mtState = '';
function renderMountain(mt) {
  const card = $('r-mont');
  if (!mt || !mt.sites || !mt.sites[0] || !mt.sites[0].time) {
    card.classList.add('hidden'); $('mont-none').classList.remove('hidden');
    $('mont-none').innerHTML = mtState === 'loading' ? '<div class="skel" style="height:22px;margin:4px 0"></div><div class="skel" style="height:22px;width:70%;margin:8px 0"></div>Chargement des données montagne…'
      : mtState.startsWith('err:') ? 'Données montagne indisponibles : ' + esc(mtState.slice(4)) + '. <button class="abt" id="mt-retry" style="margin-top:8px">Réessayer</button>' : 'Pas encore de données montagne pour ce lieu.';
    $('mt-retry')?.addEventListener('click', () => load(true));
    return;
  }
  card.classList.remove('hidden'); $('mont-none').classList.add('hidden');
  const T = mt.sites[0].time, nk = nowKey(mt.off); let i0 = T.findIndex(x => x.slice(0, 13) === nk); if (i0 < 0) i0 = 0;
  const win = (a, n = 24) => a.slice(i0, i0 + n).filter(v => v != null);
  const s0 = mt.sites[0];
  // altitude du 0 °C et limite pluie-neige
  const fz = s0.freezing_level_height || [];
  const fzNow = fz[i0], fz48 = fz.slice(i0, i0 + 48);
  const lim = v => Math.max(0, Math.round((v - 300) / 50) * 50);
  // étages
  const rows = mt.lv.map((e, k) => {
    const h = mt.sites[k]; if (!h) return null;
    const tn = h.temperature_2m[i0], tt = win(h.temperature_2m), sn = win(h.snowfall).reduce((a, b) => a + b, 0), pr = win(h.precipitation).reduce((a, b) => a + b, 0);
    const g = Math.max(0, ...win(h.wind_gusts_10m)), wd = h.wind_direction_10m[i0];
    const frost = Math.min(...tt) <= 0;
    return [e, `<div class="alt${k === 0 ? ' here' : ''}">
      <div class="al-e"><b>${e} m</b><small>${k === 0 ? esc(place.name) : e >= 2500 ? 'Hauts sommets' : e >= 1800 ? 'Crêtes' : 'Mi-pente'}</small></div>
      <div class="al-t" style="color:${tColor(tn)}">${r0(tn)}°<small>${r0(Math.min(...tt))}° / ${r0(Math.max(...tt))}°</small></div>
      <div class="al-p">${sn >= 0.3 ? `<span class="mm sn">${FLAKE}${r1(sn)} cm</span>` : pr >= 0.2 ? `<span class="mm">${DROP}${r1(pr)} mm</span>` : '<span class="mm dry">Sec</span>'}${frost ? '<span class="frz">gel</span>' : ''}</div>
      <div class="al-w ${gc(g)}">${ARROW(wd)}<b>${r0(g)}</b><small>raf.</small></div>
    </div>`];
  }).filter(Boolean);
  if (fzNow != null) rows.push([Math.max(0, Math.round(fzNow / 50) * 50) + 1, `<div class="iso"><span>0 °C à ${Math.max(0, Math.round(fzNow / 50) * 50)} m</span></div>`]);
  rows.sort((x, y) => y[0] - x[0]);
  // vents en altitude et inversion
  const w85 = s0.wind_speed_850hPa?.[i0], d85 = s0.wind_direction_850hPa?.[i0], w70 = s0.wind_speed_700hPa?.[i0], d70 = s0.wind_direction_700hPa?.[i0];
  const t85 = s0.temperature_850hPa?.[i0], low = s0.cloud_cover_low?.[i0];
  const inv = t85 != null && s0.temperature_2m[i0] != null && t85 > s0.temperature_2m[i0] + 1;
  const badges = [];
  if (inv) badges.push(['#ffd34d', `Inversion : plus doux vers 1 500 m (${r0(t85)}°) qu’en bas (${r0(s0.temperature_2m[i0])}°)` + (low >= 60 ? ', mer de nuages probable' : '')]);
  const w70max = Math.max(0, ...win(s0.wind_speed_700hPa || []));
  if (w70max >= 70) badges.push(['#ff7a7a', `Vent violent sur les sommets : jusqu’à ${r0(w70max)} km/h vers 3 000 m`]);
  else if (w70max >= 45) badges.push(['#ffb347', `Vent soutenu sur les crêtes : jusqu’à ${r0(w70max)} km/h vers 3 000 m`]);
  const snowTot = win(mt.sites.at(-1).snowfall).reduce((a, b) => a + b, 0);
  if (snowTot >= 2) badges.push(['#ffffff', `${r0(snowTot)} cm de neige attendus à ${mt.lv.at(-1)} m d’ici 24 h`]);
  // courbe du 0 °C
  let chart = '';
  if (fz48.some(v => v != null)) {
    const W = 320, H = 110, vs = fz48.map(v => v ?? NaN), mx = Math.max(...vs.filter(v => !isNaN(v)), (mt.lv.at(-1) || 2000) + 200), mn = 0;
    const X = i => 30 + i * (W - 40) / (vs.length - 1), Y = v => 10 + (1 - (v - mn) / (mx - mn)) * (H - 30);
    const line = vs.map((v, i) => isNaN(v) ? '' : `${i && !isNaN(vs[i - 1]) ? 'L' : 'M'}${X(i).toFixed(1)} ${Y(v).toFixed(1)}`).join('');
    const sline = vs.map((v, i) => isNaN(v) ? '' : `${i && !isNaN(vs[i - 1]) ? 'L' : 'M'}${X(i).toFixed(1)} ${Y(Math.max(0, v - 300)).toFixed(1)}`).join('');
    const base = mt.lv[0];
    let lab = ''; for (let i = 0; i < vs.length; i += 12) lab += `<text x="${X(i)}" y="${H - 4}" font-size="10" fill="rgba(255,255,255,.7)" text-anchor="middle">${i ? T[i0 + i].slice(11, 13) + 'h' : 'Maint.'}</text>`;
    let ax = ''; for (const a of [0, 1000, 2000, 3000, 4000]) if (a <= mx) ax += `<line x1="30" x2="${W - 10}" y1="${Y(a)}" y2="${Y(a)}" stroke="rgba(255,255,255,.12)"/><text x="26" y="${Y(a) + 3}" font-size="9" fill="rgba(255,255,255,.6)" text-anchor="end">${a / 1000}k</text>`;
    chart = `<svg viewBox="0 0 ${W} ${H}" class="fzc" aria-label="Altitude du 0 degré sur 48 heures">${ax}
      <rect x="30" y="${Y(base)}" width="${W - 40}" height="${Math.max(0, H - 20 - Y(base))}" fill="rgba(125,255,176,.08)"/>
      <path d="${sline}" fill="none" stroke="#ffffff" stroke-width="1.5" stroke-dasharray="4 3" opacity=".8"/>
      <path d="${line}" fill="none" stroke="#5fe3ff" stroke-width="2.5" stroke-linejoin="round"/>${lab}</svg>
      <div class="small mute"><span style="color:#5fe3ff">━</span> altitude du 0 °C &nbsp; <span style="color:#fff">┅</span> limite pluie-neige &nbsp; zone verte : sous ${base} m</div>`;
  }
  $('mont').innerHTML = `
    <div class="mt-top">
      <div class="mt-k"><small>Altitude du 0 °C</small><b style="color:#5fe3ff">${fzNow != null ? Math.round(fzNow / 50) * 50 + ' m' : '–'}</b></div>
      <div class="mt-k"><small>Limite pluie-neige</small><b>${fzNow != null ? '≈ ' + lim(fzNow) + ' m' : '–'}</b></div>
      ${w85 != null ? `<div class="mt-k"><small>Vent à 1 500 m</small><b style="color:#ffb347">${ARROW(d85)} ${r0(w85)} km/h</b></div>` : ''}
      ${w70 != null ? `<div class="mt-k"><small>Vent à 3 000 m</small><b style="color:#ffb347">${ARROW(d70)} ${r0(w70)} km/h</b></div>` : ''}
    </div>
    ${badges.map(([c, s]) => `<div class="mt-b" style="--c:${c}">${esc(s)}</div>`).join('')}
    <h3 class="disp mt-h">Des sommets au village, sur 24 h</h3>
    <div class="alts"><svg class="mtn" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true"><path d="M0 100V62L14 50 24 56 40 28 48 34 62 4 74 26 82 20 100 48V100Z"/><path class="b" d="M62 4L74 26 82 20 100 48V100H70L64 60 70 34Z"/></svg>${rows.map(x => x[1]).join('')}</div>
    ${chart ? `<h3 class="disp mt-h">0 °C et limite de la neige sur 48 h</h3>${chart}` : ''}`;
}

/* ---------- Alertes (calculées, non officielles) ---------- */
function renderAlerts(i0) {
  const hs = D.H.slice(i0, i0 + 48), out = [];
  const g = Math.max(...hs.map(o => o.wg || 0));
  if (g >= 90) out.push(['#e8452c', 'Vent violent', `Rafales jusqu’à ${r0(g)} km/h dans les 48 h`]);
  else if (g >= 65) out.push(['#f0a43c', 'Vent fort', `Rafales jusqu’à ${r0(g)} km/h dans les 48 h`]);
  const st = hs.find(o => o.thunder >= 0.3);
  if (st) out.push(['#f0a43c', 'Risque d’orage', `Possible ${JOURS[dateOf(st.t).getDay()]} vers ${hh(st.t)}`]);
  const sn = hs.reduce((s, o) => s + o.snow, 0);
  if (sn >= 1) out.push(['#9fc2ff', 'Neige', `Environ ${r0(sn)} cm prévus dans les 48 h`]);
  const pr = hs.reduce((s, o) => s + o.pr, 0);
  if (pr >= 40) out.push(['#e8452c', 'Fortes pluies', `${r0(pr)} mm attendus en 48 h`]);
  else if (pr >= 20) out.push(['#f0a43c', 'Pluies abondantes', `${r0(pr)} mm attendus en 48 h`]);
  const tmin = Math.min(...hs.map(o => o.temp));
  if (tmin <= -5) out.push(['#3b4fd8', 'Fortes gelées', `Jusqu’à ${r0(tmin)} °C`]);
  else if (tmin <= 0) out.push(['#4f96e6', 'Gel', `Jusqu’à ${r0(tmin)} °C, routes glissantes possibles`]);
  const tmax = Math.max(...hs.map(o => o.temp));
  if (tmax >= 33) out.push(['#e8452c', 'Fortes chaleurs', `Jusqu’à ${r0(tmax)} °C`]);
  const AI = { 'Gel': 'neige', 'Fortes gelées': 'neige', 'Vent violent': 'vent', 'Vent fort': 'vent', 'Risque d’orage': 'orage', 'Neige': 'neige', 'Fortes pluies': 'pluie', 'Pluies abondantes': 'pluie', 'Fortes chaleurs': 'soleil' };
  $('alerts').innerHTML = out.map(([c, t, s]) => `<div class="alert${AI[t] ? '' : ' noimg'}" style="--c:${c}">${AI[t] ? `<img src="img/${AI[t]}.webp" alt="">` : ''}<b>${esc(t)}</b><span>${esc(s)}</span></div>`).join('') +
    (out.length ? '<div class="small mute">Estimations de Tramontane. Vigilance officielle : <a href="https://vigilance.meteofrance.fr/" style="color:var(--ink)">vigilance.meteofrance.fr</a></div>' : '');
  $('alerts').classList.toggle('hidden', !out.length);
}

/* ---------- Détails ---------- */
function renderDetails(base, cur, today, i0) {
  const h = base && base.hourly, tiles = [];
  tiles.push(['Vent', `${dirTxt(cur.wd)} ${r0(cur.ws)} km/h`, `rafales ${r0(cur.wg)} km/h${cur.wgMax > cur.wg + 10 ? ', jusqu’à ' + r0(cur.wgMax) : ''}`]);
  tiles.push(['Ressenti', r0(cur.feels) + '°', `température ${r0(cur.temp)}°`]);
  tiles.push(['Humidité', r0(cur.rh) + ' %', cur.rh >= 90 ? 'Air saturé' : cur.rh <= 35 ? 'Air sec' : 'Normale']);
  let k = -1;
  if (h && h.time) k = h.time.findIndex(t => t.slice(0, 13) === cur.t.slice(0, 13));
  const at = (v) => (k >= 0 && h[v] ? h[v][k] : null);
  const fz = at('freezing_level_height');
  if (fz != null) tiles.push(['Altitude du 0 °C', `${Math.max(0, Math.round(fz / 50) * 50)} m`, `Limite pluie-neige vers ${Math.max(0, Math.round((fz - 300) / 50) * 50)} m`]);
  const vis = at('visibility');
  if (vis != null) tiles.push(['Visibilité', vis >= 10000 ? '> 10 km' : vis >= 1000 ? r1(vis / 1000) + ' km' : Math.round(vis) + ' m', vis < 1000 ? 'Brouillard' : vis < 5000 ? 'Brume' : 'Bonne']);
  const dp = at('dew_point_2m');
  if (dp != null) tiles.push(['Point de rosée', r0(dp) + '°', cur.temp - dp < 2 ? 'Air saturé, brouillard possible' : dp > 18 ? 'Air lourd' : 'Air sec à normal']);
  const p3 = D.H[i0 + 3]?.pres, pm3 = D.H[Math.max(0, i0 - 3)]?.pres;
  if (cur.pres) { const tr = p3 != null && pm3 != null ? p3 - pm3 : 0; tiles.push(['Pression', r0(cur.pres) + ' hPa', tr > 1.5 ? 'En hausse : amélioration' : tr < -1.5 ? 'En baisse : dégradation' : 'Stable']); }
  const uv = at('uv_index') ?? today?.sun?.uv;
  if (uv != null) tiles.push(['Indice UV', r0(uv) + (today?.sun?.uv != null ? `, max ${r0(today.sun.uv)}` : ''), (today?.sun?.uv ?? uv) >= 6 ? 'Protection nécessaire' : (today?.sun?.uv ?? uv) >= 3 ? 'Modéré' : 'Faible']);
  if (today?.sun?.shine != null) tiles.push(['Ensoleillement', r1(today.sun.shine / 3600) + ' h', 'prévues aujourd’hui']);
  const sd = at('snow_depth');
  if (sd != null && sd > 0.01) tiles.push(['Neige au sol', r0(sd * 100) + ' cm', 'estimation du modèle']);
  if (today?.sun) { const [a, b] = [today.sun.rise.slice(11, 16), today.sun.set.slice(11, 16)]; const m = (+b.slice(0, 2) * 60 + +b.slice(3)) - (+a.slice(0, 2) * 60 + +a.slice(3)); tiles.push(['Durée du jour', `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`, `Lever ${a} · coucher ${b}`]); }
  const TI = { 'Vent': 'vent', 'Visibilité': 'brouillard', 'Indice UV': 'soleil', 'Ensoleillement': 'soleil', 'Neige au sol': 'neige', 'Altitude du 0 °C': 'neige', 'Humidité': 'averses', 'Pression': 'nuageux' };
  const TC = { 'Vent': '#ffb347', 'Ressenti': tColor(cur.feels), 'Indice UV': '#ffd34d', 'Ensoleillement': '#ffd34d', 'Humidité': '#5fe3ff', 'Altitude du 0 °C': '#cfe0ff', 'Neige au sol': '#fff' };
  // Boussole du vent + course du soleil
  const comp = `<div class="viz"><svg viewBox="0 0 120 120" class="compass" aria-label="Vent de ${dirTxt(cur.wd)}">
      <circle cx="60" cy="60" r="52" fill="rgba(255,255,255,.05)" stroke="rgba(255,255,255,.2)"/>
      ${Array.from({ length: 36 }, (_, i) => { const a = i * 10 * Math.PI / 180, r1_ = i % 9 === 0 ? 42 : 47; return `<line x1="${60 + Math.sin(a) * r1_}" y1="${60 - Math.cos(a) * r1_}" x2="${60 + Math.sin(a) * 51}" y2="${60 - Math.cos(a) * 51}" stroke="rgba(255,255,255,${i % 9 === 0 ? .7 : .25})" stroke-width="${i % 9 === 0 ? 2 : 1}"/>`; }).join('')}
      ${[['N', 60, 26], ['E', 94, 64], ['S', 60, 100], ['O', 26, 64]].map(([l, x, y]) => `<text x="${x}" y="${y}" text-anchor="middle" font-size="11" font-weight="800" fill="${l === 'N' ? '#f3d27a' : 'rgba(255,255,255,.75)'}">${l}</text>`).join('')}
      <g class="needle" style="transform:rotate(${(cur.wd + 180) % 360}deg)"><path d="M60 22 L68 62 L60 56 L52 62 Z" fill="#ffb347"/><path d="M60 98 L64 62 L60 66 L56 62 Z" fill="rgba(255,179,71,.35)"/></g>
      <circle cx="60" cy="60" r="4" fill="#0b1433" stroke="#ffb347" stroke-width="2"/>
    </svg><div><div class="small mute">Rafales de ${dirTxt(cur.wd)}</div><div class="v">${r0(cur.wg)} km/h</div><div class="small mute">vent moyen ${r0(cur.ws)} km/h</div></div></div>`;
  let sun = '';
  if (today?.sun) {
    const m = s => +s.slice(11, 13) * 60 + +s.slice(14, 16), a = m(today.sun.rise), b = m(today.sun.set);
    const nowM = +cur.t.slice(11, 13) * 60 + new Date().getMinutes(), f = Math.max(0, Math.min(1, (nowM - a) / (b - a))), up = nowM > a && nowM < b;
    const X = q => 14 + q * 152, Y = q => 74 - Math.sin(q * Math.PI) * 58;
    let path = ''; for (let i = 0; i <= 40; i++) path += (i ? 'L' : 'M') + X(i / 40).toFixed(1) + ' ' + Y(i / 40).toFixed(1);
    let done = ''; for (let i = 0; i <= 40 * f; i++) done += (i ? 'L' : 'M') + X(i / 40).toFixed(1) + ' ' + Y(i / 40).toFixed(1);
    sun = `<div class="viz"><svg viewBox="0 0 180 92" class="sunarc" aria-label="Course du soleil">
      <defs><linearGradient id="sg" x1="0" x2="1"><stop offset="0" stop-color="#ff9f5a"/><stop offset=".5" stop-color="#ffd34d"/><stop offset="1" stop-color="#ff9f5a"/></linearGradient></defs>
      <line x1="6" y1="74" x2="174" y2="74" stroke="rgba(255,255,255,.25)"/>
      <path d="${path}" fill="none" stroke="rgba(255,255,255,.22)" stroke-width="2" stroke-dasharray="3 4"/>
      ${done ? `<path d="${done}" fill="none" stroke="url(#sg)" stroke-width="3" stroke-linecap="round"/>` : ''}
      ${up ? `<circle cx="${X(f)}" cy="${Y(f)}" r="12" fill="rgba(255,211,77,.25)"/><circle cx="${X(f)}" cy="${Y(f)}" r="6.5" fill="#ffd34d"/>` : ''}
      <text x="14" y="88" font-size="10" fill="rgba(255,255,255,.75)" text-anchor="middle">${today.sun.rise.slice(11, 16)}</text>
      <text x="166" y="88" font-size="10" fill="rgba(255,255,255,.75)" text-anchor="middle">${today.sun.set.slice(11, 16)}</text>
    </svg><div><div class="small mute">${up ? 'Soleil levé' : nowM < a ? 'Lever à ' + today.sun.rise.slice(11, 16) : 'Soleil couché'}</div><div class="v" style="color:#ffd34d">${Math.floor((b - a) / 60)} h ${String((b - a) % 60).padStart(2, '0')}</div><div class="small mute">de jour aujourd’hui</div></div></div>`;
  }
  $('viz').innerHTML = comp + sun;
  $('tiles').innerHTML = tiles.filter(([a]) => a !== 'Vent' && a !== 'Durée du jour').map(([a, b, c]) => `<div class="tile" style="${TC[a] ? '--tc:' + TC[a] : ''}">${TI[a] ? `<img src="img/${TI[a]}.webp" alt="">` : ''}<div class="small mute">${esc(a)}</div><div class="v">${esc(b)}</div><div class="small mute">${esc(c)}</div></div>`).join('');
}

/* ---------- Partage ---------- */
function shareUrl() {
  const u = new URL(location.href.split('#')[0].split('?')[0]);
  if (place) { u.searchParams.set('lat', place.lat); u.searchParams.set('lon', place.lon); u.searchParams.set('n', place.name); if (place.sub) u.searchParams.set('s', place.sub); }
  return u.toString();
}
$('btn-share').addEventListener('click', async () => {
  const url = shareUrl(), txt = D && place ? `Météo à ${place.name} : ${r0(D.H[0]?.temp)}°, ${DESC[D.H[0]?.kind] || ''}. Ouvre Tramontane :` : 'Tramontane, la météo du village aux sommets :';
  try { if (navigator.share) { await navigator.share({ title: 'Tramontane', text: txt, url }); return; } } catch (e) { if (e.name === 'AbortError') return; }
  try { await navigator.clipboard.writeText(url); toast('Lien copié'); } catch (e) { toast(url); }
});
function toast(m) { const t = $('toast'); t.textContent = m; t.classList.remove('hidden'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.add('hidden'), 2600); }

/* ---------- Graphique 48 h ---------- */
let chartData = null;
function drawChart(hrs) {
  chartData = hrs || chartData; if (!chartData) return;
  const svg = $('chart'), W = svg.clientWidth || 340, Hh = 190, pad = { l: 30, r: 8, t: 14, b: 22 };
  const hs = chartData, n = hs.length;
  const lo = Math.floor(Math.min(...hs.map(o => o.tmin)) - 1), hi = Math.ceil(Math.max(...hs.map(o => o.tmax)) + 1);
  const x = i => pad.l + i * (W - pad.l - pad.r) / Math.max(1, n - 1);
  const y = t => pad.t + (hi - t) / Math.max(1, hi - lo) * (Hh - pad.t - pad.b - 34);
  const pMax = Math.max(2, ...hs.map(o => o.pr)), pY0 = Hh - pad.b, pH = 32;
  const band = hs.map((o, i) => `${x(i)},${y(o.tmax)}`).join(' ') + ' ' + hs.map((o, i) => `${x(n - 1 - i)},${y(hs[n - 1 - i].tmin)}`).join(' ');
  const line = hs.map((o, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(o.temp).toFixed(1)}`).join('');
  const bw = Math.max(2, (W - pad.l - pad.r) / n - 1.5);
  const bars = hs.map((o, i) => o.pr >= 0.05 ? `<rect x="${x(i) - bw / 2}" y="${pY0 - o.pr / pMax * pH}" width="${bw}" height="${o.pr / pMax * pH}" rx="1.5" fill="${o.snow > 0.05 ? '#eef2ff' : '#4db8ff'}" opacity=".9"/>` : '').join('');
  const step = Math.ceil((hi - lo) / 4);
  let grid = '';
  for (let t = lo; t <= hi; t += step) grid += `<line x1="${pad.l}" x2="${W - pad.r}" y1="${y(t)}" y2="${y(t)}" stroke="rgba(255,255,255,.12)"/><text x="${pad.l - 6}" y="${y(t) + 4}" text-anchor="end" font-size="11" fill="#9fb4c4">${t}°</text>`;
  let xl = '';
  hs.forEach((o, i) => { const h = +o.t.slice(11, 13); if (h % 6 === 0) xl += `<text x="${x(i)}" y="${Hh - 6}" text-anchor="middle" font-size="11" fill="#9fb4c4">${h === 0 ? JOURS[dateOf(o.t).getDay()] : h + 'h'}</text>${h === 0 ? `<line x1="${x(i)}" x2="${x(i)}" y1="${pad.t}" y2="${pY0}" stroke="rgba(255,255,255,.12)" stroke-dasharray="3 3"/>` : ''}`; });
  svg.setAttribute('viewBox', `0 0 ${W} ${Hh}`);
  svg.innerHTML = grid + `<polygon points="${band}" fill="#ff8a4c" opacity=".2"/>` + bars + `<path d="${line}" fill="none" stroke="#ff8a4c" stroke-width="3" stroke-linejoin="round"/>` + xl +
    `<text x="${W - pad.r}" y="${pY0 - pH - 4}" text-anchor="end" font-size="11" fill="#9fb4c4">pluie max ${r1(pMax)} mm/h</text>`;
}
const chartRO = new ResizeObserver(() => drawChart());
chartRO.observe($('chart'));

/* ---------- Détail d'un jour ---------- */
let selDay = null;
const MOIS_L = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
/* La journée racontée en deux phrases */
function dayStory(dd) {
  const wet = dd.hs.filter(o => o.pr >= 0.2 || o.snow >= 0.1), out = [], sn = dd.sn >= 0.3;
  if (wet.length && (dd.pr >= 0.3 || sn)) {
    const a = +wet[0].t.slice(11, 13), b = +wet.at(-1).t.slice(11, 13) + 1, q = `<b class="${sn ? 'sn' : 'rn'}">${sn ? r1(dd.sn) + ' cm de neige' : r1(dd.pr) + ' mm de pluie'}</b>`;
    out.push(b - a >= 18 ? `${q} répartis sur la journée.` : `${q} entre ${a} h et ${b} h.`);
  } else out.push('<b class="ok">Pas de pluie</b> de la journée.');
  if (dd.wg >= 45) { const g = dd.hs.reduce((x, o) => (o.wg > x.wg ? o : x)); out.push(`Vent de ${dirTxt(g.wd)}, <b class="wd">rafales à ${r0(dd.wg)} km/h</b> vers ${+g.t.slice(11, 13)} h.`); } else out.push('Vent faible à modéré.');
  if (dd.tmin <= 0) out.push(`<b class="gl">Gel</b> avec ${r0(dd.tmin)}° au plus froid.`);
  return out.join(' ');
}
function dayHTML(d) {
  const k = D.days.findIndex(x => x.d === d), dd = D.days[k]; if (!dd) return '';
  const dt = dateOf(d), nk = nowKey(D.off), [w, wc] = weatherWord(dd.kind, dd.cloud), rest = dd.hs.filter(o => o.t.slice(0, 13) >= nk), hs = rest.length ? rest : dd.hs;
  const ar = (n, l, path) => `<button class="ibtn" data-go="${n}" aria-label="${l}"${D.days[n] ? '' : ' disabled'}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="${path}"/></svg></button>`;
  return `<div class="dd-h"><h2>${JOURS_L[dt.getDay()]} ${dt.getDate()} ${MOIS_L[dt.getMonth()]}</h2>${ar(k - 1, 'Jour précédent', 'M15 5l-7 7 7 7')}${ar(k + 1, 'Jour suivant', 'M9 5l7 7-7 7')}</div>
    <div class="dd-s">${ic(dd.kind)}<div><b class="dd-w" style="color:${WCOL[wc]}">${w}</b><div class="dd-t">${r0(dd.tmax)}°<span>${r0(dd.tmin)}°</span></div></div></div>
    <p class="dd-p">${dayStory(dd)}</p>
    <h3>Heure par heure</h3>
    <div class="band scroll"><div class="hcs">${strip(hs.map(o => [o, o.t.slice(0, 13) === nk, isNight(o.t, dd)]))}</div></div>
    <h3>Du matin à la nuit</h3>
    ${moments(dd)}
    <dl class="dd-k">
      ${[['Confiance', `<i class="dot" style="background:${confCol(dd.conf)}"></i>${confLbl(dd.conf)}`, dd.conf + ' sur 100'],
        ['Risque de pluie', Math.round(dd.prob * 100) + ' %', 'au moins 1 mm'],
        dd.sun ? ['Soleil', dd.sun.shine != null ? r1(dd.sun.shine / 3600) + ' h' : '–', dd.sun.rise.slice(11, 16) + ' à ' + dd.sun.set.slice(11, 16)] : null,
        ['Humidité', r0(wmean(dd.hs.map(o => [o.rh, 1]))) + ' %', dd.sun?.uv != null ? 'indice UV ' + r0(dd.sun.uv) : 'en moyenne']
      ].filter(Boolean).map(([a, b, c]) => `<div><dt>${a}</dt><dd><b>${b}</b><span>${c}</span></dd></div>`).join('')}
    </dl>`;
}
/* Le jour choisi s'affiche sous le ruban */
function openDay(glide) {
  let b = null;
  $('days').querySelectorAll('.dc').forEach(x => { const on = x.dataset.d === selDay; if (on) b = x; x.classList.toggle('on', on); x.setAttribute('aria-pressed', on); });
  $('day-det').innerHTML = dayHTML(selDay);
  const box = $('days-band');
  if (b && glide) box.scrollTo({ left: b.offsetLeft - box.clientWidth / 2 + DW / 2, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
}
$('days').addEventListener('click', e => { const b = e.target.closest('.dc'); if (b) { selDay = b.dataset.d; openDay(true); } });
$('day-det').addEventListener('click', e => { const b = e.target.closest('[data-go]'); if (!b || b.disabled) return; const n = +b.dataset.go, l = b.getAttribute('aria-label'); selDay = D.days[n].d; openDay(true); $('day-det').querySelector(`[aria-label="${l}"]`)?.focus({ preventScroll: true }); });
$('sh-x').addEventListener('click', () => $('sheet').classList.add('hidden'));
$('sheet').addEventListener('click', e => { if (e.target.id === 'sheet') $('sheet').classList.add('hidden'); });
addEventListener('keydown', e => { if (e.key === 'Escape') $('sheet').classList.add('hidden'); });

/* ---------- Radar ---------- */
let mapAt = null;
let map = null, frames = [], layers = [], timer = null, mark = null, radarAt = 0;
function initMap() {
  if (map) { map.invalidateSize(); if (place) { if (!mapAt || !same(mapAt, place)) { map.setView([place.lat, place.lon], Math.max(10, map.getZoom())); mapAt = { ...place }; } setMark(); } if (Date.now() - radarAt > 5 * 60e3) loadRadar(); return; }
  if (typeof L === 'undefined') { $('rad-note').textContent = 'Carte indisponible (pas de connexion).'; return; }
  map = L.map('map', { zoomControl: false, attributionControl: true }).setView(place ? [place.lat, place.lon] : [46.6, 2.5], place ? 10 : 5);
  map.createPane('labels'); map.getPane('labels').style.zIndex = 650; map.getPane('labels').style.pointerEvents = 'none';
  const IGN = (layer, fmt, style = 'normal') => `https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=${layer}&STYLE=${style}&TILEMATRIXSET=PM&FORMAT=${fmt}&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}`;
  const ignAtt = '© <a href="https://www.ign.fr/">IGN</a>';
  const lab = () => L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_only_labels/{z}/{x}/{y}{r}.png', { maxZoom: 18, subdomains: 'abcd', pane: 'labels' });
  const shade = () => L.tileLayer(IGN('ELEVATION.ELEVATIONGRIDCOVERAGE.SHADOW', 'image/png', 'estompage_grayscale'), { maxZoom: 18, maxNativeZoom: 15, opacity: 0.5, className: 'shade', attribution: ignAtt });
  const bases = {
    'Relief IGN': L.layerGroup([L.tileLayer(IGN('GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2', 'image/png'), { maxZoom: 18, attribution: ignAtt }), shade()]),
    'Plan IGN': L.tileLayer(IGN('GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2', 'image/png'), { maxZoom: 18, attribution: ignAtt }),
    'Photo IGN': L.layerGroup([L.tileLayer(IGN('ORTHOIMAGERY.ORTHOPHOTOS', 'image/jpeg'), { maxZoom: 18, attribution: ignAtt }), lab()]),
    'Topo monde': L.tileLayer('https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', { maxZoom: 17, subdomains: 'abc', attribution: '© <a href="https://opentopomap.org/">OpenTopoMap</a> © OpenStreetMap' }),
    'Sombre': L.layerGroup([L.tileLayer('https://{s}.basemaps.cartocdn.com/dark_nolabels/{z}/{x}/{y}{r}.png', { maxZoom: 18, subdomains: 'abcd', attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> © <a href="https://carto.com/">CARTO</a>' }), lab()])
  };
  const inFr = p => p && p.lat > 41.2 && p.lat < 51.2 && p.lon > -5.3 && p.lon < 9.7;
  let bn = LS.get('mm_base2', null); if (!bases[bn]) bn = (!place || inFr(place)) ? 'Relief IGN' : 'Topo monde';
  bases[bn].addTo(map);
  L.control.layers(bases, null, { position: 'topright', collapsed: true }).addTo(map);
  L.control.zoom({ position: 'topright' }).addTo(map);
  map.on('baselayerchange', e => LS.set('mm_base2', e.name));
  // si les tuiles IGN ne répondent pas, on bascule tout seul sur la carte topo mondiale
  let ignErr = 0;
  bases['Relief IGN'].eachLayer?.(l => l.on('tileerror', () => { if (++ignErr === 6 && map.hasLayer(bases['Relief IGN'])) { map.removeLayer(bases['Relief IGN']); bases['Topo monde'].addTo(map); } }));
  map.attributionControl.addAttribution('Radar <a href="https://www.rainviewer.com/">RainViewer</a>');
  setMark();
  legend();
  loadRadar();
}
function setMark() {
  if (!map || !place) return;
  if (mark) mark.setLatLng([place.lat, place.lon]);
  else mark = L.circleMarker([place.lat, place.lon], { radius: 7, color: '#0b1433', weight: 3, fillColor: '#f7e463', fillOpacity: 1, pane: 'labels' }).addTo(map);
  mark.unbindTooltip(); mark.bindTooltip(esc(place.name), { permanent: true, direction: 'top', offset: [0, -8], className: 'ptip' });
}
async function loadRadar() {
  try {
    const j = await getJSON('https://api.rainviewer.com/public/weather-maps.json');
    const past = (j.radar && j.radar.past) || [];
    layers.forEach(l => map.removeLayer(l));
    frames = past; layers = frames.map(f => L.tileLayer(`${j.host}${f.path}/256/{z}/{x}/{y}/2/1_1.png`, { opacity: 0, maxNativeZoom: 7, maxZoom: 18, zIndex: 400, className: 'rad' }).addTo(map));
    radarAt = Date.now();
    if (mode === 'radar') { setRange(); showT(frames.length - 1); note(`Radar observé · ${frames.length} images sur 2 h`); }
  } catch (e) { if (mode === 'radar') note('Radar indisponible pour le moment.'); }
}
const note = s => { $('rad-note').textContent = s; };

/* ---------- Carte animée : radar observé, 8 heures, 4 jours ----------
   Grille de points autour du lieu (Open-Meteo, meilleur mélange de modèles par zone).
   Le dessin se fait sur une petite image lissée puis agrandie : rapide et fluide,
   et le temps est interpolé entre deux heures pour une animation continue. */
let mode = 'radar', fl = 'pr', G = null, gLayer = null, gLoading = false, cur = 0, raf = 0, last = 0;
const SPANS = { h8: 8, d4: 96 };
const SPEED = { radar: 0.75, h8: 0.6, d4: 4 }; // unités par seconde (images ou heures)
const SCALES = {
  pr: { stops: [[0.06, [110, 205, 255, 0]], [0.1, [110, 205, 255, 0.62]], [0.5, [0, 150, 255, 0.78]], [1, [0, 200, 120, 0.84]], [2.5, [255, 225, 0, 0.88]], [5, [255, 140, 0, 0.9]], [10, [240, 30, 30, 0.93]], [20, [200, 0, 200, 0.95]]], lbl: ['0,1', '1', '5', '20 mm/h'] },
  sn: { stops: [[0.02, [255, 255, 255, 0]], [0.05, [255, 255, 255, 0.72]], [0.5, [200, 170, 255, 0.86]], [2, [150, 90, 255, 0.92]], [5, [110, 40, 230, 0.95]]] },
  tp: { stops: [[-15, [59, 79, 216, 0.6]], [0, [79, 150, 230, 0.55]], [8, [79, 193, 198, 0.5]], [16, [160, 215, 120, 0.5]], [23, [247, 228, 99, 0.55]], [30, [240, 140, 60, 0.6]], [38, [232, 69, 44, 0.65]]], lbl: ['-15°', '0°', '16°', '38°'] },
  ws: { stops: [[5, [79, 193, 198, 0]], [20, [79, 193, 198, 0.35]], [40, [247, 228, 99, 0.5]], [60, [240, 140, 60, 0.6]], [90, [232, 69, 44, 0.7]], [120, [160, 30, 90, 0.75]]], lbl: ['5', '40', '90', '120 km/h'] },
  cc: { stops: [[10, [235, 240, 255, 0]], [50, [235, 240, 255, 0.35]], [100, [235, 240, 255, 0.72]]], lbl: ['10', '50', '100 %'] }
};
function sc(st, v) {
  if (v == null || isNaN(v) || v < st[0][0]) return null;
  for (let i = 1; i < st.length; i++) if (v <= st[i][0]) { const [a, ca] = st[i - 1], [b, cb] = st[i], f = (v - a) / (b - a); return ca.map((c, k) => c + (cb[k] - c) * f); }
  return st.at(-1)[1];
}
function legend() {
  const bar = $('leg-bar'), l = $('leg-l');
  if (mode === 'radar') { bar.style.background = 'linear-gradient(90deg,#7fd8ff,#1f8bff,#0b3fd6,#ffe100,#ff3b1f)'; l.innerHTML = '<span>pluie faible</span><span>forte</span>'; return; }
  if (fl === 'pr') { bar.style.background = 'linear-gradient(90deg,#6ecdff,#0096ff,#00c878,#ffe100,#ff8c00,#f01e1e,#c800c8)'; l.innerHTML = '<span>0,1</span><span>1</span><span>5</span><span>20 mm/h</span><span style="color:#fff">neige ✱</span>'; return; }
  const s = SCALES[fl];
  bar.style.background = `linear-gradient(90deg,${s.stops.map(([, c]) => `rgba(${c[0]},${c[1]},${c[2]},${Math.max(0.5, c[3])})`).join(',')})`;
  l.innerHTML = s.lbl.map(x => `<span>${x}</span>`).join('');
}
const GridLayer = (typeof L !== 'undefined') ? L.Layer.extend({
  onAdd(m) {
    this._m = m; this._c = L.DomUtil.create('canvas', 'fcan'); this._c.style.position = 'absolute'; this._c.style.pointerEvents = 'none';
    this._o = document.createElement('canvas');
    m.getPanes().overlayPane.appendChild(this._c);
    m.on('moveend zoomend resize', this.prep, this); this.prep();
  },
  onRemove(m) { m.off('moveend zoomend resize', this.prep, this); this._c.remove(); },
  prep() {
    // coordonnées de grille de chaque cellule, calculées une fois par déplacement de carte
    const m = this._m, sz = m.getSize(), st = 6, cw = Math.ceil(sz.x / st), ch = Math.ceil(sz.y / st);
    L.DomUtil.setPosition(this._c, m.containerPointToLayerPoint([0, 0]));
    const dpr = Math.min(2, devicePixelRatio || 1);
    this._c.width = sz.x * dpr; this._c.height = sz.y * dpr; this._c.style.width = sz.x + 'px'; this._c.style.height = sz.y + 'px';
    this._o.width = cw; this._o.height = ch; this._cw = cw; this._ch = ch; this._st = st; this._sz = sz; this._dpr = dpr;
    if (!G) { this.draw(); return; }
    const fx = new Float32Array(cw * ch), fy = new Float32Array(cw * ch);
    for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) { const ll = m.containerPointToLatLng([x * st + st / 2, y * st + st / 2]); fx[y * cw + x] = (ll.lng - G.lo0) / G.dlo; fy[y * cw + x] = (ll.lat - G.la0) / G.dla; }
    this._fx = fx; this._fy = fy; this.draw();
  },
  draw() {
    const c = this._c, x = c.getContext('2d'); x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, c.width, c.height);
    if (!G || !this._fx || mode === 'radar') return;
    const T = G.T, tf = Math.max(0, Math.min(T - 1.001, G.i0 + cur)), t0 = Math.floor(tf), a = tf - t0, nx = G.nx, ny = G.ny;
    const val = (arr, gx, gy) => {
      if (gx < 0 || gy < 0 || gx > nx - 1 || gy > ny - 1) return NaN;
      const i = Math.min(nx - 2, gx | 0), j = Math.min(ny - 2, gy | 0), u = gx - i, v = gy - j;
      const g = (ii, jj) => { const k = (jj * nx + ii) * T + t0; return arr[k] * (1 - a) + arr[k + 1] * a; };
      return (g(i, j) * (1 - u) + g(i + 1, j) * u) * (1 - v) + (g(i, j + 1) * (1 - u) + g(i + 1, j + 1) * u) * v;
    };
    const o = this._o, ox = o.getContext('2d'), img = ox.createImageData(this._cw, this._ch), px = img.data, n = this._cw * this._ch;
    const W = (this._W && this._W.length === n) ? this._W : (this._W = new Float32Array(n));
    for (let k = 0; k < n; k++) {
      const gx = this._fx[k], gy = this._fy[k]; let col;
      if (fl === 'pr') { const p = val(G.pr, gx, gy), s = val(G.sn, gx, gy); W[k] = isNaN(p) ? 0 : Math.max(p, s || 0); col = s >= 0.03 && s * 0.7 >= p * 0.5 ? sc(SCALES.sn.stops, s) : sc(SCALES.pr.stops, p); }
      else col = sc(SCALES[fl].stops, val(G[fl], gx, gy));
      if (!col) continue;
      const q = k * 4; px[q] = col[0]; px[q + 1] = col[1]; px[q + 2] = col[2]; px[q + 3] = col[3] * 255;
    }
    ox.putImageData(img, 0, 0);
    const d = this._dpr; x.setTransform(d, 0, 0, d, 0, 0);
    x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high';
    x.drawImage(o, 0, 0, this._cw * this._st, this._ch * this._st);
    const m = this._m, sz = this._sz;
    if (fl === 'pr') contours(x, W, this._cw, this._ch, this._st);
    if (fl === 'ws') {
      x.strokeStyle = 'rgba(11,20,51,.8)'; x.fillStyle = 'rgba(11,20,51,.8)'; x.lineWidth = 2;
      for (let py = 40; py < sz.y; py += 64) for (let pxx = 32; pxx < sz.x; pxx += 64) {
        const ll = m.containerPointToLatLng([pxx, py]), gx = (ll.lng - G.lo0) / G.dlo, gy = (ll.lat - G.la0) / G.dla;
        const ix = Math.round(gx), iy = Math.round(gy); if (ix < 0 || iy < 0 || ix >= nx || iy >= ny) continue;
        const dd = G.wd[(iy * nx + ix) * T + t0], s = val(G.ws, gx, gy); if (isNaN(dd) || isNaN(s)) continue;
        const r = (dd + 180) * Math.PI / 180, L2 = 10 + Math.min(14, s / 6), ex = pxx + Math.sin(r) * L2, ey = py - Math.cos(r) * L2;
        x.beginPath(); x.moveTo(pxx - Math.sin(r) * L2, py + Math.cos(r) * L2); x.lineTo(ex, ey); x.stroke();
        x.beginPath(); x.moveTo(ex, ey); x.lineTo(ex - Math.sin(r - 0.5) * 7, ey + Math.cos(r - 0.5) * 7); x.lineTo(ex - Math.sin(r + 0.5) * 7, ey + Math.cos(r + 0.5) * 7); x.fill();
      }
    }
    if (place) {
      const p = m.latLngToContainerPoint([place.lat, place.lon]), gx = (place.lon - G.lo0) / G.dlo, gy = (place.lat - G.la0) / G.dla;
      const v = fl === 'pr' ? val(G.pr, gx, gy) : val(G[fl], gx, gy);
      if (!isNaN(v)) {
        const s = fl === 'pr' ? (v < 0.05 ? 'sec' : r1(v) + ' mm') : fl === 'tp' ? r0(v) + '°' : fl === 'ws' ? r0(v) + ' km/h' : r0(v) + ' %';
        x.font = '700 13px "Red Hat Text",sans-serif'; const w = x.measureText(s).width + 14;
        x.fillStyle = 'rgba(11,20,51,.92)'; x.beginPath(); if (x.roundRect) x.roundRect(p.x + 10, p.y - 12, w, 24, 8); else x.rect(p.x + 10, p.y - 12, w, 24); x.fill();
        x.fillStyle = '#f3d27a'; x.fillText(s, p.x + 17, p.y + 5);
      }
    }
  }
}) : null;
/* Contours des zones de pluie/neige (carrés marchants) : limite de la zone, puis pluie modérée et forte */
const CONT = [[0.1, 'rgba(255,255,255,.95)', 2], [1, 'rgba(8,24,90,.8)', 1.4], [5, 'rgba(110,0,70,.85)', 1.4]];
function contours(x, V, cw, ch, st) {
  const lerp = (a, b, th) => (th - a) / ((b - a) || 1e-6);
  for (const [th, col, lw] of CONT) {
    x.beginPath();
    for (let j = 0; j < ch - 1; j++) for (let i = 0; i < cw - 1; i++) {
      const a = V[j * cw + i], b = V[j * cw + i + 1], c = V[(j + 1) * cw + i + 1], d = V[(j + 1) * cw + i];
      const idx = (a >= th ? 8 : 0) | (b >= th ? 4 : 0) | (c >= th ? 2 : 0) | (d >= th ? 1 : 0);
      if (idx === 0 || idx === 15) continue;
      const X = (i + 0.5) * st, Y = (j + 0.5) * st;
      const T = [X + lerp(a, b, th) * st, Y], R = [X + st, Y + lerp(b, c, th) * st], B = [X + lerp(d, c, th) * st, Y + st], Lp = [X, Y + lerp(a, d, th) * st];
      const seg = (p, q) => { x.moveTo(p[0], p[1]); x.lineTo(q[0], q[1]); };
      switch (idx) {
        case 1: case 14: seg(Lp, B); break; case 2: case 13: seg(B, R); break; case 3: case 12: seg(Lp, R); break;
        case 4: case 11: seg(T, R); break; case 6: case 9: seg(T, B); break; case 7: case 8: seg(Lp, T); break;
        case 5: seg(Lp, T); seg(B, R); break; case 10: seg(T, R); seg(Lp, B); break;
      }
    }
    x.strokeStyle = col; x.lineWidth = lw; x.lineJoin = 'round'; x.stroke();
  }
}
async function loadGrid() {
  if (gLoading || !place) return; gLoading = true;
  note('Calcul de la prévision sur la zone…');
  const N = 13, span = 0.9; // ~200 km autour du lieu, un point tous les ~15 km
  const la0 = place.lat - span, lo0 = place.lon - span * 1.35, dla = 2 * span / (N - 1), dlo = 2 * span * 1.35 / (N - 1);
  const lats = [], lons = [];
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { lats.push((la0 + j * dla).toFixed(3)); lons.push((lo0 + i * dlo).toFixed(3)); }
  try {
    let j = await getJSON(`${API}?latitude=${lats.join(',')}&longitude=${lons.join(',')}&hourly=precipitation,snowfall,temperature_2m,wind_gusts_10m,wind_direction_10m,cloud_cover&forecast_days=5&timezone=auto`, 25000);
    if (!Array.isArray(j)) j = [j];
    const times = j[0].hourly.time, T = times.length, n = j.length, mk = () => new Float32Array(n * T);
    const g = { nx: N, ny: N, la0, lo0, dla, dlo, T, times, off: j[0].utc_offset_seconds || 0, pr: mk(), sn: mk(), tp: mk(), ws: mk(), wd: mk(), cc: mk(), c: [place.lat, place.lon] };
    const keys = { pr: 'precipitation', sn: 'snowfall', tp: 'temperature_2m', ws: 'wind_gusts_10m', wd: 'wind_direction_10m', cc: 'cloud_cover' };
    j.forEach((loc, k) => { for (const [a, v] of Object.entries(keys)) { const arr = loc.hourly[v] || []; let lastV = 0; for (let tt = 0; tt < T; tt++) { const x = arr[tt]; if (x != null) lastV = x; g[a][k * T + tt] = x ?? lastV; } } });
    const nk = new Date(Date.now() + g.off * 1000).toISOString().slice(0, 13);
    g.i0 = Math.max(0, times.findIndex(t => t.slice(0, 13) === nk));
    g.at = Date.now(); G = g;
    if (mode !== 'radar') { setRange(); showT(0); note('Prévision sur la zone'); }
    if (gLayer) gLayer.prep();
  } catch (e) { note('Prévision indisponible pour le moment.'); }
  finally { gLoading = false; }
}
function maxT() { return mode === 'radar' ? Math.max(0, frames.length - 1) : G ? Math.min(SPANS[mode], G.T - 1 - G.i0) : 0; }
function setRange() { const r = $('rad-range'); r.min = 0; r.max = maxT(); r.step = mode === 'radar' ? 1 : 0.05; }
function showT(v) {
  cur = Math.max(0, Math.min(maxT(), v));
  $('rad-range').value = cur;
  if (mode === 'radar') {
    if (!frames.length) return;
    const k = Math.round(cur);
    layers.forEach((l, i) => l.setOpacity(i === k ? 0.95 : 0));
    $('rad-time').textContent = new Date(frames[k].time * 1000).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
    return;
  }
  if (!G) return;
  const t = G.times[Math.min(G.T - 1, G.i0 + Math.round(cur))], dt = dateOf(t);
  $('rad-time').textContent = (Math.round(cur) === 0 ? 'Maint.' : JOURS[dt.getDay()]) + ' ' + t.slice(11, 13) + 'h';
  if (gLayer) gLayer.draw();
}
const PLAY = '<svg viewBox="0 0 24 24"><path d="M7 4l13 8-13 8z" fill="currentColor"/></svg>', PAUSE = '<svg viewBox="0 0 24 24"><path d="M6 4h4v16H6zM14 4h4v16h-4z" fill="currentColor"/></svg>';
$('rad-play').innerHTML = PLAY;
let hold = 0;
function play(on) {
  cancelAnimationFrame(raf); raf = 0; timer = on || null;
  $('rad-play').innerHTML = on ? PAUSE : PLAY; $('rad-play').setAttribute('aria-label', on ? 'Pause' : 'Lecture');
  if (!on) return;
  if (cur >= maxT() - 0.01) showT(0);
  last = performance.now(); hold = 0;
  const step = now => {
    const dt = Math.min(0.1, (now - last) / 1000); last = now;
    if (hold > 0) { hold -= dt; if (hold <= 0) showT(0); }
    else {
      let v = cur + dt * SPEED[mode];
      if (mode === 'radar') { // le radar avance image par image avec une petite pause
        v = cur + dt * SPEED.radar;
        if (Math.floor(v) !== Math.floor(cur) || v >= maxT()) showT(Math.min(maxT(), Math.floor(v))); cur = v;
      } else showT(v);
      if (v >= maxT()) hold = 2;
    }
    raf = requestAnimationFrame(step);
  };
  raf = requestAnimationFrame(step);
}
$('rad-play').addEventListener('click', () => play(!timer));
$('rad-range').addEventListener('input', e => { play(false); showT(+e.target.value); });
function setMode(m) {
  mode = m; play(false);
  document.querySelectorAll('#mode-sel button').forEach(b => b.setAttribute('aria-pressed', b.dataset.m === m));
  $('fl-sel').classList.toggle('hidden', m === 'radar');
  layers.forEach(l => l.setOpacity(0));
  if (m === 'radar') {
    if (gLayer && map.hasLayer(gLayer)) map.removeLayer(gLayer);
    setRange(); showT(frames.length - 1);
    note(frames.length ? `Radar observé · ${frames.length} images sur 2 h` : 'Radar observé');
  } else {
    if (!gLayer && GridLayer) gLayer = new GridLayer();
    if (gLayer && !map.hasLayer(gLayer)) gLayer.addTo(map);
    if (!G || Math.abs(G.c[0] - place.lat) > 0.3 || Math.abs(G.c[1] - place.lon) > 0.3 || Date.now() - (G.at || 0) > 30 * 60e3) loadGrid();
    else { setRange(); showT(0); note(m === 'h8' ? 'Les 8 prochaines heures, heure par heure' : 'Les 4 prochains jours'); gLayer.prep(); }
  }
  legend();
}
$('mode-sel').addEventListener('click', e => { const b = e.target.closest('button'); if (b && map) setMode(b.dataset.m); });
$('fl-sel').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; fl = b.dataset.l; $('fl-sel').querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', x === b)); legend(); if (gLayer) gLayer.draw(); });

/* ---------- Villes favorites ---------- */
function sumKey(p) { return 'mm_sum_' + p.lat.toFixed(2) + '_' + p.lon.toFixed(2); }
function renderCities() {
  const box = $('cities');
  const list = stars.slice();
  if (place && !list.some(s => same(s, place))) list.unshift({ ...place, temp: true });
  box.innerHTML = list.map((s, i) => {
    const sm = LS.get(sumKey(s), null), on = same(s, place);
    return `<button class="city${on ? ' on' : ''}" data-c="${i}">${sm ? ic(IMG[sm.k] ? sm.k : 'cloudy', sm.n) : ''}<span>${s.gps ? '◎ ' : ''}${esc(s.name)}</span>${sm ? `<b>${esc(sm.t)}°</b>` : ''}</button>`;
  }).join('') + `<button class="city add" id="city-gps" aria-label="Ma position">◎ Ma position</button><button class="city add" id="city-add" aria-label="Ajouter une ville">＋ Ville</button>`;
  box._list = list;
  const st = $('btn-star'), isS = place && stars.some(s => same(s, place));
  st.setAttribute('aria-pressed', !!isS); st.setAttribute('aria-label', isS ? 'Retirer des favoris' : 'Ajouter aux favoris');
  st.innerHTML = `<svg viewBox="0 0 24 24" fill="${isS ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M12 3l2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9z"/></svg>`;
  box.querySelector('.on')?.scrollIntoView?.({ inline: 'center', block: 'nearest' });
}
let lpT = null, lpDone = false;
$('cities').addEventListener('pointerdown', e => {
  const b = e.target.closest('[data-c]'); if (!b) return; lpDone = false;
  lpT = setTimeout(() => { const p = $('cities')._list[+b.dataset.c]; if (stars.some(s => same(s, p))) { lpDone = true; askRemove(p); } }, 650);
});
['pointerup', 'pointerleave', 'pointercancel'].forEach(ev => $('cities').addEventListener(ev, () => clearTimeout(lpT)));
function askRemove(p) {
  const t = $('toast'); t.innerHTML = `Retirer ${esc(p.name)} ? <button id="rm-ok" style="margin-left:8px;text-decoration:underline;font-weight:800">Oui</button>`;
  t.classList.remove('hidden'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.add('hidden'), 4000);
  $('rm-ok').onclick = () => { stars = stars.filter(s => !same(s, p)); LS.set('mm_stars', stars); renderCities(); renderFavs(); t.classList.add('hidden'); };
}
$('cities').addEventListener('click', e => {
  if (lpDone) { lpDone = false; return; }
  if (e.target.closest('#city-gps')) { gps(); return; }
  if (e.target.closest('#city-add')) { show('lieux'); setTimeout(() => $('q').focus(), 50); return; }
  const b = e.target.closest('[data-c]'); if (b) { const p = $('cities')._list[+b.dataset.c]; if (!same(p, place)) setPlace({ name: p.name, sub: p.sub, lat: p.lat, lon: p.lon }, true); }
});
$('btn-star').addEventListener('click', () => {
  if (!place) return;
  if (stars.some(s => same(s, place))) { stars = stars.filter(s => !same(s, place)); toast('Retirée des favoris'); }
  else { stars.push({ name: place.name, sub: place.sub, lat: place.lat, lon: place.lon }); toast('Ajoutée aux favoris'); }
  LS.set('mm_stars', stars); renderCities(); renderFavs();
});

/* ---------- Lieux ---------- */
function addStar(p) {
  if (!p || stars.some(s => same(s, p))) return false;
  stars.push({ name: p.name, sub: p.sub, lat: p.lat, lon: p.lon, gps: !!p.gps });
  LS.set('mm_stars', stars); return true;
}
function setPlace(p, stay, star) {
  place = p; LS.set('mm_place', p);
  if (star && addStar(p)) toast(p.name + ' ajoutée à vos villes');
  favs = [p, ...favs.filter(f => Math.abs(f.lat - p.lat) > 0.01 || Math.abs(f.lon - p.lon) > 0.01)].slice(0, 12);
  LS.set('mm_favs', favs); renderFavs();
  renderCities(); if (!stay) show('prev'); load(false);
  if (map) { map.setView([p.lat, p.lon], 10); mapAt = { ...p }; setMark(); G = null; if (mode !== 'radar') loadGrid(); }
}
function renderFavs() {
  $('stars-l').innerHTML = stars.length ? stars.map((f, i) => `<div style="display:flex;align-items:center"><button class="fav" data-si="${i}" style="flex:1"><div><b>${esc(f.name)}</b><div class="small mute">${esc(f.sub || '')}</div></div></button><button class="x" data-sx="${i}" aria-label="Retirer ${esc(f.name)} des favoris">✕</button></div>`).join('') : '<div class="mute small">Touchez l’étoile en haut pour ajouter la ville affichée.</div>';
  $('favs').innerHTML = favs.length ? favs.map((f, i) => `<div style="display:flex;align-items:center"><button class="fav" data-i="${i}" style="flex:1"><div><b>${esc(f.name)}</b><div class="small mute">${esc(f.sub || '')}</div></div></button><button class="x" data-x="${i}" aria-label="Retirer ${esc(f.name)}">✕</button></div>`).join('') : '<div class="mute small">Les lieux que vous consultez apparaîtront ici.</div>';
}
$('stars-l').addEventListener('click', e => {
  const x = e.target.closest('[data-sx]'); if (x) { stars.splice(+x.dataset.sx, 1); LS.set('mm_stars', stars); renderFavs(); renderCities(); return; }
  const b = e.target.closest('[data-si]'); if (b) setPlace(stars[+b.dataset.si]);
});
$('favs').addEventListener('click', e => {
  const x = e.target.closest('[data-x]'); if (x) { favs.splice(+x.dataset.x, 1); LS.set('mm_favs', favs); renderFavs(); return; }
  const b = e.target.closest('[data-i]'); if (b) setPlace(favs[+b.dataset.i]);
});
let lastRes = [];
$('f-q').addEventListener('submit', async e => {
  e.preventDefault();
  const q = $('q').value.trim(); if (q.length < 2) return;
  $('res').innerHTML = '<div class="mute small" style="padding:10px">Recherche…</div>';
  try {
    const j = await getJSON(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=10&language=fr&format=json`);
    lastRes = (j.results || []).map(r => ({ name: r.name, sub: [r.admin2 || r.admin1, r.country].filter(Boolean).join(', ') + '', lat: r.latitude, lon: r.longitude }));
    $('res').innerHTML = lastRes.length ? lastRes.map((r, i) => `<button class="res" data-r="${i}"><div><b>${esc(r.name)}</b><div class="small mute">${esc(r.sub)}</div></div></button>`).join('') : '<div class="mute small" style="padding:10px">Aucun lieu trouvé.</div>';
  } catch (er) { $('res').innerHTML = '<div class="mute small" style="padding:10px">Recherche impossible (connexion ?).</div>'; }
});
$('res').addEventListener('click', e => { const b = e.target.closest('[data-r]'); if (b) { setPlace(lastRes[+b.dataset.r], false, true); $('q').value = ''; $('res').innerHTML = ''; } });
function gps() {
  if (!navigator.geolocation) { err('La localisation n’est pas disponible sur cet appareil.'); return; }
  $('lieu-sub').textContent = 'Localisation…'; toast('Localisation en cours…');
  navigator.geolocation.getCurrentPosition(async pos => {
    const lat = +pos.coords.latitude.toFixed(4), lon = +pos.coords.longitude.toFixed(4);
    let name = 'Ma position', sub = `${lat}, ${lon}`;
    try {
      const j = await getJSON(`https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat}&longitude=${lon}&localityLanguage=fr`);
      name = j.locality || j.city || name; sub = ['Position GPS', j.principalSubdivision].filter(Boolean).join(' · ');
    } catch (e) {}
    setPlace({ name, sub, lat, lon, gps: true }, true, true);
    $('lieu-sub').textContent = sub;
  }, () => { err('Localisation refusée. Autorisez-la dans les réglages, ou cherchez un lieu.'); if (place) $('lieu-sub').textContent = place.sub || ''; }, { enableHighAccuracy: true, timeout: 12000, maximumAge: 300000 });
}
$('btn-refresh').addEventListener('click', async () => {
  const b = $('btn-refresh'); if (b.classList.contains('spin')) return;
  b.classList.add('spin');
  try {
    if (map) { loadRadar(); if (mode !== 'radar' && (!G || Date.now() - G.at > 5 * 60e3)) { G = null; loadGrid(); } }
    await load(true);
    if (!$('err').classList.contains('hidden')) toast('Mise à jour impossible');
    else toast('À jour · ' + new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }));
  } finally { b.classList.remove('spin'); }
});
function renderDrop() {
  const d = $('drop');
  d.innerHTML = stars.map((s, i) => { const sm = LS.get(sumKey(s), null); return `<button class="dd${same(s, place) ? ' on' : ''}" data-d="${i}">${sm ? `<img src="img/${esc(imgOf(sm.k, sm.n) || 'soleil-nuage')}.webp" alt="">` : '<span class="ph"></span>'}<span class="nm"><b>${s.gps ? '◎ ' : ''}${esc(s.name)}</b><small>${esc(s.sub || '')}</small></span>${sm ? `<b class="tp">${esc(sm.t)}°</b>` : ''}</button>`; }).join('') +
    `<div class="dd-act"><button id="dd-gps">◎ Ma position</button><button id="dd-add">＋ Ajouter une ville</button><button id="dd-man">Gérer</button></div>`;
}
function toggleDrop(on) {
  const d = $('drop'); on = on ?? d.classList.contains('hidden');
  if (on) renderDrop();
  d.classList.toggle('hidden', !on); $('lieu-btn').setAttribute('aria-expanded', on);
}
$('lieu-btn').addEventListener('click', e => { e.stopPropagation(); toggleDrop(); });
$('drop').addEventListener('click', e => {
  e.stopPropagation();
  const b = e.target.closest('[data-d]'); if (b) { toggleDrop(false); const p = stars[+b.dataset.d]; if (!same(p, place)) setPlace(p, true); return; }
  if (e.target.closest('#dd-gps')) { toggleDrop(false); gps(); return; }
  if (e.target.closest('#dd-add')) { toggleDrop(false); show('lieux'); setTimeout(() => $('q').focus(), 50); return; }
  if (e.target.closest('#dd-man')) { toggleDrop(false); show('lieux'); }
});
document.addEventListener('click', () => toggleDrop(false));

/* ---------- Navigation ---------- */
function fitRadar() {
  const r = $('v-radar');
  r.style.top = document.querySelector('header').offsetHeight + 'px';
  r.style.bottom = $('tabs').offsetHeight + 'px';
  if (map) map.invalidateSize();
}
addEventListener('resize', () => { if (!$('v-radar').classList.contains('hidden')) fitRadar(); });
function show(v) {
  ['prev', 'hours', 'days', 'mont', 'radar', 'lieux'].forEach(k => $('v-' + k).classList.toggle('hidden', k !== v));
  document.querySelectorAll('#tabs button').forEach(b => { if (b.dataset.v === v) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
  document.body.dataset.v = v; FX.pause(v !== 'prev'); document.body.classList.toggle('map-on', v === 'radar'); document.body.classList.remove('hdr-hide');
  if (v === 'radar') { fitRadar(); setTimeout(initMap, 30); setTimeout(fitRadar, 350); setTimeout(fitRadar, 1000); } else play(false);
  scrollTo(0, 0);
}
$('tabs').addEventListener('click', e => { const b = e.target.closest('button'); if (b) show(b.dataset.v); });
document.addEventListener('visibilitychange', () => { if (!document.hidden && D && Date.now() - D.at > 10 * 60e3) load(true); });

document.querySelectorAll('.lnk-src').forEach(b => b.addEventListener('click', () => { show('lieux'); $('src').open = true; $('src').scrollIntoView({ block: 'center' }); }));

/* ---------- En-tête qui se cache quand on fait défiler ---------- */
{
  let lastY = scrollY, acc = 0, ticking = false;
  addEventListener('scroll', () => {
    if (ticking) return; ticking = true;
    requestAnimationFrame(() => {
      ticking = false;
      const y = scrollY, dy = y - lastY; lastY = y;
      document.body.classList.toggle('defile', y > 24);
      if (document.body.classList.contains('map-on')) return;
      acc = (dy > 0) === (acc > 0) ? acc + dy : dy;
      if (y < 40) document.body.classList.remove('hdr-hide');
      else if (acc > 24) document.body.classList.add('hdr-hide');
      else if (acc < -18) document.body.classList.remove('hdr-hide');
    });
  }, { passive: true });
}
/* ---------- Rubriques ---------- */
const hdr = document.querySelector('header');
const setHH = () => document.documentElement.style.setProperty('--hh', hdr.offsetHeight + 'px');
new ResizeObserver(setHH).observe(hdr);
const rubs = [...document.querySelectorAll('#rubs a')];
rubs.forEach(a => a.addEventListener('click', e => { e.preventDefault(); const el = document.querySelector(a.getAttribute('href')); if (el) scrollTo({ top: el.getBoundingClientRect().top + scrollY - hdr.offsetHeight - 60, behavior: 'smooth' }); }));
const secObs = new IntersectionObserver(es => { es.forEach(en => { if (en.isIntersecting) rubs.forEach(a => { const on = a.getAttribute('href') === '#' + en.target.dataset.rub; a.classList.toggle('on', on); if (on) a.style.setProperty('--sc', getComputedStyle(en.target).getPropertyValue('--sc')); }); }); }, { rootMargin: '-35% 0px -60% 0px' });
[['r-now', 'r-now'], ['r-48', 'r-48'], ['r-per', 'r-per'], ['r-courbe', 'r-courbe'], ['r-det', 'r-det']].forEach(([r, id]) => { const el = $(id); if (el) { el.dataset.rub = r; secObs.observe(el); } });
/* ---------- Présentation au premier lancement ---------- */
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const ONB = [
  () => `<img class="lg" src="img/logo.webp" alt="Tramontane"><h1>Bienvenue sur Tramontane</h1><p>La météo claire et précise, du village aux sommets.</p><div class="ics"><img src="img/soleil.webp" alt=""><img src="img/averses.webp" alt=""><img src="img/neige.webp" alt=""><img src="img/vent.webp" alt=""></div>`,
  () => `<img src="img/soleil-nuage.webp" alt="" style="width:110px"><h1>Choisis tes villes</h1><p>Touche « Ma position » pour te localiser : l’endroit est gardé dans tes villes, même quand tu en pars. Ajoute autant de villes que tu veux, elles s’affichent en haut.</p><button class="abt" id="onb-gps" style="margin-top:6px">◎ Me localiser maintenant</button>`,
  () => standalone ? `<img src="img/averses.webp" alt="" style="width:110px"><h1>Comment la lire</h1><div class="legend-l"><div><b style="color:#7dffb0">En bref</b> : ta journée en quelques phrases, tout en haut.</div><div><span class="mm">${DROP}6 mm</span> la pluie, <span class="mm sn">${FLAKE}3 cm</span> la neige.</div><div><span class="dot" style="width:10px;height:10px;border-radius:50%;background:#4fc1c6"></span>La confiance : vert quand la prévision est sûre, rouge quand elle est incertaine.</div><div>Onglet <b>Carte</b> : radar, puis pluie, vent et température qui défilent sur 8 h ou 4 jours.</div></div>`
    : `<img src="img/logo.webp" alt="" style="width:120px"><h1>Installe-la sur ton téléphone</h1><div class="steps"><div><b>1</b>Dans Safari, touche le bouton Partager (le carré avec une flèche).</div><div><b>2</b>Choisis « Sur l’écran d’accueil ».</div><div><b>3</b>Touche « Ajouter » : Tramontane s’ouvre en plein écran et se met à jour toute seule.</div></div>`
];
let onbI = 0;
function showOnb(i) {
  onbI = i; $('onb').classList.remove('hidden');
  $('onb-st').innerHTML = ONB[i](); $('onb-st').style.animation = 'none'; void $('onb-st').offsetWidth; $('onb-st').style.animation = '';
  $('onb-dots').innerHTML = ONB.map((_, k) => `<i class="${k === i ? 'on' : ''}"></i>`).join('');
  $('onb-go').textContent = i === ONB.length - 1 ? 'Commencer' : 'Suivant';
  $('onb-gps')?.addEventListener('click', () => { gps(); $('onb-gps').textContent = 'Localisation…'; });
}
function endOnb() { $('onb').classList.add('hidden'); LS.set('mm_onb', 1); if (!place) show('lieux'); }
$('onb-go').addEventListener('click', () => onbI < ONB.length - 1 ? showOnb(onbI + 1) : endOnb());
$('onb-sk').addEventListener('click', endOnb);
$('ab-onb').addEventListener('click', () => showOnb(0));
$('ab-share').addEventListener('click', () => $('btn-share').click());
$('ab-upd').addEventListener('click', () => { sessionStorage.removeItem('mm_rl'); toast('Recherche de mise à jour…'); fetch('version.json?t=' + Date.now(), { cache: 'no-store' }).then(r => r.json()).then(j => { if (j.v !== VERSION) checkVersion(); else toast('Tramontane est à jour (v' + VERSION + ')'); }).catch(() => toast('Pas de connexion')); });
$('ab-ver').textContent = 'Version ' + VERSION + (standalone ? ' · installée sur l’écran d’accueil' : '');

/* ---------- Démarrage ---------- */
{ const q = new URLSearchParams(location.search); const la = parseFloat(q.get('lat')), lo = parseFloat(q.get('lon'));
  if (!isNaN(la) && !isNaN(lo)) { const p = { name: q.get('n') || 'Lieu partagé', sub: q.get('s') || '', lat: la, lon: lo }; place = p; LS.set('mm_place', p); favs = [p, ...favs.filter(f => Math.abs(f.lat - la) > 0.01 || Math.abs(f.lon - lo) > 0.01)].slice(0, 12); LS.set('mm_favs', favs); history.replaceState(null, '', location.pathname); } }
renderFavs(); renderCities();
if (!LS.get('mm_onb', 0)) showOnb(0);
if (place) load(false); else { show('lieux'); $('hero-desc').textContent = 'Choisissez un lieu'; }
/* Mises à jour automatiques : l'appli installée sur l'écran d'accueil récupère la dernière version à chaque ouverture */
if ('serviceWorker' in navigator) {
  const hadCtl = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(reg => {
    document.addEventListener('visibilitychange', () => { if (!document.hidden) reg.update().catch(() => {}); });
  }).catch(() => {});
  let reloaded = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (hadCtl && !reloaded) { reloaded = true; LS.set('mm_updated', VERSION); location.reload(); } });
}
// Vérifie la version publiée à l'ouverture ET à chaque retour dans l'appli (sur iPhone, l'appli
// de l'écran d'accueil n'est pas rechargée quand on y revient). Le paramètre ?u= contourne le cache de GitHub.
function checkVersion() {
  fetch('version.json?t=' + Date.now(), { cache: 'no-store' }).then(r => r.json()).then(j => {
    if (j && j.v && j.v !== VERSION && sessionStorage.getItem('mm_rl') !== j.v) {
      sessionStorage.setItem('mm_rl', j.v); LS.set('mm_updated', j.v);
      location.replace(location.pathname + '?u=' + encodeURIComponent(j.v) + location.hash);
    }
  }).catch(() => {});
}
checkVersion();
let lastCheck = Date.now();
document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - lastCheck > 30e3) { lastCheck = Date.now(); checkVersion(); } });
if (new URLSearchParams(location.search).has('u')) history.replaceState(null, '', location.pathname + location.hash);
if (LS.get('mm_updated', null) && LS.get('mm_updated', null) === VERSION) { LS.set('mm_updated', null); setTimeout(() => toast('Tramontane mise à jour (v' + VERSION + ')'), 800); }
}
