import { convertFileSrc, invoke } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-dialog';
import type {
  DuplicateScanResult,
  FolderSummary,
  MediaItem,
  MediaStatus,
  MediaTypeFilter,
  MonthBucket,
  MoveResult,
  QueueBucket,
  QueueGroupBy,
  QueueMode,
  QueueSortBy,
  ScanResult,
  TrashResult,
} from '../types/media';

export async function pickFolder(): Promise<string | null> {
  const selected = await open({
    directory: true,
    multiple: false,
    title: 'Select a media folder to scan',
  });
  return typeof selected === 'string' ? selected : null;
}

export async function getFolders(): Promise<FolderSummary[]> {
  return invoke('get_folders');
}

export async function getMonthBuckets(): Promise<MonthBucket[]> {
  return invoke('get_month_buckets');
}

export async function getQueueBuckets(
  groupBy: QueueGroupBy,
  sortBy: QueueSortBy = 'newest',
  mediaFilter: MediaTypeFilter = 'all',
): Promise<QueueBucket[]> {
  return invoke('get_queue_buckets', { groupBy, sortBy, mediaFilter });
}

export async function scanFolder(folderPath: string): Promise<ScanResult> {
  return invoke('scan_folder', { folderPath });
}

export async function removeFolder(folderId: number): Promise<void> {
  return invoke('remove_folder', { folderId });
}

export async function getQueue(
  mode: QueueMode,
  includeReviewed = false,
  sortBy: QueueSortBy = 'newest',
  mediaFilter: MediaTypeFilter = 'all',
): Promise<MediaItem[]> {
  const bucketKey =
    mode.kind === 'month'
      ? mode.monthKey
      : mode.kind === 'week'
        ? mode.weekKey
        : mode.kind === 'day'
          ? mode.dayKey
          : mode.kind === 'year'
            ? mode.yearKey
            : mode.kind === 'type'
              ? mode.ext
              : null;

  return invoke('get_queue', {
    mode: mode.kind,
    bucketKey,
    folderId: mode.kind === 'folder' ? mode.folderId : null,
    sortBy,
    mediaFilter,
    includeReviewed,
  });
}

export async function getStagedTrash(): Promise<MediaItem[]> {
  return invoke('get_staged_trash');
}

export async function setItemStatus(
  itemId: number,
  status: MediaStatus,
): Promise<void> {
  return invoke('set_item_status', { itemId, status });
}

export async function commitStagedTrash(): Promise<TrashResult> {
  return invoke('commit_staged_trash');
}

export async function moveMonthMedia(
  monthKey: string,
  targetDir: string,
): Promise<MoveResult> {
  return invoke('move_month_media', { monthKey, targetDir });
}

export async function moveFinishedBucketsMedia(
  groupBy: QueueGroupBy,
  keys: string[],
  targetDir: string,
): Promise<MoveResult> {
  return invoke('move_finished_buckets_media', { groupBy, keys, targetDir });
}

export interface DedupeScanFilter {
  folderId?: number | null;
  mediaFilter?: MediaTypeFilter;
  searchQuery?: string;
}

export async function findDuplicates(
  filter: DedupeScanFilter = {},
): Promise<DuplicateScanResult> {
  return invoke('find_duplicates', {
    folderId: filter.folderId ?? null,
    mediaFilter: filter.mediaFilter ?? 'all',
    searchQuery: filter.searchQuery ?? '',
  });
}

export async function findSimilarPhotos(
  maxDistance: number,
  filter: DedupeScanFilter = {},
): Promise<DuplicateScanResult> {
  return invoke('find_similar_photos', {
    maxDistance,
    folderId: filter.folderId ?? null,
    mediaFilter: filter.mediaFilter ?? 'all',
    searchQuery: filter.searchQuery ?? '',
  });
}

export async function cancelDedupe(): Promise<void> {
  return invoke('cancel_dedupe');
}

export async function stageItemsTrash(itemIds: number[]): Promise<number> {
  return invoke('stage_items_trash', { itemIds });
}

export function isTranscodedImageExt(ext: string): boolean {
  const lower = ext.toLowerCase();
  return lower === 'heic' || lower === 'heif';
}

export async function getPreviewUrl(filePath: string, ext: string): Promise<string> {
  if (!isTranscodedImageExt(ext)) {
    return getMediaUrl(filePath);
  }
  const previewPath = await invoke<string>('get_media_preview', { filePath });
  return convertFileSrc(previewPath);
}

export async function revealInExplorer(filePath: string): Promise<void> {
  return invoke('reveal_in_explorer', { filePath });
}

const MAX_CONCURRENT_THUMBS = 4;
let activeThumbs = 0;
const thumbQueue: Array<() => void> = [];

function acquireThumbSlot(): Promise<void> {
  if (activeThumbs < MAX_CONCURRENT_THUMBS) {
    activeThumbs += 1;
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    thumbQueue.push(() => {
      activeThumbs += 1;
      resolve();
    });
  });
}

function releaseThumbSlot(): void {
  activeThumbs = Math.max(0, activeThumbs - 1);
  const next = thumbQueue.shift();
  if (next) next();
}

export async function getThumbnailUrl(filePath: string): Promise<string> {
  await acquireThumbSlot();
  try {
    const thumbPath = await invoke<string>('get_thumbnail', { filePath });
    return convertFileSrc(thumbPath);
  } finally {
    releaseThumbSlot();
  }
}

const MAX_CONCURRENT_VIDEO_PREVIEWS = 2;
let activeVideoPreviews = 0;
const videoPreviewQueue: Array<() => void> = [];

export function acquireVideoPreviewSlot(): Promise<void> {
  if (activeVideoPreviews < MAX_CONCURRENT_VIDEO_PREVIEWS) {
    activeVideoPreviews += 1;
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    videoPreviewQueue.push(() => {
      activeVideoPreviews += 1;
      resolve();
    });
  });
}

export function releaseVideoPreviewSlot(): void {
  activeVideoPreviews = Math.max(0, activeVideoPreviews - 1);
  const next = videoPreviewQueue.shift();
  if (next) next();
}

export function getMediaUrl(filePath: string): string {
  return convertFileSrc(filePath);
}

export function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const idx = Math.min(
    Math.floor(Math.log(bytes) / Math.log(1024)),
    units.length - 1,
  );
  const value = bytes / 1024 ** idx;
  return `${value.toFixed(idx >= 2 ? 1 : 0)} ${units[idx]}`;
}

export function formatDate(ts: number): string {
  return new Date(ts * 1000).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatApiError(err: unknown): string {
  if (typeof err === 'object' && err !== null && 'message' in err) {
    const msg = (err as { message?: unknown }).message;
    if (typeof msg === 'string' && msg.trim().length > 0) {
      return msg;
    }
  }
  return String(err);
}
