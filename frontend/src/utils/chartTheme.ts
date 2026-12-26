import type { CSSProperties } from "react";

export const CHART_COLORS = {
  primary: "var(--rr-chart-primary)",
  secondary: "var(--rr-chart-secondary)",
  accent: "var(--rr-chart-accent)",
  muted: "var(--rr-chart-muted)",
  grid: "var(--rr-chart-grid)",
  tick: "var(--rr-chart-tick)",
};

/** Apple-ish system palette that reads well on both dark and light surfaces. */
export const CHART_PALETTE = [
  "#0a84ff",
  "#5e5ce6",
  "#bf5af2",
  "#64d2ff",
  "#30d158",
  "#ff9f0a",
  "#ff375f",
];

export const CHART_TICK_STYLE = {
  fill: "var(--rr-chart-tick)",
  fontSize: 11,
  fontWeight: 500,
  fontFamily:
    '"SF Pro Text", -apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", system-ui, sans-serif',
};

export const CHART_TOOLTIP_STYLE: CSSProperties = {
  backgroundColor: "var(--rr-tooltip-bg)",
  border: "1px solid var(--rr-tooltip-border)",
  borderRadius: "14px",
  color: "var(--rr-tooltip-ink)",
  fontSize: "12px",
  fontFamily:
    '"SF Pro Text", -apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", system-ui, sans-serif',
  boxShadow: "0 20px 45px -12px rgba(0, 0, 0, 0.45)",
  padding: "10px 12px",
  backdropFilter: "blur(18px)",
  WebkitBackdropFilter: "blur(18px)",
};

export const CHART_TOOLTIP_LABEL_STYLE: CSSProperties = {
  color: "var(--rr-chart-tick)",
  fontSize: "11px",
  marginBottom: "4px",
};

export const CHART_CURSOR_STYLE = {
  fill: "rgb(var(--rr-border-rgb) / 0.045)",
  radius: 8,
};
