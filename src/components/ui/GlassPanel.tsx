"use client";

import type { HTMLAttributes, ReactNode } from "react";
import { cn } from "@/lib/utils";

interface GlassPanelProps extends HTMLAttributes<HTMLDivElement> {
  children: ReactNode;
  dense?: boolean;
  active?: boolean;
}

export function GlassPanel({
  children,
  dense = false,
  active = false,
  className,
  ...props
}: GlassPanelProps) {
  return (
    <div
      className={cn(
        dense ? "gv-glass-dense" : "gv-glass",
        "rounded-[14px] text-slate-100 transition-colors duration-200",
        active && "border-[#22D3EE]/45 shadow-[0_0_22px_-6px_rgba(34,211,238,0.3)]",
        className
      )}
      {...props}
    >
      {children}
    </div>
  );
}
