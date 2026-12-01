import {
  ArrowDownToLine,
  CheckCircle2,
  ChevronDown,
  Compass,
  Download,
  History,
  Loader2,
  RotateCw,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { AppUpdater } from '../hooks/useAppUpdater';
import { formatBytes } from '../lib/api';

interface AppLogoMenuProps {
  totalItems: number;
  totalBytes: number;
  reviewedItems: number;
  updater: AppUpdater;
  onOpenInfo: (tab: 'changelog' | 'roadmap') => void;
}

export function AppLogoMenu({
  totalItems,
  totalBytes,
  reviewedItems,
  updater,
  onOpenInfo,
}: AppLogoMenuProps) {
  const [open, setOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };

    window.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const { state, currentVersion } = updater;
  const hasUpdateBadge = state.status === 'available' || state.status === 'ready';

  const handleUpdateAction = () => {
    if (state.status === 'available') {
      setOpen(false);
      void updater.installUpdate();
      return;
    }
    if (state.status === 'ready') {
      setOpen(false);
      void updater.restartToApply();
      return;
    }
    if (state.status !== 'checking' && state.status !== 'downloading') {
      void updater.checkForUpdates();
    }
  };

  const renderUpdateIcon = () => {
    if (state.status === 'checking' || state.status === 'downloading') {
      return <Loader2 className="h-4 w-4 animate-spin text-indigo-400" />;
    }
    if (state.status === 'up-to-date') {
      return <CheckCircle2 className="h-4 w-4 text-emerald-400" />;
    }
    if (state.status === 'available') {
      return <Download className="h-4 w-4 text-indigo-400" />;
    }
    if (state.status === 'ready') {
      return <RotateCw className="h-4 w-4 text-emerald-400" />;
    }
    return <ArrowDownToLine className="h-4 w-4 text-zinc-400" />;
  };

  const renderUpdateTitle = () => {
    if (state.status === 'checking') return 'Checking for updates...';
    if (state.status === 'available') return `Install Update v${state.update.version}`;
    if (state.status === 'downloading') {
      return `Downloading v${state.version}${state.progress !== null ? ` (${state.progress}%)` : '...'}`;
    }
    if (state.status === 'ready') return `Restart to apply v${state.version}`;
    return 'Check for Updates';
  };

  const renderUpdateSubtitle = () => {
    if (state.status === 'up-to-date') {
      return `No update available · v${state.version}`;
    }
    if (state.status === 'error') {
      return state.message;
    }
    if (state.status === 'available') {
      return 'New release ready to download';
    }
    return `Current version v${currentVersion}`;
  };

  return (
    <div ref={menuRef} className="relative flex items-center gap-3">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-haspopup="menu"
        title="App menu (Changelog, Roadmap, Updates)"
        className="group relative flex items-center gap-3 rounded-xl px-2 py-1.5 -ml-2 text-left transition hover:bg-zinc-900"
      >
        <div className="relative flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-500/20 text-indigo-400 ring-1 ring-indigo-500/30 transition group-hover:bg-indigo-500/30">
          <svg
            viewBox="0 0 64 64"
            fill="none"
            className="h-5 w-5"
            aria-hidden="true"
          >
            <path
              d="M10 23h11M8 32h14M12 41h9"
              stroke="currentColor"
              strokeWidth="4.5"
              strokeLinecap="round"
            />
            <g transform="rotate(8 39 32)">
              <rect x="25" y="14" width="25" height="34" rx="5" fill="currentColor" />
              <circle cx="33" cy="23.5" r="3" fill="#09090b" />
              <path d="M28.5 41l6.5-7.5 4.5 5 3-3.5 4 6H28.5z" fill="#09090b" />
            </g>
          </svg>
          {hasUpdateBadge && (
            <span className="absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full bg-indigo-400 ring-2 ring-zinc-950" />
          )}
        </div>
        <div>
          <div className="flex items-center gap-1.5">
            <h1 className="text-lg font-semibold tracking-tight">win-whisk</h1>
            <ChevronDown
              className={`h-4 w-4 text-zinc-500 transition-transform ${open ? 'rotate-180 text-zinc-300' : 'group-hover:text-zinc-300'}`}
            />
          </div>
          <p className="text-xs text-zinc-400">
            {totalItems.toLocaleString()} items indexed ({formatBytes(totalBytes)}) ·{' '}
            {reviewedItems.toLocaleString()} reviewed
          </p>
        </div>
      </button>

      {open && (
        <div
          role="menu"
          className="absolute left-0 top-full z-40 mt-2 w-72 rounded-xl border border-zinc-800 bg-zinc-900/95 p-1.5 shadow-2xl backdrop-blur"
        >
          <div className="flex items-center justify-between px-3 py-2 text-xs text-zinc-400">
            <span className="font-medium text-zinc-200">win-whisk</span>
            <span className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[11px] text-zinc-300">
              v{currentVersion}
            </span>
          </div>

          <div className="my-1 h-px bg-zinc-800" />

          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              onOpenInfo('changelog');
            }}
            className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm text-zinc-200 transition hover:bg-zinc-800"
          >
            <History className="h-4 w-4 text-indigo-400" />
            <div>
              <div className="font-medium">Changelog</div>
              <div className="text-xs text-zinc-400">What&apos;s new in each release</div>
            </div>
          </button>

          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setOpen(false);
              onOpenInfo('roadmap');
            }}
            className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm text-zinc-200 transition hover:bg-zinc-800"
          >
            <Compass className="h-4 w-4 text-amber-400" />
            <div>
              <div className="font-medium">Roadmap</div>
              <div className="text-xs text-zinc-400">Completed &amp; upcoming features</div>
            </div>
          </button>

          <div className="my-1 h-px bg-zinc-800" />

          <button
            type="button"
            role="menuitem"
            onClick={handleUpdateAction}
            disabled={state.status === 'checking' || state.status === 'downloading'}
            className="flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm text-zinc-200 transition hover:bg-zinc-800 disabled:opacity-60"
          >
            {renderUpdateIcon()}
            <div className="min-w-0 flex-1">
              <div className="font-medium">{renderUpdateTitle()}</div>
              <div
                className={`truncate text-xs ${
                  state.status === 'up-to-date'
                    ? 'text-emerald-400'
                    : state.status === 'error'
                      ? 'text-rose-400'
                      : 'text-zinc-400'
                }`}
                title={state.status === 'error' ? state.message : undefined}
              >
                {renderUpdateSubtitle()}
              </div>
            </div>
          </button>
        </div>
      )}
    </div>
  );
}
