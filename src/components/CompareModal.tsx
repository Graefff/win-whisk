import { Check, Loader2, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  formatBytes,
  formatDate,
  getMediaUrl,
  getPreviewUrl,
  isTranscodedImageExt,
} from '../lib/api';
import type { MediaItem } from '../types/media';

interface CompareModalProps {
  left: MediaItem;
  right: MediaItem;
  onKeepOnly: (keepItem: MediaItem, trashItem: MediaItem) => void;
  onKeepBoth: () => void;
  onClose: () => void;
}

function PreviewPane({
  item,
  label,
  onKeep,
}: {
  item: MediaItem;
  label: string;
  onKeep: () => void;
}) {
  const needsTranscode =
    item.mediaType === 'image' && isTranscodedImageExt(item.ext);
  const [transcodedUrl, setTranscodedUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!needsTranscode) return;
    let active = true;
    getPreviewUrl(item.path, item.ext)
      .then((url) => {
        if (active) setTranscodedUrl(url);
      })
      .catch(() => {
        if (active) setTranscodedUrl(null);
      });
    return () => {
      active = false;
    };
  }, [needsTranscode, item.path, item.ext]);

  const imgSrc = needsTranscode ? transcodedUrl : getMediaUrl(item.path);

  return (
    <div className="flex min-w-0 flex-1 flex-col overflow-hidden rounded-xl border border-zinc-800 bg-zinc-950">
      <div className="flex items-center justify-between border-b border-zinc-800 px-3 py-2 text-xs">
        <span className="font-semibold text-zinc-200">{label}</span>
        <span className="rounded bg-zinc-800 px-2 py-0.5 text-zinc-300">
          {formatBytes(item.sizeBytes)}
        </span>
      </div>

      <div className="flex h-80 items-center justify-center bg-black/50 p-2">
        {item.mediaType === 'image' ? (
          imgSrc ? (
            <img
              src={imgSrc}
              alt={item.fileName}
              className="max-h-full max-w-full object-contain"
            />
          ) : (
            <Loader2 className="h-6 w-6 animate-spin text-indigo-400" />
          )
        ) : (
          <video
            src={getMediaUrl(item.path)}
            controls
            playsInline
            className="max-h-full max-w-full rounded"
          />
        )}
      </div>

      <div className="space-y-1 border-t border-zinc-800 p-3 text-xs">
        <p className="truncate font-medium text-zinc-200" title={item.path}>
          {item.path}
        </p>
        <p className="text-zinc-500">{formatDate(item.capturedAt)}</p>
        <button
          type="button"
          onClick={onKeep}
          className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-lg bg-emerald-600/90 px-3 py-2 text-xs font-semibold text-white transition hover:bg-emerald-500"
        >
          <Check className="h-3.5 w-3.5" />
          Keep This & Select Other for Trash
        </button>
      </div>
    </div>
  );
}

export function CompareModal({
  left,
  right,
  onKeepOnly,
  onKeepBoth,
  onClose,
}: CompareModalProps) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-6 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="flex w-full max-w-5xl flex-col rounded-2xl border border-zinc-800 bg-zinc-900 p-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-zinc-100">
              Side-by-Side Comparison
            </h2>
            <p className="text-xs text-zinc-400">
              Compare resolution, file size, and path before staging a copy for the Recycle Bin.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onKeepBoth}
              className="rounded-lg border border-zinc-700 bg-zinc-800 px-3 py-1.5 text-xs font-medium text-zinc-200 hover:bg-zinc-700"
            >
              Keep Both
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-200"
              aria-label="Close comparison"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        <div className="flex flex-col gap-4 md:flex-row">
          <PreviewPane
            item={left}
            label="Copy A"
            onKeep={() => onKeepOnly(left, right)}
          />
          <PreviewPane
            item={right}
            label="Copy B"
            onKeep={() => onKeepOnly(right, left)}
          />
        </div>
      </div>
    </div>
  );
}
