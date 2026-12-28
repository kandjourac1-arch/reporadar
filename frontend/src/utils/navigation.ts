export type NavKey =
  | "dashboard"
  | "trending"
  | "intelligence"
  | "trends"
  | "ideas"
  | "collections"
  | "digest"
  | "billing"
  | "account"
  | "settings";

export const VALID_NAV_KEYS: readonly NavKey[] = [
  "dashboard",
  "trending",
  "intelligence",
  "trends",
  "ideas",
  "collections",
  "digest",
  "billing",
  "account",
  "settings",
] as const;

export interface RouteState {
  active: NavKey;
  repo: string;
}

export function isNavKey(value: string | null | undefined): value is NavKey {
  if (!value) return false;
  return (VALID_NAV_KEYS as readonly string[]).includes(value);
}

/**
 * Reads the current navigation tab and optional selected repository from a query string.
 * Safe to call in SSR/test environments when passed an explicit search string.
 */
export function parseRouteSearch(search: string): RouteState {
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  const rawTab = params.get("tab")?.trim().toLowerCase();
  const active: NavKey = isNavKey(rawTab) ? rawTab : "dashboard";
  const repo = params.get("repo")?.trim() ?? "";
  return { active, repo };
}

/**
 * Builds a clean query string for the given navigation state.
 * Returns "" for the default dashboard route with no repo selected.
 */
export function buildRouteSearch(active: NavKey, repo = ""): string {
  const params = new URLSearchParams();
  if (active !== "dashboard") {
    params.set("tab", active);
  }
  if (active === "intelligence" && repo.trim()) {
    params.set("repo", repo.trim());
  }
  const qs = params.toString();
  return qs ? `?${qs}` : "";
}
