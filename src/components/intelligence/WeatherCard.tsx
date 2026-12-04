"use client";

import {
  CloudSun,
  CloudRain,
  CloudSnow,
  CloudFog,
  Sun,
  Cloud,
  Wind,
  Droplets,
  Eye,
  Umbrella,
  Sunrise,
  Sunset,
} from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import type { LiveWeatherIntelligence } from "@/lib/types/geo";
import { DataFreshness } from "@/components/ui/DataFreshness";

interface WeatherCardProps {
  weather: LiveWeatherIntelligence;
  tempUnit: "C" | "F";
  mounted: boolean;
}

function formatTemp(c: number | null, unit: "C" | "F"): string {
  if (c === null || !Number.isFinite(c)) return "--";
  if (unit === "F") return `${Math.round((c * 9) / 5 + 32)}°F`;
  return `${Math.round(c * 10) / 10}°C`;
}

function formatShortTemp(c: number, unit: "C" | "F"): string {
  if (unit === "F") return `${Math.round((c * 9) / 5 + 32)}°`;
  return `${Math.round(c)}°`;
}

function ConditionIcon({ code, className = "h-7 w-7" }: { code: number; className?: string }) {
  if ([71, 73, 75, 77, 85, 86].includes(code)) {
    return <CloudSnow className={`${className} text-[#38BDF8]`} strokeWidth={1.6} />;
  }
  if ([51, 53, 55, 61, 63, 65, 80, 81, 82, 95].includes(code)) {
    return <CloudRain className={`${className} text-[#22D3EE]`} strokeWidth={1.6} />;
  }
  if ([45, 48].includes(code)) {
    return <CloudFog className={`${className} text-slate-300`} strokeWidth={1.6} />;
  }
  if ([2, 3].includes(code)) {
    return <Cloud className={`${className} text-slate-300`} strokeWidth={1.6} />;
  }
  return <Sun className={`${className} text-[#FBBF24]`} strokeWidth={1.6} />;
}

export function WeatherCard({ weather, tempUnit, mounted }: WeatherCardProps) {
  const rainProb = weather.hourly[0]?.precipitationProbability;
  const reducedMotion = useReducedMotion();

  return (
    <motion.section
      initial={reducedMotion ? false : { opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: reducedMotion ? 0 : 0.22, ease: [0.22, 1, 0.36, 1] }}
      className="rounded-[10px] border border-white/[0.08] bg-[#0B1220]/80 p-3 transition-colors hover:border-cyan-400/25"
    >
      <div className="mb-2.5 flex items-center justify-between">
        <span className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-slate-300">
          <CloudSun className="h-3.5 w-3.5 text-[#22D3EE]" strokeWidth={1.75} />
          Weather Intelligence
        </span>
        <DataFreshness
          status={weather.freshness}
          timestamp={mounted ? weather.fetchedAt : null}
          source={weather.provider}
          compact
        />
      </div>

      {Number.isFinite(weather.current.temperatureC) ? (
        <>
          {/* Hero Current Telemetry */}
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="flex h-11 w-11 items-center justify-center rounded-[10px] border border-white/[0.08] bg-[#111827]/90">
                <ConditionIcon code={weather.current.weatherCode} />
              </div>
              <div>
                <div className="tabular-data text-2xl font-semibold tracking-tight text-white">
                  {formatTemp(weather.current.temperatureC, tempUnit)}
                </div>
                <div className="text-[11px] text-[#22D3EE]">
                  {weather.current.conditionLabel}
                </div>
                <div className="tabular-data text-[10px] text-slate-400">
                  Feels like {formatTemp(weather.current.feelsLikeC, tempUnit)}
                </div>
              </div>
            </div>

            <div className="tabular-data text-right font-mono text-[10px] text-slate-400">
              <div>Cloud {weather.current.cloudCoverPercent}%</div>
              <div>Rain {weather.current.rainMm} mm</div>
              <div>Snow {weather.current.snowfallCm} cm</div>
            </div>
          </div>

          {/* 4-Column Metric Grid */}
          <div className="mt-3 grid grid-cols-2 gap-1.5 text-[11px] sm:grid-cols-4">
            <div className="rounded-[8px] border border-white/[0.06] bg-[#111827]/75 px-2 py-1.5 transition-colors hover:border-cyan-400/30 hover:bg-[#162131]/85">
              <div className="flex items-center gap-1 text-[9px] text-slate-400">
                <Droplets className="h-2.5 w-2.5 text-[#38BDF8]" /> Humidity
              </div>
              <div className="tabular-data mt-0.5 font-medium text-slate-100">
                {weather.current.humidityPercent ?? "--"}%
              </div>
            </div>

            <div className="rounded-[8px] border border-white/[0.06] bg-[#111827]/75 px-2 py-1.5 transition-colors hover:border-cyan-400/30 hover:bg-[#162131]/85">
              <div className="flex items-center gap-1 text-[9px] text-slate-400">
                <Wind className="h-2.5 w-2.5 text-[#22D3EE]" /> Wind
              </div>
              <div className="tabular-data mt-0.5 font-medium text-slate-100">
                {weather.current.windSpeedKmh} km/h
              </div>
            </div>

            <div className="rounded-[8px] border border-white/[0.06] bg-[#111827]/75 px-2 py-1.5 transition-colors hover:border-cyan-400/30 hover:bg-[#162131]/85">
              <div className="flex items-center gap-1 text-[9px] text-slate-400">
                <Eye className="h-2.5 w-2.5 text-[#34D399]" /> Visibility
              </div>
              <div className="tabular-data mt-0.5 font-medium text-slate-100">
                {weather.current.visibilityMeters !== null
                  ? `${(weather.current.visibilityMeters / 1000).toFixed(1)} km`
                  : "N/A"}
              </div>
            </div>

            <div className="rounded-[8px] border border-white/[0.06] bg-[#111827]/75 px-2 py-1.5 transition-colors hover:border-cyan-400/30 hover:bg-[#162131]/85">
              <div className="flex items-center gap-1 text-[9px] text-slate-400">
                <Umbrella className="h-2.5 w-2.5 text-[#FBBF24]" /> Rain Prob
              </div>
              <div className="tabular-data mt-0.5 font-medium text-slate-100">
                {rainProb !== null && rainProb !== undefined ? `${rainProb}%` : "N/A"}
              </div>
            </div>
          </div>

          {/* Sunrise & Sunset */}
          {(weather.sunrise || weather.sunset) && (
            <div className="tabular-data mt-2.5 flex items-center justify-between rounded-[8px] border border-white/[0.05] bg-[#111827]/50 px-2.5 py-1.5 text-[10px] text-slate-300">
              <span className="flex items-center gap-1.5">
                <Sunrise className="h-3 w-3 text-[#FBBF24]" />
                <span>Sunrise {weather.sunrise?.slice(11, 16) || "--:--"}</span>
              </span>
              <span className="flex items-center gap-1.5">
                <Sunset className="h-3 w-3 text-orange-400" />
                <span>Sunset {weather.sunset?.slice(11, 16) || "--:--"}</span>
              </span>
            </div>
          )}

          {/* Hourly Forecast */}
          {weather.hourly.length > 0 && (
            <div className="mt-2.5">
              <div className="mb-1 text-[10px] font-medium text-slate-400">Hourly Forecast</div>
              <div className="gv-scroll flex gap-1.5 overflow-x-auto pb-1">
                {weather.hourly.slice(0, 10).map((h) => (
                  <div
                    key={h.time}
                    className="tabular-data flex shrink-0 flex-col items-center rounded-[8px] border border-white/[0.06] bg-[#111827]/80 px-2 py-1.5 text-center font-mono text-[10px]"
                  >
                    <span className="text-slate-400">{h.time.slice(11, 16)}</span>
                    <ConditionIcon code={h.weatherCode} className="my-1 h-3.5 w-3.5" />
                    <span className="font-semibold text-white">
                      {formatShortTemp(h.temperatureC, tempUnit)}
                    </span>
                    {h.precipitationProbability !== null && (
                      <span className="text-[9px] text-[#38BDF8]">
                        {h.precipitationProbability}%
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Multi-Day Forecast */}
          {weather.daily.length > 0 && (
            <div className="mt-2.5 space-y-1 border-t border-white/[0.07] pt-2">
              <div className="text-[10px] font-medium text-slate-400">Multi-Day Outlook</div>
              {weather.daily.slice(0, 5).map((d) => (
                <div
                  key={d.date}
                  className="tabular-data flex items-center justify-between text-[11px] text-slate-300"
                >
                  <span className="font-mono text-[10px] text-slate-400">{d.date}</span>
                  <div className="flex items-center gap-2">
                    <ConditionIcon code={d.weatherCode} className="h-3.5 w-3.5" />
                    <span className="w-20 text-right font-mono text-[10px]">
                      <span className="text-slate-400">{formatShortTemp(d.tempMinC, tempUnit)}</span>
                      {" / "}
                      <span className="font-semibold text-white">
                        {formatShortTemp(d.tempMaxC, tempUnit)}
                      </span>
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Measured Weather Alerts */}
          {weather.alerts.length > 0 && (
            <div className="mt-2.5 space-y-1.5">
              {weather.alerts.map((a) => (
                <div
                  key={a.id}
                  className="rounded-[8px] border border-[#FBBF24]/35 bg-[#FBBF24]/10 p-2 text-[10px] text-amber-100"
                >
                  <div className="font-semibold text-[#FBBF24]">{a.title}</div>
                  <div className="mt-0.5 text-amber-100/85">{a.description}</div>
                </div>
              ))}
            </div>
          )}

          <div className="mt-2 truncate text-[10px] text-slate-500">
            Source: {weather.provider}
          </div>
        </>
      ) : weather.freshness === "cached" ? (
        <div className="space-y-2 motion-safe:animate-pulse" role="status" aria-label="Syncing live weather telemetry">
          <div className="h-12 rounded-[8px] bg-white/[0.06]" />
          <div className="grid grid-cols-4 gap-1.5">
            <div className="h-10 rounded-[8px] bg-white/[0.05]" />
            <div className="h-10 rounded-[8px] bg-white/[0.05]" />
            <div className="h-10 rounded-[8px] bg-white/[0.05]" />
            <div className="h-10 rounded-[8px] bg-white/[0.05]" />
          </div>
        </div>
      ) : (
        <div className="rounded-[8px] border border-white/[0.06] bg-[#111827]/70 p-2.5 text-[11px] text-slate-300">
          Open-Meteo telemetry temporarily unreachable. GeoVista never displays fabricated weather
          readings.
        </div>
      )}
    </motion.section>
  );
}
