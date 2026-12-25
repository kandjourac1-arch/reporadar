import { Suspense, lazy, useEffect, useState } from "react";
import {
  Bookmark,
  Cpu,
  CreditCard,
  Flame,
  LayoutDashboard,
  Lightbulb,
  Newspaper,
  Radar,
  Settings,
  Shield,
  TrendingUp,
} from "lucide-react";
import { api } from "./api/client";
import { ErrorBoundary } from "./components/ErrorBoundary";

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

const NAV_ITEMS: { key: NavKey; label: string; icon: typeof LayoutDashboard }[] = [
  { key: "dashboard", label: "Dashboard", icon: LayoutDashboard },
  { key: "trending", label: "Trending", icon: Flame },
  { key: "intelligence", label: "Intelligence", icon: Cpu },
  { key: "trends", label: "Trends", icon: TrendingUp },
  { key: "ideas", label: "Idea Generator", icon: Lightbulb },
  { key: "collections", label: "Collections", icon: Bookmark },
  { key: "digest", label: "Digest / Newsletter", icon: Newspaper },
  { key: "billing", label: "Plans & Billing", icon: CreditCard },
  { key: "account", label: "Account", icon: Shield },
  { key: "settings", label: "Settings", icon: Settings },
];

export function App() {
  const [active, setActive] = useState<NavKey>("dashboard");
  const [selectedRepo, setSelectedRepo] = useState<string>("");
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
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

  const handleInspectRepo = (fullName: string) => {
    setSelectedRepo(fullName);
    setActive("intelligence");
  };

  return (
    <div className="min-h-screen bg-[#080B12] text-[#F8FAFC] flex flex-col md:flex-row">
      <aside className="w-full md:w-60 border-b md:border-b-0 md:border-r border-slate-800/80 bg-[#0B0F19] p-4 flex flex-col justify-between shrink-0">
        <div>
          <div className="flex items-center gap-2.5 px-2 py-2 mb-6">
            <div className="p-2 rounded-lg bg-indigo-600/20 text-indigo-400">
              <Radar className="w-5 h-5" />
            </div>
            <div>
              <div className="font-bold tracking-wider text-sm">REPORADAR</div>
              <div className="text-[10px] text-slate-400">Trend Intelligence</div>
            </div>
          </div>

          <nav className="flex md:flex-col gap-1 overflow-x-auto">
            {NAV_ITEMS.map(({ key, label, icon: Icon }) => {
              const isActive = active === key;
              return (
                <button
                  key={key}
                  onClick={() => setActive(key)}
                  className={`flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm font-medium whitespace-nowrap transition-colors ${
                    isActive
                      ? "bg-indigo-600/20 text-indigo-300 border border-indigo-500/30"
                      : "text-slate-400 hover:text-slate-100 hover:bg-slate-800/50"
                  }`}
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="hidden md:block text-[11px] text-slate-500 px-2 pt-4 border-t border-slate-800/60 space-y-1">
          <div className="flex items-center gap-1.5">
            <span
              className={`w-2 h-2 rounded-full ${online ? "bg-emerald-500" : "bg-amber-500"}`}
            />
            <span>{online ? "Local-first • Online" : "Offline mode"}</span>
          </div>
          <div className="text-[10px] truncate" title={lastSyncedAt || "Never synced"}>
            Sync: {lastSyncedAt ? new Date(lastSyncedAt).toLocaleDateString() : "Never"}
          </div>
        </div>
      </aside>

      <main className="flex-1 p-5 md:p-8 overflow-y-auto max-w-7xl w-full mx-auto">
        <ErrorBoundary resetKey={active}>
          <Suspense
            fallback={
              <div className="glass-card p-10 text-center text-sm text-slate-400">
                Loading view...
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
