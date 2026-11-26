export interface ChangelogEntry {
  version: string;
  date: string;
  highlights: string[];
}

export interface RoadmapSection {
  title: string;
  items: { done: boolean; text: string }[];
}

export const CHANGELOG_ENTRIES: ChangelogEntry[] = [
  {
    version: '0.3.1',
    date: '2026-11-25',
    highlights: [
      'Live scan progress counter and fast incremental re-scans (skips unchanged files)',
      'Skip automatic startup re-scans for NAS / SMB network shares',
      'Queue-limited video previews in Review Queue (max 2 concurrent loads) to prevent UI lag',
      'Added triage progress bar to SwipeDeck and live progress bar to Move by Month',
      'Clickable app logo menu with Changelog, Roadmap, and dedicated update check',
    ],
  },
  {
    version: '0.3.0',
    date: '2026-11-25',
    highlights: [
      'Virtualized Review Queue grid (@tanstack/react-virtual) for smooth 1,000+ item scrolling',
      'Move all active media from a month to a destination folder preserving filenames and timestamps',
      'In-app auto-updater powered by tauri-plugin-updater',
      'Holistic security hardening (path_guard, typed AppError, atomic cross-drive moves)',
    ],
  },
  {
    version: '0.2.0',
    date: '2026-11-24',
    highlights: [
      'Async non-blocking NAS/SMB scanning, thumbnailing, and Windows Recycle Bin moves',
      'Portable mode (.portable -> .\\data\\) and automated NSIS installer release pipeline',
    ],
  },
  {
    version: '0.1.0',
    date: '2026-11-24',
    highlights: [
      'Core Tauri v2 + React 19 + TypeScript + SQLite local media cleaner',
      'SwipeDeck with drag physics, video playback, and keyboard shortcuts',
      'Staged Review Queue to Windows Recycle Bin (trash crate)',
    ],
  },
];

export const ROADMAP_SECTIONS: RoadmapSection[] = [
  {
    title: 'Completed',
    items: [
      { done: true, text: 'Core Tauri v2 + React 19 + TypeScript + SQLite architecture' },
      { done: true, text: 'Swipe deck with drag physics, video playback, and keyboard shortcuts' },
      { done: true, text: 'Staged Review Queue -> Windows Recycle Bin (trash crate)' },
      { done: true, text: 'Portable mode (.portable -> .\\data\\) and Desktop/Start Menu shortcuts' },
      { done: true, text: 'Async non-blocking NAS/SMB scanning, thumbnailing, and Recycle Bin ops' },
      { done: true, text: 'Move all active media from a month preserving names and timestamps' },
      { done: true, text: 'In-app auto-updater (tauri-plugin-updater + tauri-plugin-process)' },
      { done: true, text: 'Virtualized grid (@tanstack/react-virtual) in ReviewQueue for 1,000+ items' },
    ],
  },
  {
    title: 'Backlog',
    items: [
      {
        done: false,
        text: 'HEIC/HEIF preview transcoding via Windows Imaging Component (WIC) for systems without HEIF Image Extensions',
      },
      { done: false, text: 'Optional per-folder / random shuffle cleaning mode' },
    ],
  },
];
