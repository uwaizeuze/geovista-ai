import type { PlaceImageInfo } from "@/lib/types/geo";

export interface PhotoPlace {
  name: string;
  lat: number;
  lng: number;
  slug?: string;
}

const cache = new Map<string, Promise<PlaceImageInfo | null>>();

export function loadPlacePhoto(place: PhotoPlace): Promise<PlaceImageInfo | null> {
  const params = new URLSearchParams({
    name: place.name.slice(0, 160),
    lat: String(place.lat),
    lng: String(place.lng),
  });
  if (place.slug) params.set("slug", place.slug.slice(0, 120));
  const key = params.toString();
  const existing = cache.get(key);
  if (existing) return existing;

  if (cache.size >= 80) {
    const oldest = cache.keys().next().value;
    if (oldest) cache.delete(oldest);
  }
  const request: Promise<PlaceImageInfo | null> = fetch(`/api/geo/place-image?${key}`)
    .then((response) => {
      if (!response.ok) throw new Error("Photo request failed");
      return response.json() as Promise<{ image: PlaceImageInfo | null }>;
    })
    .then(({ image }) => image)
    .catch(() => {
      if (cache.get(key) === request) cache.delete(key);
      return null;
    });
  cache.set(key, request);
  return request;
}
