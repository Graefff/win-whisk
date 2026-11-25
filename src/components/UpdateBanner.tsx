import { relaunch } from '@tauri-apps/plugin-process';
import { check, type Update } from '@tauri-apps/plugin-updater';
import { Download, RefreshCw, RotateCw } from 'lucide-react';
import { useEffect, useState } from 'react';

type UpdateState =
  | { status: 'idle' }
  | { status: 'checking' }
  | { status: 'available'; update: Update }
  | { status: 'downloading'; version: string; progress: number | null }
  | { status: 'ready'; version: string }
  | { status: 'error'; message: string };

export function UpdateBanner() {
  const [state, setState] = useState<UpdateState>({ status: 'idle' });

  useEffect(() => {
    let active = true;
    const runCheck = async () => {
      try {
        const update = await check();
        if (active && update) {
          setState({ status: 'available', update });
        }
      } catch {
        // Silent on background check (offline, private repo, or dev mode)
      }
    };
    void runCheck();
    return () => {
      active = false;
    };
  }, []);

  const handleCheckManual = async () => {
    setState({ status: 'checking' });
    try {
      const update = await check();
      if (update) {
        setState({ status: 'available', update });
      } else {
        setState({ status: 'idle' });
      }
    } catch (err) {
      setState({ status: 'error', message: String(err) });
      window.setTimeout(() => setState({ status: 'idle' }), 4000);
    }
  };

  const handleInstall = async () => {
    if (state.status !== 'available') return;
    const { update } = state;
    let downloaded = 0;
    let contentLength = 0;

    setState({ status: 'downloading', version: update.version, progress: 0 });
    try {
      await update.downloadAndInstall((event) => {
        if (event.event === 'Started') {
          contentLength = event.data.contentLength ?? 0;
        } else if (event.event === 'Progress') {
          downloaded += event.data.chunkLength;
          const pct =
            contentLength > 0
              ? Math.min(100, Math.round((downloaded / contentLength) * 100))
              : null;
          setState({ status: 'downloading', version: update.version, progress: pct });
        } else if (event.event === 'Finished') {
          setState({ status: 'ready', version: update.version });
        }
      });
      setState({ status: 'ready', version: update.version });
    } catch (err) {
      setState({ status: 'error', message: String(err) });
    }
  };

  if (state.status === 'idle') {
    return (
      <button
        type="button"
        onClick={() => void handleCheckManual()}
        title="Check for updates"
        className="flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-2 text-xs text-zinc-400 transition hover:bg-zinc-800 hover:text-zinc-200"
      >
        <RefreshCw className="h-3.5 w-3.5" />
      </button>
    );
  }

  if (state.status === 'checking') {
    return (
      <div className="flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-2 text-xs text-zinc-400">
        <RefreshCw className="h-3.5 w-3.5 animate-spin" />
        Checking...
      </div>
    );
  }

  if (state.status === 'available') {
    return (
      <button
        type="button"
        onClick={() => void handleInstall()}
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
        <RefreshCw className="h-3.5 w-3.5 animate-spin" />
        Updating{state.progress !== null ? ` ${state.progress}%` : '...'}
      </div>
    );
  }

  if (state.status === 'ready') {
    return (
      <button
        type="button"
        onClick={() => void relaunch()}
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
      onClick={() => setState({ status: 'idle' })}
      title={state.message}
      className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300"
    >
      Update failed (dismiss)
    </button>
  );
}
