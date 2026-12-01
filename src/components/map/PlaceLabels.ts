import type { Map } from "maplibre-gl";
import type { DestinationRecord, OsmPoiRecord } from "@/lib/types/geo";

import { destinationAliases } from "@/lib/destination-names";

function withLocalName(name: string, localName?: string): string {
  const local = localName?.trim();
  if (!local || name.toLowerCase().includes(local.toLowerCase())) return name;
  return `${name} (${local})`;
}

export function destinationLabel(destination: DestinationRecord): string {
  return withLocalName(destination.name, destinationAliases(destination.id)[0]);
}

export function osmPoiLabel(poi: OsmPoiRecord): string {
  const { tags } = poi;
  const localName = tags.loc_name || tags.alt_name?.split(";")[0] || tags.name;
  return withLocalName(tags["name:en"] || poi.name, localName);
}

const nameLayers = new Set(["place", "poi", "water_name", "waterway", "mountain_peak", "transportation_name"]);

export function addLocalBasemapLabels(map: Map): void {
  for (const layer of map.getStyle()?.layers ?? []) {
    if (layer.type !== "symbol" || !layer["source-layer"] || !nameLayers.has(layer["source-layer"])) continue;
    const original = layer.layout?.["text-field"];
    if (!original || !JSON.stringify(original).includes("name")) continue;

    map.setLayoutProperty(layer.id, "text-field", [
      "let",
      "displayName", ["coalesce", ["get", "name:en"], ["get", "name_en"], ["get", "name:latin"], ["get", "name"], ""],
      "localName", [
        "coalesce", ["get", "loc_name"], ["get", "alt_name"],
        ["get", "name:nonlatin"], ["get", "name"], "",
      ],
      [
        "case",
        ["all",
          ["!=", ["var", "displayName"], ""],
          ["!=", ["var", "localName"], ""],
          ["!=", ["downcase", ["var", "displayName"]], ["downcase", ["var", "localName"]]],
        ],
        ["concat", ["var", "displayName"], " (", ["var", "localName"], ")"],
        ["var", "displayName"],
      ],
    ]);
  }
}
