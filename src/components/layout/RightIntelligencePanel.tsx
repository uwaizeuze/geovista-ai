"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { motion, useReducedMotion } from "motion/react";
import {
  RefreshCw,
  PanelRightClose,
  PanelRightOpen,
  Calendar,
  AlertTriangle,
  ExternalLink,
  LocateFixed,
} from "lucide-react";
import type { CityIntelligenceBundle } from "@/lib/providers/orchestrator";
import type { DestinationRecord, OsmPoiRecord, RoadCorridorFeature, RoadIncidentRecord, RouteResult } from "@/lib/types/geo";
import { cn, formatLocalTime } from "@/lib/utils";
import { DataFreshness } from "@/components/ui/DataFreshness";
import { GlassPanel } from "@/components/ui/GlassPanel";
import { CityStatus } from "@/components/intelligence/CityStatus";
import { WeatherCard } from "@/components/intelligence/WeatherCard";
import { TrafficCard } from "@/components/intelligence/TrafficCard";
import { LocalDiscovery } from "@/components/intelligence/LocalDiscovery";

const emptySubscribe = () => () => {};

export type IntelTab = "all" | "weather" | "traffic" | "discover";

interface RightIntelligencePanelProps {
  bundle: CityIntelligenceBundle;
  osmPois: OsmPoiRecord[];
  activeRoute: RouteResult | null;
  selectedRoad?: RoadCorridorFeature | null;
  selectedIncident?: RoadIncidentRecord | null;
  jamOnly?: boolean;
  simulationMode?: boolean;
  loading: boolean;
  tempUnit: "C" | "F";
  collapsed: boolean;
  activeTab?: IntelTab;
  onTabChange?: (tab: IntelTab) => void;
  onToggleCollapsed: () => void;
  onRefresh: () => void;
  onSyncViewportArea?: () => void;
  onSelectDestination: (dest: DestinationRecord) => void;
  onSelectOsmPoi?: (poi: OsmPoiRecord) => void;
  onComputeRoute: (originSlug: string, destSlug: string) => Promise<void>;
  onClearRoute: () => void;
  onPlanRoute?: () => void;
  onFlyToCorridor?: (corridor: RoadCorridorFeature) => void;
  onFlyToIncident?: (incident: RoadIncidentRecord) => void;
  onToggleJamOnly?: () => void;
  onToggleSimulation?: () => void;
  onClearTrafficSelection?: () => void;
}

export function RightIntelligencePanel({
  bundle,
  osmPois,
  activeRoute,
  selectedRoad,
  selectedIncident,
  jamOnly = false,
  simulationMode = false,
  loading,
  tempUnit,
  collapsed,
  activeTab: controlledTab,
  onTabChange,
  onToggleCollapsed,
  onRefresh,
  onSyncViewportArea,
  onSelectDestination,
  onSelectOsmPoi,
  onComputeRoute,
  onClearRoute,
  onPlanRoute,
  onFlyToCorridor,
  onFlyToIncident,
  onToggleJamOnly,
  onToggleSimulation,
  onClearTrafficSelection,
}: RightIntelligencePanelProps) {
  const [uncontrolledTab, setUncontrolledTab] = useState<IntelTab>("all");
  const activeTab = controlledTab ?? uncontrolledTab;
  const setActiveTab = (next: IntelTab) => {
    setUncontrolledTab(next);
    onTabChange?.(next);
  };
  const [, setClockTick] = useState(0);
  const reducedMotion = useReducedMotion();

  const mounted = useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );

  useEffect(() => {
    const t = setInterval(() => setClockTick((n) => n + 1), 15000);
    return () => clearInterval(t);
  }, []);

  const localClock = mounted ? formatLocalTime(bundle.city.timezone) : "--:--";
  const tempBadge = Number.isFinite(bundle.weather.current.temperatureC)
    ? tempUnit === "F"
      ? `${Math.round((bundle.weather.current.temperatureC! * 9) / 5 + 32)}°F`
      : `${Math.round(bundle.weather.current.temperatureC! * 10) / 10}°C`
    : null;

  if (collapsed) {
    return (
      <div className="pointer-events-auto fixed right-3 top-[116px] z-20 hidden sm:right-4 md:block lg:top-[68px]">
        <button
          type="button"
          onClick={onToggleCollapsed}
          aria-label="Open city intelligence panel"
          className="gv-glass gv-focus flex items-center gap-2 rounded-[10px] px-3 py-2 text-[11px] font-medium tracking-wide text-slate-100 transition-colors hover:border-[#22D3EE]/45"
        >
          <PanelRightOpen className="h-3.5 w-3.5 text-[#22D3EE]" strokeWidth={1.75} />
          <span className="uppercase">{bundle.city.name} Intelligence</span>
          {tempBadge && (
            <span className="tabular-data rounded-full bg-[#22D3EE]/15 px-1.5 py-0.5 font-mono text-[10px] text-[#22D3EE]">
              {tempBadge}
            </span>
          )}
        </button>
      </div>
    );
  }

  return (
    <motion.aside
      initial={reducedMotion ? false : { opacity: 0, x: 14 }}
      animate={{ opacity: 1, x: 0 }}
      transition={{ duration: reducedMotion ? 0 : 0.2, ease: [0.22, 1, 0.36, 1] }}
      aria-label={`${bundle.city.name} intelligence dashboard`}
      onPointerDown={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      className="pointer-events-auto fixed bottom-[66px] left-3 right-3 z-30 flex max-h-[64dvh] flex-col md:bottom-auto md:left-auto md:right-4 md:top-[108px] md:z-20 md:max-h-[calc(100dvh-188px)] md:w-[356px] lg:top-[68px] lg:max-h-[calc(100dvh-168px)] lg:w-[368px]"
    >
      <GlassPanel className="flex max-h-full flex-col overflow-hidden">
        {/* Mobile sheet drag handle */}
        <div className="flex justify-center pt-1.5 md:hidden">
          <span className="h-1 w-9 rounded-full bg-white/15" />
        </div>
        {/* Panel Header */}
        <div className="flex items-start justify-between gap-2 border-b border-white/[0.08] px-3.5 py-2.5">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="truncate text-[11px] font-semibold uppercase tracking-[0.08em] text-white">
                {bundle.city.name} INTELLIGENCE
              </h2>
              <DataFreshness
                status={bundle.weather.freshness}
                timestamp={mounted ? bundle.generatedAt : null}
                compact
              />
            </div>
            <div className="tabular-data mt-0.5 font-mono text-[10px] text-slate-400">
              {localClock}
              {bundle.city.elevationMeters > 0 && ` · ${bundle.city.elevationMeters} m ASL`}
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {onSyncViewportArea && (
              <button
                type="button"
                onClick={onSyncViewportArea}
                disabled={loading}
                title="Sync Intelligence to current 3D map area"
                aria-label="Sync intelligence to current map area"
                className="gv-focus rounded-[6px] p-1 text-slate-400 transition-colors hover:bg-white/[0.06] hover:text-[#22D3EE] disabled:opacity-50"
              >
                <LocateFixed className="h-3.5 w-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={onRefresh}
              disabled={loading}
              aria-label="Refresh city telemetry"
              className="gv-focus rounded-[6px] p-1 text-slate-400 transition-colors hover:bg-white/[0.06] hover:text-white disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin text-[#22D3EE]" : ""}`} />
            </button>
            <button
              type="button"
              onClick={onToggleCollapsed}
              aria-label="Collapse intelligence panel"
              className="gv-focus rounded-[6px] p-1 text-slate-400 transition-colors hover:bg-white/[0.06] hover:text-white"
            >
              <PanelRightClose className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* Focused Filter Tabs */}
        <div className="flex gap-1 border-b border-white/[0.07] bg-[#0B1220]/60 px-3 py-1.5">
          {(
            [
              { id: "all", label: "All" },
              { id: "weather", label: "Weather" },
              { id: "traffic", label: "Traffic" },
              { id: "discover", label: "Discover" },
            ] as Array<{ id: IntelTab; label: string }>
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setActiveTab(t.id)}
              className={cn(
                "flex-1 rounded-[6px] py-1 text-[11px] font-medium transition-colors",
                activeTab === t.id
                  ? "border border-[#22D3EE]/40 bg-[#22D3EE]/12 text-[#22D3EE]"
                  : "border border-transparent text-slate-400 hover:text-slate-100"
              )}
            >
              {t.label}
            </button>
          ))}
        </div>

        {/* Scrollable Intelligence Sections */}
        <div className="gv-scroll flex-1 space-y-2.5 overflow-y-auto p-3 text-xs">
          {activeTab === "all" && (
            <CityStatus bundle={bundle} tempUnit={tempUnit} mounted={mounted} />
          )}

          {(activeTab === "all" || activeTab === "weather") && (
            <WeatherCard weather={bundle.weather} tempUnit={tempUnit} mounted={mounted} />
          )}

          {(activeTab === "all" || activeTab === "traffic") && (
            <TrafficCard
              traffic={bundle.traffic}
              destinations={bundle.destinations}
              activeRoute={activeRoute}
              selectedRoad={selectedRoad}
              selectedIncident={selectedIncident}
              jamOnly={jamOnly}
              simulationMode={simulationMode}
              mounted={mounted}
              onComputeRoute={onComputeRoute}
              onClearRoute={onClearRoute}
              onPlanRoute={onPlanRoute}
              onFlyToCorridor={onFlyToCorridor}
              onFlyToIncident={onFlyToIncident}
              onToggleJamOnly={onToggleJamOnly}
              onToggleSimulation={onToggleSimulation}
              onClearSelection={onClearTrafficSelection}
            />
          )}

          {(activeTab === "all" || activeTab === "discover") && (
            <LocalDiscovery
              center={bundle.areaContext?.center ?? bundle.city.center}
              timeZone={bundle.weather.timezone}
              destinations={bundle.destinations}
              osmPois={osmPois}
              onSelectDestination={onSelectDestination}
              onSelectOsmPoi={onSelectOsmPoi}
            />
          )}

          {/* Civic Events & Verified Public Advisories */}
          {activeTab === "all" && (bundle.events.length > 0 || bundle.advisories.length > 0) && (
            <section className="rounded-[10px] border border-white/[0.07] bg-[#0B1220]/75 p-3">
              <div className="mb-2 flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-slate-300">
                  <Calendar className="h-3.5 w-3.5 text-[#34D399]" strokeWidth={1.75} />
                  Verified Civic &amp; Seasonal Notices
                </span>
                <span className="tabular-data font-mono text-[10px] text-slate-400">
                  {bundle.events.length + bundle.advisories.length}
                </span>
              </div>

              <div className="space-y-1.5">
                {bundle.events.slice(0, 3).map((evt) => (
                  <div
                    key={evt.id}
                    className="rounded-[8px] border border-[#34D399]/25 bg-[#34D399]/[0.06] p-2 text-[11px]"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-emerald-100">{evt.title}</span>
                      <span className="shrink-0 rounded bg-[#34D399]/15 px-1.5 py-0.5 font-mono text-[9px] uppercase text-[#34D399]">
                        {evt.status.replaceAll("_", " ")}
                      </span>
                    </div>
                    <p className="mt-0.5 text-[10px] text-slate-300">{evt.description}</p>
                    <a
                      href={evt.sourceUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => e.stopPropagation()}
                      className="mt-1 inline-flex items-center gap-1 text-[10px] text-[#22D3EE] hover:underline"
                    >
                      {evt.source} <ExternalLink className="h-2.5 w-2.5" />
                    </a>
                  </div>
                ))}

                {bundle.advisories.slice(0, 3).map((adv) => (
                  <div
                    key={adv.id}
                    className="rounded-[8px] border border-[#FBBF24]/25 bg-[#FBBF24]/[0.06] p-2 text-[11px]"
                  >
                    <div className="flex items-center gap-1.5 font-medium text-amber-200">
                      <AlertTriangle className="h-3 w-3 shrink-0 text-[#FBBF24]" />
                      <span>{adv.title}</span>
                    </div>
                    <p className="mt-0.5 text-[10px] text-slate-300">{adv.summary}</p>
                    <a
                      href={adv.sourceUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => e.stopPropagation()}
                      className="mt-1 inline-flex items-center gap-1 text-[10px] text-[#FBBF24] hover:underline"
                    >
                      {adv.source} <ExternalLink className="h-2.5 w-2.5" />
                    </a>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      </GlassPanel>
    </motion.aside>
  );
}
