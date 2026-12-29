import { useEffect, useState } from "react";
import {
  CheckCircle2,
  KeyRound,
  Lock,
  LogOut,
  Mail,
  ShieldCheck,
  UserRound,
} from "lucide-react";
import { api } from "../api/client";
import { ErrorBanner } from "../components/ErrorBanner";
import { PageHeader } from "../components/PageHeader";
import { StatusDot } from "../components/ui";
import type { AuthStatus, UserProfile } from "../types";

interface Props {
  onSignedIn?: () => void;
  onSignedOut?: () => void;
}

export function AccountPage({ onSignedIn, onSignedOut }: Props) {
  const [status, setStatus] = useState<AuthStatus | null>(null);
  const [user, setUser] = useState<UserProfile | null>(null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadAccount = async () => {
    try {
      const authStatus = await api.getAuthStatus();
      setStatus(authStatus);
      if (!authStatus.auth_required) {
        const profile = await api.getMe().catch(() => null);
        setUser(profile);
        return;
      }
      if (authStatus.authenticated) {
        const profile = await api.getMe().catch(() => null);
        setUser(profile);
      } else {
        setUser(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load account status.");
    }
  };

  useEffect(() => {
    void loadAccount();
  }, []);

  const isSetup = Boolean(status?.auth_required && status?.setup_required);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    setNotice(null);
    try {
      if (isSetup && password !== confirmPassword) {
        throw new Error("Passwords do not match.");
      }
      const res = isSetup
        ? await api.setup(email.trim(), password)
        : await api.login(email.trim(), password);
      setUser(res.user);
      setPassword("");
      setConfirmPassword("");
      setNotice(isSetup ? "Owner account created and signed in." : "Signed in successfully.");
      await loadAccount();
      onSignedIn?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Authentication failed.");
    } finally {
      setLoading(false);
    }
  };

  const handleLogout = async () => {
    setError(null);
    setNotice(null);
    try {
      await api.logout();
      setUser(null);
      setNotice("Signed out.");
      await loadAccount();
      onSignedOut?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sign out failed.");
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    setNotice(null);
    try {
      await api.changePassword(currentPassword, newPassword);
      setCurrentPassword("");
      setNewPassword("");
      setNotice("Password changed. Other sessions were signed out.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Password change failed.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <PageHeader
        index="08"
        section="System"
        title="Local Owner Account"
        description="Single-owner local authentication with scrypt password hashing, HttpOnly session cookies, and CSRF protection."
        actions={
          status ? (
            <span
              className={`chip px-3 py-1.5 text-[11px] font-semibold ${
                status.auth_required ? "chip-success" : "chip-warn"
              }`}
            >
              <StatusDot tone={status.auth_required ? "success" : "warn"} />
              {status.auth_required ? "Auth required" : "Auth disabled in .env"}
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

      {user && status && !status.auth_required ? (
        <section className="panel p-5 sm:p-7">
          <div className="flex items-center gap-4">
            <span className="grid h-14 w-14 shrink-0 place-items-center rounded-[18px] bg-gradient-to-br from-accent to-violet text-[20px] font-semibold text-white">
              <UserRound className="h-6 w-6" strokeWidth={1.8} />
            </span>
            <div className="min-w-0">
              <p className="text-[10.5px] font-semibold uppercase tracking-[0.09em] text-warn">
                Local open mode
              </p>
              <h2 className="mt-1 font-display text-[22px] font-semibold tracking-[-0.03em] text-ink">
                Authentication is disabled
              </h2>
              <p className="mt-1 text-[12.5px] leading-relaxed text-ink-secondary">
                AUTH_REQUIRED=false in <code className="font-mono">backend/.env</code>. Re-enable it
                to require sign-in with a local owner account.
              </p>
            </div>
          </div>
        </section>
      ) : user && status?.auth_required ? (
        <>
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
                  Account
                </dt>
                <dd className="mt-1.5 text-[13px] font-medium text-ink">Local owner</dd>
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
                  HttpOnly cookie
                </dd>
              </div>
            </dl>

            <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-rule/60 pt-5">
              <p className="text-[11.5px] leading-relaxed text-ink-muted">
                The session cookie is HttpOnly and never exposed to JavaScript. Mutating requests
                also require the CSRF token cookie.
              </p>
              <button type="button" onClick={() => void handleLogout()} className="btn-secondary">
                <LogOut className="h-4 w-4" strokeWidth={1.8} />
                Sign out
              </button>
            </div>
          </section>

          <section className="panel p-5 sm:p-7">
            <div className="mb-5 flex items-start gap-3.5">
              <span className="icon-tile h-11 w-11">
                <KeyRound className="h-[19px] w-[19px]" strokeWidth={1.8} />
              </span>
              <div>
                <h2 className="font-display text-[19px] font-semibold tracking-[-0.03em] text-ink">
                  Change password
                </h2>
                <p className="mt-1 text-[12px] text-ink-secondary">
                  Minimum 10 characters. Other active sessions will be revoked.
                </p>
              </div>
            </div>
            <form onSubmit={handleChangePassword} className="grid gap-4 sm:grid-cols-2">
              <label className="block">
                <span className="mb-1.5 block text-[11px] font-semibold text-ink-secondary">
                  Current password
                </span>
                <input
                  type="password"
                  required
                  autoComplete="current-password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  className="input-field min-h-[44px] w-full"
                />
              </label>
              <label className="block">
                <span className="mb-1.5 block text-[11px] font-semibold text-ink-secondary">
                  New password
                </span>
                <input
                  type="password"
                  required
                  minLength={10}
                  autoComplete="new-password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="input-field min-h-[44px] w-full"
                />
              </label>
              <div className="sm:col-span-2">
                <button type="submit" disabled={loading} className="btn-primary">
                  {loading ? "Updating…" : "Update password"}
                </button>
              </div>
            </form>
          </section>
        </>
      ) : (
        <section className="panel p-5 sm:p-7">
          <div className="mb-6 flex items-start gap-3.5">
            <span className="icon-tile h-11 w-11">
              <ShieldCheck className="h-[19px] w-[19px]" strokeWidth={1.8} />
            </span>
            <div className="min-w-0">
              <p className="eyebrow text-[10px] text-accent">Owner access</p>
              <h2 className="mt-1 font-display text-[23px] font-semibold leading-tight tracking-[-0.03em] text-ink">
                {isSetup ? "Create the local owner account" : "Welcome back"}
              </h2>
              <p className="mt-1 text-[12.5px] leading-relaxed text-ink-secondary">
                {isSetup
                  ? "First run: choose the email and password that protect this local instance."
                  : "Sign in to this local REPORADAR instance."}
              </p>
            </div>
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
                  autoComplete="username"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="input-field min-h-[44px] w-full pl-10"
                  placeholder="owner@example.com"
                />
              </span>
            </label>

            <label className="block">
              <span className="mb-1.5 block text-[11px] font-semibold text-ink-secondary">
                Password{" "}
                {isSetup && (
                  <span className="font-normal text-ink-muted">· min 10 characters</span>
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
                  autoComplete={isSetup ? "new-password" : "current-password"}
                  minLength={isSetup ? 10 : 1}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="input-field min-h-[44px] w-full pl-10"
                  placeholder="••••••••••"
                />
              </span>
            </label>

            {isSetup && (
              <label className="block">
                <span className="mb-1.5 block text-[11px] font-semibold text-ink-secondary">
                  Confirm password
                </span>
                <input
                  type="password"
                  required
                  autoComplete="new-password"
                  minLength={10}
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  className="input-field min-h-[44px] w-full"
                />
              </label>
            )}

            <button
              type="submit"
              disabled={loading}
              className="btn-primary min-h-[46px] w-full"
            >
              <UserRound className="h-4 w-4" strokeWidth={1.8} />
              {loading
                ? "Working…"
                : isSetup
                ? "Create owner account"
                : "Sign in"}
            </button>
          </form>

          <p className="mt-5 flex items-start gap-2 border-t border-rule/60 pt-4 text-[11.5px] leading-relaxed text-ink-muted">
            <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent" strokeWidth={1.8} />
            Passwords are hashed with scrypt. Sessions use HttpOnly cookies plus a CSRF token,
            and repeated failed sign-ins trigger a temporary lockout.
          </p>
        </section>
      )}
    </div>
  );
}
