import { getDb, type AgentScheduleEntry } from "@/lib/db/database";
import { pgUpsertAgentSchedule } from "@/lib/db/postgres";

export interface BuiltInWorkflowSpec {
  name: string;
  prompt: string;
  intervalMinutes: number;
}

export const BUILTIN_AUTONOMOUS_WORKFLOWS: BuiltInWorkflowSpec[] = [
  {
    name: "Weather Synchronization",
    prompt: "Analyze current live Open-Meteo weather, precipitation, and visibility advisories",
    intervalMinutes: 60,
  },
  {
    name: "Tourism Intelligence",
    prompt: "Discover top attractions and verified local highlights near Dal Lake",
    intervalMinutes: 1440,
  },
  {
    name: "Local Events Discovery",
    prompt: "Summarize verified active local events and public advisories",
    intervalMinutes: 1440,
  },
  {
    name: "City Intelligence Updates",
    prompt: "Analyze current road corridors, traffic coverage status, and OSRM route baseline",
    intervalMinutes: 1440,
  },
  {
    name: "Emergency Contact Verification",
    prompt: "Verify official emergency helplines and nearest hospital readiness",
    intervalMinutes: 10080,
  },
  {
    name: "Seasonal Recommendations",
    prompt: "Draft a weather-grounded seasonal sightseeing plan",
    intervalMinutes: 1440,
  },
  {
    name: "Database Synchronization",
    prompt: "Verify city intelligence bundle freshness and spatial cache synchronization",
    intervalMinutes: 360,
  },
  {
    name: "Application Health Monitoring",
    prompt: "Check live weather and traffic provider availability and advisories",
    intervalMinutes: 30,
  },
  {
    name: "Data Freshness Verification",
    prompt: "Audit cached weather, traffic, and local POI data freshness timestamps",
    intervalMinutes: 1440,
  },
  {
    name: "Failed Execution Recovery",
    prompt: "Review recent city intelligence telemetry and verify recovery status",
    intervalMinutes: 60,
  },
];

export function seedBuiltInAutonomousWorkflows(citySlug = "srinagar"): {
  created: AgentScheduleEntry[];
  skipped: number;
} {
  const db = getDb();
  const existingNames = new Set(db.listAgentSchedules().map((s) => s.name));
  const created: AgentScheduleEntry[] = [];
  let skipped = 0;

  for (const wf of BUILTIN_AUTONOMOUS_WORKFLOWS) {
    if (existingNames.has(wf.name)) {
      skipped += 1;
      continue;
    }
    const sched = db.upsertAgentSchedule({
      name: wf.name,
      citySlug,
      prompt: wf.prompt,
      intervalMinutes: wf.intervalMinutes,
      n8nEnabled: false,
      enabled: true,
    });
    void pgUpsertAgentSchedule(sched);
    created.push(sched);
  }

  return { created, skipped };
}
