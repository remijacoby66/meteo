"""Faux service météo : réponses inventées mais réalistes, pour tester sans réseau.
La température dépend de la latitude, ce qui permet de reconnaître la ville affichée."""
import json, math, time
from datetime import datetime, timedelta, timezone
from urllib.parse import urlparse, parse_qs

OFF = 3600
MOSSET = {'name': 'Mosset', 'sub': 'Pyrénées-Orientales, France', 'lat': 42.66, 'lon': 2.33}
PERPIGNAN = {'name': 'Perpignan', 'sub': 'Pyrénées-Orientales, France', 'lat': 42.70, 'lon': 2.89}
LILLE = {'name': 'Lille', 'sub': 'Nord, France', 'lat': 50.63, 'lon': 3.06}

def base_temp(lat, lon):
    if lat > 48: return -5          # Lille : très froid
    return 20 if lon > 2.6 else 6   # Perpignan : doux, Mosset : frais

def heures(jours, pas=60):
    d = (datetime.now(timezone.utc) + timedelta(seconds=OFF)).replace(hour=0, minute=0, second=0, microsecond=0)
    return [(d + timedelta(minutes=pas * i)) for i in range(jours * 1440 // pas)]

def val(v, i, t, lat, lon, k):
    b = base_temp(lat, lon) + 3 * math.sin((t.hour - 9) / 24 * 2 * math.pi) + 0.3 * k
    pluie = 1.2 if 30 <= i <= 36 else 0
    if v.startswith('temperature_850'): return round(b - 6, 1)
    if v.startswith('temperature_2m') or v.startswith('apparent'): return round(b, 1)
    if 'direction' in v: return 315
    if v.startswith('wind_gusts'): return 48 + 10 * math.sin(i / 8)
    if v.startswith('wind_speed'): return 22
    if v.startswith('precipitation'): return pluie
    if v.startswith('snowfall') or v == 'snow_depth': return 0
    if v.startswith('cloud'): return 90 if pluie else 30
    return {'relative_humidity_2m': 55, 'weather_code': 61 if pluie else 2, 'pressure_msl': 1018,
            'freezing_level_height': 2100, 'visibility': 24000, 'dew_point_2m': 2, 'uv_index': 1}.get(v, 0)

def reponse(url):
    u = urlparse(url); q = {k: v[0] for k, v in parse_qs(u.query).items()}
    if 'rainviewer' in u.netloc:
        return {'host': 'https://tilecache.rainviewer.com', 'radar': {'past': []}}
    if 'geocoding' in u.netloc:
        return {'results': [{'name': 'Lille', 'admin2': 'Nord', 'country': 'France', 'latitude': 50.63, 'longitude': 3.06}]}
    if 'open-meteo' not in u.netloc: return {}
    lats, lons = q['latitude'].split(','), q['longitude'].split(',')
    j = int(q.get('forecast_days', 1)); out = []
    for la, lo in zip(lats, lons):
        la, lo = float(la), float(lo)
        r = {'latitude': la, 'longitude': lo, 'elevation': 700, 'utc_offset_seconds': OFF}
        k = sum(map(ord, q.get('models', ''))) % 4
        if 'hourly' in q:
            T = heures(j); h = {'time': [t.strftime('%Y-%m-%dT%H:%M') for t in T]}
            for v in q['hourly'].split(','):
                h[v] = [val(v, i, t, la, lo, k) for i, t in enumerate(T)]
                if 'ensemble' in u.netloc:
                    for m in range(1, 51): h[f'{v}_member{m:02d}'] = [round(x + (m % 5) * .1, 1) for x in h[v]]
            r['hourly'] = h
        if 'minutely_15' in q:
            T = heures(1, 15)
            r['minutely_15'] = {'time': [t.strftime('%Y-%m-%dT%H:%M') for t in T], 'precipitation': [0] * 96, 'snowfall': [0] * 96}
        if 'daily' in q:
            D = [t.strftime('%Y-%m-%d') for t in heures(j)[::24]]
            r['daily'] = {'time': D, 'sunrise': [d + 'T08:18' for d in D], 'sunset': [d + 'T17:27' for d in D],
                          'uv_index_max': [1.4] * j, 'sunshine_duration': [21000] * j}
        out.append(r)
    return out if len(out) > 1 else out[0]

def brancher(ctx, etat):
    """etat : {'retard': s, 'bloque': bool, 'coupe': bool, 'appels': []}, modifiable pendant le test."""
    def f(route):
        url = route.request.url
        if url.startswith('http://localhost'): return route.continue_()
        etat.setdefault('appels', []).append(url)
        if 'open-meteo' not in url and 'rainviewer.com/public' not in url: return route.abort()
        if etat.get('coupe'): return route.abort()
        if etat.get('bloque'): return            # ne répond jamais
        route.fulfill(status=200, headers={'access-control-allow-origin': '*'}, content_type='application/json', body=json.dumps(reponse(url)))
    ctx.route('**/*', f)
