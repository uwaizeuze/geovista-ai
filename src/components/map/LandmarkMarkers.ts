import * as maplibregl from "maplibre-gl";
import type {
  DestinationRecord,
  LayerToggles,
  OsmPoiRecord,
  RoadCorridorFeature,
  RoadIncidentRecord,
} from "@/lib/types/geo";
import { destinationLabel, osmPoiLabel } from "@/components/map/PlaceLabels";
import { loadPlacePhoto, type PhotoPlace } from "@/components/map/place-photo";
import { formatCoordinates } from "@/lib/utils";

export type MarkerKind =
  | "attraction"
  | "restaurant"
  | "hotel"
  | "religious"
  | "cultural"
  | "transport"
  | "emergency";

interface UnifiedPinItem {
  id: string;
  name: string;
  categoryLabel: string;
  kind: MarkerKind;
  lat: number;
  lng: number;
  elevationMeters: number | null;
  priority: number;
  destination?: DestinationRecord;
  poi?: OsmPoiRecord;
}

const KIND_THEME: Record<MarkerKind, { color: string; bg: string; svg: string }> = {
  attraction: {
    color: "#22D3EE",
    bg: "rgba(11, 18, 32, 0.90)",
    svg: '<circle cx="12" cy="12" r="4"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/>',
  },
  restaurant: {
    color: "#FBBF24",
    bg: "rgba(11, 18, 32, 0.90)",
    svg: '<path d="M3 2v7c0 1.1.9 2 2 2h4a2 2 0 0 0 2-2V2"/><path d="M7 2v20"/><path d="M21 15V2a5 5 0 0 0-5 5v6c0 1.1.9 2 2 2h3Zm0 0v7"/>',
  },
  hotel: {
    color: "#38BDF8",
    bg: "rgba(11, 18, 32, 0.90)",
    svg: '<path d="M2 4v16"/><path d="M2 8h18a2 2 0 0 1 2 2v10"/><path d="M2 17h20"/><path d="M6 8v9"/>',
  },
  religious: {
    color: "#34D399",
    bg: "rgba(11, 18, 32, 0.90)",
    svg: '<path d="M12 3l3 4H9l3-4Z"/><path d="M6 10h12v10H6z"/><path d="M10 20v-5a2 2 0 0 1 4 0v5"/>',
  },
  cultural: {
    color: "#A78BFA",
    bg: "rgba(11, 18, 32, 0.90)",
    svg: '<line x1="3" x2="21" y1="22" y2="22"/><line x1="6" x2="6" y1="18" y2="11"/><line x1="10" x2="10" y1="18" y2="11"/><line x1="14" x2="14" y1="18" y2="11"/><line x1="18" x2="18" y1="18" y2="11"/><polygon points="12 2 20 7 4 7"/>',
  },
  transport: {
    color: "#94A3B8",
    bg: "rgba(11, 18, 32, 0.90)",
    svg: '<circle cx="6" cy="19" r="3"/><path d="M9 19h8.5a3.5 3.5 0 0 0 0-7h-11a3.5 3.5 0 0 1 0-7H15"/><circle cx="18" cy="5" r="3"/>',
  },
  emergency: {
    color: "#F87171",
    bg: "rgba(11, 18, 32, 0.92)",
    svg: '<path d="M12 6v12M6 12h12"/>',
  },
};

function classifyDestinationKind(dest: DestinationRecord): MarkerKind {
  switch (dest.category) {
    case "shrine":
      return "religious";
    case "heritage":
    case "market":
      return "cultural";
    case "restaurant":
      return "restaurant";
    case "hotel":
      return "hotel";
    case "road":
    case "bridge":
    case "transport":
      return "transport";
    case "emergency":
      return "emergency";
    default:
      return "attraction";
  }
}

function shouldShowDestination(dest: DestinationRecord, layers: LayerToggles, isSelected: boolean, isHighlighted: boolean): boolean {
  if (isSelected || isHighlighted) return true;
  if (!layers.landmarks3d) return false;
  switch (dest.category) {
    case "restaurant":
      return layers.showRestaurants;
    case "hotel":
      return layers.showHotels;
    case "market":
      return layers.showMarkets;
    case "shrine":
    case "heritage":
      return layers.showCultural;
    case "road":
    case "bridge":
      return layers.roads || layers.bridges;
    default:
      return layers.showAttractions;
  }
}

function classifyOsmKind(group: OsmPoiRecord["group"]): MarkerKind {
  switch (group) {
    case "restaurant":
      return "restaurant";
    case "hotel":
      return "hotel";
    case "cultural":
      return "cultural";
    case "emergency":
      return "emergency";
    case "transport":
      return "transport";
    default:
      return "attraction";
  }
}

export class GeospatialMarkerController {
  private map: maplibregl.Map;
  private markerNodes: maplibregl.Marker[] = [];
  private incidentNodes: maplibregl.Marker[] = [];
  private currentParams: {
    destinations: DestinationRecord[];
    osmPois: OsmPoiRecord[];
    corridors?: RoadCorridorFeature[];
    incidents: RoadIncidentRecord[];
    layers: LayerToggles;
    trafficJamOnly?: boolean;
    selectedDestinationId: string | null;
    focusedPlace?: PhotoPlace | null;
    highlightedIds: string[];
    onSelectDestination: (dest: DestinationRecord) => void;
    onSelectOsmPoi?: (poi: OsmPoiRecord) => void;
    onSelectRoad?: (road: RoadCorridorFeature) => void;
    onSelectIncident?: (incident: RoadIncidentRecord) => void;
  } | null = null;

  constructor(map: maplibregl.Map) {
    this.map = map;
  }

  public update(params: NonNullable<GeospatialMarkerController["currentParams"]>): void {
    this.currentParams = params;
    this.render();
  }

  public render(): void {
    const p = this.currentParams;
    if (!p) return;

    this.clearMarkers();

    const zoom = this.map.getZoom();
    const highlightSet = new Set(p.highlightedIds);
    const items: UnifiedPinItem[] = [];
    const focusedId = "geovista-search-place";
    const selectedId = p.selectedDestinationId ?? (p.focusedPlace ? focusedId : null);

    for (const d of p.destinations) {
      const isSelected = d.id === selectedId;
      const isHighlighted = highlightSet.has(d.id);
      if (!shouldShowDestination(d, p.layers, isSelected, isHighlighted)) continue;
      items.push({
        id: d.id,
        name: destinationLabel(d),
        categoryLabel: d.category,
        kind: classifyDestinationKind(d),
        lat: d.lat,
        lng: d.lng,
        elevationMeters: d.elevationMeters > 0 ? d.elevationMeters : null,
        priority:
          (isSelected ? 1000 : 0) +
          (isHighlighted ? 500 : 0) +
          (d.has3dTwin ? 120 : 0) +
          d.popularity.aiRecommendationScore * 100,
        destination: d,
      });
    }

    for (const poi of p.osmPois) {
      const visible = poi.id === selectedId ||
        (poi.group === "restaurant" && p.layers.showRestaurants) ||
        (poi.group === "hotel" && p.layers.showHotels) ||
        (poi.group === "market" && p.layers.showMarkets) ||
        (poi.group === "cultural" && p.layers.showCultural) ||
        (poi.group === "attraction" && p.layers.showAttractions) ||
        ((poi.group === "transport" || poi.group === "emergency") &&
          zoom >= 11.8 &&
          (p.layers.traffic || p.layers.roads || p.layers.showMarkets || p.layers.showAttractions));
      if (!visible) continue;
      items.push({
        id: poi.id,
        name: osmPoiLabel(poi),
        categoryLabel: poi.category,
        kind: classifyOsmKind(poi.group),
        lat: poi.lat,
        lng: poi.lng,
        elevationMeters: null,
        priority: poi.id === selectedId ? 1000 : 40,
        poi,
      });
    }

    if (p.focusedPlace && !p.selectedDestinationId) {
      items.push({
        ...p.focusedPlace,
        id: focusedId,
        categoryLabel: "Search result",
        kind: "attraction",
        elevationMeters: null,
        priority: 1000,
      });
    }

    // Sort highest priority first so clustering and label de-confliction preserve key landmarks
    items.sort((a, b) => b.priority - a.priority);

    // Zoom-dependent clustering when zoomed out (< 11.7)
    if (zoom < 11.7 && items.length > 4) {
      const clusters: Array<{ anchor: UnifiedPinItem; members: UnifiedPinItem[]; pt: maplibregl.Point }> = [];
      for (const item of items) {
        const pt = this.map.project([item.lng, item.lat]);
        const isForceIndividual =
          item.id === selectedId || highlightSet.has(item.id);
        if (!isForceIndividual) {
          const hit = clusters.find(
            (c) => Math.hypot(c.pt.x - pt.x, c.pt.y - pt.y) < 52
          );
          if (hit) {
            hit.members.push(item);
            continue;
          }
        }
        clusters.push({ anchor: item, members: [item], pt });
      }

      for (const cluster of clusters) {
        if (cluster.members.length === 1) {
          const selected = cluster.anchor.id === selectedId;
          this.mountPinMarker(cluster.anchor, selected, highlightSet.has(cluster.anchor.id), selected, p, selected);
        } else {
          this.mountClusterMarker(cluster.anchor, cluster.members);
        }
      }
    } else {
      // Individual markers with accurate centered collision-free labels
      const placedLabelBoxes: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
      const placedPinCoords: Array<{ x: number; y: number }> = [];
      let remainingPhotos = 3;
      const { clientWidth, clientHeight } = this.map.getContainer();
      const maxLabels = typeof window !== "undefined" && window.innerWidth < 768 ? 3 : 6;

      for (const item of items) {
        const pt = this.map.project([item.lng, item.lat]);
        const isSelected = item.id === selectedId;
        const isHighlighted = highlightSet.has(item.id);

        // Skip dense OSM POIs that collide directly on top of an already-placed pin
        if (!isSelected && !isHighlighted && item.poi) {
          const tooClose = placedPinCoords.some((c) => Math.hypot(c.x - pt.x, c.y - pt.y) < 30);
          if (tooClose) continue;
        }
        placedPinCoords.push({ x: pt.x, y: pt.y });

        let showStaticLabel = false;
        const estWidth = Math.min(200, item.name.length * 6.9 + 58);
        const labelBox = {
          x1: pt.x - estWidth / 2 - 10,
          y1: pt.y - 66,
          x2: pt.x + estWidth / 2 + 10,
          y2: pt.y - 28,
        };

        if (isSelected) {
          showStaticLabel = true;
          placedLabelBoxes.push(labelBox);
        } else if ((isHighlighted || (zoom >= 13.0 && item.destination)) && placedLabelBoxes.length < maxLabels) {
          const overlapsLabel = placedLabelBoxes.some(
            (b) => !(labelBox.x2 < b.x1 || labelBox.x1 > b.x2 || labelBox.y2 < b.y1 || labelBox.y1 > b.y2)
          );
          const overlapsOtherPin = placedPinCoords.some(
            (c, idx) =>
              idx < placedPinCoords.length - 1 &&
              c.x >= labelBox.x1 &&
              c.x <= labelBox.x2 &&
              c.y >= labelBox.y1 &&
              c.y <= labelBox.y2 + 24
          );
          if (!overlapsLabel && !overlapsOtherPin) {
            placedLabelBoxes.push(labelBox);
            showStaticLabel = true;
          }
        }

        const onScreen = pt.x >= 0 && pt.x <= clientWidth && pt.y >= 0 && pt.y <= clientHeight;
        const showPhoto = isSelected || Boolean(
          remainingPhotos > 0 && zoom >= 13 && onScreen && showStaticLabel && item.destination
        );
        if (showPhoto && !isSelected) remainingPhotos--;
        this.mountPinMarker(item, isSelected, isHighlighted, showStaticLabel, p, showPhoto);
      }
    }

    // Verified or Simulated Traffic Incidents + Collision-Avoidant Jam Callouts
    if (p.layers.traffic && p.layers.roads && p.corridors?.length) {
      const jamRank: Record<string, number> = {
        closed: 5,
        very_slow: 4,
        severe: 3,
        congested: 2,
        moderate: 1,
      };
      const jammedCorridors = p.corridors
        .filter((road) => road.coordinates.length >= 2 && (jamRank[road.trafficLevel] ?? 0) >= (p.trafficJamOnly ? 1 : 2))
        .sort((a, b) => (jamRank[b.trafficLevel] ?? 0) - (jamRank[a.trafficLevel] ?? 0) || (b.delayMinutes ?? 0) - (a.delayMinutes ?? 0));

      const placedJamPts: Array<{ x: number; y: number }> = [];
      let mountedJams = 0;

      for (const road of jammedCorridors) {
        if (mountedJams >= 6) break;
        const mid = road.coordinates[Math.floor(road.coordinates.length / 2)];
        if (!mid) continue;
        const pt = this.map.project([mid[0], mid[1]]);
        // Prevent overlapping badges on adjacent short corridors so road stripes remain clearly visible
        if (placedJamPts.some((prev) => Math.hypot(prev.x - pt.x, prev.y - pt.y) < 88)) {
          continue;
        }
        placedJamPts.push({ x: pt.x, y: pt.y });
        mountedJams += 1;

        const isCritical = road.trafficLevel === "closed" || road.trafficLevel === "very_slow" || road.trafficLevel === "severe";
        const speedText = road.currentSpeedKmh != null ? `${road.currentSpeedKmh} km/h` : road.trafficLevel.toUpperCase();
        const delayText = road.delayMinutes ? ` · +${road.delayMinutes}m` : "";
        const badgePrefix =
          road.trafficLevel === "closed"
            ? "ROAD CLOSED"
            : road.trafficLevel === "very_slow" || road.trafficLevel === "severe"
              ? "SEVERE JAM"
              : road.trafficLevel === "congested"
                ? "TRAFFIC JAM"
                : "SLOW";

        const wrap = document.createElement("button");
        wrap.type = "button";
        wrap.className = "gv-focus group flex flex-col items-center";
        wrap.title = `${road.name} · ${speedText}${delayText}`;
        wrap.setAttribute("aria-label", `${badgePrefix} on ${road.name}: ${speedText}${delayText}`);

        const pill = document.createElement("span");
        pill.className = isCritical
          ? "flex items-center gap-1 rounded-full border border-rose-400/85 bg-[#2A0B14]/95 px-2.5 py-0.5 text-[10px] font-bold text-rose-100 shadow-[0_6px_18px_-4px_rgba(239,68,68,0.75)] transition group-hover:scale-105"
          : "flex items-center gap-1 rounded-full border border-orange-400/85 bg-[#271306]/95 px-2.5 py-0.5 text-[10px] font-bold text-orange-100 shadow-[0_6px_18px_-4px_rgba(249,115,22,0.65)] transition group-hover:scale-105";
        pill.textContent = `${road.isSimulated ? "DEMO · " : ""}${badgePrefix} · ${speedText}${delayText}`;

        const pointerStem = document.createElement("span");
        pointerStem.className = isCritical ? "h-2 w-0.5 bg-rose-400/90" : "h-2 w-0.5 bg-orange-400/90";

        const anchorDot = document.createElement("span");
        anchorDot.className = isCritical
          ? "h-2 w-2 rounded-full border border-white bg-rose-500"
          : "h-2 w-2 rounded-full border border-white bg-orange-500";

        wrap.appendChild(pill);
        wrap.appendChild(pointerStem);
        wrap.appendChild(anchorDot);

        const stop = (event: Event) => event.stopPropagation();
        wrap.addEventListener("pointerdown", stop);
        wrap.addEventListener("touchstart", stop, { passive: true });
        wrap.addEventListener("dblclick", stop);
        wrap.addEventListener("click", (event) => {
          event.stopPropagation();
          p.onSelectRoad?.(road);
        });

        const jm = new maplibregl.Marker({ element: wrap, anchor: "bottom" })
          .setLngLat([mid[0], mid[1]])
          .addTo(this.map);
        this.incidentNodes.push(jm);
      }
    }

    if (p.layers.trafficIncidents) {
      const typeLabel = {
        closure: "Closure", construction: "Roadwork", restriction: "Disruption",
        accident: "Accident", weather_hazard: "Weather hazard",
      };
      for (const inc of p.incidents) {
        if (inc.status === "resolved" || inc.validUntil && Date.parse(inc.validUntil) <= Date.now()) continue;
        const el = document.createElement("button");
        el.type = "button";
        el.className = "gv-focus relative flex min-h-8 items-center justify-center rounded-full border border-rose-300/65 bg-[#101826]/95 px-2.5 text-[10px] font-semibold text-rose-200 shadow-md transition hover:bg-rose-950";
        el.title = `${inc.title} · ${inc.roadName}`;
        el.setAttribute("aria-label", `${inc.isSimulated ? "Simulated " : ""}${typeLabel[inc.type]}: ${inc.title}`);
        el.textContent = `${inc.isSimulated ? "SIM · " : ""}${typeLabel[inc.type]}`;
        const stop = (event: Event) => event.stopPropagation();
        el.addEventListener("pointerdown", stop);
        el.addEventListener("touchstart", stop, { passive: true });
        el.addEventListener("dblclick", stop);
        el.addEventListener("click", (event) => {
          event.stopPropagation();
          p.onSelectIncident?.(inc);
        });

        const m = new maplibregl.Marker({ element: el, anchor: "center" })
          .setLngLat([inc.lng, inc.lat])
          .addTo(this.map);
        this.incidentNodes.push(m);
      }
    }
  }

  private mountClusterMarker(anchor: UnifiedPinItem, members: UnifiedPinItem[]): void {
    const el = document.createElement("button");
    el.type = "button";
    el.setAttribute("aria-label", `${members.length} landmarks near ${anchor.name}`);
    el.className =
      "gv-focus group relative flex items-center gap-1.5 rounded-full border border-[#22D3EE]/45 bg-[#0B1220]/90 px-2.5 py-1 text-[11px] font-semibold text-white shadow-lg backdrop-blur-md transition-transform duration-150 hover:scale-105 hover:border-[#22D3EE]";

    const countSpan = document.createElement("span");
    countSpan.className = "tabular-data font-mono text-[#22D3EE]";
    countSpan.textContent = String(members.length);

    const nameSpan = document.createElement("span");
    nameSpan.className = "max-w-[110px] truncate text-[10px] font-medium text-slate-200";
    nameSpan.textContent = anchor.name;

    el.appendChild(countSpan);
    el.appendChild(nameSpan);

    el.addEventListener("click", (e) => {
      e.stopPropagation();
      this.map.flyTo({
        center: [anchor.lng, anchor.lat],
        zoom: Math.min(14.5, this.map.getZoom() + 2.4),
        duration: 1100,
      });
    });

    const marker = new maplibregl.Marker({ element: el, anchor: "center" })
      .setLngLat([anchor.lng, anchor.lat])
      .addTo(this.map);
    this.markerNodes.push(marker);
  }

  private mountPinMarker(
    item: UnifiedPinItem,
    isSelected: boolean,
    isHighlighted: boolean,
    showStaticLabel: boolean,
    params: NonNullable<GeospatialMarkerController["currentParams"]>,
    showPhoto: boolean
  ): void {
    const theme = KIND_THEME[item.kind];
    const showElev = params.layers.elevationLabels && item.elevationMeters !== null;

    const el = document.createElement(item.destination || item.poi ? "button" : "div");
    if (el instanceof HTMLButtonElement) el.type = "button";
    el.setAttribute("aria-label", `${item.name} (${item.categoryLabel})`);
    el.className = "gv-focus group relative flex flex-col items-center focus:outline-none";
    if (isSelected) {
      el.style.zIndex = "20";
    }

    // Floating Label Pill (hidden by default unless hovered, selected, or collision-free at close zoom)
    const labelWrap = document.createElement("div");
    labelWrap.className = `pointer-events-none mb-1 flex items-center gap-1.5 whitespace-nowrap rounded-[7px] border px-2 py-0.5 text-[11px] shadow-lg backdrop-blur-md transition-all duration-150 ${
      isSelected
        ? "border-[#22D3EE]/70 bg-[#080C14]/95 text-white opacity-100"
        : isHighlighted
          ? "border-[#34D399]/60 bg-[#080C14]/92 text-[#34D399] opacity-100"
          : showStaticLabel
            ? "border-white/12 bg-[#0B1220]/88 text-slate-100 opacity-95 group-hover:border-[#22D3EE]/50 group-hover:opacity-100"
            : "translate-y-0.5 border-white/15 bg-[#080C14]/92 text-slate-100 opacity-0 group-hover:translate-y-0 group-hover:border-[#22D3EE]/50 group-hover:opacity-100"
    }`;

    const titleEl = document.createElement("span");
    titleEl.className = "font-medium tracking-tight";
    titleEl.textContent = item.name;
    labelWrap.appendChild(titleEl);

    if (showElev && item.elevationMeters) {
      const elevEl = document.createElement("span");
      elevEl.className = "tabular-data font-mono text-[9px] text-[#22D3EE]";
      elevEl.textContent = `${item.elevationMeters}m`;
      labelWrap.appendChild(elevEl);
    } else if (isSelected) {
      const coordEl = document.createElement("span");
      coordEl.className = "tabular-data font-mono text-[9px] text-slate-400";
      coordEl.textContent = formatCoordinates(item.lat, item.lng);
      labelWrap.appendChild(coordEl);
    }

    // Circular Category Icon Badge
    const pin = document.createElement("div");
    pin.className = `flex items-center justify-center rounded-full border transition-all duration-200 ${
      isSelected
        ? "h-8 w-8 border-[#22D3EE] shadow-[0_0_16px_rgba(34,211,238,0.5)]"
        : isHighlighted
          ? "h-7 w-7 border-[#34D399]"
          : "h-6 w-6 border-white/20 opacity-85 group-hover:scale-110 group-hover:border-[#22D3EE] group-hover:opacity-100"
    }`;
    pin.style.background = theme.bg;
    pin.style.color = isSelected ? "#22D3EE" : theme.color;
    pin.innerHTML = `<svg viewBox="0 0 24 24" width="${isSelected ? 15 : 12}" height="${isSelected ? 15 : 12}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${theme.svg}</svg>`;

    // Connection Stem + Coordinate Anchor Dot
    const stem = document.createElement("span");
    stem.className = `w-px transition-colors duration-150 ${
      isSelected ? "h-3 bg-[#22D3EE]" : "h-2 bg-white/30 group-hover:bg-[#22D3EE]"
    }`;

    const dot = document.createElement("span");
    dot.className = `h-1.5 w-1.5 rounded-full border border-[#080C14] ${
      isSelected ? "bg-[#22D3EE]" : "bg-white/75 group-hover:bg-[#22D3EE]"
    }`;

    el.appendChild(labelWrap);
    el.appendChild(pin);
    el.appendChild(stem);
    el.appendChild(dot);

    el.addEventListener("click", (e) => {
      e.stopPropagation();
      if (item.destination) {
        params.onSelectDestination(item.destination);
      } else if (item.poi) {
        params.onSelectOsmPoi?.(item.poi);
      }
    });

    const marker = new maplibregl.Marker({ element: el, anchor: "bottom" })
      .setLngLat([item.lng, item.lat])
      .addTo(this.map);
    this.markerNodes.push(marker);

    if (showPhoto) {
      const place = item.destination ?? (item.poi
        ? { name: item.poi.name, slug: item.poi.id, lat: item.lat, lng: item.lng }
        : item);
      void loadPlacePhoto(place).then((photo) => {
        if (!photo || photo.isNearby || !pin.isConnected) return;
        const image = document.createElement("img");
        image.alt = "";
        image.draggable = false;
        image.decoding = "async";
        image.title = `${photo.title} · ${photo.attribution}`;
        image.className = "h-full w-full object-cover";
        image.addEventListener("load", () => {
          if (!pin.isConnected) return;
          pin.classList.remove("h-6", "w-6", "h-7", "w-7", "h-8", "w-8", "rounded-full");
          pin.classList.add("h-9", "w-12", "overflow-hidden", "rounded-md", "shadow-md");
          pin.replaceChildren(image);
        }, { once: true });
        image.src = photo.thumbnailUrl ?? photo.imageUrl;
      });
    }
  }

  public clearMarkers(): void {
    for (const m of this.markerNodes) m.remove();
    this.markerNodes = [];
    for (const m of this.incidentNodes) m.remove();
    this.incidentNodes = [];
  }
}
