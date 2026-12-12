import { FolderOpen, RefreshCw, X } from 'lucide-react';
import { formatBytes } from '../lib/api';
import type { FolderSummary, QueueMode, QueueSortBy } from '../types/media';

interface WatchedFoldersPanelProps {
  folders: FolderSummary[];
  onStartQueue: (mode: QueueMode, sortOverride?: QueueSortBy) => void;
  onRescanFolder: (path: string) => void;
  onRemoveFolder: (id: number) => void;
}

export function WatchedFoldersPanel({
  folders,
  onStartQueue,
  onRescanFolder,
  onRemoveFolder,
}: WatchedFoldersPanelProps) {
  return (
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
  );
}
