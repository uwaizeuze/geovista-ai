"use client";

import type { DataFreshnessStatus, DataProvenance } from "@/lib/types/geo";
import { cn, formatRelativeFreshness } from "@/lib/utils";

const FRESHNESS_STYLE: Record<DataFreshnessStatus, { wrap: string; dot: string; text: string }> = {
  live: {
    wrap: "border-[#34D399]/30 bg-[#34D399]/10 text-[#34D399]",
    dot: "bg-[#34D399]",
    text: "LIVE",
  },
  recent: {
    wrap: "border-[#34D399]/25 bg-[#34D399]/8 text-[#34D399]",
    dot: "bg-[#34D399]",
    text: "RECENT",
  },
  cached: {
    wrap: "border-[#38BDF8]/30 bg-[#38BDF8]/10 text-[#38BDF8]",
    dot: "bg-[#38BDF8]",
    text: "CACHED",
  },
  delayed: {
    wrap: "border-[#FBBF24]/35 bg-[#FBBF24]/10 text-[#FBBF24]",
    dot: "bg-[#FBBF24]",
    text: "DELAYED",
  },
  simulated: {
    wrap: "border-[#FBBF24]/40 bg-[#FBBF24]/15 text-[#FBBF24]",
    dot: "bg-[#FBBF24]",
    text: "SIMULATED",
  },
  unavailable: {
    wrap: "border-white/10 bg-white/[0.04] text-slate-400",
    dot: "bg-slate-400",
    text: "UNAVAILABLE",
  },
};

const PROVENANCE_LABEL: Record<DataProvenance, string> = {
  real_geographical: "Verified Geo",
  osm_building_footprints: "OSM 3D",
  licensed_3d: "Licensed 3D",
  procedural_3d: "Procedural 3D",
  illustrative: "Illustrative",
  simulated: "Simulated",
};

export function DataFreshness({
  status,
  timestamp,
  source,
  compact = false,
  className,
}: {
  status: DataFreshnessStatus;
  timestamp?: string | null;
  source?: string;
  compact?: boolean;
  className?: string;
}) {
  const s = FRESHNESS_STYLE[status];
  return (
    <span
      title={source ? `${source}${timestamp ? ` · ${timestamp}` : ""}` : undefined}
      className={cn(
        "tabular-data inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 font-mono text-[10px] font-medium tracking-wide",
        s.wrap,
        className
      )}
    >
      <span
        className={cn(
          "h-1.5 w-1.5 rounded-full",
          s.dot,
          status === "live" && "animate-pulse"
        )}
      />
      <span>{s.text}</span>
      {!compact && timestamp && (
        <span className="text-slate-300/75">· {formatRelativeFreshness(timestamp)}</span>
      )}
    </span>
  );
}

export function ProvenanceTag({ provenance }: { provenance: DataProvenance }) {
  const isProcedural =
    provenance === "procedural_3d" || provenance === "illustrative" || provenance === "simulated";
  return (
    <span
      className={cn(
        "inline-flex items-center rounded border px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-wider",
        isProcedural
          ? "border-[#FBBF24]/35 bg-[#FBBF24]/10 text-[#FBBF24]"
          : "border-[#22D3EE]/30 bg-[#22D3EE]/10 text-[#22D3EE]"
      )}
    >
      {PROVENANCE_LABEL[provenance]}
    </span>
  );
}
