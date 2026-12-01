"use client";

import { Activity, Radio, AlertCircle } from "lucide-react";
import type { CityIntelligenceBundle } from "@/lib/providers/orchestrator";
import { formatRelativeFreshness } from "@/lib/utils";
import { DataFreshness } from "@/components/ui/DataFreshness";

interface CityStatusProps {
  bundle: CityIntelligenceBundle;
  tempUnit: "C" | "F";
  mounted: boolean;
}

export function CityStatus({ bundle, tempUnit, mounted }: CityStatusProps) {
  const { weather, traffic, events, advisories, providerHealth } = bundle;
  const healthyProviders = providerHealth.filter((p) => p.status === "healthy");

  const tempStr = Number.isFinite(weather.current.temperatureC)
    ? tempUnit === "F"
      ? `${Math.round((weather.current.temperatureC! * 9) / 5 + 32)}°F`
      : `${Math.round(weather.current.temperatureC! * 10) / 10}°C`
    : "Unavailable";

  return (
    <section className="rounded-[10px] border border-white/[0.07] bg-[#0B1220]/75 p-3">
      <div className="mb-2 flex items-center justify-between">
        <span className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-slate-300">
          <Activity className="h-3.5 w-3.5 text-[#34D399]" strokeWidth={1.75} />
          Live City Status
        </span>
        <DataFreshness
          status={weather.freshness}
          timestamp={mounted ? bundle.generatedAt : null}
          compact
        />
      </div>

      <div className="grid grid-cols-2 gap-1.5 text-[11px]">
        <div className="rounded-[8px] border border-white/[0.05] bg-[#111827]/70 p-2">
          <div className="text-[10px] text-slate-400">Weather</div>
          <div className="tabular-data mt-0.5 font-medium text-white">
            {tempStr} · {weather.current.conditionLabel}
          </div>
        </div>

        <div className="rounded-[8px] border border-white/[0.05] bg-[#111827]/70 p-2">
          <div className="text-[10px] text-slate-400">Traffic Coverage</div>
          <div className="mt-0.5 flex items-center gap-1.5 font-medium">
            <span
              className={
                traffic.coverageStatus === "live"
                  ? "text-[#34D399]"
                  : traffic.coverageStatus === "simulated"
                    ? "text-[#FBBF24]"
                    : "text-slate-300"
              }
            >
              {traffic.coverageStatus === "unavailable"
                ? "Unavailable"
                : traffic.coverageStatus === "simulated"
                  ? "Simulated"
                  : traffic.coverageStatus === "partial"
                    ? "Partial Live"
                    : "Live Flow"}
            </span>
          </div>
        </div>

        <div className="rounded-[8px] border border-white/[0.05] bg-[#111827]/70 p-2">
          <div className="text-[10px] text-slate-400">Incidents &amp; Notices</div>
          <div className="tabular-data mt-0.5 flex items-center gap-1 font-medium text-slate-100">
            {traffic.incidents.length > 0 && (
              <AlertCircle className="h-3 w-3 text-[#F87171]" />
            )}
            <span>
              {traffic.incidents.length} incidents · {advisories.length + events.length} civic
            </span>
          </div>
        </div>

        <div className="rounded-[8px] border border-white/[0.05] bg-[#111827]/70 p-2">
          <div className="text-[10px] text-slate-400">Last Update</div>
          <div className="tabular-data mt-0.5 font-mono text-[11px] text-[#22D3EE]">
            {mounted ? formatRelativeFreshness(bundle.generatedAt) : "Synced"}
          </div>
        </div>
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-1 text-[10px] text-slate-400">
        <Radio className="h-3 w-3 text-[#22D3EE]" />
        <span>Sources ({healthyProviders.length}/{providerHealth.length}):</span>
        {healthyProviders.slice(0, 4).map((p) => (
          <span
            key={p.id}
            className="rounded border border-white/[0.07] bg-white/[0.03] px-1.5 py-0.5 font-mono text-[9px] text-slate-300"
          >
            {p.id}
          </span>
        ))}
      </div>
    </section>
  );
}
