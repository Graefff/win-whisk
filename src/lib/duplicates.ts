import type { DuplicateGroup, MediaItem } from '../types/media';

export type DedupeMode = 'exact' | 'similar';
export type KeepRule = 'smart' | 'largest' | 'oldest' | 'shortest' | 'folder';

export function pickKeepItem(
  items: MediaItem[],
  rule: KeepRule,
  preferredFolderId: number | null,
): MediaItem | undefined {
  if (items.length === 0) return undefined;
  const sorted = [...items].sort((a, b) => {
    if (rule === 'folder' && preferredFolderId !== null) {
      const aMatch = a.folderId === preferredFolderId ? 1 : 0;
      const bMatch = b.folderId === preferredFolderId ? 1 : 0;
      if (aMatch !== bMatch) return bMatch - aMatch;
    }
    if (rule === 'largest') {
      if (a.sizeBytes !== b.sizeBytes) return b.sizeBytes - a.sizeBytes;
    }
    if (rule === 'oldest') {
      if (a.capturedAt !== b.capturedAt) return a.capturedAt - b.capturedAt;
    }
    if (rule === 'shortest') {
      if (a.path.length !== b.path.length) return a.path.length - b.path.length;
    }
    return 0;
  });
  return sorted[0];
}

export function buildAutoSelection(
  groups: DuplicateGroup[],
  rule: KeepRule,
  preferredFolderId: number | null,
): Set<number> {
  const next = new Set<number>();
  for (const group of groups) {
    const keepItem = pickKeepItem(group.items, rule, preferredFolderId);
    for (const item of group.items) {
      if (item.id !== keepItem?.id && item.status !== 'staged_trash') {
        next.add(item.id);
      }
    }
  }
  return next;
}
