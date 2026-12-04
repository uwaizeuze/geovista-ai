import * as maplibregl from "maplibre-gl";
import * as THREE from "three";
import type { DestinationRecord } from "@/lib/types/geo";

interface AnchorEntry {
  group: THREE.Group;
  lng: number;
  lat: number;
  altitudeMeters: number;
  beaconRing?: THREE.Mesh;
}

interface SharedTwinAssets {
  marbleMat: THREE.MeshStandardMaterial;
  stoneMat: THREE.MeshStandardMaterial;
  emeraldAccent: THREE.MeshStandardMaterial;
  cedarMat: THREE.MeshStandardMaterial;
  terraceMat: THREE.MeshStandardMaterial;
  ringMat: THREE.MeshBasicMaterial;
  ringGeo: THREE.RingGeometry;
}

function createSharedTwinAssets(): SharedTwinAssets {
  const ringGeo = new THREE.RingGeometry(24, 28, 32);
  ringGeo.rotateX(-Math.PI / 2);

  return {
    marbleMat: new THREE.MeshStandardMaterial({
      color: 0xf1f5f9,
      roughness: 0.35,
      metalness: 0.15,
    }),
    stoneMat: new THREE.MeshStandardMaterial({
      color: 0xd6b88e,
      roughness: 0.65,
      metalness: 0.1,
    }),
    emeraldAccent: new THREE.MeshStandardMaterial({
      color: 0x10b981,
      emissive: 0x059669,
      emissiveIntensity: 0.65,
      roughness: 0.25,
    }),
    cedarMat: new THREE.MeshStandardMaterial({
      color: 0x7c4a2d,
      roughness: 0.75,
    }),
    terraceMat: new THREE.MeshStandardMaterial({
      color: 0x166534,
      roughness: 0.8,
    }),
    ringMat: new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.65,
      side: THREE.DoubleSide,
    }),
    ringGeo,
  };
}

function disposeUniqueGroupGeometries(
  group: THREE.Group,
  sharedRingGeo: THREE.BufferGeometry
) {
  group.traverse((obj) => {
    if (obj instanceof THREE.Mesh && obj.geometry && obj.geometry !== sharedRingGeo) {
      obj.geometry.dispose();
    }
  });
}

function unbindWebGL2VertexArray(gl: WebGLRenderingContext) {
  // Three.js WebGLBindingStates.reset() returns early when currentState === defaultState,
  // which can leave MapLibre's or Three's WebGL2 VAO bound across custom-layer boundaries.
  if (
    "bindVertexArray" in gl &&
    typeof (gl as WebGL2RenderingContext).bindVertexArray === "function"
  ) {
    (gl as WebGL2RenderingContext).bindVertexArray(null);
  }
}

/**
 * MapLibre GL v6 CustomLayerInterface rendered via Three.js sharing MapLibre's WebGL2 context.
 * Places procedural architectural silhouettes (`provenance: "procedural_3d"`) at verified WGS84 coordinates
 * when zoomed into city-scale (zoom >= 10.2).
 */
export function createThreeDigitalTwinLayer(
  getDestinations: () => DestinationRecord[],
  isEnabled: () => boolean,
  isNightMode: () => boolean
): maplibregl.CustomLayerInterface {
  let camera: THREE.PerspectiveCamera | null = null;
  let scene: THREE.Scene | null = null;
  let renderer: THREE.WebGLRenderer | null = null;
  let mapRef: maplibregl.Map | null = null;
  let assets: SharedTwinAssets | null = null;
  let anchors: AnchorEntry[] = [];
  let dirLight: THREE.DirectionalLight | null = null;
  let hemiLight: THREE.HemisphereLight | null = null;
  let lastBuiltSignature = "";
  let disposed = false;
  let shaderHealthFailed = false;
  let removeContextLostListener: (() => void) | null = null;

  const startTimeMs = typeof performance !== "undefined" ? performance.now() : Date.now();
  const baseMatrix = new THREE.Matrix4();
  const modelMatrix = new THREE.Matrix4();
  const rotXMatrix = new THREE.Matrix4().makeRotationX(Math.PI / 2);
  const scaleVec = new THREE.Vector3();

  function buildProceduralLandmark(
    dest: DestinationRecord,
    shared: SharedTwinAssets
  ): THREE.Group {
    const group = new THREE.Group();
    const {
      marbleMat,
      stoneMat,
      emeraldAccent,
      cedarMat,
      terraceMat,
      ringMat,
      ringGeo,
    } = shared;
    const type = dest.modelType ?? "urban_beacon";

    if (type === "shankaracharya_temple") {
      // Octagonal plinth + shikhara pyramid spire
      const base = new THREE.Mesh(new THREE.CylinderGeometry(18, 24, 14, 8), stoneMat);
      base.position.y = 7;
      const sanctum = new THREE.Mesh(new THREE.CylinderGeometry(10, 12, 18, 8), stoneMat);
      sanctum.position.y = 22;
      const spire = new THREE.Mesh(new THREE.ConeGeometry(10.5, 22, 8), stoneMat);
      spire.position.y = 42;
      group.add(base, sanctum, spire);
    } else if (type === "hazratbal_shrine") {
      // White marble plinth + central scalloped dome + slender minaret
      const hall = new THREE.Mesh(new THREE.BoxGeometry(58, 16, 44), marbleMat);
      hall.position.y = 8;
      const drum = new THREE.Mesh(new THREE.CylinderGeometry(14, 14, 8, 24), marbleMat);
      drum.position.y = 20;
      const dome = new THREE.Mesh(
        new THREE.SphereGeometry(14.5, 24, 16, 0, Math.PI * 2, 0, Math.PI * 0.62),
        marbleMat
      );
      dome.position.y = 24;
      const minaret = new THREE.Mesh(new THREE.CylinderGeometry(3.5, 5, 42, 12), marbleMat);
      minaret.position.set(26, 21, 18);
      const minTop = new THREE.Mesh(new THREE.ConeGeometry(4.2, 8, 12), emeraldAccent);
      minTop.position.set(26, 46, 18);
      group.add(hall, drum, dome, minaret, minTop);
    } else if (type === "pari_mahal") {
      // Stepped Mughal terrace arches
      for (let t = 0; t < 4; t++) {
        const w = 66 - t * 10;
        const step = new THREE.Mesh(new THREE.BoxGeometry(w, 7, 22), stoneMat);
        step.position.set(0, 3.5 + t * 7, -t * 14);
        group.add(step);
      }
      const pavilion = new THREE.Mesh(new THREE.BoxGeometry(24, 12, 18), stoneMat);
      pavilion.position.set(0, 34, -42);
      group.add(pavilion);
    } else if (type === "mughal_garden") {
      // 3 stepped garden terraces + shimmering central watercourse
      for (let t = 0; t < 3; t++) {
        const terrace = new THREE.Mesh(
          new THREE.BoxGeometry(72 - t * 8, 3, 28),
          terraceMat
        );
        terrace.position.set(0, 1.5 + t * 3.2, -t * 28);
        group.add(terrace);
      }
      const pavilion = new THREE.Mesh(new THREE.BoxGeometry(16, 12, 16), stoneMat);
      pavilion.position.set(0, 16, -56);
      group.add(pavilion);
    } else if (type === "clock_tower") {
      const base = new THREE.Mesh(new THREE.BoxGeometry(16, 14, 16), stoneMat);
      base.position.y = 7;
      const shaft = new THREE.Mesh(new THREE.BoxGeometry(10, 34, 10), marbleMat);
      shaft.position.y = 31;
      const crown = new THREE.Mesh(new THREE.ConeGeometry(9, 14, 4), emeraldAccent);
      crown.rotation.y = Math.PI / 4;
      crown.position.y = 55;
      group.add(base, shaft, crown);
    } else if (type === "houseboat_cluster") {
      for (let i = -1; i <= 1; i++) {
        const hull = new THREE.Mesh(new THREE.BoxGeometry(24, 4, 7), cedarMat);
        hull.position.set(i * 18, 2, (i % 2) * 14);
        const cabin = new THREE.Mesh(new THREE.BoxGeometry(16, 5, 5.5), stoneMat);
        cabin.position.set(i * 18, 6.5, (i % 2) * 14);
        group.add(hull, cabin);
      }
    } else if (type === "bridge_arch") {
      const deck = new THREE.Mesh(new THREE.BoxGeometry(68, 4, 14), cedarMat);
      deck.position.y = 8;
      const p1 = new THREE.Mesh(new THREE.BoxGeometry(8, 12, 16), stoneMat);
      p1.position.set(-20, 4, 0);
      const p2 = new THREE.Mesh(new THREE.BoxGeometry(8, 12, 16), stoneMat);
      p2.position.set(20, 4, 0);
      group.add(deck, p1, p2);
    } else {
      const spire = new THREE.Mesh(new THREE.CylinderGeometry(4, 9, 28, 6), emeraldAccent);
      spire.position.y = 14;
      group.add(spire);
    }

    // Subtle procedural telemetry ring at ground plane (shared material & geometry)
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.position.y = 0.6;
    group.add(ring);
    group.userData.beaconRing = ring;

    // Three.js custom layer coordinates use Y-up in local space; MapLibre Y is inverted later
    return group;
  }

  function rebuildAnchors(destinations: DestinationRecord[]) {
    if (!scene || !assets) return;
    for (const a of anchors) {
      scene.remove(a.group);
      disposeUniqueGroupGeometries(a.group, assets.ringGeo);
    }
    anchors = [];

    const twinItems = destinations.filter((d) => d.has3dTwin);
    for (const dest of twinItems) {
      const group = buildProceduralLandmark(dest, assets);
      scene.add(group);
      anchors.push({
        group,
        lng: dest.lng,
        lat: dest.lat,
        altitudeMeters: 0,
        beaconRing: group.userData.beaconRing as THREE.Mesh | undefined,
      });
    }
    lastBuiltSignature = twinItems.map((d) => d.id).join("|");
  }

  return {
    id: "geovista-three-landmarks",
    type: "custom",
    renderingMode: "3d",

    onAdd(map, gl) {
      disposed = false;
      shaderHealthFailed = false;
      mapRef = map;

      if (gl.isContextLost()) {
        return;
      }

      const canvas = map.getCanvas();
      const onContextLost = () => {
        shaderHealthFailed = true;
      };
      canvas.addEventListener("webglcontextlost", onContextLost, false);
      removeContextLostListener = () => {
        canvas.removeEventListener("webglcontextlost", onContextLost, false);
      };

      assets = createSharedTwinAssets();
      camera = new THREE.PerspectiveCamera();
      scene = new THREE.Scene();

      hemiLight = new THREE.HemisphereLight(0xdbeafe, 0x0f172a, 1.4);
      dirLight = new THREE.DirectionalLight(0xfffbeb, 2.0);
      dirLight.position.set(120, 260, 140);
      scene.add(hemiLight, dirLight);

      renderer = new THREE.WebGLRenderer({
        canvas,
        context: gl,
        antialias: true,
      });
      renderer.autoClear = false;
      renderer.debug.onShaderError = (
        errorGl,
        program,
        vertexShader,
        fragmentShader
      ) => {
        if (disposed || errorGl.isContextLost()) {
          shaderHealthFailed = true;
          return;
        }
        const programLog = (errorGl.getProgramInfoLog(program) || "").trim();
        const vertexLog = (errorGl.getShaderInfoLog(vertexShader) || "").trim();
        const fragmentLog = (errorGl.getShaderInfoLog(fragmentShader) || "").trim();
        // Empty shader/program info logs on a shared MapLibre WebGL2 context indicate a transient context or
        // VAO validation fault rather than a GLSL bug; disable custom 3D passes cleanly instead of spamming errors.
        if (!programLog && !vertexLog && !fragmentLog) {
          shaderHealthFailed = true;
          return;
        }
        console.error("THREE.WebGLProgram shader error:", {
          programLog,
          vertexLog,
          fragmentLog,
        });
      };

      unbindWebGL2VertexArray(gl);
      rebuildAnchors(getDestinations());
    },

    render(gl, options) {
      if (disposed || shaderHealthFailed || !renderer || !scene || !camera || !mapRef) {
        return;
      }
      if (gl.isContextLost()) return;
      if (!isEnabled()) return;
      if (mapRef.getZoom() < 10.2) return;

      const canvas = mapRef.getCanvas();
      if (!canvas || canvas.width === 0 || canvas.height === 0) return;

      const destinations = getDestinations();
      const sig = destinations
        .filter((d) => d.has3dTwin)
        .map((d) => d.id)
        .join("|");
      if (sig !== lastBuiltSignature) {
        rebuildAnchors(destinations);
      }
      if (anchors.length === 0) return;

      if (dirLight && hemiLight) {
        const night = isNightMode();
        dirLight.intensity = night ? 0.9 : 2.1;
        dirLight.color.setHex(night ? 0x60a5fa : 0xfffbeb);
        hemiLight.intensity = night ? 0.75 : 1.45;
      }

      const elapsed =
        ((typeof performance !== "undefined" ? performance.now() : Date.now()) -
          startTimeMs) *
        0.001;
      baseMatrix.fromArray(options.defaultProjectionData.mainMatrix);

      // Drain any stale GL error and unbind active VAO before handing GL state to Three.js
      for (let i = 0; i < 8 && gl.getError() !== gl.NO_ERROR; i++) {
        // intentionally bounded drain
      }
      unbindWebGL2VertexArray(gl);
      renderer.resetState();

      for (const item of anchors) {
        if (shaderHealthFailed || gl.isContextLost()) break;
        const terrainElev = mapRef.queryTerrainElevation([item.lng, item.lat]) ?? 0;
        const mc = maplibregl.MercatorCoordinate.fromLngLat(
          [item.lng, item.lat],
          terrainElev + item.altitudeMeters
        );
        const scale = mc.meterInMercatorCoordinateUnits();

        if (item.beaconRing) {
          const pulse = 1 + Math.sin(elapsed * 2.2) * 0.14;
          item.beaconRing.scale.set(pulse, 1, pulse);
        }

        // Convert Three.js Y-up local geometry to MapLibre Z-up Mercator space
        scaleVec.set(scale, -scale, scale);
        modelMatrix
          .makeTranslation(mc.x, mc.y, mc.z)
          .scale(scaleVec)
          .multiply(rotXMatrix);

        camera.projectionMatrix.copy(baseMatrix).multiply(modelMatrix);

        // Render only this anchor per projection matrix pass
        for (const other of anchors) {
          other.group.visible = other === item;
        }
        renderer.render(scene, camera);
      }

      for (const other of anchors) {
        other.group.visible = true;
      }
      unbindWebGL2VertexArray(gl);
    },

    onRemove() {
      disposed = true;
      removeContextLostListener?.();
      removeContextLostListener = null;

      if (scene && assets) {
        for (const a of anchors) {
          scene.remove(a.group);
          disposeUniqueGroupGeometries(a.group, assets.ringGeo);
        }
      }
      if (assets) {
        assets.marbleMat.dispose();
        assets.stoneMat.dispose();
        assets.emeraldAccent.dispose();
        assets.cedarMat.dispose();
        assets.terraceMat.dispose();
        assets.ringMat.dispose();
        assets.ringGeo.dispose();
        assets = null;
      }
      renderer?.dispose();
      anchors = [];
      scene = null;
      camera = null;
      renderer = null;
      dirLight = null;
      hemiLight = null;
      mapRef = null;
      lastBuiltSignature = "";
    },
  };
}
