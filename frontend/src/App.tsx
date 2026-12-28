import { Suspense, lazy, useCallback, useEffect, useRef, useState } from "react";
import type { LucideIcon } from "lucide-react";
import {
  Brain,
  CreditCard,
  Flame,
  Folder,
  LayoutDashboard,
  Lightbulb,
  Menu,
  Moon,
  Newspaper,
  Settings2,
  Sun,
  TrendingUp,
  UserRound,
  Wifi,
  WifiOff,
  X,
} from "lucide-react";
import { api, onUnauthorized } from "./api/client";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { StatusDot } from "./components/ui";
import { AccountPage } from "./pages/AccountPage";
import type { AuthStatus } from "./types";
import { buildRouteSearch, parseRouteSearch, type NavKey } from "./utils/navigation";
import { applyTheme, getInitialTheme, type ThemeMode } from "./utils/theme";

const DashboardPage = lazy(() =>
  import("./pages/DashboardPage").then((m) => ({ default: m.DashboardPage }))
);
const TrendingPage = lazy(() =>
  import("./pages/TrendingPage").then((m) => ({ default: m.TrendingPage }))
);
const IntelligencePage = lazy(() =>
  import("./pages/IntelligencePage").then((m) => ({ default: m.IntelligencePage }))
);
const TrendsPage = lazy(() =>
  import("./pages/TrendsPage").then((m) => ({ default: m.TrendsPage }))
);
const IdeaGeneratorPage = lazy(() =>
  import("./pages/IdeaGeneratorPage").then((m) => ({ default: m.IdeaGeneratorPage }))
);
const CollectionsPage = lazy(() =>
  import("./pages/CollectionsPage").then((m) => ({ default: m.CollectionsPage }))
);
const DigestPage = lazy(() =>
  import("./pages/DigestPage").then((m) => ({ default: m.DigestPage }))
);
const BillingPage = lazy(() =>
  import("./pages/BillingPage").then((m) => ({ default: m.BillingPage }))
);
const SettingsPage = lazy(() =>
  import("./pages/SettingsPage").then((m) => ({ default: m.SettingsPage }))
);

interface NavItem {
  key: NavKey;
  index: string;
  label: string;
  icon: LucideIcon;
  badge?: string;
}

const NAV_GROUPS: { title: string; items: NavItem[] }[] = [
  {
    title: "Overview",
    items: [
      { key: "dashboard", index: "01", label: "Dashboard", icon: LayoutDashboard },
      { key: "trending", index: "02", label: "Trending", icon: Flame },
      { key: "trends", index: "03", label: "Trends", icon: TrendingUp },
    ],
  },
  {
    title: "Research",
    items: [
      { key: "intelligence", index: "04", label: "Intelligence", icon: Brain },
      { key: "ideas", index: "05", label: "Idea Generator", icon: Lightbulb },
      { key: "collections", index: "06", label: "Collections", icon: Folder },
      { key: "digest", index: "07", label: "Digest Studio", icon: Newspaper },
    ],
  },
  {
    title: "System",
    items: [
      { key: "billing", index: "08", label: "Plans & License", icon: CreditCard, badge: "Optional" },
      { key: "account", index: "09", label: "Account", icon: UserRound, badge: "Local" },
      { key: "settings", index: "10", label: "Settings", icon: Settings2 },
    ],
  },
];

const HEALTH_POLL_MS = 30_000;

type ServerState = "checking" | "online" | "offline";

const SERVER_LABELS: Record<ServerState, string> = {
  checking: "Checking server…",
  online: "Local server reachable",
  offline: "Local server unreachable",
};

function PageSpinner({ label }: { label: string }) {
  return (
    <div className="flex min-h-[55vh] items-center justify-center" role="status">
      <span className="h-6 w-6 animate-spin rounded-full border-2 border-rule-strong/40 border-t-accent" />
      <span className="sr-only">{label}</span>
    </div>
  );
}

function RadarMark({ className = "h-5 w-5" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" className={className}>
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="1.5" opacity="0.34" />
      <circle cx="12" cy="12" r="4.6" stroke="currentColor" strokeWidth="1.5" opacity="0.62" />
      <path d="M12 12 19 5" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" />
      <circle cx="12" cy="12" r="1.8" fill="currentColor" />
    </svg>
  );
}

function Brand({ onClick, compact = false }: { onClick?: () => void; compact?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="group flex min-w-0 items-center gap-3 rounded-xl text-left"
      aria-label="Reporadar — go to dashboard"
    >
      <span className="relative grid h-10 w-10 shrink-0 place-items-center rounded-[13px] bg-gradient-to-br from-[#38a1ff] to-[#0060df] text-white shadow-[0_10px_24px_-8px_rgba(10,132,255,0.7),inset_0_1px_0_rgba(255,255,255,0.35)] transition-transform duration-300 group-hover:scale-[1.04]">
        <RadarMark className="h-[22px] w-[22px]" />
      </span>
      <span className="min-w-0 leading-none">
        <span className="block font-display text-[18px] font-semibold tracking-[-0.03em] text-ink">
          Reporadar
        </span>
        {!compact && (
          <span className="mt-1 block text-[10.5px] font-medium tracking-[0.01em] text-ink-muted">
            Open-source trend intelligence
          </span>
        )}
      </span>
    </button>
  );
}

export function App() {
  const initialRoute =
    typeof window !== "undefined"
      ? parseRouteSearch(window.location.search)
      : { active: "dashboard" as NavKey, repo: "" };
  const [active, setActive] = useState<NavKey>(initialRoute.active);
  const [selectedRepo, setSelectedRepo] = useState<string>(initialRoute.repo);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [theme, setTheme] = useState<ThemeMode>(getInitialTheme);
  const [menuOpen, setMenuOpen] = useState(false);
  const [server, setServer] = useState<ServerState>("checking");
  const [version, setVersion] = useState("");
  // undefined: not known yet; null: the server could not be asked (pages show the error).
  const [auth, setAuth] = useState<AuthStatus | null | undefined>(undefined);
  const [sessionExpired, setSessionExpired] = useState(false);
  const wasSignedIn = useRef(false);

  const refreshAuth = useCallback(async () => {
    try {
      const status = await api.getAuthStatus();
      if (status.authenticated) {
        wasSignedIn.current = true;
        setSessionExpired(false);
      }
      setAuth(status);
    } catch {
      setAuth((current) => current ?? null);
    }
  }, []);

  useEffect(() => {
    void refreshAuth();
    onUnauthorized(() => {
      setSessionExpired(wasSignedIn.current);
      void refreshAuth();
    });
    return () => onUnauthorized(null);
  }, [refreshAuth]);

  const handleSignedOut = () => {
    wasSignedIn.current = false;
    setSessionExpired(false);
    void refreshAuth();
  };

  const needsSignIn = Boolean(auth?.auth_required && !auth.authenticated);
  const ready = auth !== undefined && !needsSignIn;

  useEffect(() => {
    if (!ready) return;
    api
      .getSettingsStatus()
      .then((s) => setLastSyncedAt(s.last_synced_at))
      .catch(() => undefined);
  }, [ready]);

  // navigator.onLine only describes the network adapter: ask the server itself.
  useEffect(() => {
    let disposed = false;
    const check = () => {
      if (document.visibilityState === "hidden") return;
      api
        .getHealth()
        .then((health) => {
          if (disposed) return;
          setServer("online");
          setVersion(health.version);
        })
        .catch(() => {
          if (!disposed) setServer("offline");
        });
    };
    check();
    const timer = window.setInterval(check, HEALTH_POLL_MS);
    document.addEventListener("visibilitychange", check);
    return () => {
      disposed = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, []);

  // The server came back after a failed first check: learn whether a sign-in is needed.
  useEffect(() => {
    if (server === "online" && auth === null) void refreshAuth();
  }, [server, auth, refreshAuth]);

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [active]);

  useEffect(() => {
    const onPopState = () => {
      const next = parseRouteSearch(window.location.search);
      setActive(next.active);
      setSelectedRepo(next.repo);
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  useEffect(() => {
    if (!menuOpen) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [menuOpen]);

  const handleToggleTheme = () => {
    const next: ThemeMode = theme === "paper" ? "carbon" : "paper";
    setTheme(next);
    applyTheme(next);
  };

  const pushRoute = (key: NavKey, repo = "") => {
    if (typeof window === "undefined") return;
    const nextSearch = buildRouteSearch(key, repo);
    const nextUrl = `${window.location.pathname}${nextSearch}${window.location.hash}`;
    if (window.location.search !== nextSearch) {
      window.history.pushState(null, "", nextUrl);
    }
  };

  const handleNavigate = (key: NavKey) => {
    const nextRepo = key === "intelligence" ? selectedRepo : "";
    setActive(key);
    pushRoute(key, nextRepo);
    setMenuOpen(false);
  };

  const handleInspectRepo = (fullName: string) => {
    setSelectedRepo(fullName);
    setActive("intelligence");
    pushRoute("intelligence", fullName);
  };

  const syncLabel = lastSyncedAt
    ? new Date(lastSyncedAt).toLocaleString([], {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "Never synced";

  const renderNav = (variant: "desktop" | "mobile") => (
    <nav
      aria-label="Primary navigation"
      className={variant === "desktop" ? "flex flex-col gap-6" : "flex flex-col gap-5"}
    >
      {NAV_GROUPS.map((group) => (
        <div key={group.title}>
          <div className="eyebrow mb-2 px-3 text-[10px]">{group.title}</div>
          <div className="flex flex-col gap-1">
            {group.items.map(({ key, label, icon: Icon, badge }) => {
              const isActive = active === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => handleNavigate(key)}
                  aria-current={isActive ? "page" : undefined}
                  className={`nav-item ${isActive ? "is-active" : ""} ${
                    variant === "mobile" ? "py-2.5 text-[14px]" : ""
                  }`}
                >
                  <Icon
                    className={`nav-icon h-[17px] w-[17px] shrink-0 transition-colors ${
                      isActive ? "" : "text-ink-muted"
                    }`}
                    strokeWidth={1.8}
                  />
                  <span className="flex-1 truncate">{label}</span>
                  {badge && !isActive && (
                    <span className="rounded-full border border-rule/70 bg-subtle/40 px-1.5 py-0.5 text-[9px] font-medium uppercase tracking-[0.04em] text-ink-muted">
                      {badge}
                    </span>
                  )}
                  {isActive && <span className="h-1.5 w-1.5 rounded-full bg-accent" />}
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </nav>
  );

  if (auth === undefined || needsSignIn) {
    return (
      <div className="relative min-h-screen bg-canvas text-ink">
        <main className="mx-auto w-full max-w-3xl px-4 pb-16 pt-8 sm:px-6 sm:pt-12">
          <div className="mb-8">
            <Brand />
          </div>
          {auth === undefined ? (
            <PageSpinner label="Connecting to the local server…" />
          ) : (
            <ErrorBoundary resetKey="sign-in">
              {sessionExpired && (
                <p className="notice-warn mb-5" role="status">
                  Your session has expired. Sign in again to continue where you left off.
                </p>
              )}
              <AccountPage onSignedIn={() => void refreshAuth()} />
            </ErrorBoundary>
          )}
        </main>
      </div>
    );
  }

  return (
    <div className="relative min-h-screen bg-canvas text-ink">
      {/* Ambient light — gives glass surfaces something soft to refract. */}
      <div className="pointer-events-none fixed inset-0 z-0 overflow-hidden" aria-hidden="true">
        <div className="absolute -right-40 -top-52 h-[560px] w-[560px] rounded-full bg-accent/[0.13] blur-[130px]" />
        <div className="absolute -bottom-56 left-[18%] h-[480px] w-[480px] rounded-full bg-violet/[0.08] blur-[140px]" />
      </div>

      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-[272px] flex-col border-r border-rule/60 bg-sidebar/70 backdrop-blur-2xl md:flex">
        <div className="flex items-center justify-between gap-2 px-5 pb-2 pt-6">
          <Brand onClick={() => handleNavigate("dashboard")} />
        </div>
        <div className="flex items-center gap-2 px-8 pb-5 pt-3">
          <span className="inline-flex items-center gap-1.5 rounded-full border border-success/25 bg-success/[0.08] px-2.5 py-1 text-[10.5px] font-semibold text-success">
            <StatusDot tone="success" pulse />
            Local-first
          </span>
          {version && (
            <span className="text-[10.5px] font-medium text-ink-muted">v{version}</span>
          )}
        </div>

        <div className="flex-1 overflow-y-auto px-3.5 pb-4">{renderNav("desktop")}</div>

        <div className="space-y-2.5 border-t border-rule/60 p-4">
          <div className="rounded-2xl border border-rule/70 bg-subtle/30 p-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-2 text-[11.5px] font-medium text-ink">
                <StatusDot tone={server === "offline" ? "warn" : "success"} />
                {SERVER_LABELS[server]}
              </span>
              {server === "offline" ? (
                <WifiOff className="h-3.5 w-3.5 text-warn" strokeWidth={1.8} />
              ) : (
                <Wifi className="h-3.5 w-3.5 text-ink-muted" strokeWidth={1.8} />
              )}
            </div>
            <p
              className="mt-1.5 truncate text-[10.5px] font-medium text-ink-muted"
              title={lastSyncedAt ? new Date(lastSyncedAt).toLocaleString() : "Never synced"}
            >
              Last sync · {syncLabel}
            </p>
          </div>

          <button
            type="button"
            onClick={handleToggleTheme}
            aria-label={theme === "paper" ? "Switch to dark appearance" : "Switch to light appearance"}
            className="flex w-full items-center justify-between gap-2 rounded-2xl border border-transparent px-3 py-2 text-[12px] font-medium text-ink-secondary transition-colors hover:border-rule/70 hover:bg-subtle/40 hover:text-ink"
          >
            <span className="inline-flex items-center gap-2">
              {theme === "paper" ? (
                <Sun className="h-4 w-4" strokeWidth={1.8} />
              ) : (
                <Moon className="h-4 w-4" strokeWidth={1.8} />
              )}
              Appearance
            </span>
            <span className="chip px-2 py-0.5 text-[10px]">
              {theme === "paper" ? "Light" : "Dark"}
            </span>
          </button>
        </div>
      </aside>

      {/* Mobile top bar */}
      <header className="sticky top-0 z-30 flex items-center justify-between gap-3 border-b border-rule/60 bg-canvas/70 px-4 py-3 backdrop-blur-2xl md:hidden">
        <Brand compact onClick={() => handleNavigate("dashboard")} />
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleToggleTheme}
            aria-label={theme === "paper" ? "Switch to dark appearance" : "Switch to light appearance"}
            className="grid h-10 w-10 place-items-center rounded-xl border border-rule/70 bg-surface/60 text-ink-secondary transition-colors hover:text-ink"
          >
            {theme === "paper" ? (
              <Sun className="h-[18px] w-[18px]" strokeWidth={1.8} />
            ) : (
              <Moon className="h-[18px] w-[18px]" strokeWidth={1.8} />
            )}
          </button>
          <button
            type="button"
            onClick={() => setMenuOpen(true)}
            aria-label="Open navigation menu"
            aria-expanded={menuOpen}
            className="grid h-10 w-10 place-items-center rounded-xl border border-rule/70 bg-surface/60 text-ink transition-colors hover:bg-subtle/60"
          >
            <Menu className="h-[19px] w-[19px]" strokeWidth={1.8} />
          </button>
        </div>
      </header>

      {/* Mobile navigation sheet */}
      {menuOpen && (
        <div className="fixed inset-0 z-50 md:hidden" role="dialog" aria-modal="true" aria-label="Navigation">
          <button
            type="button"
            aria-label="Close navigation menu"
            className="absolute inset-0 h-full w-full bg-black/55 backdrop-blur-sm animate-fade-in"
            onClick={() => setMenuOpen(false)}
          />
          <div className="glass-bar absolute inset-y-0 right-0 flex w-[86%] max-w-[330px] flex-col rounded-l-[28px] p-5 shadow-floating animate-scale-in">
            <div className="flex items-center justify-between gap-3 pb-5">
              <Brand compact onClick={() => handleNavigate("dashboard")} />
              <button
                type="button"
                autoFocus
                onClick={() => setMenuOpen(false)}
                aria-label="Close navigation menu"
                className="grid h-10 w-10 place-items-center rounded-xl border border-rule/70 bg-surface/60 text-ink-secondary"
              >
                <X className="h-[18px] w-[18px]" strokeWidth={1.8} />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto pr-1">{renderNav("mobile")}</div>
            <div className="mt-4 flex items-center justify-between gap-2 rounded-2xl border border-rule/70 bg-subtle/30 px-3.5 py-3">
              <span className="inline-flex items-center gap-2 text-[11.5px] font-medium text-ink">
                <StatusDot
                  tone={server === "offline" ? "warn" : "success"}
                  pulse={server === "online"}
                />
                {SERVER_LABELS[server]}
              </span>
              <span className="text-[10.5px] text-ink-muted">{syncLabel}</span>
            </div>
          </div>
        </div>
      )}

      {/* Main content */}
      <div className="relative z-10 md:pl-[272px]">
        <main className="mx-auto w-full max-w-[1380px] px-4 pb-16 pt-6 sm:px-6 md:px-8 md:pb-20 md:pt-9 lg:px-12 lg:pt-11">
          <ErrorBoundary resetKey={active}>
            <Suspense fallback={<PageSpinner label="Loading section…" />}>
              <div key={active} className="page-enter">
                {active === "dashboard" && (
                  <DashboardPage
                    onInspectRepo={handleInspectRepo}
                    onSyncComplete={(ts) => setLastSyncedAt(ts)}
                    onViewTrending={() => handleNavigate("trending")}
                  />
                )}
                {active === "trending" && (
                  <TrendingPage
                    onInspectRepo={handleInspectRepo}
                    onSyncComplete={(ts) => setLastSyncedAt(ts)}
                  />
                )}
                {active === "intelligence" && <IntelligencePage initialRepo={selectedRepo} />}
                {active === "trends" && <TrendsPage onInspectRepo={handleInspectRepo} />}
                {active === "ideas" && <IdeaGeneratorPage />}
                {active === "collections" && <CollectionsPage onInspectRepo={handleInspectRepo} />}
                {active === "digest" && <DigestPage onOpenBilling={() => handleNavigate("billing")} />}
                {active === "billing" && <BillingPage />}
                {active === "account" && <AccountPage onSignedOut={handleSignedOut} />}
                {active === "settings" && <SettingsPage />}
              </div>
            </Suspense>
          </ErrorBoundary>
        </main>
      </div>
    </div>
  );
}

export default App;
