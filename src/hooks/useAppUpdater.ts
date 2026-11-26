import { getVersion } from '@tauri-apps/api/app';
import { relaunch } from '@tauri-apps/plugin-process';
import { check, type Update } from '@tauri-apps/plugin-updater';
import { useCallback, useEffect, useRef, useState } from 'react';

export type UpdateState =
  | { status: 'idle' }
  | { status: 'checking' }
  | { status: 'up-to-date'; version: string }
  | { status: 'available'; update: Update }
  | { status: 'downloading'; version: string; progress: number | null }
  | { status: 'ready'; version: string }
  | { status: 'error'; message: string };

export interface AppUpdater {
  state: UpdateState;
  currentVersion: string;
  checkForUpdates: () => Promise<void>;
  installUpdate: () => Promise<void>;
  restartToApply: () => Promise<void>;
  dismissUpdateState: () => void;
}

const NO_UPDATE_ERROR_PATTERN =
  /404|no release|not found|up to date|no update|could not fetch a valid release/i;

function formatUpdaterError(err: unknown): string {
  if (err instanceof Error && err.message) return err.message;
  return String(err);
}

export function useAppUpdater(): AppUpdater {
  const [state, setState] = useState<UpdateState>({ status: 'idle' });
  const [currentVersion, setCurrentVersion] = useState('0.3.0');
  const clearTimerRef = useRef<number | null>(null);

  const clearTimer = useCallback(() => {
    if (clearTimerRef.current !== null) {
      window.clearTimeout(clearTimerRef.current);
      clearTimerRef.current = null;
    }
  }, []);

  const scheduleIdleReset = useCallback(
    (delayMs: number) => {
      clearTimer();
      clearTimerRef.current = window.setTimeout(() => {
        setState((prev) =>
          prev.status === 'up-to-date' || prev.status === 'error'
            ? { status: 'idle' }
            : prev,
        );
      }, delayMs);
    },
    [clearTimer],
  );

  useEffect(() => {
    let active = true;

    void getVersion()
      .then((version) => {
        if (active && version) setCurrentVersion(version);
      })
      .catch(() => {
        // Fallback version remains in non-Tauri environments
      });

    const runStartupCheck = async () => {
      try {
        const update = await check();
        if (active && update) {
          setState({ status: 'available', update });
        }
      } catch {
        // Silent on background startup check (offline, no release, or dev mode)
      }
    };
    void runStartupCheck();

    return () => {
      active = false;
      clearTimer();
    };
  }, [clearTimer]);

  const checkForUpdates = useCallback(async () => {
    clearTimer();
    setState({ status: 'checking' });
    try {
      const update = await check();
      if (update) {
        setState({ status: 'available', update });
      } else {
        setState({ status: 'up-to-date', version: currentVersion });
        scheduleIdleReset(6000);
      }
    } catch (err) {
      const message = formatUpdaterError(err);
      if (NO_UPDATE_ERROR_PATTERN.test(message)) {
        setState({ status: 'up-to-date', version: currentVersion });
        scheduleIdleReset(6000);
      } else {
        setState({ status: 'error', message });
        scheduleIdleReset(8000);
      }
    }
  }, [clearTimer, currentVersion, scheduleIdleReset]);

  const installUpdate = useCallback(async () => {
    if (state.status !== 'available') return;
    clearTimer();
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
      setState({ status: 'error', message: formatUpdaterError(err) });
    }
  }, [clearTimer, state]);

  const restartToApply = useCallback(async () => {
    await relaunch();
  }, []);

  const dismissUpdateState = useCallback(() => {
    clearTimer();
    setState({ status: 'idle' });
  }, [clearTimer]);

  return {
    state,
    currentVersion,
    checkForUpdates,
    installUpdate,
    restartToApply,
    dismissUpdateState,
  };
}
