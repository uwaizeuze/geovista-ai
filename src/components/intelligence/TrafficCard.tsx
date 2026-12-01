"use client";

import { useState } from "react";
import { AlertTriangle, CarFront, CloudLightning, Construction, Info, MapPin, Navigation, OctagonX, Route as RouteIcon } from "lucide-react";
import type { DestinationRecord, RoadCorridorFeature, RoadIncidentRecord, RouteResult, TrafficIntelligenceBundle, TrafficLevel } from "@/lib/types/geo";
import { DataFreshness } from "@/components/ui/DataFreshness";

const surface = "rounded-xl border border-white/10 bg-[#101826] p-3";
const labelClasses = "text-[11px] font-medium text-slate-400";
const actionClasses = "gv-focus rounded-lg border border-white/10 px-2.5 py-2 text-xs font-medium text-cyan-200 hover:bg-cyan-400/10";

const trafficLabels: Record<TrafficLevel, { label: string; color: string }> = {
  smooth: { label: "Free flow", color: "text-emerald-300" },
  moderate: { label: "Moderate", color: "text-yellow-300" },
  congested: { label: "Heavy", color: "text-amber-400" },
  severe: { label: "Severe", color: "text-red-400" },
  very_slow: { label: "Extremely slow", color: "text-rose-300" },
  closed: { label: "Closed", color: "text-rose-300" },
  unknown: { label: "Unavailable", color: "text-slate-400" },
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
  mounted: boolean;
  onComputeRoute?: (originSlug: string, destSlug: string) => Promise<void>;
  onClearRoute?: () => void;
  onFlyToCorridor?: (corridor: RoadCorridorFeature) => void;
  onPlanRoute?: () => void;
}

export function TrafficCard({ traffic, mounted, onFlyToCorridor, onPlanRoute }: TrafficCardProps) {
  return (
    <section className={surface}>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-sm font-semibold"><Navigation className="size-4 text-cyan-300" aria-hidden="true" /> Traffic</h2>
        <DataFreshness status={traffic.freshness} timestamp={mounted ? traffic.fetchedAt : null} source={traffic.provider} compact />
      </div>
      <p className="mb-3 flex items-start gap-1.5 text-xs leading-relaxed text-slate-300">
        <Info className="mt-0.5 size-3.5 shrink-0 text-cyan-300" aria-hidden="true" />{traffic.explanation}
      </p>
      <div className="gv-scroll max-h-52 space-y-1 overflow-y-auto">
        {traffic.corridors.map((road) => (
          <button key={road.id} type="button" className={`${actionClasses} flex w-full items-center justify-between gap-2 text-left`}
            disabled={!onFlyToCorridor} onClick={() => onFlyToCorridor?.(road)}>
            <span className="min-w-0 break-words text-slate-200">{road.name}</span>
            <span className={`shrink-0 tabular-nums ${trafficLabels[road.trafficLevel].color}`}>
              {road.currentSpeedKmh != null ? `${road.currentSpeedKmh} km/h` : trafficLabels[road.trafficLevel].label}
            </span>
          </button>
        ))}
      </div>
      {onPlanRoute && <button type="button" className={`${actionClasses} mt-3 inline-flex items-center gap-1.5`} onClick={onPlanRoute}><RouteIcon className="size-3.5" aria-hidden="true" /> Plan a route</button>}
    </section>
  );
}
