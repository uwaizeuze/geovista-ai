"use client";

import type { LucideIcon } from "lucide-react";
import { Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";

export type LayerAvailability = "ready" | "loading" | "unavailable" | "simulated";

interface LayerToggleProps {
  label: string;
  icon: LucideIcon;
  active: boolean;
  availability?: LayerAvailability;
  hint?: string;
  onToggle: () => void;
}

export function LayerToggle({
  label,
  icon: Icon,
  active,
  availability = "ready",
  hint,
  onToggle,
}: LayerToggleProps) {
  const isUnavailable = availability === "unavailable";
  const isSimulated = availability === "simulated";
  const isLoading = availability === "loading";

  return (
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={active}
      title={hint ?? label}
      className={cn(
        "gv-focus group flex w-full items-center justify-between gap-2 rounded-[8px] border px-2.5 py-1.5 text-left text-[12px] transition-all duration-200",
        active && !isUnavailable
          ? isSimulated
            ? "border-[#FBBF24]/45 bg-[#FBBF24]/10 text-amber-100"
            : "border-[#22D3EE]/45 bg-[#22D3EE]/10 text-slate-100"
          : isUnavailable
            ? "border-white/[0.05] bg-white/[0.02] text-slate-500 hover:border-white/10 hover:text-slate-300"
            : "border-white/[0.06] bg-white/[0.02] text-slate-300 hover:border-white/15 hover:bg-white/[0.05] hover:text-white"
      )}
    >
      <span className="flex min-w-0 items-center gap-2">
        <Icon
          strokeWidth={1.65}
          className={cn(
            "h-3.5 w-3.5 shrink-0 transition-colors duration-200",
            active && !isUnavailable
              ? isSimulated
                ? "text-[#FBBF24]"
                : "text-[#22D3EE]"
              : "text-slate-400 group-hover:text-slate-200"
          )}
        />
        <span className="truncate font-normal">{label}</span>
      </span>

      <span className="flex shrink-0 items-center gap-1.5">
        {isLoading && <Loader2 className="h-3 w-3 animate-spin text-[#22D3EE]" />}
        {isUnavailable && (
          <span className="rounded bg-white/[0.06] px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-wider text-slate-400">
            N/A
          </span>
        )}
        {isSimulated && active && (
          <span className="rounded bg-[#FBBF24]/15 px-1.5 py-0.5 font-mono text-[9px] uppercase tracking-wider text-[#FBBF24]">
            SIM
          </span>
        )}
        <span
          className={cn(
            "relative inline-flex h-3.5 w-6 items-center rounded-full border transition-colors duration-200",
            active && !isUnavailable
              ? isSimulated
                ? "border-[#FBBF24]/50 bg-[#FBBF24]/30"
                : "border-[#22D3EE]/50 bg-[#22D3EE]/25"
              : "border-white/10 bg-[#0B1220]"
          )}
        >
          <span
            className={cn(
              "h-2 w-2 rounded-full transition-transform duration-200",
              active && !isUnavailable
                ? isSimulated
                  ? "translate-x-3 bg-[#FBBF24]"
                  : "translate-x-3 bg-[#22D3EE]"
                : "translate-x-0.5 bg-slate-500"
            )}
          />
        </span>
      </span>
    </button>
  );
}
