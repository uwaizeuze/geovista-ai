"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, ExternalLink, MapPin, PawPrint, Phone, ShieldAlert } from "lucide-react";
import {
  ANIMAL_RESCUE_CATEGORIES,
  triageAnimalRescueIncident,
  type RescueOrganizationCandidate,
} from "@/lib/safety/animal-rescue-types";
import type { RescueReportRecord } from "@/lib/db/database";
import { cn } from "@/lib/utils";

interface AnimalRescuePanelProps {
  lat: number;
  lng: number;
  citySlug: string;
  locationLabel: string;
  offline: boolean;
  onShowOrgOnMap?: (org: { name: string; lat: number; lng: number }) => void;
}

const inputCls =
  "gv-focus w-full rounded-lg border border-white/15 bg-[#0B1220] px-2.5 py-2 text-xs text-slate-100 placeholder:text-slate-500";
const btnCls =
  "gv-focus inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg border border-white/15 px-3 text-xs font-semibold text-slate-100 transition hover:bg-white/10 disabled:opacity-50";

export function AnimalRescuePanel({
  lat,
  lng,
  citySlug,
  locationLabel,
  offline,
  onShowOrgOnMap,
}: AnimalRescuePanelProps) {
  const [category, setCategory] = useState<string>("injured_stray");
  const [animalType, setAnimalType] = useState("");
  const [description, setDescription] = useState("");
  const [locationOverride, setLocationOverride] = useState<string | null>(null);
  const customLocation = locationOverride ?? locationLabel;
  const [reporterContact, setReporterContact] = useState("");
  const [consentGiven, setConsentGiven] = useState(false);

  const reqKey = `${lat.toFixed(4)}:${lng.toFixed(4)}:${citySlug}:${category}`;
  const [orgsResult, setOrgsResult] = useState<{ key: string; orgs: RescueOrganizationCandidate[] }>({
    key: "",
    orgs: [],
  });
  const orgs = orgsResult.orgs;
  const loadingOrgs = !offline && orgsResult.key !== reqKey;
  const [selectedOrgId, setSelectedOrgId] = useState<string>("");

  const [reviewing, setReviewing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<{
    record: RescueReportRecord;
    dispatchHonestyNote: string;
  } | null>(null);

  useEffect(() => {
    if (offline) return;
    let cancelled = false;
    const qs = new URLSearchParams({
      mode: "orgs",
      lat: lat.toFixed(4),
      lng: lng.toFixed(4),
      citySlug,
      category,
    });
    fetch(`/api/safety/rescue-reports?${qs.toString()}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { organizations?: RescueOrganizationCandidate[] } | null) => {
        if (!cancelled) {
          const list = data?.organizations ?? [];
          setOrgsResult({ key: reqKey, orgs: list });
          setSelectedOrgId((prev) => prev || list[0]?.id || "");
        }
      })
      .catch(() => {
        if (!cancelled) setOrgsResult((prev) => ({ key: reqKey, orgs: prev.orgs }));
      });
    return () => {
      cancelled = true;
    };
  }, [lat, lng, citySlug, category, offline, reqKey]);

  const triagePreview = triageAnimalRescueIncident({
    category,
    animalType: animalType || "animal",
    description: description || category,
  });

  const selectedOrg = orgs.find((o) => o.id === selectedOrgId) ?? orgs[0] ?? null;

  async function submitReport(confirmedByUser: boolean) {
    setErrorMsg(null);
    if (animalType.trim().length < 2 || description.trim().length < 10) {
      setErrorMsg("Enter the animal type and at least 10 characters describing what happened.");
      return;
    }
    if (confirmedByUser && !consentGiven) {
      setErrorMsg("Please check consent to confirm reviewing the rescue report details.");
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch("/api/safety/rescue-reports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          citySlug,
          category,
          animalType: animalType.trim(),
          description: description.trim(),
          lat,
          lng,
          locationLabel: customLocation.trim() || locationLabel,
          organizationId: selectedOrg?.id ?? null,
          organizationName: selectedOrg?.name ?? null,
          organizationPhone: selectedOrg?.phone ?? null,
          reporterContact: reporterContact.trim() || null,
          consentGiven,
          confirmedByUser,
        }),
      });
      const json = (await res.json()) as {
        error?: string;
        record?: RescueReportRecord;
        dispatchHonestyNote?: string;
      };
      if (!res.ok || !json.record) {
        throw new Error(json.error ?? `Failed to save report (${res.status})`);
      }
      setOutcome({
        record: json.record,
        dispatchHonestyNote: json.dispatchHonestyNote ?? "",
      });
      setReviewing(false);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not record rescue report.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="space-y-3"
      onPointerDown={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      {/* Safety & Wildlife Warning Banner */}
      <div
        className={cn(
          "rounded-xl border p-3 text-xs",
          triagePreview.isWildlife
            ? "border-amber-400/50 bg-amber-500/12 text-amber-100"
            : "border-cyan-400/30 bg-cyan-500/10 text-cyan-100"
        )}
      >
        <div className="flex items-start gap-2">
          {triagePreview.isWildlife ? (
            <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
          ) : (
            <PawPrint className="mt-0.5 h-4 w-4 shrink-0 text-cyan-300" aria-hidden="true" />
          )}
          <div className="space-y-1">
            <p className="font-semibold">
              {triagePreview.isWildlife
                ? "Wildlife Emergency Safety Protocol"
                : "Animal Rescue & Veterinary Guidance"}
            </p>
            <p className="leading-relaxed text-slate-200">{triagePreview.safetyGuidance}</p>
          </div>
        </div>
      </div>

      {/* Nearby Veterinary Hospitals, Animal Shelters & Govt 1962 */}
      <section aria-label="Nearby veterinary and rescue services" className="space-y-2">
        <div className="flex items-center justify-between">
          <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-300">
            <PawPrint className="h-3.5 w-3.5 text-amber-300" aria-hidden="true" />
            Verified Vet &amp; Rescue Contacts ({orgs.length})
          </h3>
          {loadingOrgs && <span className="text-[11px] text-cyan-300">Searching Overpass…</span>}
        </div>

        <div className="gv-scroll max-h-48 space-y-1.5 overflow-y-auto">
          {orgs.map((org) => (
            <article
              key={org.id}
              className={cn(
                "rounded-xl border p-2.5 text-xs transition",
                selectedOrg?.id === org.id
                  ? "border-amber-400/45 bg-amber-500/10"
                  : "border-white/10 bg-[#162131]"
              )}
            >
              <div className="flex items-start justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setSelectedOrgId(org.id)}
                  className="min-w-0 text-left"
                >
                  <p className="font-semibold text-slate-100">{org.name}</p>
                  <p className="text-[11px] text-slate-400">
                    {org.orgType.replaceAll("_", " ")}
                    {org.distanceKm !== null ? ` · ${org.distanceKm} km` : ""} · {org.supportedAnimals}
                  </p>
                  {org.address && <p className="text-[11px] text-slate-400">{org.address}</p>}
                  <p className="text-[10px] text-slate-500">Source: {org.source} · Verified {org.verifiedOn}</p>
                </button>
                <div className="flex shrink-0 flex-col items-end gap-1">
                  {org.phone ? (
                    <a
                      href={`tel:${org.phone}`}
                      onClick={(e) => e.stopPropagation()}
                      className="inline-flex items-center gap-1 rounded-lg border border-emerald-400/40 bg-emerald-500/15 px-2 py-1 font-mono text-[11px] font-semibold text-emerald-200 hover:bg-emerald-500/25"
                    >
                      <Phone className="h-3 w-3" /> {org.phone}
                    </a>
                  ) : (
                    <span className="rounded border border-white/10 px-1.5 py-0.5 text-[10px] text-slate-400">
                      Phone unverified
                    </span>
                  )}
                  {org.website && (
                    <a
                      href={org.website}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={(e) => e.stopPropagation()}
                      className="inline-flex items-center gap-0.5 text-[10px] text-cyan-300 hover:underline"
                    >
                      Official site <ExternalLink className="h-2.5 w-2.5" />
                    </a>
                  )}
                  {org.lat !== null && org.lng !== null && onShowOrgOnMap && (
                    <button
                      type="button"
                      onClick={() => onShowOrgOnMap({ name: org.name, lat: org.lat!, lng: org.lng! })}
                      className="inline-flex items-center gap-0.5 text-[10px] text-slate-300 hover:text-cyan-200"
                    >
                      <MapPin className="h-2.5 w-2.5" /> Map
                    </button>
                  )}
                </div>
              </div>
            </article>
          ))}
        </div>
      </section>

      {/* Rescue Incident Reporting Form (Approval-Gated) */}
      <section aria-label="Animal rescue incident form" className="space-y-2.5 rounded-xl border border-white/10 bg-[#162131] p-3">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-semibold text-slate-100">Prepare Animal Rescue Report</h3>
          <span className="rounded-full border border-white/15 px-2 py-0.5 font-mono text-[10px] uppercase text-amber-200">
            Triage: {triagePreview.urgency}
          </span>
        </div>

        <label className="block text-[11px] text-slate-300">
          Incident Category
          <select
            className={cn(inputCls, "mt-1")}
            value={category}
            onChange={(e) => setCategory(e.target.value)}
          >
            {ANIMAL_RESCUE_CATEGORIES.map((c) => (
              <option key={c.id} value={c.id}>
                {c.label}
              </option>
            ))}
          </select>
        </label>

        <label className="block text-[11px] text-slate-300">
          Animal Type
          <input
            type="text"
            className={cn(inputCls, "mt-1")}
            value={animalType}
            onChange={(e) => setAnimalType(e.target.value)}
            placeholder="e.g. Stray dog, injured kite/bird, cow, wild bear"
          />
        </label>

        <label className="block text-[11px] text-slate-300">
          Location Landmark / Coordinates
          <input
            type="text"
            className={cn(inputCls, "mt-1")}
            value={customLocation}
            onChange={(e) => setLocationOverride(e.target.value)}
          />
        </label>

        <label className="block text-[11px] text-slate-300">
          Condition &amp; Hazard Description
          <textarea
            rows={2}
            className={cn(inputCls, "mt-1")}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Describe visible injury, road hazards, or whether it is trapped (min 10 chars)…"
          />
        </label>

        <label className="block text-[11px] text-slate-300">
          Reporter Contact (Optional — redacted in audit logs)
          <input
            type="tel"
            className={cn(inputCls, "mt-1")}
            value={reporterContact}
            onChange={(e) => setReporterContact(e.target.value)}
            placeholder="+91… (never shared publicly)"
          />
        </label>

        <label className="flex items-start gap-2 text-[11px] text-slate-300">
          <input
            type="checkbox"
            checked={consentGiven}
            onChange={(e) => setConsentGiven(e.target.checked)}
            className="mt-0.5 accent-amber-400"
          />
          <span>
            I understand GeoVista records this report locally and does NOT automatically dispatch rescue teams. Direct calls to 1962 / 112 / responders are required for live dispatch.
          </span>
        </label>

        {errorMsg && (
          <p role="alert" className="rounded-lg border border-rose-400/35 bg-rose-500/15 px-2.5 py-1.5 text-[11px] text-rose-200">
            {errorMsg}
          </p>
        )}

        {!reviewing ? (
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={submitting}
              onClick={() => setReviewing(true)}
              className={cn(btnCls, "border-amber-400/45 bg-amber-500/15 text-amber-100 hover:bg-amber-500/25")}
            >
              Review Report Before Confirmation
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={() => void submitReport(false)}
              className={btnCls}
            >
              Save Draft
            </button>
          </div>
        ) : (
          <div className="space-y-2 rounded-lg border border-amber-400/40 bg-[#0B1220] p-2.5 text-[11px]">
            <p className="flex items-center gap-1.5 font-semibold text-amber-200">
              <AlertTriangle className="h-3.5 w-3.5" /> Confirm Rescue Report Submission
            </p>
            <p className="text-slate-300">
              <strong>Category:</strong> {category} · <strong>Animal:</strong> {animalType || "Unspecified"} ·{" "}
              <strong>Target:</strong> {selectedOrg?.name ?? "None selected"}
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={submitting}
                onClick={() => void submitReport(true)}
                className={cn(btnCls, "border-emerald-400/45 bg-emerald-500/20 text-emerald-100")}
              >
                {submitting ? "Recording…" : "Confirm & Record Report"}
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={() => setReviewing(false)}
                className={btnCls}
              >
                Edit
              </button>
            </div>
          </div>
        )}

        {outcome && (
          <div role="status" className="rounded-lg border border-emerald-400/35 bg-emerald-500/10 p-2.5 text-[11px] text-emerald-100">
            <p className="font-semibold">
              Status: <span className="uppercase">{outcome.record.status.replaceAll("_", " ")}</span> ({outcome.record.id})
            </p>
            <p className="mt-1 text-slate-200">{outcome.dispatchHonestyNote}</p>
          </div>
        )}
      </section>
    </div>
  );
}
