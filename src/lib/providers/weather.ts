import { cacheManager } from "@/lib/cache/cache-manager";
import { getServerEnv } from "@/lib/config/env";
import { getDb } from "@/lib/db/database";
import type {
  LiveWeatherIntelligence,
  WeatherAlert,
  WeatherDailyPoint,
  WeatherHourlyPoint,
} from "@/lib/types/geo";

const WMO_LABELS: Record<number, string> = {
  0: "Clear sky",
  1: "Mainly clear",
  2: "Partly cloudy",
  3: "Overcast",
  45: "Fog",
  48: "Depositing rime fog",
  51: "Light drizzle",
  53: "Moderate drizzle",
  55: "Dense drizzle",
  56: "Light freezing drizzle",
  57: "Dense freezing drizzle",
  61: "Slight rain",
  63: "Moderate rain",
  65: "Heavy rain",
  66: "Light freezing rain",
  67: "Heavy freezing rain",
  71: "Slight snowfall",
  73: "Moderate snowfall",
  75: "Heavy snowfall",
  77: "Snow grains",
  80: "Slight rain showers",
  81: "Moderate rain showers",
  82: "Violent rain showers",
  85: "Slight snow showers",
  86: "Heavy snow showers",
  95: "Thunderstorm",
  96: "Thunderstorm with slight hail",
  99: "Thunderstorm with heavy hail",
};

export function decodeWmoCode(code: number): string {
  return WMO_LABELS[code] ?? `Weather code ${code}`;
}

function deriveAtmosphereCue(params: {
  weatherCode: number;
  rainMm: number;
  snowfallCm: number;
  cloudCover: number;
  visibilityMeters: number | null;
}): LiveWeatherIntelligence["atmosphereCue"] {
  const { weatherCode, rainMm, snowfallCm, cloudCover, visibilityMeters } = params;
  if (snowfallCm > 0 || [71, 73, 75, 77, 85, 86].includes(weatherCode)) {
    const intensity = Math.min(1, Math.max(0.35, snowfallCm / 2.5));
    return {
      effect: "snow",
      intensity,
      note: "3D snowfall simulation driven by live precipitation/WMO snow telemetry.",
    };
  }
  if (rainMm > 0 || [51, 53, 55, 56, 57, 61, 63, 65, 66, 67, 80, 81, 82, 95, 96, 99].includes(weatherCode)) {
    const intensity = Math.min(1, Math.max(0.3, rainMm / 5));
    return {
      effect: "rain",
      intensity,
      note: "3D rainfall particle system driven by live Open-Meteo rain measurement.",
    };
  }
  if ([45, 48].includes(weatherCode) || (visibilityMeters !== null && visibilityMeters < 1500)) {
    return {
      effect: "fog",
      intensity: 0.7,
      note: "Valley mist/fog atmospheric blend matching reduced visibility telemetry.",
    };
  }
  if (cloudCover >= 65) {
    return {
      effect: "overcast",
      intensity: cloudCover / 100,
      note: "Cloudy sky shading driven by live cloud cover percentage.",
    };
  }
  return {
    effect: "none",
    intensity: 0,
    note: "Clear atmospheric rendering aligned with live conditions.",
  };
}

function deriveMeasuredAlerts(
  tempC: number,
  windKmh: number,
  rainMm: number,
  snowCm: number,
  visibilityMeters: number | null,
  observedAt: string
): WeatherAlert[] {
  const alerts: WeatherAlert[] = [];
  const validUntil = new Date(Date.now() + 6 * 3600 * 1000).toISOString();

  if (snowCm >= 1.0) {
    alerts.push({
      id: "alert-measured-snow",
      title: "Active Snowfall Advisory",
      severity: snowCm >= 5 ? "warning" : "advisory",
      description: `Measured snowfall rate (${snowCm.toFixed(1)} cm/hr). High-elevation corridors (Zabarwan / Gulmarg / passes) may become slippery.`,
      source: "Threshold Advisory (Open-Meteo Live Telemetry)",
      validFrom: observedAt,
      validUntil,
    });
  }
  if (rainMm >= 5.0) {
    alerts.push({
      id: "alert-measured-rain",
      title: "Heavy Precipitation Notice",
      severity: "watch",
      description: `Measured rainfall ${rainMm.toFixed(1)} mm. Expect reduced visibility along lakeside and mountain roads.`,
      source: "Threshold Advisory (Open-Meteo Live Telemetry)",
      validFrom: observedAt,
      validUntil,
    });
  }
  if (windKmh >= 40) {
    alerts.push({
      id: "alert-measured-wind",
      title: "Strong Wind Advisory",
      severity: "advisory",
      description: `Sustained wind at ${Math.round(windKmh)} km/h — check lake Shikara operating safety locally.`,
      source: "Threshold Advisory (Open-Meteo Live Telemetry)",
      validFrom: observedAt,
      validUntil,
    });
  }
  if (tempC <= 0) {
    alerts.push({
      id: "alert-measured-frost",
      title: "Sub-Zero Frost / Black Ice Caution",
      severity: "advisory",
      description: `Air temperature at ${tempC.toFixed(1)}°C. Bridges over Jhelum and shaded foothills may have frost.`,
      source: "Threshold Advisory (Open-Meteo Live Telemetry)",
      validFrom: observedAt,
      validUntil,
    });
  }
  if (visibilityMeters !== null && visibilityMeters < 1000) {
    alerts.push({
      id: "alert-measured-fog",
      title: "Dense Fog Low-Visibility Alert",
      severity: "watch",
      description: `Measured visibility ${Math.round(visibilityMeters)} m. Exercise caution on Boulevard & NH-44.`,
      source: "Threshold Advisory (Open-Meteo Live Telemetry)",
      validFrom: observedAt,
      validUntil,
    });
  }
  return alerts;
}

async function fetchOpenMeteo(lat: number, lng: number, citySlug: string): Promise<LiveWeatherIntelligence> {
  const url = new URL("https://api.open-meteo.com/v1/forecast");
  url.searchParams.set("latitude", lat.toFixed(4));
  url.searchParams.set("longitude", lng.toFixed(4));
  url.searchParams.set(
    "current",
    [
      "temperature_2m",
      "relative_humidity_2m",
      "apparent_temperature",
      "is_day",
      "precipitation",
      "rain",
      "snowfall",
      "weather_code",
      "cloud_cover",
      "wind_speed_10m",
      "wind_direction_10m",
    ].join(",")
  );
  url.searchParams.set(
    "hourly",
    [
      "temperature_2m",
      "precipitation_probability",
      "precipitation",
      "snowfall",
      "snow_depth",
      "visibility",
      "weather_code",
      "wind_speed_10m",
    ].join(",")
  );
  url.searchParams.set(
    "daily",
    [
      "weather_code",
      "temperature_2m_max",
      "temperature_2m_min",
      "sunrise",
      "sunset",
      "precipitation_sum",
      "snowfall_sum",
    ].join(",")
  );
  url.searchParams.set("timezone", "auto");
  url.searchParams.set("forecast_days", "5");

  let res = await fetch(url.toString(), {
    signal: AbortSignal.timeout(4500),
    headers: { Accept: "application/json" },
  });

  if (!res.ok && res.status >= 500) {
    await new Promise((r) => setTimeout(r, 300));
    res = await fetch(url.toString(), {
      signal: AbortSignal.timeout(4500),
      headers: { Accept: "application/json" },
    });
  }

  if (!res.ok) {
    throw new Error(`Open-Meteo returned HTTP ${res.status}`);
  }

  const raw = (await res.json()) as {
    elevation?: number;
    timezone?: string;
    current: {
      time: string;
      temperature_2m: number;
      relative_humidity_2m: number;
      apparent_temperature: number;
      is_day: number;
      precipitation: number;
      rain: number;
      snowfall: number;
      weather_code: number;
      cloud_cover: number;
      wind_speed_10m: number;
      wind_direction_10m: number;
    };
    hourly: {
      time: string[];
      temperature_2m: number[];
      precipitation_probability?: Array<number | null>;
      precipitation: number[];
      snowfall: number[];
      snow_depth?: Array<number | null>;
      visibility?: Array<number | null>;
      weather_code: number[];
      wind_speed_10m: number[];
    };
    daily: {
      time: string[];
      weather_code: number[];
      temperature_2m_max: number[];
      temperature_2m_min: number[];
      sunrise: string[];
      sunset: string[];
      precipitation_sum: number[];
      snowfall_sum: number[];
    };
  };

  // Match closest current hour index for visibility & snow_depth
  const currentHourPrefix = raw.current.time.slice(0, 13);
  let hourIdx = raw.hourly.time.findIndex((t) => t.startsWith(currentHourPrefix));
  if (hourIdx < 0) hourIdx = 0;

  const visibilityMeters = raw.hourly.visibility?.[hourIdx] ?? null;
  const snowDepthMeters = raw.hourly.snow_depth?.[hourIdx] ?? null;

  const hourly: WeatherHourlyPoint[] = raw.hourly.time
    .slice(hourIdx, hourIdx + 24)
    .map((time, offset) => {
      const i = hourIdx + offset;
      return {
        time,
        temperatureC: raw.hourly.temperature_2m[i] ?? 0,
        precipitationMm: raw.hourly.precipitation[i] ?? 0,
        precipitationProbability: raw.hourly.precipitation_probability?.[i] ?? null,
        weatherCode: raw.hourly.weather_code[i] ?? 0,
        windSpeedKmh: raw.hourly.wind_speed_10m[i] ?? 0,
        snowfallCm: raw.hourly.snowfall[i] ?? 0,
      };
    });

  const daily: WeatherDailyPoint[] = raw.daily.time.map((date, i) => ({
    date,
    tempMaxC: raw.daily.temperature_2m_max[i] ?? 0,
    tempMinC: raw.daily.temperature_2m_min[i] ?? 0,
    weatherCode: raw.daily.weather_code[i] ?? 0,
    precipitationSumMm: raw.daily.precipitation_sum[i] ?? 0,
    snowfallSumCm: raw.daily.snowfall_sum[i] ?? 0,
    sunrise: raw.daily.sunrise[i] ?? "",
    sunset: raw.daily.sunset[i] ?? "",
  }));

  const alerts = deriveMeasuredAlerts(
    raw.current.temperature_2m,
    raw.current.wind_speed_10m,
    raw.current.rain,
    raw.current.snowfall,
    visibilityMeters,
    raw.current.time
  );

  const env = getServerEnv();
  // Optional OpenWeather enrichment if configured
  if (env.openweatherApiKey) {
    try {
      const owUrl = `https://api.openweathermap.org/data/2.5/weather?lat=${lat}&lon=${lng}&appid=${encodeURIComponent(env.openweatherApiKey)}&units=metric`;
      const owRes = await fetch(owUrl, { signal: AbortSignal.timeout(4000) });
      if (owRes.ok) {
        cacheManager.recordSuccess("openweather");
      } else {
        cacheManager.recordError("openweather", new Error(`HTTP ${owRes.status}`));
      }
    } catch (err) {
      cacheManager.recordError("openweather", err);
    }
  }

  return {
    citySlug,
    coordinates: { lat, lng },
    elevationMeters: Math.round(raw.elevation ?? 0),
    timezone: raw.timezone ?? "UTC",
    provider: "Open-Meteo Meteorological API",
    freshness: "live",
    observedAt: raw.current.time,
    fetchedAt: new Date().toISOString(),
    cacheTtlSeconds: cacheManager.getRefreshInterval("open-meteo", 300),
    current: {
      temperatureC: raw.current.temperature_2m,
      feelsLikeC: raw.current.apparent_temperature,
      humidityPercent: raw.current.relative_humidity_2m,
      windSpeedKmh: raw.current.wind_speed_10m,
      windDirectionDeg: raw.current.wind_direction_10m,
      cloudCoverPercent: raw.current.cloud_cover,
      visibilityMeters,
      precipitationMm: raw.current.precipitation,
      rainMm: raw.current.rain,
      snowfallCm: raw.current.snowfall,
      snowDepthMeters,
      weatherCode: raw.current.weather_code,
      conditionLabel: decodeWmoCode(raw.current.weather_code),
      isDay: raw.current.is_day === 1,
    },
    sunrise: daily[0]?.sunrise ?? null,
    sunset: daily[0]?.sunset ?? null,
    hourly,
    daily,
    alerts,
    atmosphereCue: deriveAtmosphereCue({
      weatherCode: raw.current.weather_code,
      rainMm: raw.current.rain,
      snowfallCm: raw.current.snowfall,
      cloudCover: raw.current.cloud_cover,
      visibilityMeters,
    }),
  };
}

async function fetchMetNorwayFallback(
  lat: number,
  lng: number,
  citySlug: string
): Promise<LiveWeatherIntelligence> {
  const url = `https://api.met.no/weatherapi/locationforecast/2.0/compact?lat=${lat.toFixed(4)}&lon=${lng.toFixed(4)}`;
  const res = await fetch(url, {
    signal: AbortSignal.timeout(7000),
    headers: {
      "User-Agent": "GeoVista-AI-Digital-Twin/1.0 (https://geovista.ai)",
      Accept: "application/json",
    },
  });
  if (!res.ok) {
    throw new Error(`MET Norway returned HTTP ${res.status}`);
  }
  const json = (await res.json()) as {
    geometry?: { coordinates?: number[] };
    properties?: {
      timeseries?: Array<{
        time: string;
        data: {
          instant: {
            details: {
              air_temperature?: number;
              relative_humidity?: number;
              wind_speed?: number;
              wind_from_direction?: number;
              cloud_area_fraction?: number;
            };
          };
          next_1_hours?: {
            summary?: { symbol_code?: string };
            details?: { precipitation_amount?: number };
          };
        };
      }>;
    };
  };

  const series = json.properties?.timeseries ?? [];
  const first = series[0];
  if (!first) {
    throw new Error("MET Norway returned empty timeseries");
  }
  const d = first.data.instant.details;
  const temp = d.air_temperature ?? 0;
  const windKmh = Math.round((d.wind_speed ?? 0) * 3.6 * 10) / 10;
  const precip = first.data.next_1_hours?.details?.precipitation_amount ?? 0;
  const symbol = first.data.next_1_hours?.summary?.symbol_code ?? "cloudy";
  const isSnow = symbol.includes("snow");
  const isRain = !isSnow && (symbol.includes("rain") || symbol.includes("sleet"));
  const wmoCode = isSnow ? 71 : isRain ? 61 : symbol.includes("fog") ? 45 : (d.cloud_area_fraction ?? 0) > 70 ? 3 : 1;

  return {
    citySlug,
    coordinates: { lat, lng },
    elevationMeters: Math.round(json.geometry?.coordinates?.[2] ?? 0),
    timezone: getDb().getHierarchyNodeBySlug(citySlug)?.timezone ?? "UTC",
    provider: "MET Norway Locationforecast 2.0 (Free Fallback)",
    freshness: "live",
    observedAt: first.time,
    fetchedAt: new Date().toISOString(),
    cacheTtlSeconds: 300,
    current: {
      temperatureC: temp,
      feelsLikeC: temp,
      humidityPercent: d.relative_humidity ?? 0,
      windSpeedKmh: windKmh,
      windDirectionDeg: d.wind_from_direction ?? 0,
      cloudCoverPercent: d.cloud_area_fraction ?? 0,
      visibilityMeters: null,
      precipitationMm: precip,
      rainMm: isRain ? precip : 0,
      snowfallCm: isSnow ? precip : 0,
      snowDepthMeters: null,
      weatherCode: wmoCode,
      conditionLabel: symbol.replaceAll("_", " "),
      isDay: !symbol.includes("night"),
    },
    sunrise: null,
    sunset: null,
    hourly: series.slice(0, 12).map((pt) => ({
      time: pt.time,
      temperatureC: pt.data.instant.details.air_temperature ?? 0,
      precipitationMm: pt.data.next_1_hours?.details?.precipitation_amount ?? 0,
      precipitationProbability: null,
      weatherCode: wmoCode,
      windSpeedKmh: Math.round((pt.data.instant.details.wind_speed ?? 0) * 3.6 * 10) / 10,
      snowfallCm: 0,
    })),
    daily: [],
    alerts: deriveMeasuredAlerts(temp, windKmh, isRain ? precip : 0, isSnow ? precip : 0, null, first.time),
    atmosphereCue: deriveAtmosphereCue({
      weatherCode: wmoCode,
      rainMm: isRain ? precip : 0,
      snowfallCm: isSnow ? precip : 0,
      cloudCover: d.cloud_area_fraction ?? 0,
      visibilityMeters: null,
    }),
  };
}

export async function getLiveWeather(params: {
  lat: number;
  lng: number;
  citySlug?: string;
  forceRefresh?: boolean;
}): Promise<LiveWeatherIntelligence> {
  const { lat, lng, citySlug = "custom", forceRefresh = false } = params;
  const dbCfg = getDb()
    .getProviderConfigs()
    .find((p) => p.id === "open-meteo");
  const ttl = dbCfg?.refreshIntervalSec ?? 300;
  const cacheKey = `weather:${citySlug}:${lat.toFixed(2)}:${lng.toFixed(2)}`;

  try {
    const result = await cacheManager.getOrFetch({
      key: cacheKey,
      providerId: "open-meteo",
      ttlSeconds: ttl,
      forceRefresh,
      fetcher: async () => {
        try {
          return await fetchOpenMeteo(lat, lng, citySlug);
        } catch (openMeteoErr) {
          cacheManager.recordError("open-meteo", openMeteoErr);
          return await fetchMetNorwayFallback(lat, lng, citySlug);
        }
      },
    });
    return {
      ...result.data,
      freshness: result.freshness,
      fetchedAt: result.fetchedAt,
      cacheTtlSeconds: ttl,
    };
  } catch (err) {
    const node = getDb().getHierarchyNodeBySlug(citySlug);
    const nowIso = new Date().toISOString();
    return {
      citySlug,
      coordinates: { lat, lng },
      elevationMeters: node?.elevationMeters ?? 0,
      timezone: node?.timezone ?? "UTC",
      provider: "Open-Meteo / MET Norway (Unreachable)",
      freshness: "unavailable",
      observedAt: nowIso,
      fetchedAt: nowIso,
      cacheTtlSeconds: ttl,
      current: {
        temperatureC: null,
        feelsLikeC: null,
        humidityPercent: null,
        windSpeedKmh: 0,
        windDirectionDeg: 0,
        cloudCoverPercent: 0,
        visibilityMeters: null,
        precipitationMm: 0,
        rainMm: 0,
        snowfallCm: 0,
        snowDepthMeters: null,
        weatherCode: -1,
        conditionLabel: "Live weather unavailable (upstream unreachable)",
        isDay: true,
      },
      sunrise: null,
      sunset: null,
      hourly: [],
      daily: [],
      alerts: [
        {
          id: "weather-unavailable",
          title: "Weather Feed Temporarily Unavailable",
          severity: "advisory",
          description:
            err instanceof Error
              ? `Could not retrieve live weather (${err.message}). GeoVista does not fabricate weather readings.`
              : "Could not retrieve live weather.",
          source: "GeoVista Telemetry Monitor",
          validFrom: nowIso,
          validUntil: nowIso,
        },
      ],
      atmosphereCue: {
        effect: "none",
        intensity: 0,
        note: "Live weather telemetry unavailable.",
      },
    };
  }
}
