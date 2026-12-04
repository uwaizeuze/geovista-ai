"use client";

import { useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import {
  Activity,
  BedDouble,
  Calendar,
  Car,
  CloudSun,
  Compass,
  Download,
  ExternalLink,
  Landmark,
  MapPin,
  PawPrint,
  ShieldCheck,
  Siren,
  Sparkles,
  Utensils,
} from "lucide-react";
import type {
  AccommodationCandidate,
  ActivityAndTransportOption,
  IconicPlaceResult,
  RestaurantCandidate,
  TravelItineraryBundle,
} from "@/lib/travel/discovery";
import type { BookingRequestRecord } from "@/lib/db/database";
import { cn } from "@/lib/utils";

type ServiceId =
  | "iconic"
  | "hotels"
  | "book_stay"
  | "restaurants"
  | "itinerary"
  | "activities"
  | "transport"
  | "events"
  | "weather"
  | "sos"
  | "animal_rescue";

interface UserAgentHubProps {
  citySlug: string;
  cityName: string;
  onFlyToCoords?: (lng: number, lat: number, name?: string) => void;
  onOpenEmergency?: (query: string) => void;
  onOpenIntelTab?: (tab: "weather" | "traffic" | "discover" | "all") => void;
}

const SERVICE_CARDS: Array<{
  id: ServiceId;
  title: string;
  desc: string;
  icon: typeof Compass;
  tone: string;
}> = [
  { id: "iconic", title: "Iconic Places", desc: "Landmarks, gardens & trails", icon: Landmark, tone: "text-cyan-300" },
  { id: "hotels", title: "Find Hotels", desc: "Stays, houseboats & budgets", icon: BedDouble, tone: "text-sky-300" },
  { id: "book_stay", title: "Book a Stay", desc: "Approval-gated reservation prep", icon: ShieldCheck, tone: "text-emerald-300" },
  { id: "restaurants", title: "Restaurants", desc: "Dining, cafes & Wazwan", icon: Utensils, tone: "text-amber-300" },
  { id: "itinerary", title: "Plan a Trip", desc: "Multi-day budget planner", icon: Sparkles, tone: "text-indigo-300" },
  { id: "activities", title: "Find Activities", desc: "Shikara, tours & cable car", icon: Activity, tone: "text-teal-300" },
  { id: "transport", title: "Find Transport", desc: "Transit hubs & routes", icon: Car, tone: "text-slate-200" },
  { id: "events", title: "Local Events", desc: "Verified advisories & fairs", icon: Calendar, tone: "text-emerald-200" },
  { id: "weather", title: "Weather Intel", desc: "Live Open-Meteo conditions", icon: CloudSun, tone: "text-yellow-300" },
  { id: "sos", title: "Emergency SOS", desc: "Police, medical, 112/181/1098", icon: Siren, tone: "text-rose-300" },
  { id: "animal_rescue", title: "Animal Rescue", desc: "Vet clinics, 1962 & wildlife", icon: PawPrint, tone: "text-amber-200" },
];

export function UserAgentHub({
  citySlug,
  cityName,
  onFlyToCoords,
  onOpenEmergency,
  onOpenIntelTab,
}: UserAgentHubProps) {
  const reducedMotion = useReducedMotion();
  const [activeService, setActiveService] = useState<ServiceId>("iconic");
  const [destinationInput, setDestinationInput] = useState(cityName);
  const [budgetInr, setBudgetInr] = useState(3000);
  const [tripBudgetInr, setTripBudgetInr] = useState(20000);
  const [tripDays, setTripDays] = useState(3);
  const [adults, setAdults] = useState(2);
  const [checkIn, setCheckIn] = useState(() => new Date(Date.now() + 86_400_000).toISOString().slice(0, 10));
  const [checkOut, setCheckOut] = useState(() => new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10));

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [iconicPlaces, setIconicPlaces] = useState<IconicPlaceResult[]>([]);
  const [hotels, setHotels] = useState<AccommodationCandidate[]>([]);
  const [restaurants, setRestaurants] = useState<RestaurantCandidate[]>([]);
  const [regionalHighlights, setRegionalHighlights] = useState<Array<{ dish: string; description: string }>>([]);
  const [activities, setActivities] = useState<ActivityAndTransportOption[]>([]);
  const [itinerary, setItinerary] = useState<TravelItineraryBundle | null>(null);

  // Booking Approval State
  const [bookingDraft, setBookingDraft] = useState<BookingRequestRecord | null>(null);
  const [bookingNote, setBookingNote] = useState<string | null>(null);
  const [itinerarySavedMsg, setItinerarySavedMsg] = useState<string | null>(null);

  async function runServiceDiscovery(service: ServiceId) {
    setActiveService(service);
    setError(null);
    setBookingNote(null);
    setItinerarySavedMsg(null);

    if (service === "sos") {
      onOpenEmergency?.("Emergency assistance");
      return;
    }
    if (service === "animal_rescue") {
      onOpenEmergency?.("animal rescue");
      return;
    }
    if (service === "weather") {
      onOpenIntelTab?.("weather");
      return;
    }
    if (service === "events") {
      onOpenIntelTab?.("all");
      return;
    }

    setLoading(true);
    try {
      const payload =
        service === "hotels" || service === "book_stay"
          ? { kind: "hotels", destination: destinationInput || cityName, citySlug, maxBudgetInr: budgetInr, adults, checkIn, checkOut }
          : service === "restaurants"
            ? { kind: "restaurants", destination: destinationInput || cityName, citySlug }
            : service === "activities" || service === "transport"
              ? { kind: "activities", destination: destinationInput || cityName, citySlug }
              : service === "itinerary"
                ? { kind: "itinerary", destination: destinationInput || cityName, citySlug, days: tripDays, adults, budgetInr: tripBudgetInr }
                : { kind: "iconic", destination: destinationInput || cityName, citySlug };

      const res = await fetch("/api/travel/discover", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = (await res.json()) as {
        error?: string;
        places?: IconicPlaceResult[];
        hotels?: AccommodationCandidate[];
        restaurants?: RestaurantCandidate[];
        regionalHighlights?: Array<{ dish: string; description: string }>;
        options?: ActivityAndTransportOption[];
        itinerary?: TravelItineraryBundle;
      };
      if (!res.ok) throw new Error(json.error ?? `Request failed (${res.status})`);
      if (json.places) setIconicPlaces(json.places);
      if (json.hotels) setHotels(json.hotels);
      if (json.restaurants) setRestaurants(json.restaurants);
      if (json.regionalHighlights) setRegionalHighlights(json.regionalHighlights);
      if (json.options) setActivities(json.options);
      if (json.itinerary) setItinerary(json.itinerary);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load service results.");
    } finally {
      setLoading(false);
    }
  }

  async function prepareStayBooking(hotel: AccommodationCandidate) {
    setError(null);
    setBookingNote(null);
    try {
      const res = await fetch("/api/bookings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "prepare",
          citySlug,
          propertyName: hotel.name,
          checkIn,
          checkOut,
          adults,
          rooms: 1,
          estimatedNightlyInr: hotel.estimatedNightlyRangeInr?.min ?? null,
          bookingUrl: hotel.referralBookingUrl,
          provider: hotel.bookingProvider,
        }),
      });
      const json = (await res.json()) as {
        error?: string;
        record?: BookingRequestRecord;
        summaryText?: string;
      };
      if (!res.ok || !json.record) throw new Error(json.error ?? "Booking preparation failed.");
      setBookingDraft(json.record);
      setBookingNote(json.summaryText ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not prepare booking.");
    }
  }

  async function confirmBookingReferral(id: string) {
    setError(null);
    try {
      const res = await fetch("/api/bookings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "approve_referral", id }),
      });
      const json = (await res.json()) as { error?: string; booking?: BookingRequestRecord; note?: string };
      if (!res.ok || !json.booking) throw new Error(json.error ?? "Approval failed.");
      setBookingDraft(json.booking);
      setBookingNote(json.note ?? "Approved redirect to external partner checkout.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Approval failed.");
    }
  }

  async function saveCurrentItinerary() {
    if (!itinerary) return;
    try {
      const res = await fetch("/api/itineraries", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          citySlug: itinerary.citySlug,
          title: `${itinerary.days}-Day ${itinerary.destination} Plan`,
          daysCount: itinerary.days,
          plan: itinerary,
        }),
      });
      if (!res.ok) throw new Error("Save failed");
      setItinerarySavedMsg("Saved itinerary to workspace persistence.");
    } catch {
      setError("Could not save itinerary.");
    }
  }

  function exportItineraryJson() {
    if (!itinerary) return;
    const blob = new Blob([JSON.stringify(itinerary, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `geovista-${itinerary.citySlug}-${itinerary.days}d-itinerary.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div
      className="space-y-3"
      onPointerDown={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      {/* Service Tile Grid */}
      <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
        {SERVICE_CARDS.map((card) => {
          const Icon = card.icon;
          const active = activeService === card.id;
          return (
            <motion.button
              key={card.id}
              type="button"
              whileTap={reducedMotion ? undefined : { scale: 0.98 }}
              onClick={() => void runServiceDiscovery(card.id)}
              aria-pressed={active}
              className={cn(
                "gv-focus flex min-h-14 flex-col items-start justify-between rounded-xl border p-2 text-left transition",
                active
                  ? "border-cyan-400/50 bg-cyan-400/12"
                  : "border-white/10 bg-[#101826] hover:border-white/25 hover:bg-[#162131]"
              )}
            >
              <div className="flex items-center gap-1.5">
                <Icon className={cn("h-3.5 w-3.5 shrink-0", card.tone)} aria-hidden="true" />
                <span className="text-[11px] font-semibold text-slate-100">{card.title}</span>
              </div>
              <span className="mt-0.5 line-clamp-1 text-[10px] text-slate-400">{card.desc}</span>
            </motion.button>
          );
        })}
      </div>

      {/* Contextual Filter Bar */}
      <div className="space-y-2 rounded-xl border border-white/10 bg-[#0B1220] p-2.5">
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <label className="text-[10px] font-medium text-slate-300">
            Area / Landmark
            <input
              type="text"
              value={destinationInput}
              onChange={(e) => setDestinationInput(e.target.value)}
              placeholder={cityName}
              className="gv-focus mt-1 w-full rounded-lg border border-white/10 bg-[#080D16] px-2.5 py-1.5 text-xs text-slate-100"
            />
          </label>
          {(activeService === "hotels" || activeService === "book_stay") && (
            <label className="text-[10px] font-medium text-slate-300">
              Max Nightly Budget (₹ INR)
              <input
                type="number"
                min={500}
                step={500}
                value={budgetInr}
                onChange={(e) => setBudgetInr(Number(e.target.value) || 3000)}
                className="gv-focus mt-1 w-full rounded-lg border border-white/10 bg-[#080D16] px-2.5 py-1.5 text-xs text-slate-100"
              />
            </label>
          )}
          {activeService === "itinerary" && (
            <div className="grid grid-cols-2 gap-1.5">
              <label className="text-[10px] font-medium text-slate-300">
                Days
                <input
                  type="number"
                  min={1}
                  max={7}
                  value={tripDays}
                  onChange={(e) => setTripDays(Math.min(7, Math.max(1, Number(e.target.value) || 3)))}
                  className="gv-focus mt-1 w-full rounded-lg border border-white/10 bg-[#080D16] px-2 py-1.5 text-xs text-slate-100"
                />
              </label>
              <label className="text-[10px] font-medium text-slate-300">
                Total Budget ₹
                <input
                  type="number"
                  min={2000}
                  step={1000}
                  value={tripBudgetInr}
                  onChange={(e) => setTripBudgetInr(Number(e.target.value) || 20000)}
                  className="gv-focus mt-1 w-full rounded-lg border border-white/10 bg-[#080D16] px-2 py-1.5 text-xs text-slate-100"
                />
              </label>
            </div>
          )}
        </div>
        {(activeService === "hotels" || activeService === "book_stay") && (
          <div className="grid grid-cols-3 gap-1.5 text-[10px] text-slate-300">
            <label>
              Check-in
              <input
                type="date"
                value={checkIn}
                onChange={(e) => setCheckIn(e.target.value)}
                className="gv-focus mt-0.5 w-full rounded border border-white/10 bg-[#080D16] px-1.5 py-1 text-[11px] text-slate-100"
              />
            </label>
            <label>
              Check-out
              <input
                type="date"
                value={checkOut}
                onChange={(e) => setCheckOut(e.target.value)}
                className="gv-focus mt-0.5 w-full rounded border border-white/10 bg-[#080D16] px-1.5 py-1 text-[11px] text-slate-100"
              />
            </label>
            <label>
              Adults
              <input
                type="number"
                min={1}
                max={10}
                value={adults}
                onChange={(e) => setAdults(Math.max(1, Number(e.target.value) || 2))}
                className="gv-focus mt-0.5 w-full rounded border border-white/10 bg-[#080D16] px-1.5 py-1 text-[11px] text-slate-100"
              />
            </label>
          </div>
        )}
        <button
          type="button"
          disabled={loading}
          onClick={() => void runServiceDiscovery(activeService)}
          className="gv-focus inline-flex min-h-9 w-full items-center justify-center rounded-lg bg-cyan-400 px-3 text-xs font-semibold text-slate-950 transition hover:bg-cyan-300 disabled:opacity-50"
        >
          {loading ? "Researching verified sources…" : `Search ${SERVICE_CARDS.find((c) => c.id === activeService)?.title}`}
        </button>
      </div>

      {error && (
        <p role="alert" className="rounded-xl border border-rose-400/35 bg-rose-500/15 p-2.5 text-xs text-rose-200">
          {error}
        </p>
      )}

      {loading && (
        <div className="space-y-2" role="status" aria-label="Loading service results">
          <div className="h-16 animate-pulse rounded-xl bg-white/[0.06]" />
          <div className="h-16 animate-pulse rounded-xl bg-white/[0.04]" />
        </div>
      )}

      {/* Mandatory Booking Summary & Approval Dialog */}
      {bookingDraft && (
        <div
          role="region"
          aria-label="Mandatory booking approval review"
          className="space-y-2 rounded-xl border border-emerald-400/40 bg-[#0F2422] p-3 text-xs"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-emerald-200">Booking Summary ({bookingDraft.status.replaceAll("_", " ")})</span>
            <button
              type="button"
              onClick={() => setBookingDraft(null)}
              className="text-[10px] text-slate-300 hover:text-white"
            >
              Close
            </button>
          </div>
          <p className="font-semibold text-white">{bookingDraft.propertyName}</p>
          {bookingNote && <p className="text-[11px] leading-relaxed text-slate-200">{bookingNote}</p>}
          <p className="text-[10px] text-slate-300">
            Idempotency Ref: <span className="font-mono">{bookingDraft.id}</span> · Mode B External Referral (No payment stored)
          </p>
          <div className="flex flex-wrap gap-2">
            {bookingDraft.status === "awaiting_approval" && (
              <button
                type="button"
                onClick={() => void confirmBookingReferral(bookingDraft.id)}
                className="gv-focus rounded-lg bg-emerald-400 px-3 py-1.5 text-[11px] font-semibold text-slate-950 hover:bg-emerald-300"
              >
                Approve &amp; Unlock Booking Link
              </button>
            )}
            {bookingDraft.status === "referred" && bookingDraft.bookingUrl && (
              <a
                href={bookingDraft.bookingUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(e) => e.stopPropagation()}
                className="gv-focus inline-flex items-center gap-1 rounded-lg border border-cyan-400/50 bg-cyan-400/15 px-3 py-1.5 text-[11px] font-semibold text-cyan-100 hover:bg-cyan-400/25"
              >
                Open Verified Booking Website <ExternalLink className="h-3 w-3" />
              </a>
            )}
          </div>
        </div>
      )}

      {/* Results: Iconic Places */}
      {!loading && activeService === "iconic" && iconicPlaces.length > 0 && (
        <div className="space-y-2">
          {iconicPlaces.slice(0, 8).map((p) => (
            <article key={p.id} className="rounded-xl border border-white/10 bg-[#101826] p-2.5 text-xs">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="font-semibold text-white">{p.name}</p>
                  <p className="text-[10px] capitalize text-cyan-300">
                    {p.category}
                    {p.distanceKm !== null ? ` · ${p.distanceKm} km` : ""}
                    {p.visitingHours ? ` · ${p.visitingHours}` : ""}
                  </p>
                </div>
                {onFlyToCoords && (
                  <button
                    type="button"
                    onClick={() => onFlyToCoords(p.lng, p.lat, p.name)}
                    className="gv-focus inline-flex items-center gap-1 rounded border border-cyan-400/35 px-2 py-1 text-[10px] text-cyan-200 hover:bg-cyan-400/15"
                  >
                    <MapPin className="h-3 w-3" /> Map
                  </button>
                )}
              </div>
              <p className="mt-1 text-[11px] text-slate-300">{p.description}</p>
              <p className="mt-1 text-[10px] text-slate-400">
                Source: {p.source} · {p.entryFee ?? "Entry fee: check onsite"}
              </p>
            </article>
          ))}
        </div>
      )}

      {/* Results: Hotels & Book Stay */}
      {!loading && (activeService === "hotels" || activeService === "book_stay") && hotels.length > 0 && (
        <div className="space-y-2">
          {hotels.slice(0, 6).map((h) => (
            <article key={h.id} className="rounded-xl border border-white/10 bg-[#101826] p-2.5 text-xs">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="font-semibold text-white">{h.name}</p>
                  <p className="text-[10px] capitalize text-sky-300">
                    {h.category}
                    {h.distanceKm !== null ? ` · ${h.distanceKm} km` : ""}
                    {h.stars ? ` · ${h.stars}★` : ""}
                  </p>
                </div>
                {onFlyToCoords && (
                  <button
                    type="button"
                    onClick={() => onFlyToCoords(h.lng, h.lat, h.name)}
                    className="gv-focus rounded border border-white/15 px-2 py-1 text-[10px] text-slate-200 hover:border-cyan-400/40"
                  >
                    Map
                  </button>
                )}
              </div>
              {h.estimatedNightlyRangeInr && (
                <p className="mt-1 text-[11px] text-amber-200">
                  Est. ₹{h.estimatedNightlyRangeInr.min.toLocaleString("en-IN")}–₹{h.estimatedNightlyRangeInr.max.toLocaleString("en-IN")}/night (verify live tariff)
                </p>
              )}
              {h.amenities.length > 0 && (
                <p className="mt-0.5 text-[10px] text-slate-400">Listed tags: {h.amenities.join(" · ")}</p>
              )}
              <div className="mt-2 flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() => void prepareStayBooking(h)}
                  className="gv-focus rounded-lg border border-emerald-400/40 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-semibold text-emerald-100 hover:bg-emerald-500/25"
                >
                  Prepare Booking Summary
                </button>
                <a
                  href={h.referralBookingUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(e) => e.stopPropagation()}
                  className="gv-focus inline-flex items-center gap-1 rounded-lg border border-white/15 px-2.5 py-1 text-[11px] text-cyan-200 hover:bg-white/10"
                >
                  Check Availability <ExternalLink className="h-3 w-3" />
                </a>
              </div>
            </article>
          ))}
        </div>
      )}

      {/* Results: Restaurants & Regional Specialties */}
      {!loading && activeService === "restaurants" && (restaurants.length > 0 || regionalHighlights.length > 0) && (
        <div className="space-y-2">
          {regionalHighlights.map((dish) => (
            <div key={dish.dish} className="rounded-xl border border-amber-400/25 bg-amber-500/10 p-2.5 text-xs">
              <p className="font-semibold text-amber-200">{dish.dish}</p>
              <p className="mt-0.5 text-[11px] text-slate-200">{dish.description}</p>
            </div>
          ))}
          {restaurants.slice(0, 6).map((r) => (
            <article key={r.id} className="rounded-xl border border-white/10 bg-[#101826] p-2.5 text-xs">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="font-semibold text-white">{r.name}</p>
                  <p className="text-[10px] text-slate-400">
                    {r.cuisine ?? r.category}
                    {r.distanceKm !== null ? ` · ${r.distanceKm} km` : ""}
                    {r.openingHours ? ` · ${r.openingHours}` : ""}
                  </p>
                </div>
                {onFlyToCoords && (
                  <button
                    type="button"
                    onClick={() => onFlyToCoords(r.lng, r.lat, r.name)}
                    className="gv-focus rounded border border-white/15 px-2 py-1 text-[10px] text-cyan-200"
                  >
                    Map
                  </button>
                )}
              </div>
              {r.phone && (
                <a href={`tel:${r.phone}`} onClick={(e) => e.stopPropagation()} className="mt-1 inline-block font-mono text-[10px] text-emerald-300 hover:underline">
                  Tel: {r.phone}
                </a>
              )}
            </article>
          ))}
        </div>
      )}

      {/* Results: Activities & Transport */}
      {!loading && (activeService === "activities" || activeService === "transport") && activities.length > 0 && (
        <div className="space-y-2">
          {activities
            .filter((o) => (activeService === "transport" ? o.kind === "transit" || o.kind === "taxi_transfer" : o.kind !== "transit"))
            .slice(0, 6)
            .map((act) => (
              <article key={act.id} className="rounded-xl border border-white/10 bg-[#101826] p-2.5 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <p className="font-semibold text-white">{act.name}</p>
                  <span className="rounded border border-cyan-400/30 px-1.5 py-0.5 text-[10px] capitalize text-cyan-200">
                    {act.weatherSuitability.replaceAll("_", " ")}
                  </span>
                </div>
                <p className="mt-1 text-[11px] text-slate-300">{act.description}</p>
                <p className="mt-1 text-[10px] text-slate-400">{act.weatherNote} · {act.safetyNote}</p>
                {act.officialUrl && (
                  <a
                    href={act.officialUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) => e.stopPropagation()}
                    className="mt-1 inline-flex items-center gap-1 text-[10px] text-cyan-300 hover:underline"
                  >
                    Official portal <ExternalLink className="h-2.5 w-2.5" />
                  </a>
                )}
              </article>
            ))}
        </div>
      )}

      {/* Results: Multi-Day Budget Itinerary */}
      {!loading && activeService === "itinerary" && itinerary && (
        <div className="space-y-2.5 rounded-xl border border-indigo-400/30 bg-[#101826] p-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="font-semibold text-white">{itinerary.days}-Day {itinerary.destination} Plan</p>
              <p className="text-[10px] text-slate-400">{itinerary.weatherSummary}</p>
            </div>
            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={() => void saveCurrentItinerary()}
                className="gv-focus rounded-lg border border-emerald-400/40 bg-emerald-500/15 px-2 py-1 text-[10px] font-semibold text-emerald-100"
              >
                Save Plan
              </button>
              <button
                type="button"
                onClick={exportItineraryJson}
                className="gv-focus inline-flex items-center gap-1 rounded-lg border border-white/15 px-2 py-1 text-[10px] text-slate-200"
              >
                <Download className="h-3 w-3" /> Export
              </button>
            </div>
          </div>
          {itinerarySavedMsg && <p className="text-[11px] text-emerald-300">{itinerarySavedMsg}</p>}
          <div className="rounded-lg border border-white/10 bg-[#0B1220] p-2 text-[11px]">
            <p className="font-semibold text-cyan-200">
              Estimated Budget: ₹{itinerary.estimatedExpenseBreakdown.estimatedTotalInr.toLocaleString("en-IN")}{" "}
              {itinerary.estimatedExpenseBreakdown.withinBudget ? "(Within Target)" : "(Slightly Over Target)"}
            </p>
            <p className="text-[10px] text-slate-400">
              Stay ~₹{itinerary.estimatedExpenseBreakdown.accommodationInr.toLocaleString("en-IN")} · Food ~₹{itinerary.estimatedExpenseBreakdown.foodAndDiningInr.toLocaleString("en-IN")} · Transport ~₹{itinerary.estimatedExpenseBreakdown.localTransportInr.toLocaleString("en-IN")}
            </p>
            <p className="mt-0.5 text-[10px] text-amber-200/90">{itinerary.estimatedExpenseBreakdown.disclaimer}</p>
          </div>
          {itinerary.itineraryDays.map((day) => (
            <div key={day.day} className="rounded-lg border border-white/[0.08] bg-[#080D16] p-2">
              <p className="font-semibold text-slate-100">Day {day.day}: {day.theme}</p>
              <p className="mt-0.5 text-[11px] text-slate-300">Morning: {day.morning.join(" · ")}</p>
              <p className="text-[11px] text-slate-300">Afternoon/Evening: {[...day.afternoon, ...day.evening].join(" · ")}</p>
              <p className="text-[10px] text-amber-200">Dining: {day.diningNotes.join(", ")}</p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
