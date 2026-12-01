"use client";

import { useEffect, useRef } from "react";
import type { LiveWeatherIntelligence, WeatherSimulationCondition } from "@/lib/types/geo";

interface Props {
  enabled: boolean;
  rainfallEnabled: boolean;
  weatherSimulation: WeatherSimulationCondition;
  cue: LiveWeatherIntelligence["atmosphereCue"];
}

export function WeatherAtmosphereCanvas({
  enabled,
  rainfallEnabled,
  weatherSimulation,
  cue,
}: Props) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const effectiveEffect: LiveWeatherIntelligence["atmosphereCue"]["effect"] =
    weatherSimulation !== "off"
      ? weatherSimulation === "clear"
        ? "none"
        : weatherSimulation
      : cue.effect;

  const effectiveIntensity = weatherSimulation !== "off" ? 0.72 : cue.intensity;
  const isPrecip = effectiveEffect === "rain" || effectiveEffect === "snow";
  const shouldRun =
    (enabled || weatherSimulation !== "off") &&
    effectiveEffect !== "none" &&
    effectiveEffect !== "overcast" &&
    (!isPrecip || rainfallEnabled || weatherSimulation !== "off");

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !shouldRun) return;

    const prefersReduced =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (prefersReduced) return;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    let animId = 0;
    const resize = () => {
      canvas.width = window.innerWidth;
      canvas.height = window.innerHeight;
    };
    resize();
    window.addEventListener("resize", resize);

    const count =
      effectiveEffect === "rain"
        ? Math.round(110 * Math.max(0.4, effectiveIntensity))
        : effectiveEffect === "snow"
          ? Math.round(85 * Math.max(0.4, effectiveIntensity))
          : 14;

    const particles = Array.from({ length: count }, () => ({
      x: Math.random() * canvas.width,
      y: Math.random() * canvas.height,
      speedY:
        effectiveEffect === "rain"
          ? 12 + Math.random() * 9
          : effectiveEffect === "snow"
            ? 1.1 + Math.random() * 1.5
            : 0.2,
      speedX:
        effectiveEffect === "rain"
          ? -1.6
          : effectiveEffect === "snow"
            ? (Math.random() - 0.5) * 0.7
            : 0.35,
      size:
        effectiveEffect === "rain"
          ? 12 + Math.random() * 9
          : effectiveEffect === "snow"
            ? 1.6 + Math.random() * 2.2
            : 140 + Math.random() * 170,
      alpha:
        effectiveEffect === "fog"
          ? 0.035 + Math.random() * 0.045
          : 0.3 + Math.random() * 0.35,
    }));

    const tick = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);

      for (const p of particles) {
        p.x += p.speedX;
        p.y += p.speedY;

        if (p.y > canvas.height + 20) {
          p.y = -20;
          p.x = Math.random() * canvas.width;
        }
        if (p.x > canvas.width + 200) p.x = -200;
        if (p.x < -200) p.x = canvas.width + 200;

        if (effectiveEffect === "rain") {
          ctx.strokeStyle = `rgba(147, 197, 253, ${p.alpha})`;
          ctx.lineWidth = 1.05;
          ctx.beginPath();
          ctx.moveTo(p.x, p.y);
          ctx.lineTo(p.x - 2, p.y + p.size);
          ctx.stroke();
        } else if (effectiveEffect === "snow") {
          ctx.fillStyle = `rgba(241, 245, 249, ${p.alpha})`;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
          ctx.fill();
        } else if (effectiveEffect === "fog") {
          const grad = ctx.createRadialGradient(p.x, p.y, 10, p.x, p.y, p.size);
          grad.addColorStop(0, `rgba(203, 213, 225, ${p.alpha})`);
          grad.addColorStop(1, "rgba(203, 213, 225, 0)");
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      animId = requestAnimationFrame(tick);
    };

    animId = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(animId);
      window.removeEventListener("resize", resize);
    };
  }, [shouldRun, effectiveEffect, effectiveIntensity]);

  if (!shouldRun) {
    return null;
  }

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-10"
    />
  );
}
