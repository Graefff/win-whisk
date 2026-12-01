import { useVirtualizer } from '@tanstack/react-virtual';
import { ArrowLeft, Film, ImageOff, RotateCcw, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  acquireVideoPreviewSlot,
  formatBytes,
  getMediaUrl,
  getThumbnailUrl,
  releaseVideoPreviewSlot,
} from '../lib/api';
import type { MediaItem } from '../types/media';

interface ReviewQueueProps {
  items: MediaItem[];
  committing: boolean;
  onRestore: (item: MediaItem) => Promise<void>;
  onCommitTrash: () => Promise<void>;
  onBack: () => void;
}

function getColumnCount(width: number): number {
  if (width >= 1024) return 5;
  if (width >= 768) return 4;
  if (width >= 640) return 3;
  return 2;
}

function ThumbCard({
  item,
  committing,
  onRestore,
}: {
  item: MediaItem;
  committing: boolean;
  onRestore: (item: MediaItem) => void;
}) {
  const [thumbUrl, setThumbUrl] = useState<string | null>(null);
  const [videoReadyToLoad, setVideoReadyToLoad] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [retryNonce, setRetryNonce] = useState(0);
  const videoSlotHeldRef = useRef(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const releaseVideoSlotIfHeld = useCallback(() => {
    if (videoSlotHeldRef.current) {
      videoSlotHeldRef.current = false;
      releaseVideoPreviewSlot();
    }
  }, []);

  useEffect(() => {
    let active = true;
    if (item.mediaType === 'image') {
      getThumbnailUrl(item.path)
        .then((url) => {
          if (active) {
            setLoadFailed(false);
            setThumbUrl(url);
          }
        })
        .catch(() => {
          if (active) {
            setThumbUrl(null);
            setLoadFailed(true);
          }
        });
    } else if (!committing) {
      acquireVideoPreviewSlot().then(() => {
        if (!active) {
          releaseVideoPreviewSlot();
          return;
        }
        videoSlotHeldRef.current = true;
        setVideoReadyToLoad(true);
      });
    }
    return () => {
      active = false;
      releaseVideoSlotIfHeld();
    };
  }, [item, committing, retryNonce, releaseVideoSlotIfHeld]);

  useEffect(() => {
    const el = videoRef.current;
    return () => {
      if (el) {
        el.pause();
        el.removeAttribute('src');
        el.load();
      }
      releaseVideoSlotIfHeld();
    };
  }, [releaseVideoSlotIfHeld]);

  return (
    <div className="group relative flex flex-col overflow-hidden rounded-xl border border-zinc-800 bg-zinc-900">
      <div className="relative flex aspect-square items-center justify-center overflow-hidden bg-zinc-950">
        {loadFailed ? (
          <div className="flex flex-col items-center gap-2 px-3 text-center text-zinc-400">
            <ImageOff className="h-6 w-6 text-zinc-500" />
            <span className="text-[11px]">Unavailable</span>
            <button
              type="button"
              onClick={() => {
                setLoadFailed(false);
                setVideoReadyToLoad(false);
                setRetryNonce((n) => n + 1);
              }}
              className="rounded border border-zinc-700 bg-zinc-800 px-2 py-0.5 text-[11px] text-zinc-200 transition hover:bg-zinc-700"
            >
              Retry
            </button>
          </div>
        ) : item.mediaType === 'video' ? (
          committing || !videoReadyToLoad ? (
            <div className="flex flex-col items-center gap-1 text-zinc-400">
              <Film className="h-8 w-8" />
              <span className="text-[11px] uppercase">{item.ext}</span>
            </div>
          ) : (
            <>
              <video
                key={`${item.id}-${retryNonce}`}
                ref={videoRef}
                src={
                  retryNonce > 0
                    ? `${getMediaUrl(item.path)}?retry=${retryNonce}#t=0.5`
                    : `${getMediaUrl(item.path)}#t=0.5`
                }
                preload="metadata"
                muted
                playsInline
                onLoadedData={releaseVideoSlotIfHeld}
                onError={() => {
                  releaseVideoSlotIfHeld();
                  setLoadFailed(true);
                }}
                className="h-full w-full object-cover"
              />
              <div className="pointer-events-none absolute top-2 left-2 flex items-center gap-1 rounded-md bg-zinc-950/80 px-1.5 py-0.5 text-[10px] font-medium uppercase text-zinc-200 backdrop-blur">
                <Film className="h-3 w-3" />
                {item.ext}
              </div>
            </>
          )
        ) : thumbUrl ? (
          <img
            key={`${item.id}-${retryNonce}`}
            src={retryNonce > 0 ? `${thumbUrl}?retry=${retryNonce}` : thumbUrl}
            alt={item.fileName}
            loading="lazy"
            onError={() => setLoadFailed(true)}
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
  'use no memo';
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [containerWidth, setContainerWidth] = useState(1024);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    setContainerWidth(el.clientWidth);
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setContainerWidth(entry.contentRect.width);
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const columns = getColumnCount(containerWidth);
  const rows = useMemo(() => {
    const result: MediaItem[][] = [];
    for (let i = 0; i < items.length; i += columns) {
      result.push(items.slice(i, i + columns));
    }
    return result;
  }, [items, columns]);

  // Estimate row height based on square card width + 36px footer + 16px row gap
  const estimatedRowHeight = useMemo(() => {
    const innerWidth = Math.min(containerWidth - 48, 1152);
    const cardWidth = Math.max(140, (innerWidth - (columns - 1) * 16) / columns);
    return Math.round(cardWidth + 52);
  }, [containerWidth, columns]);

  // oxlint-disable-next-line react/incompatible-library
  const rowVirtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => estimatedRowHeight,
    overscan: 2,
  });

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

      <main ref={scrollRef} className="flex-1 overflow-y-auto p-6">
        {items.length === 0 ? (
          <div className="mx-auto mt-24 max-w-md text-center text-zinc-400">
            <Trash2 className="mx-auto mb-3 h-10 w-10 text-zinc-600" />
            <p className="text-sm">No items staged for deletion yet.</p>
          </div>
        ) : (
          <div
            className="relative mx-auto max-w-6xl"
            style={{ height: `${rowVirtualizer.getTotalSize()}px` }}
          >
            {rowVirtualizer.getVirtualItems().map((virtualRow) => {
              const rowItems = rows[virtualRow.index] ?? [];
              return (
                <div
                  key={virtualRow.key}
                  data-index={virtualRow.index}
                  ref={rowVirtualizer.measureElement}
                  className="absolute top-0 left-0 grid w-full gap-4 pb-4"
                  style={{
                    transform: `translateY(${virtualRow.start}px)`,
                    gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
                  }}
                >
                  {rowItems.map((item) => (
                    <ThumbCard
                      key={item.id}
                      item={item}
                      committing={committing}
                      onRestore={(target) => void onRestore(target)}
                    />
                  ))}
                </div>
              );
            })}
          </div>
        )}
      </main>
    </div>
  );
}
