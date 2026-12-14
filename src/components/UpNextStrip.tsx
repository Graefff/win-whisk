import { Film, ImageOff } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  acquireVideoPreviewSlot,
  formatBytes,
  getMediaUrl,
  getThumbnailUrl,
  releaseVideoPreviewSlot,
} from '../lib/api';
import type { MediaItem } from '../types/media';

interface UpNextStripProps {
  items: MediaItem[];
  onSelectOffset: (offset: number) => void;
}

function UpNextThumb({
  item,
  offset,
  onSelect,
}: {
  item: MediaItem;
  offset: number;
  onSelect: () => void;
}) {
  const [thumbUrl, setThumbUrl] = useState<string | null>(null);
  const [videoReady, setVideoReady] = useState(false);
  const [failed, setFailed] = useState(false);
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
            setFailed(false);
            setThumbUrl(url);
          }
        })
        .catch(() => {
          if (active) setFailed(true);
        });
    } else {
      acquireVideoPreviewSlot().then(() => {
        if (!active) {
          releaseVideoPreviewSlot();
          return;
        }
        videoSlotHeldRef.current = true;
        setVideoReady(true);
      });
    }
    return () => {
      active = false;
      releaseVideoSlotIfHeld();
    };
  }, [item.mediaType, item.path, releaseVideoSlotIfHeld]);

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
    <button
      type="button"
      onClick={onSelect}
      title={`Bring to front: ${item.fileName} (${formatBytes(item.sizeBytes)})`}
      className="group relative aspect-square w-full shrink-0 overflow-hidden rounded-lg border border-zinc-800 bg-zinc-900 transition hover:border-indigo-400 hover:ring-1 hover:ring-indigo-400/50"
    >
      {failed ? (
        <div className="flex h-full w-full items-center justify-center bg-zinc-950 text-zinc-500">
          <ImageOff className="h-4 w-4" />
        </div>
      ) : item.mediaType === 'video' ? (
        !videoReady ? (
          <div className="flex h-full w-full items-center justify-center bg-zinc-950 text-zinc-400">
            <Film className="h-5 w-5" />
          </div>
        ) : (
          <>
            <video
              ref={videoRef}
              src={`${getMediaUrl(item.path)}#t=0.5`}
              preload="metadata"
              muted
              playsInline
              onLoadedData={releaseVideoSlotIfHeld}
              onError={() => {
                releaseVideoSlotIfHeld();
                setFailed(true);
              }}
              className="h-full w-full object-cover"
            />
            <span className="pointer-events-none absolute right-1 bottom-1 rounded bg-black/75 p-0.5 text-zinc-200">
              <Film className="h-3 w-3" />
            </span>
          </>
        )
      ) : !thumbUrl ? (
        <div className="h-full w-full animate-pulse bg-zinc-950" />
      ) : (
        <img
          src={thumbUrl}
          alt={item.fileName}
          draggable={false}
          className="h-full w-full object-cover"
        />
      )}

      <span className="absolute top-1 left-1 rounded bg-black/75 px-1 py-0.5 text-[10px] font-medium leading-none text-zinc-200">
        +{offset}
      </span>
    </button>
  );
}

export function UpNextStrip({ items, onSelectOffset }: UpNextStripProps) {
  return (
    <aside className="flex w-28 shrink-0 flex-col border-r border-zinc-800/80 bg-zinc-950/95">
      <div className="border-b border-zinc-800/70 px-3 py-2 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
        Up Next ({items.length})
      </div>
      {items.length === 0 ? (
        <div className="flex flex-1 items-center justify-center p-3 text-center text-[11px] text-zinc-500">
          End of queue
        </div>
      ) : (
        <div className="flex-1 space-y-2 overflow-y-auto p-2.5">
          {items.map((item, idx) => (
            <UpNextThumb
              key={item.id}
              item={item}
              offset={idx + 1}
              onSelect={() => onSelectOffset(idx + 1)}
            />
          ))}
        </div>
      )}
    </aside>
  );
}
