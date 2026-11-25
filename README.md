# win-defenestrate

A fast, 100% local **Sponge-style** media gallery cleaner for Windows, built with **Tauri v2 (Rust + WebView2)** and **React 19 + TypeScript**.

## Features
- **Tinder-style Swipe Triage:** Drag cards or use keyboard shortcuts (`←`/`A` Defenestrate, `→`/`D` Keep, `Z`/`Ctrl+Z` Undo, `Space` Play/Pause video, `I` File info, `Esc` Back).
- **Safe Two-Step Deletion:** Swiping left stages items in a **Review Queue**; confirming moves them to the **Windows Recycle Bin** (`trash` crate).
- **Flexible Organization:** Clean **By Month** (with progress bars & resume), **By Folder**, or **Largest First**.
- **Move Month Media:** Move all active (`unreviewed`/`kept`) media from any month into a chosen destination folder while preserving filenames and file timestamps.
- **NAS / SMB Share Friendly:** Async non-blocking directory scans with UNC/network-share detection and sequential startup re-scanning.
- **Portable Mode:** Place a `.portable` marker file next to `win-defenestrate.exe` to store `win-defenestrate.db` and `cache\` in `.\data\` instead of `%LOCALAPPDATA%`.
- **In-App Auto-Updater:** Checks signed GitHub Releases (`latest.json`) and prompts to download & restart from the navbar.

## Tech Stack
- **Frontend:** React 19, TypeScript (`strict: true`), Vite, Tailwind CSS, Framer Motion, Lucide React
- **Backend:** Rust, Tauri v2, `rusqlite` (bundled SQLite WAL), `jwalk`, `kamadak-exif`, `jiff`, `image`, `trash`, `thiserror`

## Development & Release
```powershell
npm install
npm run lint
npx tsc --noEmit
npm run tauri dev
```
- **Build Release (`win-defenestrate.exe` + NSIS installer):** `npm run tauri build`
- **Automated SemVer Releases:** Commits pushed to `main` using Conventional Commits (`feat!:`, `feat:`, `fix:`) are automatically audited, tested, version-bumped, tagged, built, and published via `.github/workflows/ci-cd.yml`.
