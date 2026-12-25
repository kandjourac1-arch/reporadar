import { useEffect, useState } from "react";
import { Download, FolderPlus, GitCompare, Plus, Trash2 } from "lucide-react";
import {
  Bar,
  BarChart,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { api } from "../api/client";
import type { CollectionView, RepositorySummary } from "../types";
import { ErrorBanner } from "../components/ErrorBanner";

interface Props {
  onInspectRepo?: (fullName: string) => void;
}

function CollectionViralCompare({ items }: { items: CollectionView["items"] }) {
  const [leftId, setLeftId] = useState<number>(items[0]?.repo.id ?? 0);
  const [rightId, setRightId] = useState<number>(items[1]?.repo.id ?? items[0]?.repo.id ?? 0);

  if (items.length < 2) return null;

  const left = items.find((i) => i.repo.id === leftId)?.repo ?? items[0].repo;
  const right = items.find((i) => i.repo.id === rightId)?.repo ?? items[1].repo;

  const chartData = [
    {
      metric: "Star Growth (35)",
      [left.name]: left.viral_score?.breakdown.star_growth ?? 0,
      [right.name]: right.viral_score?.breakdown.star_growth ?? 0,
    },
    {
      metric: "Fork Prog. (20)",
      [left.name]: left.viral_score?.breakdown.fork_progression ?? 0,
      [right.name]: right.viral_score?.breakdown.fork_progression ?? 0,
    },
    {
      metric: "Dev Activity (20)",
      [left.name]: left.viral_score?.breakdown.dev_activity ?? 0,
      [right.name]: right.viral_score?.breakdown.dev_activity ?? 0,
    },
    {
      metric: "Community (15)",
      [left.name]: left.viral_score?.breakdown.community_signals ?? 0,
      [right.name]: right.viral_score?.breakdown.community_signals ?? 0,
    },
    {
      metric: "Consistency (10)",
      [left.name]: left.viral_score?.breakdown.consistency ?? 0,
      [right.name]: right.viral_score?.breakdown.consistency ?? 0,
    },
  ];

  const leftKey = left.name === right.name ? `${left.owner}/${left.name}` : left.name;
  const rightKey = left.name === right.name ? `${right.owner}/${right.name}` : right.name;
  const normalizedData =
    left.name === right.name
      ? [
          { metric: "Star Growth (35)", [leftKey]: left.viral_score?.breakdown.star_growth ?? 0, [rightKey]: right.viral_score?.breakdown.star_growth ?? 0 },
          { metric: "Fork Prog. (20)", [leftKey]: left.viral_score?.breakdown.fork_progression ?? 0, [rightKey]: right.viral_score?.breakdown.fork_progression ?? 0 },
          { metric: "Dev Activity (20)", [leftKey]: left.viral_score?.breakdown.dev_activity ?? 0, [rightKey]: right.viral_score?.breakdown.dev_activity ?? 0 },
          { metric: "Community (15)", [leftKey]: left.viral_score?.breakdown.community_signals ?? 0, [rightKey]: right.viral_score?.breakdown.community_signals ?? 0 },
          { metric: "Consistency (10)", [leftKey]: left.viral_score?.breakdown.consistency ?? 0, [rightKey]: right.viral_score?.breakdown.consistency ?? 0 },
        ]
      : chartData;

  return (
    <div className="pt-4 border-t border-slate-800/70 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-xs uppercase tracking-wider text-cyan-400 font-semibold flex items-center gap-1.5">
          <GitCompare className="w-3.5 h-3.5" /> Side-by-Side Viral Score Comparison
        </h3>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <select
            value={left.id}
            onChange={(e) => setLeftId(Number(e.target.value))}
            className="bg-[#080B12] border border-slate-800 rounded px-2 py-1"
          >
            {items.map((i) => (
              <option key={i.repo.id} value={i.repo.id}>
                {i.repo.full_name} ({i.repo.viral_score?.total_score ?? 0})
              </option>
            ))}
          </select>
          <span className="text-slate-500">vs</span>
          <select
            value={right.id}
            onChange={(e) => setRightId(Number(e.target.value))}
            className="bg-[#080B12] border border-slate-800 rounded px-2 py-1"
          >
            {items.map((i) => (
              <option key={i.repo.id} value={i.repo.id}>
                {i.repo.full_name} ({i.repo.viral_score?.total_score ?? 0})
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="h-52">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={normalizedData}>
            <XAxis dataKey="metric" stroke="#94a3b8" fontSize={11} />
            <YAxis stroke="#94a3b8" fontSize={11} domain={[0, 35]} />
            <Tooltip
              contentStyle={{
                backgroundColor: "#111827",
                borderColor: "#334155",
                color: "#f8fafc",
              }}
            />
            <Legend wrapperStyle={{ fontSize: "11px" }} />
            <Bar dataKey={leftKey} fill="#6366F1" radius={[4, 4, 0, 0]} />
            <Bar dataKey={rightKey} fill="#06B6D4" radius={[4, 4, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

export function CollectionsPage({ onInspectRepo }: Props) {
  const [collections, setCollections] = useState<CollectionView[]>([]);
  const [trackedRepos, setTrackedRepos] = useState<RepositorySummary[]>([]);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [addRepoByCol, setAddRepoByCol] = useState<Record<number, number>>({});
  const [addNoteByCol, setAddNoteByCol] = useState<Record<number, string>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      setError(null);
      const [cols, trend] = await Promise.all([
        api.getCollections(),
        api.getTrending(new URLSearchParams({ page: "1", page_size: "50", sort_by: "stars" })),
      ]);
      setCollections(cols);
      setTrackedRepos(trend.items);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load collections");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const handleCreate = async () => {
    if (!name.trim()) {
      setError("Collection name is required.");
      return;
    }
    try {
      setError(null);
      await api.createCollection(name.trim(), description.trim());
      setName("");
      setDescription("");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not create collection");
    }
  };

  const handleDeleteCollection = async (id: number) => {
    try {
      setError(null);
      await api.deleteCollection(id);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not delete collection");
    }
  };

  const handleAddItem = async (collectionId: number) => {
    const repoId = addRepoByCol[collectionId] || trackedRepos[0]?.id;
    if (!repoId) {
      setError("Sync repositories first before adding items to a collection.");
      return;
    }
    try {
      setError(null);
      await api.addToCollection(collectionId, repoId, addNoteByCol[collectionId] || "");
      setAddNoteByCol((prev) => ({ ...prev, [collectionId]: "" }));
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not add repository to collection");
    }
  };

  const handleRemoveItem = async (collectionId: number, repoId: number) => {
    try {
      setError(null);
      await api.removeFromCollection(collectionId, repoId);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not remove repository");
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Collections</h1>
        <p className="text-sm text-slate-400">
          Organize saved repositories, add notes, compare Viral Scores, and export to Markdown, JSON, or CSV.
        </p>
      </div>

      {error && <ErrorBanner message={error} onRetry={() => void load()} />}

      <div className="glass-card p-4 flex flex-wrap gap-3">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && void handleCreate()}
          placeholder="Collection name"
          className="bg-[#080B12] border border-slate-800 rounded-lg px-3 py-2 text-sm w-56 focus:outline-none focus:border-indigo-500"
        />
        <input
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && void handleCreate()}
          placeholder="Description (optional)"
          className="flex-1 min-w-[200px] bg-[#080B12] border border-slate-800 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-indigo-500"
        />
        <button
          onClick={() => void handleCreate()}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-sm font-medium"
        >
          <FolderPlus className="w-4 h-4" /> Create
        </button>
      </div>

      {loading ? (
        <div className="glass-card p-8 text-center text-sm text-slate-400">
          Loading collections...
        </div>
      ) : collections.length === 0 ? (
        <div className="glass-card p-8 text-center text-sm text-slate-400">
          No collections yet. Create one above to start organizing repositories.
        </div>
      ) : (
        <div className="space-y-4">
          {collections.map((c) => (
            <div key={c.id} className="glass-card p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-lg font-semibold">{c.name}</h2>
                  {c.description && <p className="text-sm text-slate-400">{c.description}</p>}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <a
                    href={`/api/collections/${c.id}/export/markdown`}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs"
                  >
                    <Download className="w-3.5 h-3.5" /> MD
                  </a>
                  <a
                    href={`/api/collections/${c.id}/export/json`}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs"
                  >
                    <Download className="w-3.5 h-3.5" /> JSON
                  </a>
                  <a
                    href={`/api/collections/${c.id}/export/csv`}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs"
                  >
                    <Download className="w-3.5 h-3.5" /> CSV
                  </a>
                  <button
                    onClick={() => void handleDeleteCollection(c.id)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 text-xs"
                    title="Delete collection"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {trackedRepos.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-800/70">
                  <select
                    value={addRepoByCol[c.id] || trackedRepos[0]?.id || ""}
                    onChange={(e) =>
                      setAddRepoByCol((prev) => ({ ...prev, [c.id]: Number(e.target.value) }))
                    }
                    className="bg-[#080B12] border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs max-w-[240px]"
                  >
                    {trackedRepos.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.full_name}
                      </option>
                    ))}
                  </select>
                  <input
                    value={addNoteByCol[c.id] || ""}
                    onChange={(e) =>
                      setAddNoteByCol((prev) => ({ ...prev, [c.id]: e.target.value }))
                    }
                    placeholder="Notes (saved / updated on conflict)"
                    className="flex-1 min-w-[160px] bg-[#080B12] border border-slate-800 rounded-lg px-2.5 py-1.5 text-xs"
                  />
                  <button
                    onClick={() => void handleAddItem(c.id)}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-indigo-600/80 hover:bg-indigo-500 text-xs font-medium"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add / Update
                  </button>
                </div>
              )}

              {c.items.length === 0 ? (
                <p className="text-xs text-slate-500">No repositories in this collection yet.</p>
              ) : (
                <>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="text-slate-400 border-b border-slate-800">
                          <th className="py-2 pr-3">Repository</th>
                          <th className="py-2 pr-3">Language</th>
                          <th className="py-2 pr-3 text-right">Stars</th>
                          <th className="py-2 pr-3 text-right">Forks</th>
                          <th className="py-2 pr-3 text-right">Viral</th>
                          <th className="py-2 pr-3">License</th>
                          <th className="py-2 pr-3">Notes</th>
                          <th className="py-2 text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/60">
                        {c.items.map((item) => (
                          <tr key={item.repo.id}>
                            <td className="py-2 pr-3 font-medium">
                              {onInspectRepo ? (
                                <button
                                  onClick={() => onInspectRepo(item.repo.full_name)}
                                  className="text-indigo-300 hover:underline"
                                >
                                  {item.repo.full_name}
                                </button>
                              ) : (
                                item.repo.full_name
                              )}
                            </td>
                            <td className="py-2 pr-3 text-cyan-300">{item.repo.language || "—"}</td>
                            <td className="py-2 pr-3 text-right">{item.repo.stars.toLocaleString()}</td>
                            <td className="py-2 pr-3 text-right">{item.repo.forks.toLocaleString()}</td>
                            <td className="py-2 pr-3 text-right">
                              {item.repo.viral_score
                                ? `${item.repo.viral_score.total_score}${item.repo.viral_score.is_provisional ? "*" : ""}`
                                : "—"}
                            </td>
                            <td className="py-2 pr-3 text-slate-400">{item.repo.license_name || "—"}</td>
                            <td className="py-2 pr-3 text-slate-300 max-w-[200px] truncate" title={item.notes}>
                              {item.notes || "—"}
                            </td>
                            <td className="py-2 text-right">
                              <button
                                onClick={() => void handleRemoveItem(c.id, item.repo.id)}
                                className="p-1 text-slate-400 hover:text-rose-400"
                                title="Remove from collection"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <CollectionViralCompare items={c.items} />
                </>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
