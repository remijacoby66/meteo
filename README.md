# Tramontane

Appli météo qui croise les meilleurs modèles de prévision :
AROME HD et ARPEGE (Météo-France), ECMWF IFS, ICON (DWD), UKMO (Met Office) et GFS (NOAA).

- Mélange pondéré des modèles (AROME en priorité à courte échéance, ECMWF au-delà)
- Indice de confiance : accord ou désaccord entre les modèles
- Pluie dans les 2 heures au quart d'heure (AROME)
- Prévisions heure par heure sur 48 h et sur 10 jours, détail modèle par modèle
- Alertes calculées : vent, orage, neige, gel, fortes pluies, chaleur
- Altitude du 0 °C, limite pluie-neige, visibilité, pression, UV, ensoleillement
- Radar de pluie et de neige animé (2 h) sur fond IGN relief, plan, photo, topo ou sombre
- Partage d'un lieu par lien, fonctionne hors ligne, s'installe sur l'écran d'accueil

Données : Open-Meteo.com (CC BY 4.0), RainViewer, IGN Géoplateforme, OpenTopoMap, CARTO / OpenStreetMap.

## Publier une nouvelle version
Changer le numéro au même endroit dans `app.js` (`VERSION`), `version.json` et `index.html` (`app.js?v=` et `style.css?v=`).
L'appli installée sur l'écran d'accueil se met à jour toute seule à la prochaine ouverture.
