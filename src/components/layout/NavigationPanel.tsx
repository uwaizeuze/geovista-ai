"use client";

import dynamic from "next/dynamic";
import type { PreviewPin } from "@/components/map/MiniMap";
import { loadPlacePhoto } from "@/components/map/place-photo";
import type { TrafficIntelligenceBundle, PlaceImageInfo } from "@/lib/types/geo";
import { PanelGrip } from "@/components/ui/PanelGrip";
import { useEffect, useEffectEvent, useId, useRef, useState } from "react";
import { Bike, CarFront, Footprints, LocateFixed, MapPin, Maximize2, Navigation, Plus, Route as RouteIcon, TrainFront, X } from "lucide-react";
import type { RouteMode, RouteResult, RouteWaypoint } from "@/lib/types/geo";
import { DataFreshness } from "@/components/ui/DataFreshness";

const MiniMap=dynamic(()=>import("@/components/map/MiniMap"),{ssr:false,loading:()=> <div className="my-3 h-48 rounded-lg bg-slate-800" role="status">Loading map...</div>});
interface NavigationPanelProps {
  traffic:TrafficIntelligenceBundle;
  initialOrigin?:RouteWaypoint|null;
  onStart: () => void;
  onExpand?: () => void;
  mapCenter:[number,number];
  accuracy?:number;
  activeRoute: RouteResult | null;
  destination?: RouteWaypoint | null;
  userLocation?: { lat: number; lng: number } | null;
  onRequestLocation?: () => void;
  onRoute: (route: RouteResult | null) => void;
  onClose: () => void;
}

const modes = [
  { mode: "driving", label: "Drive", icon: CarFront },
  { mode: "walking", label: "Walk", icon: Footprints },
  { mode: "cycling", label: "Cycle", icon: Bike },
  { mode: "transit", label: "Transit", icon: TrainFront },
] as const;

const fieldStyle = "gv-focus w-full rounded-lg border border-white/10 bg-[#080D16] px-3 py-2.5 text-sm text-slate-100 placeholder:text-slate-500";
const controlStyle = "gv-focus rounded-lg border border-white/10 px-2.5 py-2 text-xs font-medium text-slate-200 transition hover:border-cyan-300/40 disabled:opacity-40";

function StopInput({ label, place, onChange }: {
  label: string;
  place: RouteWaypoint | null;
  onChange: (place: RouteWaypoint | null) => void;
}) {
  const listId = useId();
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<{ query: string; places: RouteWaypoint[]; error?: string } | null>(null);
  const [open, setOpen] = useState(false);
  const [cursor, setCursor] = useState(0);
  const term = query.trim();
  const options = results?.query === term ? results.places : [];
  const searching = !place && term.length >= 2 && results?.query !== term;

  useEffect(() => {
    if (place || term.length < 2) return;
    const controller = new AbortController();
    const timeout = window.setTimeout(async () => {
      try {
        const response = await fetch(`/api/geo/search?q=${encodeURIComponent(term)}&category=all`, { signal: controller.signal });
        if (!response.ok) throw new Error("Search unavailable");
        const data = await response.json() as {
          localDestinations?: RouteWaypoint[];
          globalPlaces?: RouteWaypoint[];
          localNodes?: { name: string; center: [number, number] }[];
        };
        const distinct = new Map<string, RouteWaypoint>();
        for (const option of [
          ...(data.localDestinations ?? []),
          ...(data.localNodes ?? []).map(({ name, center: [lng, lat] }) => ({ name, lat, lng })),
          ...(data.globalPlaces ?? []),
        ]) {
          if (!option.name || !Number.isFinite(option.lat) || !Number.isFinite(option.lng)) continue;
          distinct.set(`${option.name.toLowerCase()}:${option.lat.toFixed(3)}:${option.lng.toFixed(3)}`, option);
        }
        if (!controller.signal.aborted) setResults({ query: term, places: [...distinct.values()].slice(0, 6) });
      } catch {
        if (!controller.signal.aborted) setResults({ query: term, places: [], error: "Search temporarily unavailable." });
      }
    }, 280);
    return () => { window.clearTimeout(timeout); controller.abort(); };
  }, [term, place]);

  function pick(option: RouteWaypoint) {
    onChange(option);
    setQuery("");
    setOpen(false);
  }

  const expanded = open && !place && term.length >= 2;
  return (
    <div className="relative min-w-0">
      <label htmlFor={`${listId}-input`} className="mb-1 block text-xs font-medium text-slate-300">{label}</label>
      <input
        id={`${listId}-input`}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={expanded}
        aria-controls={listId}
        aria-activedescendant={expanded && options[cursor] ? `${listId}-${cursor}` : undefined}
        value={place?.name ?? query}
        onFocus={() => setOpen(true)}
        onBlur={(event) => { if (!event.currentTarget.parentElement?.contains(event.relatedTarget)) setOpen(false); }}
        onChange={(event) => { setQuery(event.target.value); setCursor(0); setOpen(true); onChange(null); }}
        onKeyDown={(event) => {
          if (event.key === "Escape" && expanded) { event.stopPropagation(); setOpen(false); }
          if (!options.length) return;
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            setOpen(true);
            setCursor((current) => (current + (event.key === "ArrowDown" ? 1 : options.length - 1)) % options.length);
          } else if (event.key === "Enter" && expanded && options[cursor]) {
            event.preventDefault();
            pick(options[cursor]);
          }
        }}
        placeholder="Search for a place"
        autoComplete="off"
        className={fieldStyle}
      />
      {expanded && (
        <div className="mt-1 rounded-lg border border-white/10 bg-[#080D16] p-1">
          <ul id={listId} role="listbox" aria-label={`${label} results`}>
            {options.map((option, index) => (
              <li key={`${option.name}:${option.lat}:${option.lng}`} id={`${listId}-${index}`} role="option" aria-selected={cursor === index}>
                <button type="button" tabIndex={-1} onMouseDown={(event) => event.preventDefault()} onClick={() => pick(option)}
                  className={`gv-focus flex w-full items-center gap-2 rounded-md px-2 py-2 text-left text-xs ${cursor === index ? "bg-cyan-400/10 text-cyan-100" : "text-slate-300 hover:bg-white/5"}`}>
                  <MapPin className="size-3 shrink-0" aria-hidden="true" />
                  <span>{option.name}</span>
                </button>
              </li>
            ))}
          </ul>
          {!options.length && <p role="status" className="p-2 text-xs text-slate-400">{searching ? "Searching…" : results?.error || "No matching places."}</p>}
        </div>
      )}
    </div>
  );
}

function StopPhoto({place}:{place:RouteWaypoint}) {
  const [photo,setPhoto]=useState<PlaceImageInfo|null>();
  const {name,lat,lng}=place;
  useEffect(()=>{let current=true;void loadPlacePhoto({name,lat,lng}).then(result=>{if(current)setPhoto(result)});return ()=>{current=false}},[name,lat,lng]);
  return <figure className="w-32 shrink-0 text-xs">
    {photo ? <a href={photo.sourceUrl} target="_blank" rel="noreferrer">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className="h-16 w-full rounded-lg object-cover" src={photo.thumbnailUrl||photo.imageUrl} alt={photo.title} onError={()=>setPhoto(null)} />
      <span className="block truncate text-slate-400" title={photo.attribution}>{photo.isNearby?"Nearby photo":"Place photo"} / {photo.attribution}</span></a> :
      <span className="grid h-16 place-items-center rounded-lg bg-slate-800 text-slate-300">{photo===undefined?"Loading photo...":"Photo unavailable"}</span>}
    <figcaption>{name}</figcaption></figure>
}

export function NavigationPanel({ traffic, initialOrigin, onStart, onExpand, mapCenter, accuracy, activeRoute, destination, userLocation, onRequestLocation, onRoute, onClose }: NavigationPanelProps) {
  const [draftRoute, setDraftRoute] = useState<RouteResult | null>();
  const previewRoute = draftRoute === undefined ? activeRoute : draftRoute;
  const [modeOverride, setMode] = useState<RouteMode>();
  const [originOverride, setOrigin] = useState<RouteWaypoint | null>();
  const [destinationOverride, setDestination] = useState<RouteWaypoint | null>();
  const [stopOverrides, setStops] = useState<(RouteWaypoint | null)[]>();
  const [usingGps, setUsingGps] = useState(false);
  const [pendingKey,setPendingKey]=useState<string|null>(null);
  const [error, setError] = useState<string>();
  const [autoRefresh, setAutoRefresh] = useState(true);
  const routeRequest = useRef<AbortController | null>(null);
  const mode = modeOverride ?? previewRoute?.mode ?? "driving";
  const origin = usingGps
    ? userLocation ? { name: "My location", ...userLocation } : null
    : originOverride === undefined ? initialOrigin ?? previewRoute?.origin ?? (userLocation?{name:"My location",...userLocation}:null) : originOverride;
  const end = destinationOverride === undefined ? destination ?? previewRoute?.destination ?? null : destinationOverride;
  const stops = stopOverrides ?? previewRoute?.waypoints ?? [];
  const via = mode === "transit" ? [] : stops;
  const routeReady = Boolean(origin && end && via.every(Boolean));
  const alternatives = previewRoute?.alternatives ?? [];
  const matchesRoute = Boolean(previewRoute && origin && end && (previewRoute.mode ?? "driving") === mode
    && origin.lat === previewRoute.origin.lat && origin.lng === previewRoute.origin.lng
    && end.lat === previewRoute.destination.lat && end.lng === previewRoute.destination.lng
    && via.length === (previewRoute.waypoints?.length ?? 0)
    && via.every((stop, index) => stop?.lat === previewRoute.waypoints?.[index]?.lat && stop?.lng === previewRoute.waypoints?.[index]?.lng));
  const pins:PreviewPin[]=[];
  if(origin)pins.push({...origin,id:"origin",kind:"origin"});
  via.forEach((p,i)=>{if(p)pins.push({...p,id:"stop-"+i,kind:"stop"})});
  if(end)pins.push({...end,id:"destination",kind:"destination"});
  const requestKey=JSON.stringify([mode,origin?.lat,origin?.lng,end?.lat,end?.lng,via.map(p=>p && [p.lat,p.lng])]);
  const busy=pendingKey===requestKey;
  const autoCalculate=useEffectEvent(()=>{if(routeReady && !matchesRoute)void calculate(false)});
  useEffect(()=>{
    const timer=window.setTimeout(() => autoCalculate(), 350);
    return ()=>{clearTimeout(timer);routeRequest.current?.abort();routeRequest.current=null};
  },[requestKey]);
  const [pinField,setPinField]=useState<"origin"|"destination">("destination");
  const canRefreshTraffic = matchesRoute && mode === "driving" && previewRoute?.trafficAdjustedMinutes != null;
  const usableRoute = matchesRoute && previewRoute && previewRoute.freshness !== "unavailable" && previewRoute.geometry.length >= 2 ? previewRoute : null;

  async function calculate(forceRefresh: boolean) {
    if (!origin || !end || routeRequest.current || !routeReady) return;
    const controller = new AbortController();
    routeRequest.current = controller;
    setPendingKey(requestKey);
    setError(undefined);
    try {
      const response = await fetch("/api/geo/route", {
        method: "POST",
        signal: controller.signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          originLat: origin.lat, originLng: origin.lng, originName: origin.name.slice(0, 120),
          destLat: end.lat, destLng: end.lng, destName: end.name.slice(0, 120),
          waypoints: via.flatMap((stop) => stop ? [{ ...stop, name: stop.name.slice(0, 120) }] : []),
          mode, forceRefresh,
        }),
      });
      if (!response.ok) {
        throw new Error(response.status === 429 ? "Too many route requests. Try again shortly." : "Could not calculate a route.");
      }
      const route = await response.json() as RouteResult;
      if (!controller.signal.aborted) setDraftRoute(route);
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Route request failed.");
    } finally {
      if (routeRequest.current === controller) {routeRequest.current = null;setPendingKey(null)}
    }
  }

  const updateTrafficRoute = useEffectEvent(() => {
    if (document.visibilityState === "visible") void calculate(false);
  });
  useEffect(() => {
    if (!canRefreshTraffic || !autoRefresh) return;
    const interval = window.setInterval(() => updateTrafficRoute(), 120_000);
    return () => window.clearInterval(interval);
  }, [autoRefresh, canRefreshTraffic]);
  useEffect(() => () => routeRequest.current?.abort(), []);

  function selectAlternative(index: number) {
    const candidate = alternatives[index];
    if (!previewRoute || !candidate) return;
    setDraftRoute({
      ...candidate,
      alternatives: [previewRoute, ...alternatives.filter((_, i) => i !== index)].map((route) => ({ ...route, alternatives: undefined })),
    });
  }

  function commitRoute(action: () => void) {
    if (!usableRoute) return;
    onRoute(usableRoute);
    action();
  }

  const formatTime = (route: RouteResult) => route.freshness === "unavailable" ? "Time unavailable"
    : `${route.trafficAdjustedMinutes ?? route.durationMinutes} min`;

  return (
    <section aria-labelledby="navigation-heading" className="min-w-0 p-4 text-slate-100">
      <div className="mb-4 flex items-center gap-2 border-b border-white/10 pb-3">
        <PanelGrip label="directions" />
        <div className="grid size-9 shrink-0 place-items-center rounded-lg border border-blue-300/20 bg-blue-500/15"><RouteIcon aria-hidden="true" className="size-4 text-blue-200" /></div>
        <h2 id="navigation-heading" className="flex-1 text-base font-semibold tracking-tight">Directions</h2>
        <button type="button" className={controlStyle} aria-label="Close directions" onClick={onClose}><X className="size-4" /></button>
      </div>
      <div role="group" aria-label="Travel mode" className="mb-4 grid grid-cols-4 gap-1 rounded-xl border border-white/10 bg-[#0a1220] p-1">
        {modes.map(({ mode: option, label, icon: Icon }) => (
          <button key={option} type="button" aria-pressed={mode === option} onClick={() => setMode(option)}
            className="gv-focus flex min-h-11 flex-col items-center justify-center gap-1 rounded-lg px-1.5 text-xs font-medium text-slate-300 hover:bg-white/5 aria-pressed:bg-blue-500/20 aria-pressed:text-blue-100">
            <Icon className="size-4" aria-hidden="true" />{label}
          </button>
        ))}
      </div>
      <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); void calculate(false); }}>
        <StopInput label="From" place={origin} onChange={(place) => { setUsingGps(false); setOrigin(place); }} />
        {(userLocation || onRequestLocation) && (
          <button type="button" className={`${controlStyle} inline-flex items-center gap-1.5`}
            onClick={() => { setUsingGps(true); if (!userLocation) onRequestLocation?.(); }}>
            <LocateFixed className="size-3.5 text-cyan-300" aria-hidden="true" /> My location
          </button>
        )}
        {usingGps && !userLocation && <p role="status" className="text-xs text-slate-400">Allow location access or enter a starting point.</p>}
        {via.map((place, index) => (
          <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-2" key={index}>
            <StopInput label={`Stop ${index + 1}`} place={place} onChange={(point) => setStops(stops.map((old, i) => i === index ? point : old))} />
            <button type="button" className={`${controlStyle} mt-5`} aria-label={`Remove stop ${index + 1}`}
              onClick={() => setStops(stops.filter((_, i) => index !== i))}><X className="size-4" /></button>
          </div>
        ))}
        <StopInput label="To" place={end} onChange={setDestination} />
        <div className="flex flex-wrap items-center gap-2">
          {mode !== "transit" && stops.length < 3 && (
            <button type="button" className={`${controlStyle} inline-flex items-center gap-1`} onClick={() => setStops([...stops, null])}>
              <Plus className="size-3.5" aria-hidden="true" /> Add stop
            </button>
          )}
          <button type="submit" disabled={!routeReady || busy}
            className={`${controlStyle} flex-1 border-cyan-400/40 bg-cyan-400/15 text-cyan-100`}>
            {busy ? "Calculating…" : "Find routes"}
          </button>
        </div>
        {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
      </form>
      <div className="mt-3 flex flex-wrap items-center gap-2"><label className="text-xs">Pin location <select className="rounded bg-slate-800 p-2" value={pinField} onChange={e=>setPinField(e.target.value as typeof pinField)}><option value="origin">From</option><option value="destination">To</option></select></label>
      <button type="button" className={controlStyle} disabled={!origin || !end} onClick={()=>{setUsingGps(false);setOrigin(end);setDestination(origin);setStops([...stops].reverse())}}>Swap locations</button></div>
      <MiniMap traffic={traffic} center={origin?[origin.lng,origin.lat]:end?[end.lng,end.lat]:mapCenter} pins={pins} accuracy={origin?.name==="My location"?accuracy:undefined} route={matchesRoute ? previewRoute : null} onRouteOption={selectAlternative} onPin={p=>{if(pinField==="origin"){setUsingGps(false);setOrigin(p)}else setDestination(p)}}/>
      {usableRoute && <div className="my-3 flex gap-2 overflow-x-auto" aria-label="Route place photos">
        {[origin, ...via, end].map((place, i) => place && !["My location", "Dropped pin"].includes(place.name)
          ? <StopPhoto key={[i, place.lat, place.lng, place.name].join("|")} place={place} /> : null)}
      </div>}
      {matchesRoute && previewRoute && (
        <div className="mt-3 space-y-3 rounded-xl border border-white/10 bg-[#0d1727] p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-2xl font-semibold tracking-tight tabular-nums">{formatTime(previewRoute)}</p>
              <p className="text-xs text-slate-300">
                {previewRoute.distanceKm.toFixed(1)} km
                {previewRoute.freshness === "unavailable" ? " straight-line" : previewRoute.trafficAdjustedMinutes != null ? " · with traffic" : previewRoute.mode === "transit" ? " · scheduled" : " · standard estimate"}
                {previewRoute.trafficDelayMinutes ? ` · +${previewRoute.trafficDelayMinutes} min delay` : ""}
              </p>
            </div>
            {previewRoute.freshness === "live" && previewRoute.trafficAdjustedMinutes == null
              ? <span className="rounded-full border border-blue-300/20 bg-blue-500/10 px-2.5 py-1 text-xs font-medium text-blue-200">{previewRoute.mode === "transit" ? "Scheduled" : "Estimated"}</span>
              : <DataFreshness status={previewRoute.freshness} source={previewRoute.source} timestamp={previewRoute.fetchedAt ?? null} compact />}
          </div>
          <p className="text-xs font-medium text-slate-200">{previewRoute.origin.name} → {previewRoute.destination.name}</p>
          <p className="text-xs leading-relaxed text-slate-400">{previewRoute.note}</p>
          {previewRoute.incidents?.length ? <p className="text-xs text-amber-300">Along this route · {previewRoute.incidents.join(", ")}</p> : null}
          {alternatives.length > 0 && (
            <ul aria-label="Alternative routes" className="space-y-1.5">
              {alternatives.map((alternative, index) => (
                <li key={index}>
                  <button type="button" className={`${controlStyle} flex w-full justify-between gap-2 text-left`}
                    onClick={() => selectAlternative(index)}>
                    <span>Alternative {index + 1} · {alternative.distanceKm.toFixed(1)} km</span>
                    <span className="text-cyan-200">{formatTime(alternative)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {matchesRoute && origin && end && <a className={controlStyle+" inline-flex items-center"} target="_blank" rel="noreferrer" href={"https://www.google.com/maps/dir/?"+new URLSearchParams({
            api:"1",origin:origin.lat+","+origin.lng,destination:end.lat+","+end.lng,
            travelmode:mode==="cycling"?"bicycling":mode,dir_action:"navigate",
            ...(via.length?{waypoints:via.map(p=>p!.lat+","+p!.lng).join("|")}:{})
          })}>Navigate in Google Maps</a>}
          {previewRoute.steps.length > 0 && (
            <details className="rounded-lg border border-white/10 px-3 py-2">
              <summary className="gv-focus cursor-pointer text-xs font-medium">Turn-by-turn directions</summary>
              <ol className="mt-2 list-decimal space-y-1.5 pl-4 text-xs text-slate-300">
                {previewRoute.steps.map((step, index) => <li key={index}>{step.instruction} · {step.distanceMeters} m</li>)}
              </ol>
            </details>
          )}
          <div className="flex flex-wrap gap-2">
            <button type="button" className={controlStyle} disabled={!routeReady || busy} onClick={() => void calculate(true)}>Refresh route</button>
            <button type="button" className={controlStyle} disabled={busy} onClick={() => { setDraftRoute(null); onRoute(null); }}>Clear route</button>
          </div>
          {canRefreshTraffic && (
            <label className="flex items-center gap-2 text-xs text-slate-300">
              <input type="checkbox" className="accent-cyan-300" checked={autoRefresh} onChange={(event) => setAutoRefresh(event.target.checked)} />
              Refresh traffic every 2 minutes while directions are open
            </label>
          )}
          <p className="text-xs text-slate-500">{previewRoute.source}</p>
        </div>
      )}
      {usableRoute && (
        <div className="sticky bottom-0 z-10 -mx-4 mt-3 flex flex-wrap gap-2 border-t border-white/10 bg-[#101925] px-4 py-3">
          <button type="button" onClick={() => commitRoute(onStart)}
            className="gv-focus inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-lg bg-blue-500 px-3 text-sm font-semibold text-slate-950 transition hover:bg-blue-400">
            <Navigation className="size-4" aria-hidden="true" /> Start navigation
          </button>
          {onExpand && <button type="button" onClick={() => commitRoute(onExpand)}
            className={`${controlStyle} inline-flex min-h-11 items-center justify-center gap-2`}>
            <Maximize2 className="size-3.5" aria-hidden="true" /> Main map
          </button>}
        </div>
      )}
    </section>
  );
}
