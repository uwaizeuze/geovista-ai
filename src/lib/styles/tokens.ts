/**
 * Centralized GeoVista AI Design Token System
 * Principle: The Map Is The Product. The Interface Is The Control System.
 */
export const GEOVISTA_TOKENS = {
  colors: {
    bgMain: "#080D16",
    bgSecondary: "#0F172A",
    surfaceElevated: "#162131",
    surfaceGlass: "rgba(15, 23, 42, 0.84)",
    surfaceGlassDense: "rgba(8, 13, 22, 0.92)",
    surfaceSubtle: "rgba(22, 33, 49, 0.72)",

    textPrimary: "#F8FAFC",
    textSecondary: "#CBD5E1",
    textMuted: "#94A3B8",
    textSubtle: "#64748B",

    cyan: "#22D3EE",
    teal: "#06B6D4",
    softBlue: "#3B82F6",
    navBlue: "#3B82F6",
    activeGreen: "#34D399",
    warningAmber: "#F59E0B",
    criticalRed: "#EF4444",

    borderSubtle: "rgba(255, 255, 255, 0.08)",
    borderHover: "rgba(255, 255, 255, 0.16)",
    borderActiveCyan: "rgba(34, 211, 238, 0.48)",
    borderSimulation: "rgba(245, 158, 11, 0.45)",
  },
  spacing: {
    viewportInset: "14px",
    panelPadding: "14px",
    compactGap: "8px",
    sectionGap: "12px",
    placeCardLeftOpen: "19.5rem",
    placeCardLeftCollapsed: "4.75rem",
    bottomSheetOffset: "4.5rem",
  },
  radius: {
    panel: "14px",
    card: "10px",
    control: "8px",
    pill: "9999px",
  },
  typography: {
    sans: 'var(--font-geist-sans), "Inter", ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
    mono: 'var(--font-geist-mono), "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
  },
  shadows: {
    glassPanel:
      "0 16px 40px -12px rgba(2, 6, 23, 0.72), 0 1px 0 0 rgba(255, 255, 255, 0.05) inset",
    floatingControl:
      "0 8px 24px -6px rgba(2, 6, 23, 0.65), 0 1px 0 0 rgba(255, 255, 255, 0.06) inset",
    activeGlowCyan: "0 0 20px -6px rgba(34, 211, 238, 0.35)",
  },
  animation: {
    fastMs: 180,
    normalMs: 220,
    panelMs: 280,
    easing: "cubic-bezier(0.22, 1, 0.36, 1)",
  },
} as const;
