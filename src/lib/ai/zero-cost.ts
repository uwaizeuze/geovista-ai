import { getServerEnv } from "@/lib/config/env";

export type FreeProviderId =
  | "gemini-free"
  | "openai-free"
  | "open-meteo"
  | "osm-overpass"
  | "osrm"
  | "wikidata"
  | "n8n-community";

export type PaidProviderId =
  | "google-places"
  | "tomtom"
  | "here"
  | "weatherapi"
  | "tomorrow-io"
  | "openai-paid";

interface QuotaWindow {
  dayKey: string;
  dailyCount: number;
  dailyBudget: number;
  minuteTimestamps: number[];
  rpmLimit: number;
  exhaustedUntilMs: number;
  lastExhaustedReason: string | null;
}

const DEFAULT_LIMITS: Record<FreeProviderId, { dailyBudget: number; rpmLimit: number }> = {
  "gemini-free": { dailyBudget: 250, rpmLimit: 12 },
  "openai-free": { dailyBudget: 60, rpmLimit: 3 },
  "open-meteo": { dailyBudget: 10000, rpmLimit: 60 },
  "osm-overpass": { dailyBudget: 2000, rpmLimit: 15 },
  osrm: { dailyBudget: 3000, rpmLimit: 30 },
  wikidata: { dailyBudget: 2000, rpmLimit: 20 },
  "n8n-community": { dailyBudget: 1000, rpmLimit: 30 },
};

const globalQuota = globalThis as unknown as {
  __geovistaZeroCostLedger?: Map<FreeProviderId, QuotaWindow>;
};

function getLedger(): Map<FreeProviderId, QuotaWindow> {
  if (!globalQuota.__geovistaZeroCostLedger) {
    globalQuota.__geovistaZeroCostLedger = new Map();
  }
  return globalQuota.__geovistaZeroCostLedger;
}

function getOrCreateWindow(providerId: FreeProviderId): QuotaWindow {
  const env = getServerEnv();
  const today = new Date().toISOString().slice(0, 10);
  const limits =
    providerId === "gemini-free"
      ? { dailyBudget: env.geminiDailyBudget, rpmLimit: env.geminiRpmLimit }
      : DEFAULT_LIMITS[providerId];

  const ledger = getLedger();
  const existing = ledger.get(providerId);
  if (!existing || existing.dayKey !== today) {
    const fresh: QuotaWindow = {
      dayKey: today,
      dailyCount: 0,
      dailyBudget: limits.dailyBudget,
      minuteTimestamps: [],
      rpmLimit: limits.rpmLimit,
      exhaustedUntilMs: 0,
      lastExhaustedReason: null,
    };
    ledger.set(providerId, fresh);
    return fresh;
  }
  existing.dailyBudget = limits.dailyBudget;
  existing.rpmLimit = limits.rpmLimit;
  return existing;
}

export function isFreeOnlyMode(): boolean {
  return getServerEnv().freeOnlyMode;
}

export function canUsePaidProvider(providerId: PaidProviderId): { allowed: boolean; reason?: string } {
  if (isFreeOnlyMode()) {
    return {
      allowed: false,
      reason: `Blocked by FREE_ONLY_MODE=true (${providerId} requires paid billing).`,
    };
  }
  return { allowed: true };
}

export function consumeFreeQuota(providerId: FreeProviderId): {
  allowed: boolean;
  reason?: string;
  remainingToday: number;
} {
  const win = getOrCreateWindow(providerId);
  const now = Date.now();
  win.minuteTimestamps = win.minuteTimestamps.filter((ts) => now - ts < 60_000);

  if (win.exhaustedUntilMs > now) {
    const waitSec = Math.ceil((win.exhaustedUntilMs - now) / 1000);
    return {
      allowed: false,
      reason: win.lastExhaustedReason ?? `${providerId} free quota exhausted (cooldown ${waitSec}s).`,
      remainingToday: Math.max(0, win.dailyBudget - win.dailyCount),
    };
  }

  if (win.dailyCount >= win.dailyBudget) {
    return {
      allowed: false,
      reason: `${providerId} daily free-tier budget reached (${win.dailyCount}/${win.dailyBudget}).`,
      remainingToday: 0,
    };
  }

  if (win.minuteTimestamps.length >= win.rpmLimit) {
    return {
      allowed: false,
      reason: `${providerId} per-minute rate limit reached (${win.rpmLimit} RPM).`,
      remainingToday: Math.max(0, win.dailyBudget - win.dailyCount),
    };
  }

  win.dailyCount += 1;
  win.minuteTimestamps.push(now);
  return {
    allowed: true,
    remainingToday: Math.max(0, win.dailyBudget - win.dailyCount),
  };
}

export function markQuotaExhausted(
  providerId: FreeProviderId,
  cooldownSeconds = 300,
  reason = "Upstream HTTP 429 quota exceeded"
): void {
  const win = getOrCreateWindow(providerId);
  win.exhaustedUntilMs = Date.now() + Math.max(30, cooldownSeconds) * 1000;
  win.lastExhaustedReason = reason;
}

export interface ZeroCostQuotaProviderStatus {
  providerId: FreeProviderId;
  dayKey: string;
  usedToday: number;
  dailyBudget: number;
  remainingToday: number;
  rpmUsed: number;
  rpmLimit: number;
  status: "available" | "cooldown" | "budget_exhausted";
  cooldownUntil: string | null;
  lastReason: string | null;
}

export function getZeroCostQuotaSnapshot(): {
  freeOnlyMode: boolean;
  estimatedMonthlyCostInr: number;
  providers: ZeroCostQuotaProviderStatus[];
} {
  const now = Date.now();
  const ids: FreeProviderId[] = [
    "gemini-free",
    "openai-free",
    "open-meteo",
    "osm-overpass",
    "osrm",
    "wikidata",
    "n8n-community",
  ];

  const providers: ZeroCostQuotaProviderStatus[] = ids.map((id) => {
    const win = getOrCreateWindow(id);
    const rpmUsed = win.minuteTimestamps.filter((ts) => now - ts < 60_000).length;
    const inCooldown = win.exhaustedUntilMs > now;
    const exhausted = win.dailyCount >= win.dailyBudget;
    return {
      providerId: id,
      dayKey: win.dayKey,
      usedToday: win.dailyCount,
      dailyBudget: win.dailyBudget,
      remainingToday: Math.max(0, win.dailyBudget - win.dailyCount),
      rpmUsed,
      rpmLimit: win.rpmLimit,
      status: inCooldown ? "cooldown" : exhausted ? "budget_exhausted" : "available",
      cooldownUntil: inCooldown ? new Date(win.exhaustedUntilMs).toISOString() : null,
      lastReason: win.lastExhaustedReason,
    };
  });

  return {
    freeOnlyMode: isFreeOnlyMode(),
    estimatedMonthlyCostInr: 0,
    providers,
  };
}
