import type {
  AuthStatus,
  AuthTokenResponse,
  BillingOverview,
  CollectionView,
  DashboardStats,
  DigestGenerateRequest,
  DigestResponse,
  IdeaProposal,
  IntelligenceReport,
  OllamaCheckResult,
  SavedAnalysisSummary,
  SavedDigestSummary,
  SettingsStatus,
  SnapshotPoint,
  SnapshotPurgeResponse,
  SubscriptionState,
  SyncResponse,
  TrendItem,
  TrendingResponse,
  UserProfile,
} from "../types";

const TOKEN_STORAGE_KEY = "reporadar_token";

export function getAuthToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setAuthToken(token: string | null): void {
  try {
    if (token) {
      localStorage.setItem(TOKEN_STORAGE_KEY, token);
    } else {
      localStorage.removeItem(TOKEN_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const token = getAuthToken();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...(options?.headers as Record<string, string> | undefined),
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  let res: Response;
  try {
    res = await fetch(url, {
      ...options,
      headers,
    });
  } catch {
    throw new Error(
      "Cannot reach REPORADAR backend (http://127.0.0.1:8000). Verify start-backend.bat is running."
    );
  }
  if (!res.ok) {
    const body = await res.json().catch(() => ({ detail: res.statusText }));
    const message =
      typeof body.detail === "string"
        ? body.detail
        : Array.isArray(body.detail)
        ? body.detail.map((d: { msg?: string }) => d.msg || "Validation error").join("; ")
        : `Request failed (${res.status})`;
    throw new Error(message);
  }
  return res.json() as Promise<T>;
}

export const api = {
  getDashboard: () => request<DashboardStats>("/api/dashboard"),
  getTrending: (params: URLSearchParams) =>
    request<TrendingResponse>(`/api/trending?${params.toString()}`),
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
      body: JSON.stringify({ keep_days, keep_latest_per_repo }),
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
  simulatePlan: (plan: "free" | "pro" | "team", customer_email?: string) =>
    request<SubscriptionState>("/api/billing/plan/simulate", {
      method: "POST",
      body: JSON.stringify({ plan, customer_email: customer_email || null }),
    }),
  getAuthStatus: () => request<AuthStatus>("/api/auth/status"),
  register: (email: string, password: string) =>
    request<AuthTokenResponse>("/api/auth/register", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    }),
  login: (email: string, password: string) =>
    request<AuthTokenResponse>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password }),
    }),
  getMe: () => request<UserProfile>("/api/auth/me"),
};
