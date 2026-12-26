import { Suspense, lazy, useEffect, useState } from "react";
import type { LucideIcon } from "lucide-react";
import {
  Brain,
  CreditCard,
  Flame,
  Folder,
  LayoutDashboard,
  Lightbulb,
  Moon,
  Newspaper,
  Settings2,
  Sun,
  TrendingUp,
  UserRound,
} from "lucide-react";
import { api } from "./api/client";
import { ErrorBoundary } from "./components/ErrorBoundary";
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
const AccountPage = lazy(() =>
  import("./pages/AccountPage").then((m) => ({ default: m.AccountPage }))
);
const SettingsPage = lazy(() =>
  import("./pages/SettingsPage").then((m) => ({ default: m.SettingsPage }))
);

type NavKey =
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

interface NavItem {
  key: NavKey;
  index: string;
  label: string;
  icon: LucideIcon;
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
      { key: "digest", index: "07", label: "Digest", icon: Newspaper },
    ],
  },
  {
    title: "System",
    items: [
      { key: "billing", index: "08", label: "Plans & Billing", icon: CreditCard },
      { key: "account", index: "09", label: "Account", icon: UserRound },
      { key: "settings", index: "10", label: "Settings", icon: Settings2 },
    ],
  },
];

const FLAT_NAV = NAV_GROUPS.flatMap((g) => g.items);

function RadarMark() {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 20 20"
      fill="none"
      aria-hidden="true"
      className="shrink-0"
    >
      <circle cx="10" cy="10" r="8.5" stroke="currentColor" strokeWidth="1" opacity="0.3" />
      <circle cx="10" cy="10" r="4.5" stroke="currentColor" strokeWidth="1" opacity="0.55" />
      <line x1="10" y1="1.5" x2="10" y2="10" stroke="currentColor" strokeWidth="1" opacity="0.7" />
      <line
        x1="10"
        y1="10"
        x2="16"
        y2="4"
        className="stroke-accent"
        strokeWidth="1.25"
      />
      <circle cx="10" cy="10" r="1.5" className="fill-accent" />
    </svg>
  );
}

export function App() {
  const [active, setActive] = useState<NavKey>("dashboard");
  const [selectedRepo, setSelectedRepo] = useState<string>("");
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [theme, setTheme] = useState<ThemeMode>(getInitialTheme);
  const [online, setOnline] = useState<boolean>(
    typeof navigator !== "undefined" ? navigator.onLine : true
  );

  useEffect(() => {
    api
      .getSettingsStatus()
      .then((s) => setLastSyncedAt(s.last_synced_at))
      .catch(() => undefined);

    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  const handleToggleTheme = () => {
    const next: ThemeMode = theme === "paper" ? "carbon" : "paper";
    setTheme(next);
    applyTheme(next);
  };

  const handleInspectRepo = (fullName: string) => {
    setSelectedRepo(fullName);
    setActive("intelligence");
  };

  return (
    <div className="app-shell min-h-screen bg-canvas text-ink flex flex-col md:flex-row">
      <aside className="w-full md:w-[248px] lg:w-[268px] border-b md:border-b-0 md:border-r border-rule bg-sidebar/80 backdrop-blur-xl flex flex-col justify-between shrink-0 md:sticky md:top-0 md:h-screen">
        <div className="p-4 md:p-5 md:pt-7 flex flex-col gap-5 md:gap-9 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setActive("dashboard")}
              className="flex items-center gap-3 text-left group rounded-lg px-1 py-1"
            >
              <span className="w-9 h-9 rounded-xl border border-accent/25 bg-accent/[0.08] text-accent grid place-items-center shadow-[0_0_24px_rgba(139,182,255,0.12)]">
                <RadarMark />
              </span>
              <div className="leading-none">
                <div className="font-sans font-semibold tracking-[0.16em] text-[12px] text-ink">
                  REPORADAR
                </div>
                <div className="font-mono text-[9px] uppercase tracking-[0.12em] text-ink-muted mt-1.5">
                  Signal workspace
                </div>
              </div>
            </button>

            <span className="hidden md:inline-flex items-center gap-1.5 rounded-full border border-rule bg-surface/70 px-2 py-1 font-mono text-[9px] uppercase tracking-[0.12em] text-ink-muted">
              <span className="h-1.5 w-1.5 rounded-full bg-accent shadow-[0_0_10px_rgb(var(--rr-accent-rgb)/0.8)]" />
              Live
            </span>

            <button
              type="button"
              onClick={handleToggleTheme}
              aria-label={theme === "paper" ? "Switch to dark carbon theme" : "Switch to light paper theme"}
              className="md:hidden inline-flex items-center gap-1.5 px-2.5 py-1.5 border border-rule bg-surface text-ink-secondary hover:text-ink rounded-lg font-mono text-[10px] uppercase tracking-[0.1em] transition-colors"
            >
              {theme === "paper" ? <Moon className="w-3 h-3" /> : <Sun className="w-3 h-3" />}
              {theme === "paper" ? "Carbon" : "Paper"}
            </button>
          </div>

          {/* Mobile compact horizontal navigation */}
          <nav
            aria-label="Primary navigation"
            className="flex md:hidden gap-1 overflow-x-auto pb-1 -mb-4"
          >
            {FLAT_NAV.map(({ key, index, label }) => {
              const isActive = active === key;
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => setActive(key)}
                  className={`flex items-center gap-1.5 px-2.5 py-2 rounded-lg text-xs whitespace-nowrap border transition-all duration-200 ${
                    isActive
                      ? "border-accent/20 text-ink font-medium bg-accent/[0.08]"
                      : "border-transparent text-ink-muted hover:text-ink hover:bg-surface"
                  }`}
                >
                  <span className="font-mono text-[10px] opacity-70">{index}</span>
                  <span>{label}</span>
                </button>
              );
            })}
          </nav>

          {/* Desktop editorial index navigation */}
          <nav aria-label="Primary navigation" className="hidden md:flex flex-col gap-7">
            {NAV_GROUPS.map((group) => (
              <div key={group.title} className="space-y-2">
                <div className="eyebrow px-3 text-[9px] tracking-[0.16em] text-ink-muted/80">
                  {group.title}
                </div>
                <div className="flex flex-col gap-1">
                  {group.items.map(({ key, index, label, icon: Icon }) => {
                    const isActive = active === key;
                    return (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setActive(key)}
                        aria-current={isActive ? "page" : undefined}
                        className={`group flex items-center gap-3 px-3 py-2 rounded-lg text-[13px] text-left border transition-all duration-200 ${
                          isActive
                            ? "border-accent/20 text-ink font-medium bg-accent/[0.08] shadow-[inset_3px_0_0_rgb(var(--rr-accent-rgb))]"
                            : "border-transparent text-ink-secondary hover:text-ink hover:bg-surface/75"
                        }`}
                      >
                        <Icon
                          className={`w-4 h-4 shrink-0 ${
                            isActive ? "text-accent" : "text-ink-muted group-hover:text-ink-secondary"
                          }`}
                          strokeWidth={1.7}
                        />
                        <span className="flex-1 truncate">{label}</span>
                        <span className="font-mono text-[9px] tabular-nums text-ink-muted/70">{index}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </nav>
        </div>

        <div className="hidden md:flex flex-col gap-3 p-5 border-t border-rule bg-canvas/20">
          <button
            type="button"
            onClick={handleToggleTheme}
            aria-label={theme === "paper" ? "Switch to dark carbon theme" : "Switch to light paper theme"}
            className="flex items-center justify-between w-full px-3 py-2 border border-rule bg-surface/70 hover:border-rule-strong rounded-lg text-[11px] font-mono text-ink-secondary hover:text-ink transition-all duration-200"
          >
            <span className="uppercase tracking-[0.1em]">
              {theme === "paper" ? "Paper / Light" : "Carbon / Dark"}
            </span>
            {theme === "paper" ? (
              <Moon className="w-3.5 h-3.5 shrink-0" strokeWidth={1.5} />
            ) : (
              <Sun className="w-3.5 h-3.5 shrink-0" strokeWidth={1.5} />
            )}
          </button>

          <div className="space-y-1.5 font-mono text-[10px] text-ink-muted px-0.5">
            <div className="flex items-center gap-2">
              <span
                className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                  online ? "bg-accent" : "bg-warn"
                }`}
              />
              <span className="uppercase tracking-[0.08em]">
                {online ? "Local-first · Online" : "Offline mode"}
              </span>
            </div>
            <div className="tabular-nums truncate" title={lastSyncedAt || "Never synced"}>
              Sync {lastSyncedAt ? new Date(lastSyncedAt).toLocaleDateString() : "—"}
            </div>
          </div>
        </div>
      </aside>

      <main className="app-main flex-1 px-4 py-6 sm:px-6 md:px-10 md:py-10 lg:px-14 max-w-[1440px] w-full mx-auto min-w-0">
        <ErrorBoundary resetKey={active}>
          <Suspense
            fallback={
              <div className="border-t border-rule py-12 font-mono text-xs text-ink-muted">
                Loading section…
              </div>
            }
          >
            {active === "dashboard" && (
              <DashboardPage
                onInspectRepo={handleInspectRepo}
                onSyncComplete={(ts) => setLastSyncedAt(ts)}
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
            {active === "digest" && <DigestPage onOpenBilling={() => setActive("billing")} />}
            {active === "billing" && <BillingPage />}
            {active === "account" && <AccountPage />}
            {active === "settings" && <SettingsPage />}
          </Suspense>
        </ErrorBoundary>
      </main>
    </div>
  );
}

export default App;
