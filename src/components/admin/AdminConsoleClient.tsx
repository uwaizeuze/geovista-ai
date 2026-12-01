"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  ShieldCheck,
  ArrowLeft,
  RefreshCw,
  Trash2,
  PlusCircle,
  Check,
  X,
  Database,
  Activity,
  Bot,
  Box,
  Users,
  Flag,
} from "lucide-react";
import type { DataSourceHealth, DestinationRecord, HierarchyNode } from "@/lib/types/geo";

interface AdminOverviewPayload {
  adminUser: { id: string; email: string; name: string; role: string };
  storageMode: string;
  cities: HierarchyNode[];
  destinations: DestinationRecord[];
  assets3d: Array<{
    id: string;
    citySlug: string;
    name: string;
    assetType: string;
    provenance: string;
    license: string;
    lodLevels: number;
  }>;
  providers: DataSourceHealth[];
  agentLogs: Array<{
    id: number;
    query: string;
    engine: string;
    toolsCalled: string[];
    success: boolean;
    errorMessage: string | null;
    durationMs: number;
    createdAt: string;
  }>;
  reports: Array<{
    id: string;
    citySlug: string;
    locationName: string;
    category: string;
    description: string;
    status: "pending" | "approved" | "rejected";
    submittedBy: string;
    createdAt: string;
  }>;
  users: Array<{
    id: string;
    email: string;
    name: string;
    role: "user" | "moderator" | "admin";
    createdAt: string;
  }>;
  timestamp: string;
}

type AdminTab = "providers" | "geography" | "assets" | "ai" | "moderation";

export function AdminConsoleClient() {
  const [data, setData] = useState<AdminOverviewPayload | null>(null);
  const [authRequired, setAuthRequired] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<AdminTab>("providers");

  // Login form state
  const [email, setEmail] = useState("admin@geovista.ai");
  const [password, setPassword] = useState("");

  // Add City form
  const [newCityName, setNewCityName] = useState("");
  const [newCityCountry, setNewCityCountry] = useState("IN");
  const [newCityTz, setNewCityTz] = useState("Asia/Kolkata");
  const [newCityLat, setNewCityLat] = useState("34.05");
  const [newCityLng, setNewCityLng] = useState("74.38");
  const [newCityElev, setNewCityElev] = useState("2650");
  const [newCitySummary, setNewCitySummary] = useState("");

  // Add Destination form
  const [destCitySlug, setDestCitySlug] = useState("srinagar");
  const [destName, setDestName] = useState("");
  const [destCategory, setDestCategory] = useState("landmark");
  const [destDistrict, setDestDistrict] = useState("Dal Lake & Boulevard");
  const [destLat, setDestLat] = useState("34.10");
  const [destLng, setDestLng] = useState("74.85");
  const [destElev, setDestElev] = useState("1585");
  const [destSummary, setDestSummary] = useState("");

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/admin/overview");
      if (res.status === 401 || res.status === 403) {
        setAuthRequired(true);
        setData(null);
        return;
      }
      if (!res.ok) {
        throw new Error(`Admin API HTTP ${res.status}`);
      }
      const json = (await res.json()) as AdminOverviewPayload;
      setData(json);
      setAuthRequired(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to load admin console");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/admin/overview")
      .then(async (res) => {
        if (cancelled) return;
        if (res.status === 401 || res.status === 403) {
          setAuthRequired(true);
          setData(null);
          return;
        }
        if (!res.ok) throw new Error(`Admin API HTTP ${res.status}`);
        const json = (await res.json()) as AdminOverviewPayload;
        if (!cancelled) {
          setData(json);
          setAuthRequired(false);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setErrorMsg(err instanceof Error ? err.message : "Failed to load admin console");
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleAdminLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    const res = await fetch("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    const json = await res.json();
    if (!res.ok) {
      setErrorMsg(json.error || "Sign in failed");
      return;
    }
    if (json.user?.role !== "admin") {
      setErrorMsg("Signed in user does not hold admin privileges.");
      return;
    }
    await loadOverview();
  };

  const postAdminAction = async (payload: Record<string, unknown>, successMsg: string) => {
    setStatusBanner(null);
    const res = await fetch("/api/admin/overview", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const json = await res.json();
    if (!res.ok) {
      setErrorMsg(json.error || "Admin action failed");
      return;
    }
    setStatusBanner(successMsg);
    await loadOverview();
  };

  if (loading && !data && !authRequired) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-950 font-mono text-xs text-cyan-300">
        Verifying GeoVista Admin Session...
      </div>
    );
  }

  if (authRequired) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-950 p-4 text-slate-100">
        <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900/90 p-6 shadow-2xl">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm font-bold text-white">
              <ShieldCheck className="h-5 w-5 text-cyan-400" />
              GeoVista Admin Authentication
            </div>
            <Link href="/" className="text-xs text-cyan-400 hover:underline">
              Back to 3D Twin
            </Link>
          </div>
          <p className="mt-2 text-xs text-slate-400">
            Role-based access control enforces <code>admin</code> privileges for data orchestration, spatial asset registry, and moderation.
          </p>

          {errorMsg && (
            <div className="mt-3 rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-200">
              {errorMsg}
            </div>
          )}

          <form onSubmit={handleAdminLogin} className="mt-4 space-y-3 text-xs">
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="Admin email"
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
            />
            <input
              type="password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Admin password"
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100"
            />
            <button
              type="submit"
              className="w-full rounded-xl bg-gradient-to-r from-emerald-500 to-cyan-500 py-2 font-semibold text-slate-950"
            >
              Sign In as Admin
            </button>
          </form>
        </div>
      </div>
    );
  }

  if (!data) return null;

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100">
      <header className="border-b border-slate-800 bg-slate-950/90 px-6 py-4 backdrop-blur-xl">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Link
              href="/"
              className="flex items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-900 px-3 py-1.5 text-xs text-slate-300 hover:border-cyan-400/50 hover:text-white"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              3D Explorer
            </Link>
            <div>
              <h1 className="flex items-center gap-2 text-base font-bold text-white">
                <ShieldCheck className="h-4 w-4 text-cyan-400" />
                GeoVista AI — Control Plane &amp; Data Orchestration
              </h1>
              <p className="font-mono text-[11px] text-slate-400">
                Operator: {data.adminUser.email} · Storage: {data.storageMode} · Updated:{" "}
                {data.timestamp}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={async () => {
                setStatusBanner("Probing live external APIs...");
                const r = await fetch("/api/health?probe=true");
                if (r.ok) {
                  const j = await r.json();
                  const okCount = (j.probeResults ?? []).filter((x: { ok: boolean }) => x.ok).length;
                  setStatusBanner(`Live probe completed: ${okCount}/${(j.probeResults ?? []).length} reachable.`);
                  await loadOverview();
                }
              }}
              className="flex items-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5 text-xs text-emerald-200 hover:bg-emerald-500/20"
            >
              <Activity className="h-3.5 w-3.5" /> Probe APIs
            </button>
            <button
              type="button"
              onClick={() => void postAdminAction({ action: "clear_cache" }, "Cleared in-memory API cache.")}
              className="flex items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs text-amber-200 hover:bg-amber-500/20"
            >
              <Trash2 className="h-3.5 w-3.5" /> Flush Cache
            </button>
            <button
              type="button"
              onClick={() => void loadOverview()}
              className="flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-200 hover:border-cyan-400/50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} /> Refresh
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl p-6">
        {statusBanner && (
          <div className="mb-4 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-2 text-xs text-emerald-200">
            {statusBanner}
          </div>
        )}
        {errorMsg && (
          <div className="mb-4 rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-2 text-xs text-red-200">
            {errorMsg}
          </div>
        )}

        {/* Navigation Tabs */}
        <div className="mb-6 flex flex-wrap gap-2">
          {(
            [
              ["providers", "Providers & Cache", Activity],
              ["geography", "Cities & Destinations", Database],
              ["assets", "3D Assets Registry", Box],
              ["ai", "AI Agent Telemetry", Bot],
              ["moderation", "Reports & RBAC Users", Users],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`flex items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-medium transition ${
                tab === id
                  ? "border-cyan-400/60 bg-cyan-500/15 text-cyan-200"
                  : "border-slate-800 bg-slate-900/70 text-slate-400 hover:text-white"
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {label}
            </button>
          ))}
        </div>

        {/* 1. PROVIDERS & CACHE */}
        {tab === "providers" && (
          <div className="grid gap-3 md:grid-cols-2">
            {data.providers.map((p) => (
              <div
                key={p.id}
                className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 text-xs"
              >
                <div className="flex items-center justify-between">
                  <div>
                    <div className="font-semibold text-white">{p.name}</div>
                    <div className="font-mono text-[10px] text-slate-400">
                      id: {p.id} · category: {p.category}
                    </div>
                  </div>
                  <span
                    className={`rounded-full px-2 py-0.5 font-mono text-[10px] uppercase ${
                      p.status === "healthy"
                        ? "bg-emerald-500/15 text-emerald-300"
                        : p.status === "unconfigured"
                          ? "bg-slate-800 text-slate-400"
                          : "bg-amber-500/15 text-amber-300"
                    }`}
                  >
                    {p.status}
                  </span>
                </div>

                <div className="mt-3 grid grid-cols-3 gap-2 font-mono text-[11px] text-slate-300">
                  <div className="rounded-lg bg-slate-950 p-2">
                    <div className="text-[9px] text-slate-500">Requests</div>
                    <div>{p.requestsCount}</div>
                  </div>
                  <div className="rounded-lg bg-slate-950 p-2">
                    <div className="text-[9px] text-slate-500">Cache Hits</div>
                    <div>{p.cacheHitsCount}</div>
                  </div>
                  <div className="rounded-lg bg-slate-950 p-2">
                    <div className="text-[9px] text-slate-500">TTL (sec)</div>
                    <div>{p.refreshIntervalSec}s</div>
                  </div>
                </div>

                <div className="mt-3 flex items-center justify-between gap-2">
                  <span className="truncate text-[10px] text-slate-400">
                    {p.lastError ? `Last error: ${p.lastError}` : p.lastSuccessAt ? `Last OK: ${p.lastSuccessAt}` : "No calls yet"}
                  </span>
                  {p.refreshIntervalSec > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        void postAdminAction(
                          {
                            action: "update_provider",
                            providerId: p.id,
                            refreshIntervalSec: p.refreshIntervalSec === 300 ? 120 : 300,
                            enabled: true,
                          },
                          `Updated ${p.name} refresh interval.`
                        )
                      }
                      className="shrink-0 rounded-lg border border-slate-700 px-2.5 py-1 text-[10px] text-cyan-300 hover:border-cyan-400"
                    >
                      Toggle 120s / 300s TTL
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}

        {/* 2. CITIES & DESTINATIONS */}
        {tab === "geography" && (
          <div className="grid gap-6 lg:grid-cols-2">
            <section className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 text-xs">
              <h2 className="mb-3 flex items-center gap-2 font-semibold text-white">
                <PlusCircle className="h-4 w-4 text-emerald-400" />
                Add New Global Digital Twin City
              </h2>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void postAdminAction(
                    {
                      action: "add_city",
                      name: newCityName,
                      countryCode: newCityCountry,
                      timezone: newCityTz,
                      lat: Number(newCityLat),
                      lng: Number(newCityLng),
                      elevationMeters: Number(newCityElev),
                      summary: newCitySummary,
                    },
                    `Added city ${newCityName} to GeoVista registry.`
                  );
                  setNewCityName("");
                  setNewCitySummary("");
                }}
                className="grid grid-cols-2 gap-2"
              >
                <input
                  required
                  placeholder="City name (e.g. Leh)"
                  value={newCityName}
                  onChange={(e) => setNewCityName(e.target.value)}
                  className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5"
                />
                <input
                  required
                  maxLength={2}
                  placeholder="Country (e.g. IN)"
                  value={newCityCountry}
                  onChange={(e) => setNewCityCountry(e.target.value)}
                  className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5"
                />
                <input
                  required
                  placeholder="Timezone (Asia/Kolkata)"
                  value={newCityTz}
                  onChange={(e) => setNewCityTz(e.target.value)}
                  className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5"
                />
                <input
                  required
                  type="number"
                  step="any"
                  placeholder="Elevation m"
                  value={newCityElev}
                  onChange={(e) => setNewCityElev(e.target.value)}
                  className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5"
                />
                <input
                  required
                  type="number"
                  step="any"
                  placeholder="Latitude"
                  value={newCityLat}
                  onChange={(e) => setNewCityLat(e.target.value)}
                  className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5"
                />
                <input
                  required
                  type="number"
                  step="any"
                  placeholder="Longitude"
                  value={newCityLng}
                  onChange={(e) => setNewCityLng(e.target.value)}
                  className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5"
                />
                <input
                  required
                  placeholder="Geographical summary"
                  value={newCitySummary}
                  onChange={(e) => setNewCitySummary(e.target.value)}
                  className="col-span-2 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5"
                />
                <button
                  type="submit"
                  className="col-span-2 rounded-lg bg-emerald-500 py-2 font-semibold text-slate-950"
                >
                  Register City
                </button>
              </form>
            </section>

            <section className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 text-xs">
              <h2 className="mb-3 flex items-center gap-2 font-semibold text-white">
                <PlusCircle className="h-4 w-4 text-cyan-400" />
                Add Destination Record
              </h2>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void postAdminAction(
                    {
                      action: "add_destination",
                      citySlug: destCitySlug,
                      name: destName,
                      category: destCategory,
                      districtName: destDistrict,
                      lat: Number(destLat),
                      lng: Number(destLng),
                      elevationMeters: Number(destElev),
                      summary: destSummary,
                    },
                    `Added destination ${destName}.`
                  );
                  setDestName("");
                  setDestSummary("");
                }}
                className="grid grid-cols-2 gap-2"
              >
                <select
                  value={destCitySlug}
                  onChange={(e) => setDestCitySlug(e.target.value)}
                  className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5"
                >
                  {data.cities.map((c) => (
                    <option key={c.slug} value={c.slug}>
                      {c.name}
                    </option>
                  ))}
                </select>
                <select
                  value={destCategory}
                  onChange={(e) => setDestCategory(e.target.value)}
                  className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5"
                >
                  {["landmark", "garden", "heritage", "shrine", "lake", "market", "restaurant", "viewpoint"].map(
                    (cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    )
                  )}
                </select>
                <input
                  required
                  placeholder="Destination name"
                  value={destName}
                  onChange={(e) => setDestName(e.target.value)}
                  className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5"
                />
                <input
                  required
                  placeholder="District name"
                  value={destDistrict}
                  onChange={(e) => setDestDistrict(e.target.value)}
                  className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5"
                />
                <input
                  required
                  type="number"
                  step="any"
                  placeholder="Latitude"
                  value={destLat}
                  onChange={(e) => setDestLat(e.target.value)}
                  className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5"
                />
                <input
                  required
                  type="number"
                  step="any"
                  placeholder="Longitude"
                  value={destLng}
                  onChange={(e) => setDestLng(e.target.value)}
                  className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5"
                />
                <input
                  required
                  type="number"
                  step="any"
                  placeholder="Elevation m"
                  value={destElev}
                  onChange={(e) => setDestElev(e.target.value)}
                  className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5"
                />
                <input
                  required
                  placeholder="Summary"
                  value={destSummary}
                  onChange={(e) => setDestSummary(e.target.value)}
                  className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5"
                />
                <button
                  type="submit"
                  className="col-span-2 rounded-lg bg-cyan-500 py-2 font-semibold text-slate-950"
                >
                  Save Destination
                </button>
              </form>
            </section>

            <section className="lg:col-span-2 rounded-2xl border border-slate-800 bg-slate-900/60 p-4 text-xs">
              <h3 className="mb-3 font-semibold text-white">
                Registered Destinations ({data.destinations.length})
              </h3>
              <div className="max-h-72 overflow-y-auto">
                <table className="w-full text-left font-mono text-[11px]">
                  <thead className="border-b border-slate-800 text-slate-400">
                    <tr>
                      <th className="py-1.5">City</th>
                      <th>Name</th>
                      <th>Category</th>
                      <th>Coords</th>
                      <th>Provenance</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.destinations.map((d) => (
                      <tr key={d.id} className="border-b border-slate-800/50">
                        <td className="py-1.5 text-cyan-300">{d.citySlug}</td>
                        <td className="font-sans text-white">{d.name}</td>
                        <td>{d.category}</td>
                        <td className="text-slate-400">
                          {d.lat.toFixed(4)}, {d.lng.toFixed(4)}
                        </td>
                        <td className="text-emerald-300">{d.provenance}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        )}

        {/* 3. 3D ASSETS */}
        {tab === "assets" && (
          <div className="grid gap-3 md:grid-cols-2">
            {data.assets3d.map((a) => (
              <div key={a.id} className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 text-xs">
                <div className="font-semibold text-white">{a.name}</div>
                <div className="mt-1 font-mono text-[10px] text-cyan-300">
                  {a.citySlug} · {a.assetType} · LOD {a.lodLevels}
                </div>
                <div className="mt-2 text-[11px] text-slate-400">
                  Provenance: <strong className="text-amber-300">{a.provenance}</strong> · License: {a.license}
                </div>
              </div>
            ))}
          </div>
        )}

        {/* 4. AI TELEMETRY LOGS */}
        {tab === "ai" && (
          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 text-xs">
            <h2 className="mb-3 font-semibold text-white">
              Recent Autonomous AI Agent Tool Executions ({data.agentLogs.length})
            </h2>
            {data.agentLogs.length === 0 ? (
              <div className="text-slate-400">No AI executions logged yet.</div>
            ) : (
              <div className="space-y-2">
                {data.agentLogs.map((log) => (
                  <div key={log.id} className="rounded-xl border border-slate-800 bg-slate-950 p-3">
                    <div className="flex items-center justify-between">
                      <span className="font-medium text-white">{log.query}</span>
                      <span className="font-mono text-[10px] text-emerald-300">
                        {log.engine} · {log.durationMs}ms
                      </span>
                    </div>
                    <div className="mt-1 font-mono text-[10px] text-cyan-300">
                      Tools: {log.toolsCalled.join(", ") || "none"}
                    </div>
                    {log.errorMessage && (
                      <div className="mt-1 text-[10px] text-amber-300">Fallback note: {log.errorMessage}</div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* 5. MODERATION & RBAC USERS */}
        {tab === "moderation" && (
          <div className="grid gap-6 lg:grid-cols-2">
            <section className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 text-xs">
              <h2 className="mb-3 flex items-center gap-2 font-semibold text-white">
                <Flag className="h-4 w-4 text-amber-400" />
                User-Submitted Field Reports ({data.reports.length})
              </h2>
              {data.reports.length === 0 ? (
                <div className="text-slate-400">No pending user reports.</div>
              ) : (
                <div className="space-y-2">
                  {data.reports.map((r) => (
                    <div key={r.id} className="rounded-xl border border-slate-800 bg-slate-950 p-3">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-white">{r.locationName}</span>
                        <span className="rounded bg-slate-800 px-2 py-0.5 font-mono text-[10px] uppercase">
                          {r.status}
                        </span>
                      </div>
                      <p className="mt-1 text-slate-300">{r.description}</p>
                      <div className="mt-2 flex items-center justify-between text-[10px] text-slate-400">
                        <span>By {r.submittedBy}</span>
                        {r.status === "pending" && (
                          <div className="flex gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                void postAdminAction(
                                  { action: "moderate_report", reportId: r.id, status: "approved" },
                                  `Approved report for ${r.locationName}.`
                                )
                              }
                              className="inline-flex items-center gap-1 rounded bg-emerald-500/20 px-2 py-1 text-emerald-300"
                            >
                              <Check className="h-3 w-3" /> Approve
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                void postAdminAction(
                                  { action: "moderate_report", reportId: r.id, status: "rejected" },
                                  `Rejected report for ${r.locationName}.`
                                )
                              }
                              className="inline-flex items-center gap-1 rounded bg-red-500/20 px-2 py-1 text-red-300"
                            >
                              <X className="h-3 w-3" /> Reject
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="rounded-2xl border border-slate-800 bg-slate-900/60 p-4 text-xs">
              <h2 className="mb-3 flex items-center gap-2 font-semibold text-white">
                <Users className="h-4 w-4 text-cyan-400" />
                RBAC Users ({data.users.length})
              </h2>
              <div className="space-y-2">
                {data.users.map((u) => (
                  <div
                    key={u.id}
                    className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950 p-3"
                  >
                    <div>
                      <div className="font-medium text-white">{u.name}</div>
                      <div className="font-mono text-[10px] text-slate-400">{u.email}</div>
                    </div>
                    <select
                      aria-label={`Role for ${u.email}`}
                      value={u.role}
                      onChange={(e) =>
                        void postAdminAction(
                          { action: "update_user_role", userId: u.id, role: e.target.value },
                          `Updated role for ${u.email}.`
                        )
                      }
                      className="rounded border border-slate-700 bg-slate-900 px-2 py-1 text-[11px]"
                    >
                      <option value="user">user</option>
                      <option value="moderator">moderator</option>
                      <option value="admin">admin</option>
                    </select>
                  </div>
                ))}
              </div>
            </section>
          </div>
        )}
      </main>
    </div>
  );
}
