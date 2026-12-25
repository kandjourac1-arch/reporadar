import { useEffect, useState } from "react";
import { LogOut, Shield, UserCheck, UserPlus } from "lucide-react";
import { api, getAuthToken, setAuthToken } from "../api/client";
import { ErrorBanner } from "../components/ErrorBanner";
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
        api.getMe().catch(() => null),
      ]);
      setStatus(authStatus);
      setUser(profile);
    } catch {
      // Ignore initial load error
    }
  };

  useEffect(() => {
    loadAccount();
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
        mode === "register"
          ? "Account created and signed in."
          : "Signed in successfully."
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
    loadAccount();
  };

  const hasToken = Boolean(getAuthToken());

  return (
    <div className="space-y-6 max-w-2xl">
      <div>
        <h1 className="text-2xl font-bold flex items-center gap-2.5">
          <Shield className="w-6 h-6 text-indigo-400" />
          Account & Authentication
        </h1>
        <p className="text-sm text-slate-400 mt-1">
          Multi-user workspace authentication (scrypt + signed HS256 bearer tokens), ready for Supabase / Neon Postgres.
        </p>
      </div>

      {status && (
        <div
          className={`inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs border ${
            status.auth_required
              ? "bg-amber-500/15 border-amber-500/30 text-amber-300"
              : "bg-emerald-500/15 border-emerald-500/30 text-emerald-300"
          }`}
        >
          {status.auth_required
            ? "SaaS Auth Required (AUTH_REQUIRED=true)"
            : "Local-First Mode (AUTH_REQUIRED=false)"}
        </div>
      )}

      {error && <ErrorBanner message={error} />}
      {notice && (
        <div className="bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs rounded-lg px-4 py-2.5">
          {notice}
        </div>
      )}

      {user && hasToken ? (
        <div className="glass-card p-6 space-y-4">
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-lg bg-emerald-500/15 text-emerald-400">
              <UserCheck className="w-5 h-5" />
            </div>
            <div>
              <div className="font-semibold text-slate-100">{user.email}</div>
              <div className="text-xs text-slate-400">
                Workspace: <code className="text-indigo-300">{user.workspace_id}</code> • Role: {user.role}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            className="flex items-center gap-2 px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-sm text-slate-200 border border-slate-700"
          >
            <LogOut className="w-4 h-4" />
            Sign out
          </button>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="glass-card p-6 space-y-4">
          <div className="flex gap-2">
            {(["login", "register"] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setMode(m)}
                className={`flex-1 py-2 rounded-lg text-xs font-medium border transition-colors ${
                  mode === m
                    ? "bg-indigo-600/25 border-indigo-500/40 text-indigo-200"
                    : "bg-slate-900/60 border-slate-800 text-slate-400 hover:text-slate-200"
                }`}
              >
                {m === "login" ? "Sign In" : "Create Account"}
              </button>
            ))}
          </div>

          <label className="block">
            <span className="text-xs text-slate-400">Email</span>
            <input
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="mt-1 w-full bg-slate-900/80 border border-slate-700 rounded-lg px-3 py-2 text-sm"
              placeholder="you@example.com"
            />
          </label>

          <label className="block">
            <span className="text-xs text-slate-400">
              Password {mode === "register" ? "(min 8 characters)" : ""}
            </span>
            <input
              type="password"
              required
              minLength={mode === "register" ? 8 : 1}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="mt-1 w-full bg-slate-900/80 border border-slate-700 rounded-lg px-3 py-2 text-sm"
              placeholder="••••••••"
            />
          </label>

          <button
            type="submit"
            disabled={loading}
            className="w-full flex items-center justify-center gap-2 py-2.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white text-sm font-medium"
          >
            {mode === "register" ? <UserPlus className="w-4 h-4" /> : <UserCheck className="w-4 h-4" />}
            {loading ? "Working..." : mode === "register" ? "Create Account" : "Sign In"}
          </button>
        </form>
      )}
    </div>
  );
}
