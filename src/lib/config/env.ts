if (typeof window !== "undefined") {
  throw new Error("Server environment configuration must never be imported in client code.");
}

function cleanEnv(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  if (!trimmed) return undefined;
  if (
    trimmed.startsWith("replace-with-") ||
    trimmed.startsWith("__GENERATE_") ||
    trimmed === "undefined"
  ) {
    return undefined;
  }
  return trimmed;
}

function cleanRedisUrl(value: string | undefined): string | undefined {
  const cleaned = cleanEnv(value);
  if (!cleaned) return undefined;
  // Normalize accidental `redis-cli --tls -u redis://...` paste into `rediss://...`
  const match = cleaned.match(/(rediss?:\/\/\S+)/i);
  if (!match) return cleaned;
  const url = match[1];
  if (cleaned.includes("--tls") && url.startsWith("redis://")) {
    return `rediss://${url.slice("redis://".length)}`;
  }
  return url;
}

const DEVELOPMENT_AUTH_SECRET = "geovista-dev-ephemeral-signing-key-change-in-prod";
export const DEVELOPMENT_ADMIN_PASSWORD = "geovista-admin-dev";
export const DEVELOPMENT_EXPLORER_PASSWORD = "explorer-pass-2026";

export function isProductionRuntime(): boolean {
  return process.env.NODE_ENV === "production";
}

function normalizeHttpOrigin(raw: string | undefined): string | null {
  const cleaned = cleanEnv(raw);
  if (!cleaned) return null;
  const withScheme = /^https?:\/\//i.test(cleaned)
    ? cleaned
    : cleaned.startsWith("localhost") || cleaned.startsWith("127.0.0.1")
      ? `http://${cleaned}`
      : `https://${cleaned}`;
  try {
    const parsed = new URL(withScheme);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    if (isProductionRuntime() && process.env.VERCEL === "1" && parsed.hostname === "localhost") {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

export function getAppBaseUrl(): string | null {
  const explicit =
    normalizeHttpOrigin(process.env.GEOVISTA_BASE_URL) ??
    normalizeHttpOrigin(process.env.NEXT_PUBLIC_APP_URL);
  if (explicit) return explicit;

  if (process.env.VERCEL_ENV === "production") {
    const prod = normalizeHttpOrigin(process.env.VERCEL_PROJECT_PRODUCTION_URL);
    if (prod) return prod;
  }

  const preview = normalizeHttpOrigin(process.env.VERCEL_URL);
  if (preview) return preview;

  if (!isProductionRuntime() && process.env.VERCEL !== "1") {
    return "http://localhost:3000";
  }
  return null;
}

export function getBootstrapAdmin(): { email: string; password: string } | null {
  const email = cleanEnv(process.env.ADMIN_EMAIL)?.toLowerCase();
  const password = cleanEnv(process.env.ADMIN_PASSWORD);
  if (isProductionRuntime()) {
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !password || password.length < 12 ||
      password === DEVELOPMENT_ADMIN_PASSWORD || password === DEVELOPMENT_EXPLORER_PASSWORD) return null;
    return { email, password };
  }
  return { email: email ?? "admin@geovista.ai", password: password ?? DEVELOPMENT_ADMIN_PASSWORD };
}

export interface ServerEnvConfig {
  databaseUrl?: string;
  redisUrl?: string;
  authSecret: string;
  authSecretIsStrong: boolean;
  freeOnlyMode: boolean;
  geminiApiKey?: string;
  geminiModel: string;
  geminiDailyBudget: number;
  geminiRpmLimit: number;
  openaiApiKey?: string;
  openaiModel: string;
  openweatherApiKey?: string;
  weatherapiKey?: string;
  tomorrowIoApiKey?: string;
  tomtomApiKey?: string;
  hereApiKey?: string;
  googleMapsApiKey?: string;
  mapboxAccessToken?: string;
  n8nWebhookUrl?: string;
  n8nApiKey?: string;
  n8nWebhookSecret?: string;
}

export function getServerEnv(): ServerEnvConfig {
  const rawAuthSecret = cleanEnv(process.env.AUTH_SECRET);
  const authSecretIsStrong = Boolean(rawAuthSecret && rawAuthSecret.length >= 32 && rawAuthSecret !== DEVELOPMENT_AUTH_SECRET);
  const authSecret = isProductionRuntime() ? (authSecretIsStrong ? rawAuthSecret! : "") : rawAuthSecret ?? DEVELOPMENT_AUTH_SECRET;
  const parsePositiveInt = (val: string | undefined, fallback: number) => {
    const n = Number(cleanEnv(val));
    return Number.isInteger(n) && n > 0 ? n : fallback;
  };

  return {
    databaseUrl: cleanEnv(process.env.DATABASE_URL),
    redisUrl: cleanRedisUrl(process.env.REDIS_URL),
    authSecret,
    authSecretIsStrong,
    freeOnlyMode: cleanEnv(process.env.FREE_ONLY_MODE)?.toLowerCase() !== "false",
    geminiApiKey: cleanEnv(process.env.GEMINI_API_KEY),
    geminiModel: cleanEnv(process.env.GEMINI_MODEL) ?? "gemini-3.5-flash-lite",
    geminiDailyBudget: parsePositiveInt(process.env.GEMINI_DAILY_BUDGET, 250),
    geminiRpmLimit: parsePositiveInt(process.env.GEMINI_RPM_LIMIT, 12),
    openaiApiKey: cleanEnv(process.env.OPENAI_API_KEY),
    openaiModel: cleanEnv(process.env.OPENAI_MODEL) ?? "gpt-4o-mini",
    openweatherApiKey: cleanEnv(process.env.OPENWEATHER_API_KEY),
    weatherapiKey: cleanEnv(process.env.WEATHERAPI_KEY),
    tomorrowIoApiKey: cleanEnv(process.env.TOMORROW_IO_API_KEY),
    tomtomApiKey: cleanEnv(process.env.TOMTOM_API_KEY),
    hereApiKey: cleanEnv(process.env.HERE_API_KEY),
    googleMapsApiKey: cleanEnv(process.env.GOOGLE_MAPS_API_KEY),
    mapboxAccessToken: cleanEnv(process.env.MAPBOX_ACCESS_TOKEN),
    n8nWebhookUrl: cleanEnv(process.env.N8N_WEBHOOK_URL),
    n8nApiKey: cleanEnv(process.env.N8N_API_KEY),
    n8nWebhookSecret:
      cleanEnv(process.env.AUTOMATION_WEBHOOK_SECRET) ??
      cleanEnv(process.env.N8N_WEBHOOK_SECRET) ??
      cleanEnv(process.env.CRON_SECRET),
  };
}

export function redactDiagnosticError(error: unknown): string {
  let message = error instanceof Error ? error.message : typeof error === "string" ? error : "Provider request failed";
  const config = getServerEnv();
  for (const secret of [
    config.authSecret, config.databaseUrl, config.redisUrl,
    config.geminiApiKey, config.openaiApiKey, config.tomtomApiKey, config.hereApiKey,
    config.mapboxAccessToken, config.googleMapsApiKey, config.openweatherApiKey,
    config.weatherapiKey, config.tomorrowIoApiKey, config.n8nApiKey, config.n8nWebhookSecret, cleanEnv(process.env.ADMIN_PASSWORD),
  ]) {
    if (secret && secret.length >= 6) message = message.replaceAll(secret, "[redacted]");
  }
  return message
    .replace(/\b(?:https?|rediss?|postgres(?:ql)?):\/\/[^\s"'<>]+/gi, "[redacted URL]")
    .replace(/\b(api[_ -]?key|token|password|authorization)\s*[:=]\s*(?:bearer\s+)?[^\s,;]+/gi, "$1=[redacted]")
    .slice(0, 300);
}

/**
 * Returns non-sensitive configuration presence flags safe for diagnostics & admin UI.
 */
export function getEnvDiagnostics() {
  const env = getServerEnv();
  return {
    database: env.databaseUrl ? "postgresql_configured" : "sqlite_local",
    redis: env.redisUrl ? "redis_configured" : "in_memory_cache",
    authSecretStrong: env.authSecretIsStrong,
    authenticationAvailable: Boolean(env.authSecret),
    bootstrapAdminConfigured: Boolean(getBootstrapAdmin()),
    freeOnlyMode: env.freeOnlyMode,
    providersConfigured: {
      gemini: Boolean(env.geminiApiKey),
      openai: Boolean(env.openaiApiKey),
      n8nCommunity: Boolean(env.n8nWebhookUrl),
      openweather: Boolean(env.openweatherApiKey),
      weatherapi: Boolean(env.weatherapiKey),
      tomorrowIo: Boolean(env.tomorrowIoApiKey),
      tomtom: Boolean(env.tomtomApiKey),
      here: Boolean(env.hereApiKey),
      googleMaps: Boolean(env.googleMapsApiKey),
      mapbox: Boolean(env.mapboxAccessToken),
      maptilerPublic: Boolean(cleanEnv(process.env.NEXT_PUBLIC_MAPTILER_API_KEY)),
    },
  };
}
