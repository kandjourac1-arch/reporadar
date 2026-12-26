import type { CSSProperties } from "react";

export const CHART_COLORS = {
  primary: "var(--rr-chart-primary)",
  accent: "var(--rr-chart-accent)",
  muted: "var(--rr-chart-muted)",
  grid: "var(--rr-chart-grid)",
  tick: "var(--rr-chart-tick)",
};

export const CHART_TICK_STYLE = {
  fill: "var(--rr-chart-tick)",
  fontSize: 10,
  fontFamily: '"Cascadia Mono", "SFMono-Regular", Consolas, ui-monospace, monospace',
};

export const CHART_TOOLTIP_STYLE: CSSProperties = {
  backgroundColor: "var(--rr-tooltip-bg)",
  border: "1px solid var(--rr-tooltip-border)",
  borderRadius: "10px",
  color: "var(--rr-tooltip-ink)",
  fontSize: "11px",
  fontFamily: '"Cascadia Mono", "SFMono-Regular", Consolas, ui-monospace, monospace',
  boxShadow: "0 14px 35px rgba(0, 0, 0, 0.24)",
  padding: "8px 10px",
};

export const CHART_CURSOR_STYLE = {
  fill: "rgb(var(--rr-subtle-rgb) / 0.7)",
  stroke: "var(--rr-chart-grid)",
};
