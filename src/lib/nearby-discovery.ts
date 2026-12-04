import type { DataFreshnessStatus, DestinationRecord, OsmPoiRecord } from "@/lib/types/geo";

export const nearbyCategories = [
  "all",
  "tourism",
  "amenity",
  "hotels",
  "markets",
  "daily_essentials",
  "cultural",
  "parks",
  "health",
  "transit",
  "services",
  "safety",
  "hospital",
  "police",
  "ambulance",
  "fire_rescue",
  "roadside",
  "tourist_assistance",
  "veterinary",
  "animal_rescue",
  "wildlife_rescue",
] as const;

export type NearbyCategory = typeof nearbyCategories[number];

export interface NearbyDiscoveryResult {
  center: { lat: number; lng: number };
  radiusKm: number;
  spatialEngine: string;
  localNearby: Array<DestinationRecord & { distanceKm: number }>;
  osmNearby: Array<OsmPoiRecord & { distanceKm: number }>;
  coverage: {
    state: "available" | "unavailable";
    source: string;
    fetchedAt: string | null;
    freshness: DataFreshnessStatus;
  };
}

export function matchesNearbyCategory(place: DestinationRecord, category: NearbyCategory): boolean {
  const tags = place.tags.map((tag) => tag.toLowerCase());
  const hasTag = (pattern: RegExp) => tags.some((tag) => pattern.test(tag));
  switch (category) {
    case "hospital":
    case "police":
    case "ambulance":
    case "fire_rescue":
    case "roadside":
    case "tourist_assistance":
    case "veterinary":
    case "animal_rescue":
    case "wildlife_rescue": return false;
    case "safety": return place.category === "emergency";
    case "all": return true;
    case "tourism": return ["landmark", "heritage", "shrine", "garden", "lake", "mountain", "viewpoint", "park"].includes(place.category);
    case "amenity": return place.category === "restaurant" || hasTag(/^(restaurant|cafe|traditional-food|wazwan)$/);
    case "hotels": return place.category === "hotel" || hasTag(/^(hotel|houseboat|homestay|resort|lodging)$/);
    case "markets": return place.category === "market" || hasTag(/^(market|shopping)$/);
    case "cultural": return place.category === "shrine" || place.category === "heritage";
    case "parks": return place.category === "park" || place.category === "garden";
    case "health": return place.category === "emergency";
    case "transit": return place.category === "transport";
    case "services": return hasTag(/^(bank|atm|fuel|petrol-station)$/);
    case "daily_essentials": return ["transport", "market", "emergency"].includes(place.category);
  }
}

export function matchesOsmCategory(place: OsmPoiRecord, category: NearbyCategory): boolean {
  const { group, tags } = place;
  switch (category) {
    case "hospital": return tags.amenity === "hospital" || tags.healthcare === "hospital";
    case "police": return tags.amenity === "police";
    case "ambulance": return tags.emergency === "ambulance_station";
    case "fire_rescue": return tags.amenity === "fire_station" || tags.emergency === "mountain_rescue";
    case "roadside": return tags.shop === "car_repair" || tags.emergency === "towing" || tags.shop === "towing";
    case "tourist_assistance": return tags.tourism === "information" && (!tags.information || tags.information === "office");
    case "veterinary": return tags.amenity === "veterinary" || tags.healthcare === "veterinary";
    case "animal_rescue":
    case "wildlife_rescue":
      return tags.amenity === "animal_shelter" || tags.amenity === "animal_boarding" || tags.amenity === "veterinary";
    case "safety": return /^(police|fire_station|shelter|ambulance_station|car_repair|towing|information)$/.test(tags.amenity || tags.emergency || tags.shop || tags.tourism || "");
    case "all": return true;
    case "tourism": return group === "attraction" || group === "cultural";
    case "amenity": return group === "restaurant";
    case "hotels": return group === "hotel";
    case "markets": return tags.amenity === "marketplace" || Boolean(tags.shop);
    case "cultural": return group === "cultural";
    case "parks": return tags.leisure === "garden" || tags.leisure === "park";
    case "health": return group === "emergency";
    case "transit": return group === "transport" && tags.amenity !== "fuel" && tags.amenity !== "parking";
    case "services": return /^(bank|atm|fuel)$/.test(tags.amenity ?? "");
    case "daily_essentials": return ["transport", "market", "emergency"].includes(group);
  }
}

const days = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];

export function isDocumentedOpen(hours: string | undefined, timeZone: string | undefined, now: Date): boolean {
  if (hours?.trim() === "24/7") return true;
  if (!hours || !timeZone) return false;
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat("en-GB", {
      timeZone,
      weekday: "short",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).formatToParts(now);
  } catch {
    return false;
  }
  const today = days.indexOf(parts.find((part) => part.type === "weekday")?.value.slice(0, 2) ?? "");
  const currentMinute = Number(parts.find((part) => part.type === "hour")?.value) * 60 +
    Number(parts.find((part) => part.type === "minute")?.value);
  const rules = hours.split(";").map((rule) =>
    /^\s*(Mo|Tu|We|Th|Fr|Sa|Su)(?:-(Mo|Tu|We|Th|Fr|Sa|Su))?\s+(\d{2}):(\d{2})-(\d{2}):(\d{2})\s*$/.exec(rule)
  );
  // An unsupported exception may override a normal rule, so only a fully understood schedule is used.
  if (today < 0 || rules.some((rule) => !rule)) return false;
  return rules.some((rule) => {
    if (!rule) return false;
    const startDay = days.indexOf(rule[1]);
    const endDay = days.indexOf(rule[2] ?? rule[1]);
    const isInRule = (day: number) => (day - startDay + 7) % 7 <= (endDay - startDay + 7) % 7;
    const [startHour, startPart, endHour, endPart] = rule.slice(3).map(Number);
    if (startHour > 23 || startPart > 59 || endHour > 24 || endPart > 59 || (endHour === 24 && endPart > 0)) return false;
    const start = startHour * 60 + startPart;
    const end = endHour * 60 + endPart;
    if (start === end) return false;
    return end > start
      ? isInRule(today) && currentMinute >= start && currentMinute < end
      : (isInRule(today) && currentMinute >= start) || (isInRule((today + 6) % 7) && currentMinute < end);
  });
}
