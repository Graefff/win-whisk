import { convertFileSrc, invoke } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-dialog';
import type {
  FolderSummary,
  MediaItem,
  MediaStatus,
  MonthBucket,
  MoveResult,
  QueueMode,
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

export async function scanFolder(folderPath: string): Promise<ScanResult> {
  return invoke('scan_folder', { folderPath });
}

export async function removeFolder(folderId: number): Promise<void> {
  return invoke('remove_folder', { folderId });
}

export async function getQueue(
  mode: QueueMode,
  includeReviewed = false,
): Promise<MediaItem[]> {
  return invoke('get_queue', {
    mode: mode.kind,
    monthKey: mode.kind === 'month' ? mode.monthKey : null,
    folderId: mode.kind === 'folder' ? mode.folderId : null,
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

export async function getThumbnailUrl(filePath: string): Promise<string> {
  const thumbPath = await invoke<string>('get_thumbnail', { filePath });
  return convertFileSrc(thumbPath);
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
