import { type NextRequest, NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth/session";
import { cacheManager } from "@/lib/cache/cache-manager";
import { getEnvDiagnostics } from "@/lib/config/env";
import { getDb } from "@/lib/db/database";
import { pgCheckStatus } from "@/lib/db/postgres";
import { runLiveConnectivityProbes } from "@/lib/providers/health-probe";
import { getProviderHealthList } from "@/lib/providers/orchestrator";

const responseOptions = { headers: { "Cache-Control": "no-store" } };

export async function GET(request: NextRequest) {
  const probe = request.nextUrl.searchParams.get("probe") === "true";
  const details = request.nextUrl.searchParams.get("details") === "true";
  const summary = {
    status: "ok",
    service: "GeoVista AI Digital Twin Platform",
    timestamp: new Date().toISOString(),
  };

  if (!probe && !details) return NextResponse.json(summary, responseOptions);

  const user = await getCurrentUser();
  if (!user || user.role !== "admin") {
    return NextResponse.json({ error: "Administrator authentication required" }, {
      status: user ? 403 : 401,
      ...responseOptions,
    });
  }

  const db = getDb();
  const [probeResults, postgresStatus, redisStatus] = await Promise.all([
    probe ? runLiveConnectivityProbes() : Promise.resolve(undefined),
    pgCheckStatus(),
    cacheManager.pingRedis(),
  ]);

  return NextResponse.json({
    ...summary,
    storageMode: postgresStatus.connected ? "postgresql_postgis + sqlite_cache" : db.storageMode,
    postgres: postgresStatus,
    redis: redisStatus,
    citiesCount: db.getCities().length,
    destinationsCount: db.getAllDestinations().length,
    envDiagnostics: getEnvDiagnostics(),
    providers: getProviderHealthList(),
    probeResults,
  }, responseOptions);
}
