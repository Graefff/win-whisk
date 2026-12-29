# win-whisk

A fast, 100% local **Sponge-style** media gallery cleaner for Windows, built with **Tauri v2 (Rust + WebView2)** and **React 19 + TypeScript**.

## Features
- **Tinder-style Swipe Triage:** Drag cards or use keyboard shortcuts (`←`/`A` Delete, `→`/`D` Keep, `Z`/`Ctrl+Z` Undo, `Space` Play/Pause video, `I` File info, `Esc` Back).
- **Safe Two-Step Deletion:** Swiping left stages items in a **Review Queue**; confirming moves them to the **Windows Recycle Bin** (`trash` crate).
- **Flexible Organization:** Clean **By Month** (with progress bars & resume), **By Folder**, or **Largest First**.
- **Move Month Media:** Move all active (`unreviewed`/`kept`) media from any month into a chosen destination folder while preserving filenames and file timestamps.
- **NAS / SMB Share Friendly:** Async non-blocking directory scans with UNC/network-share detection and sequential startup re-scanning.
- **Portable Mode:** Place a `.portable` marker file next to `win-whisk.exe` to store `win-whisk.db` and `cache\` in `.\data\` instead of `%LOCALAPPDATA%`.
- **In-App Auto-Updater:** Checks signed GitHub Releases (`latest.json`) and prompts to download & restart from the navbar.

## Screenshots

| Welcome | Dashboard & Watched Folders |
| --- | --- |
| ![Welcome screen](docs/screenshots/welcome.png) | ![Dashboard and watched folders](docs/screenshots/dashboard.png) |

| Swipe Triage Deck | File Details & Explorer Reveal |
| --- | --- |
| ![Swipe triage deck](docs/screenshots/swipe-deck.png) | ![Swipe deck with file details pane](docs/screenshots/file-details.png) |

## Installation

Download the latest release from the [Releases page](https://github.com/Graefff/win-whisk/releases/latest):

- **Installer (Recommended):** Download and run `win-whisk_<version>_x64-setup.exe`. Future updates are delivered automatically via the in-app updater.
- **Portable:** Download and extract `win-whisk-x64-portable.zip`, then run `win-whisk.exe`. The included `.portable` marker keeps your database and thumbnail cache in `.\data\`.

> **Note:** Because releases are not yet EV code-signed, Windows SmartScreen may show a warning on first launch. Click **More info → Run anyway** if you trust the build (SHA-256 checksums are included in `SHA256SUMS.txt` on every release).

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
- **Build Release (`win-whisk.exe` + NSIS installer):** `npm run tauri build`
- **CI & Security (`.github/workflows/ci.yml`):** Runs secret scanning (Gitleaks), npm/Cargo audits, lint, typecheck, `clippy`, and Rust tests on pushes to `main` and pull requests (docs-only changes are skipped).
- **Publishing a Release (`.github/workflows/release.yml`):** Trigger the **Release (Windows x64)** workflow manually from GitHub Actions (`patch` / `minor` / `major`), or run `npm run release` locally to bump, tag (`v*`), and push—CI builds, signs, packages the installer + portable zip + `latest.json`, and publishes the GitHub Release.

## License

This project is licensed under the [GNU General Public License v3.0](LICENSE).

