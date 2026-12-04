"use client";

import dynamic from "next/dynamic";
import { useEffect, useRef, useState } from "react";
import {
  Ambulance, ArrowUpRight, Crosshair, HeartPulse, MapPin, Navigation, PawPrint, Phone, Shield, Siren, X,
} from "lucide-react";
import { PanelGrip } from "@/components/ui/PanelGrip";
import { DataFreshness } from "@/components/ui/DataFreshness";
import { AnimalRescuePanel } from "@/components/safety/AnimalRescuePanel";
import type { PreviewPin } from "@/components/map/MiniMap";
import { contactsFor, countries, situations } from "@/lib/emergency";
import type { LiveEmergencyContactsResult } from "@/lib/providers/emergency-live";
import { classifyFacilitySubcategory } from "@/lib/safety/classification";
import type { ContactVerificationStatus, FacilityEnrichmentResult } from "@/lib/types/safety";
import type { NearbyCategory, NearbyDiscoveryResult } from "@/lib/nearby-discovery";
import type { ReverseGeocodedArea } from "@/lib/providers/geocoding";
import type { OsmPoiRecord, PublicAdvisoryRecord, RoadIncidentRecord, RouteResult, TrafficIntelligenceBundle } from "@/lib/types/geo";
import { cn, haversineDistanceKm } from "@/lib/utils";

const MiniMap = dynamic(() => import("@/components/map/MiniMap"), {
  ssr: false,
  loading: () => <div className="grid h-48 place-items-center rounded-xl bg-[#162131] text-sm text-slate-400" role="status">Loading local map</div>,
});

type Point = { lat: number; lng: number; name: string; accuracy?: number; timestamp?: number; saved?: boolean };
type Fix = Point & { accuracy: number; timestamp: number };
type Facility = NearbyDiscoveryResult["osmNearby"][number];

type Contact = {
  country: string;
  scope: string;
  name: string;
  number: string;
  source: string;
  verifiedOn: string;
  primary?: boolean;
  state?: string;
  locality?: string;
};

const facilityCategories = [
  { value: "hospital", label: "Hospitals", icon: HeartPulse },
  { value: "police", label: "Police stations", icon: Shield },
  { value: "ambulance", label: "Ambulance stations", icon: Ambulance },
  { value: "fire_rescue", label: "Fire & rescue", icon: Siren },
  { value: "roadside", label: "Roadside help", icon: Navigation },
  { value: "tourist_assistance", label: "Tourist information", icon: MapPin },
  { value: "health", label: "Clinics and pharmacies", icon: HeartPulse },
  { value: "services", label: "Fuel and cash", icon: Navigation },
  { value: "hotels", label: "Accommodation", icon: MapPin },
  { value: "transit", label: "Public transport", icon: MapPin },
  { value: "veterinary", label: "Veterinary clinics", icon: PawPrint },
  { value: "animal_rescue", label: "Animal rescue", icon: PawPrint },
] satisfies { value: NearbyCategory; label: string; icon: typeof MapPin }[];

const control = "gv-focus inline-flex min-h-10 items-center justify-center gap-1.5 rounded-lg border border-slate-300/15 px-3 text-xs font-semibold text-slate-100 hover:bg-white/10 disabled:opacity-50";
const select = "gv-focus min-h-10 w-full rounded-lg border border-slate-300/15 bg-[#162131] px-2.5 text-sm text-slate-100";
const storageKey = "gv-emergency-fix";

function validFix(value: unknown): value is Fix {
  if (!value || typeof value !== "object") return false;
  const { lat, lng, accuracy, timestamp } = value as Partial<Fix>;
  return typeof lat === "number" && Number.isFinite(lat) && Math.abs(lat) <= 90
    && typeof lng === "number" && Number.isFinite(lng) && Math.abs(lng) <= 180
    && typeof accuracy === "number" && Number.isFinite(accuracy) && accuracy >= 0
    && typeof timestamp === "number" && Number.isFinite(timestamp) && timestamp > 0 && timestamp <= Date.now() + 60_000;
}

function chooseCategory(query: string): NearbyCategory {
  if (/police/i.test(query)) return "police";
  if (/ambulance/i.test(query)) return "ambulance";
  if (/breakdown|broke down|roadside/i.test(query)) return "roadside";
  if (/fire|snow|remote/i.test(query)) return "fire_rescue";
  if (/fuel/i.test(query)) return "services";
  if (/tourist|lost/i.test(query)) return "tourist_assistance";
  if (/accommodation/i.test(query)) return "hotels";
  return "hospital";
}

function formatPhone(tags: Record<string, string>): string | null {
  const phone = (tags["contact:phone"] ?? tags.phone)?.split(";")[0]?.trim().replace(/[\s().-]/g, "");
  return phone && /^\+?\d{7,15}$/.test(phone) ? phone : null;
}

function facilityAddress(tags: Record<string, string>): string {
  const street = [tags["addr:housenumber"], tags["addr:street"]].filter(Boolean).join(" ");
  return [tags["addr:full"] || street, tags["addr:suburb"], tags["addr:city"], tags["addr:postcode"]].filter(Boolean).join(", ");
}

function ContactLine({ contact, primary, confirmation, onConfirm, onCopy }: {
  contact: Contact; primary?: boolean; confirmation: boolean; onConfirm: () => void; onCopy: () => void;
}) {
  return (
    <article className={cn("rounded-xl border px-3 py-2.5", primary ? "border-rose-300/30 bg-rose-400/10" : "border-white/10 bg-[#162131]")}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[11px] font-semibold text-slate-300">{contact.scope} · {contact.name}</p>
          <p className={cn("font-semibold tabular-nums text-slate-50", primary ? "text-2xl" : "text-base")}>{contact.number}</p>
        </div>
        <button type="button" className={cn(control, primary && "border-rose-300/40 bg-rose-500/20 text-rose-100")}
          aria-expanded={confirmation} aria-label={`Call ${contact.number} · ${contact.scope}`} onClick={onConfirm}>
          <Phone className="h-4 w-4" aria-hidden="true" />Call
        </button>
      </div>
      {confirmation && (
        <div className="mt-2 rounded-lg border border-rose-200/25 bg-[#331e28] p-2.5">
          <p className="mb-2 text-xs text-rose-50">Confirm this number serves the location of the emergency.</p>
          <a href={`tel:${contact.number}`} className={cn(control, "border-rose-300/35 bg-rose-300 text-[#2b0f17] hover:bg-rose-200")}>Open dialler for {contact.number}</a>
        </div>
      )}
      <div className="mt-1 flex flex-wrap items-center gap-x-3 text-[11px] text-slate-400">
        <a className="gv-focus underline underline-offset-2 hover:text-slate-100" href={contact.source} target="_blank" rel="noreferrer">Official source</a>
        <span>Verified {contact.verifiedOn}</span>
        <button type="button" onClick={onCopy} className="gv-focus min-h-8 rounded px-1 text-slate-300 hover:text-white">Copy number</button>
      </div>
    </article>
  );
}

interface EmergencyPanelProps {
  query: string;
  traffic: TrafficIntelligenceBundle;
  onShowPlace: (poi: OsmPoiRecord) => void;
  areaName: string;
  advisories: PublicAdvisoryRecord[];
  incidents: RoadIncidentRecord[];
  onDeviceFix: (fix: Fix) => void;
  initialFix?: Point | null;
  selected: Point;
  onClose: () => void;
  onDirections: (destination: Point, origin: Point) => void;
}

export function EmergencyPanel({
  query, traffic, selected, initialFix, onDeviceFix, onClose, onDirections, onShowPlace, areaName, advisories, incidents,
}: EmergencyPanelProps) {
  const [now, setNow] = useState(Date.now);
  const nativeDialog = useRef<HTMLDialogElement>(null);
  const [gps, setGps] = useState<Point | null>(initialFix ?? null);
  const [manual, setManual] = useState<Point | null>(null);
  const [offline, setOffline] = useState(false);
  const [radius, setRadius] = useState(5);
  const [category, setCategory] = useState<NearbyCategory>(() => chooseCategory(query));
  const [facilityId, setFacilityId] = useState("");
  const [areaLookup, setAreaLookup] = useState<{ key: string; area: ReverseGeocodedArea | null } | null>(null);
  const [nearbyLookup, setNearbyLookup] = useState<{ key: string; result: NearbyDiscoveryResult | null } | null>(null);
  const [liveContactsLookup, setLiveContactsLookup] = useState<{ key: string; result: LiveEmergencyContactsResult | null } | null>(null);
  const [enrichmentLookup, setEnrichmentLookup] = useState<{ key: string; result: FacilityEnrichmentResult | null; loading: boolean; error?: boolean } | null>(null);
  const [retry, setRetry] = useState(0);
  const [sosTab, setSosTab] = useState<"human" | "animal">(() =>
    /\b(animal|vet|veterinary|wildlife|stray|bird|paw)\b/i.test(query) ? "animal" : "human"
  );
  const [country, setCountry] = useState("");
  const [situation, setSituation] = useState<string>(() =>
    situations.find((option) => query.toLowerCase().includes(option.toLowerCase())) ?? "");
  const [offlineReady, setOfflineReady] = useState(false);
  const [notice, setNotice] = useState("");
  const [call, setCall] = useState("");
  const [sharing, setSharing] = useState(false);
  const [routePreview, setRoutePreview] = useState<{ key: string; result: RouteResult | null } | null>(null);
  const [routingFor, setRoutingFor] = useState("");
  const routeRequest = useRef<AbortController | null>(null);
  const gpsRequest = useRef(0);
  const point = gps ?? manual ?? selected;
  const { lat, lng } = point;
  // Request area and facility data at neighborhood precision; keep the exact fix on-device until a route or share is requested.
  const lookupParams = new URLSearchParams({ lat: lat.toFixed(4), lng: lng.toFixed(4) }).toString();
  const nearbyKey = `${lookupParams}&radiusKm=${radius}&category=${category}`;
  const area = areaLookup?.key === lookupParams ? areaLookup.area : null;
  const nearby = nearbyLookup?.key === nearbyKey ? nearbyLookup.result : null;
  const facilities = nearby?.osmNearby.slice(0, 12) ?? [];
  const facility = facilities.find((record) => record.id === facilityId);
  const routeKey = facility ? `${lat}:${lng}:${facility.id}` : "";
  const route = routePreview?.key === routeKey ? routePreview.result : null;
  const canRoute = route?.freshness !== "unavailable" && (route?.geometry.length ?? 0) > 1;
  const coords = `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
  const staleFix = Boolean(gps?.saved || (gps?.timestamp && now - gps.timestamp > 10 * 60_000));
  const confirmedCountry = country || area?.countryCode || "";
  const contactQueryParams = new URLSearchParams({
    ...(confirmedCountry ? { countryCode: confirmedCountry } : {}),
    ...(country && country !== area?.countryCode ? {} : {
      ...(area?.state ? { state: area.state } : {}),
      ...(area?.city ? { city: area.city } : {}),
      ...(area?.district ? { district: area.district } : {}),
      ...(area?.name ? { name: area.name } : {}),
    }),
  }).toString();
  const liveContacts = confirmedCountry && liveContactsLookup?.key === contactQueryParams ? liveContactsLookup.result : null;
  const fallbackContacts = contactsFor(country && country !== area?.countryCode ? { countryCode: country } : (area ?? { countryCode: confirmedCountry }), new Date(now));
  const contacts = liveContacts?.contacts.length ? liveContacts.contacts : fallbackContacts;
  const activeCategory = facilityCategories.find((item) => item.value === category) ?? facilityCategories[0];
  const originLabel = staleFix ? "Last known device fix" : gps ? "Device GPS fix" : manual ? "Manually pinned location" : "Selected map location";
  const openNow = new Date(now);
  const routeAreaMatches = area && [area.name, area.city, area.district].some((name) => name?.toLowerCase() === areaName.toLowerCase());
  const localIncidents = incidents.filter((item) => !item.isSimulated && item.status === "active"
    && ["live", "recent"].includes(item.freshness) && (!item.validUntil || Date.parse(item.validUntil) > now)
    && haversineDistanceKm(lat, lng, item.lat, item.lng) <= radius);
  const localAdvisories = routeAreaMatches
    ? advisories.filter((item) => item.status === "active" && (!item.validUntil || Date.parse(item.validUntil) > now))
    : [];

  useEffect(() => {
    const dialog = nativeDialog.current;
    if (dialog && !dialog.open) dialog.showModal();
    const updateOffline = () => setOffline(!navigator.onLine);
    const interval = window.setInterval(() => setNow(Date.now()), 60_000);
    updateOffline();
    window.addEventListener("online", updateOffline);
    window.addEventListener("offline", updateOffline);
    const reqRef = gpsRequest;
    const routeReqRef = routeRequest;
    return () => {
      reqRef.current++;
      routeReqRef.current?.abort();
      window.clearInterval(interval);
      window.removeEventListener("online", updateOffline);
      window.removeEventListener("offline", updateOffline);
    };
  }, []);

  useEffect(() => {
    if (offline || !confirmedCountry) return;
    const controller = new AbortController();
    void fetch(`/api/safety/contacts?${contactQueryParams}`, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("Contacts unavailable");
        return await response.json() as LiveEmergencyContactsResult;
      })
      .then((result) => {
        if (!controller.signal.aborted) setLiveContactsLookup({ key: contactQueryParams, result });
      })
      .catch(() => {
        if (!controller.signal.aborted) setLiveContactsLookup({ key: contactQueryParams, result: null });
      });
    return () => controller.abort();
  }, [confirmedCountry, contactQueryParams, offline]);

  async function triggerEnrich(target: Facility, forceRefresh = false) {
    if (offline) return;
    const key = target.id;
    setEnrichmentLookup({ key, result: null, loading: true, error: false });
    try {
      const response = await fetch("/api/safety/enrich", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          facilityId: target.id,
          name: target.name,
          lat: target.lat,
          lng: target.lng,
          tags: target.tags,
          jurisdiction: {
            countryCode: confirmedCountry || "IN",
            state: area?.state,
            district: area?.district,
            city: area?.city || areaName,
            local: area?.name,
          },
          forceRefresh,
        }),
      });
      if (!response.ok) throw new Error("Enrichment failed");
      const result = (await response.json()) as FacilityEnrichmentResult;
      setEnrichmentLookup({ key, result, loading: false, error: false });
    } catch {
      setEnrichmentLookup({ key, result: null, loading: false, error: true });
    }
  }

  useEffect(() => {
    if (offline || !facility) return;
    const key = facility.id;
    const controller = new AbortController();
    void fetch("/api/safety/enrich", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({
        facilityId: facility.id,
        name: facility.name,
        lat: facility.lat,
        lng: facility.lng,
        tags: facility.tags,
        jurisdiction: {
          countryCode: confirmedCountry || "IN",
          state: area?.state,
          district: area?.district,
          city: area?.city || areaName,
          local: area?.name,
        },
      }),
    })
      .then(async (r) => {
        if (!r.ok) throw new Error("Enrichment failed");
        return (await r.json()) as FacilityEnrichmentResult;
      })
      .then((result) => {
        if (!controller.signal.aborted) setEnrichmentLookup({ key, result, loading: false, error: false });
      })
      .catch(() => {
        if (!controller.signal.aborted) setEnrichmentLookup({ key, result: null, loading: false, error: true });
      });
    return () => controller.abort();
  }, [offline, facility, confirmedCountry, area?.state, area?.district, area?.city, area?.name, areaName]);

  useEffect(() => {
    if (offline) return;
    const controller = new AbortController();
    void fetch(`/api/geo/search?mode=context&${lookupParams}`, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("Area lookup unavailable");
        return await response.json() as { area: ReverseGeocodedArea | null };
      })
      .then(({ area }) => {
        if (!controller.signal.aborted) setAreaLookup({ key: lookupParams, area });
      })
      .catch(() => {
        if (!controller.signal.aborted) setAreaLookup({ key: lookupParams, area: null });
      });
    return () => controller.abort();
  }, [lookupParams, offline]);

  useEffect(() => {
    if (offline || !confirmedCountry) return;
    const controller = new AbortController();
    void fetch(`/api/safety/contacts?${contactQueryParams}`, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("Contacts unavailable");
        return await response.json() as LiveEmergencyContactsResult;
      })
      .then((result) => {
        if (!controller.signal.aborted) setLiveContactsLookup({ key: contactQueryParams, result });
      })
      .catch(() => {
        if (!controller.signal.aborted) setLiveContactsLookup({ key: contactQueryParams, result: null });
      });
    return () => controller.abort();
  }, [confirmedCountry, contactQueryParams, offline]);

  useEffect(() => {
    if (offline) return;
    const controller = new AbortController();
    void fetch(`/api/geo/nearby?${nearbyKey}`, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("Facility lookup unavailable");
        return await response.json() as NearbyDiscoveryResult;
      })
      .then((result) => {
        if (!controller.signal.aborted) setNearbyLookup({ key: nearbyKey, result });
      })
      .catch(() => {
        if (!controller.signal.aborted) setNearbyLookup({ key: nearbyKey, result: null });
      });
    return () => controller.abort();
  }, [nearbyKey, offline, retry]);

  function resetActions() {
    routeRequest.current?.abort();
    setRoutingFor("");
    setRoutePreview(null);
    setFacilityId("");
    setSharing(false);
    setCall("");
  }

  function resetLocation() {
    gpsRequest.current++;
    setCountry("");
    resetActions();
  }

  function locate() {
    if (!navigator.geolocation) {
      setNotice("Device location is unavailable. Pin a point on the map.");
      return;
    }
    const request = ++gpsRequest.current;
    setNotice("Requesting a device location fix…");
    navigator.geolocation.getCurrentPosition(({ coords: current, timestamp }) => {
      if (request !== gpsRequest.current) return;
      const fix = { lat: current.latitude, lng: current.longitude, name: "Device GPS fix", accuracy: current.accuracy, timestamp };
      if (!validFix(fix)) {
        setNotice("The device returned an invalid location. Pin a point on the map.");
        return;
      }
      resetLocation();
      setGps(fix);
      setNow(Date.now());
      onDeviceFix(fix);
      setNotice(current.accuracy > 500 ? "The device returned an approximate fix. Check the location." : "Device location updated.");
    }, () => {
      if (request === gpsRequest.current) setNotice("Device location could not be read. You can pin a point on the map.");
    }, { maximumAge: 0, timeout: 12_000, enableHighAccuracy: true });
  }

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setNotice("Copied to your clipboard.");
    } catch {
      setNotice("Clipboard unavailable. Select and copy the displayed text.");
    }
  }

  function selectFacility(id: string) {
    if (!facilities.some((record) => record.id === id) || id === facilityId) return;
    routeRequest.current?.abort();
    setRoutingFor("");
    setRoutePreview(null);
    setCall("");
    setFacilityId(id);
  }

  async function loadRoute(destination: Facility) {
    routeRequest.current?.abort();
    const controller = new AbortController();
    routeRequest.current = controller;
    setFacilityId(destination.id);
    const key = `${lat}:${lng}:${destination.id}`;
    setRoutingFor(key);
    setRoutePreview(null);
    try {
      const response = await fetch("/api/geo/route", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          originLat: lat, originLng: lng, originName: point.name.trim().slice(0, 120) || "Map point",
          destLat: destination.lat, destLng: destination.lng, destName: destination.name.trim().slice(0, 120),
          mode: "driving",
        }),
      });
      if (!response.ok) throw new Error("Route unavailable");
      const result = await response.json() as RouteResult;
      if (!controller.signal.aborted) setRoutePreview({ key, result });
    } catch {
      if (!controller.signal.aborted) setRoutePreview({ key, result: null });
    } finally {
      if (!controller.signal.aborted) setRoutingFor("");
    }
  }

  function changeFacilityCategory(next: NearbyCategory) {
    resetActions();
    setCategory(next);
  }

  async function saveOfflineDirectory() {
    try {
      const registration = await navigator.serviceWorker.register("/safety/sw.js", { scope: "/safety/" });
      const worker = registration.installing ?? registration.waiting ?? registration.active;
      if (!worker) throw new Error("Worker unavailable");
      if (worker.state !== "activated") await new Promise<void>((resolve, reject) => {
        const timeout = window.setTimeout(() => finish(false), 12_000);
        const changed = () => {
          if (worker.state === "activated" || worker.state === "redundant") finish(worker.state === "activated");
        };
        const finish = (success: boolean) => {
          worker.removeEventListener("statechange", changed);
          window.clearTimeout(timeout);
          if (success) resolve();
          else reject(new Error("Directory unavailable"));
        }
        worker.addEventListener("statechange", changed);
        changed();
      });
      setOfflineReady(true);
      setNotice("Emergency directory saved to this device.");
    } catch {
      setNotice("Offline saving is unavailable in this browser.");
    }
  }

  const pins: PreviewPin[] = [
    { ...point, id: "origin", kind: "origin", name: originLabel },
    ...facilities.map((record): PreviewPin => ({
      ...record,
      kind: category === "police" ? "police" : category === "hospital" ? "hospital" : "service",
    })),
  ];
  const shareMessage = [
    "I need assistance.", situation ? `${situation}.` : "", originLabel, area?.displayName ?? "", coords,
    point.timestamp ? `Fix recorded ${new Date(point.timestamp).toISOString()}` : "",
    point.accuracy === undefined ? "" : `Accuracy ±${Math.ceil(point.accuracy)} m`,
    `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lng}#map=16/${lat}/${lng}`,
  ].filter(Boolean).join(" ");
  const primary = contacts.find((record) => record.primary);
  const enrichment = facility && enrichmentLookup?.key === facility.id ? enrichmentLookup : null;
  const enriched = enrichment?.result ?? null;
  const osmPhone = facility ? formatPhone(facility.tags) : null;
  const phoneSource = enriched?.primaryContact?.sourceProvider ?? (osmPhone ? "OpenStreetMap" : null);
  const phoneSourceUrl = enriched?.primaryContact?.sourceUrl ?? null;
  const subcategoryLabel = facility ? classifyFacilitySubcategory(facility.name, facility.tags).replaceAll("_", " ") : "";
  const verificationBadge = (status: ContactVerificationStatus) => {
    switch (status) {
      case "officially_verified": return { label: "Officially verified", cls: "border-emerald-400/40 bg-emerald-500/15 text-emerald-200" };
      case "provider_listed": return { label: "Provider listed", cls: "border-cyan-400/40 bg-cyan-500/15 text-cyan-200" };
      case "community_listed": return { label: "Community listed", cls: "border-amber-400/40 bg-amber-500/15 text-amber-200" };
      case "conflicting": return { label: "Conflicting sources", cls: "border-rose-400/40 bg-rose-500/15 text-rose-200" };
      default: return { label: "Unverified", cls: "border-white/15 bg-white/5 text-slate-300" };
    }
  };
  const address = facility ? facilityAddress(facility.tags) : "";
  const found = nearbyLookup?.key === nearbyKey;
  const facilityStatus = offline ? (nearby ? "Last loaded results · Offline" : "Nearby listings require a connection")
    : !found ? `Finding ${activeCategory.label.toLowerCase()}…`
      : !nearby || nearby.coverage.state === "unavailable" ? "The nearby provider is unavailable."
        : facilities.length ? `${facilities.length} mapped listings · Nearest first`
          : `No mapped listings found within ${radius} km.`;

  return (
    <dialog
      ref={nativeDialog}
      onCancel={(event) => { event.preventDefault(); onClose(); }}
      onPointerDown={(event) => event.stopPropagation()}
      onTouchStart={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.stopPropagation();
        if (event.target === nativeDialog.current) onClose();
      }}
      aria-labelledby="sos-title"
      aria-describedby="sos-purpose"
      className="gv-scroll fixed inset-x-0 bottom-0 top-auto m-0 max-h-[89dvh] w-full max-w-none overflow-y-auto rounded-t-2xl border border-slate-300/20 bg-[#101826] p-0 text-slate-100 shadow-2xl backdrop:bg-[#080D16]/55 sm:inset-auto sm:bottom-14 sm:right-5 sm:max-w-[31rem] sm:rounded-2xl"
    >
      <header className="sticky top-0 z-20 flex items-center gap-2 border-b border-white/10 bg-[#101826] px-3 py-2">
        <PanelGrip label="emergency assistance" />
        <Siren className="h-5 w-5 shrink-0 text-rose-300" aria-hidden="true" />
        <h2 id="sos-title" className="min-w-0 flex-1 text-base font-semibold text-slate-50">Emergency assistance</h2>
        <button type="button" className="gv-focus grid min-h-10 min-w-10 place-items-center rounded-lg text-slate-300 hover:bg-white/10" onClick={onClose} aria-label="Close emergency assistance">
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </header>
      <div className="grid grid-cols-2 gap-1.5 border-b border-white/10 bg-[#0B1220] px-3.5 py-2">
        <button
          type="button"
          onClick={() => setSosTab("human")}
          aria-pressed={sosTab === "human"}
          className={cn(
            "gv-focus inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg border text-xs font-semibold transition",
            sosTab === "human"
              ? "border-rose-400/50 bg-rose-500/20 text-rose-100"
              : "border-white/10 bg-[#162131] text-slate-300 hover:text-white"
          )}
        >
          <Siren className="h-3.5 w-3.5" aria-hidden="true" /> Emergency SOS
        </button>
        <button
          type="button"
          onClick={() => setSosTab("animal")}
          aria-pressed={sosTab === "animal"}
          className={cn(
            "gv-focus inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg border text-xs font-semibold transition",
            sosTab === "animal"
              ? "border-amber-400/55 bg-amber-500/20 text-amber-100"
              : "border-white/10 bg-[#162131] text-slate-300 hover:text-white"
          )}
        >
          <PawPrint className="h-3.5 w-3.5" aria-hidden="true" /> Animal Rescue
        </button>
      </div>
      <div className="space-y-4 px-3.5 py-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
        {sosTab === "animal" ? (
          <AnimalRescuePanel
            lat={lat}
            lng={lng}
            citySlug={area?.city?.toLowerCase() || areaName.toLowerCase() || "srinagar"}
            locationLabel={area?.displayName ?? point.name}
            offline={offline}
          />
        ) : (
          <>
        <section aria-label="Emergency contacts" className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p id="sos-purpose" className="text-xs text-slate-300">For immediate danger, call the emergency service for your country.</p>
            {liveContacts && (
              <DataFreshness
                status={offline ? "cached" : liveContacts.freshness}
                source={liveContacts.sources.join(" · ")}
                timestamp={liveContacts.fetchedAt}
                compact
              />
            )}
          </div>
          {!primary && (
            <label className="block text-xs font-medium text-slate-200">
              Country for emergency contacts
              <select className={cn(select, "mt-1")} value={country} onChange={(event) => { setCountry(event.target.value); setCall(""); }}>
                <option value="">Choose your country</option>{countries.map(({code,name}) => <option key={code} value={code}>{name}</option>)}
              </select>
              {areaLookup?.key === lookupParams && <span className="mt-1 block text-slate-400">Available directories: {countries.map(c => c.name).join(", ")}.</span>}
            </label>
          )}
          {primary && (
            <ContactLine contact={primary} primary confirmation={call === primary.number} onConfirm={() => setCall(call === primary.number ? "" : primary.number)} onCopy={() => void copy(primary.number)} />
          )}
          {primary && gps === null && <p className="text-[11px] text-slate-400">Contacts apply to the displayed area. Confirm the emergency location before calling.</p>}
          {contacts.some((contact) => contact !== primary) && (
            <div className="space-y-2">
              <div className="grid grid-cols-2 gap-1.5" aria-label="Department quick helplines">
                {contacts.filter((contact) => contact !== primary).slice(0, 4).map((contact) => (
                  <button
                    key={`quick-${contact.number}-${contact.name}`}
                    type="button"
                    onClick={() => setCall(call === contact.number ? "" : contact.number)}
                    className="gv-focus flex items-center justify-between gap-2 rounded-lg border border-white/10 bg-[#162131] px-2.5 py-2 text-left transition hover:border-cyan-300/35 hover:bg-white/[0.06]"
                  >
                    <span className="min-w-0 truncate text-[11px] font-medium text-slate-200">{contact.name}</span>
                    <span className="shrink-0 font-mono text-xs font-semibold text-cyan-300">{contact.number}</span>
                  </button>
                ))}
              </div>
              {contacts.filter((contact) => contact !== primary).slice(0, 4).some((c) => call === c.number) && (
                <div className="rounded-lg border border-rose-200/25 bg-[#331e28] p-2.5 text-xs">
                  <p className="mb-2 text-rose-50">Confirm calling department helpline <strong className="font-mono">{call}</strong>.</p>
                  <div className="flex flex-wrap gap-2">
                    <a href={`tel:${call}`} className={cn(control, "border-rose-300/35 bg-rose-300 text-[#2b0f17] hover:bg-rose-200")}>Open dialler for {call}</a>
                    <button type="button" className={control} onClick={() => void copy(call)}>Copy</button>
                  </div>
                </div>
              )}
              {contacts.filter((contact) => contact !== primary).length > 4 && (
                <details className="space-y-2">
                  <summary className="gv-focus cursor-pointer rounded-md py-1 text-xs font-semibold text-slate-200">
                    All {contacts.filter((contact) => contact !== primary).length} government & department numbers
                  </summary>
                  {contacts.filter((contact) => contact !== primary).map((contact) => (
                    <ContactLine key={`${contact.number}-${contact.name}`} contact={contact} confirmation={call === contact.number} onConfirm={() => setCall(call === contact.number ? "" : contact.number)} onCopy={() => void copy(contact.number)} />
                  ))}
                </details>
              )}
            </div>
          )}
          {!!country && <button type="button" className="gv-focus rounded px-1 text-xs text-slate-400 hover:text-white" onClick={() => { setCountry(""); setCall(""); }}>Use detected country</button>}
        </section>

        <section aria-label="Assistance location" className="rounded-xl border border-cyan-400/20 bg-cyan-400/[0.045] p-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-semibold text-cyan-200">{originLabel}</p>
            <span className={cn("text-[11px]", offline ? "text-amber-200" : "text-slate-400")}>{offline ? "Offline" : "Online"}</span>
          </div>
          <p className="mt-1 text-sm font-semibold text-slate-50">{area?.displayName ?? point.name}</p>
          <p className="mt-1 break-words text-xs tabular-nums text-slate-300">{coords}{point.accuracy === undefined ? "" : ` · ±${Math.ceil(point.accuracy)} m`}</p>
          {point.timestamp && <p className="mt-1 text-[11px] text-slate-400">Fix recorded {new Date(point.timestamp).toLocaleString()}</p>}
          {(staleFix || (point.accuracy ?? 0) > 500) && <p className="mt-1 text-xs text-amber-200">Check this {staleFix ? "older" : "approximate"} fix before sharing or starting a route.</p>}
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" className={control} onClick={locate}><Crosshair className="h-4 w-4" aria-hidden="true" />{gps ? "Refresh device location" : "Use device location"}</button>
            {(gps || manual) && <button type="button" className={control} onClick={() => { resetLocation(); setGps(null); setManual(null); }}>Use selected map point</button>}
            <button type="button" className={control} aria-expanded={sharing} onClick={() => setSharing((value) => !value)}>Review location sharing</button>
          </div>
          {notice && <p className="mt-2 text-xs text-cyan-100" role="status">{notice}</p>}
          {sharing && (
            <div className="mt-3 space-y-2 rounded-lg bg-[#080D16]/60 p-2.5">
              <p className="text-xs font-semibold text-slate-100">Review the location and message before sharing</p>
              <p className="select-all break-words text-xs text-slate-300">{shareMessage}</p>
              <div className="flex flex-wrap gap-1.5">
                <button type="button" className={control} onClick={() => void copy(shareMessage)}>Copy message</button>
                <button type="button" className={control} onClick={() => void copy(coords)}>Copy coordinates</button>
                <a className={control} href={`sms:?body=${encodeURIComponent(shareMessage)}`}>Prepare SMS</a>
                <a className={control} href={`https://wa.me/?text=${encodeURIComponent(shareMessage)}`} target="_blank" rel="noreferrer">Open WhatsApp</a>
                <button type="button" className={control} onClick={() => {
                  if (!navigator.share) { setNotice("Copy the message or prepare an SMS."); return; }
                  void navigator.share({ text: shareMessage }).catch((error: unknown) => {
                    if (!(error instanceof DOMException && error.name === "AbortError")) setNotice("Sharing is unavailable. Copy the message instead.");
                  });
                }}>Choose recipient</button>
              </div>
            </div>
          )}
        </section>

        <section aria-label="Nearby facilities" className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-slate-50">Nearby assistance</h3>
            <label className="flex items-center gap-2 text-xs text-slate-300">Radius
              <select className={cn(select, "w-auto")} value={radius} onChange={(event) => { resetActions(); setRadius(Number(event.target.value)); }}>
                {[2, 5, 8, 15, 25].map((value) => <option key={value} value={value}>{value} km</option>)}
              </select>
            </label>
          </div>
          <div className="flex flex-wrap gap-1.5" aria-label="Facility categories">
            {facilityCategories.slice(0, 6).map(({ value, label, icon: Icon }) => (
              <button key={value} type="button" aria-pressed={category === value} onClick={() => changeFacilityCategory(value)}
                className={cn(control, category === value && "border-cyan-300/40 bg-cyan-300/10 text-cyan-100")}>
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />{label}
              </button>
            ))}
          </div>
          <details className="text-xs text-slate-300">
            <summary className="gv-focus cursor-pointer rounded py-1.5">Other services and situations</summary>
            <div className="mt-1 grid gap-2 sm:grid-cols-2">
              <label>Nearby service<select className={cn(select, "mt-1")} value={category} onChange={(event) => changeFacilityCategory(event.target.value as NearbyCategory)}>
                {facilityCategories.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
              </select></label>
              <label>Situation to share<select className={cn(select, "mt-1")} value={situation} onChange={(event) => { setSituation(event.target.value); if (event.target.value) changeFacilityCategory(chooseCategory(event.target.value)); }}>
                <option value="">Choose a situation</option>{situations.map((item) => <option key={item}>{item}</option>)}
              </select></label>
            </div>
          </details>
          <MiniMap traffic={traffic} center={[lng, lat]} pins={pins} route={canRoute ? route : null} accuracy={point.accuracy}
            selected={facilityId} onSelect={selectFacility} onPin={(pin) => { resetLocation(); setGps(null); setManual(pin); }} />
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400" role="status">
            <span>{facilityStatus}</span>
            {nearby?.coverage.fetchedAt && <DataFreshness status={offline ? "cached" : nearby.coverage.freshness} source={nearby.coverage.source} timestamp={nearby.coverage.fetchedAt} compact />}
            {!offline && found && (!nearby || nearby.coverage.state === "unavailable") && (
              <button type="button" className={control} onClick={() => { setNearbyLookup(null); setRetry((value) => value + 1); }}>Retry</button>
            )}
          </div>
          {facilities.length > 0 && (
            <ul className="gv-scroll max-h-44 space-y-1 overflow-auto" aria-label="Mapped facility results">
              {facilities.map((record) => {
                const stationPhone = formatPhone(record.tags);
                return (
                  <li key={record.id}>
                    <button type="button" className={cn("gv-focus flex min-h-10 w-full items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5 text-left text-sm hover:bg-white/10", facilityId === record.id ? "border-cyan-300/40 bg-cyan-300/10" : "border-white/[0.08] bg-[#162131]")}
                      aria-pressed={facilityId === record.id} onClick={() => selectFacility(record.id)}>
                      <span className="min-w-0">
                        <span className="block truncate">{record.name}</span>
                        {stationPhone && (
                          <span className="block font-mono text-[11px] text-emerald-300">
                            Station tel: {stationPhone}
                          </span>
                        )}
                      </span>
                      <span className="shrink-0 text-[11px] tabular-nums text-slate-300">{record.distanceKm.toFixed(1)} km</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          {facility && (
            <article className="space-y-3 rounded-xl border border-cyan-300/30 bg-[#162131] p-3.5 shadow-lg" aria-label="Selected facility">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="rounded-md border border-cyan-300/25 bg-cyan-400/10 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-cyan-200">
                      {subcategoryLabel}
                    </span>
                    {category === "hospital" && (
                      <span className={cn(
                        "rounded-md border px-1.5 py-0.5 text-[10px] font-medium",
                        (enriched?.emergencyDepartment ?? facility.tags.emergency) === "yes"
                          ? "border-emerald-400/35 bg-emerald-500/10 text-emerald-200"
                          : "border-white/10 bg-white/5 text-slate-300"
                      )}>
                        {(enriched?.emergencyDepartment ?? facility.tags.emergency) === "yes"
                          ? "Emergency dept confirmed"
                          : "Emergency dept unconfirmed"}
                      </span>
                    )}
                  </div>
                  <p className="mt-1.5 text-sm font-semibold text-slate-50">{enriched?.facilityName ?? facility.name}</p>
                  <p className="mt-0.5 text-xs text-slate-300">{enriched?.address || address || formatCoordinatesForFacility(facility)}</p>
                  <p className="mt-0.5 text-[11px] text-slate-400">{facility.distanceKm.toFixed(1)} km straight-line · {facility.source}</p>
                  {(enriched?.openingHours || facility.tags.opening_hours) && (
                    <p className="mt-0.5 text-xs text-slate-300">Hours · {enriched?.openingHours ?? facility.tags.opening_hours}</p>
                  )}
                  {enriched?.website && (
                    <a href={enriched.website} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()} className="mt-1 inline-flex items-center gap-1 text-xs text-cyan-300 underline underline-offset-2 hover:text-cyan-200">
                      Official website <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                    </a>
                  )}
                </div>
              </div>

              {/* Contact Enrichment Block */}
              <div className="rounded-lg border border-white/10 bg-[#0B1220] p-2.5">
                {enrichment?.loading && (
                  <div role="status" className="flex items-center gap-2 text-xs text-cyan-200">
                    <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-cyan-300/30 border-t-cyan-300" />
                    Checking Overpass, official directories & configured providers…
                  </div>
                )}

                {!enrichment?.loading && enriched && enriched.contacts.length > 0 && (
                  <div className="space-y-2">
                    {enriched.hasConflict && enriched.conflictSummary && (
                      <p className="rounded border border-amber-400/35 bg-amber-500/10 px-2 py-1 text-[11px] text-amber-200">
                        {enriched.conflictSummary}
                      </p>
                    )}
                    {enriched.contacts.map((contact) => {
                      const badge = verificationBadge(contact.verificationStatus);
                      return (
                        <div key={`${contact.normalizedPhoneNumber}-${contact.sourceProvider}`} className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] pb-2 last:border-b-0 last:pb-0">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-base font-bold tracking-tight tabular-nums text-white">{contact.phoneNumber}</span>
                              <span className={cn("rounded-full border px-1.5 py-0.5 text-[10px] font-medium", badge.cls)}>
                                {badge.label}
                              </span>
                            </div>
                            <p className="text-[11px] text-slate-300">{contact.contactPurpose}</p>
                            <p className="text-[10px] text-slate-400">
                              Source: {contact.sourceProvider}
                              {contact.sourceUrl && (
                                <> · <a href={contact.sourceUrl} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()} className="underline hover:text-slate-200">View source</a></>
                              )}
                              {" · "}Checked {new Date(contact.retrievedAt).toLocaleTimeString()}
                            </p>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <button type="button" className={cn(control, "border-emerald-400/40 bg-emerald-500/15 text-emerald-100")} onClick={() => setCall(call === `facility:${contact.phoneNumber}` ? "" : `facility:${contact.phoneNumber}`)}>
                              <Phone className="h-3.5 w-3.5" aria-hidden="true" /> Call
                            </button>
                            <button type="button" className={control} onClick={() => void copy(contact.phoneNumber)}>
                              Copy
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {!enrichment?.loading && (!enriched || enriched.contacts.length === 0) && (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-xs font-medium text-slate-200">
                        {enrichment?.error ? "Contact lookup temporarily unavailable." : "Direct telephone number unavailable."}
                      </p>
                      <p className="text-[11px] text-slate-400">
                        Use verified national emergency (112) above or retry enrichment.
                      </p>
                    </div>
                    <button type="button" className={control} disabled={offline} onClick={() => void triggerEnrich(facility, true)}>
                      Find contact number
                    </button>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap gap-1.5">
                <button type="button" className={cn(control, "border-cyan-300/35 text-cyan-100")} disabled={offline || routingFor === routeKey} onClick={() => void loadRoute(facility)}>
                  <Navigation className="h-4 w-4" aria-hidden="true" />{routingFor === routeKey ? "Finding route…" : "Preview directions"}
                </button>
                <button type="button" className={control} onClick={() => { onShowPlace(facility); onClose(); }}>Show on main map</button>
              </div>
              {call.startsWith("facility:") && (
                <div className="rounded-lg bg-[#080D16]/60 p-2 text-xs text-slate-300">
                  <p className="mb-1">
                    Confirm this facility number before dialling. Source: {phoneSource ?? "public directory"}.{" "}
                    {phoneSourceUrl && <a href={phoneSourceUrl} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()} className="underline hover:text-white">Verify source</a>}
                  </p>
                  <a href={`tel:${call.slice("facility:".length)}`} className={control}>Open dialler for {call.slice("facility:".length)}</a>
                </div>
              )}
              <div role="status" className="text-xs text-slate-300">
                {canRoute && route && (
                  <>
                    <p>{route.distanceKm.toFixed(1)} km by road · About {Math.round(route.trafficAdjustedMinutes ?? route.durationMinutes)} min driving</p>
                    <p className="text-[11px] text-slate-400">{route.source} · {route.freshness}{route.fetchedAt ? ` · ${new Date(route.fetchedAt).toLocaleTimeString()}` : ""}</p>
                    <button type="button" className={cn(control, "mt-2")} onClick={() => onDirections(facility, point)}>Open route planner <ArrowUpRight className="h-4 w-4" aria-hidden="true" /></button>
                  </>
                )}
                {routePreview?.key === routeKey && !canRoute && <p className="text-amber-200">No driving route was returned. Try again or check local conditions.</p>}
              </div>
            </article>
          )}
        </section>

        <details className="rounded-xl border border-white/10 bg-[#162131] px-3 py-2 text-xs text-slate-300">
          <summary className="gv-focus cursor-pointer rounded py-1 text-sm font-medium text-slate-100">Travel advisories and reported incidents</summary>
          {localAdvisories.map((item) => <p key={item.id} className="mt-2">{item.title} · <a className="gv-focus underline" href={item.sourceUrl} target="_blank" rel="noreferrer">{item.source}</a></p>)}
          {localIncidents.slice(0, 5).map((item) => <p key={item.id} className="mt-2">{item.title} · {item.roadName} · {item.source}</p>)}
          <p className="mt-2 text-slate-400">Reports cover only the roads and areas included by each provider.</p>
        </details>

        <details className="rounded-xl border border-white/10 bg-[#162131] px-3 py-2 text-xs text-slate-300">
          <summary className="gv-focus cursor-pointer rounded py-1 text-sm font-medium text-slate-100">Offline directory and location storage</summary>
          <p className="my-2">Saving a fix keeps its coordinates on this device until you erase it.</p>
          <div className="flex flex-wrap gap-1.5">
            <button type="button" className={control} onClick={() => void saveOfflineDirectory()}>Save directory</button>
            {offlineReady && <a className={control} href="/safety/directory">Open saved directory</a>}
            {validFix(gps) && <button type="button" className={control} onClick={() => {
              try { localStorage.setItem(storageKey, JSON.stringify(gps)); setNotice("Location fix saved on this device."); }
              catch { setNotice("Device storage is unavailable."); }
            }}>Save this fix</button>}
            <button type="button" className={control} onClick={() => {
              try {
                const fix: unknown = JSON.parse(localStorage.getItem(storageKey) ?? "null");
                if (!validFix(fix)) throw new Error("Invalid saved fix");
                resetLocation();
                setGps({ ...fix, name: "Last known device fix", saved: true });
                setNotice("Saved location restored. Review its timestamp before using it.");
              } catch { setNotice("No usable saved location is available."); }
            }}>Use saved fix</button>
            <button type="button" className={control} onClick={() => {
              try { localStorage.removeItem(storageKey); if (gps?.saved) { resetLocation(); setGps(null); } setNotice("Saved location erased."); }
              catch { setNotice("Device storage is unavailable."); }
            }}>Erase saved fix</button>
          </div>
        </details>
        <time className="sr-only" dateTime={openNow.toISOString()}>Contacts checked for the current date</time>
          </>
        )}
      </div>
    </dialog>
  );
}

function formatCoordinatesForFacility(place: Facility) {
  return `${place.lat.toFixed(5)}, ${place.lng.toFixed(5)}`;
}
