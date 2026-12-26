import { useEffect, useState } from "react";
import { Download, Plus, Trash2 } from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { api, downloadAuthenticated } from "../api/client";
import type { CollectionView } from "../types";
import { ErrorBanner } from "../components/ErrorBanner";
import { PageHeader } from "../components/PageHeader";
import { RepositoryPicker } from "../components/RepositoryPicker";
import { sanitizeFilename } from "../utils/format";
import {
  CHART_COLORS,
  CHART_CURSOR_STYLE,
  CHART_TICK_STYLE,
  CHART_TOOLTIP_STYLE,
} from "../utils/chartTheme";

interface Props {
  onInspectRepo?: (fullName: string) => void;
}

function CollectionViralCompare({ items }: { items: CollectionView["items"] }) {
  const [leftId, setLeftId] = useState<number>(items[0]?.repo.id ?? 0);
  const [rightId, setRightId] = useState<number>(items[1]?.repo.id ?? items[0]?.repo.id ?? 0);

  if (items.length < 2) return null;

  const left = items.find((i) => i.repo.id === leftId)?.repo ?? items[0].repo;
  const right = items.find((i) => i.repo.id === rightId)?.repo ?? items[1].repo;

  const leftKey = left.name === right.name ? `${left.owner}/${left.name}` : left.name;
  const rightKey = left.name === right.name ? `${right.owner}/${right.name}` : right.name;

  const normalizedData = [
    {
      metric: "Star Growth (35)",
      [leftKey]: left.viral_score?.breakdown.star_growth ?? 0,
      [rightKey]: right.viral_score?.breakdown.star_growth ?? 0,
    },
    {
      metric: "Fork Prog. (20)",
      [leftKey]: left.viral_score?.breakdown.fork_progression ?? 0,
      [rightKey]: right.viral_score?.breakdown.fork_progression ?? 0,
    },
    {
      metric: "Dev Activity (20)",
      [leftKey]: left.viral_score?.breakdown.dev_activity ?? 0,
      [rightKey]: right.viral_score?.breakdown.dev_activity ?? 0,
    },
    {
      metric: "Community (15)",
      [leftKey]: left.viral_score?.breakdown.community_signals ?? 0,
      [rightKey]: right.viral_score?.breakdown.community_signals ?? 0,
    },
    {
      metric: "Consistency (10)",
      [leftKey]: left.viral_score?.breakdown.consistency ?? 0,
      [rightKey]: right.viral_score?.breakdown.consistency ?? 0,
    },
  ];

  return (
    <div className="pt-5 border-t border-rule space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="eyebrow">Side-by-Side Viral Score Comparison</h3>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <select
            value={left.id}
            onChange={(e) => setLeftId(Number(e.target.value))}
            className="input-field py-1 px-2 text-[11px] font-mono"
          >
            {items.map((i) => (
              <option key={i.repo.id} value={i.repo.id}>
                {i.repo.full_name} ({i.repo.viral_score?.total_score ?? 0})
              </option>
            ))}
          </select>
          <span className="font-mono text-[10px] text-ink-muted uppercase">vs</span>
          <select
            value={right.id}
            onChange={(e) => setRightId(Number(e.target.value))}
            className="input-field py-1 px-2 text-[11px] font-mono"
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
            <CartesianGrid vertical={false} stroke={CHART_COLORS.grid} />
            <XAxis
              dataKey="metric"
              tick={CHART_TICK_STYLE}
              axisLine={{ stroke: CHART_COLORS.grid }}
              tickLine={false}
            />
            <YAxis
              tick={CHART_TICK_STYLE}
              axisLine={false}
              tickLine={false}
              width={32}
              domain={[0, 35]}
            />
            <Tooltip contentStyle={CHART_TOOLTIP_STYLE} cursor={CHART_CURSOR_STYLE} />
            <Legend
              wrapperStyle={{
                fontSize: "10px",
                fontFamily: '"Cascadia Mono", Consolas, ui-monospace, monospace',
              }}
            />
            <Bar dataKey={leftKey} fill={CHART_COLORS.primary} radius={[1, 1, 0, 0]} />
            <Bar dataKey={rightKey} fill={CHART_COLORS.accent} radius={[1, 1, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

export function CollectionsPage({ onInspectRepo }: Props) {
  const [collections, setCollections] = useState<CollectionView[]>([]);
  const [openPicker, setOpenPicker] = useState<number | null>(null);
  const [addRepoByCol, setAddRepoByCol] = useState<Record<number, number>>({});
  const [selectedNames, setSelectedNames] = useState<Record<number, string>>({});
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [addNoteByCol, setAddNoteByCol] = useState<Record<number, string>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    try {
      setError(null);
      setCollections(await api.getCollections());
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

  const handleExport = async (
    collectionId: number,
    colName: string,
    fmt: "markdown" | "json" | "csv"
  ) => {
    const ext = fmt === "markdown" ? "md" : fmt;
    try {
      setError(null);
      await downloadAuthenticated(
        `/api/collections/${collectionId}/export/${fmt}`,
        `reporadar-${sanitizeFilename(colName, "collection")}.${ext}`
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : "Export failed");
    }
  };

  const handleDeleteCollection = async (id: number) => {
    if (!window.confirm("Delete this collection and its notes?")) return;
    try {
      setError(null);
      await api.deleteCollection(id);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not delete collection");
    }
  };

  const handleAddItem = async (collectionId: number) => {
    const repoId = addRepoByCol[collectionId];
    if (!repoId) {
      setError("Sync repositories first before adding items to a collection.");
      return;
    }
    try {
      setError(null);
      await api.addToCollection(collectionId, repoId, addNoteByCol[collectionId] || "");
      setAddNoteByCol((prev) => ({ ...prev, [collectionId]: "" }));
      setOpenPicker(null);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not add repository to collection");
    }
  };

  const handleRemoveItem = async (collectionId: number, repoId: number) => {
    if (!window.confirm("Remove this repository from the collection?")) return;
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
      <PageHeader
        index="06"
        section="Research"
        title="Collections"
        description="Organize saved repositories, keep notes, compare Viral Scores, and export to Markdown, JSON, or CSV."
      />

      {error && <ErrorBanner message={error} onRetry={() => void load()} />}

      <div className="panel p-4 flex flex-wrap gap-3">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && void handleCreate()}
          placeholder="Collection name"
          className="input-field w-56"
        />
        <input
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && void handleCreate()}
          placeholder="Description (optional)"
          className="input-field flex-1 min-w-[200px]"
        />
        <button type="button" onClick={() => void handleCreate()} className="btn-primary">
          <Plus className="w-3.5 h-3.5" strokeWidth={1.5} /> Create
        </button>
      </div>

      {loading ? (
        <div className="py-16 font-mono text-xs text-ink-muted text-center border-b border-rule">
          Loading collections…
        </div>
      ) : collections.length === 0 ? (
        <div className="panel p-10 text-center text-sm text-ink-secondary">
          No collections yet. Create one above to start organizing repositories.
        </div>
      ) : (
        <div className="space-y-5">
          {collections.map((c) => (
            <section key={c.id} className="panel p-5 space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex items-baseline gap-2.5">
                    <h2 className="font-display text-2xl font-normal text-ink">{c.name}</h2>
                    <span className="font-mono text-[10px] text-ink-muted tabular-nums">
                      {c.items.length} item{c.items.length === 1 ? "" : "s"}
                    </span>
                  </div>
                  {c.description && <p className="text-sm text-ink-secondary">{c.description}</p>}
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void handleExport(c.id, c.name, "markdown")}
                    className="btn-secondary py-1.5 px-2.5 font-mono text-[11px]"
                  >
                    <Download className="w-3 h-3" strokeWidth={1.5} /> MD
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleExport(c.id, c.name, "json")}
                    className="btn-secondary py-1.5 px-2.5 font-mono text-[11px]"
                  >
                    <Download className="w-3 h-3" strokeWidth={1.5} /> JSON
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleExport(c.id, c.name, "csv")}
                    className="btn-secondary py-1.5 px-2.5 font-mono text-[11px]"
                  >
                    <Download className="w-3 h-3" strokeWidth={1.5} /> CSV
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDeleteCollection(c.id)}
                    className="btn-ghost text-ink-muted hover:text-danger p-1.5"
                    title="Delete collection"
                    aria-label={`Delete collection ${c.name}`}
                  >
                    <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} />
                  </button>
                </div>
              </div>

              <div className="space-y-3 pt-3 border-t border-rule">
                <button type="button" className="btn-secondary" onClick={() =>
                  setOpenPicker(openPicker === c.id ? null : c.id)}>
                  <Plus className="w-3.5 h-3.5" /> {openPicker === c.id ? "Close picker" : "Add / update repository"}
                </button>
                {openPicker === c.id && <>
                  <RepositoryPicker onSelect={(repo) => {
                    setAddRepoByCol((prev) => ({ ...prev, [c.id]: repo.id }));
                    setSelectedNames((prev) => ({ ...prev, [c.id]: repo.full_name }));
                  }} />
                  {selectedNames[c.id] && <p className="text-xs">Selected: {selectedNames[c.id]}</p>}
                  <div className="flex flex-wrap items-center gap-2">
                  <input
                    value={addNoteByCol[c.id] || ""}
                    onChange={(e) =>
                      setAddNoteByCol((prev) => ({ ...prev, [c.id]: e.target.value }))
                    }
                    placeholder="Notes (saved / updated on conflict)"
                    className="input-field flex-1 min-w-[160px] py-1.5 text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => void handleAddItem(c.id)}
                    disabled={!addRepoByCol[c.id]}
                    className="btn-secondary py-1.5"
                  >
                    <Plus className="w-3.5 h-3.5" strokeWidth={1.5} /> Add / Update
                  </button>
                  </div>
                </>}
              </div>

              {c.items.length === 0 ? (
                <p className="font-mono text-xs text-ink-muted py-4">
                  No repositories in this collection yet.
                </p>
              ) : (
                <>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="eyebrow text-[10px] border-b border-rule">
                          <th className="py-2.5 pr-3 font-normal">Repository</th>
                          <th className="py-2.5 pr-3 font-normal">Language</th>
                          <th className="py-2.5 pr-3 font-normal text-right">Stars</th>
                          <th className="py-2.5 pr-3 font-normal text-right">Forks</th>
                          <th className="py-2.5 pr-3 font-normal text-right">Viral</th>
                          <th className="py-2.5 pr-3 font-normal">License</th>
                          <th className="py-2.5 pr-3 font-normal">Notes</th>
                          <th className="py-2.5 font-normal text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-rule">
                        {c.items.map((item) => (
                          <tr key={item.repo.id} className="hover:bg-subtle/40 transition-colors">
                            <td className="py-2.5 pr-3 font-mono text-[11px]">
                              {onInspectRepo ? (
                                <button
                                  type="button"
                                  onClick={() => onInspectRepo(item.repo.full_name)}
                                  className="text-ink hover:text-accent underline decoration-rule-strong underline-offset-2"
                                >
                                  {item.repo.full_name}
                                </button>
                              ) : (
                                item.repo.full_name
                              )}
                            </td>
                            <td className="py-2.5 pr-3 text-ink-secondary">
                              {item.repo.language || "—"}
                            </td>
                            <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-ink">
                              {item.repo.stars.toLocaleString()}
                            </td>
                            <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-ink-secondary">
                              {item.repo.forks.toLocaleString()}
                            </td>
                            <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-accent">
                              {item.repo.viral_score
                                ? `${item.repo.viral_score.total_score}${item.repo.viral_score.is_provisional ? "*" : ""}`
                                : "—"}
                            </td>
                            <td className="py-2.5 pr-3 font-mono text-[11px] text-ink-muted">
                              {item.repo.license_name || "—"}
                            </td>
                            <td
                              className="py-2.5 pr-3 text-ink-secondary max-w-[200px] truncate"
                              title={item.notes}
                            >
                              {item.notes || "—"}
                            </td>
                            <td className="py-2.5 text-right">
                              <button
                                type="button"
                                onClick={() => void handleRemoveItem(c.id, item.repo.id)}
                                className="p-1 text-ink-muted hover:text-danger transition-colors"
                                title="Remove from collection"
                                aria-label={`Remove ${item.repo.full_name}`}
                              >
                                <Trash2 className="w-3.5 h-3.5" strokeWidth={1.5} />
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
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
