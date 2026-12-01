"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  Search,
  ChevronRight,
  Loader2,
  Sparkles,
  Settings2,
  Sun,
  Moon,
  Clock3,
  Bookmark,
  User,
  ShieldCheck,
  Compass,
  X,
  Cloud,
  CloudRain,
  CloudSnow,
  CloudFog,
  SunMedium,
  MapPin,
  Route as RouteIcon,
  Layers,
  Maximize2,
  Minimize2,
} from "lucide-react";
import type {
  CameraPerspective,
  DestinationRecord,
  HierarchyNode,
  LiveWeatherIntelligence,
} from "@/lib/types/geo";
import type { BrowserAreaOption, SearchCategoryFilter } from "@/lib/providers/geocoding";
import { cn, formatCoordinates } from "@/lib/utils";
import { StatusIndicator } from "@/components/ui/StatusIndicator";
import { DataFreshness } from "@/components/ui/DataFreshness";

interface SearchResponsePayload {
  localNodes: HierarchyNode[];
  localDestinations: DestinationRecord[];
  localRoads: Array<{
    id: string;
    name: string;
    roadClass: string;
    lengthKm: number;
    lat: number;
    lng: number;
    notes: string;
  }>;
  globalPlaces: Array<{
    id: string;
    name: string;
    displayName: string;
    lat: number;
    lng: number;
    category: string;
    countryCode?: string;
    source: string;
  }>;
}

interface RecentSearchEntry {
  id: string;
  label: string;
  subtitle: string;
  lat: number;
  lng: number;
  destId?: string;
}

interface TopNavigationProps {
  cities: HierarchyNode[];
  activeCity: HierarchyNode;
  hierarchyPath: HierarchyNode[];
  isCustomArea?: boolean;
  browserArea?: BrowserAreaOption | null;
  nearbyAreas?: BrowserAreaOption[];
  exploredAreas?: BrowserAreaOption[];
  locatingBrowser?: boolean;
  weather: LiveWeatherIntelligence;
  loadingIntel: boolean;
  perspective: CameraPerspective;
  is2DMode: boolean;
  tempUnit: "C" | "F";
  lightingMode: "auto" | "day" | "night";
  aiOpen: boolean;
  currentUser: { id: string; email: string; name: string; role: string } | null;
  savedCount: number;
  onSelectCity: (slug: string) => void;
  onSelectDestination: (dest: DestinationRecord) => void;
  onFlyToPlace: (place: { name: string; lat: number; lng: number; zoom?: number; showPhoto?: boolean }) => void;
  onUseBrowserLocation: () => void;
  onChangePerspective: (p: CameraPerspective) => void;
  onSelect2DMode: () => void;
  onToggleAI: () => void;
  onChangeTempUnit: (unit: "C" | "F") => void;
  onChangeLightingMode: (mode: "auto" | "day" | "night") => void;
  onReplayIntro: () => void;
  onOpenAuthModal: () => void;
  settingsOpen?: boolean;
  onSettingsOpenChange?: (open: boolean) => void;
  suggestedLandmarks: DestinationRecord[];
}

const RECENT_STORAGE_KEY = "geovista_recent_searches_v1";

const SEARCH_CATEGORIES: Array<{ id: SearchCategoryFilter; label: string }> = [
  { id: "all", label: "All" },
  { id: "places", label: "Places" },
  { id: "restaurants", label: "Restaurants" },
  { id: "roads", label: "Roads" },
  { id: "landmarks", label: "Landmarks" },
  { id: "areas", label: "Areas" },
];

const VIEW_MODES: Array<{ id: CameraPerspective | "2d"; label: string }> = [
  { id: "globe", label: "Globe" },
  { id: "aerial", label: "Aerial" },
  { id: "terrain", label: "Terrain" },
  { id: "city3d", label: "3D City" },
  { id: "2d", label: "2D Map" },
];

function WeatherMiniIcon({ code }: { code: number }) {
  if ([71, 73, 75, 77, 85, 86].includes(code)) {
    return <CloudSnow className="h-3.5 w-3.5 text-[#38BDF8]" strokeWidth={1.75} />;
  }
  if ([51, 53, 55, 61, 63, 65, 80, 81, 82, 95].includes(code)) {
    return <CloudRain className="h-3.5 w-3.5 text-[#22D3EE]" strokeWidth={1.75} />;
  }
  if ([45, 48].includes(code)) {
    return <CloudFog className="h-3.5 w-3.5 text-slate-300" strokeWidth={1.75} />;
  }
  if ([2, 3].includes(code)) {
    return <Cloud className="h-3.5 w-3.5 text-slate-300" strokeWidth={1.75} />;
  }
  return <SunMedium className="h-3.5 w-3.5 text-[#FBBF24]" strokeWidth={1.75} />;
}

function readStoredRecents(): RecentSearchEntry[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(RECENT_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, 5) : [];
  } catch {
    return [];
  }
}

export function TopNavigation({
  cities,
  activeCity,
  hierarchyPath,
  isCustomArea = false,
  browserArea = null,
  nearbyAreas = [],
  exploredAreas = [],
  locatingBrowser = false,
  weather,
  loadingIntel,
  perspective,
  is2DMode,
  tempUnit,
  lightingMode,
  aiOpen,
  currentUser,
  savedCount,
  onSelectCity,
  onSelectDestination,
  onFlyToPlace,
  onUseBrowserLocation,
  onChangePerspective,
  onSelect2DMode,
  onToggleAI,
  onChangeTempUnit,
  onChangeLightingMode,
  onReplayIntro,
  onOpenAuthModal,
  settingsOpen: controlledSettingsOpen,
  onSettingsOpenChange,
  suggestedLandmarks,
}: TopNavigationProps) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<SearchCategoryFilter>("all");
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<SearchResponsePayload | null>(null);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [uncontrolledSettingsOpen, setUncontrolledSettingsOpen] = useState(false);
  const settingsOpen = controlledSettingsOpen ?? uncontrolledSettingsOpen;
  const setSettingsOpen = (next: boolean | ((prev: boolean) => boolean)) => {
    const resolved = typeof next === "function" ? next(settingsOpen) : next;
    setUncontrolledSettingsOpen(resolved);
    onSettingsOpenChange?.(resolved);
  };
  const [isFullscreen, setIsFullscreen] = useState(false);

  useEffect(() => {
    const onFs = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onFs);
    return () => document.removeEventListener("fullscreenchange", onFs);
  }, []);

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement) await document.documentElement.requestFullscreen();
      else await document.exitFullscreen();
    } catch {
      // Blocked by browser policy
    }
  };
  const [recentSearches, setRecentSearches] = useState<RecentSearchEntry[]>(() =>
    readStoredRecents()
  );

  const searchBoxRef = useRef<HTMLDivElement>(null);
  const settingsRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (searchBoxRef.current && !searchBoxRef.current.contains(e.target as Node)) {
        setDropdownOpen(false);
      }
      if (settingsRef.current && !settingsRef.current.contains(e.target as Node)) {
        setUncontrolledSettingsOpen(false);
        onSettingsOpenChange?.(false);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [onSettingsOpenChange]);

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2 && category === "all") {
      return;
    }
    const timer = setTimeout(async () => {
      setSearching(true);
      try {
        const res = await fetch(
          `/api/geo/search?q=${encodeURIComponent(trimmed)}&citySlug=${encodeURIComponent(
            activeCity.slug
          )}&category=${encodeURIComponent(category)}`
        );
        if (res.ok) {
          const data = (await res.json()) as SearchResponsePayload;
          setResults(data);
        }
      } finally {
        setSearching(false);
      }
    }, 240);
    return () => clearTimeout(timer);
  }, [query, category, activeCity.slug]);

  const pushRecent = (entry: RecentSearchEntry) => {
    const next = [entry, ...recentSearches.filter((r) => r.id !== entry.id)].slice(0, 5);
    setRecentSearches(next);
    try {
      window.localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota issues
    }
  };

  const clearRecents = () => {
    setRecentSearches([]);
    try {
      window.localStorage.removeItem(RECENT_STORAGE_KEY);
    } catch {
      // Ignore
    }
  };

  // Construct breadcrumb including Asia cleanly for Srinagar and Asian cities
  const breadcrumbItems: Array<{
    id: string;
    label: string;
    active: boolean;
    onClick: () => void;
  }> = [];

  if (isCustomArea) {
    breadcrumbItems.push({
      id: "crumb-earth",
      label: "Earth",
      active: false,
      onClick: () => onChangePerspective("globe"),
    });
    breadcrumbItems.push({
      id: "crumb-area",
      label: activeCity.name,
      active: true,
      onClick: () =>
        onFlyToPlace({
          name: activeCity.name,
          lat: activeCity.center[1],
          lng: activeCity.center[0],
          zoom: 13.8,
        }),
    });
  } else if (activeCity.slug === "srinagar" || activeCity.countryCode === "IN" || activeCity.countryCode === "JP") {
    breadcrumbItems.push({
      id: "crumb-earth",
      label: "Earth",
      active: false,
      onClick: () => onChangePerspective("globe"),
    });
    breadcrumbItems.push({
      id: "crumb-asia",
      label: "Asia",
      active: false,
      onClick: () => onFlyToPlace({ name: "Asia", lat: 31.5, lng: 84.0, zoom: 3.1 }),
    });
    for (const node of hierarchyPath) {
      if (node.level === "world" || node.level === "region") continue;
      breadcrumbItems.push({
        id: node.id,
        label: node.slug === "jammu-and-kashmir" ? "Jammu & Kashmir" : node.name,
        active: node.slug === activeCity.slug,
        onClick: () => {
          if (node.level === "city") onSelectCity(node.slug);
          else onFlyToPlace({ name: node.name, lat: node.center[1], lng: node.center[0], zoom: node.defaultZoom });
        },
      });
    }
  } else {
    for (const node of hierarchyPath) {
      breadcrumbItems.push({
        id: node.id,
        label: node.level === "world" ? "Earth" : node.name,
        active: node.slug === activeCity.slug,
        onClick: () => {
          if (node.level === "world") onChangePerspective("globe");
          else if (node.level === "city") onSelectCity(node.slug);
          else onFlyToPlace({ name: node.name, lat: node.center[1], lng: node.center[0], zoom: node.defaultZoom });
        },
      });
    }
  }

  const tempDisplay = Number.isFinite(weather.current.temperatureC)
    ? tempUnit === "F"
      ? `${Math.round((weather.current.temperatureC! * 9) / 5 + 32)}°F`
      : `${Math.round(weather.current.temperatureC! * 10) / 10}°C`
    : "--";

  const liveTone =
    weather.freshness === "live"
      ? "live"
      : weather.freshness === "unavailable"
        ? "muted"
        : "info";

  const liveLabel = loadingIntel
    ? "SYNC"
    : weather.freshness === "live"
      ? "LIVE"
      : weather.freshness === "cached"
        ? "CACHED"
        : "OFFLINE";

  return (
    <header className="pointer-events-none fixed inset-x-0 top-0 z-40 px-3 pt-3 sm:px-4">
      <div className="flex w-full flex-col gap-2 lg:flex-row lg:items-center lg:justify-between">
        {/* Top Row on mobile/tablet; Left + Right wrapper */}
        <div className="flex w-full items-center justify-between gap-2 lg:contents">
          {/* LEFT SECTION: Brand, LIVE Status, Geographic Breadcrumb */}
          <div className="gv-glass pointer-events-auto flex h-10 min-w-0 flex-1 items-center gap-1.5 rounded-[12px] px-2 sm:gap-2 sm:px-2.5 lg:order-1 lg:h-11 lg:flex-initial lg:px-3">
            <button
              type="button"
              onClick={onReplayIntro}
              title="Replay Earth-to-Srinagar orbital descent"
              className="gv-focus flex items-center gap-1.5 rounded-md text-left transition-opacity hover:opacity-90 lg:gap-2"
            >
              {/* Clean GeoVista Orbital Mark */}
              <span className="flex h-6 w-6 items-center justify-center rounded-[7px] border border-[#22D3EE]/35 bg-[#0B1220] text-[#22D3EE] lg:h-7 lg:w-7 lg:rounded-[8px]">
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  className="h-3.5 w-3.5 lg:h-4 lg:w-4"
                  aria-hidden="true"
                >
                  <circle cx="12" cy="12" r="8.5" stroke="currentColor" strokeWidth="1.5" />
                  <ellipse cx="12" cy="12" rx="8.5" ry="3.5" stroke="currentColor" strokeWidth="1.2" opacity="0.65" />
                  <path d="M12 3.5V20.5" stroke="currentColor" strokeWidth="1.2" opacity="0.55" />
                  <circle cx="12" cy="12" r="2" fill="#34D399" />
                </svg>
              </span>
              <span className="whitespace-nowrap text-[12px] font-semibold tracking-tight text-white sm:text-[13px]">
                GeoVista AI
              </span>
            </button>

            <StatusIndicator
              tone={liveTone}
              label={liveLabel}
              pulse={weather.freshness === "live"}
              className="hidden sm:inline-flex"
            />
            <span
              title={`Telemetry status: ${liveLabel}`}
              className={cn(
                "h-2 w-2 rounded-full sm:hidden",
                liveTone === "live"
                  ? "bg-[#34D399]"
                  : liveTone === "muted"
                    ? "bg-slate-400"
                    : "bg-[#22D3EE]"
              )}
            />

            <div className="hidden h-4 w-px bg-white/10 2xl:block" />

            {/* Geographic Breadcrumb */}
            <nav
              aria-label="Geographic breadcrumb"
              className="hidden items-center gap-0.5 text-[11px] xl:flex"
            >
              {breadcrumbItems.map((item, idx) => (
                <span key={item.id} className="flex items-center gap-0.5">
                  {idx > 0 && <ChevronRight className="h-3 w-3 text-slate-600" />}
                  <button
                    type="button"
                    onClick={item.onClick}
                    className={cn(
                      "gv-focus whitespace-nowrap rounded px-1 py-0.5 transition-colors duration-200",
                      item.active
                        ? "bg-[#22D3EE]/12 font-medium text-[#22D3EE]"
                        : "text-slate-400 hover:bg-white/[0.06] hover:text-slate-100"
                    )}
                  >
                    <span className="2xl:hidden">
                      {item.label === "Jammu & Kashmir" ? "J&K" : item.label}
                    </span>
                    <span className="hidden 2xl:inline">{item.label}</span>
                  </button>
                </span>
              ))}
            </nav>

            {/* Dynamic Browser-Aware Location Switcher */}
            {(() => {
              const makeAreaVal = (lat: number, lng: number, name: string) =>
                `area|${lat.toFixed(4)}|${lng.toFixed(4)}|${name}`;
              const currentCustomVal = makeAreaVal(
                activeCity.center[1],
                activeCity.center[0],
                activeCity.name
              );
              const browserVal = browserArea
                ? makeAreaVal(browserArea.lat, browserArea.lng, browserArea.name)
                : null;
              const areaMatches = [...(browserArea ? [browserArea] : []), ...nearbyAreas, ...exploredAreas];
              const matchedAreaVal = isCustomArea
                ? areaMatches
                    .map((a) => makeAreaVal(a.lat, a.lng, a.name))
                    .find((v) => v === currentCustomVal) ?? currentCustomVal
                : null;
              const selectValue = matchedAreaVal ?? activeCity.slug;

              return (
                <select
                  aria-label="Switch active digital twin location"
                  value={selectValue}
                  onChange={(e) => {
                    const val = e.target.value;
                    if (val === "__locate_browser__") {
                      onUseBrowserLocation();
                      return;
                    }
                    if (val.startsWith("area|")) {
                      const [, latStr, lngStr, ...nameParts] = val.split("|");
                      const parsedLat = Number(latStr);
                      const parsedLng = Number(lngStr);
                      const areaName = nameParts.join("|");
                      if (Number.isFinite(parsedLat) && Number.isFinite(parsedLng) && areaName) {
                        onFlyToPlace({ name: areaName, lat: parsedLat, lng: parsedLng, zoom: 13.8 });
                      }
                      return;
                    }
                    onSelectCity(val);
                  }}
                  className="gv-focus min-w-0 max-w-[108px] truncate rounded-[7px] border border-white/10 bg-[#0B1220] px-1.5 py-1 text-[11px] font-medium text-slate-200 outline-none transition-colors hover:border-white/20 focus:border-[#22D3EE]/60 sm:max-w-[168px]"
                >
                  <option value="__locate_browser__">
                    {locatingBrowser
                      ? "Locating via Browser..."
                      : browserArea
                        ? `📍 Refresh GPS (${browserArea.name})`
                        : "📍 Use Browser Location"}
                  </option>

                  {browserArea && browserVal && (
                    <optgroup label="Your Browser Location">
                      <option value={browserVal}>
                        📍 {browserArea.name} (My Area)
                      </option>
                    </optgroup>
                  )}

                  {nearbyAreas.length > 0 && (
                    <optgroup label={browserArea ? "Near Your Location" : "Nearby This Area"}>
                      {nearbyAreas.map((a) => {
                        const v = makeAreaVal(a.lat, a.lng, a.name);
                        return (
                          <option key={a.id} value={v}>
                            {a.name} ({a.distanceKm} km)
                          </option>
                        );
                      })}
                    </optgroup>
                  )}

                  {exploredAreas.length > 0 && (
                    <optgroup label="Explored Locations">
                      {exploredAreas
                        .filter((a) => makeAreaVal(a.lat, a.lng, a.name) !== browserVal)
                        .map((a) => (
                          <option key={a.id} value={makeAreaVal(a.lat, a.lng, a.name)}>
                            {a.name}
                          </option>
                        ))}
                    </optgroup>
                  )}

                  {isCustomArea &&
                    !areaMatches.some((a) => makeAreaVal(a.lat, a.lng, a.name) === currentCustomVal) && (
                      <optgroup label="Active Area">
                        <option value={currentCustomVal}>{activeCity.name} (Area)</option>
                      </optgroup>
                    )}

                  <optgroup label="Featured Digital Twins">
                    {cities.map((c) => (
                      <option key={c.slug} value={c.slug}>
                        {c.name} ({c.countryCode})
                      </option>
                    ))}
                  </optgroup>
                </select>
              );
            })()}
          </div>

          {/* RIGHT SECTION: Weather, Freshness, View Modes, AI Button, Settings */}
          <div className="gv-glass pointer-events-auto flex h-10 shrink-0 items-center gap-1.5 rounded-[12px] px-1.5 lg:order-3 lg:h-11 lg:px-2">
            {/* Weather & Freshness Pill */}
            <div
              title={`${weather.current.conditionLabel} · ${weather.provider}`}
              className="hidden items-center gap-1.5 rounded-[8px] border border-white/[0.06] bg-white/[0.03] px-2 py-1 sm:flex"
            >
              <WeatherMiniIcon code={weather.current.weatherCode} />
              <span className="tabular-data text-[12px] font-medium text-white">
                {tempDisplay}
              </span>
              <DataFreshness status={weather.freshness} compact className="hidden md:inline-flex" />
            </div>

            {/* Supported View-Mode Selector */}
            <div
              role="group"
              aria-label="Map view modes"
              className="hidden items-center gap-0.5 rounded-[9px] border border-white/[0.06] bg-[#0B1220]/90 p-0.5 lg:flex"
            >
              {VIEW_MODES.map((mode) => {
                const isSelected =
                  mode.id === "2d" ? is2DMode : !is2DMode && perspective === mode.id;
                return (
                  <button
                    key={mode.id}
                    type="button"
                    onClick={() => {
                      if (mode.id === "2d") onSelect2DMode();
                      else onChangePerspective(mode.id);
                    }}
                    className={cn(
                      "gv-focus rounded-[7px] px-2 py-1 text-[11px] font-medium transition-all duration-200",
                      isSelected
                        ? "border border-[#22D3EE]/45 bg-[#22D3EE]/14 text-[#22D3EE]"
                        : "border border-transparent text-slate-400 hover:text-slate-100"
                    )}
                  >
                    {mode.label}
                  </button>
                );
              })}
            </div>

            {/* Mobile/Tablet Compact View Cycle */}
            <select
              aria-label="Select map view mode"
              value={is2DMode ? "2d" : perspective}
              onChange={(e) => {
                const val = e.target.value as CameraPerspective | "2d";
                if (val === "2d") onSelect2DMode();
                else onChangePerspective(val);
              }}
              className="gv-focus rounded-[7px] border border-white/10 bg-[#0B1220] px-1.5 py-1 text-[11px] font-medium text-slate-200 lg:hidden"
            >
              {VIEW_MODES.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>

            {/* AI Assistant Button */}
            <button
              type="button"
              onClick={onToggleAI}
              aria-pressed={aiOpen}
              aria-label="Toggle GeoVista AI"
              className={cn(
                "gv-focus flex items-center gap-1.5 rounded-[8px] border px-2 py-1.5 text-[11px] font-medium transition-all duration-200",
                aiOpen
                  ? "border-[#22D3EE]/60 bg-[#22D3EE]/18 text-[#22D3EE]"
                  : "border-white/10 bg-[#111827]/80 text-slate-100 hover:border-[#22D3EE]/40 hover:text-[#22D3EE]"
              )}
            >
              <Sparkles className="h-3.5 w-3.5 text-[#22D3EE]" strokeWidth={1.75} />
              <span className="hidden sm:inline">AI</span>
            </button>

            {/* Fullscreen Toggle */}
            <button
              type="button"
              onClick={() => void toggleFullscreen()}
              aria-label={isFullscreen ? "Exit fullscreen" : "Enter fullscreen"}
              title={isFullscreen ? "Exit fullscreen" : "Enter fullscreen"}
              className="gv-focus hidden h-7 w-7 items-center justify-center rounded-[8px] border border-white/10 bg-[#0B1220]/80 text-slate-300 transition-colors duration-200 hover:border-white/20 hover:text-white sm:inline-flex lg:h-8 lg:w-8"
            >
              {isFullscreen ? (
                <Minimize2 className="h-3.5 w-3.5" strokeWidth={1.75} />
              ) : (
                <Maximize2 className="h-3.5 w-3.5" strokeWidth={1.75} />
              )}
            </button>

            {/* Settings Menu */}
            <div ref={settingsRef} className="relative">
              <button
                type="button"
                onClick={() => setSettingsOpen((v) => !v)}
                aria-label="Open platform settings"
                aria-expanded={settingsOpen}
                className={cn(
                  "gv-focus flex h-7 w-7 items-center justify-center rounded-[8px] border transition-colors duration-200 lg:h-8 lg:w-8",
                  settingsOpen
                    ? "border-[#22D3EE]/50 bg-[#22D3EE]/15 text-[#22D3EE]"
                    : "border-white/10 bg-[#0B1220]/80 text-slate-300 hover:border-white/20 hover:text-white"
                )}
              >
                <Settings2 className="h-3.5 w-3.5" strokeWidth={1.75} />
              </button>

              {settingsOpen && (
                <div className="gv-glass-dense absolute right-0 top-10 z-50 w-64 rounded-[12px] p-3 text-xs lg:top-11">
                  <div className="mb-2 text-[10px] font-medium uppercase tracking-wider text-slate-400">
                    Viewport Preferences
                  </div>

                  {/* Temperature Unit */}
                  <div className="flex items-center justify-between py-1.5">
                    <span className="text-slate-300">Temperature Unit</span>
                    <div className="flex rounded-[7px] border border-white/10 bg-[#080C14] p-0.5">
                      {(["C", "F"] as const).map((u) => (
                        <button
                          key={u}
                          type="button"
                          onClick={() => onChangeTempUnit(u)}
                          className={cn(
                            "rounded-[5px] px-2 py-0.5 text-[11px] font-medium",
                            tempUnit === u
                              ? "bg-[#22D3EE]/20 text-[#22D3EE]"
                              : "text-slate-400 hover:text-white"
                          )}
                        >
                          °{u}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Lighting Mode */}
                  <div className="flex items-center justify-between py-1.5">
                    <span className="text-slate-300">Atmosphere Lighting</span>
                    <div className="flex rounded-[7px] border border-white/10 bg-[#080C14] p-0.5">
                      {(
                        [
                          { id: "auto", label: "Auto" },
                          { id: "day", icon: Sun },
                          { id: "night", icon: Moon },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => onChangeLightingMode(opt.id)}
                          className={cn(
                            "flex items-center rounded-[5px] px-2 py-0.5 text-[11px]",
                            lightingMode === opt.id
                              ? "bg-[#22D3EE]/20 text-[#22D3EE]"
                              : "text-slate-400 hover:text-white"
                          )}
                        >
                          {"label" in opt ? opt.label : <opt.icon className="h-3 w-3" />}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="my-2 border-t border-white/[0.08]" />

                  <div className="space-y-1">
                    <button
                      type="button"
                      onClick={() => {
                        onReplayIntro();
                        setSettingsOpen(false);
                      }}
                      className="flex w-full items-center gap-2 rounded-[8px] px-2 py-1.5 text-left text-slate-200 hover:bg-white/[0.06]"
                    >
                      <Compass className="h-3.5 w-3.5 text-[#34D399]" />
                      <span>Orbital Globe Descent</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        onOpenAuthModal();
                        setSettingsOpen(false);
                      }}
                      className="flex w-full items-center justify-between rounded-[8px] px-2 py-1.5 text-left text-slate-200 hover:bg-white/[0.06]"
                    >
                      <span className="flex items-center gap-2">
                        {currentUser ? (
                          <Bookmark className="h-3.5 w-3.5 text-[#22D3EE]" />
                        ) : (
                          <User className="h-3.5 w-3.5 text-slate-300" />
                        )}
                        <span>
                          {currentUser
                            ? `${currentUser.name.split(" ")[0]} · Saved Places`
                            : "Account & Saved Places"}
                        </span>
                      </span>
                      {currentUser && (
                        <span className="tabular-data rounded bg-[#22D3EE]/15 px-1.5 py-0.5 font-mono text-[10px] text-[#22D3EE]">
                          {savedCount}
                        </span>
                      )}
                    </button>

                    <Link
                      href="/admin"
                      className="flex w-full items-center gap-2 rounded-[8px] px-2 py-1.5 text-left text-slate-200 hover:bg-white/[0.06]"
                    >
                      <ShieldCheck className="h-3.5 w-3.5 text-[#38BDF8]" />
                      <span>Control Plane &amp; Telemetry</span>
                    </Link>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* CENTER SECTION: Intelligent Search Omnibox (Row 2 on < lg, Center on lg+) */}
        <div
          ref={searchBoxRef}
          className="pointer-events-auto relative w-full lg:order-2 lg:min-w-[230px] lg:max-w-[440px] lg:flex-1"
        >
          <div
            className={cn(
              "gv-glass flex h-10 items-center gap-2 rounded-[12px] px-3 transition-colors duration-200 lg:h-11",
              dropdownOpen && "border-[#22D3EE]/50 shadow-[0_0_20px_-6px_rgba(34,211,238,0.28)]"
            )}
          >
            {searching ? (
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-[#22D3EE]" />
            ) : (
              <Search className="h-3.5 w-3.5 shrink-0 text-slate-400" strokeWidth={1.75} />
            )}
            <input
              type="search"
              value={query}
              onFocus={() => setDropdownOpen(true)}
              onChange={(e) => {
                const next = e.target.value;
                setQuery(next);
                if (next.trim().length < 2 && category === "all") {
                  setResults(null);
                }
                setDropdownOpen(true);
              }}
              placeholder={`Search ${activeCity.name}, landmarks, roads...`}
              aria-label="Search locations, landmarks, roads, and restaurants"
              className="w-full bg-transparent text-[12px] text-slate-100 placeholder-slate-400 outline-none"
            />
            {query && (
              <button
                type="button"
                onClick={() => {
                  setQuery("");
                  setResults(null);
                }}
                aria-label="Clear search"
                className="rounded p-0.5 text-slate-400 hover:bg-white/5 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          {dropdownOpen && (
            <div className="gv-glass-dense gv-scroll absolute left-0 right-0 top-12 z-50 max-h-[420px] overflow-y-auto rounded-[12px] p-2.5">
              {/* Category Pills */}
              <div className="mb-2 flex flex-wrap gap-1 border-b border-white/[0.07] pb-2">
                {SEARCH_CATEGORIES.map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setCategory(cat.id)}
                    className={cn(
                      "rounded-full border px-2 py-0.5 text-[10px] font-medium transition-colors duration-150",
                      category === cat.id
                        ? "border-[#22D3EE]/45 bg-[#22D3EE]/12 text-[#22D3EE]"
                        : "border-white/[0.06] bg-white/[0.02] text-slate-400 hover:text-slate-200"
                    )}
                  >
                    {cat.label}
                  </button>
                ))}
              </div>

              {/* Empty Query State: Recent Searches & Landmark Suggestions */}
              {query.trim().length < 2 && category === "all" && (
                <div className="space-y-2.5">
                  {recentSearches.length > 0 && (
                    <div>
                      <div className="flex items-center justify-between px-1.5 py-1 text-[10px] font-medium uppercase tracking-wider text-slate-400">
                        <span className="flex items-center gap-1">
                          <Clock3 className="h-3 w-3" /> Recent Searches
                        </span>
                        <button
                          type="button"
                          onClick={clearRecents}
                          className="text-[10px] text-slate-500 hover:text-slate-300"
                        >
                          Clear
                        </button>
                      </div>
                      {recentSearches.map((r) => (
                        <button
                          key={r.id}
                          type="button"
                          onClick={() => {
                            const found = r.destId
                              ? suggestedLandmarks.find((d) => d.id === r.destId)
                              : undefined;
                            if (found) onSelectDestination(found);
                            else onFlyToPlace({ name: r.label, lat: r.lat, lng: r.lng, zoom: 14, showPhoto: true });
                            setDropdownOpen(false);
                          }}
                          className="flex w-full items-center justify-between rounded-[8px] px-2 py-1.5 text-left text-[12px] text-slate-200 transition-colors hover:bg-white/[0.06]"
                        >
                          <div className="min-w-0 pr-2">
                            <div className="truncate font-medium">{r.label}</div>
                            <div className="truncate text-[10px] text-slate-400">{r.subtitle}</div>
                          </div>
                          <span className="tabular-data shrink-0 font-mono text-[10px] text-slate-400">
                            {formatCoordinates(r.lat, r.lng)}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}

                  <div>
                    <div className="px-1.5 py-1 text-[10px] font-medium uppercase tracking-wider text-slate-400">
                      Suggested Landmarks · {activeCity.name}
                    </div>
                    {suggestedLandmarks.slice(0, 6).map((d) => (
                      <button
                        key={d.id}
                        type="button"
                        onClick={() => {
                          pushRecent({
                            id: d.id,
                            label: d.name,
                            subtitle: d.districtName,
                            lat: d.lat,
                            lng: d.lng,
                            destId: d.id,
                          });
                          onSelectDestination(d);
                          setDropdownOpen(false);
                        }}
                        className="flex w-full items-center justify-between rounded-[8px] px-2 py-1.5 text-left text-[12px] text-slate-200 transition-colors hover:bg-white/[0.06]"
                      >
                        <div className="min-w-0 pr-2">
                          <div className="truncate font-medium text-white">{d.name}</div>
                          <div className="truncate text-[10px] text-slate-400">
                            {d.category} · {d.districtName}
                          </div>
                        </div>
                        <span className="tabular-data shrink-0 font-mono text-[10px] text-[#22D3EE]">
                          {d.elevationMeters > 0 ? `${d.elevationMeters} m` : formatCoordinates(d.lat, d.lng)}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Active Search Results */}
              {results && (query.trim().length >= 2 || category !== "all") && (
                <div className="space-y-2">
                  {results.localDestinations.length > 0 && (
                    <div>
                      <div className="px-1.5 py-1 text-[10px] font-medium uppercase tracking-wider text-slate-400">
                        Digital Twin Landmarks
                      </div>
                      {results.localDestinations.slice(0, 6).map((d) => (
                        <button
                          key={d.id}
                          type="button"
                          onClick={() => {
                            pushRecent({
                              id: d.id,
                              label: d.name,
                              subtitle: d.districtName,
                              lat: d.lat,
                              lng: d.lng,
                              destId: d.id,
                            });
                            onSelectDestination(d);
                            setDropdownOpen(false);
                          }}
                          className="flex w-full items-center justify-between rounded-[8px] px-2 py-1.5 text-left text-[12px] text-slate-200 hover:bg-white/[0.06]"
                        >
                          <div className="flex min-w-0 items-center gap-2 pr-2">
                            <MapPin className="h-3.5 w-3.5 shrink-0 text-[#22D3EE]" />
                            <div className="min-w-0">
                              <div className="truncate font-medium text-white">{d.name}</div>
                              <div className="truncate text-[10px] text-slate-400">
                                {d.districtName} · {formatCoordinates(d.lat, d.lng)}
                              </div>
                            </div>
                          </div>
                          {d.elevationMeters > 0 && (
                            <span className="tabular-data shrink-0 font-mono text-[10px] text-[#34D399]">
                              {d.elevationMeters} m
                            </span>
                          )}
                        </button>
                      ))}
                    </div>
                  )}

                  {results.localRoads.length > 0 && (
                    <div>
                      <div className="px-1.5 py-1 text-[10px] font-medium uppercase tracking-wider text-slate-400">
                        Road &amp; Bridge Corridors
                      </div>
                      {results.localRoads.map((r) => (
                        <button
                          key={r.id}
                          type="button"
                          onClick={() => {
                            pushRecent({
                              id: r.id,
                              label: r.name,
                              subtitle: `${r.roadClass} · ${r.lengthKm} km`,
                              lat: r.lat,
                              lng: r.lng,
                            });
                            onFlyToPlace({ name: r.name, lat: r.lat, lng: r.lng, zoom: 14.2 });
                            setDropdownOpen(false);
                          }}
                          className="flex w-full items-center justify-between rounded-[8px] px-2 py-1.5 text-left text-[12px] text-slate-200 hover:bg-white/[0.06]"
                        >
                          <div className="flex min-w-0 items-center gap-2 pr-2">
                            <RouteIcon className="h-3.5 w-3.5 shrink-0 text-[#38BDF8]" />
                            <div className="min-w-0">
                              <div className="truncate font-medium text-white">{r.name}</div>
                              <div className="truncate text-[10px] text-slate-400">
                                {r.roadClass} · {r.lengthKm} km
                              </div>
                            </div>
                          </div>
                          <span className="tabular-data shrink-0 font-mono text-[10px] text-slate-400">
                            {formatCoordinates(r.lat, r.lng)}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}

                  {results.localNodes.length > 0 && (
                    <div>
                      <div className="px-1.5 py-1 text-[10px] font-medium uppercase tracking-wider text-slate-400">
                        Regions &amp; Areas
                      </div>
                      {results.localNodes.slice(0, 5).map((n) => (
                        <button
                          key={n.id}
                          type="button"
                          onClick={() => {
                            if (n.level === "city") onSelectCity(n.slug);
                            else
                              onFlyToPlace({
                                name: n.name,
                                lat: n.center[1],
                                lng: n.center[0],
                                zoom: n.defaultZoom,
                              });
                            setDropdownOpen(false);
                          }}
                          className="flex w-full items-center justify-between rounded-[8px] px-2 py-1.5 text-left text-[12px] text-slate-200 hover:bg-white/[0.06]"
                        >
                          <div className="flex min-w-0 items-center gap-2 pr-2">
                            <Layers className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                            <span className="truncate font-medium">{n.name}</span>
                          </div>
                          <span className="font-mono text-[10px] uppercase text-[#22D3EE]">
                            {n.level}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}

                  {results.globalPlaces.length > 0 && (
                    <div>
                      <div className="px-1.5 py-1 text-[10px] font-medium uppercase tracking-wider text-slate-400">
                        OpenStreetMap via Photon
                      </div>
                      {results.globalPlaces.map((g) => (
                        <button
                          key={g.id}
                          type="button"
                          onClick={() => {
                            pushRecent({
                              id: g.id,
                              label: g.name,
                              subtitle: g.displayName,
                              lat: g.lat,
                              lng: g.lng,
                            });
                            onFlyToPlace({ name: g.name, lat: g.lat, lng: g.lng, zoom: 13.5, showPhoto: true });
                            setDropdownOpen(false);
                          }}
                          className="flex w-full items-center justify-between rounded-[8px] px-2 py-1.5 text-left text-[12px] text-slate-200 hover:bg-white/[0.06]"
                        >
                          <div className="min-w-0 pr-2">
                            <div className="truncate font-medium text-slate-100">{g.name}</div>
                            <div className="truncate text-[10px] text-slate-400">{g.displayName}</div>
                          </div>
                          <span className="tabular-data shrink-0 font-mono text-[10px] text-[#38BDF8]">
                            {g.lat.toFixed(2)}, {g.lng.toFixed(2)}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}

                  {results.localNodes.length === 0 &&
                    results.localDestinations.length === 0 &&
                    results.localRoads.length === 0 &&
                    results.globalPlaces.length === 0 && (
                      <div className="px-3 py-4 text-center text-[12px] text-slate-400">
                        No matching locations found for &ldquo;{query}&rdquo;.
                      </div>
                    )}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
