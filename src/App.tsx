import { useCallback, useEffect, useState } from 'react';
import { Dashboard } from './components/Dashboard';
import { ReviewQueue } from './components/ReviewQueue';
import { SwipeDeck } from './components/SwipeDeck';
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
  QueueMode,
} from './types/media';

type View =
  | { kind: 'dashboard' }
  | { kind: 'swipe'; mode: QueueMode; items: MediaItem[] }
  | { kind: 'review' };

export function App() {
  const [folders, setFolders] = useState<FolderSummary[]>([]);
  const [months, setMonths] = useState<MonthBucket[]>([]);
  const [staged, setStaged] = useState<MediaItem[]>([]);
  const [view, setView] = useState<View>({ kind: 'dashboard' });
  const [scanning, setScanning] = useState(false);
  const [movingMonth, setMovingMonth] = useState<string | null>(null);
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

      // Sequential background re-scan to avoid saturating NAS/SMB shares on startup
      for (const folder of f) {
        if (!active) break;
        try {
          await scanFolder(folder.path);
        } catch {
          // Ignore unavailable/offline shares on background startup scan
        }
      }
      if (active && f.length > 0) {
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

  const handleAddFolder = async () => {
    const path = await pickFolder();
    if (!path) return;
    setScanning(true);
    try {
      const res = await scanFolder(path);
      await refreshData();
      showBanner(
        `Scanned ${res.total} items (${res.added} new, ${res.removed} removed).`,
      );
    } catch (err) {
      showBanner(`Scan failed: ${formatApiError(err)}`);
    } finally {
      setScanning(false);
    }
  };

  const handleRescanFolder = async (path: string) => {
    setScanning(true);
    try {
      const res = await scanFolder(path);
      await refreshData();
      showBanner(
        `Re-scanned: ${res.total} items (${res.added} new, ${res.removed} removed).`,
      );
    } catch (err) {
      showBanner(`Re-scan failed: ${formatApiError(err)}`);
    } finally {
      setScanning(false);
    }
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
      setMovingMonth(null);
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
    try {
      const res = await commitStagedTrash();
      await refreshData();
      showBanner(
        `Moved ${res.trashedCount} items (${formatBytes(res.freedBytes)}) to Windows Recycle Bin.`,
      );
      if (res.failedPaths.length > 0) {
        showBanner(
          `${res.trashedCount} trashed; ${res.failedPaths.length} files could not be moved (may be open in another app).`,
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
          movingMonth={movingMonth}
          onAddFolder={() => void handleAddFolder()}
          onRescanFolder={(p) => void handleRescanFolder(p)}
          onRemoveFolder={(id) => void handleRemoveFolder(id)}
          onMoveMonth={(k, l) => void handleMoveMonth(k, l)}
          onStartQueue={(m) => void handleStartQueue(m)}
          onOpenReview={openReview}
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
