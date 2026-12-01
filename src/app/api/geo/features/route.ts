import { type NextRequest, NextResponse } from "next/server";
import { SRINAGAR_HYDRO_GEOJSON } from "@/lib/data/srinagar-seed";
import { getDb } from "@/lib/db/database";

export async function GET(request: NextRequest) {
  const citySlug = request.nextUrl.searchParams.get("citySlug") || "srinagar";
  const db = getDb();
  const destinations = db.getDestinationsByCity(citySlug);
  const roads = db.getRoadsByCity(citySlug);

  const destinationGeoJson: GeoJSON.FeatureCollection = {
    type: "FeatureCollection",
    features: destinations.map((d) => ({
      type: "Feature",
      geometry: {
        type: "Point",
        coordinates: [d.lng, d.lat],
      },
      properties: {
        id: d.id,
        slug: d.slug,
        name: d.name,
        category: d.category,
        elevationMeters: d.elevationMeters,
        provenance: d.provenance,
        has3dTwin: d.has3dTwin,
        aiScore: d.popularity.aiRecommendationScore,
      },
    })),
  };

  const roadsGeoJson: GeoJSON.FeatureCollection = {
    type: "FeatureCollection",
    features: roads.map((r) => ({
      type: "Feature",
      geometry: {
        type: "LineString",
        coordinates: r.coordinates,
      },
      properties: {
        id: r.id,
        name: r.name,
        roadClass: r.roadClass,
        lengthKm: r.lengthKm,
        trafficLevel: r.trafficLevel,
      },
    })),
  };

  return NextResponse.json({
    citySlug,
    hydrology: citySlug === "srinagar" ? SRINAGAR_HYDRO_GEOJSON : { type: "FeatureCollection", features: [] },
    destinations: destinationGeoJson,
    roads: roadsGeoJson,
  });
}
