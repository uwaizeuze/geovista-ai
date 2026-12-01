import { afterEach, describe, expect, it } from "vitest";
import { getAppBaseUrl } from "@/lib/config/env";

const ORIGINAL_ENV = { ...process.env };

afterEach(() => {
  process.env = { ...ORIGINAL_ENV };
});

describe("Deployment & Production URL Configuration", () => {
  it("normalizes GEOVISTA_BASE_URL and strips trailing slashes", () => {
    process.env.GEOVISTA_BASE_URL = "https://geovistaai.com/";
    expect(getAppBaseUrl()).toBe("https://geovistaai.com");
  });

  it("uses VERCEL_PROJECT_PRODUCTION_URL with https in production", () => {
    delete process.env.GEOVISTA_BASE_URL;
    delete process.env.NEXT_PUBLIC_APP_URL;
    (process.env as Record<string, string | undefined>).NODE_ENV = "production";
    process.env.VERCEL = "1";
    process.env.VERCEL_ENV = "production";
    process.env.VERCEL_PROJECT_PRODUCTION_URL = "geovista-ai.vercel.app";
    expect(getAppBaseUrl()).toBe("https://geovista-ai.vercel.app");
  });

  it("uses VERCEL_URL for preview deployments and never falls back to localhost on Vercel production", () => {
    delete process.env.GEOVISTA_BASE_URL;
    delete process.env.NEXT_PUBLIC_APP_URL;
    (process.env as Record<string, string | undefined>).NODE_ENV = "production";
    process.env.VERCEL = "1";
    process.env.VERCEL_ENV = "preview";
    process.env.VERCEL_URL = "geovista-ai-git-main.vercel.app";
    expect(getAppBaseUrl()).toBe("https://geovista-ai-git-main.vercel.app");

    delete process.env.VERCEL_URL;
    expect(getAppBaseUrl()).toBeNull();
  });
});
