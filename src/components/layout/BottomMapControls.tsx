"use client";

import { useEffect, useState } from "react";
import {
  Compass,
  Plus,
  Minus,
  RotateCcw,
  Maximize2,
  Minimize2,
  Camera,
  Sparkles,
  Mic,
  Layers,
  Activity,
} from "lucide-react";
import type {
  DataFreshnessStatus,
  TrafficIntelligenceBundle,
} from "@/lib/types/geo";
import { cn, formatCoordinates, formatRelativeFreshness } from "@/lib/utils";
import { DataFreshness } from "@/components/ui/DataFreshness";

interface BottomMapControlsProps {
  bearing: number;
  zoom: number;
  viewportCoords: { lng: number; lat: number };
  cursorCoords: { lng: number; lat: number } | null;
  trafficStatus: TrafficIntelligenceBundle["coverageStatus"];
  trafficProvider: string;
  dataFreshness: DataFreshnessStatus;
  dataTimestamp: string;
  activeLayersCount: number;
  aiOpen: boolean;
  leftCollapsed: boolean;
  rightCollapsed: boolean;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onResetNorth: () => void;
  onResetOverview: () => void;
  onCaptureScreenshot: () => void;
  onToggleAI: () => void;
  onStartVoiceAI: () => void;
  onToggleLeftMobile: () => void;
  onToggleRightMobile: () => void;
}

function computeMapScale(lat: number, zoom: number): { label: string; widthPx: number } {
  const metersPerPixel =
    (156543.03392 * Math.cos((lat * Math.PI) / 180)) / Math.pow(2, zoom);
  const targetMeters = metersPerPixel * 86;
  const steps = [
    50, 100, 200, 500, 1000, 2000, 5000, 10000, 25000, 50000, 100000, 250000, 500000,
    1000000,
  ];
  let chosen = steps[0];
  for (const s of steps) {
    if (s <= targetMeters * 1.25) chosen = s;
  }
  const widthPx = Math.max(44, Math.min(110, Math.round(chosen / Math.max(0.01, metersPerPixel))));
  const label = chosen >= 1000 ? `${chosen / 1000} km` : `${chosen} m`;
  return { label, widthPx };
}

export function BottomMapControls({
  bearing,
  zoom,
  viewportCoords,
  cursorCoords,
  trafficStatus,
  trafficProvider,
  dataFreshness,
  dataTimestamp,
  activeLayersCount,
  aiOpen,
  leftCollapsed,
  rightCollapsed,
  onZoomIn,
  onZoomOut,
  onResetNorth,
  onResetOverview,
  onCaptureScreenshot,
  onToggleAI,
  onStartVoiceAI,
  onToggleLeftMobile,
  onToggleRightMobile,
}: BottomMapControlsProps) {
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showTrafficLegend, setShowTrafficLegend] = useState(false);

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, []);

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // Fullscreen blocked by browser policy
    }
  };

  const displayCoords = cursorCoords ?? viewportCoords;
  const scale = computeMapScale(viewportCoords.lat, zoom);

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-20 px-3 pb-3 sm:px-4 sm:pb-3.5">
      <div className="flex w-full items-end justify-between gap-2">
        {/* BOTTOM-LEFT: Compass, North, Scale, Zoom, Cursor Coordinates */}
        <div className="gv-glass pointer-events-auto flex items-center gap-2 rounded-[11px] px-2.5 py-1.5">
          <button
            type="button"
            onClick={onResetNorth}
            title={`Bearing ${bearing}° — Click to reset North`}
            aria-label="Reset map north orientation"
            className="gv-focus flex items-center gap-1 rounded-[7px] border border-white/[0.07] bg-[#0B1220] px-1.5 py-1 text-[10px] font-medium text-slate-200 transition-colors hover:border-[#22D3EE]/50"
          >
            <Compass
              className="h-3.5 w-3.5 text-[#22D3EE] transition-transform duration-200"
              style={{ transform: `rotate(${-bearing}deg)` }}
            />
            <span className="font-mono text-[9px] text-slate-300">N</span>
          </button>

          {/* Zoom Controls */}
          <div className="hidden items-center gap-0.5 rounded-[7px] border border-white/[0.07] bg-[#0B1220] p-0.5 sm:flex">
            <button
              type="button"
              onClick={onZoomIn}
              aria-label="Zoom in"
              className="gv-focus rounded-[5px] p-1 text-slate-300 hover:bg-white/[0.07] hover:text-white"
            >
              <Plus className="h-3 w-3" />
            </button>
            <button
              type="button"
              onClick={onZoomOut}
              aria-label="Zoom out"
              className="gv-focus rounded-[5px] p-1 text-slate-300 hover:bg-white/[0.07] hover:text-white"
            >
              <Minus className="h-3 w-3" />
            </button>
          </div>

          {/* Dynamic Metric Scale Bar */}
          <div className="hidden flex-col items-center px-1 sm:flex">
            <span className="tabular-data font-mono text-[9px] leading-none text-slate-300">
              {scale.label}
            </span>
            <span
              className="mt-1 block h-1.5 border-b border-l border-r border-slate-300/75"
              style={{ width: `${scale.widthPx}px` }}
            />
          </div>

          <div className="hidden h-4 w-px bg-white/10 md:block" />

          {/* Coordinates */}
          <div className="tabular-data hidden font-mono text-[10px] text-slate-300 md:block">
            {formatCoordinates(displayCoords.lat, displayCoords.lng)}
            <span className="ml-1.5 text-slate-500">z{zoom.toFixed(1)}</span>
          </div>
        </div>

        {/* BOTTOM-CENTER: Traffic Legend, Layer Status, Freshness */}
        <div
          title={trafficProvider}
          className="gv-glass pointer-events-auto hidden items-center gap-3 rounded-[11px] px-3 py-1.5 text-[10px] lg:flex"
        >
          {trafficStatus === "unavailable" ? (
            <div className="flex items-center gap-2 text-slate-400">
              <span className="font-mono text-[9px] uppercase tracking-wider text-slate-300">
                TRAFFIC:
              </span>
              <span className="rounded border border-white/10 bg-white/[0.04] px-1.5 py-0.5 font-mono text-[9px] text-slate-300">
                UNAVAILABLE (NO LIVE PROBE)
              </span>
            </div>
          ) : (
            <div className="flex items-center gap-2.5 text-slate-300">
              {trafficStatus === "simulated" && (
                <span className="rounded border border-[#FBBF24]/45 bg-[#FBBF24]/15 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-[#FBBF24]">
                  SIMULATED
                </span>
              )}
              <span className="flex items-center gap-1 font-mono text-[9px] tracking-wider">
                <i className="h-2 w-2 rounded-full bg-[#34D399]" /> FREE FLOW
              </span>
              <span className="flex items-center gap-1 font-mono text-[9px] tracking-wider">
                <i className="h-2 w-2 rounded-full bg-[#FBBF24]" /> MODERATE
              </span>
              <div className="relative">
                <button
                  type="button"
                  aria-expanded={showTrafficLegend}
                  aria-controls="traffic-legend-help"
                  onClick={() => setShowTrafficLegend((shown) => !shown)}
                  className="gv-focus flex items-center gap-2.5 rounded font-mono text-[9px] tracking-wider underline decoration-dotted underline-offset-2"
                >
                  <span className="flex items-center gap-1">
                    <i className="h-2 w-2 rounded-full bg-[#F87171]" /> HEAVY
                  </span>
                  <span className="flex items-center gap-1">
                    <i className="h-2 w-2 animate-pulse rounded-full bg-[#F87171]" /> INCIDENT
                  </span>
                </button>
                {showTrafficLegend && (
                  <dl id="traffic-legend-help" className="absolute bottom-full right-0 z-50 mb-3 w-60 space-y-2 rounded-lg border border-white/15 bg-slate-950 p-3 text-xs text-slate-100 shadow-lg">
                    <div>
                      <dt className="font-semibold">Heavy traffic</dt>
                      <dd className="text-slate-300">Vehicles are moving much slower than usual on this road.</dd>
                    </div>
                    <div>
                      <dt className="font-semibold">Incident</dt>
                      <dd className="text-slate-300">A specific event, such as a crash, roadwork, or a closure.</dd>
                    </div>
                    {trafficStatus === "simulated" && <div><dt className="sr-only">Simulation</dt><dd className="text-amber-300">Sample conditions for demonstration.</dd></div>}
                  </dl>
                )}
              </div>
            </div>
          )}

          <div className="h-3.5 w-px bg-white/10" />

          <span className="tabular-data font-mono text-[10px] text-slate-400">
            {activeLayersCount} layers
          </span>

          <DataFreshness status={dataFreshness} compact />
          <span className="tabular-data hidden font-mono text-[10px] text-slate-400 xl:inline">
            {formatRelativeFreshness(dataTimestamp)}
          </span>
        </div>

        {/* BOTTOM-RIGHT: Mobile Sheet Toggles, Map Reset, Fullscreen, Export, Ask GeoVista AI */}
        <div className="pointer-events-auto flex items-center gap-1.5">
          {/* Mobile Quick Toggles for Left/Right Drawers */}
          <div className="gv-glass flex items-center gap-1 rounded-[11px] p-1 md:hidden">
            <button
              type="button"
              onClick={onToggleLeftMobile}
              aria-label="Toggle map layers"
              className={cn(
                "rounded-[7px] px-2 py-1.5 text-[11px] font-medium",
                !leftCollapsed ? "bg-[#22D3EE]/15 text-[#22D3EE]" : "text-slate-300"
              )}
            >
              <Layers className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={onToggleRightMobile}
              aria-label="Toggle city intelligence"
              className={cn(
                "rounded-[7px] px-2 py-1.5 text-[11px] font-medium",
                !rightCollapsed ? "bg-[#22D3EE]/15 text-[#22D3EE]" : "text-slate-300"
              )}
            >
              <Activity className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="gv-glass flex items-center gap-1 rounded-[11px] p-1">
            <button
              type="button"
              onClick={onResetOverview}
              title="Reset view to city overview"
              aria-label="Reset map overview"
              className="gv-focus rounded-[7px] p-1.5 text-slate-300 transition-colors hover:bg-white/[0.06] hover:text-white"
            >
              <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.75} />
            </button>

            <button
              type="button"
              onClick={() => void toggleFullscreen()}
              title={isFullscreen ? "Exit fullscreen" : "Enter fullscreen"}
              aria-label="Toggle fullscreen"
              className="gv-focus hidden rounded-[7px] p-1.5 text-slate-300 transition-colors hover:bg-white/[0.06] hover:text-white sm:inline-flex"
            >
              {isFullscreen ? (
                <Minimize2 className="h-3.5 w-3.5" strokeWidth={1.75} />
              ) : (
                <Maximize2 className="h-3.5 w-3.5" strokeWidth={1.75} />
              )}
            </button>

            <button
              type="button"
              onClick={onCaptureScreenshot}
              title="Export 3D map viewport as PNG"
              aria-label="Export map screenshot"
              className="gv-focus hidden rounded-[7px] p-1.5 text-slate-300 transition-colors hover:bg-white/[0.06] hover:text-white sm:inline-flex"
            >
              <Camera className="h-3.5 w-3.5" strokeWidth={1.75} />
            </button>
          </div>

          {/* Voice AI Quick Trigger */}
          <button
            type="button"
            onClick={onStartVoiceAI}
            title="Speak to GeoVista Voice AI"
            aria-label="Speak to GeoVista Voice AI"
            className="gv-glass gv-focus flex h-[34px] w-[34px] items-center justify-center rounded-[11px] border-[#22D3EE]/35 text-[#22D3EE] transition-all duration-200 hover:border-[#22D3EE] hover:bg-[#22D3EE]/12"
          >
            <Mic className="h-3.5 w-3.5" strokeWidth={1.85} />
          </button>

          {/* Primary Persistent AI Assistant Trigger */}
          <button
            type="button"
            onClick={onToggleAI}
            aria-expanded={aiOpen}
            className={cn(
              "gv-glass gv-focus flex shrink-0 items-center gap-2 whitespace-nowrap rounded-[11px] px-3 py-2 text-[11px] font-semibold tracking-wide transition-all duration-200 sm:px-3.5",
              aiOpen
                ? "border-[#22D3EE]/60 bg-[#22D3EE]/18 text-[#22D3EE] shadow-[0_0_22px_-6px_rgba(34,211,238,0.45)]"
                : "border-[#22D3EE]/40 text-white hover:border-[#22D3EE] hover:shadow-[0_0_22px_-6px_rgba(34,211,238,0.35)]"
            )}
          >
            <Sparkles className="h-3.5 w-3.5 shrink-0 text-[#22D3EE]" strokeWidth={1.8} />
            <span className="sm:hidden">ASK AI</span>
            <span className="hidden sm:inline">ASK GEOVISTA AI</span>
          </button>
        </div>
      </div>
    </div>
  );
}
