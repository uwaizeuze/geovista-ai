"use client";

import "maplibre-gl/dist/maplibre-gl.css";
import {
  forwardRef,
  useEffect,
  useEffectEvent,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import * as maplibregl from "maplibre-gl";
import type {
  CameraPerspective,
  DestinationRecord,
  LayerToggles,
  LiveWeatherIntelligence,
  OsmPoiRecord,
  RoadCorridorFeature,
  RoadIncidentRecord,
  RouteResult,
  TrafficIntelligenceBundle,
} from "@/lib/types/geo";
import type { PhotoPlace } from "@/components/map/place-photo";
import { Fallback2DExplorer } from "@/components/map/Fallback2DExplorer";
import { createThreeDigitalTwinLayer } from "@/components/map/three-digital-twin-layer";
import { detectWebGL2Support } from "@/components/map/webgl-detect";
import { WeatherAtmosphereCanvas } from "@/components/map/WeatherAtmosphereCanvas";
import {
  applyTerrainAndAtmosphere,
  ensureTerrainAndHydrologyLayers,
} from "@/components/map/TerrainLayer";
import { ensureBuildingLayer, toggleBuildingLayer } from "@/components/map/BuildingLayer";
import {
  bindTrafficRoadSelection,
  ensureTrafficAndRouteLayers,
  syncActiveRouteData,
  syncTrafficOverlayData,
} from "@/components/map/TrafficOverlay";
import { addLocalBasemapLabels } from "@/components/map/PlaceLabels";
import { GeospatialMarkerController } from "@/components/map/LandmarkMarkers";

export interface CameraTargetCommand {
  lng: number;
  lat: number;
  zoom?: number;
  pitch?: number;
  bearing?: number;
  nonce: number;
}

export interface ViewportTelemetry {
  lng: number;
  lat: number;
  zoom: number;
  pitch: number;
  bearing: number;
}

export interface GeoVistaMapHandle {
  zoomIn: () => void;
  zoomOut: () => void;
  resetNorth: () => void;
  resetOverview: () => void;
  fitRoute: (route: RouteResult) => void;
  captureScreenshot: () => Promise<string | null>;
}

interface GeoVistaMapProps {
  citySlug: string;
  center: [number, number];
  defaultZoom: number;
  defaultPitch: number;
  defaultBearing: number;
  perspective: CameraPerspective;
  is2DMode: boolean;
  layers: LayerToggles;
  destinations: DestinationRecord[];
  osmPois: OsmPoiRecord[];
  corridors: RoadCorridorFeature[];
  incidents: RoadIncidentRecord[];
  trafficCoverageStatus: TrafficIntelligenceBundle["coverageStatus"];
  trafficProvider?: string;
  trafficJamOnly?: boolean;
  cameraPadding?: Partial<maplibregl.PaddingOptions>;
  activeRoute: RouteResult | null;
  userPosition: { lat: number; lng: number } | null;
  weather: LiveWeatherIntelligence | null;
  selectedDestinationId: string | null;
  focusedPlace?: PhotoPlace | null;
  highlightedIds: string[];
  cameraCommand: CameraTargetCommand | null;
  playIntro: boolean;
  onIntroFinished: () => void;
  onSelectDestination: (dest: DestinationRecord) => void;
  onSelectOsmPoi?: (poi: OsmPoiRecord) => void;
  onSelectRoad?: (road: RoadCorridorFeature) => void;
  onSelectIncident?: (incident: RoadIncidentRecord) => void;
  onViewportMove?: (view: ViewportTelemetry) => void;
  onCursorMove?: (coords: { lng: number; lat: number } | null) => void;
}

const RESILIENT_INLINE_STYLE: NonNullable<maplibregl.MapOptions["style"]> = {
  version: 8,
  sources: {},
  layers: [
    {
      id: "geovista-bg",
      type: "background",
      paint: {
        "background-color": "#080C14",
      },
    },
  ],
};

function getPerspectiveCamera(
  perspective: CameraPerspective,
  center: [number, number],
  defaultZoom: number
): { center: [number, number]; zoom: number; pitch: number; bearing: number } {
  switch (perspective) {
    case "globe":
      return { center, zoom: 2.25, pitch: 18, bearing: 0 };
    case "terrain":
      return { center, zoom: Math.max(12.2, defaultZoom - 0.6), pitch: 72, bearing: 52 };
    case "city3d":
      return { center, zoom: 15.3, pitch: 66, bearing: 26 };
    case "satellite":
      return { center, zoom: Math.max(13, defaultZoom), pitch: 0, bearing: 0 };
    case "aerial":
    default:
      return { center, zoom: defaultZoom, pitch: 58, bearing: 28 };
  }
}

function prefersReducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function fitRouteBounds(map: maplibregl.Map, route: RouteResult) {
  if (route.geometry.length < 2 || route.freshness === "unavailable") return;
  const bounds = new maplibregl.LngLatBounds();
  for (const point of route.geometry) bounds.extend(point);
  map.fitBounds(bounds, {
    padding: 28,
    maxZoom: 16,
    duration: prefersReducedMotion() ? 0 : 700,
  });
}

export const GeoVistaMap = forwardRef<GeoVistaMapHandle, GeoVistaMapProps>(
  function GeoVistaMap(
    {
      citySlug,
      center,
      defaultZoom,
      defaultPitch,
      defaultBearing,
      perspective,
      is2DMode,
      layers,
      destinations,
      osmPois,
      corridors,
      incidents,
      trafficCoverageStatus,
      trafficProvider,
      trafficJamOnly = false,
      cameraPadding,
      activeRoute,
      userPosition,
      weather,
      selectedDestinationId,
      focusedPlace,
      highlightedIds,
      cameraCommand,
      playIntro,
      onIntroFinished,
      onSelectDestination,
      onSelectOsmPoi,
      onSelectRoad,
      onSelectIncident,
      onViewportMove,
      onCursorMove,
    },
    ref
  ) {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const mapRef = useRef<maplibregl.Map | null>(null);
    const markerControllerRef = useRef<GeospatialMarkerController | null>(null);
    const destinationsRef = useRef(destinations);
    const layersRef = useRef(layers);
    const weatherRef = useRef(weather);
    const is2DRef = useRef(is2DMode);
    const perspectiveRef = useRef(perspective);
    const citySlugRef = useRef(citySlug);
    const corridorsRef = useRef(corridors);
    const coverageRef = useRef(trafficCoverageStatus);
    const providerRef = useRef(trafficProvider);
    const jamOnlyRef = useRef(trafficJamOnly);
    const routeRef = useRef(activeRoute);
    const onLiveViewport = useEffectEvent((view: ViewportTelemetry) => onViewportMove?.(view));
    const onLiveCursor = useEffectEvent((coords: { lng: number; lat: number } | null) => onCursorMove?.(coords));
    const selectRoad = useEffectEvent((roadId: string) => {
      const road = corridors.find(({ id }) => id === roadId);
      if (road) onSelectRoad?.(road);
    });

    const [webglSupported] = useState<boolean>(() => detectWebGL2Support());
    const [initializationFailed, setInitializationFailed] = useState(false);
    const [mapReady, setMapReady] = useState(false);
    const [tileNotice, setTileNotice] = useState<string | null>(null);

    const isNight = useMemo(() => {
      if (layers.forceNight) return true;
      if (!layers.dayNightAuto) return false;
      return weather ? !weather.current.isDay : false;
    }, [layers.forceNight, layers.dayNightAuto, weather]);

    const isNightRef = useRef(isNight);

    useEffect(() => {
      destinationsRef.current = destinations;
      layersRef.current = layers;
      weatherRef.current = weather;
      is2DRef.current = is2DMode;
      isNightRef.current = isNight;
      perspectiveRef.current = perspective;
      citySlugRef.current = citySlug;
      corridorsRef.current = corridors;
      coverageRef.current = trafficCoverageStatus;
      providerRef.current = trafficProvider;
      jamOnlyRef.current = trafficJamOnly;
      routeRef.current = activeRoute;
    }, [
      destinations,
      layers,
      weather,
      is2DMode,
      isNight,
      perspective,
      citySlug,
      corridors,
      trafficCoverageStatus,
      trafficProvider,
      trafficJamOnly,
      activeRoute,
    ]);

    const tileStyleUrl = useMemo(() => {
      if (perspective === "satellite" && process.env.NEXT_PUBLIC_MAPTILER_API_KEY) {
        return `https://api.maptiler.com/maps/hybrid/style.json?key=${process.env.NEXT_PUBLIC_MAPTILER_API_KEY}`;
      }
      if (!isNight && process.env.NEXT_PUBLIC_GEOVISTA_TILE_STYLE) {
        return process.env.NEXT_PUBLIC_GEOVISTA_TILE_STYLE;
      }
      return isNight
        ? "https://tiles.openfreemap.org/styles/dark"
        : "https://tiles.openfreemap.org/styles/liberty";
    }, [isNight, perspective]);

    useImperativeHandle(
      ref,
      () => ({
        zoomIn: () => mapRef.current?.zoomIn({ duration: 280 }),
        zoomOut: () => mapRef.current?.zoomOut({ duration: 280 }),
        resetNorth: () => {
          mapRef.current?.easeTo({
            bearing: 0,
            pitch: is2DRef.current ? 0 : defaultPitch,
            duration: 550,
          });
        },
        fitRoute: (route) => { if (mapRef.current) fitRouteBounds(mapRef.current, route); },
        resetOverview: () => {
          mapRef.current?.flyTo({
            center,
            zoom: defaultZoom,
            pitch: is2DRef.current ? 0 : defaultPitch,
            bearing: is2DRef.current ? 0 : defaultBearing,
            duration: 1400,
          });
        },
        captureScreenshot: async () => {
          const map = mapRef.current;
          if (!map) return null;
          return new Promise<string | null>((resolve) => {
            try {
              map.once("render", () => {
                try {
                  const dataUrl = map.getCanvas().toDataURL("image/png");
                  resolve(dataUrl);
                } catch {
                  resolve(null);
                }
              });
              map.triggerRepaint();
            } catch {
              resolve(null);
            }
          });
        },
      }),
      [center, defaultBearing, defaultPitch, defaultZoom]
    );

    function ensureGeoVistaLayers(map: maplibregl.Map) {
      if (!map.getStyle()) return;

      ensureTerrainAndHydrologyLayers(map, isNightRef.current);
      ensureTrafficAndRouteLayers(map);
      ensureBuildingLayer(map, isNightRef.current);

      if (!map.getLayer("geovista-three-landmarks")) {
        try {
          map.addLayer(
            createThreeDigitalTwinLayer(
              () => destinationsRef.current,
              () => Boolean(layersRef.current.landmarks3d && !is2DRef.current),
              () => isNightRef.current
            )
          );
        } catch {
          // Graceful fallback if WebGL shared context rejects custom layer
        }
      }

      applyTerrainAndAtmosphere(map, {
        citySlug: citySlugRef.current,
        perspective: perspectiveRef.current,
        is2DMode: is2DRef.current,
        isNight: isNightRef.current,
        layers: layersRef.current,
        weather: weatherRef.current,
      });

      toggleBuildingLayer(
        map,
        layersRef.current.buildings3d && !is2DRef.current,
        isNightRef.current
      );

      syncTrafficOverlayData(map, {
        corridors: corridorsRef.current,
        coverageStatus: coverageRef.current,
        trafficProvider: providerRef.current,
        layers: layersRef.current,
        jamOnly: jamOnlyRef.current,
      });
      syncActiveRouteData(map, routeRef.current);
    }

    // Initialize MapLibre GL JS v6 instance once
    useEffect(() => {
      if (!webglSupported || !containerRef.current || mapRef.current) return;

      const startFromGlobe = playIntro && !prefersReducedMotion();
      maplibregl.setWorkerUrl("/vendor/maplibre-gl-worker.mjs");
      let map: maplibregl.Map;
      try {
        map = new maplibregl.Map({
        container: containerRef.current,
        style: tileStyleUrl,
        center: startFromGlobe ? [64.0, 26.0] : center,
        zoom: startFromGlobe ? 2.15 : defaultZoom,
        pitch: startFromGlobe ? 14 : defaultPitch,
        bearing: startFromGlobe ? 0 : defaultBearing,
        maxPitch: 82,
        attributionControl: { compact: true },
        canvasContextAttributes: { antialias: true },
        });
      } catch {
        const timer = window.setTimeout(() => setInitializationFailed(true), 0);
        return () => window.clearTimeout(timer);
      }

      const markerCtrl = new GeospatialMarkerController(map);
      markerControllerRef.current = markerCtrl;

      const unbindRoads = bindTrafficRoadSelection(map, (id) => selectRoad(id));
      let cancelledIntro = false;
      let introStart: number | undefined;
      let introEnd: number | undefined;
      const cancelIntro = () => {
        if (!cancelledIntro) {
          cancelledIntro = true;
          onIntroFinished();
        }
      };

      map.on("movestart", (event) => {
        if ("cameraCommand" in event && event.cameraCommand) cancelIntro();
      });
      map.on("dragstart", cancelIntro);
      map.on("wheel", cancelIntro);

      map.on("error", (ev: { error?: { message?: string; status?: number } }) => {
        const msg = ev?.error?.message ?? "";
        const status = ev?.error?.status;
        const isFetchOrAuthError =
          status === 401 ||
          status === 403 ||
          msg.includes("Failed to fetch") ||
          msg.includes("NetworkError") ||
          msg.includes("Unauthorized") ||
          msg.includes("Forbidden");

        if (!isFetchOrAuthError) return;

        try {
          if (
            fallbackStageRef.current === 0 &&
            !map.isStyleLoaded() &&
            (lastStyleUrlRef.current.includes("maptiler.com") || Boolean(process.env.NEXT_PUBLIC_GEOVISTA_TILE_STYLE))
          ) {
            fallbackStageRef.current = 1;
            const openFreeStyle = isNightRef.current
              ? "https://tiles.openfreemap.org/styles/dark"
              : "https://tiles.openfreemap.org/styles/liberty";
            lastStyleUrlRef.current = openFreeStyle;
            setTileNotice("Primary tile provider unavailable — switched to OpenFreeMap basemap.");
            map.setStyle(openFreeStyle);
            return;
          }

          if (fallbackStageRef.current < 2 && !map.isStyleLoaded()) {
            fallbackStageRef.current = 2;
            setTileNotice("Basemap unavailable. Available local map layers remain visible.");
            map.setStyle(RESILIENT_INLINE_STYLE);
          }
        } catch {
          // Ignore
        }
      });

      map.on("style.load", () => {
        addLocalBasemapLabels(map);
        ensureGeoVistaLayers(map);
        if (fallbackStageRef.current === 0) setTileNotice(null);
        setMapReady(true);
      });

      map.on("load", () => {
        if (!startFromGlobe) cancelIntro();

        if (startFromGlobe && !cancelledIntro) {
          introStart = window.setTimeout(() => {
            if (cancelledIntro || mapRef.current !== map) return;
            map.flyTo({
              center,
              zoom: defaultZoom,
              pitch: defaultPitch,
              bearing: defaultBearing,
              duration: 3400,
            });
            introEnd = window.setTimeout(cancelIntro, 3500);
          }, 480);
        }
      });

      let lastMove = 0;
      const emitMove = () => {
        lastMove = performance.now();
        const c = map.getCenter().wrap();
        onLiveViewport({
          lng: Number(c.lng.toFixed(4)),
          lat: Number(c.lat.toFixed(4)),
          zoom: Number(map.getZoom().toFixed(2)),
          pitch: Math.round(map.getPitch()),
          bearing: Math.round(map.getBearing()),
        });
      };

      map.on("move", () => { if (performance.now() - lastMove >= 110) emitMove(); });
      map.on("moveend", () => {
        emitMove();
        markerCtrl.render();
      });

      let rafCursor = 0;
      map.on("mousemove", (e) => {
        if (rafCursor) return;
        rafCursor = requestAnimationFrame(() => {
          rafCursor = 0;
          onLiveCursor({
            lng: Number(e.lngLat.wrap().lng.toFixed(4)),
            lat: Number(e.lngLat.lat.toFixed(4)),
          });
        });
      });
      map.on("mouseout", () => onLiveCursor(null));

      mapRef.current = map;

      return () => {
        window.clearTimeout(introStart);
        window.clearTimeout(introEnd);
        unbindRoads();
        if (rafCursor) cancelAnimationFrame(rafCursor);
        markerCtrl.clearMarkers();
        markerControllerRef.current = null;
        map.remove();
        mapRef.current = null;
        setMapReady(false);
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [webglSupported]);

    // Switch basemap style cleanly when Day/Night lighting changes
    const lastStyleUrlRef = useRef(tileStyleUrl);
    const fallbackStageRef = useRef<0 | 1 | 2>(0);
    useEffect(() => {
      const map = mapRef.current;
      if (!map || lastStyleUrlRef.current === tileStyleUrl) return;
      lastStyleUrlRef.current = tileStyleUrl;
      fallbackStageRef.current = 0;
      map.setStyle(tileStyleUrl);
    }, [tileStyleUrl]);

    // Apply Terrain, Buildings, Hydrology, Sky & 2D/3D Switch
    useEffect(() => {
      const map = mapRef.current;
      if (!map || !mapReady) return;

      try {
        applyTerrainAndAtmosphere(map, {
          citySlug,
          perspective,
          is2DMode,
          isNight,
          layers,
          weather,
        });
        toggleBuildingLayer(map, layers.buildings3d && !is2DMode, isNight);
      } catch {
        // Guard style transition race
      }
    }, [mapReady, citySlug, perspective, is2DMode, isNight, layers, weather]);

    useEffect(() => {
      if (mapReady && is2DMode) mapRef.current?.easeTo({ pitch: 0, bearing: 0, duration: 450 });
    }, [mapReady, is2DMode]);

    const { top = 0, right = 0, bottom = 0, left = 0 } = cameraPadding ?? {};
    useEffect(() => {
      const map = mapRef.current;
      if (!map || !mapReady) return;
      function applyPadding() {
        if (!map) return;
        const { clientWidth, clientHeight } = map.getContainer();
        const horizontal = Math.min(1, Math.max(0, clientWidth - 144) / Math.max(1, left + right));
        const vertical = Math.min(1, Math.max(0, clientHeight - 144) / Math.max(1, top + bottom));
        map.setPadding({ left: left * horizontal, right: right * horizontal, top: top * vertical, bottom: bottom * vertical });
      }
      applyPadding();
      map.on("resize", applyPadding);
      return () => { map.off("resize", applyPadding); };
    }, [mapReady, top, right, bottom, left]);

    // Sync Traffic Overlay & Bridges
    useEffect(() => {
      const map = mapRef.current;
      if (!map || !mapReady) return;
      syncTrafficOverlayData(map, {
        corridors,
        coverageStatus: trafficCoverageStatus,
        trafficProvider,
        layers,
        jamOnly: trafficJamOnly,
      });
    }, [mapReady, corridors, trafficProvider, trafficCoverageStatus, layers, trafficJamOnly]);

    useEffect(() => {
      const map = mapRef.current;
      if (!map || !mapReady || !userPosition) return;
      const dot = document.createElement("div");
      dot.className = "h-4 w-4 rounded-full border-2 border-white bg-blue-500 shadow-md";
      dot.title = "My location";
      dot.setAttribute("aria-label", "My location");
      dot.setAttribute("role", "img");
      const marker = new maplibregl.Marker({ element: dot })
        .setLngLat([userPosition.lng, userPosition.lat])
        .addTo(map);
      return () => { marker.remove(); };
    }, [mapReady, userPosition]);

    // Sync Active Navigation Route
    useEffect(() => {
      const map = mapRef.current;
      if (!map || !mapReady) return;
      syncActiveRouteData(map, activeRoute);
    }, [mapReady, activeRoute]);

    const lastRoutePath = useRef<string | null>(null);
    useEffect(() => {
      const map = mapRef.current;
      if (!map || !mapReady) return;
      const path = activeRoute?.geometry.length ? JSON.stringify(activeRoute.geometry) : null;
      if (path === lastRoutePath.current) return;
      lastRoutePath.current = path;
      if (path && activeRoute) fitRouteBounds(map, activeRoute);
    }, [mapReady, activeRoute]);

    // Sync Clustered & Collision-Avoidant Landmark Markers + Incidents
    useEffect(() => {
      if (!mapReady || !markerControllerRef.current) return;
      markerControllerRef.current.update({
        destinations,
        osmPois,
        corridors,
        incidents,
        layers,
        trafficJamOnly,
        selectedDestinationId,
        focusedPlace,
        highlightedIds,
        onSelectDestination,
        onSelectOsmPoi,
        onSelectRoad,
        onSelectIncident,
      });
    }, [
      mapReady,
      destinations,
      osmPois,
      corridors,
      incidents,
      layers,
      trafficJamOnly,
      selectedDestinationId,
      focusedPlace,
      highlightedIds,
      onSelectDestination,
      onSelectOsmPoi,
      onSelectRoad,
      onSelectIncident,
    ]);

    // Camera Fly-To Commands
    const lastNonceRef = useRef<number>(-1);
    useEffect(() => {
      const map = mapRef.current;
      if (!map || !mapReady || !cameraCommand) return;
      if (cameraCommand.nonce === lastNonceRef.current) return;
      lastNonceRef.current = cameraCommand.nonce;

      map.stop();

      map.flyTo({
        center: [cameraCommand.lng, cameraCommand.lat],
        zoom: cameraCommand.zoom ?? defaultZoom,
        pitch: is2DMode ? 0 : cameraCommand.pitch ?? defaultPitch,
        bearing: is2DMode ? 0 : cameraCommand.bearing ?? defaultBearing,
        duration: 1900,
      }, { cameraCommand: true });
    }, [mapReady, cameraCommand, defaultZoom, defaultPitch, defaultBearing, is2DMode]);

    // Perspective View Mode Reaction
    const lastPerspectiveRef = useRef<CameraPerspective>(perspective);
    useEffect(() => {
      const map = mapRef.current;
      if (!map || !mapReady || lastPerspectiveRef.current === perspective) return;
      lastPerspectiveRef.current = perspective;
      const position = map.getCenter().wrap();
      const cam = getPerspectiveCamera(perspective, [position.lng, position.lat], defaultZoom);
      map.flyTo({
        center: cam.center,
        zoom: cam.zoom,
        pitch: is2DMode ? 0 : cam.pitch,
        bearing: is2DMode ? 0 : cam.bearing,
        duration: 1500,
      });
    }, [mapReady, perspective, defaultZoom, is2DMode]);

    if (!webglSupported || initializationFailed) {
      return (
        <Fallback2DExplorer
          center={center}
          citySlug={citySlug}
          userPosition={userPosition}
          destinations={destinations}
          corridors={corridors}
          incidents={incidents}
          activeRoute={activeRoute}
          selectedDestinationId={selectedDestinationId}
          focusedPlace={focusedPlace}
          layers={layers}
          webglUnavailable
          onSelectDestination={onSelectDestination}
          onSelectRoad={onSelectRoad}
          onSelectIncident={onSelectIncident}
        />
      );
    }

    return (
      <div className="relative h-full w-full bg-[#080C14]">
        <div ref={containerRef} className="h-full w-full" />

        <WeatherAtmosphereCanvas
          enabled={layers.weatherFx}
          rainfallEnabled={layers.rainfall}
          weatherSimulation={layers.weatherSimulation}
          cue={
            weather?.atmosphereCue ?? {
              effect: "none",
              intensity: 0,
              note: "",
            }
          }
        />

        {tileNotice && (
          <div className="gv-glass pointer-events-none absolute left-1/2 top-[68px] z-20 -translate-x-1/2 rounded-full border-[#FBBF24]/40 px-3.5 py-1 text-[11px] text-[#FBBF24]">
            {tileNotice}
          </div>
        )}
      </div>
    );
  }
);
