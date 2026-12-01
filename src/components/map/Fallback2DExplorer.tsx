"use client";

import { useEffect, useMemo, useState } from "react";
import { Minus, Plus, RotateCcw, MapPin, AlertTriangle } from "lucide-react";
import { loadPlacePhoto, type PhotoPlace } from "@/components/map/place-photo";
import { destinationLabel } from "@/components/map/PlaceLabels";
import { SRINAGAR_HYDRO_GEOJSON } from "@/lib/data/srinagar-seed";
import type {
  DestinationRecord,
  LayerToggles,
  RoadCorridorFeature,
  RoadIncidentRecord,
  RouteResult,
} from "@/lib/types/geo";

interface Props {
  center: [number, number]; // [lng, lat]
  citySlug: string;
  destinations: DestinationRecord[];
  corridors: RoadCorridorFeature[];
  incidents: RoadIncidentRecord[];
  activeRoute: RouteResult | null;
  userPosition: { lat: number; lng: number } | null;
  selectedDestinationId: string | null;
  focusedPlace?: PhotoPlace | null;
  layers: LayerToggles;
  webglUnavailable?: boolean;
  onSelectDestination: (dest: DestinationRecord) => void;
  onSelectRoad?: (road: RoadCorridorFeature) => void;
  onSelectIncident?: (incident: RoadIncidentRecord) => void;
}

const TRAFFIC_COLORS: Record<string, string> = {
  smooth: "#10b981",
  moderate: "#f59e0b",
  congested: "#f59e0b",
  severe: "#ef4444",
  very_slow: "#b91c1c",
  closed: "#991b1b",
  unknown: "#64748b",
};

export function Fallback2DExplorer({
  center,
  citySlug,
  destinations,
  corridors,
  incidents,
  activeRoute,
  userPosition,
  selectedDestinationId,
  focusedPlace,
  layers,
  webglUnavailable = false,
  onSelectDestination,
  onSelectRoad,
  onSelectIncident,
}: Props) {
  const [zoomFactor, setZoomFactor] = useState(1);
  const [incidentClock, setIncidentClock] = useState(Date.now);
  const hasIncidents = incidents.length > 0;
  useEffect(() => {
    if (!hasIncidents) return;
    const timer = window.setInterval(() => setIncidentClock(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, [hasIncidents]);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [dragging, setDragging] = useState<{ startX: number; startY: number } | null>(null);

  const photoPlace = destinations.find((destination) => destination.id === selectedDestinationId)
    ?? focusedPlace;
  const [photoPreview, setPhotoPreview] = useState<{ place: PhotoPlace; source: string } | null>(null);

  useEffect(() => {
    if (!photoPlace) return;
    let cancelled = false;
    void loadPlacePhoto(photoPlace).then((photo) => {
      if (!cancelled) {
        setPhotoPreview(photo && !photo.isNearby
          ? { place: photoPlace, source: photo.thumbnailUrl ?? photo.imageUrl }
          : null);
      }
    });
    return () => { cancelled = true; };
  }, [photoPlace]);

  const bounds = useMemo(() => {
    const pts: Array<[number, number]> = [
      center,
      ...destinations.map((d) => [d.lng, d.lat] as [number, number]),
      ...corridors.flatMap((c) => c.coordinates),
    ];
    let minLng = center[0] - 0.06;
    let maxLng = center[0] + 0.06;
    let minLat = center[1] - 0.05;
    let maxLat = center[1] + 0.05;
    for (const [lng, lat] of pts) {
      if (Math.abs(lng - center[0]) < 0.8 && Math.abs(lat - center[1]) < 0.8) {
        minLng = Math.min(minLng, lng);
        maxLng = Math.max(maxLng, lng);
        minLat = Math.min(minLat, lat);
        maxLat = Math.max(maxLat, lat);
      }
    }
    const padLng = Math.max(0.02, (maxLng - minLng) * 0.16);
    const padLat = Math.max(0.02, (maxLat - minLat) * 0.16);
    return {
      minLng: minLng - padLng,
      maxLng: maxLng + padLng,
      minLat: minLat - padLat,
      maxLat: maxLat + padLat,
    };
  }, [center, destinations, corridors]);

  const width = 1000;
  const height = 650;

  const project = (lng: number, lat: number): [number, number] => {
    const nx = (lng - bounds.minLng) / Math.max(0.0001, bounds.maxLng - bounds.minLng);
    const ny = 1 - (lat - bounds.minLat) / Math.max(0.0001, bounds.maxLat - bounds.minLat);
    return [nx * width, ny * height];
  };

  const previewPoint = photoPlace ? project(photoPlace.lng, photoPlace.lat) : null;
  const locationPoint = userPosition ? project(userPosition.lng, userPosition.lat) : null;
  const toPolylinePoints = (coords: [number, number][]) =>
    coords.map(([lng, lat]) => project(lng, lat).join(",")).join(" ");

  return (
    <div
      className="relative h-full w-full overflow-hidden bg-slate-950 select-none"
      onPointerDown={(e) => setDragging({ startX: e.clientX - pan.x, startY: e.clientY - pan.y })}
      onPointerMove={(e) => {
        if (!dragging) return;
        setPan({ x: e.clientX - dragging.startX, y: e.clientY - dragging.startY });
      }}
      onPointerUp={() => setDragging(null)}
      onPointerLeave={() => setDragging(null)}
    >
      {/* Subtle Tactical Grid */}
      <div
        className="pointer-events-none absolute inset-0 opacity-20"
        style={{
          backgroundImage:
            "linear-gradient(to right, rgba(56,189,248,0.18) 1px, transparent 1px), linear-gradient(to bottom, rgba(56,189,248,0.18) 1px, transparent 1px)",
          backgroundSize: "48px 48px",
        }}
      />

      {webglUnavailable && (
        <div className="pointer-events-none absolute top-20 left-1/2 z-20 -translate-x-1/2 rounded-full border border-amber-500/40 bg-slate-950/90 px-4 py-1.5 text-xs text-amber-200 shadow-lg backdrop-blur-md">
          WebGL 2 unavailable on this device — running interactive 2D Vector GeoExplorer fallback
        </div>
      )}

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-full w-full cursor-grab active:cursor-grabbing"
      >
        <g
          transform={`translate(${width / 2 + pan.x}, ${height / 2 + pan.y}) scale(${zoomFactor}) translate(${-width / 2}, ${-height / 2})`}
        >
          {/* Srinagar Hydrology (Dal Lake, Nigeen Lake, Jhelum River) */}
          {citySlug === "srinagar" &&
            layers.waterBodies &&
            SRINAGAR_HYDRO_GEOJSON.features.map((feat: GeoJSON.Feature) => {
              const id = String(feat.properties?.id ?? "");
              if (feat.geometry.type === "Polygon" && layers.lakes) {
                const ring = feat.geometry.coordinates[0] as [number, number][];
                return (
                  <polygon
                    key={id}
                    points={toPolylinePoints(ring)}
                    fill="rgba(14, 165, 233, 0.28)"
                    stroke="#38bdf8"
                    strokeWidth={1.6 / zoomFactor}
                  />
                );
              }
              if (feat.geometry.type === "LineString" && layers.rivers) {
                return (
                  <polyline
                    key={id}
                    points={toPolylinePoints(feat.geometry.coordinates as [number, number][])}
                    fill="none"
                    stroke="#22d3ee"
                    strokeWidth={3.5 / zoomFactor}
                    strokeLinecap="round"
                  />
                );
              }
              return null;
            })}

          {/* Roads & Traffic Corridors */}
          {layers.roads &&
            corridors.map((road) => {
              const color = layers.traffic ? TRAFFIC_COLORS[road.trafficLevel] ?? "#64748b" : "#475569";
              const isUnknown = road.trafficLevel === "unknown";
              return (
                <polyline
                  key={road.id}
                  points={toPolylinePoints(road.coordinates)}
                  fill="none"
                  stroke={color}
                  strokeWidth={(road.roadClass === "highway" ? 4 : 3) / zoomFactor}
                  strokeDasharray={isUnknown && layers.traffic ? "6 4" : undefined}
                  strokeLinecap="round"
                  opacity={0.83}
                  tabIndex={onSelectRoad ? 0 : undefined}
                  role={onSelectRoad ? "button" : undefined}
                  aria-label={onSelectRoad ? `Traffic on ${road.name}` : undefined}
                  className={onSelectRoad ? "cursor-pointer" : undefined}
                  onClick={() => onSelectRoad?.(road)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onSelectRoad?.(road); }
                  }}
                />
              );
            })}

          {/* Active Navigation Route */}
          {activeRoute && activeRoute.geometry.length >= 2 && activeRoute.freshness !== "unavailable" && (
            <polyline
              points={toPolylinePoints(activeRoute.geometry)}
              fill="none"
              stroke="#60a5fa"
              strokeWidth={4.5 / zoomFactor}
              strokeLinecap="round"
            />
          )}

          {previewPoint && photoPreview && photoPreview.place === photoPlace && (
            <g transform={`translate(${previewPoint[0]}, ${previewPoint[1]}) scale(${1 / zoomFactor})`}>
              <title>{photoPreview.place.name}</title>
              <rect x="-25" y="-52" width="50" height="36" rx="4" fill="#0B1220" stroke="#22D3EE" />
              <image href={photoPreview.source} x="-24" y="-51" width="48" height="34"
                preserveAspectRatio="xMidYMid slice" onError={() => setPhotoPreview(null)} />
            </g>
          )}

          {locationPoint && (
            <circle cx={locationPoint[0]} cy={locationPoint[1]} r={7 / zoomFactor}
              fill="#3b82f6" stroke="white" strokeWidth={2 / zoomFactor}>
              <title>My location</title>
            </circle>
          )}

          {/* Incidents */}
          {layers.trafficIncidents &&
            incidents.filter((inc) => inc.status !== "resolved" && (!inc.validUntil || Date.parse(inc.validUntil) > incidentClock)).map((inc) => {
              const [x, y] = project(inc.lng, inc.lat);
              return (
                <g key={inc.id} transform={`translate(${x}, ${y})`}
                  tabIndex={onSelectIncident ? 0 : undefined} role={onSelectIncident ? "button" : undefined}
                  aria-label={`${inc.isSimulated ? "Simulated " : ""}${inc.title}`}
                  className={onSelectIncident ? "cursor-pointer" : undefined}
                  onClick={() => onSelectIncident?.(inc)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onSelectIncident?.(inc); }
                  }}>
                  <circle r={7 / zoomFactor} fill="#f59e0b" stroke="#0f172a" strokeWidth={1.5 / zoomFactor} />
                </g>
              );
            })}

          {/* Destinations */}
          {destinations.map((dest) => {
            const [x, y] = project(dest.lng, dest.lat);
            const selected = dest.id === selectedDestinationId;
            return (
              <g
                key={dest.id}
                transform={`translate(${x}, ${y})`}
                className="cursor-pointer"
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectDestination(dest);
                }}
              >
                <circle
                  r={(selected ? 10 : 6.5) / zoomFactor}
                  fill={selected ? "#34d399" : "#38bdf8"}
                  stroke="#020617"
                  strokeWidth={2 / zoomFactor}
                />
                <text
                  x={10 / zoomFactor}
                  y={4 / zoomFactor}
                  fill="#e2e8f0"
                  fontSize={11 / zoomFactor}
                  fontFamily="monospace"
                >
                  {destinationLabel(dest)}
                </text>
              </g>
            );
          })}
        </g>
      </svg>

      {/* 2D Zoom Controls */}
      <div className="absolute bottom-6 left-1/2 z-20 flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-slate-700/70 bg-slate-900/90 px-3 py-1.5 text-xs text-slate-200 backdrop-blur-md">
        <MapPin className="h-3.5 w-3.5 text-cyan-400" />
        <span className="font-mono text-[11px] uppercase">{citySlug} 2D Vector</span>
        <span className="mx-1 text-slate-600">|</span>
        <button
          onClick={() => setZoomFactor((z) => Math.min(4, z * 1.25))}
          aria-label="Zoom in 2D map"
          className="rounded p-1 hover:bg-slate-800"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
        <button
          onClick={() => setZoomFactor((z) => Math.max(0.6, z / 1.25))}
          aria-label="Zoom out 2D map"
          className="rounded p-1 hover:bg-slate-800"
        >
          <Minus className="h-3.5 w-3.5" />
        </button>
        <button
          onClick={() => {
            setZoomFactor(1);
            setPan({ x: 0, y: 0 });
          }}
          aria-label="Reset 2D pan"
          className="rounded p-1 hover:bg-slate-800"
        >
          <RotateCcw className="h-3.5 w-3.5" />
        </button>
        {incidents.length > 0 && (
          <span className="ml-2 flex items-center gap-1 text-[10px] text-amber-300">
            <AlertTriangle className="h-3 w-3" /> {incidents.length} alerts
          </span>
        )}
      </div>
    </div>
  );
}
