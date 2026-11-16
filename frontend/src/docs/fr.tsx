import type { Meta } from "../api";
import { LEVEL_THRESHOLDS, fmt, shortDate, signed } from "../levels";
import { ConfusionTable, type Classif } from "../components/Pages";

export function Method({ meta, c }: { meta: Meta; c: Classif | null }) {
  const s = meta.summary;
  const h = s.harmonisation.dates;
  const dates = meta.acquisitions.map((a) => a.date);
  const t = s.thresholds;
  return (
    <>
      <h1>Méthode</h1>
      <p className="lede">Chaque chiffre de l'application provient de la chaîne de traitement du dépôt (<code>science/</code>), appliquée à trois produits NISAR L2 GCOV. Cette page décrit chaque étape et les valeurs qu'elle a produites.</p>
      <h2>1. Données et ingestion</h2>
      <p>Trois produits NISAR L2 GCOV, bande L, HH et HV, trace 94, cadre 88, orbite descendante, acquis le {dates.map((d) => shortDate(d)).join(", le ")}. Ils partagent une même grille de 20 m en UTM zone 32N (EPSG:32632), vérifiée à chaque exécution. Seule la fenêtre d'étude est lue (lon 9,2 à 9,8, lat 0,1 à 0,8 ; 3869 × 3338 pixels). Les pixels partiellement focalisés, hors acquisition ou touchés par un glissement d'échantillons sont exclus.</p>
      <p>Un filtre de Lee (fenêtre 7 × 7) réduit le chatoiement en puissance linéaire. Le nombre équivalent de vues vaut {fmt(Number(s.params.enl), 1)}, mesuré sur des blocs de forêt homogène ; les 8,4 vues nominales du produit le surestiment, car les vues voisines sont corrélées. Les valeurs sont ensuite converties en décibels : 10·log10(γ⁰).</p>
      <h2>2. Harmonisation entre dates</h2>
      <p>Juillet et septembre sont des acquisitions de saison sèche traitées avec une même version logicielle ; octobre est en saison des pluies et traité avec une version plus récente. Sur la forêt dense stable ({fmt(s.harmonisation.stable_area_km2, 0)} km² : couvert arboré WorldCover à au moins {s.params.stable_min_distance_m} m de toute autre classe ou route OpenStreetMap), l'écart médian au {shortDate(s.harmonisation.reference_date)} est retiré pour chaque date et chaque polarisation :</p>
      <table className="dtable num narrow">
        <thead><tr><th scope="col">Date</th><th scope="col" className="r">Décalage HH</th><th scope="col" className="r">Décalage HV</th></tr></thead>
        <tbody>{dates.map((d) => <tr key={d}><th scope="row">{shortDate(d)}</th><td className="r">{signed(h[d].hh.offset_db)} dB</td><td className="r">{signed(h[d].hv.offset_db)} dB</td></tr>)}</tbody>
      </table>
      <h2>3. Indicateurs</h2>
      <p>HH et HV en dB, le rapport de polarisation croisée HV − HH en dB, et un indice de végétation radar en double polarisation RVI = 4·HV / (HH + HV) en puissance linéaire. Le DpRVI fondé sur les valeurs propres ne peut pas être calculé : les produits ne contiennent que les termes diagonaux de covariance.</p>
      <h2>4. Détection de changement</h2>
      <p>Un changement persistant est une baisse de HV entre juillet et septembre encore présente en octobre : ΔHV(juil.→sept.) &lt; T₁ et ΔHV(juil.→oct.) &lt; T₂. Chaque seuil vaut médiane − {s.params.mad_k} × 1,4826 × écart absolu médian de la différence sur les pixels de forêt stable : T₁ = {fmt(t.hv_12.value, 2)} dB, T₂ = {fmt(t.hv_13.value, 2)} dB (σ robuste {fmt(t.hv_13.sigma, 2)} dB). L'eau est masquée à partir des deux dates de saison sèche et de WorldCover ; une ouverture morphologique et un minimum de {s.params.min_area_px} pixels (1 ha) éliminent les pixels isolés. Une baisse de HV entre septembre et octobre seulement est un changement récent, montré dans une couche séparée et jamais comme une alerte.</p>
      <h2>5. Alertes et confiance</h2>
      <p>Chaque objet de changement persistant devient une alerte, avec sa surface, ses variations moyennes de HV et de HH et un score de confiance de 0 à 1 : 0,4 × amplitude + 0,3 × persistance + 0,3 × taille. L'amplitude passe de 0 au seuil à 1 au double de la distance au seuil ; la persistance est la part de la baisse juillet→septembre encore présente en octobre ; la taille passe de 0 à 1 ha à 1 à partir de 10 ha. Les alertes au moins à moitié en mangrove sont marquées sensibles à la marée et leur confiance est multipliée par {fmt(Number(s.params.mangrove_confidence_factor), 1)}. Niveaux : élevé à partir de {fmt(LEVEL_THRESHOLDS.high, 1)}, moyen à partir de {fmt(LEVEL_THRESHOLDS.medium, 1)}, faible en dessous. Le type (perte de couvert, nouvelle surface bâtie, autre) est déduit de la réponse HH et de l'occupation du sol avant le changement.</p>
      <h2>6. Classification de l'occupation du sol (apprentissage automatique)</h2>
      {c?.available ? (
        <>
          <p>Une forêt aléatoire (150 arbres) est entraînée sur 15 variables radar (HH et HV par date, moyennes, rapport, RVI, variabilité temporelle et spatiale) avec des étiquettes ESA WorldCover 2021 v200 regroupées en cinq classes. La validation est spatiale : blocs de 5 km, dont 30 % sont tenus à l'écart ; {fmt(c.n_train ?? 0, 0)} pixels d'entraînement et {fmt(c.n_test ?? 0, 0)} pixels de test, équilibrés par classe. Accord avec WorldCover sur les blocs tenus à l'écart : <strong>{fmt((c.overall_agreement ?? 0) * 100, 1)} %</strong>, kappa {fmt(c.kappa ?? 0, 2)}.</p>
          <ConfusionTable c={c} />
          <p className="hint">Cela mesure l'accord avec WorldCover 2021, qui a ses propres erreurs et précède le radar de cinq ans. Ce n'est pas une exactitude mesurée sur le terrain. Le bâti et les sols nus ou à végétation basse sont les classes les plus confondues.</p>
        </>
      ) : <p>La classification n'a pas été lancée sur cette installation.</p>}
      <h2>7. Validation humaine</h2>
      <p>Chaque alerte peut être comparée aux images optiques NASA HLS sans nuages les plus proches (Sentinel-2 et Landsat harmonisés), avant et après, côte à côte ou avec un curseur, puis marquée confirmée, rejetée ou incertaine. La précision estimée vaut confirmées / (confirmées + rejetées), avec un intervalle de Wilson à 95 %. Seules les alertes confirmées ainsi peuvent être appelées changements confirmés.</p>
      <h2>8. Explorateur temporel</h2>
      <p>La <strong>comparaison historique</strong> montre deux acquisitions réelles séparées par une barre que l'on fait glisser sur la carte, verticalement ou horizontalement ; les deux côtés sont des couches indépendantes, synchronisées. Seules les dates acquises peuvent être choisies ; les autres passages NISAR de la trace sont listés avec la raison pour laquelle ils ne sont pas traités. Rien n'est interpolé entre deux dates. L'<strong>observation actuelle</strong> est la dernière acquisition traitée.</p>
      <p>Le <strong>scénario futur</strong> n'est pas une prévision. Il montre un indice d'exposition exploratoire pour les cellules de forêt et de mangrove de 100 m :</p>
      <p className="num"><code>P = clip( I × [0,4·exp(−d_route/λ_route) + 0,3·exp(−d_bâti/λ_bâti) + 0,3·exp(−d_changement/λ_changement)], 0, 1 )</code></p>
      <p>avec λ = λ0 + s × h / 30 (λ0 = 1000 m pour les routes et le bâti, 500 m pour les changements détectés). d_route provient d'OpenStreetMap, d_bâti de la classification radar, d_changement des changements persistants détectés ici. L'utilisateur fixe l'horizon h (de 7 jours à 12 mois), une intensité hypothétique I et une extension hypothétique s de l'influence humaine. Les poids et λ0 sont des choix exploratoires, non ajustés sur des données. Le scénario est calculé à la demande et jamais enregistré : il ne peut modifier ni les alertes, ni les statistiques, ni les exports. Il produit une surface de forêt exposée au-delà d'un niveau d'indice sous ces hypothèses, jamais des hectares de perte prédite.</p>
    </>
  );
}

export function Limits({ meta }: { meta: Meta }) {
  const d = meta.acquisitions;
  return (
    <>
      <h1>Limites</h1>
      <p className="lede">Ce que ces résultats ne peuvent pas dire, en clair.</p>
      <ul className="limits">
        <li><strong>Quatre mois de données.</strong> Trois acquisitions du {shortDate(d[0].date)} au {shortDate(d[d.length - 1].date)}. Pas de tendance, pas de référence saisonnière, pas de prévision. Un changement observé ici peut être temporaire.</li>
        <li><strong>Saison.</strong> Juillet et septembre sont en saison sèche ; octobre en saison des pluies. Des sols et une canopée plus humides augmentent la rétrodiffusion. L'harmonisation retire le décalage moyen mesuré sur la forêt dense, mais les autres occupations du sol réagissent différemment : une grande partie des zones urbaines et de savane paraît encore plus claire en octobre. C'est pourquoi seules les baisses persistantes de HV sont signalées.</li>
        <li><strong>Versions de traitement différentes.</strong> Juillet et septembre sont des produits provisoires (suffixe DOI P1, logiciel 1.0.11) ; octobre est un produit validé (V1, 1.0.20) avec une autre constante d'étalonnage HV. L'harmonisation absorbe le décalage moyen ; ses variations spatiales atteignent environ 0,4 dB en HH.</li>
        <li><strong>Marée.</strong> La rétrodiffusion des mangroves varie avec le niveau d'eau sous la canopée, et les trois passages n'ont pas le même niveau de marée. Les alertes en mangrove portent un marqueur de sensibilité à la marée et une confiance réduite ; elles demandent une confirmation optique ou de terrain.</li>
        <li><strong>Eau et vent.</strong> L'eau libre est bruitée et dépend du vent ; elle est masquée. Les îlots de moins de 10 ha entourés d'eau sont aussi masqués, pour éliminer les navires.</li>
        <li><strong>Classification imparfaite.</strong> La carte d'occupation du sol est entraînée sur WorldCover 2021, qui a ses propres erreurs et précède le radar. Le bâti et la végétation basse sont souvent confondus.</li>
        <li><strong>Candidats, pas déforestation confirmée.</strong> Chaque alerte reste candidate tant qu'une personne ne l'a pas confirmée. La précision estimée du tableau de bord ne porte que sur les alertes vérifiées, qui ne forment pas un échantillon aléatoire sauf si elles ont été tirées au hasard.</li>
        <li><strong>Zones.</strong> Les limites viennent d'OpenStreetMap et ne sont pas officielles. La frange urbaine est une bande de 3 km dérivée de la limite de Libreville, pas une unité administrative.</li>
        <li><strong>Vues 3D.</strong> Le relief est exagéré à la demande ; c'est l'altitude du terrain, pas la hauteur des arbres. La hauteur de canopée de Forest 3D provient d'images d'environ 2018 à 2020, antérieures aux dates radar ; elle est moyennée sur un échantillon systématique du produit à 1 m. Seuls les bâtiments OpenStreetMap qui portent une hauteur ou un nombre d'étages (437 sur environ 107 000 emprises au centre de Libreville) sont extrudés, à raison de 3 m par étage. Les volumes des alertes sont un repère visuel proportionnel à la baisse de HV, ni une hauteur physique ni un volume de bois.</li>
        <li><strong>Temps 3D.</strong> La scène Temps de Forest 3D empile les trois acquisitions réelles sous forme de plans espacés selon les jours qui les séparent. Chaque cellule de changement montre la différence HV moyenne par rapport à la première date sur ses pixels changés, mesurée à chaque date ; rien n'est interpolé entre les acquisitions, et un lien entre deux plans relie seulement deux observations de la même cellule. Trois dates ne permettent pas de dégager une tendance.</li>
        <li><strong>Scénario futur.</strong> L'indice de pression est exploratoire : ses poids et distances sont choisis, non ajustés, et il décrit une exposition, pas une perte. Trois dates ne permettent pas de prévision ; les horizons supérieurs aux 120 jours observés sont signalés. Les scénarios ne sont jamais enregistrés et n'alimentent jamais les alertes ni les statistiques.</li>
        <li><strong>Fonds de carte.</strong> La mosaïque Sentinel-2 cloudless 2023, le relief et les couches WorldCover servent de contexte visuel ; ils ne sont pas des observations NISAR et ne datent pas des mêmes jours.</li>
      </ul>
    </>
  );
}

export function Data({ meta }: { meta: Meta }) {
  return (
    <>
      <h1>Données et crédits</h1>
      <h2>NISAR</h2>
      <p>Mission NASA-ISRO Synthetic Aperture Radar (NASA/JPL, ISRO). Produits L2 de covariance polarimétrique géocodée (GCOV), distribués par l'Alaska Satellite Facility DAAC.</p>
      <table className="dtable num">
        <thead><tr><th scope="col">Date</th><th scope="col">Statut</th><th scope="col">DOI</th><th scope="col">Version</th><th scope="col">Granule</th></tr></thead>
        <tbody>{meta.acquisitions.map((a) => (
          <tr key={a.date}><th scope="row">{shortDate(a.date)}</th><td>{a.status === "validated" ? "validé" : a.status === "provisional" ? "provisoire" : a.status}</td><td>{a.doi}</td><td>{a.product_version}</td><td className="granule">{a.granule_id}</td></tr>
        ))}</tbody>
      </table>
      <h2>Autres sources</h2>
      <ul className="limits">
        <li><strong>ESA WorldCover 2021 v200</strong> (10 m), © projet ESA WorldCover, CC BY 4.0 : masque de forêt stable, référence pour l'eau, occupation du sol avant changement, étiquettes de classification, couches de contexte.</li>
        <li><strong>OpenStreetMap</strong>, © contributeurs OpenStreetMap, ODbL : routes (masque de forêt stable), limites des zones, fond de carte et libellés (via OpenFreeMap et OpenMapTiles).</li>
        <li><strong>Sentinel-2 cloudless 2023</strong> par EOX IT Services GmbH (données Copernicus Sentinel 2023 modifiées), CC BY-NC-SA 4.0 : fond de carte satellite, contexte visuel uniquement.</li>
        <li><strong>AWS Terrain Tiles</strong> (Mapzen ; SRTM, GMTED2010, ETOPO1) : relief ombré.</li>
        <li><strong>Meta / World Resources Institute High Resolution Canopy Height Maps</strong> v1 (Tolan et al. 2024), 1 m, CC BY 4.0 : hauteur de canopée dans Forest 3D (images d'environ 2018 à 2020, calibrées avec le lidar GEDI).</li>
        <li><strong>Bâtiments OpenStreetMap</strong> portant une hauteur ou un nombre d'étages : bâtiments extrudés de la vue 3D.</li>
        <li><strong>NASA GIBS</strong>, Harmonized Landsat and Sentinel-2 (HLS) L30 et S30 Nadir BRDF-Adjusted Reflectance : images optiques pour la validation.</li>
        <li><strong>Copernicus DEM</strong> (via le MNT NISAR v1.2) est utilisé par le producteur NISAR pour la correction de terrain ; il n'est pas retraité ici.</li>
      </ul>
      <h2>Héritage</h2>
      <p>En 2016, la campagne aéroportée AfriSAR de la NASA a mesuré ces mêmes forêts gabonaises (Mondah, Lopé, Pongara) pour préparer NISAR. Les données AfriSAR ne sont pas traitées dans cette version de l'application.</p>
    </>
  );
}

export function Ai() {
  return (
    <>
      <h1>Usage de l'IA</h1>
      <p className="lede">Le hackathon exige la transparence sur l'assistance par IA. Deux choses différentes sont appelées IA ici.</p>
      <h2>Apprentissage automatique dans le produit</h2>
      <p>La carte d'occupation du sol est produite par une forêt aléatoire (scikit-learn) entraînée sur des variables radar avec des étiquettes WorldCover 2021, validée sur des blocs spatialement séparés. Son taux d'accord et sa matrice de confusion sont publiés sur la page Méthode. Aucun modèle génératif ne produit de chiffre affiché dans l'application.</p>
      <h2>Assistance par IA pendant la réalisation</h2>
      <p>L'équipe a utilisé un assistant de programmation (Anthropic Claude, via Claude Code) pour l'aider à écrire :</p>
      <ul className="limits">
        <li>la chaîne de traitement Python (lecture des HDF5 NISAR, filtrage, harmonisation, détection de changement, alertes, classification) et ses tests synthétiques ;</li>
        <li>l'API Django et l'interface React, y compris les traductions ;</li>
        <li>la documentation, dont cette page, les notes sur les données et la méthode.</li>
      </ul>
      <p>L'équipe a rédigé le brief du projet et ses exigences scientifiques, a dirigé le travail et reste responsable de chaque affirmation. Les chiffres de l'application sont calculés à partir des données par le code ; aucun n'a été saisi à la main ni produit par un modèle de langage. Les figures de contrôle permettant de vérifier les résultats à l'œil sont dans <code>docs/figures/</code> du dépôt.</p>
    </>
  );
}
