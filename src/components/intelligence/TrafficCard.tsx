"use client";

import { useState } from "react";
import { AlertTriangle, CarFront, CloudLightning, Construction, Info, MapPin, Navigation, OctagonX, Route as RouteIcon } from "lucide-react";
import type { DestinationRecord, RoadCorridorFeature, RoadIncidentRecord, RouteResult, TrafficIntelligenceBundle, TrafficLevel } from "@/lib/types/geo";
import { DataFreshness } from "@/components/ui/DataFreshness";

const surface = "rounded-xl border border-white/10 bg-[#101826] p-3";
const labelClasses = "text-[11px] font-medium text-slate-400";
const actionClasses = "gv-focus rounded-lg border border-white/10 px-2.5 py-2 text-xs font-medium text-cyan-200 hover:bg-cyan-400/10";

const trafficLabels: Record<TrafficLevel, { label: string; color: string; pill: string; rank: number }> = {
  closed: { label: "Road Closed", color: "text-rose-300", pill: "border-rose-400/50 bg-rose-500/20 text-rose-200", rank: 6 },
  very_slow: { label: "Severe Jam (Standstill)", color: "text-rose-300", pill: "border-rose-400/50 bg-rose-500/20 text-rose-200", rank: 5 },
  severe: { label: "Severe Jam", color: "text-red-300", pill: "border-red-400/50 bg-red-500/20 text-red-200", rank: 4 },
  congested: { label: "Traffic Jam", color: "text-orange-300", pill: "border-orange-400/45 bg-orange-500/15 text-orange-200", rank: 3 },
  moderate: { label: "Busy / Slow", color: "text-yellow-300", pill: "border-yellow-400/40 bg-yellow-500/10 text-yellow-200", rank: 2 },
  smooth: { label: "Clear Road", color: "text-emerald-300", pill: "border-emerald-400/35 bg-emerald-500/10 text-emerald-200", rank: 1 },
  unknown: { label: "Unavailable", color: "text-slate-400", pill: "border-white/10 bg-white/[0.04] text-slate-400", rank: 0 },
};

const incidentTypes = {
  closure: { label: "Road closure", icon: OctagonX },
  construction: { label: "Roadwork", icon: Construction },
  restriction: { label: "Disruption", icon: AlertTriangle },
  accident: { label: "Accident", icon: CarFront },
  weather_hazard: { label: "Weather hazard", icon: CloudLightning },
};

function localTime(value?: string | null): string {
  if (!value || !Number.isFinite(Date.parse(value))) return "Unavailable";
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(new Date(value));
}

export function RoadDetail({ road, mounted = true }: { road: RoadCorridorFeature; mounted?: boolean }) {
  const level = trafficLabels[road.trafficLevel];
  return (
    <section className={surface} aria-label="Road traffic details">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className={`mb-1 text-xs font-semibold ${level.color}`}>{level.label}</p>
          <h2 className="text-sm font-semibold text-slate-100">{road.name}</h2>
        </div>
        <DataFreshness status={road.freshness} compact />
      </div>
      <dl className="grid grid-cols-2 gap-2 text-xs">
        <div><dt className={labelClasses}>Current speed</dt><dd>{road.currentSpeedKmh != null ? `${road.currentSpeedKmh} km/h` : "Unavailable"}</dd></div>
        <div><dt className={labelClasses}>Free-flow speed</dt><dd>{road.freeFlowSpeedKmh != null ? `${road.freeFlowSpeedKmh} km/h` : "Unavailable"}</dd></div>
        <div><dt className={labelClasses}>Estimated delay</dt><dd>{road.delayMinutes != null ? `${road.delayMinutes} min` : "Unavailable"}</dd></div>
        <div><dt className={labelClasses}>Road status</dt><dd>{road.isClosed === true || road.trafficLevel === "closed" ? "Closed" : road.isClosed === false ? "Open" : "Unavailable"}</dd></div>
        {road.confidence != null && <div><dt className={labelClasses}>Confidence</dt><dd>{Math.round(road.confidence * 100)}%</dd></div>}
        <div><dt className={labelClasses}>Retrieved</dt><dd>{mounted ? localTime(road.observedAt) : "—"}</dd></div>
        {road.providerUpdatedAt && <div><dt className={labelClasses}>Provider update</dt><dd>{mounted ? localTime(road.providerUpdatedAt) : "—"}</dd></div>}
      </dl>
      <p className="mt-3 text-xs leading-relaxed text-slate-400">{road.source}</p>
    </section>
  );
}

export function IncidentDetail({ incident, mounted = true, onPlanRoute }: {
  incident: RoadIncidentRecord;
  mounted?: boolean;
  onPlanRoute?: () => void;
}) {
  const { label, icon: Icon } = incidentTypes[incident.type];
  return (
    <section className={surface} aria-label="Incident details">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-300"><Icon className="size-4" aria-hidden="true" />{label}</span>
        <DataFreshness status={incident.freshness} compact />
      </div>
      <h2 className="text-sm font-semibold">{incident.title}</h2>
      {incident.description !== incident.title && <p className="mt-1 text-xs leading-relaxed text-slate-300">{incident.description}</p>}
      <dl className="mt-3 grid grid-cols-2 gap-2 text-xs">
        <div><dt className={labelClasses}>Affected road</dt><dd>{incident.roadName}</dd></div>
        <div><dt className={labelClasses}>Severity</dt><dd className="capitalize">{incident.severity}</dd></div>
        <div><dt className={labelClasses}>Provider report time</dt><dd>{mounted ? localTime(incident.reportedAt) : "—"}</dd></div>
        {incident.validFrom && <div><dt className={labelClasses}>Valid from</dt><dd>{mounted ? localTime(incident.validFrom) : "—"}</dd></div>}
        <div><dt className={labelClasses}>Expected end</dt><dd>{mounted ? localTime(incident.validUntil) : "—"}</dd></div>
        {incident.updatedAt && <div><dt className={labelClasses}>Provider update</dt><dd>{mounted ? localTime(incident.updatedAt) : "—"}</dd></div>}
        {incident.fetchedAt && <div><dt className={labelClasses}>Retrieved</dt><dd>{mounted ? localTime(incident.fetchedAt) : "—"}</dd></div>}
      </dl>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
        {incident.sourceUrl
          ? <a href={incident.sourceUrl} className="gv-focus underline hover:text-cyan-300" rel="noreferrer" target="_blank">{incident.source}</a>
          : <span>{incident.source}</span>}
        {onPlanRoute && <button type="button" className={actionClasses} onClick={onPlanRoute}>Compare routes</button>}
      </div>
    </section>
  );
}

export function IncidentBrowser({ traffic, mounted, onFlyToIncident, onPlanRoute }: {
  traffic: TrafficIntelligenceBundle;
  mounted: boolean;
  onFlyToIncident?: (incident: RoadIncidentRecord) => void;
  onPlanRoute?: () => void;
}) {
  const [type, setType] = useState("");
  const [severity, setSeverity] = useState("");
  const [freshness, setFreshness] = useState("");
  const visible = traffic.incidents.filter((incident) =>
    (!type || incident.type === type) && (!severity || incident.severity === severity) && (!freshness || incident.freshness === freshness)
  );
  const selectStyle = "gv-focus min-w-0 w-full rounded-lg border border-white/10 bg-[#080D16] px-2 py-2 text-xs text-slate-200";
  return (
    <section className="min-w-0 space-y-3" aria-label="Incident discovery">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">Reported incidents</h2>
        {traffic.incidentSource && <p className="text-xs text-slate-400">{traffic.incidentSource}</p>}
      </div>
      {traffic.incidents.length > 0 ? (
        <div className="grid grid-cols-3 gap-1.5">
          <select aria-label="Incident type" className={selectStyle} value={type} onChange={(event) => setType(event.target.value)}>
            <option value="">All types</option>
            {Object.entries(incidentTypes).map(([id, info]) => <option key={id} value={id}>{info.label}</option>)}
          </select>
          <select aria-label="Incident severity" className={selectStyle} value={severity} onChange={(event) => setSeverity(event.target.value)}>
            <option value="">Any severity</option>
            {["high", "medium", "low"].map((id) => <option key={id} value={id}>{id}</option>)}
          </select>
          <select aria-label="Incident freshness" className={selectStyle} value={freshness} onChange={(event) => setFreshness(event.target.value)}>
            <option value="">Any freshness</option>
            {[...new Set(traffic.incidents.map((incident) => incident.freshness))].map((id) => <option key={id} value={id}>{id}</option>)}
          </select>
        </div>
      ) : null}
      {visible.length ? visible.map((incident) => (
        <div key={incident.id}>
          <IncidentDetail incident={incident} mounted={mounted} onPlanRoute={onPlanRoute} />
          {onFlyToIncident && (
            <button type="button" className={`${actionClasses} mt-1 inline-flex items-center gap-1`} onClick={() => onFlyToIncident(incident)}>
              <MapPin className="size-3.5" aria-hidden="true" /> Show on map
            </button>
          )}
        </div>
      )) : (
        <p className={`${surface} text-xs leading-relaxed text-slate-300`}>
          {traffic.incidents.length ? "No reports match these filters."
            : traffic.incidentCoverage === "empty_response" ? "The provider returned no current incident reports for this area. Local conditions may differ."
              : traffic.incidentCoverage === "simulated" ? "No sample incidents for this location."
                : "Incident coverage is unavailable for this area."}
        </p>
      )}
    </section>
  );
}

interface TrafficCardProps {
  traffic: TrafficIntelligenceBundle;
  destinations?: DestinationRecord[];
  activeRoute?: RouteResult | null;
  selectedRoad?: RoadCorridorFeature | null;
  selectedIncident?: RoadIncidentRecord | null;
  jamOnly?: boolean;
  simulationMode?: boolean;
  mounted: boolean;
  onComputeRoute?: (originSlug: string, destSlug: string) => Promise<void>;
  onClearRoute?: () => void;
  onFlyToCorridor?: (corridor: RoadCorridorFeature) => void;
  onFlyToIncident?: (incident: RoadIncidentRecord) => void;
  onToggleJamOnly?: () => void;
  onToggleSimulation?: () => void;
  onClearSelection?: () => void;
  onPlanRoute?: () => void;
}

export function TrafficCard({
  traffic,
  selectedRoad,
  selectedIncident,
  jamOnly = false,
  simulationMode = false,
  mounted,
  onFlyToCorridor,
  onFlyToIncident,
  onToggleJamOnly,
  onToggleSimulation,
  onClearSelection,
  onPlanRoute,
}: TrafficCardProps) {
  const jammedCount = traffic.corridors.filter((c) =>
    ["congested", "severe", "very_slow", "closed"].includes(c.trafficLevel)
  ).length;
  const moderateCount = traffic.corridors.filter((c) => c.trafficLevel === "moderate").length;
  const smoothCount = traffic.corridors.filter((c) => c.trafficLevel === "smooth").length;

  const orderedCorridors = [...traffic.corridors]
    .filter((c) => !jamOnly || ["moderate", "congested", "severe", "very_slow", "closed"].includes(c.trafficLevel))
    .sort((a, b) => {
      const rankDiff = trafficLabels[b.trafficLevel].rank - trafficLabels[a.trafficLevel].rank;
      if (rankDiff !== 0) return rankDiff;
      return (b.delayMinutes ?? 0) - (a.delayMinutes ?? 0);
    });

  return (
    <section className={surface} aria-label="Traffic and congestion intelligence">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-sm font-semibold">
          <Navigation className="size-4 text-cyan-300" aria-hidden="true" />
          Traffic &amp; Jams
        </h2>
        <DataFreshness status={traffic.freshness} timestamp={mounted ? traffic.fetchedAt : null} source={traffic.provider} compact />
      </div>

      {/* Live Jam Summary Counts */}
      <div className="mb-2.5 grid grid-cols-4 gap-1 text-center font-mono text-[10px]">
        <div className="rounded-lg border border-rose-400/25 bg-rose-500/10 px-1.5 py-1">
          <div className="font-bold tabular-nums text-rose-200">{jammedCount}</div>
          <div className="text-[9px] text-rose-300/80">Traffic Jam</div>
        </div>
        <div className="rounded-lg border border-yellow-400/25 bg-yellow-500/10 px-1.5 py-1">
          <div className="font-bold tabular-nums text-yellow-200">{moderateCount}</div>
          <div className="text-[9px] text-yellow-300/80">Slow</div>
        </div>
        <div className="rounded-lg border border-emerald-400/25 bg-emerald-500/10 px-1.5 py-1">
          <div className="font-bold tabular-nums text-emerald-200">{smoothCount}</div>
          <div className="text-[9px] text-emerald-300/80">Clear</div>
        </div>
        <div className="rounded-lg border border-amber-400/25 bg-amber-500/10 px-1.5 py-1">
          <div className="font-bold tabular-nums text-amber-200">{traffic.incidents.length}</div>
          <div className="text-[9px] text-amber-300/80">Incidents</div>
        </div>
      </div>

      <p className="mb-2.5 flex items-start gap-1.5 text-xs leading-relaxed text-slate-300">
        <Info className="mt-0.5 size-3.5 shrink-0 text-cyan-300" aria-hidden="true" />
        <span>{traffic.explanation}</span>
      </p>

      {/* Quick Jam Controls */}
      <div className="mb-2.5 flex flex-wrap items-center gap-1.5">
        {onToggleJamOnly && (
          <button
            type="button"
            onClick={onToggleJamOnly}
            aria-pressed={jamOnly}
            className={`gv-focus rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
              jamOnly
                ? "border-rose-400/50 bg-rose-500/15 text-rose-100"
                : "border-white/10 bg-[#0B1220] text-slate-300 hover:text-white"
            }`}
          >
            {jamOnly ? "Showing Jams Only" : "Spotlight Jams Only"}
          </button>
        )}
        {onToggleSimulation && (
          <button
            type="button"
            onClick={onToggleSimulation}
            aria-pressed={simulationMode}
            className={`gv-focus rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
              simulationMode
                ? "border-amber-400/60 bg-amber-500/15 text-amber-100"
                : "border-cyan-400/30 bg-cyan-400/10 text-cyan-200 hover:bg-cyan-400/20"
            }`}
          >
            {simulationMode ? "Exit Demo Jam Mode" : "Preview Demo Jams"}
          </button>
        )}
      </div>

      {selectedRoad && (
        <div className="mb-2.5 space-y-1">
          <div className="flex items-center justify-between text-[11px] text-cyan-200">
            <span className="font-semibold">Selected Corridor on Map</span>
            {onClearSelection && (
              <button type="button" onClick={onClearSelection} className="gv-focus text-[10px] text-slate-400 hover:text-white">
                Dismiss
              </button>
            )}
          </div>
          <RoadDetail road={selectedRoad} mounted={mounted} />
        </div>
      )}

      {selectedIncident && (
        <div className="mb-2.5 space-y-1">
          <div className="flex items-center justify-between text-[11px] text-amber-200">
            <span className="font-semibold">Selected Map Incident</span>
            {onClearSelection && (
              <button type="button" onClick={onClearSelection} className="gv-focus text-[10px] text-slate-400 hover:text-white">
                Dismiss
              </button>
            )}
          </div>
          <IncidentDetail incident={selectedIncident} mounted={mounted} onPlanRoute={onPlanRoute} />
        </div>
      )}

      <div className="gv-scroll max-h-56 space-y-1.5 overflow-y-auto">
        {orderedCorridors.length > 0 ? (
          orderedCorridors.map((road) => {
            const meta = trafficLabels[road.trafficLevel];
            const ratioPct =
              road.currentSpeedKmh != null && road.freeFlowSpeedKmh && road.freeFlowSpeedKmh > 0
                ? Math.min(100, Math.max(6, Math.round((road.currentSpeedKmh / road.freeFlowSpeedKmh) * 100)))
                : null;
            return (
              <button
                key={road.id}
                type="button"
                className={`${actionClasses} flex w-full flex-col gap-1 text-left ${
                  selectedRoad?.id === road.id ? "border-cyan-400/60 bg-cyan-400/10" : ""
                }`}
                disabled={!onFlyToCorridor}
                onClick={() => onFlyToCorridor?.(road)}
              >
                <div className="flex w-full items-center justify-between gap-2">
                  <span className="min-w-0 truncate font-medium text-slate-100">{road.name}</span>
                  <span className={`shrink-0 rounded-full border px-1.5 py-0.5 text-[10px] font-semibold ${meta.pill}`}>
                    {meta.label}
                  </span>
                </div>
                <div className="flex w-full items-center justify-between gap-2 font-mono text-[10px] text-slate-400">
                  <span className={`tabular-nums ${meta.color}`}>
                    {road.currentSpeedKmh != null
                      ? `${road.currentSpeedKmh}${road.freeFlowSpeedKmh ? ` / ${road.freeFlowSpeedKmh}` : ""} km/h`
                      : "Speed unavailable"}
                  </span>
                  {road.delayMinutes != null && road.delayMinutes > 0 && (
                    <span className="text-rose-300 tabular-nums">+{road.delayMinutes} min delay</span>
                  )}
                </div>
                {ratioPct !== null && (
                  <div className="h-1 w-full overflow-hidden rounded-full bg-white/[0.06]">
                    <div
                      className={`h-full rounded-full ${
                        ratioPct < 30
                          ? "bg-rose-500"
                          : ratioPct < 50
                            ? "bg-orange-400"
                            : ratioPct < 78
                              ? "bg-yellow-400"
                              : "bg-emerald-400"
                      }`}
                      style={{ width: `${ratioPct}%` }}
                    />
                  </div>
                )}
              </button>
            );
          })
        ) : (
          <p className="rounded-lg border border-white/[0.07] bg-[#0B1220] px-2.5 py-2 text-xs text-slate-400">
            {jamOnly
              ? "No moderate or jammed roads reported right now. Toggle All Roads or Preview Demo Jams to inspect sample congestion."
              : "No road corridors returned yet for this area."}
          </p>
        )}
      </div>

      <div className="mt-3">
        <IncidentBrowser
          traffic={traffic}
          mounted={mounted}
          onFlyToIncident={onFlyToIncident}
          onPlanRoute={onPlanRoute}
        />
      </div>

      {onPlanRoute && (
        <button type="button" className={`${actionClasses} mt-3 inline-flex items-center gap-1.5`} onClick={onPlanRoute}>
          <RouteIcon className="size-3.5" aria-hidden="true" /> Plan a route
        </button>
      )}
    </section>
  );
}
