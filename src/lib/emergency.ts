import type { ReverseGeocodedArea } from "./providers/geocoding";
import directory from "./data/emergency-directory.json";

export const { verifiedOn, reviewBy, countries } = directory;

function normalize(value?: string) {
  return value?.trim().toLowerCase().replace(/&/g, "and").replace(/ district$/, "");
}

export function directoryContacts(date = new Date()) {
  if (date.toISOString().slice(0, 10) >= reviewBy) return [];
  return directory.contacts.map(contact => ({ ...contact, verifiedOn }));
}

export function contactsFor(area: Partial<ReverseGeocodedArea>, date = new Date()) {
  const country = area.countryCode?.trim().toUpperCase();
  const localities = [area.district, area.city, area.name].map(normalize);
  return directoryContacts(date).filter(contact =>
    contact.country === country &&
    (!contact.state || normalize(contact.state) === normalize(area.state)) &&
    (!contact.locality || localities.includes(normalize(contact.locality)))
  );
}
export const situations = ["Vehicle breakdown","Lost","Medical assistance","Accident","Stuck in snow","Blocked road","Need fuel","Police assistance","Need accommodation","Stranded in a remote area","Tourist assistance","Lost belongings"] as const;
const PLACE_QUERY_PREFIX =
  /^\s*(?:what can you tell me about|tell me about|where is|directions to|route to|navigate to|how far is|find nearby|search for|reviews? for|photos? of|visiting hours|opening hours)\b/i;

export const safetyIntent =
  /\b(sos|ambulance|stuck|stranded|broke down|breakdown|i(?: am|'m|’m) lost|share my location|call (?:the )?(?:police|ambulance|112|911|emergency)|need (?:an? )?(?:ambulance|hospital|police|medical|emergency|rescue|help)|medical emergency)\b|^\s*(?:emergency|helpline|police|hospital)\s*[!?.]*$/i;

export function isUrgentSafetyIntent(query: string): boolean {
  const trimmed = query.trim();
  if (!trimmed) return false;
  if (PLACE_QUERY_PREFIX.test(trimmed)) return false;
  return safetyIntent.test(trimmed);
}
