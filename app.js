/* Tramontane — prévisions croisées multi-modèles + radar
   Données : Open-Meteo (modèles Météo-France, ECMWF, DWD, Met Office, NOAA), RainViewer (radar). */
{
const VERSION = '1.2';
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const LS = {
  get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
};

/* ---------- Modèles et poids ----------
   Poids = confiance qu'on accorde au modèle. AROME (1,3 km) est le meilleur à courte échéance
   mais ne couvre que la France et 2 jours ; ECMWF est la référence à moyenne échéance. */
const MODELS = [
  { id: 'meteofrance_arome_france_hd', nom: 'AROME HD', org: 'Météo-France, 1,5 km', w: 3 },
  { id: 'ecmwf_ifs',                    nom: 'ECMWF IFS', org: 'Centre européen, 9 km', w: 2.5 },
  { id: 'meteofrance_arpege_europe',    nom: 'ARPEGE',   org: 'Météo-France, 11 km', w: 1.5 },
  { id: 'icon_seamless',                nom: 'ICON',     org: 'DWD Allemagne', w: 1.5 },
  { id: 'ukmo_seamless',                nom: 'UKMO',     org: 'Met Office R.-U.', w: 1.5 },
  { id: 'gfs_seamless',                 nom: 'GFS',      org: 'NOAA États-Unis', w: 1 }
];
const VARS = ['temperature_2m','apparent_temperature','relative_humidity_2m','precipitation','snowfall','cloud_cover','wind_speed_10m','wind_direction_10m','wind_gusts_10m','weather_code','pressure_msl'];
const API = 'https://api.open-meteo.com/v1/forecast';

let place = LS.get('mm_place', null);
let favs = LS.get('mm_favs', []);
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

/* ---------- Icônes ---------- */
const SUN = '<circle cx="32" cy="28" r="10" fill="#f7e463"/><g stroke="#f7e463" stroke-width="3" stroke-linecap="round"><path d="M32 8v5M32 43v5M12 28h5M47 28h5M18 14l3.5 3.5M42.5 38.5 46 42M18 42l3.5-3.5M42.5 17.5 46 14"/></g>';
const MOON = '<path d="M38 12a16 16 0 1 0 12 26A13 13 0 0 1 38 12z" fill="#d9defa"/>';
const CLOUD = (y = 0, c = '#eef2ff') => `<path transform="translate(0 ${y})" d="M20 50h26a10 10 0 0 0 0-20 14 14 0 0 0-26.5 3A8.5 8.5 0 0 0 20 50z" fill="${c}"/>`;
const DROPS = (n, c = '#4fc1c6') => `<g stroke="${c}" stroke-width="3" stroke-linecap="round">${[22, 32, 42].slice(0, n).map(x => `<path d="M${x} 54l-3 7"/>`).join('')}</g>`;
const FLAKES = '<g fill="#eef2ff">' + [22, 32, 42].map((x, i) => `<circle cx="${x - 2}" cy="${57 + (i % 2) * 3}" r="2.6"/>`).join('') + '</g>';
function ic(kind, night) {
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
const DESC = { clear: 'Ciel dégagé', partly: 'Éclaircies', cloudy: 'Nuageux', overcast: 'Couvert', fog: 'Brouillard', drizzle: 'Faibles pluies', rain: 'Pluie', heavy: 'Fortes pluies', snow: 'Neige', sleet: 'Pluie et neige', storm: 'Orages' };
const ARROW = d => `<svg viewBox="0 0 24 24" aria-hidden="true" style="transform:rotate(${(d ?? 0) + 180}deg)"><path d="M12 3l6 16-6-4-6 4z" fill="currentColor"/></svg>`;

function kindOf(o) {
  if (o.thunder >= 0.3 && o.pr >= 0.3) return 'storm';
  if (o.pr >= 0.15 && o.prob >= 0.35) {
    const snowy = o.snow > 0.05 || o.temp <= 0.5;
    if (snowy) return o.temp > 1.5 ? 'sleet' : 'snow';
    return o.pr >= 2.5 ? 'heavy' : o.pr >= 0.5 ? 'rain' : 'drizzle';
  }
  if (o.fog >= 0.4) return 'fog';
  if (o.cloud < 20) return 'clear';
  if (o.cloud < 55) return 'partly';
  if (o.cloud < 85) return 'cloudy';
  return 'overcast';
}

/* ---------- Téléchargement ---------- */
async function getJSON(url) {
  const r = await fetch(url);
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error(j.reason || ('HTTP ' + r.status));
  return j;
}
const pick = (h, v, id) => h[v + '_' + id] ?? h[v];
async function fetchModel(m, p) {
  const j = await getJSON(`${API}?latitude=${p.lat}&longitude=${p.lon}&hourly=${VARS.join(',')}&models=${m.id}&forecast_days=10&timezone=auto`);
  const h = j.hourly || {};
  const out = { id: m.id, time: h.time || [], off: j.utc_offset_seconds || 0, elev: j.elevation };
  for (const v of VARS) out[v] = pick(h, v, m.id) || [];
  if (!out.temperature_2m.some(x => x != null)) throw new Error('pas de données ici');
  return out;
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
function blend(raw, base) {
  const ref = raw.reduce((a, b) => (b.time.length > a.time.length ? b : a));
  const T = ref.time, off = ref.off;
  const idx = raw.map(m => { const map = new Map(m.time.map((t, i) => [t, i])); return T.map(t => map.get(t)); });
  const W = id => MODELS.find(m => m.id === id).w;
  const H = T.map((t, i) => {
    const L = {}; VARS.forEach(v => (L[v] = []));
    const per = {};
    raw.forEach((m, k) => {
      const j = idx[k][i]; if (j == null) return;
      const w = W(m.id);
      const tv = m.temperature_2m[j];
      if (tv == null) return;
      per[m.id] = { temp: tv, pr: m.precipitation[j], wg: m.wind_gusts_10m[j], ws: m.wind_speed_10m[j] };
      VARS.forEach(v => { const x = m[v][j]; if (x != null) L[v].push([x, w]); });
    });
    const n = L.temperature_2m.length;
    if (!n) return null;
    const totW = L.precipitation.reduce((s, [, w]) => s + w, 0) || 1;
    const wet = L.precipitation.filter(([x]) => x >= 0.1).reduce((s, [, w]) => s + w, 0) / totW;
    const codes = L.weather_code, cw = codes.reduce((s, [, w]) => s + w, 0) || 1;
    let vx = 0, vy = 0;
    raw.forEach((m, k) => { const j = idx[k][i]; if (j == null) return; const d = m.wind_direction_10m[j], s = m.wind_speed_10m[j]; if (d == null || s == null) return; const w = W(m.id) * (s + 0.5); vx += Math.sin(d * Math.PI / 180) * w; vy += Math.cos(d * Math.PI / 180) * w; });
    const temps = L.temperature_2m.map(([x]) => x);
    const o = {
      t, n, per,
      temp: wmean(L.temperature_2m), tsd: wsd(L.temperature_2m), tmin: Math.min(...temps), tmax: Math.max(...temps),
      feels: wmean(L.apparent_temperature), rh: wmean(L.relative_humidity_2m),
      pr: wmean(L.precipitation) || 0, prob: wet, snow: wmean(L.snowfall) || 0,
      cloud: wmean(L.cloud_cover) ?? 50, ws: wmean(L.wind_speed_10m), wg: wmean(L.wind_gusts_10m),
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
    const pl = k => Object.entries(per).map(([id, v]) => [v[k], W(id)]);
    const pw = pl('pr'), tw = pl('tmax'), gw = pl('wg');
    const totW = pw.reduce((s, [, w]) => s + w, 0) || 1;
    const prob = pw.filter(([x]) => x >= 1).reduce((s, [, w]) => s + w, 0) / totW;
    const temps = hs.map(o => o.temp);
    const dayH = hs.filter(o => +o.t.slice(11, 13) >= 8 && +o.t.slice(11, 13) <= 19);
    const dd = {
      d, hs, per, prob,
      tmin: wmean(pl('tmin')) ?? Math.min(...temps), tmax: wmean(tw) ?? Math.max(...temps),
      pr: wmean(pw) ?? hs.reduce((s, o) => s + o.pr, 0),
      sn: wmean(pl('sn')) ?? 0,
      wg: wmean(gw) ?? Math.max(...hs.map(o => o.wg || 0)),
      ws: Math.max(...hs.map(o => o.ws || 0)),
      sun: sun[d] || null,
      n: Object.keys(per).length
    };
    const agg = {
      thunder: Math.max(...dayH.map(o => o.thunder)), pr: dd.pr / 6, prob: Math.max(prob, Math.max(...dayH.map(o => o.prob)) * 0.8),
      snow: dd.sn / 6, temp: wmean(dayH.map(o => [o.temp, 1])), fog: wmean(dayH.map(o => [o.fog, 1])), cloud: wmean(dayH.map(o => [o.cloud, 1]))
    };
    dd.kind = dd.pr >= 1 && prob >= 0.35 ? kindOf({ ...agg, pr: Math.max(agg.pr, 0.2) }) : kindOf({ ...agg, pr: 0 });
    dd.conf = confidence(wsd(tw), prob, dd.pr, wsd(gw), dd.n);
    days.push(dd);
  }
  return { H: H.filter(Boolean), days, off, elev: ref.elev, models: raw.map(m => m.id) };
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
let loading = false;
async function load(force) {
  if (!place) { show('lieux'); return; }
  if (loading) return; loading = true;
  $('err').classList.add('hidden');
  const key = 'mm_cache_' + place.lat.toFixed(3) + '_' + place.lon.toFixed(3);
  const c = LS.get(key, null);
  try {
    let pack;
    if (!force && c && Date.now() - c.at < 15 * 60e3) pack = c;
    else {
      if (c) render(c); // affiche l'ancien en attendant
      $('hero-desc').textContent = 'Mise à jour…';
      const res = await Promise.allSettled(MODELS.map(m => fetchModel(m, place)));
      const raw = res.filter(r => r.status === 'fulfilled').map(r => r.value);
      if (!raw.length) throw new Error(res[0].reason?.message || 'aucun modèle n’a répondu');
      const [base, nc] = await Promise.all([fetchBase(place).catch(() => null), fetchNowcast(place).catch(() => null)]);
      pack = { at: Date.now(), raw, base, nc };
      LS.set(key, pack);
    }
    render(pack);
  } catch (e) {
    if (c) { render(c); err('Pas de connexion : affichage des dernières prévisions enregistrées (' + new Date(c.at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) + ').'); }
    else err('Impossible de charger la météo : ' + e.message);
  } finally { loading = false; }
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
  D = blend(pack.raw, pack.base);
  D.nc = pack.nc; D.at = pack.at;
  const H = D.H, nk = nowKey(D.off);
  let i0 = H.findIndex(o => o.t.slice(0, 13) === nk); if (i0 < 0) i0 = 0;
  const cur = H[i0], today = D.days.find(d => d.d === cur.t.slice(0, 10)) || D.days[0];
  const dayOf = t => D.days.find(d => d.d === t.slice(0, 10));

  $('lieu-nom').textContent = place.name;
  $('lieu-sub').textContent = [place.sub, D.elev != null ? Math.round(D.elev) + ' m' : ''].filter(Boolean).join(' · ');

  // Héros
  $('hero-t').textContent = r0(cur.temp) + '°';
  $('hero-ic').innerHTML = ic(cur.kind, isNight(cur.t, today));
  $('hero-desc').textContent = DESC[cur.kind];
  $('hero-ress').textContent = `Ressenti ${r0(cur.feels)}° · Max ${r0(today?.tmax)}° · Min ${r0(today?.tmin)}°`;
  const next24 = H.slice(i0, i0 + 24);
  const pr24 = next24.reduce((s, o) => s + o.pr, 0);
  const chips = [
    `${ARROW(cur.wd)} Vent ${dirTxt(cur.wd)} ${r0(cur.ws)} km/h`,
    `Rafales ${r0(cur.wg)} km/h${cur.wgMax > cur.wg + 10 ? ' (jusqu’à ' + r0(cur.wgMax) + ')' : ''}`,
    `Humidité ${r0(cur.rh)} %`,
    `Pluie 24 h ${r1(pr24)} mm`,
    today?.sun ? `Soleil ${today.sun.rise.slice(11, 16)} – ${today.sun.set.slice(11, 16)}` : '',
    today?.sun?.uv != null ? `UV ${r0(today.sun.uv)}` : '',
    cur.pres ? `${r0(cur.pres)} hPa` : ''
  ].filter(Boolean);
  $('hero-chips').innerHTML = chips.map(c => `<span class="chip">${c}</span>`).join('');

  // Confiance (24 h à venir)
  const sdT = wmean(next24.map(o => [o.tsd, 1])) || 0;
  const probs = next24.map(o => o.prob), pmax = Math.max(...probs);
  const cf = confidence(sdT, pmax, pr24, wmean(next24.map(o => [o.wgMax - o.wg, 1])) || 0, cur.n);
  $('conf-i').style.width = cf + '%'; $('conf-i').style.background = confCol(cf);
  $('conf-v').textContent = confLbl(cf);
  $('conf-txt').textContent = `${cur.n} modèles · écart moyen ${r1(sdT)} °C entre eux` + (pmax > 0.2 && pmax < 0.8 ? ' · ils hésitent sur la pluie' : '');

  // Pluie dans l'heure
  renderNowcast();
  renderAlerts(i0);
  renderDetails(pack.base, cur, today, i0);

  // 48 h
  const hrs = H.slice(i0, i0 + 48);
  $('hours').innerHTML = hrs.map((o, k) => `<div class="hr${k ? '' : ' now'}">
    <div class="h">${k ? hh(o.t) : 'Maint.'}</div>${ic(o.kind, isNight(o.t, dayOf(o.t)))}
    <div class="t">${r0(o.temp)}°</div>
    <div class="p">${o.pr >= 0.1 ? r1(o.pr) + ' mm' : o.prob >= 0.2 ? Math.round(o.prob * 100) + ' %' : ''}</div>
    <div class="w">${ARROW(o.wd)}${r0(o.ws)}</div></div>`).join('');
  drawChart(hrs);

  // 10 jours
  const lo = Math.min(...D.days.map(d => d.tmin)), hi = Math.max(...D.days.map(d => d.tmax)), sp = Math.max(1, hi - lo);
  $('days').innerHTML = D.days.map((d, k) => {
    const dt = dateOf(d.d);
    return `<button class="day" data-d="${esc(d.d)}">
      <div class="dn">${k === 0 && d.d === cur.t.slice(0, 10) ? 'Auj.' : JOURS[dt.getDay()]}<small>${dt.getDate()} ${MOIS[dt.getMonth()]}</small></div>
      ${ic(d.kind)}
      <div class="rng"><b class="lo">${r0(d.tmin)}°</b><span class="tr"><i style="left:${(d.tmin - lo) / sp * 100}%;right:${100 - (d.tmax - lo) / sp * 100}%;background:linear-gradient(90deg,${tColor(d.tmin)},${tColor(d.tmax)})"></i></span><b>${r0(d.tmax)}°</b></div>
      <div class="pp">${d.pr >= 0.5 ? r1(d.pr) + ' mm<br>' + Math.round(d.prob * 100) + ' %' : '&nbsp;'}<br><span class="mute">${confLbl(d.conf)}</span><span class="dot" style="background:${confCol(d.conf)}"></span></div>
    </button>`;
  }).join('');

  // Sources
  const ok = MODELS.filter(m => D.models.includes(m.id)), ko = MODELS.filter(m => !D.models.includes(m.id));
  $('sources').innerHTML = `<b style="color:var(--ink)">Modèles utilisés ici :</b> ${ok.map(m => esc(m.nom)).join(', ')}.` +
    (ko.length ? ` Non disponibles à cet endroit : ${ko.map(m => esc(m.nom)).join(', ')}.` : '') +
    `<br>Le mélange donne plus de poids à AROME à courte échéance et à ECMWF au-delà de 2 jours.<br>Mise à jour : ${new Date(D.at).toLocaleString('fr-FR', { weekday: 'short', hour: '2-digit', minute: '2-digit' })}.` +
    `<br>Données : <a href="https://open-meteo.com/" style="color:var(--ink)">Open-Meteo.com</a> (CC BY 4.0), Météo-France, ECMWF, DWD, Met Office, NOAA. Radar : <a href="https://www.rainviewer.com/" style="color:var(--ink)">RainViewer</a>. Version ${VERSION}.`;
}

function renderNowcast() {
  const nc = D.nc, card = $('nc-card');
  if (!nc || !nc.time) { card.classList.add('hidden'); return; }
  const now = new Date(Date.now() + (nc.off || D.off) * 1000).toISOString().slice(0, 16);
  let s = nc.time.findIndex(t => t > now); s = Math.max(0, s - 1);
  const sl = nc.time.slice(s, s + 8).map((t, k) => ({ t, pr: nc.pr[s + k] || 0, sn: nc.sn[s + k] || 0 }));
  if (!sl.length) { card.classList.add('hidden'); return; }
  card.classList.remove('hidden');
  const mx = Math.max(0.4, ...sl.map(o => o.pr));
  $('nowcast-bars').innerHTML = sl.map(o => `<i title="${o.t.slice(11, 16)} : ${r1(o.pr)} mm" style="height:${Math.max(3, o.pr / mx * 100)}%;${o.sn > 0 ? 'background:#eef2ff' : o.pr < 0.05 ? 'background:var(--line)' : ''}"></i>`).join('');
  $('nc-axis').innerHTML = `<span>${sl[0].t.slice(11, 16)}</span><span>${sl[Math.floor(sl.length / 2)].t.slice(11, 16)}</span><span>${sl.at(-1).t.slice(11, 16)}</span>`;
  const first = sl.find(o => o.pr >= 0.05);
  const tot = sl.reduce((a, o) => a + o.pr, 0);
  $('nc-title').textContent = 'Pluie dans les 2 heures';
  $('nc-txt').textContent = first
    ? `${first.sn > 0 ? 'Neige' : 'Pluie'} ${first === sl[0] ? 'en cours' : 'vers ' + first.t.slice(11, 16)} · ${r1(tot)} mm au total · source ${nc.src}`
    : `Pas de précipitations prévues · source ${nc.src}`;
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
  $('alerts').innerHTML = out.map(([c, t, s]) => `<div class="alert" style="--c:${c}"><b>${esc(t)}</b><span>${esc(s)}</span></div>`).join('') +
    (out.length ? '<div class="small mute">Calculé à partir des modèles. Vigilance officielle : <a href="https://vigilance.meteofrance.fr/" style="color:var(--ink)">vigilance.meteofrance.fr</a></div>' : '');
  $('alerts').classList.toggle('hidden', !out.length);
}

/* ---------- Détails ---------- */
function renderDetails(base, cur, today, i0) {
  const h = base && base.hourly, tiles = [];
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
  if (uv != null) tiles.push(['Indice UV', r0(uv) + (today?.sun?.uv != null ? ` · max ${r0(today.sun.uv)}` : ''), (today?.sun?.uv ?? uv) >= 6 ? 'Protection nécessaire' : (today?.sun?.uv ?? uv) >= 3 ? 'Modéré' : 'Faible']);
  if (today?.sun?.shine != null) tiles.push(['Ensoleillement', r1(today.sun.shine / 3600) + ' h', 'prévues aujourd’hui']);
  const sd = at('snow_depth');
  if (sd != null && sd > 0.01) tiles.push(['Neige au sol', r0(sd * 100) + ' cm', 'estimation du modèle']);
  if (today?.sun) { const [a, b] = [today.sun.rise.slice(11, 16), today.sun.set.slice(11, 16)]; const m = (+b.slice(0, 2) * 60 + +b.slice(3)) - (+a.slice(0, 2) * 60 + +a.slice(3)); tiles.push(['Durée du jour', `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, '0')}`, `Lever ${a} · coucher ${b}`]); }
  $('tiles').innerHTML = tiles.map(([a, b, c]) => `<div class="tile"><div class="small mute">${esc(a)}</div><div class="v">${esc(b)}</div><div class="small mute">${esc(c)}</div></div>`).join('');
}

/* ---------- Partage ---------- */
function shareUrl() {
  const u = new URL(location.href.split('#')[0].split('?')[0]);
  if (place) { u.searchParams.set('lat', place.lat); u.searchParams.set('lon', place.lon); u.searchParams.set('n', place.name); if (place.sub) u.searchParams.set('s', place.sub); }
  return u.toString();
}
$('btn-share').addEventListener('click', async () => {
  const url = shareUrl(), txt = D && place ? `Météo à ${place.name} : ${r0(D.H[0]?.temp)}°, ${DESC[D.H[0]?.kind] || ''}. Ouvre Tramontane :` : 'Tramontane, la météo qui croise les meilleurs modèles :';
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
  const bars = hs.map((o, i) => o.pr >= 0.05 ? `<rect x="${x(i) - bw / 2}" y="${pY0 - o.pr / pMax * pH}" width="${bw}" height="${o.pr / pMax * pH}" rx="1.5" fill="${o.snow > 0.05 ? '#eef2ff' : '#4fc1c6'}" opacity=".85"/>` : '').join('');
  const step = Math.ceil((hi - lo) / 4);
  let grid = '';
  for (let t = lo; t <= hi; t += step) grid += `<line x1="${pad.l}" x2="${W - pad.r}" y1="${y(t)}" y2="${y(t)}" stroke="#26336a"/><text x="${pad.l - 6}" y="${y(t) + 4}" text-anchor="end" font-size="11" fill="#9aa6d6">${t}°</text>`;
  let xl = '';
  hs.forEach((o, i) => { const h = +o.t.slice(11, 13); if (h % 6 === 0) xl += `<text x="${x(i)}" y="${Hh - 6}" text-anchor="middle" font-size="11" fill="#9aa6d6">${h === 0 ? JOURS[dateOf(o.t).getDay()] : h + 'h'}</text>${h === 0 ? `<line x1="${x(i)}" x2="${x(i)}" y1="${pad.t}" y2="${pY0}" stroke="#26336a" stroke-dasharray="3 3"/>` : ''}`; });
  svg.setAttribute('viewBox', `0 0 ${W} ${Hh}`);
  svg.innerHTML = grid + `<polygon points="${band}" fill="#4fc1c6" opacity=".18"/>` + bars + `<path d="${line}" fill="none" stroke="#f7e463" stroke-width="2.5" stroke-linejoin="round"/>` + xl +
    `<text x="${W - pad.r}" y="${pY0 - pH - 4}" text-anchor="end" font-size="11" fill="#9aa6d6">pluie max ${r1(pMax)} mm/h</text>`;
}
const chartRO = new ResizeObserver(() => drawChart());
chartRO.observe($('chart'));

/* ---------- Détail d'un jour ---------- */
function openDay(d) {
  const dd = D.days.find(x => x.d === d); if (!dd) return;
  const dt = dateOf(d);
  $('sh-t').textContent = `${JOURS_L[dt.getDay()]} ${dt.getDate()} ${MOIS[dt.getMonth()]}`;
  const rows = MODELS.filter(m => dd.per[m.id]).map(m => { const p = dd.per[m.id]; return `<tr><td class="name">${esc(m.nom)}<small>${esc(m.org)}</small></td><td>${r0(p.tmin)}°</td><td>${r0(p.tmax)}°</td><td>${r1(p.pr)}${p.sn >= 0.5 ? '<br><small class="mute">' + r1(p.sn) + ' cm neige</small>' : ''}</td><td>${r0(p.wg)}</td></tr>`; }).join('');
  const hs = dd.hs.filter((o, i) => i % 2 === 0);
  $('sh-body').innerHTML = `
    <div class="chips" style="margin:0 0 12px">
      <span class="chip">${esc(DESC[dd.kind])}</span>
      <span class="chip">Confiance ${confLbl(dd.conf)} (${dd.conf}/100)</span>
      <span class="chip">Pluie ≥ 1 mm : ${Math.round(dd.prob * 100)} % des modèles</span>
      ${dd.sun ? `<span class="chip">Soleil ${dd.sun.rise.slice(11, 16)} – ${dd.sun.set.slice(11, 16)}</span>` : ''}
    </div>
    <h3 class="disp" style="font-size:16px;margin:4px 0 6px">Ce que dit chaque modèle</h3>
    <div class="scroll"><table><thead><tr><th>Modèle</th><th>Min</th><th>Max</th><th>Pluie mm</th><th>Rafales km/h</th></tr></thead><tbody>${rows}
      <tr class="mix"><td>Mélange</td><td>${r0(dd.tmin)}°</td><td>${r0(dd.tmax)}°</td><td>${r1(dd.pr)}</td><td>${r0(dd.wg)}</td></tr></tbody></table></div>
    <h3 class="disp" style="font-size:16px;margin:16px 0 6px">Heure par heure</h3>
    <div class="scroll"><div class="hours">${hs.map(o => `<div class="hr"><div class="h">${hh(o.t)}</div>${ic(o.kind, isNight(o.t, dd))}<div class="t">${r0(o.temp)}°</div><div class="p">${o.pr >= 0.1 ? r1(o.pr) + ' mm' : ''}</div><div class="w">${ARROW(o.wd)}${r0(o.ws)}</div></div>`).join('')}</div></div>`;
  $('sheet').classList.remove('hidden');
}
$('days').addEventListener('click', e => { const b = e.target.closest('.day'); if (b) openDay(b.dataset.d); });
$('sh-x').addEventListener('click', () => $('sheet').classList.add('hidden'));
$('sheet').addEventListener('click', e => { if (e.target.id === 'sheet') $('sheet').classList.add('hidden'); });
addEventListener('keydown', e => { if (e.key === 'Escape') $('sheet').classList.add('hidden'); });

/* ---------- Radar ---------- */
let map = null, frames = [], layers = [], fi = 0, timer = null, mark = null, radarAt = 0;
function initMap() {
  if (map) { map.invalidateSize(); if (place) { map.setView([place.lat, place.lon], map.getZoom()); setMark(); } if (Date.now() - radarAt > 5 * 60e3) loadRadar(); return; }
  if (typeof L === 'undefined') { $('rad-note').textContent = 'Carte indisponible (pas de connexion).'; return; }
  map = L.map('map', { zoomControl: false, attributionControl: true }).setView(place ? [place.lat, place.lon] : [46.6, 2.5], place ? 8 : 5);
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
  let bn = LS.get('mm_base', null); if (!bases[bn]) bn = inFr(place) ? 'Relief IGN' : 'Sombre';
  bases[bn].addTo(map);
  L.control.layers(bases, null, { position: 'topright', collapsed: true }).addTo(map);
  L.control.zoom({ position: 'topright' }).addTo(map);
  map.on('baselayerchange', e => LS.set('mm_base', e.name));
  map.attributionControl.addAttribution('Radar <a href="https://www.rainviewer.com/">RainViewer</a>');
  setMark();
  legend();
  loadRadar();
}
function setMark() {
  if (!map || !place) return;
  if (mark) mark.setLatLng([place.lat, place.lon]);
  else mark = L.circleMarker([place.lat, place.lon], { radius: 7, color: '#0b1433', weight: 3, fillColor: '#f7e463', fillOpacity: 1, pane: 'labels' }).addTo(map);
}
async function loadRadar() {
  try {
    const j = await getJSON('https://api.rainviewer.com/public/weather-maps.json');
    const past = (j.radar && j.radar.past) || [];
    layers.forEach(l => map.removeLayer(l));
    frames = past; layers = frames.map(f => L.tileLayer(`${j.host}${f.path}/256/{z}/{x}/{y}/2/1_1.png`, { opacity: 0, maxNativeZoom: 7, maxZoom: 18, zIndex: 400 }).addTo(map));
    radarAt = Date.now();
    if (mode === 'radar') {
      const r = $('rad-range'); r.max = Math.max(0, frames.length - 1); r.value = r.max;
      showFrame(frames.length - 1);
      $('rad-note').textContent = `Radar observé · ${frames.length} images sur 2 h`;
    }
  } catch (e) { $('rad-note').textContent = 'Radar indisponible pour le moment.'; }
}
function showFrame(i) {
  if (!frames.length) return;
  fi = (i + frames.length) % frames.length;
  layers.forEach((l, k) => l.setOpacity(k === fi ? 0.8 : 0));
  $('rad-range').value = fi;
  $('rad-time').textContent = new Date(frames[fi].time * 1000).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
}
const PLAY = '<svg viewBox="0 0 24 24"><path d="M7 4l13 8-13 8z" fill="currentColor"/></svg>', PAUSE = '<svg viewBox="0 0 24 24"><path d="M6 4h4v16H6zM14 4h4v16h-4z" fill="currentColor"/></svg>';
$('rad-play').innerHTML = PLAY;
function play(on) {
  clearTimeout(timer); timer = null;
  $('rad-play').innerHTML = on ? PAUSE : PLAY; $('rad-play').setAttribute('aria-label', on ? 'Pause' : 'Lecture');
  if (!on) return;
  const tick = () => {
    if (mode === 'prev' && G) { const st = gi < 48 ? 1 : 3; showGrid(gi + st >= G.T ? 0 : gi + st); timer = setTimeout(tick, gi + 3 >= G.T ? 1500 : 220); }
    else { showFrame(fi + 1); timer = setTimeout(tick, fi === frames.length - 1 ? 1500 : 500); }
  };
  timer = setTimeout(tick, 300);
}
$('rad-play').addEventListener('click', () => play(!timer));
$('rad-range').addEventListener('input', e => { play(false); mode === 'prev' ? showGrid(+e.target.value) : showFrame(+e.target.value); });

/* ---------- Carte de prévision animée (5 jours) ----------
   Grille de points autour du lieu, interrogée en une requête (Open-Meteo, meilleur mélange de modèles par zone),
   puis interpolée et peinte sur un canevas au-dessus de la carte. */
let mode = 'radar', fl = 'pr', G = null, gi = 0, gLayer = null, gLoading = false;
const SCALES = {
  pr: { stops: [[0.1, [120, 210, 230, 0.35]], [0.5, [79, 193, 198, 0.6]], [1.5, [59, 143, 232, 0.72]], [4, [59, 79, 216, 0.8]], [8, [247, 228, 99, 0.85]], [15, [240, 140, 60, 0.88]], [30, [232, 69, 44, 0.9]]], lbl: ['0,1', '1,5', '8', '30 mm/h'] },
  sn: { stops: [[0.05, [230, 236, 255, 0.5]], [0.5, [200, 180, 255, 0.75]], [2, [160, 110, 250, 0.85]], [5, [120, 60, 220, 0.9]]] },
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
  if (mode === 'radar') { bar.style.background = 'linear-gradient(90deg,#9be7ff,#3fa9f5,#1f5fd1,#f7e463,#e8452c)'; l.innerHTML = '<span>faible</span><span>forte</span>'; return; }
  const s = SCALES[fl];
  bar.style.background = `linear-gradient(90deg,${s.stops.map(([, c]) => `rgba(${c[0]},${c[1]},${c[2]},${Math.max(0.45, c[3])})`).join(',')})`;
  l.innerHTML = s.lbl.map(x => `<span>${x}</span>`).join('');
}
const GridLayer = (typeof L !== 'undefined') ? L.Layer.extend({
  onAdd(m) { this._m = m; this._c = L.DomUtil.create('canvas', 'fcan'); this._c.style.position = 'absolute'; this._c.style.pointerEvents = 'none'; m.getPanes().overlayPane.appendChild(this._c); m.on('moveend zoomend resize', this.draw, this); this.draw(); },
  onRemove(m) { m.off('moveend zoomend resize', this.draw, this); this._c.remove(); },
  draw() {
    const m = this._m, c = this._c, sz = m.getSize(), dpr = 1;
    L.DomUtil.setPosition(c, m.containerPointToLayerPoint([0, 0]));
    c.width = sz.x * dpr; c.height = sz.y * dpr; c.style.width = sz.x + 'px'; c.style.height = sz.y + 'px';
    const x = c.getContext('2d'); x.clearRect(0, 0, c.width, c.height);
    if (!G) return;
    const step = 5, img = x.createImageData(sz.x, sz.y), px = img.data, T = G.T, t = gi;
    const val = (arr, la, lo) => {
      const fy = (la - G.la0) / G.dla, fx = (lo - G.lo0) / G.dlo;
      if (fx < 0 || fy < 0 || fx > G.nx - 1 || fy > G.ny - 1) return null;
      const i = Math.min(G.nx - 2, Math.floor(fx)), j = Math.min(G.ny - 2, Math.floor(fy)), u = fx - i, v = fy - j;
      const g = (ii, jj) => arr[(jj * G.nx + ii) * T + t];
      return (g(i, j) * (1 - u) + g(i + 1, j) * u) * (1 - v) + (g(i, j + 1) * (1 - u) + g(i + 1, j + 1) * u) * v;
    };
    for (let py = 0; py < sz.y; py += step) for (let pxx = 0; pxx < sz.x; pxx += step) {
      const ll = m.containerPointToLatLng([pxx + step / 2, py + step / 2]);
      let col = null;
      if (fl === 'pr') {
        const p = val(G.pr, ll.lat, ll.lng), s = val(G.sn, ll.lat, ll.lng);
        col = s != null && s >= 0.05 && s * 0.7 >= p * 0.5 ? sc(SCALES.sn.stops, s) : sc(SCALES.pr.stops, p);
      } else col = sc(SCALES[fl].stops, val(G[fl], ll.lat, ll.lng));
      if (!col) continue;
      const a = Math.round(col[3] * 255);
      for (let yy = py; yy < Math.min(sz.y, py + step); yy++) for (let xx = pxx; xx < Math.min(sz.x, pxx + step); xx++) {
        const o = (yy * sz.x + xx) * 4; px[o] = col[0]; px[o + 1] = col[1]; px[o + 2] = col[2]; px[o + 3] = a;
      }
    }
    x.putImageData(img, 0, 0);
    // flèches de vent
    if (fl === 'ws') {
      x.strokeStyle = 'rgba(11,20,51,.85)'; x.fillStyle = 'rgba(11,20,51,.85)'; x.lineWidth = 2;
      for (let py = 40; py < sz.y; py += 64) for (let pxx = 32; pxx < sz.x; pxx += 64) {
        const ll = m.containerPointToLatLng([pxx, py]);
        const fy = Math.round((ll.lat - G.la0) / G.dla), fx = Math.round((ll.lng - G.lo0) / G.dlo);
        if (fx < 0 || fy < 0 || fx >= G.nx || fy >= G.ny) continue;
        const k = (fy * G.nx + fx) * T + t, d = G.wd[k], s = val(G.ws, ll.lat, ll.lng);
        if (d == null || s == null) continue;
        const r = (d + 180) * Math.PI / 180, L2 = 10 + Math.min(14, s / 6);
        const ex = pxx + Math.sin(r) * L2, ey = py - Math.cos(r) * L2;
        x.beginPath(); x.moveTo(pxx - Math.sin(r) * L2, py + Math.cos(r) * L2); x.lineTo(ex, ey); x.stroke();
        x.beginPath(); x.moveTo(ex, ey); x.lineTo(ex - Math.sin(r - 0.5) * 7, ey + Math.cos(r - 0.5) * 7); x.lineTo(ex - Math.sin(r + 0.5) * 7, ey + Math.cos(r + 0.5) * 7); x.fill();
      }
    }
    // valeurs au lieu choisi
    if (place) {
      const p = m.latLngToContainerPoint([place.lat, place.lon]);
      const v = fl === 'pr' ? val(G.pr, place.lat, place.lon) : val(G[fl], place.lat, place.lon);
      if (v != null) {
        const s = fl === 'pr' ? r1(v) + ' mm' : fl === 'tp' ? r0(v) + '°' : fl === 'ws' ? r0(v) + ' km/h' : r0(v) + ' %';
        x.font = '700 13px "Red Hat Text",sans-serif'; const w = x.measureText(s).width + 14;
        x.fillStyle = 'rgba(11,20,51,.92)'; x.beginPath(); x.roundRect(p.x + 10, p.y - 12, w, 24, 8); x.fill();
        x.fillStyle = '#f7e463'; x.fillText(s, p.x + 17, p.y + 5);
      }
    }
  }
}) : null;
async function loadGrid() {
  if (gLoading || !place) return; gLoading = true;
  $('rad-note').textContent = 'Calcul de la prévision sur la zone…';
  const N = 12, span = 1.6;
  const la0 = place.lat - span, lo0 = place.lon - span * 1.35, dla = 2 * span / (N - 1), dlo = 2 * span * 1.35 / (N - 1);
  const lats = [], lons = [];
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) { lats.push((la0 + j * dla).toFixed(3)); lons.push((lo0 + i * dlo).toFixed(3)); }
  try {
    const r = await fetch(`${API}?latitude=${lats.join(',')}&longitude=${lons.join(',')}&hourly=precipitation,snowfall,temperature_2m,wind_speed_10m,wind_direction_10m,cloud_cover&forecast_days=10&timezone=auto`);
    let j = await r.json(); if (!Array.isArray(j)) { if (j.error) throw new Error(j.reason); j = [j]; }
    const times = j[0].hourly.time, T = times.length, n = j.length;
    const mk = () => new Float32Array(n * T);
    const g = { nx: N, ny: N, la0, lo0, dla, dlo, T, times, off: j[0].utc_offset_seconds || 0, pr: mk(), sn: mk(), tp: mk(), ws: mk(), wd: mk(), cc: mk(), c: [place.lat, place.lon] };
    const keys = { pr: 'precipitation', sn: 'snowfall', tp: 'temperature_2m', ws: 'wind_speed_10m', wd: 'wind_direction_10m', cc: 'cloud_cover' };
    j.forEach((loc, k) => { for (const [a, v] of Object.entries(keys)) { const arr = loc.hourly[v] || []; for (let tt = 0; tt < T; tt++) g[a][k * T + tt] = arr[tt] ?? NaN; } });
    G = g;
    const nk = new Date(Date.now() + G.off * 1000).toISOString().slice(0, 13);
    gi = Math.max(0, times.findIndex(t => t.slice(0, 13) === nk));
    const rr = $('rad-range'); rr.max = T - 1; rr.value = gi;
    showGrid(gi);
    $('rad-note').textContent = 'Prévision des modèles sur 10 jours · zone d’environ 350 km';
  } catch (e) { $('rad-note').textContent = 'Prévision indisponible pour le moment.'; }
  finally { gLoading = false; }
}
function showGrid(i) {
  if (!G) return;
  gi = Math.max(0, Math.min(G.T - 1, i));
  $('rad-range').value = gi;
  const t = G.times[gi], dt = dateOf(t);
  $('rad-time').textContent = `${JOURS[dt.getDay()]} ${t.slice(11, 13)}h`;
  if (gLayer) gLayer.draw();
}
function setMode(m) {
  mode = m; play(false);
  $('m-radar').setAttribute('aria-pressed', m === 'radar'); $('m-prev').setAttribute('aria-pressed', m === 'prev');
  $('fl-sel').classList.toggle('hidden', m !== 'prev');
  layers.forEach(l => l.setOpacity(0));
  if (m === 'radar') {
    if (gLayer) { map.removeLayer(gLayer); }
    const rr = $('rad-range'); rr.max = Math.max(0, frames.length - 1); showFrame(frames.length - 1);
    $('rad-note').textContent = frames.length ? `Radar observé · ${frames.length} images sur 2 h` : 'Radar observé';
  } else {
    if (!gLayer && GridLayer) gLayer = new GridLayer();
    if (gLayer && !map.hasLayer(gLayer)) gLayer.addTo(map);
    if (!G || Math.abs(G.c[0] - place.lat) > 0.3 || Math.abs(G.c[1] - place.lon) > 0.3) loadGrid(); else showGrid(gi);
  }
  legend();
}
$('m-radar').addEventListener('click', () => map && setMode('radar'));
$('m-prev').addEventListener('click', () => map && setMode('prev'));
$('fl-sel').addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; fl = b.dataset.l; $('fl-sel').querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', x === b)); legend(); if (gLayer) gLayer.draw(); });

/* ---------- Lieux ---------- */
function setPlace(p) {
  place = p; LS.set('mm_place', p);
  favs = [p, ...favs.filter(f => Math.abs(f.lat - p.lat) > 0.01 || Math.abs(f.lon - p.lon) > 0.01)].slice(0, 12);
  LS.set('mm_favs', favs); renderFavs();
  show('prev'); load(false);
  if (map) { map.setView([p.lat, p.lon], 8); setMark(); G = null; if (mode === 'prev') loadGrid(); }
}
function renderFavs() {
  $('favs').innerHTML = favs.length ? favs.map((f, i) => `<div style="display:flex;align-items:center"><button class="fav" data-i="${i}" style="flex:1"><div><b>${esc(f.name)}</b><div class="small mute">${esc(f.sub || '')}</div></div></button><button class="x" data-x="${i}" aria-label="Retirer ${esc(f.name)}">✕</button></div>`).join('') : '<div class="mute small">Les lieux que vous consultez apparaîtront ici.</div>';
}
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
$('res').addEventListener('click', e => { const b = e.target.closest('[data-r]'); if (b) { setPlace(lastRes[+b.dataset.r]); $('q').value = ''; $('res').innerHTML = ''; } });
$('btn-gps').addEventListener('click', () => {
  if (!navigator.geolocation) { err('La localisation n’est pas disponible sur cet appareil.'); return; }
  $('lieu-sub').textContent = 'Localisation…';
  navigator.geolocation.getCurrentPosition(async pos => {
    const lat = +pos.coords.latitude.toFixed(4), lon = +pos.coords.longitude.toFixed(4);
    let name = 'Ma position', sub = `${lat}, ${lon}`;
    try {
      const j = await getJSON(`https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat}&longitude=${lon}&localityLanguage=fr`);
      name = j.locality || j.city || name; sub = [j.principalSubdivision, j.countryName].filter(Boolean).join(', ');
    } catch (e) {}
    setPlace({ name, sub, lat, lon, gps: true });
  }, () => { err('Localisation refusée. Autorisez-la dans les réglages, ou cherchez un lieu.'); if (place) $('lieu-sub').textContent = place.sub || ''; }, { enableHighAccuracy: true, timeout: 12000, maximumAge: 300000 });
});
$('btn-refresh').addEventListener('click', () => { load(true); if (map && !$('v-radar').classList.contains('hidden')) loadRadar(); });
$('lieu-btn').addEventListener('click', () => { show('lieux'); setTimeout(() => $('q').focus(), 50); });

/* ---------- Navigation ---------- */
function show(v) {
  ['prev', 'days', 'radar', 'lieux'].forEach(k => $('v-' + k).classList.toggle('hidden', k !== v));
  document.querySelectorAll('nav button').forEach(b => { if (b.dataset.v === v) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
  if (v === 'radar') { $('v-radar').style.top = document.querySelector('header').offsetHeight + 'px'; setTimeout(initMap, 30); } else play(false);
  scrollTo(0, 0);
}
document.querySelector('nav').addEventListener('click', e => { const b = e.target.closest('button'); if (b) show(b.dataset.v); });
document.addEventListener('visibilitychange', () => { if (!document.hidden && D && Date.now() - D.at > 15 * 60e3) load(false); });

/* ---------- Rubriques ---------- */
const hdr = document.querySelector('header');
const setHH = () => document.documentElement.style.setProperty('--hh', hdr.offsetHeight + 'px');
new ResizeObserver(setHH).observe(hdr);
const rubs = [...document.querySelectorAll('#rubs a')];
rubs.forEach(a => a.addEventListener('click', e => { e.preventDefault(); const el = document.querySelector(a.getAttribute('href')); if (el) scrollTo({ top: el.getBoundingClientRect().top + scrollY - hdr.offsetHeight - 60, behavior: 'smooth' }); }));
const secObs = new IntersectionObserver(es => { es.forEach(en => { if (en.isIntersecting) rubs.forEach(a => a.classList.toggle('on', a.getAttribute('href') === '#' + en.target.dataset.rub)); }); }, { rootMargin: '-35% 0px -60% 0px' });
[['r-now', 'r-now'], ['r-pluie', 'nc-card'], ['r-48', 'r-48'], ['r-courbe', 'r-courbe'], ['r-det', 'r-det']].forEach(([r, id]) => { const el = $(id); if (el) { el.dataset.rub = r; secObs.observe(el); } });
/* ---------- Démarrage ---------- */
{ const q = new URLSearchParams(location.search); const la = parseFloat(q.get('lat')), lo = parseFloat(q.get('lon'));
  if (!isNaN(la) && !isNaN(lo)) { const p = { name: q.get('n') || 'Lieu partagé', sub: q.get('s') || '', lat: la, lon: lo }; place = p; LS.set('mm_place', p); favs = [p, ...favs.filter(f => Math.abs(f.lat - la) > 0.01 || Math.abs(f.lon - lo) > 0.01)].slice(0, 12); LS.set('mm_favs', favs); history.replaceState(null, '', location.pathname); } }
renderFavs();
if (place) load(false); else { show('lieux'); $('hero-desc').textContent = 'Choisissez un lieu'; }
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
}
