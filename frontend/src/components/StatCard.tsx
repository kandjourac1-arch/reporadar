import type { ReactNode } from "react";

interface Props {
  label: string;
  value: string | number;
  icon: ReactNode;
  sub?: string;
}

export function StatCard({ label, value, icon, sub }: Props) {
  return (
    <div className="glass-card p-4 flex items-start justify-between hover:border-indigo-500/40 transition-colors">
      <div>
        <p className="text-xs uppercase tracking-wider text-slate-400">{label}</p>
        <p className="text-2xl font-bold mt-1 text-slate-50">{value}</p>
        {sub && <p className="text-xs text-slate-400 mt-1">{sub}</p>}
      </div>
      <div className="p-2.5 rounded-lg bg-indigo-500/10 text-indigo-400">{icon}</div>
    </div>
  );
}
