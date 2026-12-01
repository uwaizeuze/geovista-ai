import * as maplibregl from "maplibre-gl";

export function ensureBuildingLayer(map: maplibregl.Map, isNight: boolean): void {
  const style = map.getStyle();
  if (!style) return;

  const vectorSourceName = Object.entries(style.sources).find(
    ([, src]) => (src as { type?: string } | undefined)?.type === "vector"
  )?.[0];

  if (!vectorSourceName || map.getLayer("geovista-osm-buildings-3d")) {
    return;
  }

  try {
    map.addLayer({
      id: "geovista-osm-buildings-3d",
      source: vectorSourceName,
      "source-layer": "building",
      type: "fill-extrusion",
      minzoom: 13.0,
      paint: {
        "fill-extrusion-color": [
          "interpolate",
          ["linear"],
          ["coalesce", ["get", "render_height"], ["get", "height"], 10],
          0,
          isNight ? "#111827" : "#64748b",
          18,
          isNight ? "#1e293b" : "#94a3b8",
          45,
          isNight ? "#334155" : "#cbd5e1",
        ],
        "fill-extrusion-height": [
          "coalesce",
          ["get", "render_height"],
          ["get", "height"],
          10,
        ],
        "fill-extrusion-base": ["coalesce", ["get", "render_min_height"], 0],
        "fill-extrusion-opacity": isNight ? 0.82 : 0.74,
        "fill-extrusion-vertical-gradient": true,
      },
    });
  } catch {
    // Style may not include a `building` vector source-layer
  }
}

export function toggleBuildingLayer(
  map: maplibregl.Map,
  visible: boolean,
  isNight: boolean
): void {
  if (!map.getLayer("geovista-osm-buildings-3d")) return;
  map.setLayoutProperty("geovista-osm-buildings-3d", "visibility", visible ? "visible" : "none");
  map.setPaintProperty("geovista-osm-buildings-3d", "fill-extrusion-opacity", isNight ? 0.82 : 0.74);
}
