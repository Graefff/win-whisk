import { useCallback, useEffect, useState } from 'react';
import { Dashboard } from './components/Dashboard';
import { ReviewQueue } from './components/ReviewQueue';
import { SwipeDeck } from './components/SwipeDeck';
import {
  commitStagedTrash,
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

      // Automatically pick up any new/removed media in watched folders
      if (f.length > 0) {
        await Promise.allSettled(f.map((folder) => scanFolder(folder.path)));
        if (active) {
          await refreshData();
        }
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
      showBanner(`Scan failed: ${String(err)}`);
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
      showBanner(`Re-scan failed: ${String(err)}`);
    } finally {
      setScanning(false);
    }
  };

  const handleRemoveFolder = async (folderId: number) => {
    await removeFolder(folderId);
    await refreshData();
  };

  const handleMoveMonth = async (monthKey: string, label: string) => {
    const targetDir = await pickFolder();
    if (!targetDir) return;
    setMovingMonth(monthKey);
    try {
      const res = await moveMonthMedia(monthKey, targetDir);
      await refreshData();
      const extra = [
        res.skippedPaths.length > 0 ? `${res.skippedPaths.length} skipped (already exists)` : '',
        res.failedPaths.length > 0 ? `${res.failedPaths.length} failed` : '',
      ]
        .filter(Boolean)
        .join(', ');
      showBanner(
        `Moved ${res.movedCount} items (${formatBytes(res.movedBytes)}) from ${label}${extra ? ` · ${extra}` : ''}.`,
      );
    } catch (err) {
      showBanner(`Move failed: ${String(err)}`);
    } finally {
      setMovingMonth(null);
    }
  };

  const handleStartQueue = async (mode: QueueMode) => {
    const items = await getQueue(mode, false);
    if (items.length === 0) {
      showBanner(`No unreviewed items left in ${mode.label}.`);
      return;
    }
    setView({ kind: 'swipe', mode, items });
  };

  const handleDecision = async (
    item: MediaItem,
    status: 'kept' | 'staged_trash',
  ) => {
    await setItemStatus(item.id, status);
    await refreshData();
  };

  const handleUndo = async (item: MediaItem, previousStatus: MediaStatus) => {
    await setItemStatus(item.id, previousStatus);
    await refreshData();
  };

  const handleRestoreFromQueue = async (item: MediaItem) => {
    await setItemStatus(item.id, 'kept');
    await refreshData();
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
      showBanner(`Recycle Bin error: ${String(err)}`);
    } finally {
      setCommitting(false);
    }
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
          onOpenReview={() => setView({ kind: 'review' })}
        />
      )}

      {view.kind === 'swipe' && (
        <SwipeDeck
          mode={view.mode}
          items={view.items}
          stagedCount={staged.length}
          onDecision={handleDecision}
          onUndo={handleUndo}
          onBack={() => setView({ kind: 'dashboard' })}
          onOpenReview={() => setView({ kind: 'review' })}
        />
      )}

      {view.kind === 'review' && (
        <ReviewQueue
          items={staged}
          committing={committing}
          onRestore={handleRestoreFromQueue}
          onCommitTrash={handleCommitTrash}
          onBack={() => setView({ kind: 'dashboard' })}
        />
      )}
    </div>
  );
}

export default App;
