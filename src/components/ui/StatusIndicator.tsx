"use client";

import { cn } from "@/lib/utils";

export type IndicatorTone = "live" | "info" | "warning" | "critical" | "muted" | "simulated";

interface StatusIndicatorProps {
  tone?: IndicatorTone;
  label?: string;
  pulse?: boolean;
  className?: string;
}

const TONE_CLASSES: Record<IndicatorTone, { pill: string; dot: string }> = {
  live: {
    pill: "border-[#34D399]/30 bg-[#34D399]/10 text-[#34D399]",
    dot: "bg-[#34D399]",
  },
  info: {
    pill: "border-[#22D3EE]/35 bg-[#22D3EE]/10 text-[#22D3EE]",
    dot: "bg-[#22D3EE]",
  },
  warning: {
    pill: "border-[#FBBF24]/35 bg-[#FBBF24]/10 text-[#FBBF24]",
    dot: "bg-[#FBBF24]",
  },
  critical: {
    pill: "border-[#F87171]/35 bg-[#F87171]/10 text-[#F87171]",
    dot: "bg-[#F87171]",
  },
  simulated: {
    pill: "border-[#FBBF24]/40 bg-[#FBBF24]/12 text-[#FBBF24]",
    dot: "bg-[#FBBF24]",
  },
  muted: {
    pill: "border-white/10 bg-white/[0.04] text-slate-400",
    dot: "bg-slate-400",
  },
};

export function StatusIndicator({
  tone = "live",
  label,
  pulse = false,
  className,
}: StatusIndicatorProps) {
  const styles = TONE_CLASSES[tone];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] font-medium tracking-wide uppercase",
        styles.pill,
        className
      )}
    >
      <span className="relative flex h-1.5 w-1.5">
        {pulse && (
          <span
            className={cn(
              "absolute inline-flex h-full w-full animate-ping rounded-full opacity-75",
              styles.dot
            )}
          />
        )}
        <span className={cn("relative inline-flex h-1.5 w-1.5 rounded-full", styles.dot)} />
      </span>
      {label && <span className="tabular-data">{label}</span>}
    </span>
  );
}
