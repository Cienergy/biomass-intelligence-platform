import { useEffect, useRef, useState } from "react";
import {
  Map as MapLibreMap,
  NavigationControl,
  ScaleControl,
  Popup,
  Marker,
  LngLatBounds,
  setWorkerUrl,
  type GeoJSONSource,
  type MapMouseEvent,
  type MapGeoJSONFeature,
  type StyleSpecification,
} from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import type { CatchmentDistrict, RegionPoint } from "../lib/catchment";
import type { Feature, FeatureCollection, Point, Polygon } from "geojson";

// Worker + shared must be served as sibling files (see vite copy-maplibre-worker plugin).
setWorkerUrl(`${import.meta.env.BASE_URL}maplibre/maplibre-gl-worker.mjs`);

type Props = {
  origin: { lat: number; lon: number; label: string };
  radiusKm: number;
  roadFactor: number;
  districts: CatchmentDistrict[];
  /** Surrounding districts (beyond the catchment) used to draw the heat map context. */
  regionPoints?: RegionPoint[];
  onSelectDistrict?: (id: string) => void;
  selectedDistrictId?: string | null;
  height?: number;
};

type OverlayState = {
  origin: Props["origin"];
  radiusKm: number;
  roadFactor: number;
  districts: CatchmentDistrict[];
  regionPoints: RegionPoint[];
  selectedDistrictId?: string | null;
};

function cartoStyle(): StyleSpecification {
  const key = (import.meta.env.VITE_CARTO_API_KEY as string | undefined)?.trim();
  const q = key ? `?key=${encodeURIComponent(key)}` : "";
  const path = `rastertiles/voyager/{z}/{x}/{y}.png${q}`;
  return {
    version: 8,
    sources: {
      carto: {
        type: "raster",
        tiles: [
          `https://a.basemaps.cartocdn.com/${path}`,
          `https://b.basemaps.cartocdn.com/${path}`,
          `https://c.basemaps.cartocdn.com/${path}`,
        ],
        tileSize: 256,
        attribution:
          '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>',
      },
    },
    layers: [{ id: "carto", type: "raster", source: "carto" }],
  };
}

function circlePolygon(lon: number, lat: number, radiusKm: number, steps = 72): Feature<Polygon> {
  const coords: [number, number][] = [];
  const earth = 6371;
  for (let i = 0; i <= steps; i++) {
    const bearing = (i * 360) / steps;
    const br = (bearing * Math.PI) / 180;
    const lat1 = (lat * Math.PI) / 180;
    const lon1 = (lon * Math.PI) / 180;
    const ang = radiusKm / earth;
    const lat2 = Math.asin(Math.sin(lat1) * Math.cos(ang) + Math.cos(lat1) * Math.sin(ang) * Math.cos(br));
    const lon2 =
      lon1 +
      Math.atan2(
        Math.sin(br) * Math.sin(ang) * Math.cos(lat1),
        Math.cos(ang) - Math.sin(lat1) * Math.sin(lat2)
      );
    coords.push([(lon2 * 180) / Math.PI, (lat2 * 180) / Math.PI]);
  }
  return {
    type: "Feature",
    properties: {},
    geometry: { type: "Polygon", coordinates: [coords] },
  };
}

function emptyFc(): FeatureCollection {
  return { type: "FeatureCollection", features: [] };
}

const facilityMarkers = new WeakMap<MapLibreMap, Marker>();

function ensureOverlayLayers(map: MapLibreMap) {
  if (map.getSource("catchment-ring")) return;

  map.addSource("catchment-ring", { type: "geojson", data: emptyFc() });
  map.addLayer({
    id: "catchment-fill",
    type: "fill",
    source: "catchment-ring",
    paint: { "fill-color": "#15803d", "fill-opacity": 0.06 },
  });
  map.addLayer({
    id: "catchment-line",
    type: "line",
    source: "catchment-ring",
    paint: { "line-color": "#14532d", "line-width": 3, "line-opacity": 1 },
  });

  map.addSource("districts", { type: "geojson", data: emptyFc() });
  // Heat comes from all districts in the surrounding window, not just the catchment,
  // so a small radius still shows where biomass is stronger nearby.
  map.addSource("region", { type: "geojson", data: emptyFc() });
  map.addLayer(
    {
      id: "district-heat",
      type: "heatmap",
      source: "region",
      paint: {
        // intensity = district surplus / regional max (0..1); a small floor keeps low-surplus districts visible
        // square-root scale so a mid-sized district is not washed out by one very large neighbour
        "heatmap-weight": ["interpolate", ["linear"], ["sqrt", ["get", "intensity"]], 0, 0.1, 1, 1],
        // MapLibre's heat kernel scales values down (~0.4x), so this needs to be well above 1
        "heatmap-intensity": 1.3,
        // pixel radius doubles per zoom level, so a blob stays ~35 km wide: wider than a taluka,
        // so neighbouring talukas blend into a surface instead of separate dots
        "heatmap-radius": ["interpolate", ["exponential", 2], ["zoom"], 4, 8, 9, 260, 11, 1000],
        "heatmap-opacity": 0.85,
        "heatmap-color": [
          "interpolate",
          ["linear"],
          ["heatmap-density"],
          0, "rgba(254,243,199,0)",
          0.15, "rgba(253,224,71,0.55)",
          0.4, "rgba(251,146,60,0.75)",
          0.7, "rgba(220,38,38,0.85)",
          1, "rgba(127,29,29,0.95)",
        ],
      },
    },
    "catchment-line"
  );
  map.addLayer({
    id: "district-points",
    type: "circle",
    source: "districts",
    paint: {
      "circle-radius": 5,
      "circle-color": [
        "case",
        ["==", ["get", "selected"], 1],
        "#2563eb",
        ["interpolate", ["linear"], ["get", "intensity"], 0, "#fde047", 0.5, "#f97316", 1, "#b91c1c"],
      ],
      "circle-opacity": 0.95,
      "circle-stroke-color": "#ffffff",
      "circle-stroke-width": 1.5,
    },
  });
}

export type MapView = "heat" | "bubbles";

function applyView(map: MapLibreMap, view: MapView) {
  if (!map.getLayer("district-heat") || !map.getLayer("district-points")) return;
  map.setLayoutProperty("district-heat", "visibility", view === "heat" ? "visible" : "none");
  map.setPaintProperty(
    "district-points",
    "circle-radius",
    view === "heat"
      ? 5
      : ["interpolate", ["linear"], ["get", "surplus"], 0, 7, 25, 10, 100, 14, 300, 18, 800, 22]
  );
  map.setPaintProperty("district-points", "circle-stroke-width", view === "heat" ? 1.5 : 2);
}

function paintOverlay(map: MapLibreMap, state: OverlayState) {
  ensureOverlayLayers(map);
  const { origin, radiusKm, roadFactor, districts, regionPoints, selectedDistrictId } = state;
  const geoRadiusKm = Math.max(1, radiusKm / Math.max(roadFactor, 0.01));
  const ring = circlePolygon(origin.lon, origin.lat, geoRadiusKm);

  (map.getSource("catchment-ring") as GeoJSONSource).setData({
    type: "FeatureCollection",
    features: [ring],
  });
  // Facility pin is a DOM marker: stacked circle layers above the heat layer made the heat disappear.
  let marker = facilityMarkers.get(map);
  if (!marker) {
    const el = document.createElement("div");
    el.className = "facility-pin";
    marker = new Marker({ element: el }).setLngLat([origin.lon, origin.lat]).addTo(map);
    facilityMarkers.set(map, marker);
  }
  marker.setLngLat([origin.lon, origin.lat]);

  // One shared scale so heat and dots agree (region window includes the catchment districts).
  // The 95th percentile (not the single largest area) is the top of the scale, so a few huge
  // whole-district rows outside the taluka states do not wash out everything else.
  const values = [...districts.map((d) => d.selectedSurplusKtpa), ...regionPoints.map((p) => p.surplus)].sort(
    (a, b) => a - b
  );
  const max = Math.max(1, values[Math.floor(0.95 * Math.max(values.length - 1, 0))] ?? 1);
  (map.getSource("region") as GeoJSONSource).setData({
    type: "FeatureCollection",
    features: regionPoints.map((p) => ({
      type: "Feature" as const,
      properties: { intensity: p.surplus / max },
      geometry: { type: "Point" as const, coordinates: [p.lon, p.lat] },
    })),
  });
  (map.getSource("districts") as GeoJSONSource).setData({
    type: "FeatureCollection",
    features: districts
      .filter((d) => Number.isFinite(d.lat) && Number.isFinite(d.lon))
      .map((d) => ({
        type: "Feature" as const,
        properties: {
          id: d.id,
          name: d.taluka ? `${d.taluka} (${d.district})` : d.district,
          state: d.state,
          surplus: d.selectedSurplusKtpa,
          distance: d.distanceKm,
          pct: d.pctOfCatchment,
          intensity: d.selectedSurplusKtpa / max,
          selected: d.id === selectedDistrictId ? 1 : 0,
        },
        geometry: { type: "Point" as const, coordinates: [d.lon, d.lat] },
      })),
  });

  const b = new LngLatBounds();
  b.extend([origin.lon, origin.lat]);
  // Fit to the ring, but never tighter than ~110 km so neighbouring heat stays in view.
  for (const c of ring.geometry.coordinates[0]) b.extend(c as [number, number]);
  if (geoRadiusKm < 110) {
    for (const c of circlePolygon(origin.lon, origin.lat, 110).geometry.coordinates[0]) b.extend(c as [number, number]);
  }
  map.fitBounds(b, { padding: 48, maxZoom: 9, duration: 500 });
  map.resize();
}

const NO_REGION: RegionPoint[] = [];

export function CatchmentMap({
  origin,
  radiusKm,
  roadFactor,
  districts,
  regionPoints = NO_REGION,
  onSelectDistrict,
  selectedDistrictId,
  height = 520,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const popupRef = useRef<Popup | null>(null);
  const readyRef = useRef(false);
  const pendingRef = useRef<OverlayState | null>(null);
  const onSelectRef = useRef(onSelectDistrict);
  onSelectRef.current = onSelectDistrict;
  const [mapError, setMapError] = useState<string | null>(null);
  const [view, setView] = useState<MapView>("heat");
  const viewRef = useRef<MapView>("heat");
  viewRef.current = view;

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    let cancelled = false;

    try {
      const map = new MapLibreMap({
        container: containerRef.current,
        style: cartoStyle(),
        center: [origin.lon, origin.lat],
        zoom: 7,
        attributionControl: { compact: true },
      });
      map.addControl(new NavigationControl({ visualizePitch: false }), "top-right");
      map.addControl(new ScaleControl({ unit: "metric" }), "bottom-left");
      popupRef.current = new Popup({ closeButton: true, maxWidth: "260px" });
      mapRef.current = map;
      map.on("error", (e) => {
        console.warn("map error", e.error);
      });

      let wired = false;
      const onReady = () => {
        if (cancelled || wired) return;
        wired = true;
        ensureOverlayLayers(map);
        map.on("mouseenter", "district-points", () => {
          map.getCanvas().style.cursor = "pointer";
        });
        map.on("mouseleave", "district-points", () => {
          map.getCanvas().style.cursor = "";
        });
        map.on("click", "district-points", (e: MapMouseEvent & { features?: MapGeoJSONFeature[] }) => {
          const f = e.features?.[0];
          if (!f?.properties || f.geometry.type !== "Point") return;
          onSelectRef.current?.(String(f.properties.id));
          const coords = (f.geometry as Point).coordinates as [number, number];
          popupRef.current
            ?.setLngLat(coords)
            .setHTML(
              `<strong>${f.properties.name}, ${f.properties.state}</strong><br/>${f.properties.surplus} KTPA · ${f.properties.distance} km · ${f.properties.pct}%`
            )
            .addTo(map);
        });
        readyRef.current = true;
        if (pendingRef.current) paintOverlay(map, pendingRef.current);
        applyView(map, viewRef.current);
        requestAnimationFrame(() => map.resize());
      };

      map.on("load", onReady);
      // Inline styles can be ready before 'load' listeners attach
      if (map.isStyleLoaded()) onReady();
    } catch (err) {
      setMapError(String(err));
    }

    return () => {
      cancelled = true;
      readyRef.current = false;
      mapRef.current?.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const state: OverlayState = { origin, radiusKm, roadFactor, districts, regionPoints, selectedDistrictId };
    pendingRef.current = state;
    const map = mapRef.current;
    if (!map) return;
    if (readyRef.current || map.isStyleLoaded()) {
      try {
        paintOverlay(map, state);
        applyView(map, viewRef.current);
        readyRef.current = true;
      } catch (err) {
        console.warn("overlay paint deferred", err);
      }
    }
  }, [origin, radiusKm, roadFactor, districts, regionPoints, selectedDistrictId]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current) return;
    try {
      applyView(map, view);
    } catch (err) {
      console.warn("view switch failed", err);
    }
  }, [view]);

  return (
    <div className="map-shell" style={{ height }}>
      {mapError ? (
        <div className="state error">Map failed to load: {mapError}</div>
      ) : (
        <div ref={containerRef} className="map-canvas" />
      )}
      <div className="map-toggle" role="group" aria-label="Map style">
        <button type="button" className={view === "heat" ? "active" : ""} onClick={() => setView("heat")}>
          Heat map
        </button>
        <button type="button" className={view === "bubbles" ? "active" : ""} onClick={() => setView("bubbles")}>
          Bubbles
        </button>
      </div>
      <div className="map-legend">
        <span>
          <i className="dot facility" /> Facility
        </span>
        <span className="scale">
          Low <i className="ramp" /> High surplus{view === "bubbles" ? " (size + colour)" : " · incl. nearby areas"}
        </span>
        <span>
          <i className="ring" /> Catchment (~{Math.round(radiusKm / Math.max(roadFactor, 0.01))} km geo)
        </span>
      </div>
      <div className="map-credit">MapLibre · CARTO Voyager · OSM</div>
    </div>
  );
}
