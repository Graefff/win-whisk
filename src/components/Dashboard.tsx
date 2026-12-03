import {
  Calendar,
  CheckCircle2,
  Copy,
  FolderInput,
  FolderOpen,
  FolderPlus,
  HardDrive,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import { useState } from 'react';
import type { AppUpdater } from '../hooks/useAppUpdater';
import { formatBytes } from '../lib/api';
import type {
  FolderSummary,
  MonthBucket,
  MoveProgress,
  QueueMode,
  ScanProgress,
} from '../types/media';
import { AppInfoModal } from './AppInfoModal';
import { AppLogoMenu } from './AppLogoMenu';
import { UpdateBanner } from './UpdateBanner';

interface DashboardProps {
  folders: FolderSummary[];
  months: MonthBucket[];
  stagedCount: number;
  stagedBytes: number;
  scanning: boolean;
  scanProgress: ScanProgress | null;
  movingMonth: string | null;
  moveProgress: MoveProgress | null;
  updater: AppUpdater;
  onAddFolder: () => void;
  onRescanFolder: (path: string) => void;
  onRemoveFolder: (id: number) => void;
  onMoveMonth: (monthKey: string, label: string) => void;
  onStartQueue: (mode: QueueMode) => void;
  onOpenDuplicates: () => void;
  onOpenReview: () => void;
}

export function Dashboard({
  folders,
  months,
  stagedCount,
  stagedBytes,
  scanning,
  scanProgress,
  movingMonth,
  moveProgress,
  updater,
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
      {/* Top Bar */}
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

      {/* Main Content */}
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
            {/* Left 2 cols: By Month Checklist */}
            <section className="lg:col-span-2">
              <div className="mb-4 flex items-center gap-2">
                <Calendar className="h-4 w-4 text-indigo-400" />
                <h2 className="text-sm font-semibold uppercase tracking-wider text-zinc-400">
                  Clean by Month
                </h2>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {months.map((m) => {
                  const pct =
                    m.totalItems > 0
                      ? Math.round((m.reviewedItems / m.totalItems) * 100)
                      : 0;
                  const done = m.totalItems > 0 && m.reviewedItems >= m.totalItems;
                  const isMoving = movingMonth === m.monthKey;

                  return (
                    <div
                      key={m.monthKey}
                      className="group flex flex-col rounded-xl border border-zinc-800/80 bg-zinc-900/60 p-4 transition hover:border-indigo-500/50 hover:bg-zinc-900"
                    >
                      <div className="flex w-full items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            onStartQueue({
                              kind: 'month',
                              monthKey: m.monthKey,
                              label: m.label,
                            })
                          }
                          className="min-w-0 flex-1 text-left font-medium text-zinc-100 group-hover:text-indigo-300"
                        >
                          {m.label}
                        </button>

                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={isMoving}
                            title={`Move all media from ${m.label} to a folder`}
                            onClick={() => onMoveMonth(m.monthKey, m.label)}
                            className="flex items-center gap-1 rounded-md border border-zinc-700/80 bg-zinc-800/80 px-2 py-1 text-[11px] font-medium text-zinc-300 transition hover:border-indigo-500/50 hover:bg-zinc-800 hover:text-indigo-300 disabled:opacity-50"
                          >
                            <FolderInput className="h-3 w-3" />
                            {isMoving ? 'Moving...' : 'Move'}
                          </button>

                          {done ? (
                            <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                          ) : (
                            <span className="text-xs text-zinc-400">{pct}%</span>
                          )}
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() =>
                          onStartQueue({
                            kind: 'month',
                            monthKey: m.monthKey,
                            label: m.label,
                          })
                        }
                        className="mt-2 flex w-full flex-col text-left"
                      >
                        <div className="flex w-full items-center justify-between text-xs text-zinc-400">
                          <span>
                            {m.reviewedItems} / {m.totalItems} reviewed
                          </span>
                          <span>{formatBytes(m.totalBytes)}</span>
                        </div>

                        <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
                          <div
                            className={`h-full transition-all ${
                              done ? 'bg-emerald-500' : 'bg-indigo-500'
                            }`}
                            style={{ width: `${pct}%` }}
                          />
                        </div>

                        {isMoving && moveProgress && (
                          <div className="mt-3 rounded-lg border border-indigo-500/30 bg-indigo-500/10 p-2">
                            <div className="flex items-center justify-between text-[11px] text-indigo-300">
                              <span className="truncate pr-2">
                                Moving {moveProgress.fileName}
                              </span>
                              <span className="shrink-0 font-mono">
                                {moveProgress.current}/{moveProgress.total} (
                                {Math.round(
                                  (moveProgress.current / moveProgress.total) * 100,
                                )}
                                %)
                              </span>
                            </div>
                            <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
                              <div
                                className="h-full bg-indigo-400 transition-all"
                                style={{
                                  width: `${Math.round(
                                    (moveProgress.current / moveProgress.total) * 100,
                                  )}%`,
                                }}
                              />
                            </div>
                          </div>
                        )}
                      </button>
                    </div>
                  );
                })}
              </div>
            </section>

            {/* Right col: By Folder / Album */}
            <section>
              <div className="mb-4 flex items-center gap-2">
                <FolderOpen className="h-4 w-4 text-indigo-400" />
                <h2 className="text-sm font-semibold uppercase tracking-wider text-zinc-400">
                  Watched Folders
                </h2>
              </div>

              <div className="flex flex-col gap-3">
                {folders.map((f) => {
                  const pct =
                    f.totalItems > 0
                      ? Math.round((f.reviewedItems / f.totalItems) * 100)
                      : 0;
                  return (
                    <div
                      key={f.id}
                      className="rounded-xl border border-zinc-800/80 bg-zinc-900/60 p-4"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            onStartQueue({
                              kind: 'folder',
                              folderId: f.id,
                              label: f.name,
                            })
                          }
                          className="min-w-0 flex-1 text-left"
                        >
                          <div className="flex items-center gap-2">
                            <span className="truncate font-medium text-zinc-100 hover:text-indigo-300">
                              {f.name}
                            </span>
                            {f.isNetwork && (
                              <span className="shrink-0 rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] font-medium text-zinc-400">
                                NAS
                              </span>
                            )}
                          </div>
                          <div className="truncate text-xs text-zinc-500" title={f.path}>
                            {f.path}
                          </div>
                        </button>

                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            title="Re-scan folder"
                            onClick={() => onRescanFolder(f.path)}
                            className="rounded-md p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
                          >
                            <RefreshCw className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            title="Remove folder from index"
                            onClick={() => onRemoveFolder(f.id)}
                            className="rounded-md p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-rose-400"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>

                      <div className="mt-3 flex items-center justify-between text-xs text-zinc-400">
                        <span>
                          {f.reviewedItems}/{f.totalItems} ({pct}%)
                        </span>
                        <span>{formatBytes(f.totalBytes)}</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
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
