import {
  animate,
  motion,
  useMotionValue,
  useTransform,
} from 'framer-motion';
import {
  ArrowLeft,
  Check,
  ImageOff,
  Info,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSwipeShortcuts } from '../hooks/useSwipeShortcuts';
import { formatBytes, formatDate, getMediaUrl } from '../lib/api';
import type { MediaItem, MediaStatus, QueueMode } from '../types/media';
import { FileDetailsPane } from './FileDetailsPane';

interface SwipeDeckProps {
  mode: QueueMode;
  items: MediaItem[];
  stagedCount: number;
  onDecision: (item: MediaItem, status: 'kept' | 'staged_trash') => Promise<void>;
  onUndo: (item: MediaItem, previousStatus: MediaStatus) => Promise<void>;
  onBack: () => void;
  onOpenReview: () => void;
}

interface HistoryEntry {
  index: number;
  item: MediaItem;
  previousStatus: MediaStatus;
}

export function SwipeDeck({
  mode,
  items,
  stagedCount,
  onDecision,
  onUndo,
  onBack,
  onOpenReview,
}: SwipeDeckProps) {
  const [currentIndex, setCurrentIndex] = useState(0);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [showInfo, setShowInfo] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failedKey, setFailedKey] = useState<string | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const x = useMotionValue(0);
  const rotate = useTransform(x, [-300, 0, 300], [-14, 0, 14]);
  const trashOpacity = useTransform(x, [-160, -40, 0], [1, 0.35, 0]);
  const keepOpacity = useTransform(x, [0, 40, 160], [0, 0.35, 1]);

  const currentItem = items[currentIndex] ?? null;
  const mediaKey = currentItem ? `${currentItem.id}-${retryNonce}` : null;
  const mediaError = mediaKey !== null && failedKey === mediaKey;

  const progressPct =
    items.length > 0 ? Math.min(100, Math.round((currentIndex / items.length) * 100)) : 0;

  // Preload next 2 images
  useEffect(() => {
    for (let offset = 1; offset <= 2; offset++) {
      const next = items[currentIndex + offset];
      if (next && next.mediaType === 'image') {
        const img = new Image();
        img.src = getMediaUrl(next.path);
      }
    }
  }, [currentIndex, items]);

  const releaseVideo = useCallback(() => {
    const el = videoRef.current;
    if (el) {
      el.pause();
      el.removeAttribute('src');
      el.load();
    }
  }, []);

  useEffect(() => () => releaseVideo(), [releaseVideo]);

  const commitSwipe = useCallback(
    async (direction: 'left' | 'right') => {
      if (!currentItem || busy) return;
      setBusy(true);
      releaseVideo();

      const targetX = direction === 'left' ? -520 : 520;
      await animate(x, targetX, { duration: 0.18, ease: 'easeOut' });

      const nextStatus = direction === 'left' ? 'staged_trash' : 'kept';
      await onDecision(currentItem, nextStatus);

      setHistory((prev) => [
        ...prev,
        { index: currentIndex, item: currentItem, previousStatus: currentItem.status },
      ]);
      x.set(0);
      setCurrentIndex((idx) => idx + 1);
      setBusy(false);
    },
    [busy, currentIndex, currentItem, onDecision, releaseVideo, x],
  );

  const handleUndo = useCallback(async () => {
    if (history.length === 0 || busy) return;
    setBusy(true);
    releaseVideo();
    const last = history[history.length - 1];
    await onUndo(last.item, last.previousStatus);
    setHistory((prev) => prev.slice(0, -1));
    setCurrentIndex(last.index);
    x.set(0);
    setBusy(false);
  }, [busy, history, onUndo, releaseVideo, x]);

  const handleTogglePlayPause = useCallback(() => {
    const el = videoRef.current;
    if (el) {
      if (el.paused) void el.play();
      else el.pause();
    }
  }, []);

  useSwipeShortcuts({
    isVideo: currentItem?.mediaType === 'video',
    onSwipeLeft: () => void commitSwipe('left'),
    onSwipeRight: () => void commitSwipe('right'),
    onUndo: () => void handleUndo(),
    onToggleInfo: () => setShowInfo((v) => !v),
    onTogglePlayPause: handleTogglePlayPause,
    onBack: () => {
      releaseVideo();
      onBack();
    },
  });

  return (
    <div className="flex h-screen flex-col bg-zinc-950 text-zinc-100">
      {/* Top Bar */}
      <header className="flex items-center justify-between border-b border-zinc-800/80 px-6 py-3.5">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => {
              releaseVideo();
              onBack();
            }}
            className="flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-sm text-zinc-200 hover:bg-zinc-800"
          >
            <ArrowLeft className="h-4 w-4" />
            Back
          </button>
          <div>
            <h2 className="text-sm font-semibold">{mode.label}</h2>
            <p className="text-xs text-zinc-400">
              {Math.min(currentIndex + 1, items.length)} of {items.length} ({progressPct}%)
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => setShowInfo((v) => !v)}
            className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
              showInfo
                ? 'border-indigo-500/50 bg-indigo-500/15 text-indigo-300'
                : 'border-zinc-800 bg-zinc-900 text-zinc-300 hover:bg-zinc-800'
            }`}
          >
            <Info className="inline h-3.5 w-3.5 mr-1" />
            Info (I)
          </button>

          <button
            type="button"
            onClick={() => {
              releaseVideo();
              onOpenReview();
            }}
            className="flex items-center gap-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-xs font-medium text-rose-300 hover:bg-rose-500/20"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Review Queue ({stagedCount})
          </button>
        </div>
      </header>

      {/* Queue Progress Bar */}
      <div className="h-1 w-full bg-zinc-900">
        <div
          className="h-full bg-indigo-500 transition-all duration-200"
          style={{ width: `${progressPct}%` }}
        />
      </div>

      {/* Main Stage + Optional Right Details Pane */}
      <div className="flex flex-1 overflow-hidden">
        <main className="relative flex flex-1 items-center justify-center overflow-hidden p-6">
          {!currentItem ? (
          <div className="flex max-w-md flex-col items-center rounded-2xl border border-zinc-800 bg-zinc-900/50 p-10 text-center">
            <Check className="mb-3 h-12 w-12 text-emerald-400" />
            <h3 className="text-lg font-semibold">Bucket cleared!</h3>
            <p className="mt-2 text-sm text-zinc-400">
              You have reviewed every item in {mode.label}.
            </p>
            <div className="mt-6 flex gap-3">
              <button
                type="button"
                onClick={onBack}
                className="rounded-lg border border-zinc-700 bg-zinc-800 px-4 py-2 text-sm font-medium hover:bg-zinc-700"
              >
                Dashboard
              </button>
              {stagedCount > 0 && (
                <button
                  type="button"
                  onClick={onOpenReview}
                  className="rounded-lg bg-rose-600 px-4 py-2 text-sm font-medium text-white hover:bg-rose-500"
                >
                  Review {stagedCount} Staged
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="relative flex h-full w-full max-w-4xl items-center justify-center">
            <motion.div
              key={currentItem.id}
              style={{ x, rotate }}
              drag="x"
              dragConstraints={{ left: 0, right: 0 }}
              dragElastic={0.85}
              onDragEnd={(_, info) => {
                if (info.offset.x < -120 || info.velocity.x < -500) {
                  void commitSwipe('left');
                } else if (info.offset.x > 120 || info.velocity.x > 500) {
                  void commitSwipe('right');
                } else {
                  animate(x, 0, { type: 'spring', stiffness: 400, damping: 28 });
                }
              }}
              className="relative flex h-full max-h-[68vh] w-full cursor-grab items-center justify-center overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900 shadow-2xl active:cursor-grabbing"
            >
              {/* Swipe Overlays */}
              <motion.div
                style={{ opacity: trashOpacity }}
                className="pointer-events-none absolute top-6 left-6 z-20 rounded-xl border-2 border-rose-500 bg-rose-950/80 px-4 py-1.5 text-lg font-bold tracking-wider text-rose-300"
              >
                DEFENESTRATE
              </motion.div>

              <motion.div
                style={{ opacity: keepOpacity }}
                className="pointer-events-none absolute top-6 right-6 z-20 rounded-xl border-2 border-emerald-500 bg-emerald-950/80 px-4 py-1.5 text-lg font-bold tracking-wider text-emerald-300"
              >
                KEEP
              </motion.div>

              {mediaError ? (
                <div className="flex max-w-sm flex-col items-center px-6 text-center">
                  <ImageOff className="mb-3 h-12 w-12 text-zinc-500" />
                  <p className="text-sm font-medium text-zinc-200">Unable to load media</p>
                  <p className="mt-1 text-xs text-zinc-400">
                    The file may have been moved, deleted, or the network share is offline.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setFailedKey(null);
                      setRetryNonce((n) => n + 1);
                    }}
                    className="mt-4 flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-800 px-3.5 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-zinc-700"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Retry
                  </button>
                </div>
              ) : currentItem.mediaType === 'image' ? (
                <img
                  key={mediaKey}
                  src={
                    retryNonce > 0
                      ? `${getMediaUrl(currentItem.path)}?retry=${retryNonce}`
                      : getMediaUrl(currentItem.path)
                  }
                  alt={currentItem.fileName}
                  draggable={false}
                  onLoad={() => setFailedKey(null)}
                  onError={() => setFailedKey(mediaKey)}
                  className="max-h-full max-w-full object-contain"
                />
              ) : (
                <video
                  key={mediaKey}
                  ref={videoRef}
                  src={
                    retryNonce > 0
                      ? `${getMediaUrl(currentItem.path)}?retry=${retryNonce}`
                      : getMediaUrl(currentItem.path)
                  }
                  controls
                  autoPlay
                  loop
                  playsInline
                  onLoadedData={() => setFailedKey(null)}
                  onError={() => setFailedKey(mediaKey)}
                  className="max-h-full max-w-full rounded-xl"
                />
              )}

              {/* Bottom caption */}
              <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-end justify-between bg-gradient-to-t from-black/80 via-black/30 to-transparent px-5 py-4 text-xs text-zinc-200">
                <div className="truncate font-medium">{currentItem.fileName}</div>
                <div className="shrink-0 text-zinc-300">
                  {formatBytes(currentItem.sizeBytes)} ·{' '}
                  {formatDate(currentItem.capturedAt)}
                </div>
              </div>
            </motion.div>
          </div>
        )}
        </main>

        {showInfo && currentItem && (
          <FileDetailsPane item={currentItem} onClose={() => setShowInfo(false)} />
        )}
      </div>

      {/* Bottom Action Bar */}
      {currentItem && (
        <footer className="flex items-center justify-center gap-6 border-t border-zinc-800/80 py-4">
          <button
            type="button"
            disabled={busy}
            onClick={() => void commitSwipe('left')}
            className="flex items-center gap-2 rounded-full border border-rose-500/40 bg-rose-500/15 px-6 py-3 text-sm font-semibold text-rose-300 transition hover:bg-rose-500/25 disabled:opacity-40"
          >
            <Trash2 className="h-4 w-4" />
            Defenestrate (←)
          </button>

          <button
            type="button"
            disabled={history.length === 0 || busy}
            onClick={() => void handleUndo()}
            className="flex items-center gap-1.5 rounded-full border border-zinc-700 bg-zinc-900 px-4 py-3 text-sm font-medium text-zinc-300 transition hover:bg-zinc-800 disabled:opacity-30"
          >
            <RotateCcw className="h-4 w-4" />
            Undo (Z)
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={() => void commitSwipe('right')}
            className="flex items-center gap-2 rounded-full border border-emerald-500/40 bg-emerald-500/15 px-6 py-3 text-sm font-semibold text-emerald-300 transition hover:bg-emerald-500/25 disabled:opacity-40"
          >
            <Check className="h-4 w-4" />
            Keep (→)
          </button>
        </footer>
      )}
    </div>
  );
}
