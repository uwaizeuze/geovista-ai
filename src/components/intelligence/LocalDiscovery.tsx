"use client";

import { useEffect, useRef, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import { Compass, Image as ImageIcon, MapPin, RotateCcw } from "lucide-react";
import type { DestinationRecord, OsmPoiRecord, PlaceImageInfo } from "@/lib/types/geo";
import { destinationLabel, osmPoiLabel } from "@/components/map/PlaceLabels";
import { loadPlacePhoto } from "@/components/map/place-photo";
import { isDocumentedOpen, matchesNearbyCategory, matchesOsmCategory, type NearbyCategory, type NearbyDiscoveryResult } from "@/lib/nearby-discovery";
import { DataFreshness } from "@/components/ui/DataFreshness";
import { cn, haversineDistanceKm } from "@/lib/utils";

interface LocalDiscoveryProps {
  center?: [number, number];
  timeZone?: string;
  initialCategory?: NearbyCategory;
  destinations: DestinationRecord[];
  osmPois: OsmPoiRecord[];
  onSelectDestination: (dest: DestinationRecord) => void;
  onSelectOsmPoi?: (poi: OsmPoiRecord) => void;
}

const categories: Array<{ value: NearbyCategory; label: string }> = [
  { value: "all", label: "All" },
  { value: "tourism", label: "Attractions" },
  { value: "hotels", label: "Stays" },
  { value: "amenity", label: "Food & drink" },
  { value: "markets", label: "Markets & shopping" },
  { value: "cultural", label: "Culture" },
  { value: "parks", label: "Parks & gardens" },
  { value: "health", label: "Health" },
  { value: "transit", label: "Public transport" },
  { value: "services", label: "Cash & fuel" },
];

type Entry = {
  id: string;
  label: string;
  name: string;
  category: string;
  distanceKm?: number;
  lat: number;
  lng: number;
  slug?: string;
  source: string;
  tags?: Record<string, string>;
  onSelect?: () => void;
};

function DiscoveryCard({ entry, loadImage }: { entry: Entry; loadImage: boolean }) {
  const reducedMotion = useReducedMotion();
  const imageBox = useRef<HTMLDivElement | null>(null);
  const [photo, setPhoto] = useState<PlaceImageInfo | null | undefined>(undefined);
  const { name, slug, lat, lng } = entry;

  useEffect(() => {
    if (!loadImage || !imageBox.current) return;
    let cancelled = false;
    const load = () => {
      void loadPlacePhoto({ name, slug, lat, lng }).then((image) => {
        if (!cancelled) setPhoto(image?.isNearby ? null : image);
      });
    };
    if (typeof IntersectionObserver === "undefined") {
      load();
      return () => { cancelled = true; };
    }
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((item) => item.isIntersecting)) return;
      observer.disconnect();
      load();
    });
    observer.observe(imageBox.current);
    return () => {
      cancelled = true;
      observer.disconnect();
    };
  }, [loadImage, name, slug, lat, lng]);

  const hours = entry.tags?.opening_hours;
  const recordedDetails = [
    hours === "24/7" ? "Open 24 hours" : null,
    entry.tags?.wheelchair === "yes" ? "Wheelchair access listed" : null,
    entry.tags?.kids_area === "yes" ? "Kids’ area listed" : null,
    entry.tags?.stars ? `${entry.tags.stars}-star property` : null,
    entry.tags?.charge ? `Listed fee ${entry.tags.charge}` : entry.tags?.fee === "no" ? "No fee listed" : entry.tags?.fee === "yes" ? "Fee applies" : null,
  ].filter(Boolean);

  return (
    <motion.article
      initial={reducedMotion ? false : { opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: reducedMotion ? 0 : 0.18, ease: [0.22, 1, 0.36, 1] }}
      className="relative grid min-w-0 grid-cols-[1fr_auto] gap-2 rounded-xl border border-white/[0.08] bg-[#162131] p-2.5 transition-all duration-200 hover:-translate-y-0.5 hover:border-[#22D3EE]/35 hover:shadow-[0_10px_24px_-12px_rgba(34,211,238,0.3)]"
    >
      <div className="min-w-0">
        <p className="text-[10px] capitalize tracking-wide text-[#7DD3FC]">{entry.category}</p>
        <button
          type="button"
          className="gv-focus mt-0.5 text-left text-sm font-medium leading-tight text-slate-100 enabled:hover:text-cyan-200 disabled:cursor-default"
          onClick={entry.onSelect}
          disabled={!entry.onSelect}
        >
          {entry.label}
        </button>
        <p className="mt-1 text-[11px] leading-snug text-slate-400">
          {entry.distanceKm === undefined ? "" : `${entry.distanceKm < 1 ? `${Math.round(entry.distanceKm * 1000)} m` : `${entry.distanceKm.toFixed(1)} km`} · `}
          {entry.source}
        </p>
        {recordedDetails.length > 0 && <p className="mt-1 text-[11px] text-slate-300">{recordedDetails.join(" · ")}</p>}
      </div>
      {loadImage && photo !== null && (
        <div ref={imageBox} className="relative flex h-14 w-16 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-[#0B1220]">
          {photo ? (
            <a href={photo.sourceUrl} target="_blank" rel="noopener noreferrer" onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()} title={photo.attribution} aria-label={`Photo source for ${entry.name}`} className="gv-focus h-full w-full">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={photo.thumbnailUrl ?? photo.imageUrl} alt={photo.title} onError={() => setPhoto(null)} loading="lazy" className="h-full w-full object-cover" />
            </a>
          ) : <ImageIcon className="h-4 w-4 text-slate-500" aria-hidden="true" />}
        </div>
      )}
    </motion.article>
  );
}

export function LocalDiscovery({ center, timeZone, initialCategory = "all", destinations, osmPois, onSelectDestination, onSelectOsmPoi }: LocalDiscoveryProps) {
  const [category, setCategory] = useState<NearbyCategory>(initialCategory);
  const [radius, setRadius] = useState(5);
  const [requireAccess, setRequireAccess] = useState(false);
  const [openAt, setOpenAt] = useState<Date | null>(null);
  const [requireFamily, setRequireFamily] = useState(false);
  const [requirePrice, setRequirePrice] = useState(false);
  const [requireStars, setRequireStars] = useState(false);
  const [limit, setLimit] = useState(6);
  const [attempt, setAttempt] = useState(0);
  const [query, setQuery] = useState<{ key: string; result: NearbyDiscoveryResult | null } | null>(null);

  const isOpenFilter = openAt !== null;
  useEffect(() => {
    if (!isOpenFilter) return;
    const interval = window.setInterval(() => setOpenAt(new Date()), 60_000);
    return () => window.clearInterval(interval);
  }, [isOpenFilter]);

  const [lng, lat] = center ?? [];
  // A rounded viewport center allows adjacent requests to reuse the same provider cache.
  const queryKey = lat === undefined || lng === undefined ? null
    : new URLSearchParams({ lat: lat.toFixed(4), lng: lng.toFixed(4), radiusKm: String(radius), category }).toString();

  useEffect(() => {
    if (!queryKey) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void fetch(`/api/geo/nearby?${queryKey}`, { signal: controller.signal })
        .then(async (response) => {
          if (!response.ok) throw new Error(`Nearby request failed with HTTP ${response.status}`);
          return await response.json() as NearbyDiscoveryResult;
        })
        .then((result) => {
          if (!controller.signal.aborted) setQuery({ key: queryKey, result });
        })
        .catch(() => {
          if (!controller.signal.aborted) setQuery({ key: queryKey, result: null });
        });
    }, 250);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [queryKey, attempt]);

  const matchedQuery = query?.key === queryKey ? query : null;
  const result = matchedQuery?.result;
  const geodesicDistance = (place: { lat: number; lng: number }) =>
    lat === undefined || lng === undefined ? undefined : haversineDistanceKm(lat, lng, place.lat, place.lng);

  const entries: Entry[] = [
    ...(result?.localNearby ?? destinations).filter((place) => matchesNearbyCategory(place, category)).map((place) => ({
      id: place.id,
      label: destinationLabel(place),
      name: place.name,
      slug: place.slug,
      category: place.category,
      distanceKm: geodesicDistance(place),
      lat: place.lat,
      lng: place.lng,
      source: "GeoVista place records",
      onSelect: () => onSelectDestination(place),
    })),
    ...(result?.osmNearby ?? osmPois).filter((place) => matchesOsmCategory(place, category)).map((place) => ({
      id: place.id,
      label: osmPoiLabel(place),
      name: place.name,
      category: place.category,
      distanceKm: geodesicDistance(place),
      lat: place.lat,
      lng: place.lng,
      source: place.source,
      tags: place.tags,
      onSelect: onSelectOsmPoi ? () => onSelectOsmPoi(place) : undefined,
    })),
  ];
  const seen = new Set<string>();
  const matches = entries.filter((entry) => {
    if (entry.distanceKm !== undefined && entry.distanceKm > radius) return false;
    if (requireAccess && entry.tags?.wheelchair !== "yes") return false;
    if (openAt && !isDocumentedOpen(entry.tags?.opening_hours, timeZone, openAt)) return false;
    if (requireFamily && entry.tags?.kids_area !== "yes") return false;
    if (requirePrice && !entry.tags?.charge && !entry.tags?.fee) return false;
    if (requireStars && !entry.tags?.stars) return false;
    const key = `${entry.name.toLowerCase().trim()}:${entry.lat.toFixed(3)}:${entry.lng.toFixed(3)}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).sort((a, b) => (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity));

  const providerUnavailable = matchedQuery && (!result || result.coverage.state === "unavailable");
  const pending = Boolean(queryKey && !matchedQuery);
  const filterClass = "gv-focus flex min-h-8 items-center gap-1.5 rounded-lg border border-white/10 px-2 text-[11px] text-slate-300";

  return (
    <section className="space-y-3 rounded-xl border border-white/[0.08] bg-[#101826] p-3" aria-label="Nearby discovery">
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-slate-100"><Compass className="h-4 w-4 text-cyan-300" aria-hidden="true" /> Nearby places</h3>
        <label className="text-[11px] text-slate-400">
          <span className="sr-only">Search radius</span>
          <select aria-label="Search radius" value={radius} onChange={(event) => { setRadius(Number(event.target.value)); setLimit(6); }} className="gv-focus min-h-8 rounded-lg border border-white/10 bg-[#162131] px-2 text-slate-100">
            <option value="0.5">500 m</option>
            <option value="1">1 km</option>
            <option value="2">2 km</option>
            <option value="5">5 km</option>
            <option value="10">10 km</option>
            <option value="25">25 km</option>
          </select>
        </label>
      </div>
      <div className="gv-scroll flex gap-1.5 overflow-x-auto pb-1" aria-label="Place categories">
        {categories.map(({ value, label }) => (
          <button
            key={value}
            type="button"
            aria-pressed={category === value}
            onClick={() => { setCategory(value); setLimit(6); setRequireStars(false); }}
            className={cn("gv-focus min-h-8 shrink-0 rounded-full border px-3 text-[11px] font-medium", category === value ? "border-cyan-300/50 bg-cyan-300/10 text-cyan-200" : "border-white/10 bg-[#162131] text-slate-300 hover:text-white")}
          >
            {label}
          </button>
        ))}
      </div>
      <details className="text-xs text-slate-300">
        <summary className="gv-focus min-h-8 cursor-pointer rounded-md py-2">Documented place filters</summary>
        <div className="mt-1 flex flex-wrap gap-1.5">
          <label className={filterClass}><input type="checkbox" checked={requireAccess} onChange={(event) => setRequireAccess(event.target.checked)} className="accent-cyan-300" />Wheelchair access</label>
          <label className={filterClass} title="Matches documented hours that GeoVista can interpret"><input type="checkbox" checked={isOpenFilter} onChange={(event) => setOpenAt(event.target.checked ? new Date() : null)} className="accent-cyan-300" />Open now</label>
          <label className={filterClass}><input type="checkbox" checked={requireFamily} onChange={(event) => setRequireFamily(event.target.checked)} className="accent-cyan-300" />Kids’ area</label>
          <label className={filterClass}><input type="checkbox" checked={requirePrice} onChange={(event) => setRequirePrice(event.target.checked)} className="accent-cyan-300" />Fee information</label>
          {category === "hotels" && <label className={filterClass}><input type="checkbox" checked={requireStars} onChange={(event) => setRequireStars(event.target.checked)} className="accent-cyan-300" />Star class listed</label>}
        </div>
      </details>
      <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] text-slate-400" role="status">
        <span>{matches.length ? `${matches.length} mapped places · Nearest first` : pending ? "Finding nearby places" : "No matching mapped places"}</span>
        {result?.coverage.fetchedAt && (
          <DataFreshness status={result.coverage.freshness} source={result.coverage.source} timestamp={result.coverage.fetchedAt} compact />
        )}
      </div>
      {providerUnavailable && (
        <p className="flex items-center justify-between gap-2 rounded-lg border border-amber-300/20 bg-amber-300/5 p-2 text-[11px] text-amber-200">
          Nearby provider unavailable
          <button type="button" onClick={() => { setQuery(null); setAttempt((value) => value + 1); }} className="gv-focus flex min-h-8 items-center gap-1 rounded-md px-2"><RotateCcw className="h-3 w-3" aria-hidden="true" />Retry</button>
        </p>
      )}
      {pending && matches.length === 0 ? (
        <div className="motion-safe:animate-pulse space-y-2" aria-hidden="true">
          <div className="h-16 rounded-xl bg-[#162131]" /><div className="h-16 rounded-xl bg-[#162131]" />
        </div>
      ) : (
        <div className="space-y-2">
          {matches.slice(0, limit).map((entry, index) => (
            <DiscoveryCard key={`${entry.id}:${entry.lat}:${entry.lng}`} entry={entry} loadImage={index < 4} />
          ))}
          {!matches.length && !providerUnavailable && (
            <p className="flex items-center gap-2 rounded-lg bg-[#162131] p-3 text-xs text-slate-400"><MapPin className="h-4 w-4 shrink-0" aria-hidden="true" />Try a larger radius or a different category.</p>
          )}
          {matches.length > limit && <button type="button" onClick={() => setLimit((value) => value + 6)} className="gv-focus min-h-9 w-full rounded-lg border border-white/10 text-xs text-cyan-200 hover:bg-white/5">Show more places</button>}
        </div>
      )}
    </section>
  );
}
