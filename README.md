# Biomass Intelligence & Catchment Optimisation Platform

Premium screening tool for biomass sourcing locations across India.

> If I establish a biomass-consuming facility here, how much biomass can I realistically source, from where, at what distance, and with which sugar mills nearby?

Technology-agnostic: pellets, briquettes, CBG, boilers, biochar, gasification, industrial heat.

## Features (PRD)

1. **Location** — district, taluka (MH, TN, UP, GJ, MP) or custom lat/lng  
2. **Catchment engine** — Haversine × configurable road factor; multi-radius  
3. **Biomass ladder** — Theoretical/Surplus → Accessible → Realistically sourceable  
4. **Feedstock intelligence** — 8 residues + moisture/GCV/ash/seasonality  
5. **Catchment optimiser** — recommends radius with rationale  
6. **Haul distance & concentration** — average/max haul and HHI in the report  
7. **Site comparison** — weighted ranking  
8. **Interactive map** — facility, radius, heat map of surplus by taluka (district elsewhere)  
9. **Sugar mills** — mills in the catchment with bagasse, press mud and cane trash surplus  
10. **Opportunity report** — printable HTML/PDF  

## Data

Initial engine from `Biomass_Radius_Finder_30_09_2026.xlsx` (744 districts, DES APY surplus by feedstock).

Taluka level: for Maharashtra, Tamil Nadu, Uttar Pradesh, Gujarat and Madhya Pradesh (1,449 talukas) each district is split across its talukas using the state workbooks (`data/taluka_summary.csv`), located with LGD sub-district polygons (`data/taluka_points.csv`, built by the pipeline repo's `taluka_geocode.py`). District totals and the feedstock mix stay as in the dataset; `scripts/build-talukas.mjs` writes `public/data/talukas.json`. Sugar mills are placed at their taluka where it is known.

```bash
npm run data    # regenerates public/data/dataset.json
npm run dev
npm run build
```

## Deploy

Pushes to `main` deploy via GitHub Pages:

https://cienergy.github.io/biomass-intelligence-platform/

## Architecture notes

- Modular TypeScript engines under `src/lib/` (catchment, optimiser, sugar mills, compare, report)
- Designed to later plug in GIS boundaries, village biomass, road-network distances, seasonal layers, and proprietary overlays without rewriting the UI flow
