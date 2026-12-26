import { useEffect, useState } from "react";
import {
  CheckCircle2,
  Lock,
  LogOut,
  Mail,
  ShieldCheck,
  UserRound,
} from "lucide-react";
import { api, getAuthToken, setAuthToken } from "../api/client";
import { ErrorBanner } from "../components/ErrorBanner";
import { PageHeader } from "../components/PageHeader";
import { StatusDot } from "../components/ui";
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
      setNotice(
        mode === "register" ? "Account created and signed in." : "Signed in successfully."
      );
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
    <div className="mx-auto max-w-3xl space-y-6">
      <PageHeader
        index="09"
        section="System"
        title="Account & Auth"
        description="Multi-user workspace authentication (scrypt + signed HS256 bearer tokens), ready for Supabase or Neon Postgres."
        actions={
          status ? (
            <span
              className={`chip px-3 py-1.5 text-[11px] font-semibold ${
                status.auth_required ? "chip-warn" : "chip-success"
              }`}
            >
              <StatusDot tone={status.auth_required ? "warn" : "success"} />
              {status.auth_required ? "Auth required" : "Local-first · Open"}
            </span>
          ) : undefined
        }
      />

      {error && <ErrorBanner message={error} />}
      {notice && (
        <div className="notice-ok" role="status">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" strokeWidth={1.9} />
          <span>{notice}</span>
        </div>
      )}

      {user && hasToken ? (
        <section className="panel p-5 sm:p-7">
          <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 items-center gap-4">
              <span
                className="grid h-14 w-14 shrink-0 place-items-center rounded-[18px] bg-gradient-to-br from-accent to-violet text-[20px] font-semibold text-white shadow-[inset_0_1px_0_rgb(255_255_255/0.3),0_12px_26px_-12px_rgb(var(--rr-accent-rgb)/0.7)]"
                aria-hidden="true"
              >
                {user.email.charAt(0).toUpperCase()}
              </span>
              <div className="min-w-0">
                <p className="inline-flex items-center gap-2 text-[10.5px] font-semibold uppercase tracking-[0.09em] text-success">
                  <StatusDot tone="success" pulse />
                  Signed in
                </p>
                <h2 className="mt-1.5 break-all font-display text-[24px] font-semibold leading-tight tracking-[-0.035em] text-ink">
                  {user.email}
                </h2>
              </div>
            </div>
            <span className="chip chip-accent shrink-0 self-start px-3 py-1 text-[11px] font-semibold capitalize sm:self-center">
              {user.role}
            </span>
          </div>

          <dl className="mt-6 grid grid-cols-1 gap-3 border-t border-rule/60 pt-6 sm:grid-cols-3">
            <div className="rounded-2xl border border-rule/60 bg-canvas/25 p-4">
              <dt className="text-[10.5px] font-semibold uppercase tracking-[0.08em] text-ink-muted">
                Workspace
              </dt>
              <dd className="mt-1.5 truncate font-mono text-[12px] text-ink" title={user.workspace_id}>
                {user.workspace_id}
              </dd>
            </div>
            <div className="rounded-2xl border border-rule/60 bg-canvas/25 p-4">
              <dt className="text-[10.5px] font-semibold uppercase tracking-[0.08em] text-ink-muted">
                Role
              </dt>
              <dd className="mt-1.5 text-[13px] font-medium capitalize text-ink">{user.role}</dd>
            </div>
            <div className="rounded-2xl border border-rule/60 bg-canvas/25 p-4">
              <dt className="text-[10.5px] font-semibold uppercase tracking-[0.08em] text-ink-muted">
                Session
              </dt>
              <dd className="mt-1.5 inline-flex items-center gap-2 text-[13px] font-medium text-ink">
                <span className="h-2 w-2 rounded-full bg-success" aria-hidden="true" />
                Local bearer token
              </dd>
            </div>
          </dl>

          <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-rule/60 pt-5">
            <p className="text-[11.5px] leading-relaxed text-ink-muted">
              The token stays on this device and is only sent to your local backend.
            </p>
            <button type="button" onClick={handleLogout} className="btn-secondary">
              <LogOut className="h-4 w-4" strokeWidth={1.8} />
              Sign out
            </button>
          </div>
        </section>
      ) : (
        <section className="panel p-5 sm:p-7">
          <div className="mb-6 flex items-start gap-3.5">
            <span className="icon-tile h-11 w-11">
              <ShieldCheck className="h-[19px] w-[19px]" strokeWidth={1.8} />
            </span>
            <div className="min-w-0">
              <p className="eyebrow text-[10px] text-accent">Account access</p>
              <h2 className="mt-1 font-display text-[23px] font-semibold leading-tight tracking-[-0.03em] text-ink">
                {mode === "login" ? "Welcome back" : "Create your account"}
              </h2>
              <p className="mt-1 text-[12.5px] leading-relaxed text-ink-secondary">
                {mode === "login"
                  ? "Sign in to sync your workspace identity locally."
                  : "Choose an email and a password of at least 8 characters."}
              </p>
            </div>
          </div>

          <div
            className="segmented mb-5 flex w-full"
            role="group"
            aria-label="Authentication mode"
          >
            {(["login", "register"] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setMode(m)}
                aria-pressed={mode === m}
                className={`segmented-item flex-1 ${mode === m ? "is-active" : ""}`}
              >
                {m === "login" ? "Sign in" : "Create account"}
              </button>
            ))}
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            <label className="block">
              <span className="mb-1.5 block text-[11px] font-semibold text-ink-secondary">
                Email
              </span>
              <span className="relative block">
                <Mail
                  className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted"
                  strokeWidth={1.8}
                  aria-hidden="true"
                />
                <input
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="input-field min-h-[44px] w-full pl-10"
                  placeholder="you@example.com"
                />
              </span>
            </label>

            <label className="block">
              <span className="mb-1.5 block text-[11px] font-semibold text-ink-secondary">
                Password{" "}
                {mode === "register" && (
                  <span className="font-normal text-ink-muted">· min 8 characters</span>
                )}
              </span>
              <span className="relative block">
                <Lock
                  className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted"
                  strokeWidth={1.8}
                  aria-hidden="true"
                />
                <input
                  type="password"
                  required
                  autoComplete={mode === "register" ? "new-password" : "current-password"}
                  minLength={mode === "register" ? 8 : 1}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="input-field min-h-[44px] w-full pl-10"
                  placeholder="••••••••"
                />
              </span>
            </label>

            <button
              type="submit"
              disabled={loading}
              className="btn-primary min-h-[46px] w-full"
            >
              <UserRound className="h-4 w-4" strokeWidth={1.8} />
              {loading
                ? "Working…"
                : mode === "register"
                ? "Create account"
                : "Sign in"}
            </button>
          </form>

          <p className="mt-5 flex items-start gap-2 border-t border-rule/60 pt-4 text-[11.5px] leading-relaxed text-ink-muted">
            <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent" strokeWidth={1.8} />
            Passwords are hashed with scrypt and sessions use signed HS256 bearer tokens. Nothing
            leaves this machine unless you deploy the backend.
          </p>
        </section>
      )}
    </div>
  );
}
