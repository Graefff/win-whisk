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
    version: '0.9.1',
    date: '2026-12-29',
    highlights: [
      'Prepared repository for public open-source release under GPLv3 with installation documentation',
      'Sanitized unit test paths and removed local agent config from version control',
    ],
  },
  {
    version: '0.9.0',
    date: '2026-12-15',
    highlights: [
      'Kept Move Finished inline in queue headers and enabled batch Move across all time-grouped queues',
    ],
  },
  {
    version: '0.8.0',
    date: '2026-12-14',
    highlights: [
      'Added video thumbnail previews to the Up Next filmstrip rail',
      'Added Move Finished batch action to relocate completed items in a queue',
      'Upgraded CI pipeline to Node 24',
    ],
  },
  {
    version: '0.7.1',
    date: '2026-12-12',
    highlights: [
      'Configurable queue grouping (Month, Year, Folder, Type) and sorting (newest, oldest, largest, random shuffle)',
      'Added Up Next filmstrip rail, interactive image zoom & pan, and Reveal in Explorer',
      'Native HEIC/HEIF preview and thumbnail transcoding via Windows Imaging Component (WIC)',
      'Modularized Rust backend (db/, dedupe/) and patched serde_json advisories',
    ],
  },
  {
    version: '0.7.0',
    date: '2026-12-03',
    highlights: [
      'Added exact (SHA-256) and perceptual (dHash) media deduplication tool with persistent SQLite hash cache and Compare modal',
    ],
  },
  {
    version: '0.6.2',
    date: '2026-12-01',
    highlights: [
      'Fixed trash operation SQL query and streamlined release artifacts to NSIS installer and portable ZIP',
    ],
  },
  {
    version: '0.6.1',
    date: '2026-12-01',
    highlights: [
      'Optimized Windows CI builds with Tauri NSIS bundler caching and Windows Defender exclusions',
    ],
  },
  {
    version: '0.6.0',
    date: '2026-12-01',
    highlights: [
      'Renamed application to win-whisk with refreshed branding, updated dependencies, and CI optimizations',
    ],
  },
  {
    version: '0.5.0',
    date: '2026-11-26',
    highlights: [
      'Added clean NSIS uninstaller hooks with optional user data cleanup',
      'Added right-hand File Details pane, faster incremental re-scans, and improved media fallbacks',
    ],
  },
  {
    version: '0.4.0',
    date: '2026-11-26',
    highlights: [
      'Clickable app logo menu with Changelog, Roadmap, and dedicated update check',
      'Live scan progress counter and skip automatic startup re-scans for NAS / SMB network shares',
      'Queue-limited video previews in Review Queue (max 2 concurrent loads) to prevent UI lag',
      'Added triage progress bar to SwipeDeck and live progress bar to batch Move',
    ],
  },
  {
    version: '0.3.1',
    date: '2026-11-25',
    highlights: [
      'Holistic security hardening (path_guard, typed AppError, strict TypeScript, unit tests)',
      'Fixed Gitleaks secret scanning in CI/CD',
    ],
  },
  {
    version: '0.3.0',
    date: '2026-11-25',
    highlights: [
      'Virtualized Review Queue grid (@tanstack/react-virtual) for smooth 1,000+ item scrolling',
      'Move all active media from a month to a destination folder preserving filenames and timestamps',
      'In-app auto-updater powered by tauri-plugin-updater',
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
      { done: true, text: 'Swipe deck with drag physics, zoom/pan, video playback, Up Next rail, and shortcuts' },
      { done: true, text: 'Staged Review Queue (virtualized grid for 1,000+ items) -> Windows Recycle Bin' },
      { done: true, text: 'Portable mode (.portable -> .\\data\\), clean NSIS uninstall, and Desktop/Start Menu shortcuts' },
      { done: true, text: 'Async non-blocking NAS/SMB scanning, thumbnailing, and Recycle Bin ops' },
      { done: true, text: 'Configurable queue grouping (month/year/folder/type), sorting, and random shuffle' },
      { done: true, text: 'Batch Move / Move Finished for time-grouped queues preserving names and timestamps' },
      { done: true, text: 'Native HEIC/HEIF preview & thumbnail transcoding via Windows Imaging Component (WIC)' },
      { done: true, text: 'Exact (SHA-256) & perceptual (dHash) deduplication with SQLite hash cache and Compare modal' },
      { done: true, text: 'Right-hand File Details pane and Reveal in Explorer' },
      { done: true, text: 'In-app auto-updater (tauri-plugin-updater + tauri-plugin-process) and app menu' },
      { done: true, text: 'Holistic security hardening (path_guard, typed AppError, atomic cross-drive moves)' },
      { done: true, text: 'Split CI & release workflows (pinned Rust toolchain) and GPLv3 open-source release prep' },
    ],
  },
  {
    title: 'Backlog',
    items: [
      {
        done: false,
        text: 'Improve deduplication comparison UI for groups with 3+ similar duplicates (multi-item gallery picker)',
      },
      { done: false, text: 'Add demo GIF to README' },
    ],
  },
];
