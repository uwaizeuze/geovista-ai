"use client";

import { useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import {
  Mountain,
  ArrowUpDown,
  Contrast,
  Building2,
  MapPin,
  Route,
  GitCommitHorizontal,
  Waves,
  Droplets,
  Navigation,
  Activity,
  AlertTriangle,
  CloudSun,
  CloudRain,
  Cloud,
  Binoculars,
  Utensils,
  BedDouble,
  Store,
  Landmark,
  SunMoon,
  Sparkles,
  FlaskConical,
  ChevronLeft,
  ChevronDown,
  Layers,
} from "lucide-react";
import type {
  DestinationRecord,
  LayerToggles,
  LiveWeatherIntelligence,
  TrafficIntelligenceBundle,
  WeatherSimulationCondition,
} from "@/lib/types/geo";
import { cn } from "@/lib/utils";
import { GlassPanel } from "@/components/ui/GlassPanel";
import { LayerToggle, type LayerAvailability } from "@/components/ui/LayerToggle";

interface LeftLayerPanelProps {
  citySlug: string;
  cityName: string;
  destinations: DestinationRecord[];
  selectedDestinationId: string | null;
  layers: LayerToggles;
  is2DMode: boolean;
  weather: LiveWeatherIntelligence;
  traffic: TrafficIntelligenceBundle;
  loadingDining: boolean;
  loadingHotels: boolean;
  restaurantsCount: number;
  hotelsCount: number;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  onToggleLayer: (key: keyof LayerToggles) => void;
  onChangeWeatherSimulation: (cond: WeatherSimulationCondition) => void;
  onFlyToDestination: (dest: DestinationRecord) => void;
}

const FEATURED_SRINAGAR_SLUGS = [
  "dal-lake",
  "lal-chowk",
  "hazratbal-shrine",
  "nishat-bagh",
  "shalimar-bagh",
  "pari-mahal",
  "shankaracharya-hill",
  "jhelum-river",
];

const FEATURED_LABELS: Record<string, string> = {
  "shankaracharya-hill": "Shankaracharya Temple",
  "jhelum-river": "Jhelum River",
  "lal-chowk": "Lal Chowk",
};

export function LeftLayerPanel({
  citySlug,
  cityName,
  destinations,
  selectedDestinationId,
  layers,
  is2DMode,
  weather,
  traffic,
  loadingDining,
  loadingHotels,
  restaurantsCount,
  hotelsCount,
  collapsed,
  onToggleCollapsed,
  onToggleLayer,
  onChangeWeatherSimulation,
  onFlyToDestination,
}: LeftLayerPanelProps) {
  const reducedMotion = useReducedMotion();
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({
    terrain: true,
    city: true,
    hydrography: true,
    intelligence: true,
    discovery: true,
    simulation: false,
  });

  const toggleGroup = (id: string) =>
    setOpenGroups((prev) => ({ ...prev, [id]: !prev[id] }));

  // Build ordered landmark list prioritizing requested Srinagar landmarks
  const featuredLandmarks =
    citySlug === "srinagar"
      ? FEATURED_SRINAGAR_SLUGS.map((slug) => destinations.find((d) => d.slug === slug)).filter(
          (d): d is DestinationRecord => Boolean(d)
        )
      : destinations.slice(0, 8);

  const activeLayerCount = [
    layers.terrain3d,
    layers.elevationLabels,
    layers.mountainShading,
    layers.buildings3d,
    layers.landmarks3d,
    layers.roads,
    layers.bridges,
    layers.lakes,
    layers.rivers,
    layers.waterBodies,
    layers.traffic,
    layers.trafficIncidents,
    layers.weatherFx,
    layers.rainfall,
    layers.cloudCoverage,
    layers.showAttractions,
    layers.showRestaurants,
    layers.showHotels,
    layers.showMarkets,
    layers.showCultural,
  ].filter(Boolean).length;

  if (collapsed) {
    return null;
  }

  const trafficAvailability: LayerAvailability = layers.simulationMode
    ? "simulated"
    : traffic.coverageStatus === "unavailable"
      ? "unavailable"
      : "ready";

  const incidentAvailability: LayerAvailability = layers.simulationMode
    ? "simulated"
    : traffic.coverageStatus === "unavailable"
      ? "unavailable"
      : "ready";

  const weatherSimActive = layers.weatherSimulation !== "off";
  const weatherAvailability: LayerAvailability = weatherSimActive
    ? "simulated"
    : weather.freshness === "unavailable"
      ? "unavailable"
      : "ready";

  return (
    <motion.aside
      initial={reducedMotion ? false : { opacity: 0, x: -14 }}
      animate={{ opacity: 1, x: 0 }}
      transition={{ duration: reducedMotion ? 0 : 0.2, ease: [0.22, 1, 0.36, 1] }}
      aria-label="Map layers and landmark navigation"
      onPointerDown={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      className="pointer-events-auto fixed bottom-[66px] left-3 right-3 z-30 flex max-h-[60dvh] flex-col md:bottom-auto md:left-[68px] md:right-auto md:top-[108px] md:z-20 md:max-h-[calc(100dvh-184px)] md:w-[264px] lg:top-[68px] lg:max-h-[calc(100dvh-156px)]"
    >
      <GlassPanel className="flex max-h-full flex-col overflow-hidden">
        {/* Mobile sheet drag handle */}
        <div className="flex justify-center pt-1.5 md:hidden">
          <span className="h-1 w-9 rounded-full bg-white/15" />
        </div>
        {/* Header */}
        <div className="flex items-center justify-between border-b border-white/[0.08] px-3.5 py-2.5">
          <div className="flex items-center gap-2">
            <Layers className="h-3.5 w-3.5 text-[#22D3EE]" strokeWidth={1.75} />
            <h2 className="text-[11px] font-semibold uppercase tracking-[0.08em] text-slate-100">
              MAP LAYERS
            </h2>
            <span className="tabular-data rounded-full border border-white/10 bg-white/[0.04] px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
              {activeLayerCount}
            </span>
          </div>
          <button
            type="button"
            onClick={onToggleCollapsed}
            aria-label="Collapse map layers panel"
            className="gv-focus rounded-[6px] p-1 text-slate-400 transition-colors hover:bg-white/[0.06] hover:text-white"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Scrollable Layer Groups */}
        <div className="gv-scroll flex-1 space-y-2 overflow-y-auto p-3">
          {/* TERRAIN */}
          <LayerGroup
            title="TERRAIN"
            open={openGroups.terrain}
            onToggle={() => toggleGroup("terrain")}
          >
            <LayerToggle
              label="3D Terrain"
              icon={Mountain}
              active={layers.terrain3d && !is2DMode}
              availability={is2DMode ? "unavailable" : "ready"}
              hint="AWS Terrarium Elevation Mesh"
              onToggle={() => onToggleLayer("terrain3d")}
            />
            <LayerToggle
              label="Elevation"
              icon={ArrowUpDown}
              active={layers.elevationLabels}
              hint="Display verified elevation meters on landmarks"
              onToggle={() => onToggleLayer("elevationLabels")}
            />
            <LayerToggle
              label="Mountain shading"
              icon={Contrast}
              active={layers.mountainShading && !is2DMode}
              availability={is2DMode ? "unavailable" : "ready"}
              hint="DEM hillshade relief across Zabarwan slopes"
              onToggle={() => onToggleLayer("mountainShading")}
            />
          </LayerGroup>

          {/* CITY */}
          <LayerGroup title="CITY" open={openGroups.city} onToggle={() => toggleGroup("city")}>
            <LayerToggle
              label="3D Buildings"
              icon={Building2}
              active={layers.buildings3d && !is2DMode}
              availability={is2DMode ? "unavailable" : "ready"}
              hint="OpenStreetMap 3D building extrusions"
              onToggle={() => onToggleLayer("buildings3d")}
            />
            <LayerToggle
              label="Landmarks"
              icon={MapPin}
              active={layers.landmarks3d}
              hint="Verified landmarks & procedural 3D architectural anchors"
              onToggle={() => onToggleLayer("landmarks3d")}
            />
            <LayerToggle
              label="Roads"
              icon={Route}
              active={layers.roads}
              hint="OpenStreetMap major road alignments"
              onToggle={() => onToggleLayer("roads")}
            />
            <LayerToggle
              label="Bridges"
              icon={GitCommitHorizontal}
              active={layers.bridges}
              availability={citySlug === "srinagar" ? "ready" : "unavailable"}
              hint="Historic & vehicular Jhelum River bridges"
              onToggle={() => onToggleLayer("bridges")}
            />
          </LayerGroup>

          {/* HYDROGRAPHY */}
          <LayerGroup
            title="HYDROGRAPHY"
            open={openGroups.hydrography}
            onToggle={() => toggleGroup("hydrography")}
          >
            <LayerToggle
              label="Lakes"
              icon={Waves}
              active={layers.lakes}
              availability={citySlug === "srinagar" ? "ready" : "unavailable"}
              hint="Dal Lake & Nigeen Lake basin polygons"
              onToggle={() => onToggleLayer("lakes")}
            />
            <LayerToggle
              label="Rivers"
              icon={Navigation}
              active={layers.rivers}
              availability={citySlug === "srinagar" ? "ready" : "unavailable"}
              hint="Jhelum River (Vyeth) alignment"
              onToggle={() => onToggleLayer("rivers")}
            />
            <LayerToggle
              label="Water bodies"
              icon={Droplets}
              active={layers.waterBodies}
              hint="Base cartographic water channels & wetlands"
              onToggle={() => onToggleLayer("waterBodies")}
            />
          </LayerGroup>

          {/* LIVE INTELLIGENCE */}
          <LayerGroup
            title="LIVE INTELLIGENCE"
            open={openGroups.intelligence}
            onToggle={() => toggleGroup("intelligence")}
          >
            <LayerToggle
              label="Traffic Flow"
              icon={Activity}
              active={layers.traffic}
              availability={trafficAvailability}
              hint={traffic.explanation}
              onToggle={() => onToggleLayer("traffic")}
            />
            <LayerToggle
              label="Traffic Incidents"
              icon={AlertTriangle}
              active={layers.trafficIncidents}
              availability={incidentAvailability}
              hint={
                layers.simulationMode
                  ? "Showing simulated sample incidents"
                  : "Live road incidents unavailable without TomTom/HERE feed"
              }
              onToggle={() => onToggleLayer("trafficIncidents")}
            />
            <LayerToggle
              label="Weather"
              icon={CloudSun}
              active={layers.weatherFx}
              availability={weatherAvailability}
              hint={`Open-Meteo: ${weather.current.conditionLabel}`}
              onToggle={() => onToggleLayer("weatherFx")}
            />
            <LayerToggle
              label="Rainfall"
              icon={CloudRain}
              active={layers.rainfall}
              availability={
                weatherSimActive
                  ? "simulated"
                  : weather.freshness === "unavailable"
                    ? "unavailable"
                    : "ready"
              }
              hint={`Live precipitation: ${weather.current.rainMm} mm`}
              onToggle={() => onToggleLayer("rainfall")}
            />
            <LayerToggle
              label="Cloud Coverage"
              icon={Cloud}
              active={layers.cloudCoverage}
              availability={weatherAvailability}
              hint={`Live cloud cover: ${weather.current.cloudCoverPercent}%`}
              onToggle={() => onToggleLayer("cloudCoverage")}
            />
          </LayerGroup>

          {/* DISCOVERY */}
          <LayerGroup
            title="DISCOVERY"
            open={openGroups.discovery}
            onToggle={() => toggleGroup("discovery")}
          >
            <LayerToggle
              label="Tourist Attractions"
              icon={Binoculars}
              active={layers.showAttractions}
              onToggle={() => onToggleLayer("showAttractions")}
            />
            <LayerToggle
              label={`Restaurants${restaurantsCount > 0 ? ` (${restaurantsCount})` : ""}`}
              icon={Utensils}
              active={layers.showRestaurants}
              availability={loadingDining ? "loading" : "ready"}
              hint="Curated dining & live OpenStreetMap Overpass cafes/restaurants"
              onToggle={() => onToggleLayer("showRestaurants")}
            />
            <LayerToggle
              label={`Hotels${hotelsCount > 0 ? ` (${hotelsCount})` : ""}`}
              icon={BedDouble}
              active={layers.showHotels}
              availability={loadingHotels ? "loading" : "ready"}
              hint="Live OpenStreetMap Overpass hotels & guest houses"
              onToggle={() => onToggleLayer("showHotels")}
            />
            <LayerToggle
              label="Markets"
              icon={Store}
              active={layers.showMarkets}
              onToggle={() => onToggleLayer("showMarkets")}
            />
            <LayerToggle
              label="Cultural Sites"
              icon={Landmark}
              active={layers.showCultural}
              onToggle={() => onToggleLayer("showCultural")}
            />
          </LayerGroup>

          {/* SIMULATION */}
          <LayerGroup
            title="SIMULATION"
            open={openGroups.simulation}
            onToggle={() => toggleGroup("simulation")}
          >
            <LayerToggle
              label="Day / Night"
              icon={SunMoon}
              active={layers.forceNight}
              hint="Override solar time to night illumination"
              onToggle={() => onToggleLayer("forceNight")}
            />
            <div className="rounded-[8px] border border-white/[0.06] bg-white/[0.02] p-2">
              <div className="mb-1.5 flex items-center justify-between text-[11px] text-slate-300">
                <span className="flex items-center gap-1.5">
                  <Sparkles className="h-3.5 w-3.5 text-[#FBBF24]" strokeWidth={1.65} />
                  <span>Weather Simulation</span>
                </span>
                {weatherSimActive && (
                  <span className="rounded bg-[#FBBF24]/15 px-1.5 py-0.5 font-mono text-[9px] text-[#FBBF24]">
                    SIM
                  </span>
                )}
              </div>
              <div className="grid grid-cols-5 gap-1">
                {(["off", "clear", "rain", "snow", "fog"] as WeatherSimulationCondition[]).map(
                  (cond) => (
                    <button
                      key={cond}
                      type="button"
                      onClick={() => onChangeWeatherSimulation(cond)}
                      className={cn(
                        "rounded-[6px] border py-1 text-[10px] font-medium capitalize transition-colors",
                        layers.weatherSimulation === cond
                          ? cond === "off"
                            ? "border-[#22D3EE]/45 bg-[#22D3EE]/12 text-[#22D3EE]"
                            : "border-[#FBBF24]/50 bg-[#FBBF24]/15 text-[#FBBF24]"
                          : "border-white/[0.06] bg-[#0B1220] text-slate-400 hover:text-slate-200"
                      )}
                    >
                      {cond}
                    </button>
                  )
                )}
              </div>
            </div>
            <LayerToggle
              label="Traffic Simulation"
              icon={FlaskConical}
              active={layers.simulationMode}
              availability={layers.simulationMode ? "simulated" : "ready"}
              hint="Sample road speeds & incidents (clearly marked simulated)"
              onToggle={() => onToggleLayer("simulationMode")}
            />
          </LayerGroup>

          {(layers.simulationMode || weatherSimActive) && (
            <div className="rounded-[8px] border border-[#FBBF24]/35 bg-[#FBBF24]/10 p-2 text-[10px] leading-relaxed text-amber-200">
              <strong className="font-semibold">SIMULATION ACTIVE:</strong>{" "}
              {layers.simulationMode && "Traffic overlays are illustrative samples. "}
              {weatherSimActive && `3D weather previewing "${layers.weatherSimulation}". `}
              Never presented as live telemetry.
            </div>
          )}

          {/* FLY TO LANDMARK */}
          <div className="border-t border-white/[0.08] pt-2.5">
            <div className="mb-1.5 flex items-center justify-between px-0.5">
              <span className="text-[10px] font-semibold uppercase tracking-[0.08em] text-slate-400">
                FLY TO LANDMARK
              </span>
              <span className="font-mono text-[9px] text-slate-500">{cityName}</span>
            </div>
            <div className="space-y-0.5">
              {featuredLandmarks.map((d) => {
                const selected = d.id === selectedDestinationId;
                const displayName = FEATURED_LABELS[d.slug] ?? d.name;
                return (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => onFlyToDestination(d)}
                    className={cn(
                      "gv-focus flex w-full items-center justify-between rounded-[7px] border px-2 py-1.5 text-left text-[11px] transition-all duration-150",
                      selected
                        ? "border-[#22D3EE]/45 bg-[#22D3EE]/12 font-medium text-[#22D3EE]"
                        : "border-transparent text-slate-300 hover:border-white/[0.06] hover:bg-white/[0.04] hover:text-white"
                    )}
                  >
                    <span className="truncate pr-2">{displayName}</span>
                    {layers.elevationLabels && d.elevationMeters > 0 && (
                      <span className="tabular-data shrink-0 font-mono text-[10px] text-slate-400">
                        {d.elevationMeters.toLocaleString()} m
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </GlassPanel>
    </motion.aside>
  );
}

function LayerGroup({
  title,
  open,
  onToggle,
  children,
}: {
  title: string;
  open: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-1">
      <button
        type="button"
        onClick={onToggle}
        className="flex w-full items-center justify-between px-0.5 py-0.5 text-left text-[10px] font-semibold uppercase tracking-[0.08em] text-slate-400 transition-colors hover:text-slate-200"
      >
        <span>{title}</span>
        <ChevronDown
          className={cn(
            "h-3 w-3 transition-transform duration-200",
            !open && "-rotate-90"
          )}
        />
      </button>
      {open && <div className="space-y-1">{children}</div>}
    </div>
  );
}
