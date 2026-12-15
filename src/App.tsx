import { listen } from '@tauri-apps/api/event';
import { useCallback, useEffect, useState } from 'react';
import { Dashboard } from './components/Dashboard';
import { DuplicatesView } from './components/DuplicatesView';
import { ReviewQueue } from './components/ReviewQueue';
import { SwipeDeck } from './components/SwipeDeck';
import { useAppUpdater } from './hooks/useAppUpdater';
import {
  commitStagedTrash,
  formatApiError,
  formatBytes,
  getFolders,
  getMonthBuckets,
  getQueue,
  getQueueBuckets,
  getStagedTrash,
  moveFinishedBucketsMedia,
  pickFolder,
  removeFolder,
  scanFolder,
  setItemStatus,
} from './lib/api';
import type {
  FolderSummary,
  MediaItem,
  MediaStatus,
  MediaTypeFilter,
  MonthBucket,
  MoveProgress,
  QueueBucket,
  QueueGroupBy,
  QueueMode,
  QueueSortBy,
  ScanProgress,
} from './types/media';

type View =
  | { kind: 'dashboard' }
  | { kind: 'swipe'; mode: QueueMode; items: MediaItem[]; sortBy: QueueSortBy }
  | { kind: 'duplicates' }
  | { kind: 'review' };

function readStoredPref<T extends string>(key: string, valid: readonly T[], fallback: T): T {
  try {
    const val = window.localStorage.getItem(key) as T | null;
    if (val && valid.includes(val)) return val;
  } catch {
    // Ignore storage access errors
  }
  return fallback;
}

export function App() {
  const updater = useAppUpdater();
  const [folders, setFolders] = useState<FolderSummary[]>([]);
  const [months, setMonths] = useState<MonthBucket[]>([]);
  const [buckets, setBuckets] = useState<QueueBucket[]>([]);
  const [groupBy, setGroupBy] = useState<QueueGroupBy>(() =>
    readStoredPref(
      'win-whisk.groupBy',
      ['month', 'week', 'day', 'year', 'folder', 'type'] as const,
      'month',
    ),
  );
  const [bucketSortBy, setBucketSortBy] = useState<QueueSortBy>(() =>
    readStoredPref('win-whisk.bucketSortBy', ['newest', 'oldest', 'largest', 'smallest', 'random'] as const, 'newest'),
  );
  const [queueSortBy, setQueueSortBy] = useState<QueueSortBy>(() =>
    readStoredPref('win-whisk.queueSortBy', ['newest', 'oldest', 'largest', 'smallest', 'random'] as const, 'newest'),
  );
  const [mediaFilter, setMediaFilter] = useState<MediaTypeFilter>(() =>
    readStoredPref('win-whisk.mediaFilter', ['all', 'image', 'video'] as const, 'all'),
  );
  const [staged, setStaged] = useState<MediaItem[]>([]);
  const [view, setView] = useState<View>({ kind: 'dashboard' });
  const [scanning, setScanning] = useState(false);
  const [scanProgress, setScanProgress] = useState<ScanProgress | null>(null);
  const [movingMonth, setMovingMonth] = useState<string | null>(null);
  const [movingFinished, setMovingFinished] = useState(false);
  const [moveProgress, setMoveProgress] = useState<MoveProgress | null>(null);
  const [committing, setCommitting] = useState(false);
  const [banner, setBanner] = useState<string | null>(null);

  const refreshData = useCallback(async () => {
    const [f, m, b, s] = await Promise.all([
      getFolders(),
      getMonthBuckets(),
      getQueueBuckets(groupBy, bucketSortBy, mediaFilter),
      getStagedTrash(),
    ]);
    setFolders(f);
    setMonths(m);
    setBuckets(b);
    setStaged(s);
  }, [groupBy, bucketSortBy, mediaFilter]);

  useEffect(() => {
    let active = true;
    const init = async () => {
      const [f, m, s] = await Promise.all([
        getFolders(),
        getMonthBuckets(),
        getStagedTrash(),
      ]);
      if (!active) return;
      setFolders(f);
      setMonths(m);
      setStaged(s);

      // Sequential background re-scan for local folders only (skip NAS/SMB shares on startup)
      const localFolders = f.filter((folder) => !folder.isNetwork);
      for (const folder of localFolders) {
        if (!active) break;
        try {
          await scanFolder(folder.path);
        } catch {
          // Ignore unavailable folders on background startup scan
        }
      }
      if (active && localFolders.length > 0) {
        await refreshData();
      }
    };
    void init();
    return () => {
      active = false;
    };
    // Run startup scan once on mount; buckets refresh separately below
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    let active = true;
    getQueueBuckets(groupBy, bucketSortBy, mediaFilter)
      .then((b) => {
        if (active) setBuckets(b);
      })
      .catch(() => {
        // Ignore transient bucket load errors
      });
    return () => {
      active = false;
    };
  }, [groupBy, bucketSortBy, mediaFilter]);

  const showBanner = (msg: string) => {
    setBanner(msg);
    window.setTimeout(() => setBanner(null), 5000);
  };

  const runScanWithProgress = async (path: string, prefix: string) => {
    setScanning(true);
    setScanProgress({ folderPath: path, filesFound: 0 });
    const unlisten = await listen<ScanProgress>('scan-progress', (event) => {
      if (event.payload.folderPath === path) {
        setScanProgress(event.payload);
      }
    });
    try {
      const res = await scanFolder(path);
      await refreshData();
      showBanner(
        `${prefix}: ${res.total} items (${res.added} new, ${res.updated} updated, ${res.removed} removed).`,
      );
    } catch (err) {
      showBanner(`${prefix} failed: ${formatApiError(err)}`);
    } finally {
      unlisten();
      setScanning(false);
      setScanProgress(null);
    }
  };

  const handleAddFolder = async () => {
    const path = await pickFolder();
    if (!path) return;
    await runScanWithProgress(path, 'Scanned');
  };

  const handleRescanFolder = async (path: string) => {
    await runScanWithProgress(path, 'Re-scanned');
  };

  const handleRemoveFolder = async (folderId: number) => {
    try {
      await removeFolder(folderId);
      await refreshData();
    } catch (err) {
      showBanner(`Remove failed: ${formatApiError(err)}`);
    }
  };

  const handleMoveMonth = async (monthKey: string, label: string) => {
    const targetDir = await pickFolder();
    if (!targetDir) return;
    setMovingMonth(monthKey);
    setMoveProgress(null);
    const unlisten = await listen<MoveProgress>('move-progress', (event) => {
      if (event.payload.monthKey === monthKey) {
        setMoveProgress(event.payload);
      }
    });
    try {
      const res = await moveFinishedBucketsMedia(groupBy, [monthKey], targetDir);
      await refreshData();
      const extra = [
        res.skippedPaths.length > 0
          ? `${res.skippedPaths.length} skipped (already exists)`
          : '',
        res.failedPaths.length > 0 ? `${res.failedPaths.length} failed` : '',
      ]
        .filter(Boolean)
        .join(', ');
      showBanner(
        `Moved ${res.movedCount} items (${formatBytes(res.movedBytes)}) from ${label}${extra ? ` · ${extra}` : ''}.`,
      );
    } catch (err) {
      showBanner(`Move failed: ${formatApiError(err)}`);
    } finally {
      unlisten();
      setMovingMonth(null);
      setMoveProgress(null);
    }
  };

  const handleMoveFinished = async (keys: string[]) => {
    if (keys.length === 0) return;
    const targetDir = await pickFolder();
    if (!targetDir) return;
    setMovingFinished(true);
    setMoveProgress(null);
    const unlisten = await listen<MoveProgress>('move-progress', (event) => {
      if (
        event.payload.monthKey === '__finished__' ||
        (keys.length === 1 && event.payload.monthKey === keys[0])
      ) {
        setMoveProgress(event.payload);
      }
    });
    try {
      const res = await moveFinishedBucketsMedia(groupBy, keys, targetDir);
      await refreshData();
      const extra = [
        res.skippedPaths.length > 0
          ? `${res.skippedPaths.length} skipped (already exists)`
          : '',
        res.failedPaths.length > 0 ? `${res.failedPaths.length} failed` : '',
      ]
        .filter(Boolean)
        .join(', ');
      showBanner(
        `Moved ${res.movedCount} items (${formatBytes(res.movedBytes)}) from ${keys.length} finished queues${extra ? ` · ${extra}` : ''}.`,
      );
    } catch (err) {
      showBanner(`Batch move failed: ${formatApiError(err)}`);
    } finally {
      unlisten();
      setMovingFinished(false);
      setMoveProgress(null);
    }
  };

  const handleStartQueue = async (
    mode: QueueMode,
    sortOverride?: QueueSortBy,
  ) => {
    const effectiveSort = sortOverride ?? queueSortBy;
    try {
      const items = await getQueue(mode, false, effectiveSort, mediaFilter);
      if (items.length === 0) {
        showBanner(`No unreviewed items left in ${mode.label}.`);
        return;
      }
      setView({ kind: 'swipe', mode, items, sortBy: effectiveSort });
    } catch (err) {
      showBanner(`Failed to load queue: ${formatApiError(err)}`);
    }
  };

  const handleQueueSortChange = async (nextSort: QueueSortBy) => {
    setQueueSortBy(nextSort);
    try {
      window.localStorage.setItem('win-whisk.queueSortBy', nextSort);
    } catch {
      // Ignore
    }
    if (view.kind !== 'swipe') return;
    try {
      const items = await getQueue(view.mode, false, nextSort, mediaFilter);
      setView({ kind: 'swipe', mode: view.mode, items, sortBy: nextSort });
    } catch (err) {
      showBanner(`Failed to sort queue: ${formatApiError(err)}`);
    }
  };

  const handleDecision = async (
    item: MediaItem,
    status: 'kept' | 'staged_trash',
  ) => {
    // Optimistically update staged list during swiping instead of full DB refresh per swipe
    setStaged((prev) => {
      const without = prev.filter((s) => s.id !== item.id);
      return status === 'staged_trash' ? [{ ...item, status }, ...without] : without;
    });
    try {
      await setItemStatus(item.id, status);
    } catch (err) {
      showBanner(`Failed to save decision: ${formatApiError(err)}`);
      await refreshData();
    }
  };

  const handleUndo = async (item: MediaItem, previousStatus: MediaStatus) => {
    setStaged((prev) => {
      const without = prev.filter((s) => s.id !== item.id);
      return previousStatus === 'staged_trash'
        ? [{ ...item, status: previousStatus }, ...without]
        : without;
    });
    try {
      await setItemStatus(item.id, previousStatus);
    } catch (err) {
      showBanner(`Undo failed: ${formatApiError(err)}`);
      await refreshData();
    }
  };

  const handleRestoreFromQueue = async (item: MediaItem) => {
    try {
      await setItemStatus(item.id, 'kept');
      await refreshData();
    } catch (err) {
      showBanner(`Restore failed: ${formatApiError(err)}`);
    }
  };

  const handleCommitTrash = async () => {
    setCommitting(true);
    // Allow React to unmount <video> previews and release Windows file handles before trashing
    await new Promise((resolve) => window.setTimeout(resolve, 60));
    try {
      const res = await commitStagedTrash();
      await refreshData();
      showBanner(
        `Moved ${res.trashedCount} items (${formatBytes(res.freedBytes)}) to Windows Recycle Bin.`,
      );
      if (res.failedPaths.length > 0) {
        const hasNetworkPath = res.failedPaths.some((p) => p.startsWith('\\\\'));
        const reason = hasNetworkPath
          ? 'Windows Recycle Bin does not support network/NAS paths, or files may be open in another app'
          : 'may be open in another app';
        showBanner(
          `${res.trashedCount} trashed; ${res.failedPaths.length} files could not be moved (${reason}).`,
        );
      }
      setView({ kind: 'dashboard' });
    } catch (err) {
      showBanner(`Recycle Bin error: ${formatApiError(err)}`);
    } finally {
      setCommitting(false);
    }
  };

  const openDashboard = () => {
    setView({ kind: 'dashboard' });
    void refreshData();
  };

  const openReview = () => {
    setView({ kind: 'review' });
    void refreshData();
  };

  const openDuplicates = () => {
    setView({ kind: 'duplicates' });
  };

  const stagedBytes = staged.reduce((sum, i) => sum + i.sizeBytes, 0);

  return (
    <div className="relative h-screen w-screen overflow-hidden bg-zinc-950">
      {banner && (
        <div className="fixed bottom-5 left-1/2 z-50 -translate-x-1/2 rounded-xl border border-zinc-700 bg-zinc-900/95 px-4 py-2.5 text-sm text-zinc-100 shadow-2xl backdrop-blur">
          {banner}
        </div>
      )}

      {view.kind === 'dashboard' && (
        <Dashboard
          folders={folders}
          months={months}
          buckets={buckets}
          groupBy={groupBy}
          bucketSortBy={bucketSortBy}
          mediaFilter={mediaFilter}
          stagedCount={staged.length}
          stagedBytes={stagedBytes}
          scanning={scanning}
          scanProgress={scanProgress}
          movingMonth={movingMonth}
          movingFinished={movingFinished}
          moveProgress={moveProgress}
          updater={updater}
          onGroupByChange={(next) => {
            setGroupBy(next);
            try {
              window.localStorage.setItem('win-whisk.groupBy', next);
            } catch {
              // Ignore
            }
          }}
          onBucketSortByChange={(next) => {
            setBucketSortBy(next);
            try {
              window.localStorage.setItem('win-whisk.bucketSortBy', next);
            } catch {
              // Ignore
            }
          }}
          onMediaFilterChange={(next) => {
            setMediaFilter(next);
            try {
              window.localStorage.setItem('win-whisk.mediaFilter', next);
            } catch {
              // Ignore
            }
          }}
          onAddFolder={() => void handleAddFolder()}
          onRescanFolder={(p) => void handleRescanFolder(p)}
          onRemoveFolder={(id) => void handleRemoveFolder(id)}
          onMoveMonth={(k, l) => void handleMoveMonth(k, l)}
          onMoveFinished={(keys) => void handleMoveFinished(keys)}
          onStartQueue={(m, sortOverride) => void handleStartQueue(m, sortOverride)}
          onOpenDuplicates={openDuplicates}
          onOpenReview={openReview}
        />
      )}

      {view.kind === 'duplicates' && (
        <DuplicatesView
          folders={folders}
          onStaged={async (count) => {
            await refreshData();
            showBanner(`Staged ${count} duplicate files for Review Queue.`);
          }}
          onOpenReview={openReview}
          onBack={openDashboard}
          onNotify={showBanner}
        />
      )}

      {view.kind === 'swipe' && (
        <SwipeDeck
          key={`${view.mode.kind}-${view.sortBy}`}
          mode={view.mode}
          items={view.items}
          sortBy={view.sortBy}
          stagedCount={staged.length}
          onSortChange={(next) => void handleQueueSortChange(next)}
          onDecision={handleDecision}
          onUndo={handleUndo}
          onBack={openDashboard}
          onOpenReview={openReview}
        />
      )}

      {view.kind === 'review' && (
        <ReviewQueue
          items={staged}
          committing={committing}
          onRestore={handleRestoreFromQueue}
          onCommitTrash={handleCommitTrash}
          onBack={openDashboard}
        />
      )}
    </div>
  );
}

export default App;
