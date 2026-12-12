import {
  animate,
  motion,
  useMotionValue,
  useTransform,
} from 'framer-motion';
import {
  ArrowLeft,
  Check,
  FolderOpen,
  ImageOff,
  Info,
  LayoutList,
  Loader2,
  RotateCcw,
  Trash2,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useSwipeShortcuts } from '../hooks/useSwipeShortcuts';
import { useZoomPan } from '../hooks/useZoomPan';
import {
  formatBytes,
  formatDate,
  getMediaUrl,
  getPreviewUrl,
  isTranscodedImageExt,
  revealInExplorer,
} from '../lib/api';
import type { MediaItem, MediaStatus, QueueMode, QueueSortBy } from '../types/media';
import { FileDetailsPane } from './FileDetailsPane';
import { UpNextStrip } from './UpNextStrip';

interface SwipeDeckProps {
  mode: QueueMode;
  items: MediaItem[];
  sortBy: QueueSortBy;
  stagedCount: number;
  onSortChange: (sortBy: QueueSortBy) => void;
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
  sortBy,
  stagedCount,
  onSortChange,
  onDecision,
  onUndo,
  onBack,
  onOpenReview,
}: SwipeDeckProps) {
  const [queueItems, setQueueItems] = useState<MediaItem[]>(items);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [showInfo, setShowInfo] = useState(false);
  const [showUpNext, setShowUpNext] = useState(() => {
    try {
      return window.localStorage.getItem('win-whisk.showUpNext') === 'true';
    } catch {
      return false;
    }
  });
  const [muted, setMuted] = useState(() => {
    try {
      return window.localStorage.getItem('win-whisk.videoMuted') === 'true';
    } catch {
      return false;
    }
  });
  const {
    zoom,
    pan,
    resetZoom,
    handleWheel,
    toggleDoubleClickZoom,
    startPan,
    movePan,
    endPan,
  } = useZoomPan();
  const [busy, setBusy] = useState(false);
  const [failedKey, setFailedKey] = useState<string | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);
  const [transcodedPreview, setTranscodedPreview] = useState<{
    key: string;
    url: string;
  } | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const x = useMotionValue(0);
  const rotate = useTransform(x, [-300, 0, 300], [-14, 0, 14]);
  const trashOpacity = useTransform(x, [-160, -40, 0], [1, 0.35, 0]);
  const keepOpacity = useTransform(x, [0, 40, 160], [0, 0.35, 1]);

  const currentItem = queueItems[currentIndex] ?? null;
  const mediaKey = currentItem ? `${currentItem.id}-${retryNonce}` : null;
  const mediaError = mediaKey !== null && failedKey === mediaKey;
  const needsTranscode =
    currentItem?.mediaType === 'image' && isTranscodedImageExt(currentItem.ext);

  // Resolve HEIC/HEIF preview via Windows WIC when needed
  useEffect(() => {
    if (!currentItem || !needsTranscode || !mediaKey) return;
    let active = true;
    getPreviewUrl(currentItem.path, currentItem.ext)
      .then((url) => {
        if (active) {
          setFailedKey(null);
          setTranscodedPreview({ key: mediaKey, url });
        }
      })
      .catch(() => {
        if (active) {
          setFailedKey(mediaKey);
        }
      });
    return () => {
      active = false;
    };
  }, [currentItem, needsTranscode, mediaKey]);

  const progressPct =
    queueItems.length > 0
      ? Math.min(100, Math.round((currentIndex / queueItems.length) * 100))
      : 0;

  // Preload next 2 images
  useEffect(() => {
    for (let offset = 1; offset <= 2; offset++) {
      const next = queueItems[currentIndex + offset];
      if (next && next.mediaType === 'image') {
        if (isTranscodedImageExt(next.ext)) {
          void getPreviewUrl(next.path, next.ext).catch(() => {});
        } else {
          const img = new Image();
          img.src = getMediaUrl(next.path);
        }
      }
    }
  }, [currentIndex, queueItems]);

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
      resetZoom();
      setCurrentIndex((idx) => idx + 1);
      setBusy(false);
    },
    [busy, currentIndex, currentItem, onDecision, releaseVideo, resetZoom, x],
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
    resetZoom();
    setBusy(false);
  }, [busy, history, onUndo, releaseVideo, resetZoom, x]);

  const handlePullUpNext = useCallback(
    (offset: number) => {
      const targetIdx = currentIndex + offset;
      if (busy || targetIdx <= currentIndex || targetIdx >= queueItems.length) {
        return;
      }
      releaseVideo();
      resetZoom();
      setQueueItems((prev) => {
        const next = [...prev];
        const [pulled] = next.splice(targetIdx, 1);
        next.splice(currentIndex, 0, pulled);
        return next;
      });
    },
    [busy, currentIndex, queueItems.length, releaseVideo, resetZoom],
  );

  const handleTogglePlayPause = useCallback(() => {
    const el = videoRef.current;
    if (el) {
      if (el.paused) void el.play();
      else el.pause();
    }
  }, []);

  const handleToggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem('win-whisk.videoMuted', String(next));
      } catch {
        // Ignore storage access errors
      }
      return next;
    });
  }, []);

  useSwipeShortcuts({
    isVideo: currentItem?.mediaType === 'video',
    onSwipeLeft: () => void commitSwipe('left'),
    onSwipeRight: () => void commitSwipe('right'),
    onUndo: () => void handleUndo(),
    onToggleInfo: () => setShowInfo((v) => !v),
    onTogglePlayPause: handleTogglePlayPause,
    onToggleMute: handleToggleMute,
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
              {Math.min(currentIndex + 1, queueItems.length)} of {queueItems.length} ({progressPct}%)
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          <select
            aria-label="Queue item sort order"
            value={sortBy}
            onChange={(e) => {
              releaseVideo();
              onSortChange(e.target.value as QueueSortBy);
            }}
            className="rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1.5 text-xs text-zinc-200 focus:border-indigo-500 focus:outline-none"
          >
            <option value="newest">Sort: Newest</option>
            <option value="oldest">Sort: Oldest</option>
            <option value="largest">Sort: Largest</option>
            <option value="smallest">Sort: Smallest</option>
            <option value="random">Sort: Shuffle</option>
          </select>

          <button
            type="button"
            onClick={() => {
              setShowUpNext((prev) => {
                const next = !prev;
                try {
                  window.localStorage.setItem('win-whisk.showUpNext', String(next));
                } catch {
                  // Ignore storage access errors
                }
                return next;
              });
            }}
            className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
              showUpNext
                ? 'border-indigo-500/50 bg-indigo-500/15 text-indigo-300'
                : 'border-zinc-800 bg-zinc-900 text-zinc-300 hover:bg-zinc-800'
            }`}
          >
            <LayoutList className="mr-1 inline h-3.5 w-3.5" />
            {showUpNext ? 'Hide Up Next' : 'Up Next'}
          </button>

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

          {currentItem?.mediaType === 'video' && (
            <button
              type="button"
              onClick={handleToggleMute}
              title="Toggle Mute (M)"
              className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                muted
                  ? 'border-amber-500/50 bg-amber-500/15 text-amber-300'
                  : 'border-zinc-800 bg-zinc-900 text-zinc-300 hover:bg-zinc-800'
              }`}
            >
              {muted ? (
                <VolumeX className="mr-1 inline h-3.5 w-3.5" />
              ) : (
                <Volume2 className="mr-1 inline h-3.5 w-3.5" />
              )}
              {muted ? 'Muted (M)' : 'Mute (M)'}
            </button>
          )}

          {currentItem && (
            <button
              type="button"
              onClick={() => void revealInExplorer(currentItem.path)}
              title="Show in Windows Explorer"
              className="rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-300 transition hover:bg-zinc-800"
            >
              <FolderOpen className="mr-1 inline h-3.5 w-3.5 text-indigo-400" />
              Explorer
            </button>
          )}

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

      {/* Main Stage + Optional Vertical Up Next & Right Details Pane */}
      <div className="flex flex-1 overflow-hidden">
        {showUpNext && currentItem && (
          <UpNextStrip
            items={queueItems.slice(currentIndex + 1, currentIndex + 9)}
            onSelectOffset={handlePullUpNext}
          />
        )}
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
              drag={zoom === 1 ? 'x' : false}
              dragConstraints={{ left: 0, right: 0 }}
              dragElastic={0.85}
              onDragEnd={(_, info) => {
                if (zoom > 1) return;
                if (info.offset.x < -120 || info.velocity.x < -500) {
                  void commitSwipe('left');
                } else if (info.offset.x > 120 || info.velocity.x > 500) {
                  void commitSwipe('right');
                } else {
                  animate(x, 0, { type: 'spring', stiffness: 400, damping: 28 });
                }
              }}
              onWheel={(e) => {
                if (currentItem.mediaType !== 'image' || mediaError) return;
                e.preventDefault();
                handleWheel(e.deltaY);
              }}
              onDoubleClick={() => {
                if (currentItem.mediaType !== 'image' || mediaError) return;
                toggleDoubleClickZoom();
              }}
              onPointerDown={(e) => {
                if (zoom <= 1 || currentItem.mediaType !== 'image') return;
                e.currentTarget.setPointerCapture(e.pointerId);
                startPan(e.clientX, e.clientY);
              }}
              onPointerMove={(e) => movePan(e.clientX, e.clientY)}
              onPointerUp={endPan}
              className="relative flex h-full max-h-[68vh] w-full cursor-grab items-center justify-center overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900 shadow-2xl active:cursor-grabbing"
            >
              {zoom > 1 && currentItem.mediaType === 'image' && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    resetZoom();
                  }}
                  className="absolute top-4 left-4 z-30 rounded-lg border border-zinc-700 bg-black/75 px-2.5 py-1 text-xs font-medium text-zinc-200 hover:bg-black"
                >
                  {zoom.toFixed(1)}x · Reset
                </button>
              )}
              {/* Swipe Overlays */}
              <motion.div
                style={{ opacity: trashOpacity }}
                className="pointer-events-none absolute top-6 left-6 z-20 rounded-xl border-2 border-rose-500 bg-rose-950/80 px-4 py-1.5 text-lg font-bold tracking-wider text-rose-300"
              >
                DELETE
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
                needsTranscode && transcodedPreview?.key !== mediaKey ? (
                  <div className="flex flex-col items-center gap-2 text-zinc-400">
                    <Loader2 className="h-8 w-8 animate-spin text-indigo-400" />
                    <span className="text-xs">Decoding HEIC preview...</span>
                  </div>
                ) : (
                  <img
                    key={mediaKey}
                    src={
                      needsTranscode
                        ? transcodedPreview?.url
                        : retryNonce > 0
                          ? `${getMediaUrl(currentItem.path)}?retry=${retryNonce}`
                          : getMediaUrl(currentItem.path)
                    }
                    alt={currentItem.fileName}
                    draggable={false}
                    onLoad={() => setFailedKey(null)}
                    onError={() => setFailedKey(mediaKey)}
                    style={{
                      transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
                    }}
                    className="max-h-full max-w-full object-contain transition-transform duration-75 select-none"
                  />
                )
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
                  muted={muted}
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
            Delete (←)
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
