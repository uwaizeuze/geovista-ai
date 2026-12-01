import type { FacilitySubcategory } from "@/lib/types/safety";
import type { OsmPoiRecord } from "@/lib/types/geo";
import { haversineDistanceKm } from "@/lib/utils";

const ENTRANCE_OR_ANCILLARY_NAME =
  /\b(gate|entrance|exit|entry|parking|car park|canteen|cafeteria|hostel|quarters|boundary|wall|atm|gate\s*\d+)\b/i;

const SPECIALIZED_HOSPITAL_NAME =
  /\b(leprosy|kidney|renal|eye|ophthalm|dental|maternity|gynae|orthop|cancer|oncology|cardiac|heart|mental|psychiat|chest|tb|tuberculosis|skin|dermat|bone|ent|children|pediatric|paediatric)\b/i;

export function isExcludedEmergencyFeature(name: string, tags: Record<string, string>): boolean {
  if (tags.entrance || tags.barrier === "gate" || tags.amenity === "parking") return true;
  if (ENTRANCE_OR_ANCILLARY_NAME.test(name)) return true;
  return false;
}

export function classifyFacilitySubcategory(
  name: string,
  tags: Record<string, string>
): FacilitySubcategory {
  const lower = name.toLowerCase();
  if (isExcludedEmergencyFeature(name, tags)) return "hospital_entrance";
  if (tags.amenity === "police") return "police";
  if (tags.amenity === "fire_station" || tags.emergency === "mountain_rescue") return "fire_rescue";
  if (tags.emergency === "ambulance_station") return "ambulance";
  if (tags.amenity === "pharmacy" || tags.shop === "chemist") return "pharmacy";
  if (tags.amenity === "clinic" || tags.healthcare === "clinic" || /\bclinic\b/i.test(lower)) return "clinic";
  if (tags.shop === "car_repair" || tags.shop === "towing" || tags.emergency === "towing") return "roadside";
  if (tags.tourism === "information") return "tourist_assistance";
  if (tags.amenity === "hospital" || tags.healthcare === "hospital") {
    if (tags.emergency === "yes") return "emergency_department";
    if (SPECIALIZED_HOSPITAL_NAME.test(lower)) return "specialized_hospital";
    return "general_hospital";
  }
  return "other";
}

function normalizeFacilityTitle(name: string): string {
  return name
    .toLowerCase()
    .replace(/\b(hospital|medical|institute|clinic|police|station|gate|entrance|dept|department)\b/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function deduplicateFacilities<T extends OsmPoiRecord>(records: T[]): T[] {
  const kept: T[] = [];
  for (const record of records) {
    const norm = normalizeFacilityTitle(record.name);
    const existingIndex = kept.findIndex((other) => {
      const distKm = haversineDistanceKm(record.lat, record.lng, other.lat, other.lng);
      if (distKm > 0.5) return false;
      const otherNorm = normalizeFacilityTitle(other.name);
      return norm === otherNorm || (norm.length >= 4 && (otherNorm.includes(norm) || norm.includes(otherNorm)));
    });

    if (existingIndex === -1) {
      kept.push(record);
      continue;
    }

    // Prefer Overpass / richer-tagged records over bare Photon records
    const existing = kept[existingIndex];
    const existingScore = Object.keys(existing.tags).length + (existing.source.includes("Overpass") ? 5 : 0);
    const nextScore = Object.keys(record.tags).length + (record.source.includes("Overpass") ? 5 : 0);
    if (nextScore > existingScore) {
      kept[existingIndex] = record;
    }
  }
  return kept;
}
