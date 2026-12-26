# NEURA — Open-Source Desktop AI Agent

**Teach Once. Automate Forever.**

NEURA is an open-source, screen-aware desktop AI computer operator inspired by Skydive AI, built for the **Build Break** hackathon. Instead of only answering chat questions, NEURA sees your screen, listens to voice commands, plans and executes scoped desktop and browser actions with human-in-the-loop safety gates, learns repetitive tasks by watching you demonstrate them once, and syncs approved backups and community workflows through **Convex**.

![NEURA Desktop Dashboard](./docs/screenshots/dashboard.png)

## Key Capabilities

- **Skydive-Parity Native macOS Control & Autonomous Vision Computer Operator (`desktop/mac/WindowDriver.swift`, `desktop/core/visionOperator.ts`, `desktop/main.ts`)**: Compiled Swift CoreGraphics binary (`desktop/mac/neura-window`) executes real mouse clicks/double-clicks, Unicode typing, keyboard shortcuts, scrolling, and frontmost app/display sensing natively on macOS (zero Python `pyautogui` dependency required). The **Vision Drive** operator runs an iterative **Observe → Gemini Vision Decide → Safety Gate → Native Act → Verify** loop on any visible desktop app with normalized `0..1000` coordinate scaling, approval gates on risky actions, and `⌘⇧⎋` / `ESC×2` Emergency Stop.
- **Teach Once, Automate Forever + Scheduled Automations (`desktop/browser/index.ts`, `desktop/core/workflowEngine.ts`, `desktop/core/scheduler.ts`, `desktop/ui/components/WorkflowCanvas.tsx`)**: Record a task once in a live Playwright browser session or native macOS desktop flow (`open_app`, `browser_tab`, `browser_search`), let NEURA deduplicate input and auto-detect reusable variables (`{{query}}`, `{{searchQuery}}`, `{{limit}}`), edit/reorder/duplicate steps in the interactive visual **Workflow Studio**, step through a live **Dry-Run Preview**, schedule workflows to run automatically on intervals or daily times (auto-paused on Emergency Stop), export/import validated JSON, and replay via UI or voice (*"Repeat Keyboard Research for wireless"*) with minor UI drift recovery.
- **Privacy Mode & Native macOS Clean Share (`desktop/mac/CleanShare.swift`, `desktop/mac/cleanShare.ts`, `desktop/core/privacyMode.ts`, `desktop/ui/components/PrivacySettingsPanel.tsx`)**: Keep NEURA open, interactive, and visible on your Mac while presenting a filtered desktop via Apple's documented `ScreenCaptureKit` (`SCShareableContent` + `SCContentFilter` + 30 FPS GPU `AVSampleBufferDisplayLayer`) rendered inside a shareable **`NEURA — Clean Share`** window (`sharingType = .readOnly`) that excludes NEURA's running PIDs and itself to prevent infinite mirror effects. Includes best-effort `BrowserWindow.setContentProtection(true)` across all assistant windows, 6 honest status states, adjustable overlay opacity, presentation notification suppression, and configurable global shortcuts (`⌘⇧P`, `⌘⇧H`, `⌘⇧S`) with conflict detection.
- **Editorial Light Desktop UI, macOS Menu Bar Tray & Floating Companion HUD (`desktop/main.ts`, `desktop/ui/`)**: Porcelain Studio light workspace (`Plus Jakarta Sans` + `Inter` + `JetBrains Mono`) with Freefall-style Operational Modes (**Dry-Run**, **Guide**, **Background**, **Drive** with hands-free safe actions), native macOS Menu Bar **Tray** (`NEURA`), always-on-top resizable **Floating Companion HUD** (`420×680` with 6-state Privacy Shield, live frontmost app badge, one-click **See Screen**, **Teach** toggle, live plan progress, push-to-talk voice + TTS toggle), `⌘K` Command Palette, and global Emergency Stop (`⌘⇧⎋` / `ESC×2`).
- **Live Screen Video & Gemini Vision (`desktop/core/screenAnalyzer.ts`, `desktop/ui/liveScreen.ts`, `desktop/ui/components/ScreenView.tsx`)**: Real-time opt-in `<video>` live screen streaming (in-memory only, never persisted to disk) with one-click **Analyze My Screen**, optional auto-analysis, and structured observations (`visibleApps`, detected controls with confidence & coordinates, detected errors, clickable suggested actions) powered by Gemini Vision (`gemini-3.5-flash-lite` with automatic `503`/`429` failover to `gemini-flash-lite-latest` → `gemini-3.1-flash-lite`), local Ollama Vision, or offline Local Inspector.
- **Voice Commands & Spoken Replies (`src/record.ts`, `server/assemblyai.ts`, `convex/voice.ts`, `desktop/core/voiceRouter.ts`)**: Push-to-talk microphone capture from both the Dashboard **Speak** button and Voice Console with AssemblyAI transcription (direct or Convex fallback), animated waveform, smart intent routing (screen Q&A, app/tab/search actions, workflow replay), and Web Speech API spoken responses with instant interrupt/mute controls.
- **6-Agent Autonomous Orchestrator & Hybrid Execution Engine (`desktop/core/orchestrator.ts`, `desktop/core/hybridEngine.ts`, `desktop/core/planner.ts`)**: Specialized **MemoryAgent**, **VisionAgent**, **PlannerAgent**, **BrowserAgent**, **DesktopAgent**, and **VerificationAgent** routing dynamically across:
  - Disposable **Playwright** Chromium browser with multi-tab management, SSRF-checked public HTTPS routing, DOM control indexing, form filling, extraction, and built-in Switchboard catalog demo.
  - Native **macOS** app launching (`Brave Browser`, `Google Chrome`, `Safari`, `Notes`, `TextEdit`, `Calculator`, `Finder`, `VS Code`, `Spotify`, `Calendar`, `Preview`), parameterized AppleScript tab switching & safe site search, and compiled Swift Accessibility + ScreenCaptureKit helper (`desktop/mac/WindowDriver.swift`).
  - Verified non-overwriting disposable folder organizer (`desktop/core/folder.ts`).
  - Optional loopback-only (`127.0.0.1`) token-authenticated Python action runtime (`runtime/local_engine.py`).
- **Persistent Memory, Review-Before-Transfer Convex Backup & Community Marketplace (`desktop/core/memoryStore.ts`, `desktop/core/privateSync.ts`, `desktop/core/convexClient.ts`, `convex/neura.ts`)**: Secret-filtered local memory with visible **Applied Memory** attribution in execution plans, explicit review-before-transfer **Private Cloud Backup** to Convex (off by default in Local-Only mode; restored memories start unapproved), and a live Convex-backed **Community Workflow Marketplace** with publish confirmation, 1–5 star ratings, real download counts, and mandatory inspect-before-import security checks.
- **Opt-In Sentry Error Telemetry (`desktop/core/telemetry.ts`)**: Off by default until `SENTRY_DSN` is set; recursively scrubs API keys, Convex deploy keys, emails, home paths, base64 screenshots, audio clips, and transcripts before sending envelopes.
- **Preserved Hosted Sales Demo (`src/`, `convex/workflows.ts`)**: Original 6-step sales report teaching web workspace remains intact and tested.

## Real Application Screenshots

| Teach & Visual Workflow Studio (Dry-Run Preview) | Memory & Review-Before-Transfer Convex Backup |
| --- | --- |
| ![NEURA Workflow Studio](./docs/screenshots/workflow-studio.png) | ![NEURA Memory & Private Backup](./docs/screenshots/memory-backup.png) |

| Community Marketplace (Inspect & 1–5 Star Rating) | Always-On-Top Floating Assistant HUD |
| --- | --- |
| ![NEURA Community Marketplace](./docs/screenshots/marketplace.png) | ![NEURA Floating Overlay HUD](./docs/screenshots/floating-overlay.png) |

## Quick Start

### Prerequisites
- **Node.js 24+** and **npm**
- **macOS 14+** (for native Swift Accessibility/ScreenCaptureKit helper and macOS app/browser tab automation; Playwright browser, folder, workflow studio, and UI features work cross-platform)
- **Python 3.9+** (optional, for `runtime/local_engine.py`)

### 1. Install & Launch the NEURA Desktop App (Electron)

```sh
npm ci
npm run desktop
```

This compiles the macOS Swift helper (`desktop/mac/neura-window`), bundles Electron main & preload (`dist-desktop/main.cjs`, `dist-desktop/preload.cjs`), builds the React UI (`dist-desktop/ui/`), and launches Electron.

### 2. Configure API Keys & Convex (Optional)

Copy `.env.example` to `.env.local` (gitignored) or configure keys encrypted locally via Electron `safeStorage` inside **Settings**:

- `VITE_CONVEX_URL` / `CONVEX_DEPLOYMENT` — connects live Convex PrivateSync backup, community marketplace, and server-side voice/vision actions.
- `GEMINI_API_KEY` — enables Gemini Vision (`gemini-3.5-flash-lite` with automatic fallback) and LLM planning.
- `ASSEMBLYAI_API_KEY` — enables push-to-talk speech-to-text transcription.
- `SENTRY_DSN` — optional, off by default; enables scrubbed error telemetry.

Without any external API key, NEURA runs in **Direct / Local Inspector** mode against the built-in Switchboard browser demo, practice folders, visual Workflow Studio, Teach & Replay engine, and local memory.

### 3. Optional: Run the Hosted Sales Web Workspace + Convex

```sh
npx convex dev   # Terminal 1
npm run dev      # Terminal 2
```

### 4. Desktop Packaging Configuration (`electron-builder.yml`)

```sh
npm run package:mac   # macOS .dmg & .zip configuration (arm64 / x64)
npm run package:win   # Windows NSIS & portable configuration (x64)
```

> **Honest Platform Note:** `electron-builder.yml` configures both macOS and Windows targets, and the Electron bundle + macOS Swift helper have been built and verified on macOS arm64. Signed/notarized `.dmg` and Windows `.exe` installers have not been built or verified in CI yet.

## Verification & Testing

```sh
# Type-check and build the web workspace
npm run build

# Build the macOS Swift helper, Electron bundles, and Desktop UI
npm run build:desktop

# Run all 41 Vitest unit, native Swift Clean Share, Privacy Mode, Ollama Discovery, Convex, Vision Operator, Scheduler, Chromium Teach/Replay, Telemetry, and UI smoke suites (270 tests)
npm test

# Run automated release & Build Break pre-flight verification (8 checks)
npm run verify

# Run the 7 Python loopback local runtime tests
npm run test:py
```

## 3-Minute Build Break Demo Script

1. **Voice & Screen Awareness (0:00–0:50)**: Launch `npm run desktop`. Click **Speak** and say *"What is on my screen?"* or *"Open Brave, go to GitHub, and search for convex"*. Show Gemini Vision returning structured elements, the **Live Execution Panel** stepping through Observe → Plan → Act → Verify with **Applied Memory** attribution, and the **Floating Overlay HUD** + `ESC×2` Emergency Stop.
2. **Teach Once, Automate Forever (0:50–2:10)**: Open **Teach & Studio**, click **Launch Switchboard & Start Teaching** (or **Start Recording**), demonstrate filtering keyboards once, and click **Stop & Compile**. Show the auto-detected `{{query}}` / `{{limit}}` variables on the visual node canvas, preview them with **Dry-Run Preview**, then return to Dashboard and say *"Repeat Keyboard Research for wireless"* to replay hands-free with a brand-new input.
3. **PrivateSync Backup & Community Marketplace (2:10–3:00)**: Open **Memory** to show automatic secret blocking (rejecting an API key string) and the review-before-transfer **Private Cloud Backup (Convex)** flow. Open **Marketplace** to show **Publish to Community**, 1–5 star ratings, and the mandatory **Inspect & Approve** permissions drawer before importing any workflow.

## Privacy Mode & Clean Share (macOS)

NEURA includes **Privacy Mode** and native **Clean Share** so you can keep NEURA visible and interactive on your Mac while sharing a clean desktop in meetings:

```mermaid
flowchart LR
  Desktop["Your Mac Desktop"] --> Local["Local Display (NEURA Visible & Interactive)"]
  Desktop --> SCK["ScreenCaptureKit (SCContentFilter excludes NEURA PIDs & Clean Share window)"]
  SCK --> CleanWin["Shareable Window: NEURA — Clean Share (30 FPS GPU)"]
  CleanWin --> Meet["Google Meet / Zoom / Discord / Teams / OBS (Window Share)"]
```

### How to Use Clean Share in Meetings
1. Open **Settings → Privacy Mode & Clean Share** (or press **`⌘⇧S`** / click **Clean Share** in the Floating HUD or Menu Bar Tray).
2. Grant **Screen Recording** permission if prompted (click **Open macOS Screen Recording Settings** in Privacy Settings).
3. Select the display you want to present and click **Start Clean Share** — NEURA opens a separate native window titled **`NEURA — Clean Share`**.
4. In **Google Meet, Zoom, Discord, Microsoft Teams, or OBS Studio**, choose **Share Window** (not Entire Screen) and pick **`NEURA — Clean Share`**.
5. Continue interacting with NEURA's Floating HUD, voice assistant, or shortcuts locally while viewers receive the filtered display.

### Configurable Global Privacy Shortcuts
- **`⌘⇧P`** (`CommandOrControl+Shift+P`): Toggle Privacy Mode (`setContentProtection` across all assistant windows).
- **`⌘⇧H`** (`CommandOrControl+Shift+H`): Instantly hide or restore all NEURA assistant windows.
- **`⌘⇧S`** (`CommandOrControl+Shift+S`): Start or stop Clean Share.
- All three shortcuts can be customized in **Settings → Privacy Mode** with live conflict detection.

### Honest macOS Limitations & Supported Sharing Modes
- **Entire-Screen Sharing on macOS 14/15+:** `BrowserWindow.setContentProtection(true)` (`NSWindowSharingNone`) is applied as best-effort protection across all assistant windows, but modern ScreenCaptureKit-based entire-screen sharing in Chrome/Meet/Zoom/OBS may ignore `NSWindowSharingNone`. Use **Clean Share** (Window Share → `NEURA — Clean Share`) or **`⌘⇧H`** instant hide for reliable presentation privacy.
- **Zero Unfiltered Fallback:** If Screen Recording permission is denied/revoked, a display disconnects, the Mac sleeps, or `SCContentFilter` verification fails, `neura-clean-share` pauses output and displays a neutral placeholder instead of exposing an unfiltered desktop.
- **Third-Party App Verification Note:** Automated tests verify the compiled `neura-clean-share` binary, display discovery, process lifecycle, Privacy Mode state machine, and UI controls on macOS arm64. Live meeting tests with Google Meet, Zoom, Microsoft Teams, Discord, and OBS Studio require manual verification by the user on their own meeting accounts.

## Known Limitations

- macOS **Screen Recording**, **Accessibility**, **Microphone**, and **Automation** permissions must be granted manually in macOS System Settings for native window inspection and AppleScript browser/Notes control.
- Signed/notarized `.dmg` installers and Windows/Linux native Accessibility helpers are not verified yet (`desktop/mac/neura-window` targets macOS 14+).
- Multi-user OAuth accounts (e.g., `@convex-dev/auth` / WorkOS) are deferred; current Convex records use SHA-256 session-token isolation.

## Documentation & License

- **Repository:** https://github.com/ayush-khatode/neura-ai
- **Author:** https://github.com/ayush-khatode
- [BUILDBREAK.md](./BUILDBREAK.md) — Build Break partner & sponsor integration breakdown
- [hackathon.md](./hackathon.md) — Build Break evidence-based build log
- [ARCHITECTURE.md](./ARCHITECTURE.md) — System design, hybrid routing, and security boundaries
- [PROGRESS.md](./PROGRESS.md) — Day-by-day implementation checklist, verification results, and startup commands
- [DEMO_SCRIPT.md](./DEMO_SCRIPT.md) — Timed 3-minute Build Break live demonstration script
- [CONTRIBUTING.md](./CONTRIBUTING.md) — Local development and pull request guidelines
- [SECURITY.md](./SECURITY.md) — Security model and vulnerability reporting
- [LICENSE](./LICENSE) — MIT License
