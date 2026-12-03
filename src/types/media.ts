export type MediaStatus = 'unreviewed' | 'kept' | 'staged_trash' | 'trashed';
export type MediaType = 'image' | 'video';

export type QueueMode =
  | { kind: 'month'; monthKey: string; label: string }
  | { kind: 'folder'; folderId: number; label: string }
  | { kind: 'largest'; label: string };

export interface FolderSummary {
  id: number;
  path: string;
  name: string;
  totalItems: number;
  reviewedItems: number;
  stagedTrashItems: number;
  totalBytes: number;
  lastScannedAt: number;
  isNetwork: boolean;
}

export interface ScanProgress {
  folderPath: string;
  filesFound: number;
}

export interface MonthBucket {
  monthKey: string;
  label: string;
  totalItems: number;
  reviewedItems: number;
  stagedTrashItems: number;
  totalBytes: number;
}

export interface MediaItem {
  id: number;
  folderId: number;
  path: string;
  fileName: string;
  ext: string;
  mediaType: MediaType;
  sizeBytes: number;
  capturedAt: number;
  monthKey: string;
  status: MediaStatus;
}

export interface ScanResult {
  folderId: number;
  added: number;
  updated: number;
  removed: number;
  total: number;
}

export interface TrashResult {
  trashedCount: number;
  freedBytes: number;
  failedPaths: string[];
}

export interface MoveResult {
  movedCount: number;
  movedBytes: number;
  skippedPaths: string[];
  failedPaths: string[];
}

export interface MoveProgress {
  monthKey: string;
  current: number;
  total: number;
  fileName: string;
}

export interface DedupeProgress {
  checked: number;
  total: number;
  groupsFound: number;
}

export interface DuplicateGroup {
  hash: string;
  sizeBytes: number;
  reclaimableBytes: number;
  items: MediaItem[];
}

export interface DuplicateScanResult {
  groups: DuplicateGroup[];
  totalDuplicateFiles: number;
  totalReclaimableBytes: number;
  candidatesHashed: number;
}
