"use client";

import { useState } from "react";
import {
  Activity,
  AlertTriangle,
  BedDouble,
  Bookmark,
  Bot,
  ChevronLeft,
  ChevronRight,
  CloudSun,
  Compass,
  Layers,
  MapPin,
  Navigation,
  Settings2,
  Siren,
  Utensils,
} from "lucide-react";
import { cn } from "@/lib/utils";

export type RailSection =
  | "explore"
  | "directions"
  | "traffic"
  | "incidents"
  | "nearby"
  | "hotels"
  | "restaurants"
  | "weather"
  | "sos"
  | "automation"
  | "layers"
  | "saved"
  | "settings";

interface LeftNavigationRailProps {
  activeSection: RailSection | null;
  savedCount: number;
  activeLayersCount: number;
  trafficActive: boolean;
  incidentsActive: boolean;
  hotelsActive: boolean;
  restaurantsActive: boolean;
  onSelectSection: (section: RailSection) => void;
}

const RAIL_ITEMS: Array<{
  id: RailSection;
  label: string;
  icon: typeof Compass;
  tone?: "emergency" | "amber" | "default";
}> = [
  { id: "explore", label: "Explore", icon: Compass },
  { id: "directions", label: "Directions", icon: Navigation },
  { id: "traffic", label: "Traffic", icon: Activity },
  { id: "incidents", label: "Incidents", icon: AlertTriangle, tone: "amber" },
  { id: "nearby", label: "Nearby Places", icon: MapPin },
  { id: "hotels", label: "Hotels", icon: BedDouble },
  { id: "restaurants", label: "Restaurants", icon: Utensils },
  { id: "weather", label: "Weather", icon: CloudSun },
  { id: "sos", label: "Emergency SOS", icon: Siren, tone: "emergency" },
  { id: "automation", label: "Agent Hub", icon: Bot },
  { id: "layers", label: "Map Layers", icon: Layers },
  { id: "saved", label: "Saved Places", icon: Bookmark },
  { id: "settings", label: "Settings", icon: Settings2 },
];

export function LeftNavigationRail({
  activeSection,
  savedCount,
  activeLayersCount,
  trafficActive,
  incidentsActive,
  hotelsActive,
  restaurantsActive,
  onSelectSection,
}: LeftNavigationRailProps) {
  const [expanded, setExpanded] = useState(false);

  const isHighlighted = (id: RailSection) => {
    if (activeSection === id) return true;
    if (id === "traffic" && trafficActive && activeSection === "explore") return true;
    if (id === "incidents" && incidentsActive && activeSection === "explore") return true;
    if (id === "hotels" && hotelsActive) return true;
    if (id === "restaurants" && restaurantsActive) return true;
    return false;
  };

  return (
    <nav
      aria-label="Primary workspace navigation"
      className={cn(
        "gv-glass pointer-events-auto fixed left-3 top-[112px] z-40 hidden flex-col rounded-[14px] p-1.5 transition-all duration-200 md:flex lg:top-[68px]",
        expanded ? "w-44" : "w-12"
      )}
    >
      <div className="mb-1 flex items-center justify-between border-b border-white/[0.07] pb-1">
        {expanded && (
          <span className="px-2 font-mono text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            Workspace
          </span>
        )}
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          aria-label={expanded ? "Collapse navigation rail" : "Expand navigation rail"}
          aria-expanded={expanded}
          title={expanded ? "Collapse navigation rail" : "Expand navigation rail"}
          className="gv-focus flex h-8 w-full items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-white/[0.06] hover:text-slate-100"
        >
          {expanded ? <ChevronLeft className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
        </button>
      </div>

      <ul className="gv-scroll flex max-h-[calc(100dvh-180px)] flex-col gap-0.5 overflow-y-auto">
        {RAIL_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = isHighlighted(item.id);
          const isEmergency = item.tone === "emergency";
          const badge =
            item.id === "layers"
              ? activeLayersCount
              : item.id === "saved" && savedCount > 0
                ? savedCount
                : null;

          return (
            <li key={item.id}>
              <button
                type="button"
                onClick={() => {
                  if (expanded && (item.id === "directions" || item.id === "layers")) {
                    setExpanded(false);
                  }
                  onSelectSection(item.id);
                }}
                title={item.label}
                aria-label={item.label}
                aria-pressed={activeSection === item.id}
                className={cn(
                  "gv-focus group relative flex h-9 w-full items-center gap-2.5 rounded-[9px] px-2 text-left text-xs font-medium transition-colors",
                  isEmergency
                    ? active
                      ? "bg-[#EF4444]/22 text-[#FECACA] ring-1 ring-[#EF4444]/50"
                      : "text-rose-300 hover:bg-[#EF4444]/15 hover:text-rose-100"
                    : active
                      ? "bg-[#22D3EE]/15 text-[#22D3EE] ring-1 ring-[#22D3EE]/35"
                      : "text-slate-300 hover:bg-white/[0.06] hover:text-white"
                )}
              >
                <Icon
                  className={cn(
                    "h-4 w-4 shrink-0",
                    isEmergency ? "text-[#EF4444]" : active ? "text-[#22D3EE]" : "text-slate-400 group-hover:text-slate-100"
                  )}
                  strokeWidth={1.75}
                />
                {expanded && <span className="truncate">{item.label}</span>}
                {expanded && badge !== null && (
                  <span className="ml-auto rounded-full bg-white/10 px-1.5 py-0.5 font-mono text-[9px] text-slate-300">
                    {badge}
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
