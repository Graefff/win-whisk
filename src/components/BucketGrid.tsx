import {
  Calendar,
  CheckCircle2,
  FolderInput,
  Layers,
  Shuffle,
} from 'lucide-react';
import { formatBytes } from '../lib/api';
import type {
  MediaTypeFilter,
  MoveProgress,
  QueueBucket,
  QueueGroupBy,
  QueueMode,
  QueueSortBy,
} from '../types/media';

interface BucketGridProps {
  buckets: QueueBucket[];
  totalItems: number;
  groupBy: QueueGroupBy;
  bucketSortBy: QueueSortBy;
  mediaFilter: MediaTypeFilter;
  movingMonth: string | null;
  movingFinished: boolean;
  moveProgress: MoveProgress | null;
  onGroupByChange: (groupBy: QueueGroupBy) => void;
  onBucketSortByChange: (sortBy: QueueSortBy) => void;
  onMediaFilterChange: (mediaFilter: MediaTypeFilter) => void;
  onMoveMonth: (monthKey: string, label: string) => void;
  onMoveFinished: (keys: string[]) => void;
  onStartQueue: (mode: QueueMode, sortOverride?: QueueSortBy) => void;
}

export function BucketGrid({
  buckets,
  totalItems,
  groupBy,
  bucketSortBy,
  mediaFilter,
  movingMonth,
  movingFinished,
  moveProgress,
  onGroupByChange,
  onBucketSortByChange,
  onMediaFilterChange,
  onMoveMonth,
  onMoveFinished,
  onStartQueue,
}: BucketGridProps) {
  const finishedKeys = buckets
    .filter((b) => b.totalItems > 0 && b.reviewedItems >= b.totalItems)
    .map((b) => b.key);
  const isTimeGrouping =
    groupBy === 'month' ||
    groupBy === 'week' ||
    groupBy === 'day' ||
    groupBy === 'year';

  return (
    <section className="lg:col-span-2">
      <div className="mb-4 space-y-2.5">
        <div className="flex items-center gap-2">
          {groupBy === 'month' ? (
            <Calendar className="h-4 w-4 text-indigo-400" />
          ) : (
            <Layers className="h-4 w-4 text-indigo-400" />
          )}
          <h2 className="text-sm font-semibold uppercase tracking-wider text-zinc-400">
            Clean by{' '}
            {groupBy === 'month'
              ? 'Month'
              : groupBy === 'week'
                ? 'Week'
                : groupBy === 'day'
                  ? 'Day'
                  : groupBy === 'year'
                    ? 'Year'
                    : groupBy === 'folder'
                      ? 'Folder'
                      : 'File Type'}
          </h2>
        </div>

        <div className="flex flex-nowrap items-center gap-1.5 overflow-x-auto pb-0.5 text-xs">
          <div className="flex shrink-0 items-center rounded-lg border border-zinc-800 bg-zinc-900 p-0.5">
            {(
              [
                ['month', 'Month'],
                ['week', 'Week'],
                ['day', 'Day'],
                ['year', 'Year'],
                ['folder', 'Folder'],
                ['type', 'Type'],
              ] as const
            ).map(([value, label]) => (
              <button
                key={value}
                type="button"
                onClick={() => onGroupByChange(value)}
                className={`whitespace-nowrap rounded-md px-2 py-1 font-medium transition ${
                  groupBy === value
                    ? 'bg-indigo-600 text-white'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <select
            aria-label="Bucket grid sort order"
            value={bucketSortBy}
            onChange={(e) => onBucketSortByChange(e.target.value as QueueSortBy)}
            className="shrink-0 rounded-lg border border-zinc-800 bg-zinc-900 px-2 py-1.5 text-xs text-zinc-200 focus:border-indigo-500 focus:outline-none"
          >
            <option value="newest">Sort: Newest</option>
            <option value="oldest">Sort: Oldest</option>
            <option value="largest">Sort: Largest</option>
            <option value="smallest">Sort: Smallest</option>
            <option value="random">Sort: Shuffle</option>
          </select>

          <select
            aria-label="Media type filter"
            value={mediaFilter}
            onChange={(e) =>
              onMediaFilterChange(e.target.value as MediaTypeFilter)
            }
            className="shrink-0 rounded-lg border border-zinc-800 bg-zinc-900 px-2 py-1.5 text-xs text-zinc-200 focus:border-indigo-500 focus:outline-none"
          >
            <option value="all">All Media</option>
            <option value="image">Images Only</option>
            <option value="video">Videos Only</option>
          </select>

          <button
            type="button"
            disabled={totalItems === 0}
            onClick={() =>
              onStartQueue({ kind: 'all', label: 'Shuffled Queue' }, 'random')
            }
            className="flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-xs font-medium text-zinc-200 transition hover:border-indigo-500/50 hover:bg-zinc-800 disabled:opacity-40"
          >
            <Shuffle className="h-3.5 w-3.5 text-indigo-400" />
            Clean All
          </button>

          {finishedKeys.length > 0 && (
            <button
              type="button"
              disabled={movingFinished || movingMonth !== null}
              onClick={() => onMoveFinished(finishedKeys)}
              title="Move all kept/active media from all 100% reviewed queues into a folder"
              className="flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1.5 text-xs font-medium text-emerald-300 transition hover:bg-emerald-500/25 disabled:opacity-50"
            >
              <FolderInput className="h-3.5 w-3.5" />
              {movingFinished
                ? moveProgress
                  ? `Moving (${moveProgress.current}/${moveProgress.total})...`
                  : 'Moving...'
                : `Move Finished (${finishedKeys.length})`}
            </button>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {buckets.map((b) => {
          const pct =
            b.totalItems > 0
              ? Math.round((b.reviewedItems / b.totalItems) * 100)
              : 0;
          const done = b.totalItems > 0 && b.reviewedItems >= b.totalItems;
          const isMoving = isTimeGrouping && movingMonth === b.key;

          const queueMode: QueueMode =
            groupBy === 'month'
              ? { kind: 'month', monthKey: b.key, label: b.label }
              : groupBy === 'week'
                ? { kind: 'week', weekKey: b.key, label: b.label }
                : groupBy === 'day'
                  ? { kind: 'day', dayKey: b.key, label: b.label }
                  : groupBy === 'year'
                    ? { kind: 'year', yearKey: b.key, label: b.label }
                    : groupBy === 'folder'
                      ? { kind: 'folder', folderId: Number(b.key), label: b.label }
                      : { kind: 'type', ext: b.key, label: b.label };

          return (
            <div
              key={b.key}
              className="group flex flex-col rounded-xl border border-zinc-800/80 bg-zinc-900/60 p-4 transition hover:border-indigo-500/50 hover:bg-zinc-900"
            >
              <div className="flex w-full items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => onStartQueue(queueMode)}
                  className="min-w-0 flex-1 truncate text-left font-medium text-zinc-100 group-hover:text-indigo-300"
                >
                  {b.label}
                </button>

                <div className="flex items-center gap-2">
                  {isTimeGrouping && (
                    <button
                      type="button"
                      disabled={isMoving}
                      title={`Move all media from ${b.label} to a folder`}
                      onClick={() => onMoveMonth(b.key, b.label)}
                      className="flex items-center gap-1 rounded-md border border-zinc-700/80 bg-zinc-800/80 px-2 py-1 text-[11px] font-medium text-zinc-300 transition hover:border-indigo-500/50 hover:bg-zinc-800 hover:text-indigo-300 disabled:opacity-50"
                    >
                      <FolderInput className="h-3 w-3" />
                      {isMoving ? 'Moving...' : 'Move'}
                    </button>
                  )}

                  {done ? (
                    <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                  ) : (
                    <span className="text-xs text-zinc-400">{pct}%</span>
                  )}
                </div>
              </div>

              <button
                type="button"
                onClick={() => onStartQueue(queueMode)}
                className="mt-2 flex w-full flex-col text-left"
              >
                <div className="flex w-full items-center justify-between text-xs text-zinc-400">
                  <span>
                    {b.reviewedItems} / {b.totalItems} reviewed
                  </span>
                  <span>{formatBytes(b.totalBytes)}</span>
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
  );
}
