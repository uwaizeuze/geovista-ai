import crypto from "node:crypto";
import { getDb, type RescueReportRecord } from "@/lib/db/database";
import { contactsFor } from "@/lib/emergency";
import { fetchOverpassNearbyPOIs, reverseGeocodeArea } from "@/lib/providers/geocoding";
import type { OsmPoiRecord } from "@/lib/types/geo";
import { haversineDistanceKm } from "@/lib/utils";
import {
  ANIMAL_RESCUE_CATEGORIES,
  SOS_SERVICE_CATEGORIES,
  triageAnimalRescueIncident,
  type AnimalRescueCategoryId,
  type AnimalTriageResult,
  type RescueOrganizationCandidate,
} from "@/lib/safety/animal-rescue-types";

export {
  ANIMAL_RESCUE_CATEGORIES,
  SOS_SERVICE_CATEGORIES,
  triageAnimalRescueIncident,
  type AnimalRescueCategoryId,
  type AnimalTriageResult,
  type RescueOrganizationCandidate,
};

export async function discoverAnimalRescueServices(params: {
  lat: number;
  lng: number;
  citySlug?: string;
  category?: string;
}): Promise<{
  areaName: string;
  countryCode: string | null;
  organizations: RescueOrganizationCandidate[];
  verifiedHelplines: Array<{ name: string; number: string; scope: string; source: string }>;
}> {
  const area = await reverseGeocodeArea(params.lat, params.lng).catch(() => null);
  const countryCode = area?.countryCode ?? (params.citySlug === "srinagar" || params.citySlug === "manali" ? "IN" : null);
  const areaName = area?.displayName ?? params.citySlug ?? `${params.lat.toFixed(3)}, ${params.lng.toFixed(3)}`;
  const today = new Date().toISOString().slice(0, 10);

  const [vets, shelters] = await Promise.all([
    fetchOverpassNearbyPOIs({ lat: params.lat, lng: params.lng, radiusMeters: 10000, category: "veterinary" }).catch(
      () => [] as OsmPoiRecord[]
    ),
    fetchOverpassNearbyPOIs({ lat: params.lat, lng: params.lng, radiusMeters: 12000, category: "animal_rescue" }).catch(
      () => [] as OsmPoiRecord[]
    ),
  ]);

  const organizations: RescueOrganizationCandidate[] = [];
  const seen = new Set<string>();

  for (const poi of [...vets, ...shelters]) {
    const key = poi.name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const dist = Math.round(haversineDistanceKm(params.lat, params.lng, poi.lat, poi.lng) * 100) / 100;
    const isShelter = poi.tags.amenity === "animal_shelter" || poi.tags.amenity === "animal_boarding";
    organizations.push({
      id: poi.id,
      name: poi.name,
      orgType: isShelter ? "animal_shelter" : "vet_clinic",
      phone: poi.tags["contact:phone"] ?? poi.tags.phone ?? null,
      address: [poi.tags["addr:street"], poi.tags["addr:city"], poi.tags["addr:district"]].filter(Boolean).join(", ") || null,
      serviceArea: area?.city || area?.district || params.citySlug || "Local Area",
      supportedAnimals: isShelter ? "Stray / domestic rescue (verify intake capacity by phone)" : "Veterinary treatment (call to confirm emergency care)",
      emergencyHours: poi.tags.opening_hours ?? null,
      lat: poi.lat,
      lng: poi.lng,
      distanceKm: dist,
      website: poi.tags.website ?? poi.tags["contact:website"] ?? null,
      source: poi.source,
      verifiedOn: today,
    });
  }

  // Official verified institutional entries (zero fabricated phone numbers!)
  if (countryCode === "IN") {
    organizations.push({
      id: "official-in-1962-mvu",
      name: "Dept. of Animal Husbandry & Dairying — Toll-Free Mobile Veterinary Helpline",
      orgType: "govt_animal_husbandry",
      phone: "1962",
      address: "State / District Veterinary Control Room",
      serviceArea: "India (Participatory State MVU Districts)",
      supportedAnimals: "Livestock, stray & domestic veterinary triage",
      emergencyHours: "Verify local district MVU hours",
      lat: null,
      lng: null,
      distanceKm: null,
      website: "https://dahd.gov.in/",
      source: "Department of Animal Husbandry & Dairying (Govt of India)",
      verifiedOn: "2026-12-01",
    });

    if (params.citySlug === "srinagar" || /jammu|kashmir|srinagar/i.test(areaName)) {
      organizations.push({
        id: "official-jk-wildlife",
        name: "Department of Wildlife Protection, Jammu & Kashmir",
        orgType: "wildlife_authority",
        phone: null, // Verified portal provided rather than guessing direct field cell
        address: "Manda / Dachigam / Regional Wildlife Control Desk, J&K",
        serviceArea: "Srinagar & Jammu & Kashmir",
        supportedAnimals: "Wild mammals, leopards, black bears, birds of prey & protected wildlife",
        emergencyHours: "Route urgent threats through 112 Police/ERSS for wildlife range relay",
        lat: 34.1398,
        lng: 74.9189,
        distanceKm: Math.round(haversineDistanceKm(params.lat, params.lng, 34.1398, 74.9189) * 10) / 10,
        website: "https://jkwildlife.com/",
        source: "Official J&K Department of Wildlife Protection Portal",
        verifiedOn: "2026-12-01",
      });
    }
  }

  const verifiedContacts = countryCode
    ? contactsFor({ countryCode, state: area?.state, city: area?.city, district: area?.district, name: area?.name }).map((c) => ({
        name: c.name,
        number: c.number,
        scope: c.scope,
        source: c.source,
      }))
    : [];

  return {
    areaName,
    countryCode,
    organizations: organizations.slice(0, 14),
    verifiedHelplines: verifiedContacts,
  };
}

export function createConfirmedRescueReport(params: {
  idempotencyKey?: string;
  userId?: string | null;
  citySlug: string;
  category: string;
  animalType: string;
  description: string;
  lat?: number | null;
  lng?: number | null;
  locationLabel: string;
  organizationId?: string | null;
  organizationName?: string | null;
  organizationPhone?: string | null;
  reporterContact?: string | null;
  consentGiven: boolean;
  confirmedByUser: boolean;
}): {
  record: RescueReportRecord;
  deduplicated: boolean;
  triage: AnimalTriageResult;
  dispatchHonestyNote: string;
} {
  const triage = triageAnimalRescueIncident({
    category: params.category,
    animalType: params.animalType,
    description: params.description,
  });

  // Never store raw reporter phone publicly; mask all but last 2 digits for audit logs
  const redactedContact = params.reporterContact
    ? `${"*".repeat(Math.max(0, params.reporterContact.length - 2))}${params.reporterContact.slice(-2)}`
    : null;

  const key =
    params.idempotencyKey ||
    `rsc-${crypto
      .createHash("sha256")
      .update(`${params.userId ?? "anon"}:${params.citySlug}:${params.category}:${params.animalType}:${params.locationLabel}`)
      .digest("hex")
      .slice(0, 16)}`;

  const hasOrgChannel = Boolean(params.organizationPhone);
  const status: RescueReportRecord["status"] = !params.confirmedByUser
    ? "awaiting_confirmation"
    : hasOrgChannel
      ? "submitted"
      : "unable_to_contact";

  const { record, deduplicated } = getDb().createOrGetRescueReport({
    idempotencyKey: key,
    userId: params.userId ?? null,
    citySlug: params.citySlug,
    category: params.category,
    animalType: params.animalType,
    description: params.description,
    urgency: triage.urgency,
    lat: triage.isWildlife ? null : params.lat ?? null, // Protect sensitive wildlife coordinates from public DB exposure
    lng: triage.isWildlife ? null : params.lng ?? null,
    locationLabel: params.locationLabel,
    organizationId: params.organizationId ?? null,
    organizationName: params.organizationName ?? null,
    organizationPhone: params.organizationPhone ?? null,
    reporterContactRedacted: redactedContact,
    consentGiven: params.consentGiven,
    aiClassificationNote: triage.classificationNote,
    safetyGuidance: triage.safetyGuidance,
    status,
  });

  const dispatchHonestyNote = !params.confirmedByUser
    ? "Report prepared in Awaiting Confirmation state. GeoVista has NOT sent any alert or dispatched any team."
    : hasOrgChannel
      ? `Report logged locally with status "${status}". Please dial ${params.organizationPhone} directly to speak with the responder — GeoVista does NOT guarantee automatic physical dispatch.`
      : `Report saved for reference with status "unable_to_contact" because this organization has no verified direct SMS/webhook dispatch API. GeoVista does NOT trigger automatic physical dispatch — call 112 / 1962 or the official portal directly.`;

  return { record, deduplicated, triage, dispatchHonestyNote };
}
