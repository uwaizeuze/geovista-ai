import Redis from "ioredis";
import { getServerEnv, redactDiagnosticError } from "@/lib/config/env";
import type { DataFreshnessStatus } from "@/lib/types/geo";

interface MemoryEntry<T> {
  value: T;
  fetchedAt: number;
  expiresAt: number;
  staleUntil: number;
  provider: string;
}

class CacheManager {
  private memory = new Map<string, MemoryEntry<unknown>>();
  private inflight = new Map<string, Promise<unknown>>();
  private redisClient: Redis | null = null;
  private redisInitAttempted = false;
  private redisLastError: string | null = null;
  private providerStats = new Map<
    string,
    {
      requests: number;
      hits: number;
      errors: number;
      lastSuccessAt: string | null;
      lastError: string | null;
      refreshIntervalSec: number;
    }
  >();

  private getRedis(): Redis | null {
    if (typeof window !== "undefined") return null;
    const url = getServerEnv().redisUrl;
    if (!url) return null;
    if (!this.redisClient && !this.redisInitAttempted) {
      this.redisInitAttempted = true;
      try {
        const client = new Redis(url, {
          maxRetriesPerRequest: 1,
          connectTimeout: 4000,
          enableOfflineQueue: false,
          lazyConnect: true,
        });
        client.on("error", (err) => {
          this.redisLastError = redactDiagnosticError(err);
        });
        client.on("ready", () => {
          this.redisLastError = null;
        });
        this.redisClient = client;
      } catch (err) {
        this.redisLastError = redactDiagnosticError(err);
      }
    }
    return this.redisClient;
  }

  async pingRedis(): Promise<{ configured: boolean; ok: boolean; latencyMs?: number; error?: string }> {
    const client = this.getRedis();
    if (!client) {
      return { configured: Boolean(getServerEnv().redisUrl), ok: false, error: this.redisLastError ?? "Not configured" };
    }
    const t0 = Date.now();
    try {
      if (client.status === "wait") {
        await client.connect();
      }
      const pong = await client.ping();
      return { configured: true, ok: pong === "PONG", latencyMs: Date.now() - t0 };
    } catch (err) {
      const msg = redactDiagnosticError(err);
      this.redisLastError = msg;
      return { configured: true, ok: false, latencyMs: Date.now() - t0, error: msg };
    }
  }

  configureProvider(providerId: string, refreshIntervalSec: number): void {
    const existing = this.providerStats.get(providerId);
    if (existing) {
      existing.refreshIntervalSec = refreshIntervalSec;
      return;
    }
    this.providerStats.set(providerId, {
      requests: 0,
      hits: 0,
      errors: 0,
      lastSuccessAt: null,
      lastError: null,
      refreshIntervalSec,
    });
  }

  getRefreshInterval(providerId: string, fallbackSec: number): number {
    return this.providerStats.get(providerId)?.refreshIntervalSec ?? fallbackSec;
  }

  recordSuccess(providerId: string): void {
    const s = this.ensureStat(providerId);
    s.lastSuccessAt = new Date().toISOString();
    s.lastError = null;
  }

  recordError(providerId: string, err: unknown): void {
    const s = this.ensureStat(providerId);
    s.errors += 1;
    s.lastError = redactDiagnosticError(err);
  }

  getProviderStats() {
    return Object.fromEntries(this.providerStats.entries());
  }

  clear(prefix?: string): number {
    const client = this.getRedis();
    if (client && client.status === "ready") {
      void (async () => {
        try {
          const pattern = prefix ? `geovista:${prefix}*` : "geovista:*";
          const keys = await client.keys(pattern);
          if (keys.length > 0) await client.del(...keys);
        } catch {
          // Best-effort remote cache flush
        }
      })();
    }

    if (!prefix) {
      const count = this.memory.size;
      this.memory.clear();
      return count;
    }
    let cleared = 0;
    for (const key of this.memory.keys()) {
      if (key.startsWith(prefix)) {
        this.memory.delete(key);
        cleared += 1;
      }
    }
    return cleared;
  }

  private ensureStat(providerId: string) {
    let s = this.providerStats.get(providerId);
    if (!s) {
      s = {
        requests: 0,
        hits: 0,
        errors: 0,
        lastSuccessAt: null,
        lastError: null,
        refreshIntervalSec: 300,
      };
      this.providerStats.set(providerId, s);
    }
    return s;
  }

  /**
   * Two-tier cache (L1 Memory + L2 Upstash Redis) with request deduplication
   * and stale-if-error fallback.
   */
  async getOrFetch<T>(options: {
    key: string;
    providerId: string;
    ttlSeconds?: number;
    staleGraceSeconds?: number;
    forceRefresh?: boolean;
    fetcher: () => Promise<T>;
  }): Promise<{
    data: T;
    freshness: DataFreshnessStatus;
    fetchedAt: string;
    cacheHit: boolean;
  }> {
    const {
      key,
      providerId,
      ttlSeconds = this.getRefreshInterval(providerId, 300),
      staleGraceSeconds = 1800,
      forceRefresh = false,
      fetcher,
    } = options;

    const stat = this.ensureStat(providerId);
    stat.requests += 1;
    const now = Date.now();
    const cached = this.memory.get(key) as MemoryEntry<T> | undefined;

    if (!forceRefresh && cached && now < cached.expiresAt) {
      stat.hits += 1;

      return {
        data: cached.value,
        freshness: "cached",
        fetchedAt: new Date(cached.fetchedAt).toISOString(),
        cacheHit: true,
      };
    }

    // Check L2 Redis cache before hitting upstream API
    const redis = this.getRedis();
    if (!forceRefresh && redis) {
      try {
        if (redis.status === "wait") {
          await redis.connect();
        }
        if (redis.status === "ready") {
          const raw = await redis.get(`geovista:${key}`);
          if (raw) {
            const parsed = JSON.parse(raw) as { value: T; fetchedAt: number };
            if (parsed && parsed.value !== undefined) {
              stat.hits += 1;
              this.memory.set(key, {
                value: parsed.value,
                fetchedAt: parsed.fetchedAt,
                expiresAt: parsed.fetchedAt + ttlSeconds * 1000,
                staleUntil: parsed.fetchedAt + (ttlSeconds + staleGraceSeconds) * 1000,
                provider: providerId,
              });

              return {
                data: parsed.value,
                freshness: "cached",
                fetchedAt: new Date(parsed.fetchedAt).toISOString(),
                cacheHit: true,
              };
            }
          }
        }
      } catch (err) {
        this.redisLastError = redactDiagnosticError(err);
      }
    }

    const existingPromise = this.inflight.get(key) as Promise<T> | undefined;
    if (existingPromise) {
      const value = await existingPromise;
      const entry = this.memory.get(key);
      const stale = Boolean(cached && entry === cached);
      return {
        data: value,
        freshness: stale ? "delayed" : "live",
        fetchedAt: new Date(entry?.fetchedAt ?? Date.now()).toISOString(),
        cacheHit: true,
      };
    }

    const promise = (async () => {
      try {
        const value = await fetcher();
        const doneAt = Date.now();
        this.memory.set(key, {
          value,
          fetchedAt: doneAt,
          expiresAt: doneAt + ttlSeconds * 1000,
          staleUntil: doneAt + (ttlSeconds + staleGraceSeconds) * 1000,
          provider: providerId,
        });
        if (redis && redis.status === "ready" && ttlSeconds > 0) {
          void redis
            .set(`geovista:${key}`, JSON.stringify({ value, fetchedAt: doneAt }), "EX", ttlSeconds)
            .catch(() => undefined);
        }
        this.recordSuccess(providerId);
        return value;
      } catch (err) {
        this.recordError(providerId, err);
        if (cached && Date.now() < cached.staleUntil) {
          return cached.value;
        }
        throw err;
      } finally {
        this.inflight.delete(key);
      }
    })();

    this.inflight.set(key, promise);
    const data = await promise;
    const entry = this.memory.get(key) as MemoryEntry<T> | undefined;
    const isStaleFallback = Boolean(cached && entry === cached);

    return {
      data,
      freshness: isStaleFallback ? "delayed" : "live",
      fetchedAt: entry ? new Date(entry.fetchedAt).toISOString() : new Date().toISOString(),
      cacheHit: false,
    };
  }
}

const globalForCache = globalThis as unknown as {
  __geovistaCache?: CacheManager;
};

export const cacheManager = globalForCache.__geovistaCache ?? new CacheManager();
if (process.env.NODE_ENV !== "production") {
  globalForCache.__geovistaCache = cacheManager;
}
