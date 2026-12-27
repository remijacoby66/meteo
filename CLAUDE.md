# Tramontane (appli météo)

Appli web sans compilation : `index.html`, `style.css`, `app.js`, `sw.js` (hors-ligne). Publiée telle quelle.
L'utilisateur n'est pas développeur : lui répondre en français simple, montrer des captures avant/après.

## Règles
- Après chaque changement, lancer `python3 tests/test_meteo.py`. Tout doit être « OK » avant de livrer.
- Pour un bug : ajouter d'abord un test qui échoue, puis corriger.
- Nouvelle version : changer le même numéro à 4 endroits : `VERSION` dans `app.js`, `version.json`, et les deux `?v=` de `index.html`.
- Nouvelle image : l'ajouter aussi à la liste `SHELL` de `sw.js`, sinon elle manque hors-ligne.
- Travailler sur une branche. `main` est la version en ligne : ne pas y toucher sans accord.

## Pièges connus
- `doLoad` reçoit le lieu en paramètre. Ne pas y relire la variable globale `place` après un `await` : l'utilisateur a pu changer de ville.
- Les prévisions pèsent environ 300 Ko par lieu : passer par `saveCache`, jamais par `LS.set`.
- Tout appel réseau passe par `getJSON`, qui abandonne au bout de 12 s.

## Style
- Ciel illustré, montagne, une couleur par onglet. Polices Red Hat Display et Red Hat Text.
- Icônes peintes dans `img/`. La nuit, utiliser les `nuit-*.webp` : jamais de soleil.
- Accueil : `paysage()` dessine la montagne des 24 heures (crête = températures). Glisser dessus change l'heure affichée, `voirHeure(0)` revient à maintenant.
- Les rafales passent avant le vent moyen.
- Tutoyer l'utilisateur, phrases courtes.

## Tests
`tests/faux_meteo.py` imite les services météo : aucun réseau nécessaire. Skill utile : `webapp-testing`.
