# win-whisk — Roadmap & TODO

## Completed
- [x] Core Tauri v2 + React 19 + TypeScript + SQLite (`rusqlite`) architecture
- [x] Swipe deck with drag physics, zoom/pan, video playback, Up Next filmstrip rail (with video thumbnails), and keyboard shortcuts
- [x] Staged Review Queue (virtualized grid via `@tanstack/react-virtual`) → Windows Recycle Bin (`trash` crate)
- [x] Portable mode (`.portable` → `.\data\`), clean NSIS uninstall, and Desktop/Start Menu shortcuts
- [x] Async non-blocking NAS/SMB scanning, thumbnailing, and Recycle Bin operations
- [x] Configurable queue organization (group by month/year/folder/type, sort order & random shuffle)
- [x] Batch Move / Move Finished across time-grouped queues preserving filenames and timestamps
- [x] Exact (SHA-256) and perceptual (dHash) media deduplication tool with persistent SQLite hash cache and Compare modal
- [x] Right-hand File Details pane and Reveal in Explorer
- [x] HEIC/HEIF preview & thumbnail transcoding via Windows Imaging Component (WIC)
- [x] In-app auto-updater (`tauri-plugin-updater` + `tauri-plugin-process`) and app logo menu (Changelog, Roadmap, Update check)
- [x] Holistic security hardening (`path_guard.rs`, typed `AppError`, atomic cross-drive moves)
- [x] Split CI (`ci.yml`) & manual/tag-driven Release (`release.yml`) workflows with pinned Rust toolchain and GPLv3 licensing

## Backlog
- [ ] Improve deduplication comparison UI when a group has 3+ similar duplicates (multi-item side-by-side / gallery picker)
- [ ] Add demo GIF to `README.md`
- [ ] Create Docker image to run as a rootless container
