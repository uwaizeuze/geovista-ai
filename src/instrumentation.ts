export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { getDb } = await import("@/lib/db/database");
    const { ensurePostgresReady } = await import("@/lib/db/postgres");
    const { getLiveWeather } = await import("@/lib/providers/weather");

    // Ensure SQLite spatial DB & seed datasets are initialized at boot
    const db = getDb();
    const srinagar = db.getHierarchyNodeBySlug("srinagar");

    // Migrate & seed Neon PostgreSQL + PostGIS asynchronously if DATABASE_URL is configured
    void ensurePostgresReady().catch(() => undefined);

    // Warm up Srinagar weather asynchronously without blocking server startup
    if (srinagar) {
      void getLiveWeather({
        lat: srinagar.center[1],
        lng: srinagar.center[0],
        citySlug: "srinagar",
      }).catch(() => undefined);
    }

    // Background periodic refresh loop (guarded for HMR safety)
    const g = globalThis as unknown as { __geovistaRefreshTimer?: ReturnType<typeof setInterval> };
    if (!g.__geovistaRefreshTimer) {
      g.__geovistaRefreshTimer = setInterval(() => {
        if (srinagar) {
          void getLiveWeather({
            lat: srinagar.center[1],
            lng: srinagar.center[0],
            citySlug: "srinagar",
          }).catch(() => undefined);
        }
      }, 5 * 60 * 1000);
      g.__geovistaRefreshTimer.unref?.();
    }
  }
}
