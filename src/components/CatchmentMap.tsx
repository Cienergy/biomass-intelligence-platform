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
  type ImageSource,
  type MapMouseEvent,
  type MapGeoJSONFeature,
  type StyleSpecification,
} from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import type { CatchmentDistrict } from "../lib/catchment";
import type { Feature, FeatureCollection, Point, Polygon } from "geojson";

// Worker + shared must be served as sibling files (see vite copy-maplibre-worker plugin).
setWorkerUrl(`${import.meta.env.BASE_URL}maplibre/maplibre-gl-worker.mjs`);

type Props = {
  origin: { lat: number; lon: number; label: string };
  radiusKm: number;
  roadFactor: number;
  districts: CatchmentDistrict[];
  onSelectDistrict?: (id: string) => void;
  selectedDistrictId?: string | null;
  height?: number;
};

type OverlayState = {
  origin: Props["origin"];
  radiusKm: number;
  roadFactor: number;
  districts: CatchmentDistrict[];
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

const BLANK_PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

const HEAT_RAMP: [number, number, number, number, number][] = [
  [0, 254, 243, 199, 0],
  [0.12, 253, 224, 71, 0.5],
  [0.4, 251, 146, 60, 0.72],
  [0.7, 220, 38, 38, 0.82],
  [1, 127, 29, 29, 0.92],
];

function rampColor(t: number): [number, number, number, number] {
  for (let i = 1; i < HEAT_RAMP.length; i++) {
    const [t1, r1, g1, b1, a1] = HEAT_RAMP[i];
    if (t <= t1) {
      const [t0, r0, g0, b0, a0] = HEAT_RAMP[i - 1];
      const f = (t - t0) / (t1 - t0);
      return [r0 + (r1 - r0) * f, g0 + (g1 - g0) * f, b0 + (b1 - b0) * f, a0 + (a1 - a0) * f];
    }
  }
  const last = HEAT_RAMP[HEAT_RAMP.length - 1];
  return [last[1], last[2], last[3], last[4]];
}

const mercY = (lat: number) => Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
const mercLat = (y: number) => (2 * Math.atan(Math.exp(y)) - Math.PI / 2) * (180 / Math.PI);

/**
 * Smooth surplus surface over the catchment, rendered to an image and clipped to the circle.
 * Each area spreads a gaussian blob (wider than a taluka, so neighbours blend); pixels outside
 * the circle stay fully transparent.
 */
function renderHeat(
  origin: { lat: number; lon: number },
  geoRadiusKm: number,
  districts: CatchmentDistrict[],
  max: number
): { url: string; coordinates: [[number, number], [number, number], [number, number], [number, number]] } {
  const N = 384;
  const kmLat = 110.57;
  const kmLon = 111.32 * Math.cos((origin.lat * Math.PI) / 180);
  const dLat = geoRadiusKm / kmLat;
  const dLon = geoRadiusKm / kmLon;
  const west = origin.lon - dLon;
  const east = origin.lon + dLon;
  const north = origin.lat + dLat;
  const south = origin.lat - dLat;
  const yN = mercY(north);
  const yS = mercY(south);

  // Pixel -> km offsets from the facility (rows follow mercator, as MapLibre stretches the image).
  const xKm = new Float32Array(N);
  const yKm = new Float32Array(N);
  for (let i = 0; i < N; i++) xKm[i] = (-1 + (2 * (i + 0.5)) / N) * geoRadiusKm;
  for (let j = 0; j < N; j++) {
    const lat = mercLat(yN + ((yS - yN) * (j + 0.5)) / N);
    yKm[j] = (lat - origin.lat) * kmLat;
  }

  const sigma = Math.min(26, Math.max(7, geoRadiusKm * 0.14));
  const reach = sigma * 3;
  const field = new Float32Array(N * N);
  for (const d of districts) {
    if (!Number.isFinite(d.lat) || !Number.isFinite(d.lon)) continue;
    const w = Math.min(1, d.selectedSurplusKtpa / max);
    if (w <= 0) continue;
    const ux = (d.lon - origin.lon) * kmLon;
    const uy = (d.lat - origin.lat) * kmLat;
    for (let j = 0; j < N; j++) {
      const dy = yKm[j] - uy;
      if (Math.abs(dy) > reach) continue;
      for (let i = 0; i < N; i++) {
        const dx = xKm[i] - ux;
        if (Math.abs(dx) > reach) continue;
        field[j * N + i] += w * Math.exp(-(dx * dx + dy * dy) / (2 * sigma * sigma));
      }
    }
  }

  const canvas = document.createElement("canvas");
  canvas.width = N;
  canvas.height = N;
  const ctx = canvas.getContext("2d")!;
  const img = ctx.createImageData(N, N);
  const pxKm = (2 * geoRadiusKm) / N;
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const dist = Math.hypot(xKm[i], yKm[j]);
      const edge = Math.min(1, Math.max(0, (geoRadiusKm - dist) / (pxKm * 1.5)));
      if (edge <= 0) continue;
      const t = 1 - Math.exp(-1.1 * field[j * N + i]);
      if (t < 0.02) continue;
      const [r, g, b, a] = rampColor(t);
      const k = (j * N + i) * 4;
      img.data[k] = r;
      img.data[k + 1] = g;
      img.data[k + 2] = b;
      img.data[k + 3] = Math.round(255 * a * edge);
    }
  }
  ctx.putImageData(img, 0, 0);
  return {
    url: canvas.toDataURL("image/png"),
    coordinates: [
      [west, north],
      [east, north],
      [east, south],
      [west, south],
    ],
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
  // Heat surface: drawn to a canvas and clipped to the catchment circle, so the rest of the
  // basemap stays fully visible (see renderHeat).
  map.addSource("heat-image", {
    type: "image",
    url: BLANK_PNG,
    coordinates: [
      [0, 1],
      [1, 1],
      [1, 0],
      [0, 0],
    ],
  });
  map.addLayer(
    {
      id: "district-heat",
      type: "raster",
      source: "heat-image",
      paint: { "raster-opacity": 1, "raster-fade-duration": 0, "raster-resampling": "linear" },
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
  const { origin, radiusKm, roadFactor, districts, selectedDistrictId } = state;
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

  // One scale for heat and dots. The 95th percentile (not the single largest area) is the top,
  // so one huge whole-district row does not wash out the talukas around it.
  const values = districts.map((d) => d.selectedSurplusKtpa).sort((a, b) => a - b);
  const max = Math.max(1, values[Math.floor(0.95 * Math.max(values.length - 1, 0))] ?? 1);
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

  const heat = renderHeat(origin, geoRadiusKm, districts, max);
  (map.getSource("heat-image") as ImageSource).updateImage({ url: heat.url, coordinates: heat.coordinates });

  const b = new LngLatBounds();
  b.extend([origin.lon, origin.lat]);
  for (const c of ring.geometry.coordinates[0]) b.extend(c as [number, number]);
  map.fitBounds(b, { padding: 48, maxZoom: 9, duration: 500 });
  map.resize();
}

export function CatchmentMap({
  origin,
  radiusKm,
  roadFactor,
  districts,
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
    const state: OverlayState = { origin, radiusKm, roadFactor, districts, selectedDistrictId };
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
  }, [origin, radiusKm, roadFactor, districts, selectedDistrictId]);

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
          Low <i className="ramp" /> High surplus{view === "bubbles" ? " (size + colour)" : " (inside catchment)"}
        </span>
        <span>
          <i className="ring" /> Catchment (~{Math.round(radiusKm / Math.max(roadFactor, 0.01))} km geo)
        </span>
      </div>
      <div className="map-credit">MapLibre · CARTO Voyager · OSM</div>
    </div>
  );
}
