import { useEffect, useState } from "react";
import {
  ArrowUpRight,
  Download,
  Folder,
  FolderOpen,
  FolderPlus,
  Plus,
  Trash2,
} from "lucide-react";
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
import { EmptyState, Skeleton } from "../components/ui";
import { sanitizeFilename } from "../utils/format";
import {
  CHART_COLORS,
  CHART_CURSOR_STYLE,
  CHART_TICK_STYLE,
  CHART_TOOLTIP_LABEL_STYLE,
  CHART_TOOLTIP_STYLE,
} from "../utils/chartTheme";

interface Props {
  onInspectRepo?: (fullName: string) => void;
}

function ScorePill({ score }: { score: CollectionView["items"][number]["repo"]["viral_score"] }) {
  if (!score) return <span className="text-ink-muted">—</span>;
  const tone =
    score.total_score >= 75 ? "chip chip-accent" : score.total_score >= 45 ? "chip chip-success" : "chip chip-warn";
  return (
    <span
      className={`${tone} px-2 py-0.5 font-mono text-[11px] tabular-nums`}
      title={
        score.is_provisional
          ? "Provisional score — less than 24 h of history."
          : `Based on ${score.snapshot_count} snapshots.`
      }
    >
      {Math.round(score.total_score)}
      {score.is_provisional ? "*" : ""}
    </span>
  );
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
      metric: "Star growth",
      [leftKey]: left.viral_score?.breakdown.star_growth ?? 0,
      [rightKey]: right.viral_score?.breakdown.star_growth ?? 0,
    },
    {
      metric: "Fork progress",
      [leftKey]: left.viral_score?.breakdown.fork_progression ?? 0,
      [rightKey]: right.viral_score?.breakdown.fork_progression ?? 0,
    },
    {
      metric: "Dev activity",
      [leftKey]: left.viral_score?.breakdown.dev_activity ?? 0,
      [rightKey]: right.viral_score?.breakdown.dev_activity ?? 0,
    },
    {
      metric: "Community",
      [leftKey]: left.viral_score?.breakdown.community_signals ?? 0,
      [rightKey]: right.viral_score?.breakdown.community_signals ?? 0,
    },
    {
      metric: "For its size",
      [leftKey]: left.viral_score?.breakdown.relative_growth ?? 0,
      [rightKey]: right.viral_score?.breakdown.relative_growth ?? 0,
    },
  ];

  return (
    <div className="space-y-4 border-t border-rule/60 pt-5">
      <div className="flex flex-col gap-3 xl:flex-row xl:items-end xl:justify-between">
        <div>
          <h3 className="font-display text-[18px] font-semibold tracking-[-0.025em] text-ink">
            Side-by-Side Comparison
          </h3>
          <p className="mt-1 text-[12px] text-ink-muted">
            Compare the momentum signals behind two projects in this collection
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={left.id}
            onChange={(e) => setLeftId(Number(e.target.value))}
            aria-label="First repository to compare"
            className="input-field w-auto max-w-[220px] py-1.5 text-[11.5px]"
          >
            {items.map((i) => (
              <option key={i.repo.id} value={i.repo.id}>
                {i.repo.full_name} ({Math.round(i.repo.viral_score?.total_score ?? 0)})
              </option>
            ))}
          </select>
          <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full border border-rule/70 bg-subtle/50 text-[10px] font-semibold text-ink-muted">
            vs
          </span>
          <select
            value={right.id}
            onChange={(e) => setRightId(Number(e.target.value))}
            aria-label="Second repository to compare"
            className="input-field w-auto max-w-[220px] py-1.5 text-[11.5px]"
          >
            {items.map((i) => (
              <option key={i.repo.id} value={i.repo.id}>
                {i.repo.full_name} ({Math.round(i.repo.viral_score?.total_score ?? 0)})
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="h-[270px] w-full rounded-2xl border border-rule/55 bg-canvas/25 p-3">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={normalizedData} margin={{ top: 8, right: 8, left: -14, bottom: 0 }}>
            <CartesianGrid vertical={false} stroke={CHART_COLORS.grid} strokeDasharray="4 6" />
            <XAxis
              dataKey="metric"
              tick={CHART_TICK_STYLE}
              axisLine={false}
              tickLine={false}
              tickMargin={10}
            />
            <YAxis
              tick={CHART_TICK_STYLE}
              axisLine={false}
              tickLine={false}
              width={42}
              domain={[0, 35]}
            />
            <Tooltip
              contentStyle={CHART_TOOLTIP_STYLE}
              labelStyle={CHART_TOOLTIP_LABEL_STYLE}
              cursor={CHART_CURSOR_STYLE}
            />
            <Legend
              iconType="circle"
              iconSize={8}
              wrapperStyle={{
                fontSize: "11px",
                color: "var(--rr-ink-secondary)",
                paddingTop: "8px",
              }}
            />
            <Bar dataKey={leftKey} fill="#0a84ff" radius={[7, 7, 7, 7]} barSize={16} />
            <Bar dataKey={rightKey} fill="#bf5af2" radius={[7, 7, 7, 7]} barSize={16} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

function CollectionsSkeleton() {
  return (
    <div className="space-y-5" role="status" aria-label="Loading collections">
      {Array.from({ length: 2 }).map((_, i) => (
        <div key={i} className="panel space-y-5 p-6">
          <div className="flex items-center gap-3.5">
            <Skeleton className="h-11 w-11 rounded-[14px]" />
            <div className="space-y-2">
              <Skeleton className="h-6 w-48" />
              <Skeleton className="h-3 w-72" />
            </div>
          </div>
          <Skeleton className="h-40 w-full rounded-2xl" />
        </div>
      ))}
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
        description="Curated shortlists of repositories — keep notes, compare momentum side by side, and export to Markdown, JSON, or CSV."
        actions={
          !loading ? (
            <span className="chip px-3 py-1.5 tabular-nums">
              {collections.length} collection{collections.length === 1 ? "" : "s"}
            </span>
          ) : undefined
        }
      />

      {error && <ErrorBanner message={error} onRetry={() => void load()} />}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void handleCreate();
        }}
        className="panel flex flex-col gap-3 p-4 sm:p-5 xl:flex-row xl:items-center"
      >
        <div className="flex shrink-0 items-center gap-3 xl:mr-1">
          <span className="grid h-10 w-10 place-items-center rounded-[13px] border border-violet/25 bg-violet/[0.13] text-violet">
            <FolderPlus className="h-[18px] w-[18px]" strokeWidth={1.8} />
          </span>
          <div>
            <p className="text-[13px] font-semibold tracking-[-0.01em] text-ink">New collection</p>
            <p className="text-[11px] text-ink-muted">Group projects worth revisiting</p>
          </div>
        </div>
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Collection name"
          aria-label="Collection name"
          className="input-field w-full xl:max-w-[230px]"
        />
        <input
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Description (optional)"
          aria-label="Collection description"
          className="input-field w-full xl:min-w-0 xl:flex-1"
        />
        <button type="submit" className="btn-primary shrink-0">
          <Plus className="h-4 w-4" strokeWidth={1.9} /> Create collection
        </button>
      </form>

      {loading ? (
        <CollectionsSkeleton />
      ) : collections.length === 0 ? (
        <EmptyState
          icon={FolderPlus}
          tone="violet"
          title="No collections yet"
          description="Create your first collection above, then add repositories from your tracked index or from the Trending Radar."
        />
      ) : (
        <div className="stagger space-y-5">
          {collections.map((c) => (
            <section key={c.id} className="panel space-y-5 p-5 sm:p-6">
              <div className="flex flex-col gap-4 xl:flex-row xl:items-start xl:justify-between">
                <div className="flex min-w-0 items-start gap-3.5">
                  <span className="grid h-11 w-11 shrink-0 place-items-center rounded-[14px] border border-violet/25 bg-violet/[0.13] text-violet">
                    <Folder className="h-[19px] w-[19px]" strokeWidth={1.8} />
                  </span>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <h2 className="break-words font-display text-[24px] font-semibold leading-tight tracking-[-0.03em] text-ink">
                        {c.name}
                      </h2>
                      <span className="chip px-2 py-0.5 text-[10.5px] tabular-nums">
                        {c.items.length} item{c.items.length === 1 ? "" : "s"}
                      </span>
                    </div>
                    {c.description && (
                      <p className="mt-1.5 max-w-2xl text-[13px] leading-relaxed text-ink-secondary">
                        {c.description}
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                  <span className="mr-1 text-[11px] font-medium text-ink-muted">Export</span>
                  {(
                    [
                      ["markdown", "MD", "Export as Markdown"],
                      ["json", "JSON", "Export as JSON"],
                      ["csv", "CSV", "Export as CSV"],
                    ] as const
                  ).map(([fmt, label, title]) => (
                    <button
                      key={fmt}
                      type="button"
                      onClick={() => void handleExport(c.id, c.name, fmt)}
                      title={title}
                      className="btn-secondary min-h-0 px-2.5 py-1.5 text-[11px] font-mono"
                    >
                      <Download className="h-3 w-3" strokeWidth={1.8} /> {label}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => void handleDeleteCollection(c.id)}
                    className="btn-ghost btn-icon ml-1 text-ink-muted hover:text-danger"
                    title="Delete collection"
                    aria-label={`Delete collection ${c.name}`}
                  >
                    <Trash2 className="h-4 w-4" strokeWidth={1.8} />
                  </button>
                </div>
              </div>

              <div className="space-y-3 border-t border-rule/60 pt-4">
                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    className={`btn-secondary min-h-0 px-3.5 py-2 text-xs ${
                      openPicker === c.id ? "border-accent/40 text-ink" : ""
                    }`}
                    onClick={() => setOpenPicker(openPicker === c.id ? null : c.id)}
                    aria-expanded={openPicker === c.id}
                  >
                    <Plus className="h-3.5 w-3.5" strokeWidth={1.9} />
                    {openPicker === c.id ? "Close repository browser" : "Add or update repository"}
                  </button>
                  {openPicker !== c.id && selectedNames[c.id] && (
                    <span className="chip chip-accent px-2.5 py-1 font-mono text-[10.5px]">
                      Last selected: {selectedNames[c.id]}
                    </span>
                  )}
                </div>

                {openPicker === c.id && (
                  <div className="animate-rise space-y-3 rounded-2xl border border-rule/60 bg-canvas/30 p-4">
                    <RepositoryPicker
                      onSelect={(repo) => {
                        setAddRepoByCol((prev) => ({ ...prev, [c.id]: repo.id }));
                        setSelectedNames((prev) => ({ ...prev, [c.id]: repo.full_name }));
                      }}
                    />
                    <div className="flex flex-col gap-2.5 border-t border-rule/60 pt-3.5 lg:flex-row lg:items-center">
                      {selectedNames[c.id] ? (
                        <span className="chip chip-accent shrink-0 px-2.5 py-1 font-mono text-[10.5px]">
                          Selected: {selectedNames[c.id]}
                        </span>
                      ) : (
                        <span className="shrink-0 text-[11.5px] text-ink-muted">
                          Choose a repository above first.
                        </span>
                      )}
                      <input
                        value={addNoteByCol[c.id] || ""}
                        onChange={(e) =>
                          setAddNoteByCol((prev) => ({ ...prev, [c.id]: e.target.value }))
                        }
                        placeholder="Note (optional, saved or updated on conflict)"
                        className="input-field min-w-0 flex-1 py-2 text-xs"
                      />
                      <button
                        type="button"
                        onClick={() => void handleAddItem(c.id)}
                        disabled={!addRepoByCol[c.id]}
                        className="btn-primary min-h-0 shrink-0 px-4 py-2 text-xs"
                      >
                        <Plus className="h-3.5 w-3.5" strokeWidth={1.9} /> Add / Update
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {c.items.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-rule-strong/50 bg-canvas/20 px-4 py-8 text-center">
                  <FolderOpen className="h-5 w-5 text-ink-muted" strokeWidth={1.6} />
                  <p className="text-[12.5px] text-ink-secondary">No repositories in this collection yet.</p>
                  <p className="text-[11.5px] text-ink-muted">
                    Use “Add or update repository” above to bring in your first project.
                  </p>
                </div>
              ) : (
                <>
                  <div className="overflow-x-auto rounded-2xl border border-rule/60 bg-canvas/20">
                    <table className="data-table min-w-[780px]">
                      <thead>
                        <tr>
                          <th className="pl-4">Repository</th>
                          <th>Language</th>
                          <th className="text-right">Stars</th>
                          <th className="text-right">Forks</th>
                          <th className="text-center">Viral</th>
                          <th>License</th>
                          <th>Notes</th>
                          <th className="pr-4 text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody>
                        {c.items.map((item) => (
                          <tr key={item.repo.id} className="group">
                            <td className="pl-4">
                              <div className="flex items-center gap-2.5">
                                <span
                                  className="grid h-7 w-7 shrink-0 place-items-center rounded-[9px] bg-gradient-to-br from-accent to-violet text-[11px] font-semibold text-white"
                                  aria-hidden="true"
                                >
                                  {item.repo.name.charAt(0).toUpperCase()}
                                </span>
                                {onInspectRepo ? (
                                  <button
                                    type="button"
                                    onClick={() => onInspectRepo(item.repo.full_name)}
                                    className="inline-flex items-center gap-1 text-left font-mono text-[11.5px] font-medium text-ink transition-colors hover:text-accent"
                                  >
                                    {item.repo.full_name}
                                    <ArrowUpRight className="h-3 w-3 opacity-0 transition-opacity group-hover:opacity-70" strokeWidth={1.9} />
                                  </button>
                                ) : (
                                  <span className="font-mono text-[11.5px] font-medium text-ink">
                                    {item.repo.full_name}
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="whitespace-nowrap text-ink-secondary">
                              {item.repo.language ? (
                                <span className="inline-flex items-center gap-1.5">
                                  <span className="h-1.5 w-1.5 rounded-full bg-accent/80" />
                                  {item.repo.language}
                                </span>
                              ) : (
                                "—"
                              )}
                            </td>
                            <td className="text-right font-mono text-[11.5px] tabular-nums text-ink">
                              {item.repo.stars.toLocaleString()}
                            </td>
                            <td className="text-right font-mono text-[11.5px] tabular-nums text-ink-secondary">
                              {item.repo.forks.toLocaleString()}
                            </td>
                            <td className="text-center">
                              <ScorePill score={item.repo.viral_score} />
                            </td>
                            <td className="max-w-[120px] truncate text-[11.5px] text-ink-muted">
                              {item.repo.license_name || "—"}
                            </td>
                            <td
                              className="max-w-[190px] truncate text-ink-secondary"
                              title={item.notes}
                            >
                              {item.notes || "—"}
                            </td>
                            <td className="pr-4 text-right">
                              <button
                                type="button"
                                onClick={() => void handleRemoveItem(c.id, item.repo.id)}
                                className="grid h-7 w-7 place-items-center rounded-full text-ink-muted transition-colors hover:bg-danger/10 hover:text-danger"
                                title="Remove from collection"
                                aria-label={`Remove ${item.repo.full_name}`}
                              >
                                <Trash2 className="h-3.5 w-3.5" strokeWidth={1.8} />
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
