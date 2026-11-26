import { CheckCircle2, Download, Loader2, RotateCw } from 'lucide-react';
import type { AppUpdater } from '../hooks/useAppUpdater';

interface UpdateBannerProps {
  updater: AppUpdater;
}

export function UpdateBanner({ updater }: UpdateBannerProps) {
  const { state } = updater;

  if (state.status === 'idle') {
    return null;
  }

  if (state.status === 'checking') {
    return (
      <div className="flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs text-zinc-400">
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
        Checking...
      </div>
    );
  }

  if (state.status === 'up-to-date') {
    return (
      <button
        type="button"
        onClick={updater.dismissUpdateState}
        className="flex items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs font-medium text-emerald-300 transition hover:bg-emerald-500/20"
      >
        <CheckCircle2 className="h-3.5 w-3.5" />
        Up to date (v{state.version})
      </button>
    );
  }

  if (state.status === 'available') {
    return (
      <button
        type="button"
        onClick={() => void updater.installUpdate()}
        className="flex items-center gap-2 rounded-lg border border-indigo-500/40 bg-indigo-500/15 px-3 py-2 text-xs font-medium text-indigo-300 transition hover:bg-indigo-500/25"
      >
        <Download className="h-3.5 w-3.5" />
        Update v{state.update.version}
      </button>
    );
  }

  if (state.status === 'downloading') {
    return (
      <div className="flex items-center gap-2 rounded-lg border border-indigo-500/30 bg-indigo-500/10 px-3 py-2 text-xs font-medium text-indigo-300">
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
        Updating{state.progress !== null ? ` ${state.progress}%` : '...'}
      </div>
    );
  }

  if (state.status === 'ready') {
    return (
      <button
        type="button"
        onClick={() => void updater.restartToApply()}
        className="flex items-center gap-2 rounded-lg bg-emerald-600 px-3 py-2 text-xs font-semibold text-white transition hover:bg-emerald-500"
      >
        <RotateCw className="h-3.5 w-3.5" />
        Restart to apply v{state.version}
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={updater.dismissUpdateState}
      title={state.message}
      className="max-w-xs truncate rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300 transition hover:bg-rose-500/20"
    >
      Update check failed: {state.message}
    </button>
  );
}
