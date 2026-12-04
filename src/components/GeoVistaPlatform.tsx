"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { AnimatePresence } from "motion/react";
import type { CityIntelligenceBundle } from "@/lib/providers/orchestrator";
import type { BrowserAreaOption } from "@/lib/providers/geocoding";
import {
  DEFAULT_LAYER_TOGGLES,
  type CameraPerspective,
  type DestinationRecord,
  type HierarchyNode,
  type LayerToggles,
  type MapUIAction,
  type OsmPoiRecord,
  type RoadCorridorFeature,
  type RoadIncidentRecord,
  type RouteResult,
  type WeatherSimulationCondition,
} from "@/lib/types/geo";
import type {
  CameraTargetCommand,
  GeoVistaMapHandle,
  ViewportTelemetry,
} from "@/components/map/GeoVistaMap";
import { EmergencyPanel } from "@/components/layout/EmergencyPanel";
import { AgentControlCenter } from "@/components/automation/AgentControlCenter";
import { NavigationPanel } from "@/components/layout/NavigationPanel";
import { TopNavigation } from "@/components/layout/TopNavigation";
import { LeftNavigationRail, type RailSection } from "@/components/layout/LeftNavigationRail";
import { LeftLayerPanel } from "@/components/layout/LeftLayerPanel";
import { RightIntelligencePanel, type IntelTab } from "@/components/layout/RightIntelligencePanel";
import { BottomMapControls } from "@/components/layout/BottomMapControls";
import type { PhotoPlace } from "@/components/map/place-photo";
import { LandmarkPopup } from "@/components/map/LandmarkPopup";
import { GeoVistaAssistant } from "@/components/ai/GeoVistaAssistant";
import { AuthAndSavedModal } from "@/components/hud/AuthAndSavedModal";
import { ToastHost, type GeoToast } from "@/components/ui/ToastHost";

const GeoVistaMap = dynamic(
  () => import("@/components/map/GeoVistaMap").then((m) => m.GeoVistaMap),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-full w-full flex-col items-center justify-center gap-3 bg-[#080D16] text-slate-300">
        <div className="h-6 w-6 animate-spin rounded-full border-2 border-white/10 border-t-[#22D3EE]" />
        <div className="font-mono text-[11px] tracking-widest text-[#22D3EE] uppercase">
          Initializing WebGL2 Digital Twin Engine
        </div>
      </div>
    ),
  }
);

const Landmark3DDioramaModal = dynamic(
  () =>
    import("@/components/map/Landmark3DDioramaModal").then(
      (m) => m.Landmark3DDioramaModal
    ),
  { ssr: false }
);

interface GeoVistaPlatformProps {
  initialCities: HierarchyNode[];
  initialBundle: CityIntelligenceBundle;
}

export function GeoVistaPlatform({
  initialCities,
  initialBundle,
}: GeoVistaPlatformProps) {
  const [cities] = useState<HierarchyNode[]>(initialCities);
  const [bundle, setBundle] = useState<CityIntelligenceBundle>(initialBundle);
  const [loadingIntel, setLoadingIntel] = useState(false);

  const [perspective, setPerspective] = useState<CameraPerspective>("aerial");
  const [is2DMode, setIs2DMode] = useState(false);
  const [playIntro, setPlayIntro] = useState(false);
  const [tempUnit, setTempUnit] = useState<"C" | "F">("C");
  const [layers, setLayers] = useState<LayerToggles>(DEFAULT_LAYER_TOGGLES);

  // Responsive Panel States (null until client viewport measured, or derived cleanly via matchMedia)
  const [panel, setPanel] = useState<"layers" | "intelligence" | "navigation" | "assistant" | "sos" | "automation" | null>(null);
  const [requestedIntelTab, setRequestedIntelTab] = useState<IntelTab>("all");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const leftCollapsed = panel !== "layers";
  const rightCollapsed = panel !== "intelligence";
  const aiOpen = panel === "assistant";
  const [voiceStartNonce, setVoiceStartNonce] = useState(0);
  const togglePanel = (next: NonNullable<typeof panel>) => setPanel(current => current === next ? null : next);

  const [selectedDest, setSelectedDest] = useState<DestinationRecord | null>(null);
  const [selectedRoad, setSelectedRoad] = useState<RoadCorridorFeature | null>(null);
  const [selectedIncident, setSelectedIncident] = useState<RoadIncidentRecord | null>(null);
  const [trafficJamOnly, setTrafficJamOnly] = useState(false);
  const [dioramaDest, setDioramaDest] = useState<DestinationRecord | null>(null);
  const [focusedPlace, setFocusedPlace] = useState<PhotoPlace | null>(null);
  const [guidanceStep,setGuidanceStep]=useState<number|null>(null);
  const [safetyQuery,setSafetyQuery]=useState("");
  const [facilityOrigin,setFacilityOrigin]=useState<{name:string;lat:number;lng:number}|null>(null);
  const [emergencyTarget,setEmergencyTarget] = useState<{name:string;lat:number;lng:number}|null>(null);
  const [activeRoute, setActiveRoute] = useState<RouteResult | null>(null);
  const [highlightedIds, setHighlightedIds] = useState<string[]>([]);
  const [externalAiPrompt, setExternalAiPrompt] = useState<string | null>(null);

  // Live OSM Overpass POI layers (Restaurants, Hotels & Daily Commuter Hubs)
  const [osmRestaurants, setOsmRestaurants] = useState<OsmPoiRecord[]>([]);
  const [osmHotels, setOsmHotels] = useState<OsmPoiRecord[]>([]);
  const [osmDailyHubs, setOsmDailyHubs] = useState<OsmPoiRecord[]>([]);
  const [loadingDining, setLoadingDining] = useState(false);
  const [loadingHotels, setLoadingHotels] = useState(false);

  // Browser GPS Location + Dynamic Area Dropdown State
  const [locatingBrowser, setLocatingBrowser] = useState(false);
  const [deviceFix,setDeviceFix] = useState<{lat:number;lng:number;name:string;accuracy:number;timestamp:number}|null>(null);
  const [browserPosition, setBrowserPosition] = useState<{ lat: number; lng: number } | null>(null);
  const [routingFromLocation, setRoutingFromLocation] = useState(false);
  const [browserArea, setBrowserArea] = useState<BrowserAreaOption | null>(null);
  const [nearbyDropdownAreas, setNearbyDropdownAreas] = useState<BrowserAreaOption[]>([]);
  const [exploredAreas, setExploredAreas] = useState<BrowserAreaOption[]>([]);

  // Toasts
  const [toasts, setToasts] = useState<GeoToast[]>([]);
  const pushToast = useCallback(
    (title: string, detail?: string, tone: GeoToast["tone"] = "info") => {
      setToasts((prev) => [
        ...prev.slice(-2),
        { id: `t-${Date.now()}-${Math.random()}`, title, detail, tone },
      ]);
    },
    []
  );

  // Map Ref & Telemetry
  const mapHandleRef = useRef<GeoVistaMapHandle | null>(null);
  const [cameraCommand, setCameraCommand] = useState<CameraTargetCommand | null>(null);
  const nonceRef = useRef(1);
  const [viewport, setViewport] = useState<ViewportTelemetry>({
    lng: initialBundle.city.center[0],
    lat: initialBundle.city.center[1],
    zoom: initialBundle.city.defaultZoom,
    pitch: initialBundle.city.defaultPitch,
    bearing: initialBundle.city.defaultBearing,
  });
  const [cursorCoords, setCursorCoords] = useState<{ lng: number; lat: number } | null>(null);

  // Auth & Saved Places
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [currentUser, setCurrentUser] = useState<{
    id: string;
    email: string;
    name: string;
    role: string;
  } | null>(null);
  const [savedLocations, setSavedLocations] = useState<
    Array<{
      id: string;
      destinationId: string;
      notes: string;
      destination?: DestinationRecord;
    }>
  >([]);

  const refreshSavedAndAuth = useCallback(async () => {
    try {
      const res = await fetch("/api/user/saved");
      if (res.ok) {
        const data = await res.json();
        setCurrentUser(data.user ?? null);
        setSavedLocations(data.saved ?? []);
      }
    } catch {
      // Transient fetch ignore
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/user/saved")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && data) {
          setCurrentUser(data.user ?? null);
          setSavedLocations(data.saved ?? []);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, []);

  const applyAreaPoisFromBundle = useCallback((data: CityIntelligenceBundle) => {
    if (!data.areaPois) return;
    setOsmHotels(data.areaPois.filter((p) => p.group === "hotel"));
    setOsmDailyHubs(
      data.areaPois.filter((p) =>
        p.group === "transport" || p.group === "emergency" || p.group === "market"
      )
    );
    const rest = data.areaPois.filter((p) => p.group === "restaurant");
    setOsmRestaurants(rest);
  }, []);

  const flyTo = useCallback(
    (lng: number, lat: number, zoom?: number, pitch?: number, bearing?: number) => {
      nonceRef.current += 1;
      setCameraCommand({ lng, lat, zoom, pitch, bearing, nonce: nonceRef.current });
    },
    []
  );

  const intelligenceRequestRef = useRef(0);
  const nearbyRequestRef = useRef(0);
  const fetchCityBundle = useCallback(
    async (
      citySlug: string,
      opts?: {
        simulateTraffic?: boolean;
        forceRefresh?: boolean;
        lat?: number;
        lng?: number;
        placeName?: string;
        includeAreaPois?: boolean;
      }
    ) => {
      const requestId = ++intelligenceRequestRef.current;
      setLoadingIntel(true);
      try {
        const url = new URL("/api/intelligence/city", window.location.origin);
        url.searchParams.set("citySlug", citySlug);
        if (opts?.lat !== undefined) url.searchParams.set("lat", String(opts.lat));
        if (opts?.lng !== undefined) url.searchParams.set("lng", String(opts.lng));
        if (opts?.placeName) url.searchParams.set("placeName", opts.placeName);
        if (opts?.includeAreaPois) url.searchParams.set("includeAreaPois", "true");
        url.searchParams.set(
          "simulateTraffic",
          String(opts?.simulateTraffic ?? layers.simulationMode)
        );
        if (opts?.forceRefresh) url.searchParams.set("refresh", "true");

        const res = await fetch(url.toString());
        if (!res.ok) throw new Error(`Area intelligence request failed with HTTP ${res.status}`);
        const data = (await res.json()) as CityIntelligenceBundle;
        if (requestId !== intelligenceRequestRef.current) return;
        setBundle(data);
        applyAreaPoisFromBundle(data);
        if (data.areaContext?.isCustomArea) {
          const entry: BrowserAreaOption = {
            id: data.city.id,
            name: data.city.name,
            displayName: data.areaContext.displayName,
            lat: data.city.center[1],
            lng: data.city.center[0],
            distanceKm: 0,
            countryCode: data.city.countryCode,
          };
          setExploredAreas((prev) =>
            [entry, ...prev.filter((p) => p.name.toLowerCase() !== entry.name.toLowerCase())].slice(0, 6)
          );
        }
      } catch {
        if (requestId === intelligenceRequestRef.current) {
          pushToast("Area Intelligence Unavailable", "Try refreshing the selected area.", "warning");
        }
      } finally {
        if (requestId === intelligenceRequestRef.current) setLoadingIntel(false);
      }
    },
    [applyAreaPoisFromBundle, layers.simulationMode, pushToast]
  );

  const loadNearbyDropdownForCoords = useCallback(
    async (
      lat: number,
      lng: number,
      opts?: { setAsBrowserLocation?: boolean; flyThere?: boolean }
    ) => {
      const requestId = ++nearbyRequestRef.current;
      if (opts?.setAsBrowserLocation) setBrowserPosition({ lat, lng });
      if (opts?.flyThere) {
        setFocusedPlace(null);
        setSelectedDest(null);
        setActiveRoute(null);
        setOsmRestaurants([]);
        setOsmHotels([]);
        setOsmDailyHubs([]);
        flyTo(lng, lat, 13.8, 58, 0);
        void fetchCityBundle(bundle.city.slug, { lat, lng, includeAreaPois: true });
      }
      try {
        const res = await fetch(
          `/api/geo/search?mode=browser_areas&lat=${encodeURIComponent(String(lat))}&lng=${encodeURIComponent(String(lng))}`
        );
        if (!res.ok) return;
        const data = (await res.json()) as {
          currentArea?: BrowserAreaOption;
          nearbyAreas?: BrowserAreaOption[];
        };
        if (data.currentArea && opts?.setAsBrowserLocation) {
          setBrowserArea(data.currentArea);
        }
        if (requestId === nearbyRequestRef.current && data.nearbyAreas) {
          setNearbyDropdownAreas(data.nearbyAreas);
        }

      } catch {
        // Ignore dropdown lookup failure
      }
    },
    [bundle.city.slug, fetchCityBundle, flyTo]
  );

  const loadStartupLocation = useEffectEvent((lat: number, lng: number, useBrowserLocation: boolean) => {
    void loadNearbyDropdownForCoords(lat, lng, {
      setAsBrowserLocation: useBrowserLocation,
      flyThere: useBrowserLocation,
    });
  });

  // Use the browser location at startup when permission is already granted.
  useEffect(() => {
    let cancelled = false;
    const startupNonce = nonceRef.current;
    const startupRequest = intelligenceRequestRef.current;
    const isStartupCurrent = () =>
      !cancelled && nonceRef.current === startupNonce && intelligenceRequestRef.current === startupRequest;
    fetch(
      `/api/intelligence/city?citySlug=${encodeURIComponent(initialBundle.city.slug)}&simulateTraffic=false&includeAreaPois=true`
    )
      .then((res) => (res.ok ? (res.json() as Promise<CityIntelligenceBundle>) : null))
      .then((data) => {
        if (isStartupCurrent() && data) {
          setBundle(data);
          applyAreaPoisFromBundle(data);
        }
      })
      .catch(() => undefined);

    const populateDefaultNearby = () => {
      if (isStartupCurrent()) {
        loadStartupLocation(
          initialBundle.city.center[1],
          initialBundle.city.center[0],
          false
        );
      }
    };

    if (typeof navigator !== "undefined" && navigator.geolocation && navigator.permissions?.query) {
      void navigator.permissions
        .query({ name: "geolocation" })
        .then((perm) => {
          if (!isStartupCurrent()) return;
          if (perm.state !== "granted") {
            populateDefaultNearby();
            return;
          }
          navigator.geolocation.getCurrentPosition(
            (pos) => {
              if (isStartupCurrent()) {
                setDeviceFix({lat:pos.coords.latitude,lng:pos.coords.longitude,name:"Device location",accuracy:pos.coords.accuracy,timestamp:pos.timestamp});
                loadStartupLocation(pos.coords.latitude, pos.coords.longitude, true);
              }
            },
            () => populateDefaultNearby(),
            { maximumAge: 180000, timeout: 6000 }
          );
        })
        .catch(() => populateDefaultNearby());
    } else {
      populateDefaultNearby();
    }

    return () => {
      cancelled = true;
    };
  }, [
    applyAreaPoisFromBundle,
    initialBundle.city.center,
    initialBundle.city.slug,
  ]);

  const loadOsmCategory = useCallback(
    async (kind: "amenity" | "hotels", lat: number, lng: number) => {
      const setBusy = kind === "amenity" ? setLoadingDining : setLoadingHotels;
      setBusy(true);
      try {
        const res = await fetch(
          `/api/geo/nearby?lat=${lat}&lng=${lng}&radiusKm=5&category=${kind}`
        );
        if (res.ok) {
          const data = (await res.json()) as { osmNearby?: OsmPoiRecord[] };
          const list = data.osmNearby ?? [];
          if (kind === "amenity") {
            setOsmRestaurants(list);
          } else {
            setOsmHotels(list);
          }
        }
      } finally {
        setBusy(false);
      }
    },
    []
  );

  const handleSelectCity = useCallback(
    async (slug: string) => {
      const target = cities.find((c) => c.slug === slug);
      setFocusedPlace(null);
      setSelectedDest(null);
      setActiveRoute(null);
      setHighlightedIds([]);
      setOsmRestaurants([]);
      setOsmHotels([]);
      setOsmDailyHubs([]);
      if (target) {
        flyTo(
          target.center[0],
          target.center[1],
          target.defaultZoom,
          target.defaultPitch,
          target.defaultBearing
        );
        void loadNearbyDropdownForCoords(target.center[1], target.center[0], {
          setAsBrowserLocation: false,
          flyThere: false,
        });
      }
      await fetchCityBundle(slug, { includeAreaPois: true });
    },
    [cities, fetchCityBundle, flyTo, loadNearbyDropdownForCoords]
  );

  const handleSelectDestination = useCallback(
    (dest: DestinationRecord) => {
      setSelectedDest(dest);
      flyTo(dest.lng, dest.lat, 14.8, 62, 28);
      setPanel(null);
      void fetch("/api/destinations/interact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ destinationId: dest.id }),
      });
    },
    [flyTo]
  );

  const handleSelectOsmPoi = useCallback(
    (poi: OsmPoiRecord) => {
      const adapted: DestinationRecord = {
        id: poi.id,
        slug: poi.id,
        citySlug: bundle.city.slug,
        districtName: bundle.city.name,
        name: poi.name,
        category:
          poi.group === "restaurant"
            ? "restaurant"
            : poi.group === "hotel"
              ? "hotel"
              : poi.group === "market"
                ? "market"
                : "landmark",
        lat: poi.lat,
        lng: poi.lng,
        elevationMeters: 0,
        summary: `OpenStreetMap ${poi.category} location in ${bundle.city.name}.`,
        description: `Verified OpenStreetMap Overpass record (${poi.category}). Live local weather and nearby landmarks are retrieved from real spatial services.`,
        tags: [poi.category, "openstreetmap", poi.group],
        bestSeason: "Year-round",
        visitingHours: poi.tags?.opening_hours || "Check local hours",
        provenance: "real_geographical",
        coordinateSource: poi.source,
        has3dTwin: false,
        popularity: {
          searchFrequency: 0,
          platformInteractions: 0,
          ratingScore: null,
          ratingSource: null,
          visitationMetric: null,
          visitationSource: "Unavailable",
          aiRecommendationScore: 0.5,
          explanation: "Live OpenStreetMap Overpass POI.",
        },
      };
      setSelectedDest(adapted);
      setPanel(null);
      flyTo(poi.lng, poi.lat, 15.6, 60, 20);
    },
    [bundle.city.name, bundle.city.slug, flyTo]
  );

  const handleFlyToPlace = useCallback(
    (place: PhotoPlace & { zoom?: number; showPhoto?: boolean }) => {
      setFocusedPlace(place.showPhoto ? place : null);
      setSelectedDest(null);
      setActiveRoute(null);
      setOsmRestaurants([]);
      setOsmHotels([]);
      setOsmDailyHubs([]);
      flyTo(place.lng, place.lat, place.zoom ?? 13.8, 58, 0);
      void fetchCityBundle(bundle.city.slug, {
        lat: place.lat,
        lng: place.lng,
        placeName: place.name,
        includeAreaPois: true,
      });
      void loadNearbyDropdownForCoords(place.lat, place.lng, {
        setAsBrowserLocation: false,
        flyThere: false,
      });
    },
    [bundle.city.slug, fetchCityBundle, flyTo, loadNearbyDropdownForCoords]
  );

  const handleUseBrowserLocation = useCallback(() => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      pushToast(
        "Geolocation Unavailable",
        "Your browser does not support GPS location access.",
        "warning"
      );
      return;
    }
    setLocatingBrowser(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setDeviceFix({lat:pos.coords.latitude,lng:pos.coords.longitude,name:"Device location",accuracy:pos.coords.accuracy,timestamp:pos.timestamp});
        setLocatingBrowser(false);
        void loadNearbyDropdownForCoords(pos.coords.latitude, pos.coords.longitude, {
          setAsBrowserLocation: true,
          flyThere: true,
        });
      },
      (err) => {
        setLocatingBrowser(false);
        pushToast(
          "Location Access Denied",
          err.message || "Allow location permission in your browser or search any area directly.",
          "warning"
        );
      },
      { enableHighAccuracy: true, timeout: 9000, maximumAge: 60000 }
    );
  }, [loadNearbyDropdownForCoords, pushToast]);

  const handleSyncViewportArea = useCallback(() => {
    void loadNearbyDropdownForCoords(viewport.lat, viewport.lng);
    void fetchCityBundle(bundle.city.slug, {
      lat: viewport.lat,
      lng: viewport.lng,
      includeAreaPois: true,
    });
    pushToast(
      "Syncing Area Intelligence",
      `Fetching live traffic, hotels & daily hubs near ${viewport.lat.toFixed(3)}°, ${viewport.lng.toFixed(3)}°`,
      "info"
    );
  }, [bundle.city.slug, fetchCityBundle, loadNearbyDropdownForCoords, pushToast, viewport.lat, viewport.lng]);

  const handleToggleLayer = useCallback(
    (key: keyof LayerToggles) => {
      if (key === "simulationMode") {
        const enabled = !layers.simulationMode;
        setLayers((prev) => ({
          ...prev,
          simulationMode: enabled,
          ...(enabled ? { traffic: true, roads: true } : {}),
        }));
        void fetchCityBundle(bundle.city.slug, {
          lat: bundle.areaContext?.center[1],
          lng: bundle.areaContext?.center[0],
          placeName: bundle.areaContext?.name,
          simulateTraffic: enabled,
          includeAreaPois: true,
        });
        return;
      }
      setLayers((prev) => {
        const nextVal = !prev[key];
        const next: LayerToggles = {
          ...prev,
          [key]: nextVal,
        };

        // Keep hydrology flags synchronized for 2D fallback compatibility
        if (key === "lakes" || key === "rivers" || key === "waterBodies") {
          next.hydrology = next.lakes || next.rivers || next.waterBodies;
        }
        if (key === "showRestaurants" && nextVal && osmRestaurants.length === 0) {
          void loadOsmCategory("amenity", bundle.city.center[1], bundle.city.center[0]);
        }
        if (key === "showHotels" && nextVal && osmHotels.length === 0) {
          void loadOsmCategory("hotels", bundle.city.center[1], bundle.city.center[0]);
        }
        return next;
      });
    },
    [
      bundle.areaContext,
      bundle.city.center,
      bundle.city.slug,
      fetchCityBundle,
      layers.simulationMode,
      loadOsmCategory,
      osmHotels.length,
      osmRestaurants.length,
    ]
  );

  const handleChangeWeatherSimulation = useCallback(
    (cond: WeatherSimulationCondition) => {
      setLayers((prev) => ({
        ...prev,
        weatherSimulation: cond,
        weatherFx: cond !== "off" ? true : prev.weatherFx,
      }));
      if (cond !== "off") {
        pushToast(
          `Weather Simulation: ${cond.toUpperCase()}`,
          "Atmospheric preview only — not live meteorological telemetry.",
          "warning"
        );
      }
    },
    [pushToast]
  );

  const handleComputeRoute = useCallback(
    async (originSlug: string, destSlug: string) => {
      const orig = bundle.destinations.find((d) => d.slug === originSlug);
      const dest = bundle.destinations.find((d) => d.slug === destSlug);
      if (!orig || !dest) return;
      const url = `/api/geo/route?originLat=${orig.lat}&originLng=${orig.lng}&originName=${encodeURIComponent(orig.name)}&destLat=${dest.lat}&destLng=${dest.lng}&destName=${encodeURIComponent(dest.name)}`;
      const res = await fetch(url);
      if (res.ok) {
        const route = (await res.json()) as RouteResult;
        setActiveRoute(route);
        pushToast(
          "3D Route Calculated",
          `${route.origin.name} → ${route.destination.name} (${route.distanceKm} km)`,
          "success"
        );
      }
    },
    [bundle.destinations, pushToast]
  );

  const locateForRoute = useCallback(async () => {
    const { coords, timestamp } = await new Promise<GeolocationPosition>((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(resolve, reject, {
        enableHighAccuracy: true,
        maximumAge: 60000,
        timeout: 9000,
      });
    });
    const position = { lat: coords.latitude, lng: coords.longitude };
    setDeviceFix({...position,name:"Device location",accuracy:coords.accuracy,timestamp});
    setBrowserPosition(position);
    return position;
  }, []);

  const handleDirectionsToDest = useCallback(
    async () => {
      // Open Directions and resolve GPS only — NavigationPanel owns route calculation
      // to avoid duplicate / racing requests against the auto-calculate effect.
      setEmergencyTarget(null);
      setPanel("navigation");
      if (!navigator.geolocation) {
        pushToast("Location Unavailable", "Enter a starting point or enable browser geolocation.", "warning");
        return;
      }
      setRoutingFromLocation(true);
      try {
        await locateForRoute();
      } catch (error) {
        const locationError = typeof error === "object" && error !== null && "code" in error;
        pushToast(
          locationError ? "Location Unavailable" : "Location Unavailable",
          "Allow browser location access or enter your starting point manually.",
          "warning"
        );
      } finally {
        setRoutingFromLocation(false);
      }
    },
    [locateForRoute, pushToast]
  );

  const handleToggleSave = useCallback(
    async (dest: DestinationRecord) => {
      if (!currentUser) {
        setAuthModalOpen(true);
        return;
      }
      const already = savedLocations.some((s) => s.destinationId === dest.id);
      const res = await fetch(
        already
          ? `/api/user/saved?destinationId=${encodeURIComponent(dest.id)}`
          : "/api/user/saved",
        {
          method: already ? "DELETE" : "POST",
          headers: already ? undefined : { "Content-Type": "application/json" },
          body: already ? undefined : JSON.stringify({ destinationId: dest.id }),
        }
      );
      if (res.ok) {
        await refreshSavedAndAuth();
        pushToast(
          already ? "Removed Saved Place" : "Saved Place",
          dest.name,
          "success"
        );
      }
    },
    [currentUser, pushToast, refreshSavedAndAuth, savedLocations]
  );

  const handleExecuteMapActions = useCallback(
    (actions: MapUIAction[], route?: RouteResult | null) => {
      if (route) {
        setActiveRoute(route);
      }
      for (const act of actions) {
        if (act.type === "flyTo") {
          const { lng, lat, zoom, pitch, name, syncIntelligence } = act.payload as {
            lng?: number;
            lat?: number;
            zoom?: number;
            pitch?: number;
            name?: string;
            syncIntelligence?: boolean;
          };
          if (typeof lng === "number" && typeof lat === "number") {
            flyTo(lng, lat, zoom, pitch);
            if (syncIntelligence) {
              setSelectedDest(null);
              void fetchCityBundle(bundle.city.slug, {
                lat,
                lng,
                placeName: name,
                includeAreaPois: true,
              });
            }
          }
        } else if (act.type === "openPopup") {
          const id = String(act.payload.destinationId ?? "");
          const found = bundle.destinations.find((d) => d.id === id);
          if (found && (typeof window === "undefined" || window.innerWidth >= 1200 || !aiOpen)) {
            setSelectedDest(found);
          }
        } else if (act.type === "highlightMarkers") {
          const ids = (act.payload.ids as string[]) ?? [];
          setHighlightedIds(ids);
        } else if (act.type === "toggleLayer") {
          const layerKey = act.payload.layer as keyof LayerToggles | undefined;
          const val = act.payload.value;
          if (layerKey && typeof val === "boolean") {
            setLayers((prev) => ({ ...prev, [layerKey]: val }));
            if (layerKey === "showRestaurants" && val && osmRestaurants.length === 0) {
              void loadOsmCategory("amenity", bundle.city.center[1], bundle.city.center[0]);
            }
            if (layerKey === "showHotels" && val && osmHotels.length === 0) {
              void loadOsmCategory("hotels", bundle.city.center[1], bundle.city.center[0]);
            }
          }
        }
      }
    },
    [
      aiOpen,
      bundle.city.center,
      bundle.city.slug,
      bundle.destinations,
      fetchCityBundle,
      flyTo,
      loadOsmCategory,
      osmHotels.length,
      osmRestaurants.length,
    ]
  );

  const handleCaptureScreenshot = useCallback(async () => {
    const dataUrl = await mapHandleRef.current?.captureScreenshot();
    if (!dataUrl) {
      pushToast("Screenshot Unavailable", "WebGL2 canvas capture unavailable in 2D mode.", "warning");
      return;
    }
    const link = document.createElement("a");
    link.href = dataUrl;
    link.download = `geovista-${bundle.city.slug}-${Date.now()}.png`;
    link.click();
    pushToast("Viewport Exported", `Saved ${bundle.city.name} 3D twin snapshot as PNG.`, "success");
  }, [bundle.city.name, bundle.city.slug, pushToast]);

  const isNight = useMemo(() => {
    if (layers.forceNight) return true;
    if (!layers.dayNightAuto) return false;
    return !bundle.weather.current.isDay;
  }, [layers.forceNight, layers.dayNightAuto, bundle.weather]);

  const lightingMode: "auto" | "day" | "night" = layers.forceNight
    ? "night"
    : layers.dayNightAuto
      ? "auto"
      : "day";

  const handleChangeLightingMode = useCallback((mode: "auto" | "day" | "night") => {
    setLayers((prev) => ({
      ...prev,
      dayNightAuto: mode === "auto",
      forceNight: mode === "night",
    }));
  }, []);

  const combinedOsmPois = useMemo(() => {
    const seen = new Set<string>();
    return [...osmRestaurants, ...osmHotels, ...osmDailyHubs].filter((p) => {
      if (seen.has(p.id)) return false;
      seen.add(p.id);
      return true;
    });
  }, [osmDailyHubs, osmHotels, osmRestaurants]);

  const activeLayersCount = [
    layers.terrain3d,
    layers.elevationLabels,
    layers.mountainShading,
    layers.buildings3d,
    layers.landmarks3d,
    layers.roads,
    layers.bridges,
    layers.lakes,
    layers.rivers,
    layers.waterBodies,
    layers.traffic,
    layers.trafficIncidents,
    layers.weatherFx,
    layers.rainfall,
    layers.cloudCoverage,
    layers.showAttractions,
    layers.showRestaurants,
    layers.showHotels,
    layers.showMarkets,
    layers.showCultural,
  ].filter(Boolean).length;

  const isSelectedSaved = Boolean(
    selectedDest && savedLocations.some((s) => s.destinationId === selectedDest.id)
  );

  return (
    <main
      className="relative h-dvh w-screen overflow-hidden bg-[#080D16] text-slate-100"
      style={{
        ["--gv-place-left" as string]: leftCollapsed ? "4.75rem" : "19.5rem",
        ["--gv-bottom-sheet-offset" as string]: guidanceStep !== null ? "9.5rem" : "4.5rem",
      }}
    >
      {/* PRIMARY FULL-SCREEN 3D DIGITAL TWIN VIEWPORT (isolated z-0 stacking context) */}
      <div className="relative z-0 h-full w-full">
        <GeoVistaMap
          ref={mapHandleRef}
          citySlug={bundle.city.slug}
          center={bundle.city.center}
          defaultZoom={bundle.city.defaultZoom}
          defaultPitch={bundle.city.defaultPitch}
          defaultBearing={bundle.city.defaultBearing}
          perspective={perspective}
          is2DMode={is2DMode}
          layers={layers}
          destinations={bundle.destinations}
          osmPois={combinedOsmPois}
          corridors={bundle.traffic.corridors}
          incidents={bundle.traffic.incidents}
          trafficCoverageStatus={bundle.traffic.coverageStatus}
          trafficProvider={bundle.traffic.provider}
          trafficJamOnly={trafficJamOnly}
          activeRoute={activeRoute}
          userPosition={browserPosition}
          weather={bundle.weather}
          selectedDestinationId={selectedDest?.id ?? null}
          focusedPlace={focusedPlace}
          highlightedIds={highlightedIds}
          cameraCommand={cameraCommand}
          playIntro={playIntro}
          onIntroFinished={() => setPlayIntro(false)}
          onSelectDestination={handleSelectDestination}
          onSelectOsmPoi={handleSelectOsmPoi}
          onSelectRoad={(road) => {
            setSelectedRoad(road);
            setSelectedIncident(null);
            setRequestedIntelTab("traffic");
            setPanel("intelligence");
          }}
          onSelectIncident={(inc) => {
            setSelectedIncident(inc);
            setSelectedRoad(null);
            setRequestedIntelTab("traffic");
            setPanel("intelligence");
          }}
          onViewportMove={setViewport}
          onCursorMove={setCursorCoords}
        />
      </div>

      <button
        type="button"
        aria-label="Open emergency assistance"
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          setSafetyQuery("");
          setPanel("sos");
        }}
        className={`gv-sos-fab absolute bottom-[8.25rem] right-3 z-50 min-h-11 items-center rounded-full border border-[#EF4444] bg-[#991B1B]/95 px-4 text-sm font-bold tracking-wide text-white shadow-[0_10px_28px_-6px_rgba(239,68,68,0.65)] backdrop-blur-md transition hover:bg-[#DC2626] sm:right-5 ${
          panel !== null || selectedDest !== null || authModalOpen || settingsOpen
            ? "hidden"
            : "inline-flex"
        }`}
      >
        SOS
      </button>
      {panel === "sos" && (
        <EmergencyPanel
          query={safetyQuery}
          traffic={bundle.traffic}
          onDeviceFix={(fix) => {
            setDeviceFix(fix);
            setBrowserPosition({ lat: fix.lat, lng: fix.lng });
          }}
          initialFix={deviceFix}
          onShowPlace={handleSelectOsmPoi}
          areaName={bundle.city.name}
          advisories={bundle.advisories}
          incidents={bundle.traffic.incidents}
          selected={
            selectedDest ??
            (viewport.zoom >= 5
              ? { lat: viewport.lat, lng: viewport.lng, name: bundle.city.name }
              : { lat: bundle.city.center[1], lng: bundle.city.center[0], name: bundle.city.name })
          }
          onClose={() => setPanel(null)}
          onDirections={(p, origin) => {
            setFacilityOrigin(origin);
            setEmergencyTarget(p);
            setPanel("navigation");
          }}
        />
      )}
      {/* A. FLOATING TOP NAVIGATION */}
      <TopNavigation
        cities={cities}
        activeCity={bundle.city}
        hierarchyPath={bundle.hierarchyPath}
        isCustomArea={Boolean(bundle.areaContext?.isCustomArea)}
        browserArea={browserArea}
        nearbyAreas={nearbyDropdownAreas}
        exploredAreas={exploredAreas}
        locatingBrowser={locatingBrowser}
        weather={bundle.weather}
        loadingIntel={loadingIntel}
        perspective={perspective}
        is2DMode={is2DMode}
        tempUnit={tempUnit}
        lightingMode={lightingMode}
        aiOpen={aiOpen}
        currentUser={currentUser}
        savedCount={savedLocations.length}
        suggestedLandmarks={bundle.destinations}
        onSelectCity={(slug) => void handleSelectCity(slug)}
        onSelectDestination={handleSelectDestination}
        onFlyToPlace={handleFlyToPlace}
        onUseBrowserLocation={handleUseBrowserLocation}
        onChangePerspective={(p) => {
          setIs2DMode(false);
          setPerspective(p);
        }}
        onSelect2DMode={() => setIs2DMode(true)}
        onToggleAI={() => togglePanel("assistant")}
        onChangeTempUnit={setTempUnit}
        onChangeLightingMode={handleChangeLightingMode}
        onReplayIntro={() => {
          setIs2DMode(false);
          setPerspective("globe");
          setTimeout(() => {
            flyTo(
              bundle.city.center[0],
              bundle.city.center[1],
              bundle.city.defaultZoom,
              bundle.city.defaultPitch,
              bundle.city.defaultBearing
            );
          }, 900);
        }}
        onOpenAuthModal={() => setAuthModalOpen(true)}
        settingsOpen={settingsOpen}
        onSettingsOpenChange={setSettingsOpen}
      />

      {/* COLLAPSIBLE LEFT WORKSPACE NAVIGATION RAIL */}
      <LeftNavigationRail
        activeSection={
          authModalOpen
            ? "saved"
            : panel === "navigation"
              ? "directions"
              : panel === "sos"
                ? "sos"
                : panel === "automation"
                  ? "automation"
                  : panel === "layers"
                    ? "layers"
                  : panel === "intelligence"
                    ? requestedIntelTab === "weather"
                      ? "weather"
                      : requestedIntelTab === "traffic"
                        ? "traffic"
                        : requestedIntelTab === "discover"
                          ? "nearby"
                          : "explore"
                    : null
        }
        savedCount={savedLocations.length}
        activeLayersCount={activeLayersCount}
        trafficActive={layers.traffic}
        incidentsActive={layers.trafficIncidents}
        hotelsActive={layers.showHotels}
        restaurantsActive={layers.showRestaurants}
        onSelectSection={(section: RailSection) => {
          switch (section) {
            case "explore":
              setRequestedIntelTab("all");
              setPanel((cur) => (cur === "intelligence" && requestedIntelTab === "all" ? null : "intelligence"));
              break;
            case "directions":
              togglePanel("navigation");
              break;
            case "traffic":
              if (!layers.traffic) handleToggleLayer("traffic");
              setRequestedIntelTab("traffic");
              setPanel("intelligence");
              break;
            case "incidents":
              if (!layers.trafficIncidents) handleToggleLayer("trafficIncidents");
              setRequestedIntelTab("traffic");
              setPanel("intelligence");
              break;
            case "nearby":
              setRequestedIntelTab("discover");
              setPanel("intelligence");
              break;
            case "hotels":
              if (!layers.showHotels) handleToggleLayer("showHotels");
              setRequestedIntelTab("discover");
              setPanel("intelligence");
              break;
            case "restaurants":
              if (!layers.showRestaurants) handleToggleLayer("showRestaurants");
              setRequestedIntelTab("discover");
              setPanel("intelligence");
              break;
            case "weather":
              setRequestedIntelTab("weather");
              setPanel("intelligence");
              break;
            case "sos":
              setSafetyQuery("");
              togglePanel("sos");
              break;
            case "automation":
              togglePanel("automation");
              break;
            case "layers":
              togglePanel("layers");
              break;
            case "saved":
              setAuthModalOpen(true);
              break;
            case "settings":
              setSettingsOpen((v) => !v);
              break;
          }
        }}
      />

      {/* B. COLLAPSIBLE LEFT LAYER CONTROL PANEL */}
      <LeftLayerPanel
        citySlug={bundle.city.slug}
        cityName={bundle.city.name}
        destinations={bundle.destinations}
        selectedDestinationId={selectedDest?.id ?? null}
        layers={layers}
        is2DMode={is2DMode}
        weather={bundle.weather}
        traffic={bundle.traffic}
        loadingDining={loadingDining}
        loadingHotels={loadingHotels}
        restaurantsCount={osmRestaurants.length}
        hotelsCount={osmHotels.length}
        collapsed={leftCollapsed}
        onToggleCollapsed={() => togglePanel("layers")}
        onToggleLayer={handleToggleLayer}
        onChangeWeatherSimulation={handleChangeWeatherSimulation}
        onFlyToDestination={handleSelectDestination}
      />

      {/* D. CONTEXTUAL RIGHT INTELLIGENCE PANEL (hidden when AI drawer or Agent Hub is open) */}
      {!aiOpen && panel !== "automation" && (
        <RightIntelligencePanel
          bundle={bundle}
          osmPois={combinedOsmPois}
          activeRoute={activeRoute}
          selectedRoad={selectedRoad}
          selectedIncident={selectedIncident}
          jamOnly={trafficJamOnly}
          simulationMode={layers.simulationMode}
          loading={loadingIntel}
          tempUnit={tempUnit}
          collapsed={rightCollapsed}
          activeTab={requestedIntelTab}
          onTabChange={setRequestedIntelTab}
          onToggleCollapsed={() => togglePanel("intelligence")}
          onRefresh={() =>
            void fetchCityBundle(bundle.city.slug, {
              lat: bundle.areaContext?.center[1],
              lng: bundle.areaContext?.center[0],
              placeName: bundle.areaContext?.isCustomArea ? bundle.city.name : undefined,
              includeAreaPois: true,
              forceRefresh: true,
            })
          }
          onSyncViewportArea={handleSyncViewportArea}
          onSelectDestination={handleSelectDestination}
          onSelectOsmPoi={handleSelectOsmPoi}
          onComputeRoute={handleComputeRoute}
          onClearRoute={() => setActiveRoute(null)}
          onPlanRoute={() => {
            setEmergencyTarget(null);
            setPanel("navigation");
          }}
          onFlyToCorridor={(corridor) => {
            setSelectedRoad(corridor);
            setSelectedIncident(null);
            const mid =
              corridor.coordinates[Math.floor(corridor.coordinates.length / 2)] ??
              bundle.city.center;
            flyTo(mid[0], mid[1], 14.6, 60, 20);
          }}
          onFlyToIncident={(incident) => {
            setSelectedIncident(incident);
            setSelectedRoad(null);
            flyTo(incident.lng, incident.lat, 15.2, 58, 15);
          }}
          onToggleJamOnly={() => setTrafficJamOnly((prev) => !prev)}
          onToggleSimulation={() => handleToggleLayer("simulationMode")}
          onClearTrafficSelection={() => {
            setSelectedRoad(null);
            setSelectedIncident(null);
          }}
        />
      )}

      {/* CONTEXT-AWARE LOCATION POPUP */}
      <AnimatePresence>
        {selectedDest && panel === null && (
          <LandmarkPopup
            key={selectedDest.id}
            activeRoute={activeRoute}
            poiDetails={combinedOsmPois.find(poi => poi.id === selectedDest.id)}
            onSelectNearbyPoi={handleSelectOsmPoi}
            destination={selectedDest}
            cityCenter={bundle.city.center}
            weather={bundle.weather}
            traffic={bundle.traffic}
            events={bundle.events}
            tempUnit={tempUnit}
            leftPanelOpen={!leftCollapsed}
            isSaved={isSelectedSaved}
            onClose={() => setSelectedDest(null)}
            onInspect3D={(d) => setDioramaDest(d)}
            onGetDirections={handleDirectionsToDest}
            onAskAI={(prompt) => {
              setPanel("assistant");
              setExternalAiPrompt(prompt);
            }}
            onToggleSave={handleToggleSave}
            onSelectNearby={handleSelectDestination}
          />
        )}
      </AnimatePresence>

      {panel === "navigation" ? (
        <aside
          data-workspace-inspector
          aria-label="Route planner"
          onPointerDown={(e) => e.stopPropagation()}
          onTouchStart={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
          className="gv-glass-dense gv-scroll absolute inset-x-2 bottom-16 z-40 max-h-[calc(100dvh-148px)] overflow-y-auto rounded-2xl border border-white/12 shadow-2xl sm:inset-x-auto sm:bottom-auto sm:left-[68px] sm:top-[68px] sm:w-[26rem]"
        >
          {routingFromLocation && (
            <p role="status" className="px-4 pt-3 text-xs text-cyan-200">
              Resolving your current location…
            </p>
          )}
          <NavigationPanel
            traffic={bundle.traffic}
            initialOrigin={emergencyTarget ? facilityOrigin : null}
            onStart={() => {
              setGuidanceStep(0);
              setSelectedDest(null);
              setPanel(null);
              const start = activeRoute?.geometry?.[0];
              if (start) flyTo(start[0], start[1], 15, is2DMode ? 0 : 55);
            }}
            onExpand={() => {
              setSelectedDest(null);
              setPanel(null);
              const geometry = activeRoute?.geometry;
              if (geometry && geometry.length >= 2) {
                const mid = geometry[Math.floor(geometry.length / 2)];
                flyTo(mid[0], mid[1], 13.5, is2DMode ? 0 : 50);
              }
            }}
            mapCenter={bundle.city.center}
            accuracy={deviceFix?.accuracy}
            activeRoute={activeRoute}
            destination={emergencyTarget ?? selectedDest ?? activeRoute?.destination}
            userLocation={browserPosition}
            onRequestLocation={() =>
              void locateForRoute().catch(() =>
                pushToast("Location unavailable", "Allow location access or enter your starting point.", "warning")
              )
            }
            onRoute={setActiveRoute}
            onClose={() => {
              setEmergencyTarget(null);
              setFacilityOrigin(null);
              setPanel(null);
            }}
          />
        </aside>
      ) : panel === null && !selectedDest && (
        <nav
          aria-label="Map navigation"
          className="gv-glass absolute bottom-20 left-3 z-20 flex items-center rounded-xl border border-white/12 p-1 text-xs shadow-lg sm:left-5"
        >
          <button
            type="button"
            disabled={locatingBrowser}
            onClick={handleUseBrowserLocation}
            className="gv-focus rounded-lg p-2.5 text-cyan-300 hover:bg-white/10"
          >
            My location
          </button>
          <button
            type="button"
            aria-label="Open Navigation"
            onClick={() => togglePanel("navigation")}
            className="gv-focus rounded-lg px-3 py-2 text-white hover:bg-white/10"
          >
            {activeRoute ? "View route" : "Directions"}
          </button>
        </nav>
      )}

      {guidanceStep !== null && panel === null && activeRoute && (
        <section
          aria-label="Active navigation"
          className="gv-glass-dense absolute inset-x-3 bottom-36 z-30 mx-auto max-w-md rounded-2xl border border-cyan-400/25 p-3.5 text-sm shadow-[0_16px_40px_-12px_rgba(2,6,23,0.75)]"
        >
          <div className="mb-1.5 flex items-start justify-between gap-3">
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-cyan-300/90">
                Step guidance
              </p>
              <strong className="text-sm text-slate-50">
                {activeRoute.destination.name}
              </strong>
              <p className="text-xs text-slate-400 tabular-nums">
                {activeRoute.trafficAdjustedMinutes ?? activeRoute.durationMinutes} min ·{" "}
                {activeRoute.distanceKm.toFixed(1)} km
                {activeRoute.steps.length > 0
                  ? ` · ${Math.min(guidanceStep + 1, activeRoute.steps.length)}/${activeRoute.steps.length}`
                  : ""}
              </p>
            </div>
            <button
              type="button"
              className="gv-focus rounded-lg border border-white/10 px-2.5 py-1.5 text-xs text-slate-300 hover:bg-white/10"
              onClick={() => {
                setGuidanceStep(null);
                setActiveRoute(null);
              }}
            >
              End
            </button>
          </div>
          <p className="rounded-lg border border-white/8 bg-white/[0.03] px-3 py-2.5 text-sm leading-relaxed text-slate-100">
            {activeRoute.steps[guidanceStep]?.instruction ??
              "Follow the highlighted route on the map. Turn-by-turn steps are unavailable for this path."}
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              className="gv-focus rounded-lg border border-white/10 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-white/10 disabled:opacity-40"
              onClick={() => setGuidanceStep(Math.max(0, guidanceStep - 1))}
              disabled={guidanceStep === 0}
            >
              Previous
            </button>
            <button
              type="button"
              className="gv-focus rounded-lg border border-cyan-400/30 bg-cyan-400/10 px-3 py-2 text-xs font-medium text-cyan-100 hover:bg-cyan-400/20 disabled:opacity-40"
              disabled={
                activeRoute.steps.length === 0 ||
                guidanceStep + 1 >= activeRoute.steps.length
              }
              onClick={() => {
                const next = guidanceStep + 1;
                setGuidanceStep(next);
                const geometry = activeRoute.geometry;
                if (geometry.length >= 2 && activeRoute.steps.length > 0) {
                  const ratio = next / Math.max(1, activeRoute.steps.length - 1);
                  const idx = Math.min(
                    geometry.length - 1,
                    Math.round(ratio * (geometry.length - 1))
                  );
                  const point = geometry[idx];
                  flyTo(point[0], point[1], 16, is2DMode ? 0 : 55);
                }
              }}
            >
              Next step
            </button>
            <button
              type="button"
              className="gv-focus rounded-lg border border-white/10 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-white/10"
              onClick={() => {
                setGuidanceStep(null);
                setPanel("navigation");
              }}
            >
              Route options
            </button>
          </div>
        </section>
      )}
      {/* E & F. BOTTOM FLOATING MAP CONTROLS + PERSISTENT AI ENTRY */}
      <BottomMapControls
        bearing={viewport.bearing}
        zoom={viewport.zoom}
        viewportCoords={{ lng: viewport.lng, lat: viewport.lat }}
        cursorCoords={cursorCoords}
        trafficStatus={bundle.traffic.coverageStatus}
        trafficProvider={bundle.traffic.provider}
        jamCount={
          bundle.traffic.corridors.filter((c) =>
            ["congested", "severe", "very_slow", "closed"].includes(c.trafficLevel)
          ).length
        }
        jamOnly={trafficJamOnly}
        simulationMode={layers.simulationMode}
        dataFreshness={bundle.traffic.freshness}
        dataTimestamp={bundle.traffic.fetchedAt}
        activeLayersCount={activeLayersCount}
        aiOpen={aiOpen}
        automationOpen={panel === "automation"}
        showInlineSos={panel !== null || selectedDest !== null || authModalOpen || settingsOpen}
        leftCollapsed={leftCollapsed}
        rightCollapsed={rightCollapsed}
        onZoomIn={() => mapHandleRef.current?.zoomIn()}
        onZoomOut={() => mapHandleRef.current?.zoomOut()}
        onResetNorth={() => mapHandleRef.current?.resetNorth()}
        onResetOverview={() => {
          setSelectedDest(null);
          setIs2DMode(false);
          setPerspective("aerial");
          mapHandleRef.current?.resetOverview();
        }}
        onCaptureScreenshot={() => void handleCaptureScreenshot()}
        onToggleAI={() => togglePanel("assistant")}
        onToggleAutomation={() => togglePanel("automation")}
        onOpenSOS={() => {
          setSafetyQuery("");
          togglePanel("sos");
        }}
        onStartVoiceAI={() => {
          setPanel("assistant");
          setVoiceStartNonce((n) => n + 1);
        }}
        onToggleLeftMobile={() => togglePanel("layers")}
        onToggleRightMobile={() => togglePanel("intelligence")}
        onToggleJamOnly={() => setTrafficJamOnly((prev) => !prev)}
        onToggleSimulation={() => handleToggleLayer("simulationMode")}
      />

      <AnimatePresence>
        {panel === "automation" && (
          <AgentControlCenter
            citySlug={bundle.city.slug}
            cityName={bundle.city.name}
            currentUserRole={currentUser?.role}
            onFlyToCoords={(lng, lat) => {
              flyTo(lng, lat, 14.8, is2DMode ? 0 : 58, 18);
            }}
            onOpenEmergency={(q) => {
              setSafetyQuery(q);
              setPanel("sos");
            }}
            onOpenIntelTab={(tab) => {
              setRequestedIntelTab(tab);
              setPanel("intelligence");
            }}
            onClose={() => setPanel(null)}
          />
        )}
      </AnimatePresence>

      {/* CONVERSATIONAL AI ASSISTANT DRAWER */}
      <GeoVistaAssistant
        activeRoute={activeRoute}
        enabledLayers={Object.keys(layers).filter(key => layers[key as keyof LayerToggles] === true)}
        open={aiOpen}
        citySlug={bundle.city.slug}
        cityName={bundle.city.name}
        selectedDestination={selectedDest}
        viewportCoords={{ lng: viewport.lng, lat: viewport.lat, zoom: viewport.zoom }}
        simulateTraffic={layers.simulationMode}
        externalPrompt={externalAiPrompt}
        voiceStartNonce={voiceStartNonce}
        onEmergency={query=>{setSafetyQuery(query);setPanel("sos")}}
        onLocateForRoute={locateForRoute}
        tripDestination={selectedDest ?? activeRoute?.destination ?? (bundle.areaContext?.isCustomArea ? {
          name: bundle.areaContext.name,
          lat: bundle.areaContext.center[1],
          lng: bundle.areaContext.center[0],
        } : undefined)}
        onClose={() => setPanel(null)}
        onClearExternalPrompt={() => setExternalAiPrompt(null)}
        onExecuteMapActions={handleExecuteMapActions}
        onFlyToDestination={handleSelectDestination}
      />

      {/* REACT THREE FIBER 3D DIORAMA MODAL */}
      {dioramaDest && (
        <Landmark3DDioramaModal
          destination={dioramaDest}
          weather={bundle.weather}
          isNight={isNight}
          onClose={() => setDioramaDest(null)}
        />
      )}

      {/* ACCOUNT, SAVED PLACES & MODERATED FIELD REPORTS */}
      <AuthAndSavedModal
        open={authModalOpen}
        citySlug={bundle.city.slug}
        currentUser={currentUser}
        savedLocations={savedLocations}
        onClose={() => setAuthModalOpen(false)}
        onAuthChanged={refreshSavedAndAuth}
        onSelectSaved={handleSelectDestination}
      />

      {/* TOAST NOTIFICATIONS */}
      <ToastHost
        toasts={toasts}
        onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
      />
    </main>
  );
}
