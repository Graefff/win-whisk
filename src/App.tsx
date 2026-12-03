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
  getStagedTrash,
  moveMonthMedia,
  pickFolder,
  removeFolder,
  scanFolder,
  setItemStatus,
} from './lib/api';
import type {
  FolderSummary,
  MediaItem,
  MediaStatus,
  MonthBucket,
  MoveProgress,
  QueueMode,
  ScanProgress,
} from './types/media';

type View =
  | { kind: 'dashboard' }
  | { kind: 'swipe'; mode: QueueMode; items: MediaItem[] }
  | { kind: 'duplicates' }
  | { kind: 'review' };

export function App() {
  const updater = useAppUpdater();
  const [folders, setFolders] = useState<FolderSummary[]>([]);
  const [months, setMonths] = useState<MonthBucket[]>([]);
  const [staged, setStaged] = useState<MediaItem[]>([]);
  const [view, setView] = useState<View>({ kind: 'dashboard' });
  const [scanning, setScanning] = useState(false);
  const [scanProgress, setScanProgress] = useState<ScanProgress | null>(null);
  const [movingMonth, setMovingMonth] = useState<string | null>(null);
  const [moveProgress, setMoveProgress] = useState<MoveProgress | null>(null);
  const [committing, setCommitting] = useState(false);
  const [banner, setBanner] = useState<string | null>(null);

  const refreshData = useCallback(async () => {
    const [f, m, s] = await Promise.all([
      getFolders(),
      getMonthBuckets(),
      getStagedTrash(),
    ]);
    setFolders(f);
    setMonths(m);
    setStaged(s);
  }, []);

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
  }, [refreshData]);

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
      const res = await moveMonthMedia(monthKey, targetDir);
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

  const handleStartQueue = async (mode: QueueMode) => {
    try {
      const items = await getQueue(mode, false);
      if (items.length === 0) {
        showBanner(`No unreviewed items left in ${mode.label}.`);
        return;
      }
      setView({ kind: 'swipe', mode, items });
    } catch (err) {
      showBanner(`Failed to load queue: ${formatApiError(err)}`);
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
          stagedCount={staged.length}
          stagedBytes={stagedBytes}
          scanning={scanning}
          scanProgress={scanProgress}
          movingMonth={movingMonth}
          moveProgress={moveProgress}
          updater={updater}
          onAddFolder={() => void handleAddFolder()}
          onRescanFolder={(p) => void handleRescanFolder(p)}
          onRemoveFolder={(id) => void handleRemoveFolder(id)}
          onMoveMonth={(k, l) => void handleMoveMonth(k, l)}
          onStartQueue={(m) => void handleStartQueue(m)}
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
          mode={view.mode}
          items={view.items}
          stagedCount={staged.length}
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
