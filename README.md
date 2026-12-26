# NEURA

**Teach Once. Automate Forever.**

NEURA is an open-source desktop AI assistant for macOS inspired by Skydive AI, built for the [Build Break](https://buildbreak.sh) hackathon.

Most desktop "AI assistants" are just chatbots floating in a sidebar. NEURA actually sees what is on your screen, listens when you talk to it, clicks and types across apps with clear approval gates, and—most importantly—lets you demonstrate a repetitive task **once** so it can turn that demonstration into a reusable, parameterized workflow you can edit, schedule, or replay by voice.

![NEURA Desktop Dashboard](./docs/screenshots/dashboard.png)

## Why I Built It

I kept running into two annoyances with desktop AI tools:

1. **You have to re-prompt the same repetitive task every day.** Demonstrating a task once and letting the app extract variables (`{{query}}`, `{{limit}}`) into a visual workflow is way faster than writing brittle scripts or typing long prompts.
2. **Screen sharing breaks the moment you open your AI assistant.** When you are in a Zoom, Google Meet, or Discord call, your assistant covers the screen share. NEURA uses Apple's native `ScreenCaptureKit` to render a separate **Clean Share** window (`NEURA — Clean Share`) with NEURA filtered out, so you can keep using the assistant locally while everyone else sees a clean desktop.

## What Works Today

- **Teach Once, Automate Forever (`desktop/browser/`, `desktop/core/workflowEngine.ts`, `desktop/core/desktopTeachWatcher.ts`, `desktop/ui/components/WorkflowCanvas.tsx`)**
  Record a flow once in a live Playwright browser or passively across native macOS apps (`open_app`, `browser_tab`, `browser_search` — no keylogger, and password/banking pages are skipped). NEURA extracts reusable variables, lets you inspect or reorder steps in the visual **Workflow Studio**, dry-run them before touching anything live, roll back through version history, schedule them on an interval or daily time, or replay them by voice (*"Repeat Keyboard Research for wireless"*).
- **Native macOS Control & Vision Drive (`desktop/mac/WindowDriver.swift`, `desktop/core/visionOperator.ts`, `desktop/main.ts`)**
  A compiled Swift helper (`desktop/mac/neura-window`) drives clicks, typing, shortcuts, scrolling, and frontmost window checks natively via CoreGraphics and Accessibility. **Vision Drive** runs an Observe → Decide → Safety Gate → Act → Verify loop with a transparent click-through **Screen Spotlight** (`desktop/core/spotlight.ts`) showing where NEURA is about to click.
- **Privacy Mode & Native Clean Share (`desktop/mac/CleanShare.swift`, `desktop/core/privacyMode.ts`, `desktop/ui/components/PrivacySettingsPanel.tsx`)**
  Uses Apple's `ScreenCaptureKit` (`SCContentFilter` + 30 FPS GPU `AVSampleBufferDisplayLayer`) to render a filtered display window (`NEURA — Clean Share`) excluding NEURA's PIDs and itself (no infinite mirror). Includes best-effort `setContentProtection(true)` across assistant windows, adjustable HUD opacity, notification muting during presentations, and customizable `⌘⇧P` / `⌘⇧H` / `⌘⇧S` shortcuts.
- **Live Screen Vision (`desktop/core/screenAnalyzer.ts`, `desktop/ui/liveScreen.ts`)**
  Opt-in in-memory `<video>` screen sharing (never saved to disk) with one-click **Analyze My Screen**, perceptual-diff **Live Vision Watch** (skips unchanged frames), and structured screen observations via Gemini Vision (`gemini-3.5-flash-lite` with automatic `503`/`429` failover) or local Ollama Vision (`desktop/core/ollamaDiscovery.ts`).
- **Voice Commands & Opt-In Wake-Word (`server/assemblyai.ts`, `convex/voice.ts`, `desktop/core/voiceRouter.ts`, `desktop/core/wakeWord.ts`)**
  Push-to-talk audio transcription through AssemblyAI (`universal-3-6-pro`), smart intent routing, spoken responses with instant barge-in, and an off-by-default `"Hey NEURA"` listener.
- **Safety, Memory, Convex PrivateSync & Community Marketplace (`convex/neura.ts`, `desktop/core/memoryStore.ts`, `desktop/core/privateSync.ts`, `desktop/core/telemetry.ts`)**
  Four operational modes (**Dry-Run**, **Guide**, **Background**, **Drive**), global Emergency Stop (`ESC×2` or `⌘⇧⎋`), secret-blocking local memory, review-before-transfer Convex cloud backup, a Convex-backed Community Marketplace with 1–5 star ratings and inspect-before-import checks, a `⌘K` Command Palette, circuit breaker health diagnostics, and opt-in secret-scrubbed Sentry telemetry.
- **Hosted Sales Workspace Demo (`src/`, `convex/workflows.ts`)**
  The Day 1 web demo and public landing page (`landing.html`) remain intact alongside the desktop app.

## Screenshots

| Teach & Visual Workflow Studio (Dry-Run Preview) | Privacy Mode & Native macOS Clean Share |
| --- | --- |
| ![NEURA Workflow Studio](./docs/screenshots/workflow-studio.png) | ![NEURA Privacy Mode & Clean Share](./docs/screenshots/privacy-mode.png) |

| Screen Vision & Smart Diff Live Watch | Voice Console & Opt-In Wake-Word |
| --- | --- |
| ![NEURA Screen Vision](./docs/screenshots/screen-vision.png) | ![NEURA Voice Console](./docs/screenshots/voice-console.png) |

| Memory & Review-Before-Transfer Convex Backup | Community Marketplace (Inspect & 1–5 Star Rating) |
| --- | --- |
| ![NEURA Memory & Private Backup](./docs/screenshots/memory-backup.png) | ![NEURA Community Marketplace](./docs/screenshots/marketplace.png) |

| Activity Audit Log & Circuit Breaker Health | Raycast-Style `⌘K` Command Palette |
| --- | --- |
| ![NEURA Activity & System Health](./docs/screenshots/activity-health.png) | ![NEURA Command Palette](./docs/screenshots/command-palette.png) |

| Always-On-Top Floating Assistant HUD |
| :---: |
| ![NEURA Floating Overlay HUD](./docs/screenshots/floating-overlay.png) |

## Getting Started

### What You Need
- **Node.js 24+** and **npm**
- **macOS 14+** for the native Swift helpers (`neura-window` and `neura-clean-share`). The Playwright browser, Workflow Studio, folder driver, and UI also run cross-platform.
- **Python 3.9+** (optional, only if you want to run `runtime/local_engine.py`).

### Run the Desktop App

```sh
git clone https://github.com/ayush-khatode/neura-ai
cd neura-ai
npm ci
npm run desktop
```

That compiles the two Swift helpers (`desktop/mac/neura-window` and `desktop/mac/neura-clean-share`), builds the Electron main/preload bundles and React UI, and launches the app.

### Environment Variables (Optional)

Copy `.env.example` to `.env.local` (gitignored), or paste your keys inside **Settings** where Electron encrypts them in the macOS Keychain via `safeStorage`:

- `VITE_CONVEX_URL` / `CONVEX_DEPLOYMENT` — Connects live Convex PrivateSync backup, Marketplace, and server-side actions.
- `GEMINI_API_KEY` — Enables Gemini Vision and LLM action planning.
- `ASSEMBLYAI_API_KEY` — Enables push-to-talk speech-to-text.
- `SENTRY_DSN` — Optional, off by default; turns on secret-scrubbed error reporting.

If you leave all API keys blank, NEURA still works locally using the Switchboard sandbox browser, Workflow Studio, Teach & Replay, local memory, and Local Inspector.

### Run the Hosted Web Demo + Convex (Optional)

```sh
npx convex dev   # Terminal 1
npm run dev      # Terminal 2
```

### Packaging Targets

```sh
npm run package:mac   # macOS .dmg / .zip via electron-builder.yml
npm run package:win   # Windows NSIS / portable via electron-builder.yml
```

*Note: `electron-builder.yml` is set up for macOS and Windows, and the desktop bundle plus Swift helpers have been built and verified locally on macOS arm64. Signed/notarized `.dmg` and Windows `.exe` builds have not been run in CI yet.*

## Tests & Checks

```sh
npm run build           # TypeScript check + web & landing page build
npm run build:desktop   # macOS Swift helpers + Electron main/preload + Desktop UI
npm test                # 41 Vitest suites (270 tests)
npm run test:py         # 7 Python loopback runtime tests
npm run verify          # 8-point release & secret-hygiene pre-flight check
```

## Using Clean Share in Meetings (macOS)

```mermaid
flowchart LR
  Desktop["Your Mac Desktop"] --> Local["Local Display (NEURA stays visible & interactive)"]
  Desktop --> SCK["ScreenCaptureKit (excludes NEURA PIDs & Clean Share window)"]
  SCK --> CleanWin["Shareable Window: NEURA — Clean Share (30 FPS GPU)"]
  CleanWin --> Meet["Google Meet / Zoom / Discord / Teams / OBS"]
```

1. Open **Settings → Privacy Mode & Clean Share** (or press **`⌘⇧S`**).
2. Grant **Screen Recording** permission in macOS System Settings if prompted, then restart the app.
3. Pick the display you want to present and click **Start Clean Share**. A separate window named **`NEURA — Clean Share`** opens.
4. In Google Meet, Zoom, Discord, Teams, or OBS, choose **Share Window** (not *Entire Screen*) and pick **`NEURA — Clean Share`**.

### Privacy Shortcuts
- **`⌘⇧P`** — Toggle Privacy Mode (`setContentProtection` across assistant windows)
- **`⌘⇧H`** — Instantly hide or bring back all NEURA windows
- **`⌘⇧S`** — Start or stop Clean Share

### Honest macOS Notes
- On macOS 14/15+, `setContentProtection(true)` (`NSWindowSharingNone`) is best-effort only: modern ScreenCaptureKit entire-screen sharing in Chrome, Zoom, or OBS can ignore it. Use **Clean Share** (window share) or **`⌘⇧H`** when you need reliable privacy.
- If Screen Recording is revoked, a monitor disconnects, or filtering cannot be verified, `neura-clean-share` pauses and shows a neutral placeholder instead of leaking an unfiltered screen.
- Clean Share's compiled Swift binary, display enumeration, and filter pipeline are tested locally on macOS arm64; live testing across every third-party meeting app (Meet, Zoom, Teams, Discord, OBS) should be verified on your own accounts.

## Known Limitations

- macOS **Screen Recording**, **Accessibility**, **Microphone**, and **Automation** permissions must be granted manually in System Settings (and Electron restarted after granting Screen Recording).
- Signed/notarized `.dmg` installers and native Windows/Linux runs have not been verified on physical Windows/Linux machines yet.
- Multi-user OAuth login is not wired yet; Convex data isolation currently uses SHA-256 session tokens and local PBKDF2 pairing codes.

## Links & Docs

- **GitHub Repo:** https://github.com/ayush-khatode/neura-ai
- **Author:** https://github.com/ayush-khatode
- [BUILDBREAK.md](./BUILDBREAK.md) — Which Build Break partners NEURA uses and where
- [hackathon.md](./hackathon.md) — Chronological Build Break build log
- [ARCHITECTURE.md](./ARCHITECTURE.md) — System design, module map, and security boundaries
- [PROGRESS.md](./PROGRESS.md) — Day-by-day progress log with code screenshots
- [DEMO_SCRIPT.md](./DEMO_SCRIPT.md) — 3-minute live demo walkthrough
- [CONTRIBUTING.md](./CONTRIBUTING.md) — Local dev setup and PR checklist
- [SECURITY.md](./SECURITY.md) — Security model and reporting
- [LICENSE](./LICENSE) — MIT License
