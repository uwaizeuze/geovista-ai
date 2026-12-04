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
        minzoom: 9,
        maxzoom: 19,
        layout: { visibility: "none" },
        paint: {
          "raster-opacity": 0.68,
          "raster-saturation": 0.25,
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

    // Dedicated Bridge Highlight Layer underneath traffic speeds so bridge jams still read red/amber
    map.addLayer({
      id: "geovista-bridges-highlight",
      type: "line",
      source: "geovista-traffic",
      filter: ["==", ["get", "roadClass"], "bridge"],
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        "line-color": "#0EA5E9",
        "line-width": ["interpolate", ["linear"], ["zoom"], 11, 5.5, 16, 11],
        "line-opacity": 0.42,
      },
    });

    map.addLayer({
      id: "geovista-traffic-casing",
      type: "line",
      source: "geovista-traffic",
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        "line-color": "#050912",
        "line-width": ["interpolate", ["linear"], ["zoom"], 10, 3.2, 16, 9],
        "line-opacity": 0.62,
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
        "line-opacity": 0.48,
        "line-dasharray": [2.2, 1.6],
      },
    });

    // High-contrast outer glow beneath congested / jammed / closed segments
    map.addLayer({
      id: "geovista-traffic-jam-halo",
      type: "line",
      source: "geovista-traffic",
      filter: ["in", ["get", "trafficLevel"], ["literal", ["congested", "severe", "very_slow", "closed"]]],
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        "line-color": [
          "match",
          ["get", "trafficLevel"],
          "congested",
          "#F97316",
          "severe",
          "#EF4444",
          "very_slow",
          "#DC2626",
          "closed",
          "#BE123C",
          "#EF4444",
        ],
        "line-width": ["interpolate", ["linear"], ["zoom"], 10, 10.5, 16, 22],
        "line-blur": 4,
        "line-opacity": 0.72,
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
          "#22C55E",
          "moderate",
          "#EAB308",
          "congested",
          "#F97316",
          "severe",
          "#EF4444",
          "very_slow",
          "#DC2626",
          "closed",
          "#BE123C",
          "#64748b",
        ],
        "line-width": [
          "interpolate", ["linear"], ["zoom"],
          10, [
            "match",
            ["get", "trafficLevel"],
            ["very_slow", "severe", "closed"],
            5.5,
            "congested",
            4.8,
            ["match", ["get", "roadClass"], "highway", 3.2, "arterial", 2.7, 2.0],
          ],
          16, [
            "match",
            ["get", "trafficLevel"],
            ["very_slow", "severe", "closed"],
            10.5,
            "congested",
            9.0,
            ["match", ["get", "roadClass"], "highway", 6.0, "arterial", 5.0, 3.8],
          ],
        ],
        "line-opacity": 0.96,
      },
    });

    // High-visibility warning stripe directly on jammed & closed roads
    map.addLayer({
      id: "geovista-traffic-closed-dash",
      type: "line",
      source: "geovista-traffic",
      filter: ["in", ["get", "trafficLevel"], ["literal", ["congested", "severe", "very_slow", "closed"]]],
      layout: { "line-cap": "butt", "line-join": "round" },
      paint: {
        "line-color": "#FFF1F2",
        "line-width": ["interpolate", ["linear"], ["zoom"], 10, 1.6, 16, 3.2],
        "line-dasharray": [1.8, 2.0],
        "line-opacity": 0.9,
      },
    });

    map.addLayer({
      id: "geovista-road-hit-area",
      type: "line",
      source: "geovista-traffic",
      paint: { "line-opacity": 0, "line-width": 16 },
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
    jamOnly?: boolean;
  }
): void {
  const { corridors, coverageStatus, trafficProvider, layers, jamOnly = false } = params;
  const src = map.getSource("geovista-traffic") as maplibregl.GeoJSONSource | undefined;
  if (!src) return;

  const hasFlowData = coverageStatus !== "unavailable" || layers.simulationMode;
  const visibleCorridors = corridors.filter((road) => {
    if (road.coordinates.length < 2) return false;
    if (!jamOnly) return true;
    return ["moderate", "congested", "severe", "very_slow", "closed"].includes(road.trafficLevel);
  });

  src.setData({
    type: "FeatureCollection",
    features: visibleCorridors.map((c) => ({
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
  const showLiveTiles = layers.traffic && !layers.simulationMode && hasLiveTomTom && !jamOnly;

  setVis("geovista-tomtom-tiles-layer", Boolean(showLiveTiles));
  setVis("geovista-road-hit-area", layers.roads);
  if (map.getLayer("geovista-traffic-line")) {
    map.setPaintProperty(
      "geovista-traffic-line",
      "line-opacity",
      showLiveTiles ? ["step", ["zoom"], 0.65, 12, 0.92] : 0.92
    );
  }
  const showTrafficLines = layers.roads && layers.traffic && hasFlowData;
  setVis("geovista-traffic-casing", layers.roads);
  setVis("geovista-roads-neutral", layers.roads && !jamOnly);
  setVis("geovista-traffic-jam-halo", showTrafficLines);
  setVis("geovista-traffic-line", showTrafficLines);
  setVis("geovista-traffic-closed-dash", showTrafficLines);
  setVis("geovista-bridges-highlight", layers.bridges && !jamOnly);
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
  function onEnter() {
    map.getCanvas().style.cursor = "pointer";
  }
  function onLeave() {
    map.getCanvas().style.cursor = "";
  }
  map.on("click", selectRoad);
  map.on("mouseenter", "geovista-road-hit-area", onEnter);
  map.on("mouseleave", "geovista-road-hit-area", onLeave);
  return () => {
    map.off("click", selectRoad);
    map.off("mouseenter", "geovista-road-hit-area", onEnter);
    map.off("mouseleave", "geovista-road-hit-area", onLeave);
  };
}
