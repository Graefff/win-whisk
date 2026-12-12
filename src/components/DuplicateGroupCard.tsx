import { Columns2, Copy, Film, ImageOff } from 'lucide-react';
import { useEffect, useState } from 'react';
import { formatBytes, formatDate, getThumbnailUrl } from '../lib/api';
import { type DedupeMode, type KeepRule, pickKeepItem } from '../lib/duplicates';
import type { DuplicateGroup, MediaItem } from '../types/media';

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

interface DuplicateGroupCardProps {
  group: DuplicateGroup;
  mode: DedupeMode;
  keepRule: KeepRule;
  preferredFolderId: number | null;
  selectedIds: Set<number>;
  onToggleItem: (id: number) => void;
  onKeepOnly: (group: DuplicateGroup, keepId: number) => void;
  onCompare: (left: MediaItem, right: MediaItem) => void;
}

export function DuplicateGroupCard({
  group,
  mode,
  keepRule,
  preferredFolderId,
  selectedIds,
  onToggleItem,
  onKeepOnly,
  onCompare,
}: DuplicateGroupCardProps) {
  const keepItem = pickKeepItem(group.items, keepRule, preferredFolderId);

  return (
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
            onClick={() => onCompare(group.items[0], group.items[1])}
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
                  onChange={() => onToggleItem(item.id)}
                  className="h-4 w-4 rounded border-zinc-700 bg-zinc-900 text-rose-500 focus:ring-rose-500"
                />
                <div className="min-w-0">
                  <p className="truncate font-medium text-zinc-200" title={item.path}>
                    {item.path}
                  </p>
                  <p className="text-[11px] text-zinc-500">
                    {formatBytes(item.sizeBytes)} · {formatDate(item.capturedAt)}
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
                    onClick={() => onKeepOnly(group, item.id)}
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
  );
}
