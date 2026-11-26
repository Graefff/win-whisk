import { X } from 'lucide-react';
import { formatBytes, formatDate } from '../lib/api';
import type { MediaItem } from '../types/media';

interface FileDetailsPaneProps {
  item: MediaItem;
  onClose: () => void;
}

export function FileDetailsPane({ item, onClose }: FileDetailsPaneProps) {
  return (
    <aside
      aria-label="File Details"
      className="flex w-80 shrink-0 flex-col border-l border-zinc-800/80 bg-zinc-900/50 p-5"
    >
      <div className="flex items-center justify-between border-b border-zinc-800/80 pb-3">
        <h2 className="text-sm font-semibold text-zinc-100">File Details</h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close file details"
          className="rounded-lg p-1 text-zinc-400 transition hover:bg-zinc-800 hover:text-zinc-100"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <dl className="mt-4 space-y-4 overflow-y-auto text-xs">
        <div>
          <dt className="text-[11px] font-medium uppercase tracking-wider text-zinc-500">
            File Name
          </dt>
          <dd className="mt-1 break-all font-medium text-zinc-200">{item.fileName}</dd>
        </div>

        <div>
          <dt className="text-[11px] font-medium uppercase tracking-wider text-zinc-500">
            Path
          </dt>
          <dd className="mt-1 break-all font-mono text-[11px] leading-relaxed text-zinc-300">
            {item.path}
          </dd>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <dt className="text-[11px] font-medium uppercase tracking-wider text-zinc-500">
              Size
            </dt>
            <dd className="mt-1 text-zinc-200">{formatBytes(item.sizeBytes)}</dd>
          </div>
          <div>
            <dt className="text-[11px] font-medium uppercase tracking-wider text-zinc-500">
              Type
            </dt>
            <dd className="mt-1 text-zinc-200">
              {item.ext.toUpperCase()} ({item.mediaType})
            </dd>
          </div>
        </div>

        <div>
          <dt className="text-[11px] font-medium uppercase tracking-wider text-zinc-500">
            Date
          </dt>
          <dd className="mt-1 text-zinc-200">{formatDate(item.capturedAt)}</dd>
        </div>

        <div>
          <dt className="text-[11px] font-medium uppercase tracking-wider text-zinc-500">
            Month Bucket
          </dt>
          <dd className="mt-1 font-mono text-zinc-300">{item.monthKey}</dd>
        </div>
      </dl>
    </aside>
  );
}
