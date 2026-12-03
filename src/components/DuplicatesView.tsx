import { useVirtualizer } from '@tanstack/react-virtual';
import { listen } from '@tauri-apps/api/event';
import {
  ArrowLeft,
  CheckCircle2,
  Columns2,
  Copy,
  Film,
  ImageOff,
  Loader2,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  cancelDedupe,
  findDuplicates,
  findSimilarPhotos,
  formatApiError,
  formatBytes,
  formatDate,
  getThumbnailUrl,
  stageItemsTrash,
} from '../lib/api';
import type {
  DedupeProgress,
  DuplicateGroup,
  DuplicateScanResult,
  FolderSummary,
  MediaItem,
} from '../types/media';
import { CompareModal } from './CompareModal';

type DedupeMode = 'exact' | 'similar';
type KeepRule = 'smart' | 'largest' | 'oldest' | 'shortest' | 'folder';

interface DuplicatesViewProps {
  folders: FolderSummary[];
  onStaged: (stagedCount: number) => Promise<void>;
  onOpenReview: () => void;
  onBack: () => void;
  onNotify: (msg: string) => void;
}

function GroupThumbnail({ item }: { item: MediaItem }) {
  const [thumbUrl, setThumbUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    if (item.mediaType !== 'image') return;
    getThumbnailUrl(item.path)
      .then((url) => {
        if (active) {
          setFailed(false);
          setThumbUrl(url);
        }
      })
      .catch(() => {
        if (active) setFailed(true);
      });
    return () => {
      active = false;
    };
  }, [item.mediaType, item.path]);

  if (item.mediaType === 'video') {
    return (
      <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-lg border border-zinc-800 bg-zinc-950 text-zinc-400">
        <Film className="h-6 w-6" />
      </div>
    );
  }

  if (failed) {
    return (
      <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-lg border border-zinc-800 bg-zinc-950 text-zinc-500">
        <ImageOff className="h-5 w-5" />
      </div>
    );
  }

  if (!thumbUrl) {
    return (
      <div className="h-20 w-20 shrink-0 animate-pulse rounded-lg border border-zinc-800 bg-zinc-950" />
    );
  }

  return (
    <img
      src={thumbUrl}
      alt={item.fileName}
      className="h-20 w-20 shrink-0 rounded-lg border border-zinc-800 object-cover"
    />
  );
}

function pickKeepItem(
  items: MediaItem[],
  rule: KeepRule,
  preferredFolderId: number | null,
): MediaItem | undefined {
  if (items.length === 0) return undefined;
  const sorted = [...items].sort((a, b) => {
    if (rule === 'folder' && preferredFolderId !== null) {
      const aMatch = a.folderId === preferredFolderId ? 1 : 0;
      const bMatch = b.folderId === preferredFolderId ? 1 : 0;
      if (aMatch !== bMatch) return bMatch - aMatch;
    }
    if (rule === 'largest') {
      if (a.sizeBytes !== b.sizeBytes) return b.sizeBytes - a.sizeBytes;
    }
    if (rule === 'oldest') {
      if (a.capturedAt !== b.capturedAt) return a.capturedAt - b.capturedAt;
    }
    if (rule === 'shortest') {
      if (a.path.length !== b.path.length) return a.path.length - b.path.length;
    }
    return 0;
  });
  return sorted[0];
}

function buildAutoSelection(
  groups: DuplicateGroup[],
  rule: KeepRule,
  preferredFolderId: number | null,
): Set<number> {
  const next = new Set<number>();
  for (const group of groups) {
    const keepItem = pickKeepItem(group.items, rule, preferredFolderId);
    for (const item of group.items) {
      if (item.id !== keepItem?.id && item.status !== 'staged_trash') {
        next.add(item.id);
      }
    }
  }
  return next;
}

export function DuplicatesView({
  folders,
  onStaged,
  onOpenReview,
  onBack,
  onNotify,
}: DuplicatesViewProps) {
  const [mode, setMode] = useState<DedupeMode>('exact');
  const [maxDistance, setMaxDistance] = useState<number>(8);
  const [scanning, setScanning] = useState(true);
  const [staging, setStaging] = useState(false);
  const [scanTrigger, setScanTrigger] = useState(0);
  const [progress, setProgress] = useState<DedupeProgress | null>(null);
  const [result, setResult] = useState<DuplicateScanResult | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());

  const [keepRule, setKeepRule] = useState<KeepRule>('smart');
  const [preferredFolderId, setPreferredFolderId] = useState<number | null>(
    folders[0]?.id ?? null,
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [folderFilter, setFolderFilter] = useState<number | 'all'>('all');
  const [typeFilter, setTypeFilter] = useState<'all' | 'image' | 'video'>('all');
  const [comparePair, setComparePair] = useState<{
    left: MediaItem;
    right: MediaItem;
  } | null>(null);

  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let active = true;
    let unlisten: (() => void) | undefined;

    const execute = async () => {
      unlisten = await listen<DedupeProgress>('dedupe-progress', (event) => {
        if (active) setProgress(event.payload);
      });
      try {
        const res =
          mode === 'exact'
            ? await findDuplicates()
            : await findSimilarPhotos(maxDistance);
        if (!active) return;
        setResult(res);
        setSelectedIds(buildAutoSelection(res.groups, keepRule, preferredFolderId));
      } catch (err) {
        const msg = formatApiError(err);
        if (active && !msg.toLowerCase().includes('cancelled')) {
          onNotify(`Deduplication scan failed: ${msg}`);
        }
      } finally {
        unlisten?.();
        if (active) setScanning(false);
      }
    };

    void execute();
    return () => {
      active = false;
      unlisten?.();
      void cancelDedupe();
    };
    // Intentionally re-run only when mode, threshold, or explicit scanTrigger changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, maxDistance, scanTrigger, onNotify]);

  const filteredGroups = useMemo(() => {
    if (!result) return [];
    const q = searchQuery.trim().toLowerCase();
    return result.groups.filter((group) => {
      if (typeFilter !== 'all' && group.items[0]?.mediaType !== typeFilter) {
        return false;
      }
      if (
        folderFilter !== 'all' &&
        !group.items.some((item) => item.folderId === folderFilter)
      ) {
        return false;
      }
      if (q && !group.items.some((item) => item.path.toLowerCase().includes(q))) {
        return false;
      }
      return true;
    });
  }, [result, searchQuery, folderFilter, typeFilter]);

  // oxlint-disable-next-line react/incompatible-library
  const rowVirtualizer = useVirtualizer({
    count: filteredGroups.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 260,
    overscan: 3,
  });

  const selectedBytes = useMemo(() => {
    if (!result) return 0;
    let total = 0;
    for (const group of result.groups) {
      for (const item of group.items) {
        if (selectedIds.has(item.id)) {
          total += item.sizeBytes;
        }
      }
    }
    return total;
  }, [result, selectedIds]);

  const toggleItem = (id: number) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const keepOnlyInGroup = (group: DuplicateGroup, keepId: number) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const item of group.items) {
        if (item.id === keepId) {
          next.delete(item.id);
        } else if (item.status !== 'staged_trash') {
          next.add(item.id);
        }
      }
      return next;
    });
  };

  const applyKeepRule = (nextRule: KeepRule, nextFolderId = preferredFolderId) => {
    setKeepRule(nextRule);
    if (result) {
      setSelectedIds(buildAutoSelection(result.groups, nextRule, nextFolderId));
    }
  };

  const switchMode = (nextMode: DedupeMode) => {
    if (nextMode === mode) return;
    setScanning(true);
    setProgress(null);
    setResult(null);
    setSelectedIds(new Set());
    setMode(nextMode);
  };

  const handleStageSelected = async () => {
    if (selectedIds.size === 0 || !result) return;
    setStaging(true);
    try {
      const ids = Array.from(selectedIds);
      const count = await stageItemsTrash(ids);
      await onStaged(count);

      // Update local state immediately without re-scanning disk
      const stagedSet = new Set(ids);
      const nextGroups = result.groups
        .map((g) => ({
          ...g,
          items: g.items.filter((item) => !stagedSet.has(item.id)),
        }))
        .filter((g) => g.items.length >= 2);
      const totalDuplicateFiles = nextGroups.reduce(
        (sum, g) => sum + Math.max(0, g.items.length - 1),
        0,
      );
      const totalReclaimableBytes = nextGroups.reduce(
        (sum, g) => sum + g.reclaimableBytes,
        0,
      );
      setResult({
        ...result,
        groups: nextGroups,
        totalDuplicateFiles,
        totalReclaimableBytes,
      });
      setSelectedIds(new Set());
    } catch (err) {
      onNotify(`Failed to stage duplicates: ${formatApiError(err)}`);
    } finally {
      setStaging(false);
    }
  };

  return (
    <div className="flex h-screen flex-col bg-zinc-950 text-zinc-100">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800/80 px-6 py-4">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => {
              void cancelDedupe();
              onBack();
            }}
            className="flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-sm text-zinc-200 hover:bg-zinc-800"
          >
            <ArrowLeft className="h-4 w-4" />
            Back
          </button>
          <div>
            <h1 className="text-base font-semibold">Duplicate Finder</h1>
            <p className="text-xs text-zinc-400">
              {scanning
                ? progress
                  ? `Checking ${progress.checked.toLocaleString()} / ${progress.total.toLocaleString()} items...`
                  : mode === 'exact'
                    ? 'Finding size-matched candidates...'
                    : 'Computing perceptual image hashes...'
                : result
                  ? `${result.groups.length} groups · ${result.totalDuplicateFiles} extra copies (${formatBytes(result.totalReclaimableBytes)} reclaimable)`
                  : 'Ready'}
            </p>
          </div>
        </div>

        {/* Mode Tabs */}
        <div className="flex items-center gap-2 rounded-xl border border-zinc-800 bg-zinc-900 p-1 text-xs">
          <button
            type="button"
            onClick={() => switchMode('exact')}
            className={`rounded-lg px-3 py-1.5 font-medium transition ${
              mode === 'exact'
                ? 'bg-indigo-600 text-white'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            Exact (SHA-256)
          </button>
          <button
            type="button"
            onClick={() => switchMode('similar')}
            className={`rounded-lg px-3 py-1.5 font-medium transition ${
              mode === 'similar'
                ? 'bg-indigo-600 text-white'
                : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            Similar Photos (dHash)
          </button>
        </div>

        <div className="flex items-center gap-2">
          {result && result.groups.length > 0 && (
            <>
              <button
                type="button"
                disabled={scanning || staging}
                onClick={() => applyKeepRule(keepRule)}
                className="flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs font-medium text-zinc-200 transition hover:bg-zinc-800 disabled:opacity-40"
              >
                <Sparkles className="h-3.5 w-3.5 text-indigo-400" />
                Auto-Select
              </button>
              <button
                type="button"
                disabled={scanning || staging || selectedIds.size === 0}
                onClick={() => setSelectedIds(new Set())}
                className="rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs font-medium text-zinc-300 transition hover:bg-zinc-800 disabled:opacity-40"
              >
                Clear
              </button>
              <button
                type="button"
                disabled={scanning || staging || selectedIds.size === 0}
                onClick={() => void handleStageSelected()}
                className="flex items-center gap-2 rounded-lg bg-rose-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-rose-500 disabled:opacity-40"
              >
                <Trash2 className="h-4 w-4" />
                {staging
                  ? 'Staging...'
                  : `Stage ${selectedIds.size} (${formatBytes(selectedBytes)})`}
              </button>
            </>
          )}
          <button
            type="button"
            onClick={onOpenReview}
            className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs font-medium text-rose-300 transition hover:bg-rose-500/20"
          >
            Review Queue
          </button>
        </div>
      </header>

      {/* Filters & Keep-Rule Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800/60 bg-zinc-900/40 px-6 py-2.5 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filter by path or filename..."
              className="w-56 rounded-lg border border-zinc-800 bg-zinc-950 py-1.5 pr-3 pl-8 text-xs text-zinc-200 placeholder-zinc-500 focus:border-indigo-500 focus:outline-none"
            />
          </div>

          <select
            value={folderFilter}
            onChange={(e) =>
              setFolderFilter(e.target.value === 'all' ? 'all' : Number(e.target.value))
            }
            className="rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-200 focus:border-indigo-500 focus:outline-none"
          >
            <option value="all">All Folders</option>
            {folders.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>

          <select
            value={typeFilter}
            onChange={(e) =>
              setTypeFilter(e.target.value as 'all' | 'image' | 'video')
            }
            className="rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-200 focus:border-indigo-500 focus:outline-none"
          >
            <option value="all">All Media</option>
            <option value="image">Images Only</option>
            <option value="video">Videos Only</option>
          </select>

          {mode === 'similar' && (
            <select
              value={maxDistance}
              onChange={(e) => {
                setScanning(true);
                setProgress(null);
                setResult(null);
                setMaxDistance(Number(e.target.value));
              }}
              className="rounded-lg border border-indigo-500/40 bg-zinc-950 px-2.5 py-1.5 text-xs text-indigo-300 focus:border-indigo-500 focus:outline-none"
            >
              <option value={4}>Similarity: Strict (≤ 4)</option>
              <option value={8}>Similarity: Balanced (≤ 8)</option>
              <option value={12}>Similarity: Loose (≤ 12)</option>
            </select>
          )}
        </div>

        <div className="flex items-center gap-2">
          <span className="text-zinc-400">Keep Rule:</span>
          <select
            value={keepRule}
            onChange={(e) => applyKeepRule(e.target.value as KeepRule)}
            className="rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-200 focus:border-indigo-500 focus:outline-none"
          >
            <option value="smart">Smart Default</option>
            <option value="largest">Keep Largest Size</option>
            <option value="oldest">Keep Oldest</option>
            <option value="shortest">Keep Shortest Path</option>
            <option value="folder">Prefer Folder...</option>
          </select>

          {keepRule === 'folder' && folders.length > 0 && (
            <select
              value={preferredFolderId ?? ''}
              onChange={(e) => {
                const nextId = Number(e.target.value);
                setPreferredFolderId(nextId);
                applyKeepRule('folder', nextId);
              }}
              className="rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-200 focus:border-indigo-500 focus:outline-none"
            >
              {folders.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
            </select>
          )}

          <button
            type="button"
            disabled={scanning}
            onClick={() => {
              setScanning(true);
              setProgress(null);
              setScanTrigger((n) => n + 1);
            }}
            className="rounded-lg border border-zinc-800 bg-zinc-950 px-2.5 py-1.5 text-xs text-zinc-300 hover:bg-zinc-800 disabled:opacity-40"
          >
            Rescan
          </button>
        </div>
      </div>

      <main ref={scrollRef} className="flex-1 overflow-y-auto p-6">
        <div className="mx-auto max-w-5xl">
          {scanning ? (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-zinc-800 bg-zinc-900/40 py-24 text-center">
              <Loader2 className="mb-3 h-9 w-9 animate-spin text-indigo-400" />
              <p className="text-sm font-medium text-zinc-200">
                {mode === 'exact'
                  ? 'Scanning for exact SHA-256 duplicates...'
                  : 'Analyzing visual similarity (dHash)...'}
              </p>
              <p className="mt-1 text-xs text-zinc-400">
                {mode === 'exact'
                  ? 'Cached hashes are reused automatically; only changed or uncached size matches are read.'
                  : 'Perceptual hashes are cached in SQLite for instant repeat scans.'}
              </p>
            </div>
          ) : !result || filteredGroups.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-zinc-800 py-24 text-center">
              <CheckCircle2 className="mb-3 h-10 w-10 text-emerald-500" />
              <p className="text-base font-medium text-zinc-200">
                {result && result.groups.length > 0
                  ? 'No groups match your current filters'
                  : mode === 'exact'
                    ? 'No exact duplicates found'
                    : 'No similar photos found at this threshold'}
              </p>
            </div>
          ) : (
            <div
              style={{
                height: `${rowVirtualizer.getTotalSize()}px`,
                width: '100%',
                position: 'relative',
              }}
            >
              {rowVirtualizer.getVirtualItems().map((virtualRow) => {
                const group = filteredGroups[virtualRow.index];
                if (!group) return null;
                const keepItem = pickKeepItem(
                  group.items,
                  keepRule,
                  preferredFolderId,
                );
                return (
                  <div
                    key={group.hash}
                    data-index={virtualRow.index}
                    ref={rowVirtualizer.measureElement}
                    style={{
                      position: 'absolute',
                      top: 0,
                      left: 0,
                      width: '100%',
                      transform: `translateY(${virtualRow.start}px)`,
                      paddingBottom: '16px',
                    }}
                  >
                    <section className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-4">
                      <div className="mb-3 flex items-center gap-4 border-b border-zinc-800/80 pb-3">
                        <GroupThumbnail item={group.items[0]} />
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <Copy className="h-4 w-4 text-indigo-400" />
                            <span className="text-sm font-semibold text-zinc-100">
                              {group.items.length} copies
                            </span>
                            <span className="rounded bg-zinc-800 px-2 py-0.5 text-xs text-zinc-300">
                              {mode === 'exact'
                                ? `${formatBytes(group.sizeBytes)} each`
                                : `Best: ${formatBytes(group.sizeBytes)}`}
                            </span>
                            <span className="rounded bg-rose-500/15 px-2 py-0.5 text-xs font-medium text-rose-300">
                              {formatBytes(group.reclaimableBytes)} reclaimable
                            </span>
                          </div>
                          <p className="mt-1 truncate font-mono text-[11px] text-zinc-500">
                            {group.hash}
                          </p>
                        </div>

                        {group.items.length >= 2 && (
                          <button
                            type="button"
                            onClick={() =>
                              setComparePair({
                                left: group.items[0],
                                right: group.items[1],
                              })
                            }
                            className="flex shrink-0 items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-800 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-700"
                          >
                            <Columns2 className="h-3.5 w-3.5 text-indigo-400" />
                            Compare
                          </button>
                        )}
                      </div>

                      <div className="space-y-1.5">
                        {group.items.map((item) => {
                          const checked = selectedIds.has(item.id);
                          const isStaged = item.status === 'staged_trash';
                          const isRecommended = item.id === keepItem?.id;
                          return (
                            <div
                              key={item.id}
                              className={`flex items-center justify-between gap-3 rounded-lg border px-3 py-2 text-xs transition ${
                                checked
                                  ? 'border-rose-500/40 bg-rose-500/10'
                                  : 'border-zinc-800/80 bg-zinc-950/60 hover:bg-zinc-900'
                              }`}
                            >
                              <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-3">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  disabled={isStaged}
                                  onChange={() => toggleItem(item.id)}
                                  className="h-4 w-4 rounded border-zinc-700 bg-zinc-900 text-rose-500 focus:ring-rose-500"
                                />
                                <div className="min-w-0">
                                  <p
                                    className="truncate font-medium text-zinc-200"
                                    title={item.path}
                                  >
                                    {item.path}
                                  </p>
                                  <p className="text-[11px] text-zinc-500">
                                    {formatBytes(item.sizeBytes)} ·{' '}
                                    {formatDate(item.capturedAt)}
                                  </p>
                                </div>
                              </label>

                              <div className="flex shrink-0 items-center gap-2">
                                {isRecommended && (
                                  <span className="rounded bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
                                    Keep
                                  </span>
                                )}
                                {isStaged && (
                                  <span className="rounded bg-rose-500/15 px-2 py-0.5 text-[11px] text-rose-300">
                                    Staged
                                  </span>
                                )}
                                {!isStaged && (
                                  <button
                                    type="button"
                                    onClick={() => keepOnlyInGroup(group, item.id)}
                                    className="rounded border border-zinc-700 bg-zinc-800 px-2 py-1 text-[11px] text-zinc-300 hover:bg-zinc-700"
                                  >
                                    Keep Only This
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </section>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </main>

      {comparePair && (
        <CompareModal
          left={comparePair.left}
          right={comparePair.right}
          onKeepOnly={(keepItem, trashItem) => {
            setSelectedIds((prev) => {
              const next = new Set(prev);
              next.delete(keepItem.id);
              if (trashItem.status !== 'staged_trash') {
                next.add(trashItem.id);
              }
              return next;
            });
            setComparePair(null);
          }}
          onKeepBoth={() => {
            setSelectedIds((prev) => {
              const next = new Set(prev);
              next.delete(comparePair.left.id);
              next.delete(comparePair.right.id);
              return next;
            });
            setComparePair(null);
          }}
          onClose={() => setComparePair(null)}
        />
      )}
    </div>
  );
}
