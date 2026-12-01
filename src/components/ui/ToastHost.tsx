"use client";

import { useEffect } from "react";
import { CheckCircle2, AlertTriangle, Info, X } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";

export interface GeoToast {
  id: string;
  title: string;
  detail?: string;
  tone?: "info" | "success" | "warning";
}

interface ToastHostProps {
  toasts: GeoToast[];
  onDismiss: (id: string) => void;
}

export function ToastHost({ toasts, onDismiss }: ToastHostProps) {
  useEffect(() => {
    if (toasts.length === 0) return;
    const timers = toasts.map((t) =>
      setTimeout(() => {
        onDismiss(t.id);
      }, 3600)
    );
    return () => timers.forEach(clearTimeout);
  }, [toasts, onDismiss]);

  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed left-1/2 top-[68px] z-50 flex w-[min(340px,calc(100vw-32px))] -translate-x-1/2 flex-col gap-2"
    >
      <AnimatePresence>
        {toasts.map((t) => {
          const Icon =
            t.tone === "success"
              ? CheckCircle2
              : t.tone === "warning"
                ? AlertTriangle
                : Info;
          const iconColor =
            t.tone === "success"
              ? "text-[#34D399]"
              : t.tone === "warning"
                ? "text-[#FBBF24]"
                : "text-[#22D3EE]";
          return (
            <motion.div
              key={t.id}
              initial={{ opacity: 0, y: -8, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -8, scale: 0.97 }}
              transition={{ duration: 0.2 }}
              className="gv-glass-dense pointer-events-auto flex items-start gap-2.5 rounded-[10px] px-3 py-2.5 text-xs shadow-xl"
            >
              <Icon className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${iconColor}`} />
              <div className="min-w-0 flex-1">
                <div className="font-medium text-slate-100">{t.title}</div>
                {t.detail && <div className="mt-0.5 text-[11px] text-slate-400">{t.detail}</div>}
              </div>
              <button
                type="button"
                onClick={() => onDismiss(t.id)}
                aria-label="Dismiss notification"
                className="rounded p-0.5 text-slate-500 hover:bg-white/5 hover:text-slate-200"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
}
