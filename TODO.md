# win-whisk — Roadmap & TODO

## Completed
- [x] Core Tauri v2 + React 19 + TypeScript + SQLite (`rusqlite`) architecture
- [x] Swipe deck with drag physics, video playback, preloading, and keyboard shortcuts
- [x] Staged Review Queue → Windows Recycle Bin (`trash` crate)
- [x] Portable mode (`.portable` → `.\data\`) and Desktop/Start Menu shortcuts
- [x] Async non-blocking NAS/SMB scanning, thumbnailing, and Recycle Bin operations
- [x] Move all active media from a specific month preserving names and timestamps
- [x] In-app auto-updater (`tauri-plugin-updater` + `tauri-plugin-process`)
- [x] Linear CI/CD & security pipeline with commit-driven SemVer releases
- [x] Holistic security hardening (`path_guard.rs`, typed `AppError`, atomic cross-drive moves)
- [x] Configurable queue organization (group by month/year/folder/type, sort order & random shuffle)
- [x] HEIC/HEIF preview & thumbnail transcoding via Windows Imaging Component (WIC)

## Backlog
- [ ] Virtualized grid (`@tanstack/react-virtual`) in `ReviewQueue` for 1,000+ staged items
- [ ] Improve deduplication comparison UI when a group has 3+ similar duplicates (multi-item side-by-side / gallery picker)
- [ ] Create Docker image to run as a rootless container
