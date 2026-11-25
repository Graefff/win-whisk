import { ArrowLeft, Film, RotateCcw, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { formatBytes, getThumbnailUrl } from '../lib/api';
import type { MediaItem } from '../types/media';

interface ReviewQueueProps {
  items: MediaItem[];
  committing: boolean;
  onRestore: (item: MediaItem) => Promise<void>;
  onCommitTrash: () => Promise<void>;
  onBack: () => void;
}

function ThumbCard({
  item,
  onRestore,
}: {
  item: MediaItem;
  onRestore: (item: MediaItem) => void;
}) {
  const [thumbUrl, setThumbUrl] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    if (item.mediaType === 'image') {
      getThumbnailUrl(item.path)
        .then((url) => {
          if (active) setThumbUrl(url);
        })
        .catch(() => {
          if (active) setThumbUrl(null);
        });
    }
    return () => {
      active = false;
    };
  }, [item]);

  return (
    <div className="group relative flex flex-col overflow-hidden rounded-xl border border-zinc-800 bg-zinc-900">
      <div className="relative flex aspect-square items-center justify-center bg-zinc-950">
        {item.mediaType === 'video' ? (
          <div className="flex flex-col items-center gap-1 text-zinc-400">
            <Film className="h-8 w-8" />
            <span className="text-[11px] uppercase">{item.ext}</span>
          </div>
        ) : thumbUrl ? (
          <img
            src={thumbUrl}
            alt={item.fileName}
            loading="lazy"
            className="h-full w-full object-cover"
          />
        ) : (
          <div className="text-xs text-zinc-500">{item.ext.toUpperCase()}</div>
        )}

        <button
          type="button"
          onClick={() => onRestore(item)}
          title="Restore (remove from trash queue)"
          className="absolute top-2 right-2 flex items-center gap-1 rounded-md bg-zinc-950/85 px-2 py-1 text-xs font-medium text-zinc-200 opacity-0 backdrop-blur transition group-hover:opacity-100 hover:bg-emerald-600"
        >
          <RotateCcw className="h-3 w-3" />
          Keep
        </button>
      </div>

      <div className="flex items-center justify-between gap-2 px-3 py-2 text-xs">
        <span className="truncate text-zinc-200" title={item.path}>
          {item.fileName}
        </span>
        <span className="shrink-0 text-zinc-400">{formatBytes(item.sizeBytes)}</span>
      </div>
    </div>
  );
}

export function ReviewQueue({
  items,
  committing,
  onRestore,
  onCommitTrash,
  onBack,
}: ReviewQueueProps) {
  const totalBytes = items.reduce((sum, i) => sum + i.sizeBytes, 0);

  return (
    <div className="flex h-screen flex-col bg-zinc-950 text-zinc-100">
      <header className="flex items-center justify-between border-b border-zinc-800/80 px-6 py-4">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            className="flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-sm text-zinc-200 hover:bg-zinc-800"
          >
            <ArrowLeft className="h-4 w-4" />
            Back
          </button>
          <div>
            <h2 className="text-base font-semibold">Defenestration Review Queue</h2>
            <p className="text-xs text-zinc-400">
              {items.length} items staged · {formatBytes(totalBytes)} will be moved to
              Windows Recycle Bin
            </p>
          </div>
        </div>

        <button
          type="button"
          disabled={items.length === 0 || committing}
          onClick={() => void onCommitTrash()}
          className="flex items-center gap-2 rounded-lg bg-rose-600 px-4 py-2 text-sm font-semibold text-white transition hover:bg-rose-500 disabled:opacity-40"
        >
          <Trash2 className="h-4 w-4" />
          {committing
            ? 'Moving to Recycle Bin...'
            : `Move ${items.length} to Recycle Bin (${formatBytes(totalBytes)})`}
        </button>
      </header>

      <main className="flex-1 overflow-y-auto p-6">
        {items.length === 0 ? (
          <div className="mx-auto mt-24 max-w-md text-center text-zinc-400">
            <Trash2 className="mx-auto mb-3 h-10 w-10 text-zinc-600" />
            <p className="text-sm">No items staged for deletion yet.</p>
          </div>
        ) : (
          <div className="mx-auto grid max-w-6xl grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
            {items.map((item) => (
              <ThumbCard
                key={item.id}
                item={item}
                onRestore={(target) => void onRestore(target)}
              />
            ))}
          </div>
        )}
      </main>
    </div>
  );
}
