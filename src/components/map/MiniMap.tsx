"use client";

import "maplibre-gl/dist/maplibre-gl.css";
import * as gl from "maplibre-gl";
import { LocateFixed, MapPin, Maximize2, ScanLine } from "lucide-react";
import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import type { TrafficIntelligenceBundle, RouteResult, RouteWaypoint } from "@/lib/types/geo";

export interface PreviewPin extends RouteWaypoint {
  id: string;
  kind: "origin" | "destination" | "stop" | "hospital" | "police" | "service" | "incident";
}

interface Props {
  traffic?: TrafficIntelligenceBundle;
  pins: PreviewPin[];
  route?: RouteResult | null;
  center: [number, number];
  accuracy?: number;
  selected?: string;
  onSelect?: (id: string) => void;
  onPin?: (point: RouteWaypoint) => void;
  onRouteOption?: (index: number) => void;
}

const pinStyle = {
  origin: { symbol: "●", color: "#1d4ed8", name: "Origin" },
  destination: { symbol: "B", color: "#be123c", name: "Destination" },
  stop: { symbol: "•", color: "#475569", name: "Stop" },
  hospital: { symbol: "+", color: "#b91c1c", name: "Hospital" },
  police: { symbol: "P", color: "#1d4ed8", name: "Police" },
  service: { symbol: "◆", color: "#0f766e", name: "Service" },
  incident: { symbol: "!", color: "#b45309", name: "Incident" },
};

const action = "gv-focus inline-flex min-h-10 items-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-medium text-slate-200 transition hover:bg-white/10 disabled:opacity-40";
const background: gl.StyleSpecification = {
  version: 8,
  sources: {
    "osm-raster": {
      type: "raster",
      tiles: ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"],
      tileSize: 256,
      attribution: "© OpenStreetMap contributors",
    },
  },
  layers: [
    { id: "preview-background", type: "background", paint: { "background-color": "#0b1322" } },
    { id: "preview-raster", type: "raster", source: "osm-raster", paint: { "raster-opacity": 0.9 } },
  ],
};
const emptyCollection: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };
const sourceId = "geovista-preview-data";

function ensurePreviewLayers(map: gl.Map): void {
  if (map.getSource(sourceId)) return;
  map.addSource(sourceId, { type: "geojson", data: emptyCollection });
  map.addLayer({
    id: "preview-accuracy", type: "fill", source: sourceId,
    filter: ["==", ["get", "kind"], "accuracy"],
    paint: { "fill-color": "#3b82f6", "fill-opacity": 0.18, "fill-outline-color": "#60a5fa" },
  });
  map.addLayer({
    id: "preview-traffic", type: "line", source: sourceId,
    filter: ["==", ["get", "kind"], "traffic"],
    layout: { "line-cap": "round", "line-join": "round" },
    paint: {
      "line-color": ["match", ["get", "level"],
        "smooth", "#34d399", "moderate", "#fbbf24", "congested", "#f59e0b",
        "severe", "#ef4444", "very_slow", "#b91c1c", "closed", "#991b1b", "#64748b"],
      "line-width": 2.7, "line-opacity": 0.8,
    },
  });
  map.addLayer({
    id: "preview-alternatives", type: "line", source: sourceId,
    filter: ["==", ["get", "kind"], "alternative"],
    layout: { "line-cap": "round", "line-join": "round" },
    paint: { "line-color": "#7892b5", "line-width": 4.4, "line-opacity": 0.88 },
  });
  map.addLayer({
    id: "preview-route-casing", type: "line", source: sourceId,
    filter: ["==", ["get", "kind"], "primary"],
    layout: { "line-cap": "round", "line-join": "round" },
    paint: { "line-color": "#0b2447", "line-width": 8.5 },
  });
  map.addLayer({
    id: "preview-route", type: "line", source: sourceId,
    filter: ["==", ["get", "kind"], "primary"],
    layout: { "line-cap": "round", "line-join": "round" },
    paint: { "line-color": "#60a5fa", "line-width": 5.2 },
  });
}

function makePreviewData(pins: PreviewPin[], route: RouteResult | null | undefined, traffic: TrafficIntelligenceBundle | undefined, accuracy?: number): GeoJSON.FeatureCollection {
  const features: GeoJSON.Feature[] = [];
  if (route && route.freshness !== "unavailable") {
    [route, ...(route.alternatives ?? [])].forEach((candidate, index) => {
      if (candidate.freshness === "unavailable" || candidate.geometry.length < 2) return;
      features.push({
        type: "Feature", properties: { kind: index === 0 ? "primary" : "alternative", index: index - 1 },
        geometry: { type: "LineString", coordinates: candidate.geometry },
      });
    });
  }
  for (const road of traffic?.corridors ?? []) {
    if (road.isSimulated || !["live", "recent"].includes(road.freshness) || road.coordinates.length < 2 || road.trafficLevel === "unknown") continue;
    features.push({
      type: "Feature", properties: { kind: "traffic", level: road.trafficLevel },
      geometry: { type: "LineString", coordinates: road.coordinates },
    });
  }
  const origin = pins.find((pin) => pin.kind === "origin");
  if (origin && accuracy != null && Number.isFinite(accuracy) && accuracy > 0) {
    const ring = Array.from({ length: 65 }, (_, i) => {
      const angle = i * Math.PI / 32;
      return [
        origin.lng + accuracy * Math.cos(angle) / (111320 * Math.max(0.01, Math.cos(origin.lat * Math.PI / 180))),
        Math.min(90, Math.max(-90, origin.lat + accuracy * Math.sin(angle) / 111320)),
      ];
    });
    features.push({ type: "Feature", properties: { kind: "accuracy" }, geometry: { type: "Polygon", coordinates: [ring] } });
  }
  return { type: "FeatureCollection", features };
}

function fitPreview(map: gl.Map, key: string, center: [number, number]) {
  const { pins, shape } = JSON.parse(key) as { pins: [number, number][]; shape: [number, number][] };
  const locations = [...pins, ...shape];
  if (locations.length === 0) {
    map.jumpTo({ center, zoom: 13 });
    return;
  }
  const bounds = new gl.LngLatBounds();
  for (const point of locations) bounds.extend(point);
  map.fitBounds(bounds, { padding: 40, maxZoom: 16, duration: 0 });
}

export default function MiniMap({ traffic, pins, route, center, accuracy, selected, onSelect, onPin, onRouteOption }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<gl.Map | null>(null);
  const initialCenter = useRef(center);
  const [styleVersion, setStyleVersion] = useState(0);
  const [error, setError] = useState<"tiles" | "webgl" | null>(null);
  const [markerName, setMarkerName] = useState("");
  const [picking, setPicking] = useState(false);
  const [now, setNow] = useState(Date.now);
  const hasIncidents = Boolean(traffic?.incidents.length);
  useEffect(() => {
    if (!hasIncidents) return;
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, [hasIncidents]);
  const [centerLng, centerLat] = center;
  const pinKey = JSON.stringify(pins);
  const stablePins = useMemo(() => JSON.parse(pinKey) as PreviewPin[], [pinKey]);
  const origin = stablePins.find(({ kind }) => kind === "origin");
  const data = useMemo(() => makePreviewData(stablePins, route, traffic, accuracy), [stablePins, route, traffic, accuracy]);
  const markers = useMemo(() => {
    const byId = new Map(stablePins.map((pin) => [pin.id, pin]));
    for (const incident of traffic?.incidents ?? []) {
      if (!incident.isSimulated && incident.status === "active" && ["live", "recent"].includes(incident.freshness)
        && (!incident.validUntil || Date.parse(incident.validUntil) > now) && byId.size < stablePins.length + 30) {
        byId.set(incident.id, { id: incident.id, lng: incident.lng, lat: incident.lat, name: incident.title, kind: "incident" });
      }
    }
    return JSON.stringify([...byId.values()]);
  }, [stablePins, traffic, now]);
  const fitGeometry = useMemo(() => {
    const shape: [number, number][] = [];
    if (route && route.freshness !== "unavailable") {
      shape.push(...(route.geometry ?? []));
      for (const alternative of route.alternatives ?? []) {
        if (alternative.freshness !== "unavailable") shape.push(...(alternative.geometry ?? []));
      }
    }
    for (const road of traffic?.corridors ?? []) {
      if (
        !road.isSimulated &&
        ["live", "recent"].includes(road.freshness) &&
        road.coordinates.length >= 2 &&
        road.trafficLevel !== "unknown"
      ) {
        shape.push(...road.coordinates);
      }
    }
    return JSON.stringify({
      pins: stablePins.map(({ lng, lat }) => [lng, lat] as [number, number]),
      shape,
    });
  }, [stablePins, route, traffic]);
  const choose = useEffectEvent((pin: PreviewPin) => { setMarkerName(pin.name); onSelect?.(pin.id); });
  const clickMap = useEffectEvent((event: gl.MapMouseEvent) => {
    if (picking && onPin) {
      const { lat, lng } = event.lngLat.wrap();
      onPin({ name: "Dropped pin", lat, lng });
      setPicking(false);
      return;
    }
    const instance = map.current;
    if (!onRouteOption || !instance?.getLayer("preview-alternatives")) return;
    const point = event.point;
    const [alternative] = instance.queryRenderedFeatures([[point.x - 5, point.y - 5], [point.x + 5, point.y + 5]], { layers: ["preview-alternatives"] });
    if (typeof alternative?.properties.index === "number") onRouteOption(alternative.properties.index);
  });

  useEffect(() => {
    const target = container.current;
    if (!target) return;
    let instance: gl.Map;
    try {
      gl.setWorkerUrl("/vendor/maplibre-gl-worker.mjs");
      instance = new gl.Map({
        container: target, center: initialCenter.current, zoom: 13,
        style: "https://tiles.openfreemap.org/styles/liberty", pitchWithRotate: false,
        dragRotate: false, touchPitch: false, attributionControl: { compact: true },
      });
    } catch {
      const timer = window.setTimeout(() => setError("webgl"), 0);
      return () => window.clearTimeout(timer);
    }
    map.current = instance;
    instance.addControl(new gl.NavigationControl({ showCompass: false }), "top-right");
    instance.addControl(new gl.FullscreenControl(), "top-right");
    let loaded = false;
    let degraded = false;
    const fallback = () => {
      if (loaded || degraded) return;
      degraded = true;
      setError("tiles");
      instance.setStyle(background);
    };
    const deadline = window.setTimeout(fallback, 9000);
    instance.on("style.load", () => {
      loaded = true;
      window.clearTimeout(deadline);
      ensurePreviewLayers(instance);
      setStyleVersion((version) => version + 1);
    });
    instance.on("click", (event) => clickMap(event));
    const resize = new ResizeObserver(() => instance.resize());
    resize.observe(target);
    return () => {
      window.clearTimeout(deadline);
      resize.disconnect();
      instance.remove();
      map.current = null;
    };
  }, []);

  useEffect(() => {
    if (!styleVersion) return;
    const source = map.current?.getSource(sourceId) as gl.GeoJSONSource | undefined;
    source?.setData(data);
  }, [styleVersion, data]);

  useEffect(() => {
    const instance = map.current;
    if (!styleVersion || !instance) return;
    const items = (JSON.parse(markers) as PreviewPin[]).map((pin) => {
      const style = pinStyle[pin.kind];
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = style.symbol;
      button.title = pin.name;
      button.setAttribute("aria-label", `${style.name}: ${pin.name}`);
      button.className = "gv-preview-pin";
      button.style.backgroundColor = style.color;
      button.dataset.pin = pin.id;
      button.addEventListener("click", (event) => { event.stopPropagation(); choose(pin); });
      return new gl.Marker({ element: button }).setLngLat([pin.lng, pin.lat]).addTo(instance);
    });
    return () => { for (const marker of items) marker.remove(); };
  }, [styleVersion, markers]);

  useEffect(() => {
    for (const element of container.current?.querySelectorAll<HTMLElement>("[data-pin]") ?? []) {
      element.dataset.selected = String(element.dataset.pin === selected);
    }
  }, [selected, styleVersion, markers]);

  useEffect(() => {
    if (styleVersion && map.current) fitPreview(map.current, fitGeometry, [centerLng, centerLat]);
  }, [styleVersion, fitGeometry, centerLng, centerLat]);

  function recenter() {
    map.current?.easeTo({
      center: origin ? [origin.lng, origin.lat] : [centerLng, centerLat],
      zoom: 14, duration: 350,
    });
  }

  return (
    <section className="my-3 overflow-hidden rounded-xl border border-white/10 bg-[#0F172A]" aria-label="Interactive map preview">
      <div className="relative border-b border-white/10">
        <div ref={container}
          className="h-52 w-full bg-[#162131] sm:h-60 lg:h-64 [&_.maplibregl-ctrl-group]:overflow-hidden [&_.maplibregl-ctrl-group]:rounded-lg [&_.maplibregl-ctrl-group]:border [&_.maplibregl-ctrl-group]:border-white/10" />
        {!styleVersion && !error && <div role="status" className="pointer-events-none absolute inset-0 grid place-items-center bg-[#0F172A]/80 text-xs text-slate-300">Loading map…</div>}
        {error === "webgl" && <div role="status" className="absolute inset-0 grid place-items-center p-4 text-center text-xs text-slate-300">Map preview unavailable on this device. Addresses and directions remain available.</div>}
      </div>
      <div className="flex min-h-11 flex-wrap items-center gap-0.5 px-1.5 py-0.5">
        <button type="button" className={action} disabled={!styleVersion} onClick={() => { if (map.current) fitPreview(map.current, fitGeometry, [centerLng, centerLat]); }}><ScanLine className="size-3.5" aria-hidden="true" /> Fit map</button>
        <button type="button" className={action} disabled={!styleVersion} onClick={recenter}><LocateFixed className="size-3.5" aria-hidden="true" /> Recenter</button>
        {onPin && <button type="button" aria-pressed={picking} disabled={!styleVersion} className={`${action} aria-pressed:bg-blue-500/20`} onClick={() => setPicking(!picking)}><MapPin className="size-3.5" aria-hidden="true" /> {picking ? "Tap the map" : "Drop pin"}</button>}
        {onRouteOption && route?.alternatives?.length ? <span className="ml-auto inline-flex items-center gap-1 px-2 text-[10px] text-slate-400"><Maximize2 className="size-3" aria-hidden="true" /> Tap a route to select</span> : null}
      </div>
      {markerName && <p aria-live="polite" className="px-3 pb-2 text-xs text-slate-300">{markerName}</p>}
      {error === "tiles" && <p role="status" className="px-3 pb-2 text-xs text-slate-300">Basemap unavailable. Provider routes and pins may still appear.</p>}
    </section>
  );
}
