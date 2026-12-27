"""Vérifie dans un vrai navigateur que Tramontane marche encore.
Lancer depuis le dossier de l'appli :  python3 tests/test_meteo.py
(une fois : pip install playwright && playwright install chromium)"""
import functools, http.server, json, os, sys, threading
from playwright.sync_api import sync_playwright
sys.path.insert(0, os.path.dirname(__file__))
from faux_meteo import MOSSET, PERPIGNAN, LILLE, brancher

RACINE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
class Muet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass
srv = http.server.ThreadingHTTPServer(('localhost', 0), functools.partial(Muet, directory=RACINE))
threading.Thread(target=srv.serve_forever, daemon=True).start()
URL = f'http://localhost:{srv.server_port}/'

def ouvrir(nav, etat=None, retard=0, villes=(MOSSET, PERPIGNAN), avant=''):
    c = nav.new_context(viewport={'width': 390, 'height': 844}, service_workers='block', locale='fr-FR', timezone_id='Europe/Paris')
    brancher(c, etat if etat is not None else {})
    c.add_init_script("if(!localStorage.mm_onb){localStorage.mm_onb='1';localStorage.mm_place=%s;localStorage.mm_stars=%s}" %
                      (json.dumps(json.dumps(villes[0])), json.dumps(json.dumps(list(villes)))))
    if retard: c.add_init_script("{const F=fetch;window.fetch=async(...a)=>{const r=await F(...a);if(String(a[0]).includes('open-meteo'))await new Promise(s=>setTimeout(s,%d));return r}}" % retard)
    if avant: c.add_init_script(avant)
    p = c.new_page(); p.erreurs = []; p.on('pageerror', lambda e: p.erreurs.append(str(e)))
    p.goto(URL, wait_until='commit'); return p
temp = lambda p: int(p.inner_text('#hero-t').strip('°').replace('−', '-'))
pret = lambda p: p.wait_for_function("/^-?\\d+°$/.test(document.getElementById('hero-t').textContent) && !document.getElementById('hero-desc').textContent.includes('Mise à jour')", timeout=15000)

def test_ecrans(nav):
    p = ouvrir(nav); pret(p)
    for v in ['prev', 'hours', 'days', 'mont', 'radar']:
        p.click(f'#tabs [data-v={v}]'); assert p.is_visible('#v-' + v), v
        if v != 'radar': assert p.evaluate('document.documentElement.scrollWidth<=innerWidth'), 'déborde : ' + v
    assert not [e for e in p.erreurs if 'L is not defined' not in e], p.erreurs
def test_changer_de_ville_pendant_un_chargement(nav):
    p = ouvrir(nav, retard=600); p.wait_for_selector('.city:has-text("Perpignan")'); p.click('.city:has-text("Perpignan")')
    p.wait_for_timeout(3500); pret(p)
    assert p.inner_text('#lieu-nom') == 'Perpignan' and temp(p) >= 15, (p.inner_text('#lieu-nom'), temp(p))
    p.click('.city:has-text("Mosset")'); p.wait_for_timeout(2500); pret(p)
    assert p.inner_text('#lieu-nom') == 'Mosset' and temp(p) < 12, temp(p)
def test_ancienne_ville_jamais_sous_le_nouveau_nom(nav):
    p = ouvrir(nav, retard=600); p.wait_for_timeout(2500); pret(p); p.click('.city:has-text("Perpignan")'); p.wait_for_timeout(200)
    assert p.inner_text('#lieu-nom') == 'Perpignan' and p.inner_text('#hero-t') == '--°'
def test_reseau_bloque(nav):
    etat = {'bloque': True}
    p = ouvrir(nav, etat, avant="{const S=setTimeout;window.setTimeout=(f,t,...a)=>S(f,t===12000?1000:t,...a)}")
    p.wait_for_selector('#err:not(.hidden)', timeout=6000)
    etat['bloque'] = False; p.click('#btn-refresh'); pret(p); assert not p.is_visible('#err')
def test_sans_reseau(nav):
    etat = {}; p = ouvrir(nav, etat); pret(p); etat['coupe'] = True
    p.click('#btn-refresh'); p.wait_for_selector('#err:not(.hidden)'); assert temp(p) < 12
def test_memoire_du_telephone(nav):
    p = ouvrir(nav); pret(p)
    p.evaluate("""async()=>{const b=document.getElementById('cities');for(let i=0;i<10;i++){b._list=[{name:'V'+i,sub:'',lat:43+i*.1,lon:2}];b.innerHTML='<button data-c="0">x</button>';b.firstChild.click();
      for(let k=0;k<100&&(document.getElementById('lieu-nom').textContent!=='V'+i||document.getElementById('hero-t').textContent==='--°');k++)await new Promise(r=>setTimeout(r,50))}}""")
    assert p.evaluate("Object.keys(localStorage).filter(k=>k.startsWith('mm_cache_')).length") <= 6
    assert p.evaluate("JSON.parse(localStorage.mm_place).name") == 'V9'
def test_pas_de_soleil_la_nuit(nav):
    p = ouvrir(nav); pret(p); p.click('#tabs [data-v=hours]')
    mauvais = p.evaluate("""[...document.querySelectorAll('.hc')].filter(h=>{const t=parseInt(h.querySelector('.hc-h').textContent),i=h.querySelector('.ic');return (t>=20||t<6)&&i&&/soleil|\\/averses/.test(i.src||'')}).length""")
    assert mauvais == 0 and p.locator('img[src*=nuit-]').count() > 0
def test_glisser_sur_la_montagne(nav):
    p = ouvrir(nav); pret(p); avant = p.inner_text('#hero-ress'); b = p.locator('#glisse').bounding_box(); y = b['y'] + 90
    p.mouse.move(b['x'] + 30, y); p.mouse.down(); p.mouse.move(b['x'] + b['width'] * .6, y, steps=8); p.mouse.up()
    assert '\u00a0h, ressenti' in p.inner_text('#hero-ress') and p.is_visible('#hero-now')
    p.click('#hero-now'); assert p.inner_text('#hero-ress') == avant and not p.is_visible('#hero-now')
def test_recherche(nav):
    p = ouvrir(nav); pret(p); p.click('#city-add'); p.fill('#q', 'Lille'); p.press('#q', 'Enter'); p.click('.res')
    p.wait_for_function("document.getElementById('lieu-nom').textContent==='Lille'"); pret(p); assert temp(p) < 0

if __name__ == '__main__':
    rate = 0
    with sync_playwright() as pw:
        chrome = '/usr/bin/google-chrome'
        nav = pw.chromium.launch(**({'executable_path': chrome} if os.path.exists(chrome) else {}))
        for n, f in list(globals().items()):
            if not n.startswith('test_'): continue
            try: f(nav); print('OK   ', n[5:].replace('_', ' '))
            except Exception as e: rate += 1; print('RATÉ ', n[5:].replace('_', ' '), '→', str(e)[:200])
            for c in nav.contexts: c.close()
        nav.close()
    print('Tout est bon.' if not rate else f'{rate} test(s) raté(s).'); sys.exit(bool(rate))
