"use client";

import { useCallback, useEffect, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  Activity,
  Bot,
  CalendarClock,
  CheckCircle2,
  Clock,
  Compass,
  Cpu,
  Play,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Workflow,
  X,
  XCircle,
} from "lucide-react";
import type {
  AgentApprovalEntry,
  AgentLogEntry,
  AgentRunStepEntry,
  AgentScheduleEntry,
  AgentTaskEntry,
} from "@/lib/db/database";
import type { ZeroCostQuotaProviderStatus } from "@/lib/ai/zero-cost";
import type { DataSourceHealth } from "@/lib/types/geo";
import { cn } from "@/lib/utils";
import { GlassPanel } from "@/components/ui/GlassPanel";
import { PanelGrip } from "@/components/ui/PanelGrip";
import { UserAgentHub } from "@/components/automation/UserAgentHub";

interface ControlCenterSnapshot {
  tasks: AgentTaskEntry[];
  runs: AgentRunStepEntry[];
  schedules: AgentScheduleEntry[];
  approvals: AgentApprovalEntry[];
  recentLogs: AgentLogEntry[];
  providers: DataSourceHealth[];
  quota: {
    freeOnlyMode: boolean;
    estimatedMonthlyCostInr: number;
    providers: ZeroCostQuotaProviderStatus[];
  };
  n8n: {
    configured: boolean;
    webhookHost: string | null;
    hmacSigned?: boolean;
    apiKeyConfigured?: boolean;
  };
  n8nControlPlane?: {
    apiConfigured: boolean;
    reachable: boolean;
    workflowsCount: number;
    activeWorkflowsCount: number;
    recentExecutionsCount: number;
    workflows: Array<{ id: string; name: string; active: boolean }>;
    error: string | null;
  };
  operatorAuthorized?: boolean;
  dueSchedulesCount?: number;
  timestamp: string;
}

type HubExperience = "user" | "admin";
type HubTab = "tasks" | "schedules" | "approvals" | "quotas";

interface AgentControlCenterProps {
  citySlug: string;
  cityName: string;
  currentUserRole?: string | null;
  onFlyToCoords?: (lng: number, lat: number, name?: string) => void;
  onOpenEmergency?: (query: string) => void;
  onOpenIntelTab?: (tab: "weather" | "traffic" | "discover" | "all") => void;
  onClose: () => void;
}

function formatPlainSummary(raw: string): string {
  return raw
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/\*\*(.*?)\*\*/g, "$1")
    .replace(/\*(.*?)\*/g, "$1")
    .replace(/`(.*?)`/g, "$1")
    .replace(/\n{2,}/g, "\n")
    .trim();
}

const PRESET_GOALS = [
  "Discover hotels near Dal Lake under ₹3,000 for 2 adults.",
  "Plan a 3-day Srinagar itinerary within ₹20,000 budget.",
  "Verify official emergency helplines and veterinary rescue near Dal Lake.",
];

export function AgentControlCenter({
  citySlug,
  cityName,
  currentUserRole,
  onFlyToCoords,
  onOpenEmergency,
  onOpenIntelTab,
  onClose,
}: AgentControlCenterProps) {
  const reducedMotion = useReducedMotion();
  const [experience, setExperience] = useState<HubExperience>("user");
  const [tab, setTab] = useState<HubTab>("tasks");
  const [snapshot, setSnapshot] = useState<ControlCenterSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [agentModeOn, setAgentModeOn] = useState(true);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const [goal, setGoal] = useState("");
  const [requireApproval, setRequireApproval] = useState(false);
  const [dispatchN8n, setDispatchN8n] = useState(false);

  const [schedName, setSchedName] = useState("");
  const [schedPrompt, setSchedPrompt] = useState("");
  const [schedInterval, setSchedInterval] = useState(60);
  const [schedN8n, setSchedN8n] = useState(false);

  const loadSnapshot = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/automation/control-center");
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as ControlCenterSnapshot;
      setSnapshot(json);
    } catch {
      setStatusMsg("Could not refresh Agent Control Center telemetry.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/automation/control-center")
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return (await res.json()) as ControlCenterSnapshot;
      })
      .then((json) => {
        if (!cancelled) setSnapshot(json);
      })
      .catch(() => {
        if (!cancelled) setStatusMsg("Could not refresh Agent Control Center telemetry.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!agentModeOn || !snapshot || !snapshot.schedules.some((s) => s.enabled)) return;
    let cancelled = false;
    const tickTimer = setInterval(() => {
      if (cancelled || running) return;
      fetch("/api/automation/tick", { method: "POST" })
        .then(async (res) => (res.ok ? ((await res.json()) as { executedCount?: number }) : null))
        .then((tickJson) => {
          if (!cancelled && tickJson && (tickJson.executedCount ?? 0) > 0) {
            setStatusMsg(`Autonomous Agent executed ${tickJson.executedCount} scheduled workflow(s).`);
            void loadSnapshot();
          }
        })
        .catch(() => {
          // Non-blocking background schedule tick
        });
    }, 30_000);
    return () => {
      cancelled = true;
      clearInterval(tickTimer);
    };
  }, [agentModeOn, running, snapshot, loadSnapshot]);

  async function postAction(payload: Record<string, unknown>, successText?: string) {
    setRunning(true);
    setStatusMsg(null);
    try {
      const res = await fetch("/api/automation/control-center", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = (await res.json()) as { error?: string; n8nMessage?: string | null };
      if (!res.ok) throw new Error(json.error ?? `Action failed (${res.status})`);
      if (json.n8nMessage) {
        setStatusMsg(`${successText ?? "Completed."} ${json.n8nMessage}`);
      } else if (successText) {
        setStatusMsg(successText);
      }
      await loadSnapshot();
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : "Automation action failed.");
    } finally {
      setRunning(false);
    }
  }

  const pendingApprovals = snapshot?.approvals.filter((a) => a.status === "pending").length ?? 0;
  const isOperator =
    Boolean(snapshot?.operatorAuthorized) || currentUserRole === "admin" || currentUserRole === "moderator";

  return (
    <motion.aside
      aria-label="GeoVista Agent Hub and Control Center"
      onPointerDown={(e) => e.stopPropagation()}
      onTouchStart={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      initial={reducedMotion ? { opacity: 1 } : { opacity: 0, x: 18, scale: 0.99 }}
      animate={{ opacity: 1, x: 0, scale: 1 }}
      exit={reducedMotion ? { opacity: 0 } : { opacity: 0, x: 18, scale: 0.99 }}
      transition={{ duration: reducedMotion ? 0 : 0.2, ease: [0.22, 1, 0.36, 1] }}
      className="pointer-events-auto fixed bottom-[64px] left-2 right-2 z-40 flex max-h-[78dvh] flex-col md:bottom-auto md:left-auto md:right-4 md:top-[108px] md:max-h-[calc(100dvh-180px)] md:w-[464px] lg:top-[68px] lg:max-h-[calc(100dvh-148px)]"
    >
      <GlassPanel className="flex max-h-full flex-col overflow-hidden border-cyan-400/20">
        <div className="flex items-center justify-between gap-1.5 border-b border-white/[0.08] px-3 py-2">
          <div className="flex min-w-0 items-center gap-2">
            <PanelGrip label="agent hub" />
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-cyan-400/35 bg-cyan-400/12 text-cyan-300">
              <Bot className="h-4 w-4" aria-hidden="true" />
            </div>
            <div className="min-w-0">
              <h2 className="truncate text-xs font-semibold uppercase tracking-[0.08em] text-white">
                {experience === "user" ? "Travel & SOS Agent Hub" : "Admin Control Center"}
              </h2>
              <p className="truncate font-mono text-[10px] text-slate-400">
                {cityName} · {snapshot?.quota.freeOnlyMode ? "₹0 Free Mode" : "Native Engine"}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {experience === "admin" && (
              <button
                type="button"
                onClick={() => setAgentModeOn((prev) => !prev)}
                aria-pressed={agentModeOn}
                title="Toggle background workflow polling"
                className={cn(
                  "gv-focus hidden items-center gap-1 rounded-lg border px-2 py-1 text-[10px] font-semibold transition sm:inline-flex",
                  agentModeOn
                    ? "border-emerald-400/40 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25"
                    : "border-white/15 bg-white/[0.04] text-slate-400 hover:text-slate-200"
                )}
              >
                <span className={cn("h-1.5 w-1.5 rounded-full", agentModeOn ? "bg-emerald-400" : "bg-slate-500")} />
                Auto {agentModeOn ? "ON" : "OFF"}
              </button>
            )}
            <button
              type="button"
              onClick={() => void loadSnapshot()}
              disabled={loading || running}
              aria-label="Refresh agent telemetry"
              className="gv-focus rounded-lg p-1.5 text-slate-400 transition hover:bg-white/[0.06] hover:text-cyan-300 disabled:opacity-50"
            >
              <RefreshCw className={cn("h-3.5 w-3.5", (loading || running) && "animate-spin")} />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close agent hub"
              className="gv-focus rounded-lg p-1.5 text-slate-400 transition hover:bg-white/[0.06] hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Two-Tier Experience Switcher */}
        <div className="grid grid-cols-2 gap-1 border-b border-white/[0.07] bg-[#0B1220] px-2 py-1.5 text-[11px]">
          <button
            type="button"
            onClick={() => setExperience("user")}
            aria-pressed={experience === "user"}
            className={cn(
              "gv-focus flex min-h-8 items-center justify-center gap-1.5 rounded-lg font-semibold transition",
              experience === "user"
                ? "bg-cyan-400/15 text-cyan-200 ring-1 ring-cyan-400/40"
                : "text-slate-400 hover:bg-white/[0.05] hover:text-slate-200"
            )}
          >
            <Compass className="h-3.5 w-3.5 shrink-0" /> Travel Hub
          </button>
          <button
            type="button"
            onClick={() => setExperience("admin")}
            aria-pressed={experience === "admin"}
            className={cn(
              "gv-focus flex min-h-8 items-center justify-center gap-1.5 rounded-lg font-semibold transition",
              experience === "admin"
                ? "bg-indigo-400/15 text-indigo-200 ring-1 ring-indigo-400/40"
                : "text-slate-400 hover:bg-white/[0.05] hover:text-slate-200"
            )}
          >
            <Cpu className="h-3.5 w-3.5 shrink-0" /> Admin Ops
          </button>
        </div>

        {/* Admin Ops Sub-Tabs */}
        {experience === "admin" && (
          <div className="grid grid-cols-2 gap-1 border-b border-white/[0.07] bg-[#080D16]/60 p-1.5 text-[11px] sm:grid-cols-4">
            {(
              [
                { id: "tasks", label: "Tasks", icon: Cpu },
                { id: "schedules", label: "Workflows", icon: CalendarClock },
                { id: "approvals", label: `Approvals${pendingApprovals ? ` (${pendingApprovals})` : ""}`, icon: ShieldAlert },
                { id: "quotas", label: "Quotas", icon: Activity },
              ] as const
            ).map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={cn(
                  "gv-focus flex min-h-8 items-center justify-center gap-1 rounded-lg px-2 py-1 font-medium transition-colors",
                  tab === id
                    ? "bg-cyan-400/15 text-cyan-200 ring-1 ring-cyan-400/35"
                    : "text-slate-400 hover:bg-white/[0.05] hover:text-slate-200"
                )}
              >
                <Icon className="h-3 w-3 shrink-0" aria-hidden="true" />
                <span className="truncate">{label}</span>
              </button>
            ))}
          </div>
        )}

        {statusMsg && (
          <div role="status" className="border-b border-cyan-400/20 bg-cyan-400/10 px-3.5 py-2 text-[11px] text-cyan-100">
            {statusMsg}
          </div>
        )}

        <div className="gv-scroll flex-1 space-y-3 overflow-y-auto p-3 text-xs">
          {experience === "user" ? (
            <UserAgentHub
              citySlug={citySlug}
              cityName={cityName}
              onFlyToCoords={onFlyToCoords}
              onOpenEmergency={onOpenEmergency}
              onOpenIntelTab={onOpenIntelTab}
            />
          ) : loading && !snapshot ? (
            <div className="space-y-2" role="status" aria-label="Loading agent telemetry">
              <div className="h-20 animate-pulse rounded-xl bg-white/[0.06]" />
              <div className="h-16 animate-pulse rounded-xl bg-white/[0.05]" />
              <div className="h-16 animate-pulse rounded-xl bg-white/[0.04]" />
            </div>
          ) : (
            <AnimatePresence mode="wait">
              {!isOperator && (
                <div className="rounded-xl border border-amber-400/35 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-100">
                  Operator logs &amp; internal webhook diagnostics are hidden for standard users. Sign in as an Admin/Moderator in Saved Places to inspect full logs.
                </div>
              )}
              {tab === "tasks" && (
                <motion.div
                  key="tab-tasks"
                  initial={reducedMotion ? false : { opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
                  transition={{ duration: reducedMotion ? 0 : 0.16 }}
                  className="space-y-3"
                >
                  {/* Launch Autonomous Task */}
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!goal.trim() || running) return;
                      void postAction(
                        { action: "run_task", goal: goal.trim(), citySlug, requireApproval, dispatchN8n },
                        "LangGraph task finished."
                      ).then(() => setGoal(""));
                    }}
                    className="space-y-2 rounded-xl border border-white/10 bg-[#0B1220] p-3"
                  >
                    <label htmlFor="agent-goal-input" className="block text-[11px] font-semibold text-slate-200">
                      Run Autonomous LangGraph Mission ({cityName})
                    </label>
                    <textarea
                      id="agent-goal-input"
                      rows={2}
                      value={goal}
                      onChange={(e) => setGoal(e.target.value)}
                      placeholder="Describe a geospatial research, routing, or safety verification task…"
                      className="gv-focus w-full rounded-lg border border-white/10 bg-[#080D16] px-2.5 py-2 text-xs text-slate-100 placeholder:text-slate-500"
                    />
                    <div className="flex flex-wrap gap-1">
                      {PRESET_GOALS.map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => setGoal(preset)}
                          className="rounded-md border border-white/[0.08] bg-white/[0.03] px-2 py-1 text-[10px] text-slate-300 transition hover:border-cyan-400/35 hover:text-cyan-200"
                        >
                          {preset.slice(0, 34)}…
                        </button>
                      ))}
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <div className="flex flex-wrap gap-3 text-[11px] text-slate-300">
                        <label className="flex items-center gap-1.5">
                          <input
                            type="checkbox"
                            checked={requireApproval}
                            onChange={(e) => setRequireApproval(e.target.checked)}
                            className="accent-cyan-400"
                          />
                          Require approval
                        </label>
                        {snapshot?.n8n.configured && (
                          <label
                            className="flex items-center gap-1.5"
                            title="Forward completed task to external n8n webhook"
                          >
                            <input
                              type="checkbox"
                              checked={dispatchN8n}
                              onChange={(e) => setDispatchN8n(e.target.checked)}
                              className="accent-cyan-400"
                            />
                            Trigger n8n
                          </label>
                        )}
                      </div>
                      <button
                        type="submit"
                        disabled={running || goal.trim().length < 3}
                        className="gv-focus inline-flex items-center gap-1.5 rounded-lg bg-cyan-400 px-3 py-1.5 text-xs font-semibold text-slate-950 transition hover:bg-cyan-300 disabled:opacity-45"
                      >
                        <Play className="h-3 w-3" /> {running ? "Executing…" : "Run Agent"}
                      </button>
                    </div>
                  </form>

                  {/* Persistent Task Execution History */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      <span>Execution History ({snapshot?.tasks.length ?? 0})</span>
                      <span>Runs: {snapshot?.runs.length ?? 0}</span>
                    </div>
                    {(snapshot?.tasks.length ?? 0) === 0 ? (
                      <p className="rounded-xl border border-white/10 bg-[#101826] p-3 text-slate-400">
                        No persistent LangGraph tasks recorded yet. Run a mission above to observe real execution traces.
                      </p>
                    ) : (
                      snapshot?.tasks.slice(0, 8).map((task) => (
                        <article
                          key={task.id}
                          className="rounded-xl border border-white/10 bg-[#101826] p-2.5 transition-colors hover:border-cyan-400/30"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <p className="font-medium text-slate-100">{task.goal}</p>
                            <span
                              className={cn(
                                "shrink-0 rounded-full border px-1.5 py-0.5 font-mono text-[10px]",
                                task.status === "completed"
                                  ? "border-emerald-400/35 bg-emerald-500/10 text-emerald-200"
                                  : task.status === "awaiting_approval" || task.status === "running" || task.status === "planning"
                                    ? "border-amber-400/35 bg-amber-500/10 text-amber-200"
                                    : task.status === "cancelled"
                                      ? "border-slate-400/35 bg-slate-500/15 text-slate-300"
                                      : "border-rose-400/35 bg-rose-500/10 text-rose-200"
                              )}
                            >
                              {task.status}
                            </span>
                          </div>
                          {task.resultSummary && (
                            <p className="mt-1 line-clamp-3 whitespace-pre-line text-[11px] leading-relaxed text-slate-300">
                              {formatPlainSummary(task.resultSummary)}
                            </p>
                          )}
                          <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-[10px] text-slate-400">
                            <span>{task.engine}</span>
                            <span>· {task.durationMs} ms</span>
                            <span>· validation: {task.validationStatus}</span>
                            {task.toolsCalled.length > 0 && <span>· tools: {task.toolsCalled.join(", ")}</span>}
                          </div>
                          {(task.status === "failed" ||
                            task.status === "cancelled" ||
                            task.status === "quota_exhausted" ||
                            task.status === "awaiting_approval" ||
                            task.status === "running" ||
                            task.status === "planning") && (
                            <div className="mt-2 flex flex-wrap gap-1.5">
                              {(task.status === "failed" ||
                                task.status === "cancelled" ||
                                task.status === "quota_exhausted") && (
                                <button
                                  type="button"
                                  disabled={running}
                                  onClick={() =>
                                    void postAction(
                                      { action: "retry_task", id: task.id },
                                      "Retried task completed."
                                    )
                                  }
                                  className="gv-focus inline-flex items-center gap-1 rounded border border-cyan-400/35 bg-cyan-400/10 px-2 py-0.5 text-[10px] font-medium text-cyan-200 hover:bg-cyan-400/20 disabled:opacity-45"
                                >
                                  <RefreshCw className="h-2.5 w-2.5" /> Retry
                                </button>
                              )}
                              {(task.status === "awaiting_approval" ||
                                task.status === "running" ||
                                task.status === "planning") && (
                                <button
                                  type="button"
                                  disabled={running}
                                  onClick={() =>
                                    void postAction(
                                      { action: "cancel_task", id: task.id },
                                      "Task cancelled."
                                    )
                                  }
                                  className="gv-focus inline-flex items-center gap-1 rounded border border-rose-400/35 bg-rose-500/10 px-2 py-0.5 text-[10px] font-medium text-rose-200 hover:bg-rose-500/20 disabled:opacity-45"
                                >
                                  <XCircle className="h-2.5 w-2.5" /> Cancel
                                </button>
                              )}
                            </div>
                          )}
                        </article>
                      ))
                    )}
                  </div>
                </motion.div>
              )}

              {tab === "schedules" && (
                <motion.div
                  key="tab-schedules"
                  initial={reducedMotion ? false : { opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
                  transition={{ duration: reducedMotion ? 0 : 0.16 }}
                  className="space-y-3"
                >
                  {/* Native Zero-Cost Automation & Optional External n8n Card */}
                  <div className="rounded-xl border border-white/10 bg-[#0B1220] p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5 font-semibold text-slate-100">
                        <Workflow className="h-4 w-4 text-cyan-300" />
                        {snapshot?.n8n.configured ? "External n8n Connected" : "GeoVista Native Automation"}
                      </span>
                      <span
                        className={cn(
                          "rounded-full border px-2 py-0.5 font-mono text-[10px]",
                          snapshot?.n8n.configured
                            ? "border-emerald-400/35 bg-emerald-500/10 text-emerald-200"
                            : "border-emerald-400/35 bg-emerald-500/10 text-emerald-200"
                        )}
                      >
                        {snapshot?.n8n.configured ? snapshot.n8n.webhookHost : "₹0/mo Forever"}
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] text-slate-400">
                      {snapshot?.n8n.configured
                        ? "Connected via N8N_WEBHOOK_URL. Supports X-Webhook-Secret and HMAC-SHA256 X-GeoVista-Signature."
                        : "Runs built-in LangGraph + GitHub Actions schedules & signed /api/automation/webhook/geovista-agent with ₹0 cost and no trial expiry. External n8n is optional."}
                    </p>
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap gap-1.5 font-mono text-[10px]">
                        <span
                          className={cn(
                            "rounded border px-1.5 py-0.5",
                            snapshot?.n8n.hmacSigned
                              ? "border-emerald-400/30 bg-emerald-500/10 text-emerald-200"
                              : "border-white/10 bg-white/[0.04] text-slate-400"
                          )}
                        >
                          {snapshot?.n8n.hmacSigned ? "HMAC Secret Ready" : "Secret Missing"}
                        </span>
                        {snapshot?.n8n.configured && (
                          <span
                            className={cn(
                              "rounded border px-1.5 py-0.5",
                              snapshot?.n8n.apiKeyConfigured
                                ? "border-cyan-400/30 bg-cyan-500/10 text-cyan-200"
                                : "border-white/10 bg-white/[0.04] text-slate-400"
                            )}
                          >
                            {snapshot?.n8n.apiKeyConfigured ? "API Key Configured" : "Webhook-Only Auth"}
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          disabled={running}
                          onClick={() => void postAction({ action: "seed_builtin_workflows", citySlug })}
                          className="gv-focus inline-flex items-center gap-1 rounded-md border border-emerald-400/35 bg-emerald-500/12 px-2 py-1 text-[11px] font-medium text-emerald-100 hover:bg-emerald-500/20 disabled:opacity-45"
                        >
                          <Plus className="h-3 w-3" /> Load Free Workflows ({10})
                        </button>
                        <button
                          type="button"
                          disabled={running}
                          onClick={() => void postAction({ action: "run_due_schedules" })}
                          className="gv-focus inline-flex items-center gap-1 rounded-md border border-cyan-400/35 bg-cyan-400/12 px-2 py-1 text-[11px] font-medium text-cyan-100 hover:bg-cyan-400/20 disabled:opacity-45"
                        >
                          <Play className="h-3 w-3" /> Run Due
                        </button>
                        {snapshot?.n8n.configured && (
                          <button
                            type="button"
                            disabled={running}
                            onClick={() => void postAction({ action: "test_n8n", citySlug })}
                            className="gv-focus inline-flex items-center gap-1 rounded-md border border-cyan-400/35 bg-cyan-400/12 px-2 py-1 text-[11px] font-medium text-cyan-100 hover:bg-cyan-400/20 disabled:opacity-45"
                          >
                            <Activity className="h-3 w-3" /> Test Webhook
                          </button>
                        )}
                        {snapshot?.n8n.configured && snapshot?.n8n.apiKeyConfigured && (
                          <button
                            type="button"
                            disabled={running}
                            onClick={() => void postAction({ action: "sync_n8n_workflows" })}
                            className="gv-focus inline-flex items-center gap-1 rounded-md border border-emerald-400/35 bg-emerald-500/12 px-2 py-1 text-[11px] font-medium text-emerald-100 hover:bg-emerald-500/20 disabled:opacity-45"
                          >
                            <Workflow className="h-3 w-3" /> Deploy Workflows
                          </button>
                        )}
                      </div>
                    </div>
                    {snapshot?.n8nControlPlane?.apiConfigured && (
                      <p className="mt-2 border-t border-white/[0.06] pt-1.5 font-mono text-[10px] text-slate-300">
                        {snapshot.n8nControlPlane.reachable
                          ? `n8n REST API: ${snapshot.n8nControlPlane.workflowsCount} workflows (${snapshot.n8nControlPlane.activeWorkflowsCount} active) · ${snapshot.n8nControlPlane.recentExecutionsCount} executions`
                          : `n8n REST API: ${snapshot.n8nControlPlane.error ?? "Offline"}`}
                      </p>
                    )}
                  </div>

                  {/* Create Workflow Schedule */}
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!schedName.trim() || !schedPrompt.trim() || running) return;
                      void postAction(
                        {
                          action: "create_schedule",
                          name: schedName.trim(),
                          citySlug,
                          prompt: schedPrompt.trim(),
                          intervalMinutes: schedInterval,
                          n8nEnabled: schedN8n,
                          enabled: true,
                        },
                        "Workflow schedule saved."
                      ).then(() => {
                        setSchedName("");
                        setSchedPrompt("");
                      });
                    }}
                    className="space-y-2 rounded-xl border border-white/10 bg-[#0B1220] p-3"
                  >
                    <p className="font-semibold text-slate-200">Create Automated Workflow</p>
                    <input
                      type="text"
                      value={schedName}
                      onChange={(e) => setSchedName(e.target.value)}
                      placeholder="Workflow name (e.g., Dal Lake Morning Weather Brief)"
                      className="gv-focus w-full rounded-lg border border-white/10 bg-[#080D16] px-2.5 py-1.5 text-xs text-slate-100"
                    />
                    <input
                      type="text"
                      value={schedPrompt}
                      onChange={(e) => setSchedPrompt(e.target.value)}
                      placeholder="Agent instruction to run"
                      className="gv-focus w-full rounded-lg border border-white/10 bg-[#080D16] px-2.5 py-1.5 text-xs text-slate-100"
                    />
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="flex items-center gap-1.5 text-[11px] text-slate-300">
                        Every
                        <select
                          value={schedInterval}
                          onChange={(e) => setSchedInterval(Number(e.target.value))}
                          className="rounded border border-white/10 bg-[#080D16] px-1.5 py-1 text-xs text-slate-100"
                        >
                          {[15, 30, 60, 180, 720, 1440].map((m) => (
                            <option key={m} value={m}>
                              {m}m
                            </option>
                          ))}
                        </select>
                      </label>
                      {snapshot?.n8n.configured && (
                        <label className="flex items-center gap-1.5 text-[11px] text-slate-300">
                          <input
                            type="checkbox"
                            checked={schedN8n}
                            onChange={(e) => setSchedN8n(e.target.checked)}
                            className="accent-cyan-400"
                          />
                          Forward to n8n
                        </label>
                      )}
                      <button
                        type="submit"
                        disabled={running || !schedName.trim() || !schedPrompt.trim()}
                        className="gv-focus inline-flex items-center gap-1 rounded-lg border border-cyan-400/40 bg-cyan-400/15 px-2.5 py-1.5 text-xs font-medium text-cyan-100 hover:bg-cyan-400/25 disabled:opacity-45"
                      >
                        <Plus className="h-3.5 w-3.5" /> Add
                      </button>
                    </div>
                  </form>

                  {/* Saved Schedules */}
                  <div className="space-y-2">
                    {(snapshot?.schedules.length ?? 0) === 0 ? (
                      <p className="rounded-xl border border-white/10 bg-[#101826] p-3 text-slate-400">
                        No scheduled workflows saved yet.
                      </p>
                    ) : (
                      snapshot?.schedules.map((s) => (
                        <article key={s.id} className="rounded-xl border border-white/10 bg-[#101826] p-2.5">
                          <div className="flex items-start justify-between gap-2">
                            <div>
                              <p className="font-semibold text-slate-100">{s.name}</p>
                              <p className="text-[11px] text-slate-400">{s.prompt}</p>
                            </div>
                            <span className="font-mono text-[10px] text-cyan-300">{s.intervalMinutes}m</span>
                          </div>
                          <div className="mt-2 flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              disabled={running}
                              onClick={() => void postAction({ action: "run_schedule", id: s.id }, `Executed "${s.name}".`)}
                              className="gv-focus inline-flex items-center gap-1 rounded-md border border-cyan-400/35 bg-cyan-400/12 px-2 py-1 text-[11px] text-cyan-100 hover:bg-cyan-400/20"
                            >
                              <Play className="h-3 w-3" /> Run now
                            </button>
                            <button
                              type="button"
                              disabled={running}
                              onClick={() => void postAction({ action: "toggle_schedule", id: s.id, enabled: !s.enabled })}
                              className="gv-focus rounded-md border border-white/10 px-2 py-1 text-[11px] text-slate-300 hover:bg-white/10"
                            >
                              {s.enabled ? "Pause" : "Resume"}
                            </button>
                            <button
                              type="button"
                              disabled={running}
                              onClick={() => void postAction({ action: "delete_schedule", id: s.id }, "Schedule deleted.")}
                              aria-label={`Delete ${s.name}`}
                              className="gv-focus ml-auto rounded-md p-1 text-slate-400 hover:bg-rose-500/15 hover:text-rose-300"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                          {s.lastRunAt && (
                            <p className="mt-1 flex items-center gap-1 font-mono text-[10px] text-slate-500">
                              <Clock className="h-3 w-3" /> Last run {new Date(s.lastRunAt).toLocaleString()}
                            </p>
                          )}
                        </article>
                      ))
                    )}
                  </div>
                </motion.div>
              )}

              {tab === "approvals" && (
                <motion.div
                  key="tab-approvals"
                  initial={reducedMotion ? false : { opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
                  transition={{ duration: reducedMotion ? 0 : 0.16 }}
                  className="space-y-2"
                >
                  {(snapshot?.approvals.length ?? 0) === 0 ? (
                    <p className="rounded-xl border border-white/10 bg-[#101826] p-3 text-slate-400">
                      No human-in-the-loop approvals pending. Enable &ldquo;Require approval&rdquo; on any task to review outputs before external dispatch.
                    </p>
                  ) : (
                    snapshot?.approvals.map((appr) => (
                      <article key={appr.id} className="rounded-xl border border-white/10 bg-[#101826] p-3">
                        <div className="flex items-start justify-between gap-2">
                          <p className="font-semibold text-slate-100">{appr.summary}</p>
                          <span
                            className={cn(
                              "shrink-0 rounded-full border px-1.5 py-0.5 font-mono text-[10px]",
                              appr.status === "approved"
                                ? "border-emerald-400/35 bg-emerald-500/10 text-emerald-200"
                                : appr.status === "rejected"
                                  ? "border-rose-400/35 bg-rose-500/10 text-rose-200"
                                  : "border-amber-400/35 bg-amber-500/10 text-amber-200"
                            )}
                          >
                            {appr.status}
                          </span>
                        </div>
                        <p className="mt-1 font-mono text-[10px] text-slate-400">
                          Action: {appr.actionType} · Task: {appr.taskId}
                        </p>
                        {appr.status === "pending" && (
                          <div className="mt-2.5 flex gap-2">
                            <button
                              type="button"
                              disabled={running}
                              onClick={() => void postAction({ action: "resolve_approval", id: appr.id, decision: "approved" }, "Approval executed.")}
                              className="gv-focus inline-flex items-center gap-1 rounded-lg border border-emerald-400/40 bg-emerald-500/15 px-2.5 py-1.5 text-xs font-medium text-emerald-100 hover:bg-emerald-500/25"
                            >
                              <CheckCircle2 className="h-3.5 w-3.5" /> Approve
                            </button>
                            <button
                              type="button"
                              disabled={running}
                              onClick={() => void postAction({ action: "resolve_approval", id: appr.id, decision: "rejected" }, "Approval rejected.")}
                              className="gv-focus inline-flex items-center gap-1 rounded-lg border border-rose-400/40 bg-rose-500/15 px-2.5 py-1.5 text-xs font-medium text-rose-100 hover:bg-rose-500/25"
                            >
                              <XCircle className="h-3.5 w-3.5" /> Reject
                            </button>
                          </div>
                        )}
                      </article>
                    ))
                  )}
                </motion.div>
              )}

              {tab === "quotas" && (
                <motion.div
                  key="tab-quotas"
                  initial={reducedMotion ? false : { opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={reducedMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
                  transition={{ duration: reducedMotion ? 0 : 0.16 }}
                  className="space-y-3"
                >
                  <div className="flex items-center justify-between rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-3 py-2.5">
                    <div className="flex items-center gap-2">
                      <ShieldCheck className="h-4 w-4 text-emerald-300" />
                      <div>
                        <p className="font-semibold text-emerald-100">
                          {snapshot?.quota.freeOnlyMode ? "FREE_ONLY_MODE Active" : "Standard Provider Mode"}
                        </p>
                        <p className="text-[11px] text-emerald-200/80">
                          Estimated infrastructure & API spend: ₹{snapshot?.quota.estimatedMonthlyCostInr ?? 0}/mo
                        </p>
                      </div>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      Free-Tier Request Budgets
                    </p>
                    {snapshot?.quota.providers.map((p) => {
                      const pct = Math.min(100, Math.round((p.usedToday / Math.max(1, p.dailyBudget)) * 100));
                      return (
                        <div key={p.providerId} className="rounded-lg border border-white/[0.08] bg-[#101826] p-2">
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="font-medium text-slate-100">{p.providerId}</span>
                            <span
                              className={cn(
                                "font-mono text-[10px]",
                                p.status === "available" ? "text-emerald-300" : "text-amber-300"
                              )}
                            >
                              {p.usedToday}/{p.dailyBudget} ({p.status})
                            </span>
                          </div>
                          <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-white/10">
                            <div
                              className={cn("h-full transition-all", p.status === "available" ? "bg-cyan-400" : "bg-amber-400")}
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                          {p.lastReason && <p className="mt-1 text-[10px] text-amber-200">{p.lastReason}</p>}
                        </div>
                      );
                    })}
                  </div>

                  <div className="space-y-1.5">
                    <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      Live Provider Telemetry
                    </p>
                    {snapshot?.providers.map((prov) => (
                      <div key={prov.id} className="flex items-center justify-between rounded-lg border border-white/[0.06] bg-[#0B1220] px-2.5 py-1.5 text-[11px]">
                        <span className="text-slate-200">{prov.name}</span>
                        <span className="font-mono text-[10px] text-slate-400">
                          {prov.status} · {prov.requestsCount} req / {prov.cacheHitsCount} hits
                        </span>
                      </div>
                    ))}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          )}
        </div>
      </GlassPanel>
    </motion.aside>
  );
}
