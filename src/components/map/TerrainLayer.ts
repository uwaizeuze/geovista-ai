import * as maplibregl from "maplibre-gl";
import { SRINAGAR_HYDRO_GEOJSON } from "@/lib/data/srinagar-seed";
import type { CameraPerspective, LayerToggles, LiveWeatherIntelligence } from "@/lib/types/geo";

export function ensureTerrainAndHydrologyLayers(
  map: maplibregl.Map,
  isNight: boolean
): void {
  // 1. AWS Terrarium Real Elevation DEM
  if (!map.getSource("geovista-terrain")) {
    try {
      map.addSource("geovista-terrain", {
        type: "raster-dem",
        tiles: ["https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"],
        tileSize: 256,
        maxzoom: 14,
        encoding: "terrarium",
      });
    } catch {
      // Ignore duplicate source
    }
  }

  // 2. Subtle DEM Mountain Hillshade for Zabarwan & Himalayan slopes
  if (map.getSource("geovista-terrain") && !map.getLayer("geovista-hillshade")) {
    try {
      map.addLayer({
        id: "geovista-hillshade",
        type: "hillshade",
        source: "geovista-terrain",
        paint: {
          "hillshade-exaggeration": 0.42,
          "hillshade-shadow-color": isNight ? "#040812" : "#0f172a",
          "hillshade-highlight-color": isNight ? "#1e293b" : "#cbd5e1",
          "hillshade-accent-color": "#0b1220",
          "hillshade-illumination-direction": 315,
        },
      });
    } catch {
      // Ignore if hillshade unsupported in current style state
    }
  }

  // 3. Srinagar Hydrology (Dal Lake, Nigeen Lake, Jhelum River)
  if (!map.getSource("geovista-hydro")) {
    map.addSource("geovista-hydro", {
      type: "geojson",
      data: SRINAGAR_HYDRO_GEOJSON,
    });

    map.addLayer({
      id: "geovista-lakes-fill",
      type: "fill",
      source: "geovista-hydro",
      filter: ["==", ["get", "kind"], "lake"],
      paint: {
        "fill-color": isNight ? "#0c4a6e" : "#0284c7",
        "fill-opacity": isNight ? 0.34 : 0.14,
        "fill-outline-color": "#38bdf8",
      },
    });

    map.addLayer({
      id: "geovista-lakes-shoreline",
      type: "line",
      source: "geovista-hydro",
      filter: ["==", ["get", "kind"], "lake"],
      paint: {
        "line-color": "#22d3ee",
        "line-width": ["interpolate", ["linear"], ["zoom"], 10, 0.8, 15, 1.8],
        "line-opacity": isNight ? 0.45 : 0.28,
      },
    });

    map.addLayer({
      id: "geovista-river-glow",
      type: "line",
      source: "geovista-hydro",
      filter: ["==", ["get", "kind"], "river"],
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        "line-color": "#06b6d4",
        "line-width": ["interpolate", ["linear"], ["zoom"], 10, 5, 14, 13],
        "line-opacity": 0.2,
        "line-blur": 3,
      },
    });

    map.addLayer({
      id: "geovista-river-line",
      type: "line",
      source: "geovista-hydro",
      filter: ["==", ["get", "kind"], "river"],
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        "line-color": "#38bdf8",
        "line-width": ["interpolate", ["linear"], ["zoom"], 10, 2.2, 14, 6.8],
        "line-opacity": 0.82,
      },
    });
  }
}

export function applyTerrainAndAtmosphere(
  map: maplibregl.Map,
  params: {
    citySlug: string;
    perspective: CameraPerspective;
    is2DMode: boolean;
    isNight: boolean;
    layers: LayerToggles;
    weather: LiveWeatherIntelligence | null;
  }
): void {
  const { citySlug, perspective, is2DMode, isNight, layers, weather } = params;

  map.setProjection({ type: is2DMode ? "mercator" : "globe" });

  if (!is2DMode && layers.terrain3d && map.getSource("geovista-terrain")) {
    const exaggeration = perspective === "terrain" ? 1.72 : 1.42;
    map.setTerrain({ source: "geovista-terrain", exaggeration });
  } else {
    map.setTerrain(null);
  }

  const setVis = (id: string, visible: boolean) => {
    if (map.getLayer(id)) {
      map.setLayoutProperty(id, "visibility", visible ? "visible" : "none");
    }
  };

  setVis("geovista-hillshade", !is2DMode && layers.mountainShading);

  const isSrinagar = citySlug === "srinagar";
  setVis("geovista-lakes-fill", isSrinagar && layers.lakes && layers.waterBodies);
  setVis("geovista-lakes-shoreline", isSrinagar && layers.lakes && layers.waterBodies);
  setVis("geovista-river-glow", isSrinagar && layers.rivers && layers.waterBodies);
  setVis("geovista-river-line", isSrinagar && layers.rivers && layers.waterBodies);

  // Toggle style base water layers if present when waterBodies is disabled
  const styleLayers = map.getStyle()?.layers ?? [];
  for (const sl of styleLayers) {
    if (sl.id.includes("water") && !sl.id.startsWith("geovista-")) {
      try {
        map.setLayoutProperty(sl.id, "visibility", layers.waterBodies ? "visible" : "none");
      } catch {
        // Ignore non-toggleable style layers
      }
    }
  }

  const simCond = layers.weatherSimulation;
  const activeEffect =
    simCond !== "off"
      ? simCond === "clear"
        ? "none"
        : simCond
      : layers.weatherFx
        ? weather?.atmosphereCue.effect ?? "none"
        : "none";

  const cloudDensity = layers.cloudCoverage ? (weather?.current.cloudCoverPercent ?? 0) : 0;
  const overcastSky = activeEffect === "overcast" || activeEffect === "rain" || cloudDensity >= 65;

  try {
    map.setSky({
      "sky-color": isNight
        ? "#050912"
        : activeEffect === "fog"
          ? "#334155"
          : overcastSky
            ? "#1e293b"
            : "#0f294a",
      "horizon-color": isNight
        ? "#0f172a"
        : activeEffect === "fog"
          ? "#64748b"
          : overcastSky
            ? "#475569"
            : "#38bdf8",
      "fog-color": isNight
        ? "#080c14"
        : activeEffect === "fog"
          ? "#94a3b8"
          : "#0f172a",
      "sky-horizon-blend": activeEffect === "fog" ? 0.85 : 0.6,
      "horizon-fog-blend": activeEffect === "fog" ? 0.9 : 0.65,
      "fog-ground-blend": activeEffect === "fog" ? 0.72 : 0.35,
      "atmosphere-blend": is2DMode ? 0 : 0.88,
    });
  } catch {
    // Guard against style loading race
  }
}
