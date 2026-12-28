import type {
  AuthStatus,
  AuthTokenResponse,
  BillingOverview,
  CheckoutResponse,
  CollectionView,
  CompactDatabaseResponse,
  DashboardStats,
  DetectionResponse,
  DiscoveryResponse,
  DigestGenerateRequest,
  DigestResponse,
  HealthStatus,
  IdeaProposal,
  IntelligenceReport,
  OllamaCheckResult,
  PortalResponse,
  RepositorySearchResponse,
  ResolvedRepository,
  SavedAnalysisSummary,
  SavedDigestSummary,
  SettingsStatus,
  SnapshotPoint,
  SnapshotPurgeResponse,
  SyncResponse,
  TrendItem,
  TrendingResponse,
  UnifiedSearchResponse,
  UserProfile,
} from "../types";

import { triggerBlobDownload } from "../utils/format";

const CSRF_COOKIE = "reporadar_csrf";
const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

function readCookie(name: string): string | null {
  if (typeof document === "undefined") return null;
  try {
    const prefix = `${name}=`;
    for (const part of document.cookie.split(";")) {
      const trimmed = part.trim();
      if (trimmed.startsWith(prefix)) {
        return decodeURIComponent(trimmed.slice(prefix.length));
      }
    }
  } catch {
    return null;
  }
  return null;
}

/** Read the non-HttpOnly CSRF token set by the backend for double-submit validation. */
export function getCsrfToken(): string | null {
  return readCookie(CSRF_COOKIE);
}

function authHeaders(url: string, method: string, extra?: HeadersInit): Record<string, string> {
  const headers: Record<string, string> = {};
  if (extra) {
    new Headers(extra).forEach((value, key) => {
      headers[key] = value;
    });
  }
  // Session cookies are HttpOnly; only the CSRF cookie is readable by JavaScript.
  // Attach it only to same-origin relative API calls, and only for mutations.
  if (url.startsWith("/api/") && MUTATING_METHODS.has(method.toUpperCase())) {
    const csrf = getCsrfToken();
    if (csrf) {
      headers["X-CSRF-Token"] = csrf;
    }
  }
  return headers;
}

function extractErrorMessage(body: unknown, status: number): string {
  if (body && typeof body === "object" && "detail" in body) {
    const detail = (body as { detail?: unknown }).detail;
    if (typeof detail === "string") return detail;
    if (Array.isArray(detail)) {
      return detail
        .map((d: { msg?: string }) => d.msg || "Validation error")
        .join("; ");
    }
  }
  return `Request failed (${status})`;
}

/** Error carrying the HTTP status, so callers never have to parse the message. */
export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = "ApiError";
  }
}

let unauthorizedHandler: (() => void) | null = null;

/** Called when a protected endpoint answers 401 (no session, or an expired one). */
export function onUnauthorized(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

async function throwForStatus(url: string, res: Response): Promise<never> {
  const body = await res.json().catch(() => ({ detail: res.statusText }));
  // /api/auth/* answers 401 for wrong credentials, which is not an expired session.
  if (res.status === 401 && !url.startsWith("/api/auth/")) unauthorizedHandler?.();
  throw new ApiError(extractErrorMessage(body, res.status), res.status);
}

const NETWORK_ERROR_MESSAGE =
  "Cannot reach the REPORADAR API server. Verify the backend service is running and accessible.";

export async function downloadAuthenticated(url: string, fallbackFilename: string): Promise<void> {
  if (!url.startsWith("/api/")) {
    throw new Error("Refusing to download from an unexpected endpoint.");
  }
  let res: Response;
  try {
    res = await fetch(url, {
      method: "GET",
      credentials: "include",
      headers: authHeaders(url, "GET"),
    });
  } catch {
    throw new Error(NETWORK_ERROR_MESSAGE);
  }
  if (!res.ok) await throwForStatus(url, res);
  const disposition = res.headers.get("content-disposition") || "";
  const match = disposition.match(/filename="?([^";]+)"?/i);
  const rawName = match?.[1] || fallbackFilename;
  const blob = await res.blob();
  triggerBlobDownload(rawName, blob);
}

const pendingGets = new Map<string, Promise<unknown>>();

/**
 * Identical GETs already in flight share one response. This spares the GitHub quota when a view
 * mounts twice (React StrictMode) or two components ask for the same data. Mutations drop the
 * shared requests, so data read after a change is never the answer from before it.
 */
async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const method = (options?.method || "GET").toUpperCase();
  if (method !== "GET") {
    pendingGets.clear();
    try {
      return await send<T>(url, method, options);
    } finally {
      pendingGets.clear();
    }
  }
  const shared = pendingGets.get(url) as Promise<T> | undefined;
  if (shared) return shared;
  const pending = send<T>(url, method, options).finally(() => {
    if (pendingGets.get(url) === pending) pendingGets.delete(url);
  });
  pendingGets.set(url, pending);
  return pending;
}

async function send<T>(url: string, method: string, options?: RequestInit): Promise<T> {
  const headers = authHeaders(url, method, options?.headers);
  if (options?.body !== undefined && !("Content-Type" in headers) && !("content-type" in headers)) {
    headers["Content-Type"] = "application/json";
  }
  let res: Response;
  try {
    res = await fetch(url, {
      ...options,
      method,
      credentials: "include",
      headers,
    });
  } catch {
    throw new Error(NETWORK_ERROR_MESSAGE);
  }
  if (!res.ok) await throwForStatus(url, res);
  return res.json() as Promise<T>;
}

export const api = {
  getHealth: () => request<HealthStatus>("/api/health"),
  getDashboard: () => request<DashboardStats>("/api/dashboard"),
  getTrending: (params: URLSearchParams) =>
    request<TrendingResponse>(`/api/trending?${params.toString()}`),
  searchRepositories: (params: URLSearchParams) =>
    request<RepositorySearchResponse>(`/api/repositories/search?${params.toString()}`),
  discoverRepositories: (params: URLSearchParams) =>
    request<DiscoveryResponse>(`/api/repositories/discover?${params.toString()}`),
  detectRepository: (q: string) =>
    request<DetectionResponse>(`/api/repositories/detect?q=${encodeURIComponent(q)}`),
  resolveRepository: (q: string) =>
    request<ResolvedRepository>(`/api/repositories/resolve?q=${encodeURIComponent(q)}`),
  searchAllRepositories: (params: URLSearchParams) =>
    request<UnifiedSearchResponse>(`/api/repositories/search-all?${params.toString()}`),
  getRepoSnapshots: (repoId: number) =>
    request<SnapshotPoint[]>(`/api/trending/${repoId}/snapshots`),
  syncTrending: (payload: {
    period: string;
    language?: string;
    category?: string;
    min_stars: number;
    per_page: number;
    force?: boolean;
  }) =>
    request<SyncResponse>("/api/trending/sync", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  listSavedAnalyses: () => request<SavedAnalysisSummary[]>("/api/intelligence"),
  getIntelligence: (owner: string, name: string, refresh = false, useOllama = false) =>
    request<IntelligenceReport>(
      `/api/intelligence/${encodeURIComponent(owner)}/${encodeURIComponent(name)}?refresh=${refresh}&use_ollama=${useOllama}`
    ),
  getTrends: () => request<TrendItem[]>("/api/trends"),
  generateIdeas: (repo_full_names: string[], use_ollama = false) =>
    request<IdeaProposal[]>("/api/ideas/generate", {
      method: "POST",
      body: JSON.stringify({ repo_full_names, use_ollama }),
    }),
  getCollections: () => request<CollectionView[]>("/api/collections"),
  createCollection: (name: string, description: string) =>
    request<CollectionView>("/api/collections", {
      method: "POST",
      body: JSON.stringify({ name, description }),
    }),
  deleteCollection: (collectionId: number) =>
    request<{ status: string }>(`/api/collections/${collectionId}`, {
      method: "DELETE",
    }),
  addToCollection: (collectionId: number, repo_id: number, notes: string) =>
    request<{ status: string }>(`/api/collections/${collectionId}/items`, {
      method: "POST",
      body: JSON.stringify({ repo_id, notes }),
    }),
  removeFromCollection: (collectionId: number, repoId: number) =>
    request<{ status: string }>(`/api/collections/${collectionId}/items/${repoId}`, {
      method: "DELETE",
    }),
  getSettingsStatus: () => request<SettingsStatus>("/api/settings/status"),
  checkOllama: () => request<OllamaCheckResult>("/api/settings/ollama-check"),
  purgeSnapshots: (keep_days: number, keep_latest_per_repo: number) =>
    request<SnapshotPurgeResponse>("/api/settings/maintenance/purge-snapshots", {
      method: "POST",
      body: JSON.stringify({ keep_days, keep_latest_per_repo, confirm: true }),
    }),
  compactDatabase: () =>
    request<CompactDatabaseResponse>("/api/settings/maintenance/compact", {
      method: "POST",
    }),
  generateDigest: (payload: DigestGenerateRequest) =>
    request<DigestResponse>("/api/digests/generate", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  listDigests: () => request<SavedDigestSummary[]>("/api/digests"),
  getDigest: (digestId: number) => request<DigestResponse>(`/api/digests/${digestId}`),
  deleteDigest: (digestId: number) =>
    request<{ status: string }>(`/api/digests/${digestId}`, {
      method: "DELETE",
    }),
  getBillingOverview: () => request<BillingOverview>("/api/billing/plans"),
  createCheckout: (plan: "pro" = "pro") =>
    request<CheckoutResponse>("/api/billing/checkout", {
      method: "POST",
      body: JSON.stringify({ plan }),
    }),
  openBillingPortal: () =>
    request<PortalResponse>("/api/billing/portal", {
      method: "POST",
    }),
  getAuthStatus: () => request<AuthStatus>("/api/auth/status"),
  setup: (email: string, password: string) =>
    request<AuthTokenResponse>("/api/auth/setup", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    }),
  login: (email: string, password: string) =>
    request<AuthTokenResponse>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    }),
  logout: () =>
    request<{ status: string }>("/api/auth/logout", {
      method: "POST",
    }),
  changePassword: (current_password: string, new_password: string) =>
    request<{ status: string }>("/api/auth/change-password", {
      method: "POST",
      body: JSON.stringify({ current_password, new_password }),
    }),
  getMe: () => request<UserProfile>("/api/auth/me"),
};
