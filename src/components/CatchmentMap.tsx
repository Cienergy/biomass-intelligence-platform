import { useEffect, useRef, useState } from "react";
import * as L from "leaflet";
import "leaflet/dist/leaflet.css";
import type { CatchmentDistrict } from "../lib/catchment";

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

type Overlay = {
  heat: L.ImageOverlay | null;
  ring: L.Polygon | null;
  points: L.LayerGroup;
  facility: L.Marker;
};

export type MapView = "heat" | "bubbles";

// t, r, g, b, a. Alpha stays low so place names under the shade stay readable.
const HEAT_RAMP: [number, number, number, number, number][] = [
  [0, 220, 252, 231, 0],
  [0.12, 167, 243, 208, 0.2],
  [0.4, 52, 211, 153, 0.3],
  [0.7, 22, 163, 74, 0.38],
  [1, 20, 83, 45, 0.46],
];

const MARKER_RAMP: [number, number, number, number][] = [
  [0, 187, 247, 208],
  [0.5, 34, 197, 94],
  [1, 20, 83, 45],
];

const BUBBLE_STOPS: [number, number][] = [
  [0, 7],
  [25, 10],
  [100, 14],
  [300, 18],
  [800, 22],
];

const facilityIcon = L.divIcon({
  className: "facility-pin",
  iconSize: [24, 24],
  iconAnchor: [12, 12],
});

const surplusByMarker = new WeakMap<L.CircleMarker, number>();

function rampSample<T extends number[]>(stops: T[], t: number): T {
  for (let i = 1; i < stops.length; i++) {
    if (t <= stops[i][0]) {
      const a = stops[i - 1];
      const b = stops[i];
      const f = (t - a[0]) / (b[0] - a[0]);
      const out = [t] as unknown as T;
      for (let k = 1; k < a.length; k++) out[k] = a[k] + (b[k] - a[k]) * f;
      return out;
    }
  }
  return stops[stops.length - 1];
}

function rampColor(t: number): [number, number, number, number] {
  const [, r, g, b, a] = rampSample(HEAT_RAMP, t);
  return [r, g, b, a];
}

function markerGreen(t: number): string {
  const [, r, g, b] = rampSample(MARKER_RAMP, t);
  return `rgb(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)})`;
}

function bubbleRadius(surplus: number): number {
  const [, radius] = rampSample(BUBBLE_STOPS, surplus);
  return radius;
}

function esc(value: string): string {
  return value.replace(/[&<>"']/g, (ch) => {
    const map: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
    return map[ch];
  });
}

function cartoTiles(): L.TileLayer {
  const key = (import.meta.env.VITE_CARTO_API_KEY as string | undefined)?.trim();
  const q = key ? `?key=${encodeURIComponent(key)}` : "";
  return L.tileLayer(`https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}.png${q}`, {
    subdomains: "abc",
    maxZoom: 20,
    attribution:
      'Leaflet · &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions">CARTO</a>',
  });
}

function circleRing(lon: number, lat: number, radiusKm: number, steps = 72): [number, number][] {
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
      Math.atan2(Math.sin(br) * Math.sin(ang) * Math.cos(lat1), Math.cos(ang) - Math.sin(lat1) * Math.sin(lat2));
    coords.push([(lat2 * 180) / Math.PI, (lon2 * 180) / Math.PI]);
  }
  return coords;
}

const mercY = (lat: number) => Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
const mercLat = (y: number) => (2 * Math.atan(Math.exp(y)) - Math.PI / 2) * (180 / Math.PI);

/**
 * Smooth surplus surface over the catchment, drawn to an image and clipped to the circle.
 * Rows follow web mercator, which is how Leaflet stretches the image between the bounds.
 * Pixels outside the circle stay fully transparent.
 */
function renderHeat(
  origin: { lat: number; lon: number },
  geoRadiusKm: number,
  districts: CatchmentDistrict[],
  max: number
): { url: string; south: number; west: number; north: number; east: number } {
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
  const ctx = canvas.getContext("2d");
  if (!ctx) return { url: "", south, west, north, east };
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
  return { url: canvas.toDataURL("image/png"), south, west, north, east };
}

function fitCatchment(map: L.Map, origin: Props["origin"], ring: [number, number][]) {
  const container = map.getContainer();
  if (!container.isConnected || container.offsetWidth === 0 || container.offsetHeight === 0) return;
  const bounds = L.latLngBounds([origin.lat, origin.lon], [origin.lat, origin.lon]);
  for (const latlng of ring) bounds.extend(latlng);
  map.invalidateSize();
  map.fitBounds(bounds, { padding: [48, 48], maxZoom: 9 });
}

function applyView(map: L.Map, overlay: Overlay, view: MapView) {
  if (overlay.heat) {
    if (view === "heat") {
      if (!map.hasLayer(overlay.heat)) overlay.heat.addTo(map);
    } else if (map.hasLayer(overlay.heat)) {
      map.removeLayer(overlay.heat);
    }
  }
  overlay.points.eachLayer((layer) => {
    const marker = layer as L.CircleMarker;
    const surplus = surplusByMarker.get(marker) ?? 0;
    marker.setRadius(view === "heat" ? 5 : bubbleRadius(surplus));
    marker.setStyle({ weight: view === "heat" ? 1.5 : 2 });
  });
}

function paintOverlay(
  map: L.Map,
  overlay: Overlay,
  state: OverlayState,
  view: MapView,
  onSelect: (id: string) => void,
  popupForRef: { current: string | null },
  suppressCloseRef: { current: boolean }
) {
  const { origin, radiusKm, roadFactor, districts, selectedDistrictId } = state;
  const geoRadiusKm = Math.max(1, radiusKm / Math.max(roadFactor, 0.01));
  const ring = circleRing(origin.lon, origin.lat, geoRadiusKm);

  if (!overlay.ring) {
    overlay.ring = L.polygon(ring, {
      color: "#14532d",
      weight: 3,
      opacity: 1,
      fillColor: "#15803d",
      fillOpacity: 0.06,
      interactive: false,
    }).addTo(map);
  } else {
    overlay.ring.setLatLngs(ring);
  }
  overlay.facility.setLatLng([origin.lat, origin.lon]);

  // One scale for heat and dots. The 95th percentile (not the single largest area) is the top,
  // so one huge whole-district row does not wash out the talukas around it.
  const values = districts.map((d) => d.selectedSurplusKtpa).sort((a, b) => a - b);
  const max = Math.max(1, values[Math.floor(0.95 * Math.max(values.length - 1, 0))] ?? 1);

  overlay.points.clearLayers();
  let reopen: L.CircleMarker | null = null;
  for (const d of districts) {
    if (!Number.isFinite(d.lat) || !Number.isFinite(d.lon)) continue;
    const selected = d.id === selectedDistrictId;
    const intensity = d.selectedSurplusKtpa / max;
    const marker = L.circleMarker([d.lat, d.lon], {
      radius: view === "heat" ? 5 : bubbleRadius(d.selectedSurplusKtpa),
      color: "#ffffff",
      weight: view === "heat" ? 1.5 : 2,
      fillColor: selected ? "#2563eb" : markerGreen(intensity),
      fillOpacity: 0.95,
    });
    surplusByMarker.set(marker, d.selectedSurplusKtpa);
    const name = d.taluka ? `${d.taluka} (${d.district})` : d.district;
    marker.bindPopup(
      `<strong>${esc(name)}, ${esc(d.state)}</strong><br/>${d.selectedSurplusKtpa} KTPA · ${d.distanceKm} km · ${d.pctOfCatchment}%`,
      { maxWidth: 260, closeButton: true }
    );
    marker.on("click", () => {
      popupForRef.current = d.id;
      onSelect(d.id);
    });
    marker.on("popupclose", () => {
      if (!suppressCloseRef.current && popupForRef.current === d.id) popupForRef.current = null;
    });
    if (d.id === popupForRef.current) reopen = marker;
    marker.on("mouseover", () => {
      map.getContainer().style.cursor = "pointer";
    });
    marker.on("mouseout", () => {
      map.getContainer().style.cursor = "";
    });
    marker.addTo(overlay.points);
  }
  reopen?.openPopup();

  const heat = renderHeat(origin, geoRadiusKm, districts, max);
  if (heat.url) {
    const bounds = L.latLngBounds([heat.south, heat.west], [heat.north, heat.east]);
    if (!overlay.heat) {
      overlay.heat = L.imageOverlay(heat.url, bounds, { opacity: 1, interactive: false, pane: "heat" });
      if (view === "heat") overlay.heat.addTo(map);
    } else {
      overlay.heat.setUrl(heat.url);
      overlay.heat.setBounds(bounds);
    }
  }

  fitCatchment(map, origin, ring);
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
  const mapRef = useRef<L.Map | null>(null);
  const overlayRef = useRef<Overlay | null>(null);
  const onSelectRef = useRef(onSelectDistrict);
  onSelectRef.current = onSelectDistrict;
  const pendingRef = useRef<OverlayState | null>(null);
  const popupForRef = useRef<string | null>(null);
  const suppressCloseRef = useRef(false);
  const [mapError, setMapError] = useState<string | null>(null);
  const [view, setView] = useState<MapView>("heat");
  const viewRef = useRef<MapView>("heat");
  viewRef.current = view;

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    try {
      const map = L.map(containerRef.current, {
        center: [origin.lat, origin.lon],
        zoom: 7,
        zoomControl: false,
        attributionControl: true,
      });
      L.control.zoom({ position: "topright" }).addTo(map);
      L.control.scale({ imperial: false, position: "bottomleft" }).addTo(map);
      cartoTiles().addTo(map);
      map.createPane("heat");
      const heatPane = map.getPane("heat");
      if (heatPane) {
        heatPane.style.zIndex = "350";
        heatPane.style.pointerEvents = "none";
      }

      const overlay: Overlay = {
        heat: null,
        ring: null,
        points: L.layerGroup().addTo(map),
        facility: L.marker([origin.lat, origin.lon], {
          icon: facilityIcon,
          interactive: false,
          keyboard: false,
        }).addTo(map),
      };
      mapRef.current = map;
      overlayRef.current = overlay;

      if (pendingRef.current) {
        paintOverlay(
          map,
          overlay,
          pendingRef.current,
          viewRef.current,
          (id) => onSelectRef.current?.(id),
          popupForRef,
          suppressCloseRef
        );
      }
      requestAnimationFrame(() => {
        if (mapRef.current !== map || !pendingRef.current) return;
        try {
          const geoRadiusKm = Math.max(
            1,
            pendingRef.current.radiusKm / Math.max(pendingRef.current.roadFactor, 0.01)
          );
          fitCatchment(
            map,
            pendingRef.current.origin,
            circleRing(pendingRef.current.origin.lon, pendingRef.current.origin.lat, geoRadiusKm)
          );
        } catch (err) {
          console.warn("map fit skipped", err);
        }
      });
    } catch (err) {
      setMapError(String(err));
    }

    return () => {
      mapRef.current?.remove();
      mapRef.current = null;
      overlayRef.current = null;
    };
    // The map is created once; later origin changes go through paintOverlay.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const state: OverlayState = { origin, radiusKm, roadFactor, districts, selectedDistrictId };
    pendingRef.current = state;
    const map = mapRef.current;
    const overlay = overlayRef.current;
    if (!map || !overlay) return;
    try {
      suppressCloseRef.current = true;
      try {
        paintOverlay(
          map,
          overlay,
          state,
          viewRef.current,
          (id) => onSelectRef.current?.(id),
          popupForRef,
          suppressCloseRef
        );
      } finally {
        suppressCloseRef.current = false;
      }
    } catch (err) {
      console.warn("overlay paint failed", err);
    }
  }, [origin, radiusKm, roadFactor, districts, selectedDistrictId]);

  useEffect(() => {
    const map = mapRef.current;
    const overlay = overlayRef.current;
    if (!map || !overlay) return;
    applyView(map, overlay, view);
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
    </div>
  );
}
