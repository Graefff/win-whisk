import { Copy, FolderPlus, HardDrive, Trash2 } from 'lucide-react';
import { useState } from 'react';
import type { AppUpdater } from '../hooks/useAppUpdater';
import { formatBytes } from '../lib/api';
import type {
  FolderSummary,
  MediaTypeFilter,
  MonthBucket,
  MoveProgress,
  QueueBucket,
  QueueGroupBy,
  QueueMode,
  QueueSortBy,
  ScanProgress,
} from '../types/media';
import { AppInfoModal } from './AppInfoModal';
import { AppLogoMenu } from './AppLogoMenu';
import { BucketGrid } from './BucketGrid';
import { UpdateBanner } from './UpdateBanner';
import { WatchedFoldersPanel } from './WatchedFoldersPanel';

interface DashboardProps {
  folders: FolderSummary[];
  months: MonthBucket[];
  buckets: QueueBucket[];
  groupBy: QueueGroupBy;
  bucketSortBy: QueueSortBy;
  mediaFilter: MediaTypeFilter;
  stagedCount: number;
  stagedBytes: number;
  scanning: boolean;
  scanProgress: ScanProgress | null;
  movingMonth: string | null;
  moveProgress: MoveProgress | null;
  updater: AppUpdater;
  onGroupByChange: (groupBy: QueueGroupBy) => void;
  onBucketSortByChange: (sortBy: QueueSortBy) => void;
  onMediaFilterChange: (mediaFilter: MediaTypeFilter) => void;
  onAddFolder: () => void;
  onRescanFolder: (path: string) => void;
  onRemoveFolder: (id: number) => void;
  onMoveMonth: (monthKey: string, label: string) => void;
  onStartQueue: (mode: QueueMode, sortOverride?: QueueSortBy) => void;
  onOpenDuplicates: () => void;
  onOpenReview: () => void;
}

export function Dashboard({
  folders,
  months,
  buckets,
  groupBy,
  bucketSortBy,
  mediaFilter,
  stagedCount,
  stagedBytes,
  scanning,
  scanProgress,
  movingMonth,
  moveProgress,
  updater,
  onGroupByChange,
  onBucketSortByChange,
  onMediaFilterChange,
  onAddFolder,
  onRescanFolder,
  onRemoveFolder,
  onMoveMonth,
  onStartQueue,
  onOpenDuplicates,
  onOpenReview,
}: DashboardProps) {
  const [infoTab, setInfoTab] = useState<'changelog' | 'roadmap' | null>(null);
  const totalItems = months.reduce((acc, m) => acc + m.totalItems, 0);
  const reviewedItems = months.reduce((acc, m) => acc + m.reviewedItems, 0);
  const totalBytes = months.reduce((acc, m) => acc + m.totalBytes, 0);

  return (
    <div className="flex h-screen flex-col bg-zinc-950 text-zinc-100">
      <header className="flex items-center justify-between border-b border-zinc-800/80 px-6 py-4">
        <AppLogoMenu
          totalItems={totalItems}
          totalBytes={totalBytes}
          reviewedItems={reviewedItems}
          updater={updater}
          onOpenInfo={setInfoTab}
        />

        <div className="flex items-center gap-3">
          <UpdateBanner updater={updater} />
          <button
            type="button"
            onClick={() =>
              onStartQueue({ kind: 'largest', label: 'Largest Files First' })
            }
            disabled={totalItems === 0}
            className="flex items-center gap-2 rounded-lg border border-zinc-800 bg-zinc-900 px-3.5 py-2 text-sm font-medium text-zinc-200 transition hover:bg-zinc-800 disabled:opacity-40"
          >
            <HardDrive className="h-4 w-4 text-amber-400" />
            Largest First
          </button>

          <button
            type="button"
            onClick={onOpenDuplicates}
            disabled={totalItems < 2}
            className="flex items-center gap-2 rounded-lg border border-zinc-800 bg-zinc-900 px-3.5 py-2 text-sm font-medium text-zinc-200 transition hover:bg-zinc-800 disabled:opacity-40"
          >
            <Copy className="h-4 w-4 text-indigo-400" />
            Duplicates
          </button>

          <button
            type="button"
            onClick={onOpenReview}
            className="flex items-center gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3.5 py-2 text-sm font-medium text-rose-300 transition hover:bg-rose-500/20"
          >
            <Trash2 className="h-4 w-4" />
            Review Queue ({stagedCount})
            {stagedBytes > 0 && (
              <span className="rounded bg-rose-500/20 px-1.5 py-0.5 text-xs">
                {formatBytes(stagedBytes)}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={onAddFolder}
            disabled={scanning}
            className="flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-indigo-500 disabled:opacity-50"
          >
            <FolderPlus className="h-4 w-4" />
            {scanning
              ? scanProgress && scanProgress.filesFound > 0
                ? `Scanning (${scanProgress.filesFound.toLocaleString()})...`
                : 'Scanning...'
              : 'Add Folder'}
          </button>
        </div>
      </header>

      <main className="flex-1 overflow-y-auto p-6">
        {folders.length === 0 ? (
          <div className="mx-auto mt-20 flex max-w-md flex-col items-center rounded-2xl border border-dashed border-zinc-800 bg-zinc-900/40 p-10 text-center">
            <FolderPlus className="mb-4 h-12 w-12 text-indigo-400" />
            <h2 className="text-lg font-semibold">Add your first media folder</h2>
            <p className="mt-2 text-sm text-zinc-400">
              Pick Pictures, Downloads, or a phone backup folder. Everything stays 100%
              local, and deletions always go to the Windows Recycle Bin after your
              review.
            </p>
            <button
              type="button"
              onClick={onAddFolder}
              className="mt-6 rounded-lg bg-indigo-600 px-5 py-2.5 text-sm font-medium text-white transition hover:bg-indigo-500"
            >
              Choose Folder
            </button>
          </div>
        ) : (
          <div className="mx-auto grid max-w-6xl grid-cols-1 gap-8 lg:grid-cols-3">
            <BucketGrid
              buckets={buckets}
              totalItems={totalItems}
              groupBy={groupBy}
              bucketSortBy={bucketSortBy}
              mediaFilter={mediaFilter}
              movingMonth={movingMonth}
              moveProgress={moveProgress}
              onGroupByChange={onGroupByChange}
              onBucketSortByChange={onBucketSortByChange}
              onMediaFilterChange={onMediaFilterChange}
              onMoveMonth={onMoveMonth}
              onStartQueue={onStartQueue}
            />
            <WatchedFoldersPanel
              folders={folders}
              onStartQueue={onStartQueue}
              onRescanFolder={onRescanFolder}
              onRemoveFolder={onRemoveFolder}
            />
          </div>
        )}
      </main>

      {infoTab && (
        <AppInfoModal
          tab={infoTab}
          currentVersion={updater.currentVersion}
          onTabChange={setInfoTab}
          onClose={() => setInfoTab(null)}
        />
      )}
    </div>
  );
}
