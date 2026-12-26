import { useEffect, useState } from "react";
import { LogOut } from "lucide-react";
import { api, getAuthToken, setAuthToken } from "../api/client";
import { ErrorBanner } from "../components/ErrorBanner";
import { PageHeader } from "../components/PageHeader";
import type { AuthStatus, UserProfile } from "../types";

export function AccountPage() {
  const [status, setStatus] = useState<AuthStatus | null>(null);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadAccount = async () => {
    try {
      const [authStatus, profile] = await Promise.all([
        api.getAuthStatus(),
        api.getMe().catch(() => {
          if (getAuthToken()) setAuthToken(null);
          return null;
        }),
      ]);
      setStatus(authStatus);
      setUser(profile);
    } catch {
      // Ignore initial load error
    }
  };

  useEffect(() => {
    void loadAccount();
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    setNotice(null);
    try {
      const res =
        mode === "register"
          ? await api.register(email.trim(), password)
          : await api.login(email.trim(), password);
      setAuthToken(res.access_token);
      setUser(res.user);
      setPassword("");
      setNotice(mode === "register" ? "Account created and signed in." : "Signed in successfully.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Authentication failed.");
    } finally {
      setLoading(false);
    }
  };

  const handleLogout = () => {
    setAuthToken(null);
    setNotice("Signed out.");
    void loadAccount();
  };

  const hasToken = Boolean(getAuthToken());

  return (
    <div className="space-y-6 max-w-2xl">
      <PageHeader
        index="09"
        section="System"
        title="Account & Auth"
        description="Multi-user workspace authentication (scrypt + signed HS256 bearer tokens), ready for Supabase or Neon Postgres."
        actions={
          status ? (
            <span
              className={`font-mono text-[10px] uppercase tracking-[0.1em] px-2.5 py-1 border rounded-[2px] ${
                status.auth_required
                  ? "border-warn/40 text-warn"
                  : "border-accent/40 text-accent"
              }`}
            >
              {status.auth_required ? "Auth Required" : "Local-First · Open"}
            </span>
          ) : undefined
        }
      />

      {error && <ErrorBanner message={error} />}
      {notice && <div className="notice-ok">{notice}</div>}

      {user && hasToken ? (
        <div className="panel p-6 space-y-5">
          <div className="space-y-1 pb-4 border-b border-rule">
            <div className="eyebrow text-accent">Signed in</div>
            <div className="font-display text-2xl font-normal text-ink">{user.email}</div>
          </div>
          <dl className="divide-y divide-rule text-xs">
            <div className="py-2.5 flex justify-between gap-4">
              <dt className="eyebrow text-[10px]">Workspace</dt>
              <dd className="font-mono text-ink">{user.workspace_id}</dd>
            </div>
            <div className="py-2.5 flex justify-between gap-4">
              <dt className="eyebrow text-[10px]">Role</dt>
              <dd className="font-mono text-ink-secondary uppercase">{user.role}</dd>
            </div>
          </dl>
          <button type="button" onClick={handleLogout} className="btn-secondary">
            <LogOut className="w-3.5 h-3.5" strokeWidth={1.5} />
            Sign out
          </button>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="panel p-6 space-y-5">
          <div className="flex border-b border-rule">
            {(["login", "register"] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setMode(m)}
                className={`flex-1 pb-2.5 font-mono text-xs border-b-2 transition-colors ${
                  mode === m
                    ? "border-accent text-ink font-medium"
                    : "border-transparent text-ink-muted hover:text-ink"
                }`}
              >
                {m === "login" ? "Sign In" : "Create Account"}
              </button>
            ))}
          </div>

          <label className="block space-y-1.5">
            <span className="eyebrow text-[10px]">Email</span>
            <input
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="input-field w-full"
              placeholder="you@example.com"
            />
          </label>

          <label className="block space-y-1.5">
            <span className="eyebrow text-[10px]">
              Password {mode === "register" ? "· min 8 characters" : ""}
            </span>
            <input
              type="password"
              required
              autoComplete={mode === "register" ? "new-password" : "current-password"}
              minLength={mode === "register" ? 8 : 1}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="input-field w-full"
              placeholder="••••••••"
            />
          </label>

          <button type="submit" disabled={loading} className="btn-primary w-full py-2.5">
            {loading ? "Working…" : mode === "register" ? "Create Account" : "Sign In"}
          </button>
        </form>
      )}
    </div>
  );
}
