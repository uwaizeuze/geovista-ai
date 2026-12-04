"use client";

import { useEffect, useId, useRef, useState } from "react";
import {
  Bookmark, BookmarkCheck, Box, ChevronDown, ChevronUp, ExternalLink, GripHorizontal, Image as ImageIcon,
  Loader2, MapPin, Navigation, Route, Share2, Sparkles, Thermometer, X,
} from "lucide-react";
import { motion, useDragControls, useReducedMotion } from "motion/react";
import { destinationLabel, osmPoiLabel } from "@/components/map/PlaceLabels";
import { loadPlacePhoto } from "@/components/map/place-photo";
import { DataFreshness, ProvenanceTag } from "@/components/ui/DataFreshness";
import { type NearbyDiscoveryResult } from "@/lib/nearby-discovery";
import type {
  DestinationRecord, LiveWeatherIntelligence, LocalEventRecord, OsmPoiRecord, PlaceImageInfo, RouteResult,
  TrafficIntelligenceBundle,
} from "@/lib/types/geo";
import { cn, formatCoordinates, haversineDistanceKm } from "@/lib/utils";

interface LandmarkPopupProps {
  destination: DestinationRecord;
  cityCenter: [number, number];
  weather: LiveWeatherIntelligence | null;
  traffic: TrafficIntelligenceBundle | null;
  events: LocalEventRecord[];
  tempUnit: "C" | "F";
  leftPanelOpen?: boolean;
  isSaved: boolean;
  activeRoute?: RouteResult | null;
  poiDetails?: OsmPoiRecord;
  onClose: () => void;
  onInspect3D: (dest: DestinationRecord) => void;
  onGetDirections: (dest: DestinationRecord) => Promise<void>;
  onAskAI: (prompt: string) => void;
  onToggleSave: (dest: DestinationRecord) => Promise<void>;
  onSelectNearby: (dest: DestinationRecord) => void;
  onSelectNearbyPoi?: (poi: OsmPoiRecord) => void;
}

const tabs = ["Overview", "Photos", "Nearby", "History", "Travel", "Reviews"] as const;
const buttonClass = "gv-focus inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-white/10 bg-[#162131] px-2.5 text-[11px] font-medium text-slate-200 hover:border-cyan-300/40 hover:text-white disabled:opacity-60";
const coordinatesLink = (lat: number, lng: number) =>
  `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=16/${lat}/${lng}`;

export function LandmarkPopup({
  destination, cityCenter, weather, traffic, events, tempUnit, leftPanelOpen = true, isSaved, activeRoute,
  poiDetails, onClose, onInspect3D, onGetDirections, onAskAI, onToggleSave, onSelectNearby, onSelectNearbyPoi,
}: LandmarkPopupProps) {
  const [tab, setTab] = useState<typeof tabs[number]>("Overview");
  const [collapsed, setCollapsed] = useState(false);
  const [nearby, setNearby] = useState<NearbyDiscoveryResult | null | undefined>(undefined);
  const [image, setImage] = useState<PlaceImageInfo | null | undefined>(undefined);
  const [routing, setRouting] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const dragBounds = useRef<HTMLDivElement>(null);
  const dragControls = useDragControls();
  const reducedMotion = useReducedMotion();
  const tabId = useId();
  const { id, lat, lng, name, slug } = destination;

  useEffect(() => {
    let cancelled = false;
    void loadPlacePhoto({ name, slug, lat, lng }).then((photo) => {
      if (!cancelled) setImage(photo);
    });
    return () => { cancelled = true; };
  }, [name, slug, lat, lng]);

  const shouldLoadNearby = tab === "Nearby" && !collapsed && nearby === undefined;
  useEffect(() => {
    if (!shouldLoadNearby) return;
    const controller = new AbortController();
    void fetch(`/api/geo/nearby?lat=${lat}&lng=${lng}&radiusKm=5&category=all`, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("Nearby data unavailable");
        return await response.json() as NearbyDiscoveryResult;
      })
      .then((data) => {
        if (!controller.signal.aborted) setNearby(data);
      })
      .catch(() => {
        if (!controller.signal.aborted) setNearby(null);
      });
    return () => controller.abort();
  }, [shouldLoadNearby, lat, lng]);

  const distance = haversineDistanceKm(cityCenter[1], cityCenter[0], lat, lng);
  const nearbyEvents = events.filter((event) => haversineDistanceKm(lat, lng, event.lat, event.lng) <= 4);
  const areaTemperature = weather?.current.temperatureC;
  const weatherLabel = typeof areaTemperature === "number" && Number.isFinite(areaTemperature)
    ? `${tempUnit === "F" ? Math.round(areaTemperature * 9 / 5 + 32) : Math.round(areaTemperature * 10) / 10}°${tempUnit} · ${weather?.current.conditionLabel}`
    : "Unavailable";
  const trafficLabel = traffic?.coverageStatus === "simulated" ? "Simulated"
    : traffic?.coverageStatus === "live" || traffic?.coverageStatus === "partial" ? "Provider probes" : "Unavailable";
  const tags = poiDetails?.tags;
  const displayName = poiDetails ? osmPoiLabel(poiDetails) : destinationLabel(destination);
  const names = [
    { language: "Kashmiri", value: tags?.["name:ks"] },
    { language: "Urdu", value: tags?.["name:ur"] },
    { language: "Hindi", value: tags?.["name:hi"] },
  ].filter((entry) => entry.value && entry.value !== name);
  const fee = tags?.charge || (tags?.fee === "no" ? "Free entry listed" : tags?.fee === "yes" ? "Fee applies" : null);
  const route = activeRoute && haversineDistanceKm(lat, lng, activeRoute.destination.lat, activeRoute.destination.lng) < 0.15 ? activeRoute : null;
  const visitHours = tags?.opening_hours || destination.visitingHours;
  const displayHours = /^(unknown|check local hours|not available)$/i.test(visitHours.trim()) ? null : visitHours;

  async function sharePlace() {
    const url = coordinatesLink(lat, lng);
    try {
      if (navigator.share) {
        await navigator.share({ title: name, url });
        return;
      }
      await navigator.clipboard.writeText(url);
      setAnnouncement("Location link copied.");
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return;
      setAnnouncement("Copy the map link from the Travel tab.");
    }
  }

  async function getDirections() {
    setRouting(true);
    try {
      await onGetDirections(destination);
    } catch {
      setAnnouncement("Directions could not be opened.");
    } finally {
      setRouting(false);
    }
  }

  return (
    <div ref={dragBounds} className="pointer-events-none fixed inset-x-3 bottom-3 top-[104px] z-30 md:top-[76px]">
      <motion.div
        drag
        dragControls={dragControls}
        dragListener={false}
        dragConstraints={dragBounds}
        dragMomentum={false}
        dragElastic={0}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: reducedMotion ? 0 : 0.18 }}
        role="dialog"
        aria-labelledby={`${tabId}-name`}
        onPointerDown={(event) => event.stopPropagation()}
        onTouchStart={(event) => event.stopPropagation()}
        onClick={(event) => event.stopPropagation()}
        onDoubleClick={(event) => event.stopPropagation()}
        className={cn(
          "gv-glass-dense pointer-events-auto fixed inset-x-3 bottom-[var(--gv-bottom-sheet-offset,4.5rem)] mx-auto flex max-h-[min(70dvh,43rem)] max-w-lg flex-col overflow-hidden rounded-2xl border border-white/12 bg-[#162131]/95 shadow-2xl md:right-auto md:mx-0 md:w-[360px] xl:w-[400px]",
          leftPanelOpen ? "md:left-[var(--gv-place-left,19.5rem)]" : "md:left-4"
        )}
      >
        <div className="flex shrink-0 items-center gap-1 border-b border-white/[0.08] px-2 py-1">
          <div
            className="flex min-h-8 flex-1 touch-none cursor-grab select-none items-center gap-2 rounded-lg px-2 text-xs text-slate-300 hover:bg-white/5 active:cursor-grabbing"
            onPointerDown={(event) => {
              event.stopPropagation();
              dragControls.start(event);
            }}
          >
            <GripHorizontal className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
            {collapsed ? <span className="line-clamp-1 text-left">{displayName}</span> : <span>Move place card</span>}
          </div>
          <button type="button" onClick={() => setCollapsed((value) => !value)} aria-expanded={!collapsed} aria-label={collapsed ? "Expand place card" : "Collapse place card"} className="gv-focus grid h-8 w-8 place-items-center rounded-lg text-slate-300 hover:bg-white/10">
            {collapsed ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </button>
          <button type="button" onClick={onClose} aria-label="Close location details" className="gv-focus grid h-8 w-8 place-items-center rounded-lg text-slate-300 hover:bg-white/10">
            <X className="h-4 w-4" />
          </button>
        </div>
        {collapsed && <h2 id={`${tabId}-name`} className="sr-only">{displayName}</h2>}
        {!collapsed && (
          <div className="gv-scroll min-h-0 overflow-y-auto overscroll-contain">
            {(image || image === undefined) && (
              <div className={cn("relative bg-[#162131]", tab === "Photos" ? "h-56" : "h-36")}>
                {image ? (
                  <>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={image.imageUrl} alt={image.title} onError={() => setImage(null)} decoding="async" className="h-full w-full object-cover" />
                    <a href={image.sourceUrl} target="_blank" rel="noopener noreferrer" onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()} className="gv-focus absolute bottom-2 right-2 inline-flex max-w-[90%] items-center gap-1 rounded-md bg-[#080D16]/95 px-2 py-1 text-[10px] text-slate-100">
                      <span className="truncate">{image.isNearby ? `Nearby photo · ${image.title}` : image.attribution}</span><ExternalLink className="h-3 w-3 shrink-0" aria-hidden="true" />
                    </a>
                  </>
                ) : <div className="h-full motion-safe:animate-pulse bg-white/[0.05]" aria-hidden="true" />}
              </div>
            )}
            <div className="px-3.5 pb-3 pt-3">
              <div className="flex flex-wrap items-center gap-2 text-[11px] text-sky-200">
                <span className="capitalize">{destination.category}</span><ProvenanceTag provenance={destination.provenance} />
              </div>
              <h2 id={`${tabId}-name`} className="mt-1 break-words text-xl font-semibold leading-tight text-slate-50">{displayName}</h2>
              <p className="mt-1 flex flex-wrap gap-x-2 text-xs text-slate-400">
                <span>{destination.districtName}</span>
                {destination.elevationMeters > 0 && <span>{destination.elevationMeters} m elevation</span>}
              </p>
              <div className="mt-3 flex flex-wrap items-center gap-1.5" aria-label="Place actions">
                <button type="button" onClick={() => void getDirections()} disabled={routing} className="gv-focus inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-cyan-300 px-2.5 text-[11px] font-semibold text-[#080D16] hover:bg-cyan-200 disabled:opacity-60">
                  {routing ? <Loader2 className="h-3.5 w-3.5 motion-safe:animate-spin" /> : <Route className="h-3.5 w-3.5" />} Directions
                </button>
                {destination.has3dTwin && <button type="button" onClick={() => onInspect3D(destination)} className={buttonClass}><Box className="h-3.5 w-3.5" />3D</button>}
                <button type="button" onClick={() => onAskAI(`What can you tell me about ${name} and what’s nearby?`)} className={buttonClass}><Sparkles className="h-3.5 w-3.5" />Ask AI</button>
                <button type="button" onClick={() => void onToggleSave(destination)} aria-label={isSaved ? "Remove saved place" : "Save place"} aria-pressed={isSaved} className={buttonClass}>{isSaved ? <BookmarkCheck className="h-3.5 w-3.5 text-emerald-300" /> : <Bookmark className="h-3.5 w-3.5" />}</button>
                <button type="button" onClick={() => void sharePlace()} aria-label="Share place" className={buttonClass}><Share2 className="h-3.5 w-3.5" /></button>
              </div>
              <p role="status" className={announcement ? "mt-1.5 text-xs text-slate-300" : "sr-only"}>{announcement}</p>

              <div role="tablist" aria-label="Place details" className="gv-scroll mt-3 flex gap-0.5 overflow-x-auto border-b border-white/10">
                {tabs.map((item, index) => (
                  <button
                    key={item}
                    type="button"
                    role="tab"
                    id={`${tabId}-tab-${index}`}
                    aria-selected={tab === item}
                    tabIndex={tab === item ? 0 : -1}
                    aria-controls={`${tabId}-content`}
                    onClick={() => setTab(item)}
                    onKeyDown={(event) => {
                      const next = event.key === "ArrowRight" ? (index + 1) % tabs.length
                        : event.key === "ArrowLeft" ? (index + tabs.length - 1) % tabs.length
                          : event.key === "Home" ? 0 : event.key === "End" ? tabs.length - 1 : null;
                      if (next === null) return;
                      event.preventDefault();
                      setTab(tabs[next]);
                      event.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
                    }}
                    className={cn("gv-focus min-h-9 shrink-0 border-b-2 px-2 text-[11px] font-medium hover:text-slate-100", tab === item ? "border-cyan-300 text-cyan-200" : "border-transparent text-slate-400")}
                  >
                    {item}
                  </button>
                ))}
              </div>

              <div id={`${tabId}-content`} role="tabpanel" aria-labelledby={`${tabId}-tab-${tabs.indexOf(tab)}`} tabIndex={0} className="gv-focus min-h-16 space-y-2 rounded-lg pt-3 text-xs leading-relaxed text-slate-300">
                {tab === "Overview" && (
                  <>
                    <p>{destination.summary}</p>
                    {names.length > 0 && <dl className="flex flex-wrap gap-x-4">{names.map((entry) => <div key={entry.language}><dt className="text-[10px] text-slate-400">{entry.language}</dt><dd dir="auto">{entry.value}</dd></div>)}</dl>}
                    <div className="grid grid-cols-2 gap-2">
                      <div className="min-w-0 rounded-lg bg-[#162131] p-2">
                        <p className="flex items-center gap-1 text-[10px] text-slate-400"><Thermometer className="h-3 w-3 text-cyan-300" />Area weather</p>
                        <p className="mt-0.5 font-medium text-slate-100">{weatherLabel}</p>
                        {weather && <DataFreshness status={weather.freshness} timestamp={weather.fetchedAt} source={weather.provider} compact />}
                      </div>
                      <div className="min-w-0 rounded-lg bg-[#162131] p-2">
                        <p className="flex items-center gap-1 text-[10px] text-slate-400"><Navigation className="h-3 w-3 text-sky-300" />Area traffic</p>
                        <p className="mt-0.5 font-medium text-slate-100">{trafficLabel}</p>
                        {traffic && <DataFreshness status={traffic.freshness} timestamp={traffic.fetchedAt} source={traffic.provider} compact />}
                      </div>
                    </div>
                    {nearbyEvents[0] && <p className="rounded-lg border border-emerald-300/20 bg-emerald-300/5 p-2">{nearbyEvents[0].title}</p>}
                  </>
                )}
                {tab === "Photos" && (
                  image ? <div><p className="font-medium text-slate-100">{image.title}</p><p>{image.isNearby ? "Photograph of a nearby location" : image.attribution}</p></div>
                    : image === undefined ? <p>Loading photograph</p>
                      : <p className="flex items-center gap-2"><ImageIcon className="h-4 w-4" aria-hidden="true" />No sourced photograph is available for this place.</p>
                )}
                {tab === "Nearby" && (
                  nearby === undefined ? <p className="flex items-center gap-2"><Loader2 className="h-4 w-4 motion-safe:animate-spin" aria-hidden="true" />Finding nearby places</p>
                    : !nearby ? <p>Nearby places are temporarily unavailable.</p>
                      : <>
                        {nearby.localNearby.filter((place) => place.id !== id).slice(0, 5).map((place) => (
                          <button key={place.id} type="button" onClick={() => onSelectNearby(place)} className="gv-focus flex min-h-9 w-full items-center justify-between gap-2 rounded-lg bg-[#162131] px-2.5 text-left hover:text-white">
                            <span>{destinationLabel(place)}</span><span className="shrink-0 text-slate-400">{place.distanceKm.toFixed(1)} km</span>
                          </button>
                        ))}
                        {nearby.osmNearby.filter((place) => place.id !== id && place.name !== name).slice(0, 5).map((place) => (
                          <button key={place.id} type="button" disabled={!onSelectNearbyPoi} onClick={() => onSelectNearbyPoi?.(place)} className="gv-focus flex min-h-9 w-full items-center justify-between gap-2 rounded-lg bg-[#162131] px-2.5 text-left enabled:hover:text-white">
                            <span>{osmPoiLabel(place)}</span><span className="shrink-0 text-slate-400">{place.distanceKm.toFixed(1)} km</span>
                          </button>
                        ))}
                        {nearby.coverage.state === "unavailable" && <p className="text-amber-200">OpenStreetMap nearby data is temporarily unavailable.</p>}
                        {nearby.coverage.state === "available" && nearby.localNearby.length === 0 && nearby.osmNearby.length === 0 && <p>No mapped places returned within 5 km.</p>}
                        {nearby.coverage.fetchedAt && <DataFreshness status={nearby.coverage.freshness} timestamp={nearby.coverage.fetchedAt} source={nearby.coverage.source} compact />}
                      </>
                )}
                {tab === "History" && (
                  <>
                    <p>{destination.description || "No history is documented in this place record."}</p>
                    {image && !image.isNearby && <a href={image.sourceUrl} target="_blank" rel="noopener noreferrer" onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()} className="gv-focus inline-flex items-center gap-1 text-cyan-200 hover:underline">{image.attribution}<ExternalLink className="h-3 w-3" /></a>}
                  </>
                )}
                {tab === "Travel" && (
                  <dl className="space-y-2">
                    <div className="flex items-start gap-2"><MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-cyan-300" /><div><dt className="sr-only">Coordinates</dt><dd><a href={coordinatesLink(lat, lng)} target="_blank" rel="noopener noreferrer" onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()} className="gv-focus text-cyan-200 hover:underline">{formatCoordinates(lat, lng)}</a>{distance >= 0.1 && ` · ${distance.toFixed(1)} km straight-line from map area`}</dd></div></div>
                    {route && route.freshness !== "unavailable" && <div><dt className="text-[10px] text-slate-400">Selected route</dt><dd>{route.distanceKm.toFixed(1)} km · {Math.round(route.trafficAdjustedMinutes ?? route.durationMinutes)} min estimated</dd></div>}
                    <div><dt className="text-[10px] text-slate-400">Listed visiting hours</dt><dd>{displayHours ?? "Unavailable"}</dd></div>
                    <div><dt className="text-[10px] text-slate-400">Entry fee</dt><dd>{fee ?? "Unavailable"}</dd></div>
                    {tags?.wheelchair && <div><dt className="text-[10px] text-slate-400">Wheelchair access</dt><dd className="capitalize">{tags.wheelchair}</dd></div>}
                  </dl>
                )}
                {tab === "Reviews" && <p>Verified reviews and review counts are unavailable for this place.</p>}
              </div>
            </div>
          </div>
        )}
      </motion.div>
    </div>
  );
}
