import * as maplibregl from "maplibre-gl";
import type {
  LayerToggles,
  RoadCorridorFeature,
  RouteResult,
  TrafficIntelligenceBundle,
} from "@/lib/types/geo";

export function ensureTrafficAndRouteLayers(map: maplibregl.Map): void {
  // 0. Live TomTom City-Wide Traffic Flow Raster Tiles (proxied securely server-side)
  if (!map.getSource("geovista-tomtom-flow-tiles")) {
    try {
      map.addSource("geovista-tomtom-flow-tiles", {
        type: "raster",
        tiles: ["/api/geo/traffic-tiles/{z}/{x}/{y}"],
        tileSize: 256,
        minzoom: 9,
        maxzoom: 19,
      });

      map.addLayer({
        id: "geovista-tomtom-tiles-layer",
        type: "raster",
        source: "geovista-tomtom-flow-tiles",
        maxzoom: 12,
        layout: { visibility: "none" },
        paint: {
          "raster-opacity": 0.72,
          "raster-saturation": 0.15,
          "raster-fade-duration": 150,
        },
      });
    } catch {
      // Guard if style rejects raster source during transition
    }
  }

  // 1. Road Corridor Network & Honest Traffic Overlay
  if (!map.getSource("geovista-traffic")) {
    map.addSource("geovista-traffic", {
      type: "geojson",
      data: { type: "FeatureCollection", features: [] },
    });

    map.addLayer({
      id: "geovista-traffic-casing",
      type: "line",
      source: "geovista-traffic",
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        "line-color": "#080C14",
        "line-width": ["interpolate", ["linear"], ["zoom"], 10, 2.2, 16, 6.6],
        "line-opacity": 0.48,
      },
    });

    // Subtle baseline road alignment when live traffic is unavailable
    map.addLayer({
      id: "geovista-roads-neutral",
      type: "line",
      source: "geovista-traffic",
      filter: ["==", ["get", "trafficLevel"], "unknown"],
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        "line-color": "#64748b",
        "line-width": ["interpolate", ["linear"], ["zoom"], 10, 1.8, 15, 4.2],
        "line-opacity": 0.45,
        "line-dasharray": [2.2, 1.6],
      },
    });

    // Colored Traffic Flow Overlay ONLY for segments with live or simulated speed data
    map.addLayer({
      id: "geovista-traffic-line",
      type: "line",
      source: "geovista-traffic",
      filter: ["!=", ["get", "trafficLevel"], "unknown"],
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        "line-color": [
          "match",
          ["get", "trafficLevel"],
          "smooth",
          "#34D399",
          "moderate",
          "#FBBF24",
          "congested",
          "#F59E0B",
          "severe",
          "#EF4444",
          "very_slow",
          "#B91C1C",
          "closed",
          "#991B1B",
          "#64748b",
        ],
        "line-width": [
          "interpolate", ["linear"], ["zoom"],
          10, ["match", ["get", "roadClass"], "highway", 2.8, "arterial", 2.3, 1.6],
          16, ["match", ["get", "roadClass"], "highway", 5.8, "arterial", 4.7, 3.4],
        ],
        "line-opacity": 0.82,
      },
    });

    map.addLayer({
      id: "geovista-road-hit-area",
      type: "line",
      source: "geovista-traffic",
      paint: { "line-opacity": 0, "line-width": 14 },
    });

    // Dedicated Bridge Highlight Layer (Jhelum crossings)
    map.addLayer({
      id: "geovista-bridges-highlight",
      type: "line",
      source: "geovista-traffic",
      filter: ["==", ["get", "roadClass"], "bridge"],
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        "line-color": "#22D3EE",
        "line-width": ["interpolate", ["linear"], ["zoom"], 11, 3.5, 16, 8],
        "line-opacity": 0.72,
      },
    });
  }

  // 2. Active Navigation Route Source
  if (!map.getSource("geovista-route")) {
    map.addSource("geovista-route", {
      type: "geojson",
      data: { type: "FeatureCollection", features: [] },
    });

    map.addLayer({
      id: "geovista-route-alternative",
      type: "line",
      source: "geovista-route",
      filter: ["==", ["get", "kind"], "alternative"],
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": "#64748b", "line-width": 3.5, "line-opacity": 0.8 },
    });

    map.addLayer({
      id: "geovista-route-glow",
      type: "line",
      source: "geovista-route",
      filter: ["==", ["get", "kind"], "primary"],
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        "line-color": "#22D3EE",
        "line-width": 11,
        "line-opacity": 0.24,
        "line-blur": 4,
      },
    });

    map.addLayer({
      id: "geovista-route-core",
      type: "line",
      source: "geovista-route",
      filter: ["==", ["get", "kind"], "primary"],
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        "line-color": "#38BDF8",
        "line-width": 4.6,
        "line-opacity": 0.96,
      },
    });
  }
}

export function syncTrafficOverlayData(
  map: maplibregl.Map,
  params: {
    corridors: RoadCorridorFeature[];
    coverageStatus: TrafficIntelligenceBundle["coverageStatus"];
    trafficProvider?: string;
    layers: LayerToggles;
  }
): void {
  const { corridors, coverageStatus, trafficProvider, layers } = params;
  const src = map.getSource("geovista-traffic") as maplibregl.GeoJSONSource | undefined;
  if (!src) return;

  const hasFlowData = coverageStatus !== "unavailable" || layers.simulationMode;

  src.setData({
    type: "FeatureCollection",
    features: corridors.filter((road) => road.coordinates.length >= 2).map((c) => ({
      type: "Feature",
      geometry: {
        type: "LineString",
        coordinates: c.coordinates,
      },
      properties: {
        id: c.id,
        name: c.name,
        roadClass: c.roadClass,
        trafficLevel: layers.traffic && hasFlowData ? c.trafficLevel : "unknown",
      },
    })),
  });

  const setVis = (id: string, show: boolean) => {
    if (map.getLayer(id)) {
      map.setLayoutProperty(id, "visibility", show ? "visible" : "none");
    }
  };

  const hasLiveTomTom = trafficProvider?.startsWith("TomTom") && (coverageStatus === "live" || coverageStatus === "partial");
  const showLiveTiles = layers.traffic && !layers.simulationMode && hasLiveTomTom;

  setVis("geovista-tomtom-tiles-layer", Boolean(showLiveTiles));
  setVis("geovista-road-hit-area", layers.roads);
  if (map.getLayer("geovista-traffic-line")) {
    map.setPaintProperty("geovista-traffic-line", "line-opacity", showLiveTiles
      ? ["step", ["zoom"], 0, 12, 0.82]
      : 0.82);
  }
  setVis("geovista-traffic-casing", layers.roads);
  setVis("geovista-roads-neutral", layers.roads);
  setVis("geovista-traffic-line", layers.roads && layers.traffic && hasFlowData);
  setVis("geovista-bridges-highlight", layers.bridges);
}

export function syncActiveRouteData(
  map: maplibregl.Map,
  activeRoute: RouteResult | null
): void {
  const src = map.getSource("geovista-route") as maplibregl.GeoJSONSource | undefined;
  if (!src) return;

  const routes = activeRoute ? [activeRoute, ...(activeRoute.alternatives ?? [])] : [];
  src.setData({
    type: "FeatureCollection",
    features: routes.flatMap((route, index) => route.geometry.length >= 2 ? [{
      type: "Feature",
      geometry: { type: "LineString", coordinates: route.geometry },
      properties: { kind: index === 0 ? "primary" : "alternative" },
    }] : []),
  });
}

export function bindTrafficRoadSelection(map: maplibregl.Map, onSelect: (roadId: string) => void): () => void {
  function selectRoad(event: maplibregl.MapMouseEvent) {
    if (!map.getLayer("geovista-road-hit-area")) return;
    const [road] = map.queryRenderedFeatures(event.point, { layers: ["geovista-road-hit-area"] });
    if (typeof road?.properties.id === "string") onSelect(road.properties.id);
  }
  map.on("click", selectRoad);
  return () => { map.off("click", selectRoad); };
}
