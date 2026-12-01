"use client";

import { useMemo, useRef } from "react";
import { Canvas, useFrame } from "@react-three/fiber";
import { Float, Grid, OrbitControls, Stars } from "@react-three/drei";
import * as THREE from "three";
import { X, Mountain, Compass, Info } from "lucide-react";
import type { DestinationRecord, LiveWeatherIntelligence } from "@/lib/types/geo";
import { formatCoordinates } from "@/lib/utils";

const PARTICLE_POSITIONS = (() => {
  const arr = new Float32Array(260 * 3);
  let seed = 42;
  const nextRand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let i = 0; i < 260; i++) {
    arr[i * 3] = (nextRand() - 0.5) * 14;
    arr[i * 3 + 1] = nextRand() * 8;
    arr[i * 3 + 2] = (nextRand() - 0.5) * 14;
  }
  return arr;
})();

function ProceduralTerrainMesh({ destination }: { destination: DestinationRecord }) {
  const geo = useMemo(() => {
    const geometry = new THREE.PlaneGeometry(16, 16, 48, 48);
    geometry.rotateX(-Math.PI / 2);
    const pos = geometry.attributes.position;
    const isWater = destination.category === "lake" || destination.category === "river";
    const isHill =
      destination.category === "mountain" ||
      destination.slug.includes("shankaracharya") ||
      destination.slug.includes("pari-mahal") ||
      destination.slug.includes("hari-parbat") ||
      destination.slug.includes("gulmarg");

    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const dist = Math.sqrt(x * x + z * z);

      let y = 0;
      if (isWater) {
        // Basin rim rising into Zabarwan hills on one side
        y = Math.max(0, (dist - 3.5) * 0.25) + (x > 2 ? (x - 2) * 0.45 : 0);
      } else if (isHill) {
        y = Math.exp(-(dist * dist) / 14) * 2.2 + Math.sin(x * 0.8) * Math.cos(z * 0.7) * 0.35;
      } else {
        y = Math.sin(x * 0.5) * Math.cos(z * 0.5) * 0.28 + (x > 3 ? (x - 3) * 0.3 : 0);
      }
      pos.setY(i, y);
    }
    geometry.computeVertexNormals();
    return geometry;
  }, [destination]);

  const isWater = destination.category === "lake" || destination.category === "river";

  return (
    <group>
      <mesh geometry={geo} receiveShadow>
        <meshStandardMaterial
          color={isWater ? "#1e3a34" : "#22342c"}
          roughness={0.85}
          metalness={0.08}
        />
      </mesh>
      {isWater && (
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.18, 0]}>
          <circleGeometry args={[4.4, 48]} />
          <meshStandardMaterial
            color="#0ea5e9"
            transparent
            opacity={0.72}
            roughness={0.12}
            metalness={0.55}
          />
        </mesh>
      )}
    </group>
  );
}

function ProceduralArchitecture({ destination }: { destination: DestinationRecord }) {
  const pulseRef = useRef<THREE.Mesh>(null);
  useFrame(({ clock }) => {
    if (pulseRef.current) {
      const s = 1 + Math.sin(clock.getElapsedTime() * 2.5) * 0.12;
      pulseRef.current.scale.set(s, 1, s);
    }
  });

  const type = destination.modelType ?? "urban_beacon";
  const baseY =
    destination.category === "mountain" || destination.slug.includes("shankaracharya")
      ? 2.15
      : destination.slug.includes("pari-mahal")
        ? 1.65
        : 0.25;

  return (
    <group position={[0, baseY, 0]}>
      {type === "hazratbal_shrine" ? (
        <group>
          <mesh position={[0, 0.45, 0]}>
            <boxGeometry args={[2.6, 0.9, 2.0]} />
            <meshStandardMaterial color="#f8fafc" roughness={0.3} />
          </mesh>
          <mesh position={[0, 1.15, 0]}>
            <sphereGeometry args={[0.72, 24, 16, 0, Math.PI * 2, 0, Math.PI * 0.6]} />
            <meshStandardMaterial color="#f1f5f9" roughness={0.25} />
          </mesh>
          <mesh position={[1.25, 1.25, 0.8]}>
            <cylinderGeometry args={[0.14, 0.2, 2.4, 12]} />
            <meshStandardMaterial color="#f8fafc" roughness={0.3} />
          </mesh>
        </group>
      ) : type === "shankaracharya_temple" ? (
        <group>
          <mesh position={[0, 0.35, 0]}>
            <cylinderGeometry args={[1.1, 1.35, 0.7, 8]} />
            <meshStandardMaterial color="#d6b88e" roughness={0.65} />
          </mesh>
          <mesh position={[0, 1.1, 0]}>
            <cylinderGeometry args={[0.6, 0.72, 0.9, 8]} />
            <meshStandardMaterial color="#c9a574" roughness={0.6} />
          </mesh>
          <mesh position={[0, 2.05, 0]}>
            <coneGeometry args={[0.65, 1.15, 8]} />
            <meshStandardMaterial color="#d6b88e" roughness={0.55} />
          </mesh>
        </group>
      ) : type === "pari_mahal" || type === "mughal_garden" ? (
        <group>
          {[0, 1, 2, 3].map((step) => (
            <mesh key={step} position={[0, 0.2 + step * 0.28, -step * 0.7 + 0.9]}>
              <boxGeometry args={[3.2 - step * 0.45, 0.28, 0.9]} />
              <meshStandardMaterial
                color={type === "mughal_garden" ? "#15803d" : "#cba67a"}
                roughness={0.75}
              />
            </mesh>
          ))}
        </group>
      ) : type === "houseboat_cluster" ? (
        <group>
          {[-1.1, 0, 1.1].map((offset, idx) => (
            <Float key={idx} speed={1.5} floatIntensity={0.12}>
              <group position={[offset, 0.1, (idx % 2) * 0.7 - 0.3]}>
                <mesh>
                  <boxGeometry args={[0.7, 0.22, 2.1]} />
                  <meshStandardMaterial color="#78350f" roughness={0.7} />
                </mesh>
                <mesh position={[0, 0.24, 0]}>
                  <boxGeometry args={[0.52, 0.28, 1.35]} />
                  <meshStandardMaterial color="#e7d3b3" roughness={0.6} />
                </mesh>
              </group>
            </Float>
          ))}
        </group>
      ) : (
        <group>
          <mesh position={[0, 0.9, 0]}>
            <cylinderGeometry args={[0.25, 0.55, 1.8, 6]} />
            <meshStandardMaterial color="#38bdf8" emissive="#0284c7" emissiveIntensity={0.45} />
          </mesh>
        </group>
      )}

      <mesh ref={pulseRef} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.04, 0]}>
        <ringGeometry args={[1.65, 1.82, 48]} />
        <meshBasicMaterial color="#10b981" transparent opacity={0.8} side={THREE.DoubleSide} />
      </mesh>
    </group>
  );
}

function DioramaWeatherParticles({
  effect,
}: {
  effect: LiveWeatherIntelligence["atmosphereCue"]["effect"];
}) {
  const pointsRef = useRef<THREE.Points>(null);

  useFrame((_, delta) => {
    if (!pointsRef.current || (effect !== "rain" && effect !== "snow")) return;
    const attr = pointsRef.current.geometry.attributes.position as THREE.BufferAttribute;
    const speed = effect === "rain" ? 7.5 : 1.4;
    for (let i = 0; i < attr.count; i++) {
      let y = attr.getY(i) - delta * speed;
      if (y < 0) y = 8;
      attr.setY(i, y);
    }
    attr.needsUpdate = true;
  });

  if (effect !== "rain" && effect !== "snow") return null;

  return (
    <points ref={pointsRef}>
      <bufferGeometry>
        <bufferAttribute attach="attributes-position" args={[PARTICLE_POSITIONS, 3]} />
      </bufferGeometry>
      <pointsMaterial
        size={effect === "snow" ? 0.11 : 0.06}
        color={effect === "snow" ? "#f8fafc" : "#60a5fa"}
        transparent
        opacity={0.75}
      />
    </points>
  );
}

export function Landmark3DDioramaModal({
  destination,
  weather,
  isNight,
  onClose,
}: {
  destination: DestinationRecord;
  weather: LiveWeatherIntelligence | null;
  isNight: boolean;
  onClose: () => void;
}) {
  const cue = weather?.atmosphereCue.effect ?? "none";

  return (
    <div
      role="dialog"
      aria-label={`3D Twin Inspector for ${destination.name}`}
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#080C14]/80 p-4 backdrop-blur-md"
    >
      <div className="gv-glass-dense relative flex h-[min(82vh,680px)] w-full max-w-4xl flex-col overflow-hidden rounded-[14px]">
        <div className="flex items-center justify-between border-b border-white/[0.08] px-5 py-3">
          <div>
            <div className="flex items-center gap-2">
              <Mountain className="h-4 w-4 text-[#22D3EE]" />
              <h2 className="text-sm font-semibold text-white">
                {destination.name} — 3D Architectural Diorama
              </h2>
              <span className="rounded border border-[#FBBF24]/35 bg-[#FBBF24]/10 px-2 py-0.5 font-mono text-[10px] text-[#FBBF24]">
                PROCEDURAL 3D
              </span>
            </div>
            <p className="tabular-data mt-0.5 font-mono text-[11px] text-slate-400">
              {formatCoordinates(destination.lat, destination.lng)} · {destination.elevationMeters} m ASL ·{" "}
              {destination.coordinateSource}
            </p>
          </div>
          <button
            onClick={onClose}
            aria-label="Close 3D inspector"
            className="gv-focus rounded-[8px] border border-white/10 p-1.5 text-slate-300 transition hover:bg-white/[0.06] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="relative flex-1 bg-[#080C14]">
          <Canvas camera={{ position: [7.5, 5.5, 8.5], fov: 45 }}>
            <color attach="background" args={[isNight ? "#030712" : "#0b1628"]} />
            <fog attach="fog" args={[isNight ? "#030712" : "#0b1628", 11, 26]} />
            <ambientLight intensity={isNight ? 0.45 : 0.9} />
            <directionalLight
              position={[8, 12, 6]}
              intensity={isNight ? 0.8 : 1.9}
              color={isNight ? "#93c5fd" : "#fef3c7"}
            />
            {isNight && <Stars radius={40} depth={20} count={1200} factor={3} fade />}
            <ProceduralTerrainMesh destination={destination} />
            <ProceduralArchitecture destination={destination} />
            <DioramaWeatherParticles effect={cue} />
            <Grid
              args={[16, 16]}
              position={[0, -0.02, 0]}
              cellSize={1}
              cellColor="#1e293b"
              sectionSize={4}
              sectionColor="#334155"
              fadeDistance={22}
            />
            <OrbitControls enableDamping dampingFactor={0.07} maxPolarAngle={Math.PI / 2.15} />
          </Canvas>

          <div className="pointer-events-none absolute left-3 top-3 rounded-full border border-emerald-400/50 bg-slate-950/85 px-3 py-1 font-mono text-[11px] text-emerald-300 shadow-lg backdrop-blur-md">
            {destination.name} · {destination.elevationMeters} m ASL
          </div>

          <div className="pointer-events-none absolute bottom-3 left-3 right-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800/80 bg-slate-950/80 px-3.5 py-2 text-[11px] text-slate-300 backdrop-blur-md">
            <div className="flex items-center gap-2">
              <Info className="h-3.5 w-3.5 text-cyan-400" />
              <span>
                Visual massing is procedurally generated around verified coordinates &amp; elevation; live weather FX:{" "}
                <strong className="text-white">{cue.toUpperCase()}</strong>.
              </span>
            </div>
            <div className="flex items-center gap-1.5 font-mono text-[10px] text-slate-400">
              <Compass className="h-3 w-3 text-emerald-400" />
              Drag to orbit · Scroll to zoom
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
