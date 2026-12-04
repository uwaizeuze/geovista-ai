export const SOS_SERVICE_CATEGORIES = [
  { id: "police", label: "Police", emergencyNumberHint: "100 / 112" },
  { id: "ambulance", label: "Ambulance", emergencyNumberHint: "108 / 102 / 112" },
  { id: "fire_rescue", label: "Fire & rescue", emergencyNumberHint: "101 / 112" },
  { id: "hospital", label: "Nearby hospitals", emergencyNumberHint: "112 / 108" },
  { id: "disaster", label: "Disaster management", emergencyNumberHint: "1070 / 112" },
  { id: "mountain_rescue", label: "Mountain rescue", emergencyNumberHint: "112" },
  { id: "tourist_assistance", label: "Tourist assistance", emergencyNumberHint: "1363 / State helpline" },
  { id: "women_assistance", label: "Women's assistance", emergencyNumberHint: "181 / 1091" },
  { id: "child_protection", label: "Child protection", emergencyNumberHint: "1098" },
  { id: "animal_rescue", label: "Animal rescue", emergencyNumberHint: "1962 / Local NGOs" },
  { id: "veterinary", label: "Veterinary emergency", emergencyNumberHint: "1962 / Vet Clinics" },
  { id: "wildlife_rescue", label: "Wildlife rescue", emergencyNumberHint: "Forest Dept / 112" },
] as const;

export const ANIMAL_RESCUE_CATEGORIES = [
  { id: "injured_stray", label: "Injured stray animal", isWildlife: false },
  { id: "road_accident", label: "Road accident involving an animal", isWildlife: false },
  { id: "animal_distress", label: "Animal in distress / trapped", isWildlife: false },
  { id: "veterinary_emergency", label: "Veterinary emergency", isWildlife: false },
  { id: "animal_cruelty", label: "Animal cruelty reporting", isWildlife: false },
  { id: "lost_abandoned", label: "Lost or abandoned animal", isWildlife: false },
  { id: "wildlife_rescue", label: "Wildlife rescue", isWildlife: true },
  { id: "bird_rescue", label: "Bird / raptor rescue", isWildlife: true },
  { id: "shelter_assistance", label: "Animal shelter assistance", isWildlife: false },
] as const;

export type AnimalRescueCategoryId = (typeof ANIMAL_RESCUE_CATEGORIES)[number]["id"];

export interface RescueOrganizationCandidate {
  id: string;
  name: string;
  orgType: "vet_hospital" | "vet_clinic" | "animal_shelter" | "govt_animal_husbandry" | "wildlife_authority";
  phone: string | null;
  address: string | null;
  serviceArea: string;
  supportedAnimals: string;
  emergencyHours: string | null;
  lat: number | null;
  lng: number | null;
  distanceKm: number | null;
  website: string | null;
  source: string;
  verifiedOn: string;
}

export interface AnimalTriageResult {
  urgency: "critical" | "urgent" | "standard";
  isWildlife: boolean;
  classificationNote: string;
  safetyGuidance: string;
  suggestedOrgTypes: string[];
}

export function triageAnimalRescueIncident(params: {
  category: string;
  animalType: string;
  description: string;
}): AnimalTriageResult {
  const combined = `${params.category} ${params.animalType} ${params.description}`.toLowerCase();
  const isWildlife =
    params.category === "wildlife_rescue" ||
    params.category === "bird_rescue" ||
    /\b(leopard|bear|wild|snake|cobra|viper|monkey|macaque|deer|eagle|kite|owl|vulture|jackal|fox|porcupine|wildlife)\b/.test(
      combined
    );

  const isCritical =
    /\b(bleeding|hit by|accident|unconscious|seizure|choking|trapped|collapsed|poison|fatal|critical|aggressive)\b/.test(
      combined
    ) ||
    params.category === "road_accident" ||
    params.category === "wildlife_rescue";

  const isUrgent =
    isCritical ||
    params.category === "injured_stray" ||
    params.category === "veterinary_emergency" ||
    /\b(limp|wound|fracture|broken|hungry|dehydrated|abandoned|puppy|kitten)\b/.test(combined);

  const urgency: AnimalTriageResult["urgency"] = isCritical ? "critical" : isUrgent ? "urgent" : "standard";

  const safetyGuidance = isWildlife
    ? "WILDLIFE SAFETY PRIORITY: Keep at least 30–50m safe distance. Do NOT approach, corner, feed, transport, or physically handle injured or stressed wildlife. Keep bystanders away and contact authorized Forest / Wildlife responders only."
    : "SAFETY NOTICE: Approach calmly only if traffic and hazards allow. Avoid cornering or grabbing frightened injured animals without trained handlers. GeoVista provides preliminary incident triage only — NOT a veterinary diagnosis.";

  return {
    urgency,
    isWildlife,
    classificationNote: `Preliminary triage (${urgency.toUpperCase()}): categorized as ${
      isWildlife ? "wildlife/avian incident" : "domestic/companion/stray animal incident"
    }. Not a veterinary medical diagnosis.`,
    safetyGuidance,
    suggestedOrgTypes: isWildlife
      ? ["State Forest / Wildlife Protection Dept", "Authorized Wildlife Rescue Center"]
      : ["Govt Mobile Veterinary Helpline (1962)", "Nearby Veterinary Hospital / Shelter NGO"],
  };
}
