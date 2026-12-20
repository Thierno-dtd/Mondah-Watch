# Mondah Watch

Forest and mangrove change monitoring around Libreville (Gabon) with NISAR L-band radar.
Built for the NASA Space Apps Challenge 2026, challenge "Dancing with the SARs".

> **En bref (FR)** — Mondah Watch détecte les pertes de couvert forestier autour de
> Libreville à partir de trois acquisitions radar NISAR en bande L, qui voient à travers la
> couverture nuageuse presque permanente. Les changements sont proposés comme *candidats* :
> un agent les vérifie sur l'imagerie optique avant de les confirmer.

## Why radar

Libreville sits on the equator under near-permanent cloud cover, so optical satellites
rarely see the ground. NISAR (NASA-ISRO) L-band radar sees through clouds and penetrates
the canopy. In 2016, NASA's AfriSAR airborne campaign measured these same forests (Mondah,
Pongara) to prepare NISAR; Mondah Watch uses NISAR itself to watch them.

## Data

Three NISAR L2 GCOV products, track 94, frame 88, descending: 2 July 2026, 12 September 2026
(provisional) and 30 October 2026 (validated). Reference layers: ESA WorldCover 2021,
OpenStreetMap. Optical cross-check through NASA GIBS (HLS). Details in
[`docs/DATA_NOTES.md`](docs/DATA_NOTES.md).

## Method

Full description with every parameter in [`docs/METHOD.md`](docs/METHOD.md).

1. **Ingestion**: study-area window read by HDF5 slicing, validity masks, Lee speckle filter
   (7×7, equivalent number of looks measured at 4.0), conversion to dB, Cloud-Optimized GeoTIFF.
2. **Harmonisation**: per-date offsets removed using stable forest (1.4 million pixels,
   560 km²), because October was processed with a newer pipeline and a different HV
   calibration.
3. **Change detection**: robust thresholds on HV differences, `T = median − 3 × 1.4826 × MAD`
   on stable forest. A *persistent* change is an HV drop between July and September that is
   still there in October.
4. **Alerts**: each change object becomes a polygon with area, HV drop, probable type
   (canopy loss, new built surface, other) and a confidence score. Mangrove alerts are
   flagged as tide-sensitive.

## Results on the three dates

- 111 candidate alerts covering 335.2 ha (1.0 to 37.5 ha each), mostly canopy loss east of
  Libreville.
- Median confidence 0.72.
- These are candidate changes from radar alone: they have not been checked on the ground.

| | |
|---|---|
| ![HV change map](docs/figures/01_change_map.png) | ![Top alerts](docs/figures/02_top_alerts.png) |

## Application

A web application to triage alerts: map of the alerts, optical cross-check, verdict
recorded by the user, report by zone.

- **Frontend**: React, TypeScript, Vite, MapLibre GL JS, deck.gl (`frontend/`)
- **Backend**: Django REST Framework, SQLite (`backend/`)

## Run it

```bash
# Science chain (NISAR GCOV files in data/raw/, not versioned)
pip install -r requirements.txt
python -m science.run

# Backend
cd backend
python manage.py migrate
python manage.py load_results
python manage.py runserver

# Frontend
cd frontend
npm install
npm run dev
```

Tests: `pytest` (science core, synthetic stacks) and `npm test` in `frontend/`.

## Limits

Four months of data, seasonal and processing-version effects, tides in the mangroves and an
imperfect land-cover classification. Every alert stays a *candidate* until a person
validates it.

## Author

Thierno David DOUTHE — Data Science engineering student, IAI-Gabon
([GitHub](https://github.com/Thierno-dtd) · [Portfolio](https://portfolio-dtd.netlify.app))
