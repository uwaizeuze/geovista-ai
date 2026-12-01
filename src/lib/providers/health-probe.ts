import { cacheManager } from "@/lib/cache/cache-manager";
import { getServerEnv, redactDiagnosticError } from "@/lib/config/env";
import { pgCheckStatus } from "@/lib/db/postgres";

export interface ConnectivityProbeResult {
  id: string;
  ok: boolean;
  status: number | null;
  latencyMs: number;
  note: string;
}

export async function runLiveConnectivityProbes(): Promise<ConnectivityProbeResult[]> {
  const env = getServerEnv();
  const tasks: Array<Promise<ConnectivityProbeResult>> = [];

  const timedProbe = async (
    id: string,
    fn: () => Promise<{ ok: boolean; status: number | null; note: string }>
  ): Promise<ConnectivityProbeResult> => {
    const t0 = Date.now();
    try {
      const res = await fn();
      if (res.ok) cacheManager.recordSuccess(id);
      else cacheManager.recordError(id, new Error(res.note));
      return { id, ...res, latencyMs: Date.now() - t0 };
    } catch (err) {
      const msg = redactDiagnosticError(err);
      cacheManager.recordError(id, err);
      return { id, ok: false, status: null, latencyMs: Date.now() - t0, note: msg };
    }
  };

  if (env.databaseUrl) {
    tasks.push(
      timedProbe("postgres-postgis", async () => {
        const pg = await pgCheckStatus();
        return {
          ok: pg.connected,
          status: pg.connected ? 200 : 503,
          note: pg.connected
            ? `PostgreSQL + PostGIS ${pg.postgisVersion ?? ""} (${pg.destinationsCount ?? 0} destinations)`
            : pg.error ?? "PostgreSQL unreachable",
        };
      })
    );
  }

  if (env.redisUrl) {
    tasks.push(
      timedProbe("upstash-redis", async () => {
        const r = await cacheManager.pingRedis();
        return {
          ok: r.ok,
          status: r.ok ? 200 : 503,
          note: r.ok ? "Upstash Redis TLS PONG" : r.error ?? "Redis unreachable",
        };
      })
    );
  }

  tasks.push(
    timedProbe("open-meteo", async () => {
      const r = await fetch(
        "https://api.open-meteo.com/v1/forecast?latitude=34.094&longitude=74.848&current=temperature_2m",
        { signal: AbortSignal.timeout(6000) }
      );
      return { ok: r.ok, status: r.status, note: r.ok ? "Srinagar live weather reachable" : `HTTP ${r.status}` };
    }),
    timedProbe("osrm", async () => {
      const r = await fetch(
        "https://router.project-osrm.org/route/v1/driving/74.8106,34.0712;74.881,34.125?overview=false",
        { signal: AbortSignal.timeout(6000) }
      );
      return { ok: r.ok, status: r.status, note: r.ok ? "OSRM Srinagar road routing ready" : `HTTP ${r.status}` };
    }),
    timedProbe("osm-nominatim", async () => {
      const r = await fetch(
        "https://nominatim.openstreetmap.org/search?q=Dal+Lake+Srinagar&format=jsonv2&limit=1",
        { headers: { "User-Agent": "GeoVista-AI-Digital-Twin/1.0" }, signal: AbortSignal.timeout(6000) }
      );
      return { ok: r.ok, status: r.status, note: r.ok ? "Nominatim geocoder reachable" : `HTTP ${r.status}` };
    }),
    timedProbe("osm-overpass", async () => {
      const mirrors = [
        "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
        "https://overpass-api.de/api/interpreter",
      ];
      try {
        await Promise.any(
          mirrors.map(async (ep) => {
            const r = await fetch(ep, {
              method: "POST",
              body: `data=${encodeURIComponent('[out:json][timeout:4];node["tourism"](around:1000,34.0846,74.8528);out ids 1;')}`,
              headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": "GeoVista-AI-Digital-Twin/1.0" },
              signal: AbortSignal.timeout(4500),
            });
            if (!r.ok) throw new Error(`HTTP ${r.status}`);
            return r;
          })
        );
        return { ok: true, status: 200, note: "Overpass POI mirror reachable" };
      } catch (err) {
        return { ok: false, status: 504, note: err instanceof Error ? err.message : "All mirrors failed" };
      }
    })
  );

  if (env.tomtomApiKey) {
    tasks.push(
      timedProbe("tomtom", async () => {
        const r = await fetch(
          `https://api.tomtom.com/traffic/services/4/flowSegmentData/absolute/10/json?point=34.0846,74.8528&key=${encodeURIComponent(env.tomtomApiKey!)}`,
          { signal: AbortSignal.timeout(6000) }
        );
        return { ok: r.ok, status: r.status, note: r.ok ? "TomTom Srinagar traffic flow active" : `HTTP ${r.status}` };
      })
    );
  }

  if (env.geminiApiKey) {
    tasks.push(
      timedProbe("gemini", async () => {
        const r = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${env.geminiModel}?key=${encodeURIComponent(env.geminiApiKey!)}`,
          { signal: AbortSignal.timeout(6000) }
        );
        return { ok: r.ok, status: r.status, note: r.ok ? `Gemini ${env.geminiModel} ready` : `HTTP ${r.status}` };
      })
    );
  }

  if (env.openaiApiKey) {
    tasks.push(
      timedProbe("openai", async () => {
        const r = await fetch("https://api.openai.com/v1/models", {
          headers: { Authorization: `Bearer ${env.openaiApiKey!}` },
          signal: AbortSignal.timeout(6000),
        });
        return { ok: r.ok, status: r.status, note: r.ok ? "OpenAI API reachable (check billing quota for completions)" : `HTTP ${r.status}` };
      })
    );
  }

  return Promise.all(tasks);
}
