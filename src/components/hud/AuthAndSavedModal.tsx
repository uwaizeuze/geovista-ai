"use client";

import { useState } from "react";
import { X, LogIn, LogOut, Bookmark, Flag, MapPin } from "lucide-react";
import type { DestinationRecord } from "@/lib/types/geo";

interface SavedEntry {
  id: string;
  destinationId: string;
  notes: string;
  destination?: DestinationRecord;
}

interface AuthAndSavedModalProps {
  open: boolean;
  citySlug: string;
  currentUser: { id: string; email: string; name: string; role: string } | null;
  savedLocations: SavedEntry[];
  onClose: () => void;
  onAuthChanged: () => Promise<void>;
  onSelectSaved: (dest: DestinationRecord) => void;
}

export function AuthAndSavedModal({
  open,
  citySlug,
  currentUser,
  savedLocations,
  onClose,
  onAuthChanged,
  onSelectSaved,
}: AuthAndSavedModalProps) {
  const [tab, setTab] = useState<"account" | "saved" | "report">(
    currentUser ? "saved" : "account"
  );
  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("explorer@geovista.ai");
  const [password, setPassword] = useState("explorer-pass-2026");
  const [name, setName] = useState("");
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Field report state
  const [reportLoc, setReportLoc] = useState("");
  const [reportCat, setReportCat] = useState("road_condition");
  const [reportDesc, setReportDesc] = useState("");

  if (!open) return null;

  const submitAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setStatusMsg(null);
    try {
      const endpoint = mode === "login" ? "/api/auth/login" : "/api/auth/register";
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          mode === "login" ? { email, password } : { email, password, name }
        ),
      });
      const json = await res.json();
      if (!res.ok) {
        setStatusMsg(json.error || "Authentication failed");
        return;
      }
      await onAuthChanged();
      setStatusMsg("Signed in cleanly.");
      setTab("saved");
    } finally {
      setBusy(false);
    }
  };

  const handleLogout = async () => {
    await fetch("/api/auth/logout", { method: "POST" });
    await onAuthChanged();
    setTab("account");
  };

  const submitReport = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setStatusMsg(null);
    try {
      const res = await fetch("/api/reports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          citySlug,
          locationName: reportLoc,
          category: reportCat,
          description: reportDesc,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        setStatusMsg(json.error || "Could not submit report");
        return;
      }
      setReportLoc("");
      setReportDesc("");
      setStatusMsg(json.note || "Report submitted for moderator review.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-label="Account, Saved Places, and Field Reports"
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#080C14]/80 p-4 backdrop-blur-md"
    >
      <div className="gv-glass-dense w-full max-w-lg rounded-[14px] p-5 text-slate-100">
        <div className="flex items-center justify-between border-b border-white/[0.08] pb-3">
          <div className="flex gap-1.5 text-xs font-medium">
            <button
              type="button"
              onClick={() => setTab("account")}
              className={`rounded-[8px] px-3 py-1.5 transition-colors ${tab === "account" ? "border border-[#22D3EE]/45 bg-[#22D3EE]/12 text-[#22D3EE]" : "text-slate-400 hover:text-white"}`}
            >
              Account
            </button>
            <button
              type="button"
              onClick={() => setTab("saved")}
              className={`rounded-[8px] px-3 py-1.5 transition-colors ${tab === "saved" ? "border border-[#22D3EE]/45 bg-[#22D3EE]/12 text-[#22D3EE]" : "text-slate-400 hover:text-white"}`}
            >
              Saved Places ({savedLocations.length})
            </button>
            <button
              type="button"
              onClick={() => setTab("report")}
              className={`rounded-[8px] px-3 py-1.5 transition-colors ${tab === "report" ? "border border-[#22D3EE]/45 bg-[#22D3EE]/12 text-[#22D3EE]" : "text-slate-400 hover:text-white"}`}
            >
              Submit Report
            </button>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="gv-focus rounded-[6px] p-1 text-slate-400 hover:bg-white/[0.06] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {statusMsg && (
          <div className="mt-3 rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-3 py-2 text-xs text-cyan-200">
            {statusMsg}
          </div>
        )}

        {tab === "account" && (
          <div className="mt-4">
            {currentUser ? (
              <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-900/70 p-4 text-xs">
                <div>
                  <div className="text-slate-400">Signed in as</div>
                  <div className="text-sm font-semibold text-white">{currentUser.name}</div>
                  <div className="font-mono text-[11px] text-cyan-300">
                    {currentUser.email} · role: {currentUser.role}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleLogout}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-3 py-1.5 text-xs text-slate-200 hover:bg-slate-800"
                >
                  <LogOut className="h-3.5 w-3.5" /> Sign Out
                </button>
              </div>
            ) : (
              <form onSubmit={submitAuth} className="space-y-3 text-xs">
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setMode("login")}
                    className={`rounded-lg px-3 py-1 ${mode === "login" ? "bg-slate-800 text-white" : "text-slate-400"}`}
                  >
                    Sign In
                  </button>
                  <button
                    type="button"
                    onClick={() => setMode("register")}
                    className={`rounded-lg px-3 py-1 ${mode === "register" ? "bg-slate-800 text-white" : "text-slate-400"}`}
                  >
                    Create Account
                  </button>
                </div>

                {mode === "register" && (
                  <input
                    type="text"
                    required
                    placeholder="Full name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-slate-100"
                  />
                )}
                <input
                  type="email"
                  required
                  placeholder="Email address"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-slate-100"
                />
                <input
                  type="password"
                  required
                  placeholder="Password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-slate-100"
                />

                <div className="rounded-lg bg-slate-900/80 p-2.5 text-[11px] text-slate-400">
                  Demo Explorer credentials pre-filled (<code>explorer@geovista.ai</code>). Admins sign in via{" "}
                  <code>ADMIN_EMAIL</code> / <code>ADMIN_PASSWORD</code>.
                </div>

                <button
                  type="submit"
                  disabled={busy}
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-emerald-500 to-cyan-500 py-2 font-semibold text-slate-950"
                >
                  <LogIn className="h-3.5 w-3.5" />
                  {mode === "login" ? "Sign In" : "Register Explorer Account"}
                </button>
              </form>
            )}
          </div>
        )}

        {tab === "saved" && (
          <div className="mt-4 space-y-2 text-xs">
            {savedLocations.length === 0 ? (
              <div className="rounded-xl border border-slate-800 bg-slate-900/50 p-6 text-center text-slate-400">
                <Bookmark className="mx-auto mb-2 h-5 w-5 text-slate-500" />
                {currentUser
                  ? "No saved locations yet. Click any 3D landmark and press Save."
                  : "Sign in to bookmark Srinagar and global destinations."}
              </div>
            ) : (
              savedLocations.map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  onClick={() => {
                    if (entry.destination) {
                      onSelectSaved(entry.destination);
                      onClose();
                    }
                  }}
                  className="flex w-full items-center justify-between rounded-xl border border-slate-800 bg-slate-900/75 px-3 py-2.5 text-left hover:border-cyan-400/50"
                >
                  <div>
                    <div className="font-medium text-white">
                      {entry.destination?.name ?? entry.destinationId}
                    </div>
                    <div className="text-[11px] text-slate-400">
                      {entry.destination?.districtName}
                    </div>
                  </div>
                  <MapPin className="h-4 w-4 text-emerald-400" />
                </button>
              ))
            )}
          </div>
        )}

        {tab === "report" && (
          <form onSubmit={submitReport} className="mt-4 space-y-3 text-xs">
            <p className="text-[11px] text-slate-400">
              Submit a local condition observation (road closure, accessibility, or landmark update). Reports stay{" "}
              <strong>pending moderation</strong> until verified by an admin.
            </p>
            <input
              type="text"
              required
              placeholder="Location / Road name (e.g. Boulevard Road near Ghat 7)"
              value={reportLoc}
              onChange={(e) => setReportLoc(e.target.value)}
              className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-slate-100"
            />
            <select
              value={reportCat}
              onChange={(e) => setReportCat(e.target.value)}
              className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-slate-100"
            >
              <option value="road_condition">Road Condition / Disruption</option>
              <option value="weather_observation">Local Weather Observation</option>
              <option value="landmark_update">Landmark Hours / Update</option>
              <option value="accessibility">Accessibility Note</option>
            </select>
            <textarea
              required
              rows={3}
              minLength={10}
              placeholder="Observed detail (minimum 10 characters)..."
              value={reportDesc}
              onChange={(e) => setReportDesc(e.target.value)}
              className="w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-slate-100"
            />
            <button
              type="submit"
              disabled={busy}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-amber-400 py-2 font-semibold text-slate-950 hover:bg-amber-300"
            >
              <Flag className="h-3.5 w-3.5" /> Submit for Moderation
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
