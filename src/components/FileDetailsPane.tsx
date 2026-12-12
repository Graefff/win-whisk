import { FolderOpen, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { formatBytes, formatDate, revealInExplorer } from '../lib/api';
import type { MediaItem } from '../types/media';

interface FileDetailsPaneProps {
  item: MediaItem;
  onClose: () => void;
}

const STORAGE_KEY = 'wd_details_pane_width';
const DEFAULT_WIDTH = 320;
const MIN_WIDTH = 240;
const MAX_WIDTH = 560;

function clampWidth(value: number): number {
  return Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, value));
}

function readStoredWidth(): number {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_WIDTH;
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? clampWidth(parsed) : DEFAULT_WIDTH;
  } catch {
    return DEFAULT_WIDTH;
  }
}

export function FileDetailsPane({ item, onClose }: FileDetailsPaneProps) {
  const [width, setWidth] = useState<number>(readStoredWidth);
  const [resizing, setResizing] = useState(false);
  const dragRef = useRef<{ startX: number; startWidth: number } | null>(null);

  useEffect(() => {
    if (!resizing) return;

    const handleMouseMove = (event: MouseEvent) => {
      if (!dragRef.current) return;
      const delta = dragRef.current.startX - event.clientX;
      setWidth(clampWidth(dragRef.current.startWidth + delta));
    };

    const handleMouseUp = () => {
      dragRef.current = null;
      setResizing(false);
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [resizing]);

  useEffect(() => {
    if (resizing) return;
    try {
      window.localStorage.setItem(STORAGE_KEY, String(width));
    } catch {
      // Ignore storage failures
    }
  }, [width, resizing]);

  return (
    <aside
      aria-label="File Details"
      style={{ width }}
      className="relative flex shrink-0 flex-col border-l border-zinc-800/80 bg-zinc-900/50 p-5"
    >
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize file details panel"
        title="Drag to resize (double-click to reset)"
        onMouseDown={(event) => {
          event.preventDefault();
          dragRef.current = { startX: event.clientX, startWidth: width };
          setResizing(true);
        }}
        onDoubleClick={() => setWidth(DEFAULT_WIDTH)}
        className={`absolute inset-y-0 -left-1 z-20 w-2 cursor-col-resize transition-colors ${
          resizing ? 'bg-indigo-500/70' : 'hover:bg-indigo-500/40'
        }`}
      />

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

        <div className="pt-2">
          <button
            type="button"
            onClick={() => void revealInExplorer(item.path)}
            className="flex w-full items-center justify-center gap-2 rounded-lg border border-zinc-700 bg-zinc-800 px-3 py-2 text-xs font-medium text-zinc-200 transition hover:bg-zinc-700"
          >
            <FolderOpen className="h-3.5 w-3.5 text-indigo-400" />
            Show in Explorer
          </button>
        </div>
      </dl>
    </aside>
  );
}
