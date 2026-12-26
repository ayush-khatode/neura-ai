# NEURA — Build Progress

**Tagline:** Teach Once. Automate Forever.  
**Last Updated:** 2026-12-26  
**Status:** Days 1–7, Skydive Parity & macOS Privacy Mode complete and tested

## What's Been Built

### Day 1 — Desktop Shell, Web Demo & Foundation
- Set up the hardened Electron shell (`desktop/main.ts`, `desktop/preload.ts`, `desktop/core/ipc.ts`) with `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, Zod-validated IPC, OS keychain `safeStorage` for secrets, and global shortcuts (`⌘⇧Space`, `⌘⇧⎋` / `ESC×2`).
- Built both the main Dashboard (`1320×840`) and the resizable always-on-top Floating Companion HUD (`420×680`), plus the four operational modes (**Dry-Run**, **Guide**, **Background**, **Drive**).
- Kept the Day 1 hosted sales workspace (`src/`, `convex/workflows.ts`) and its Convex persistence working untouched.

### Day 2 — Screen Vision, Voice & Native Desktop Control
- Wired live `<video>` screen sharing (`desktop/ui/liveScreen.ts` — kept in memory only, never written to disk) and one-click **Analyze My Screen** using Gemini Vision (`gemini-3.5-flash-lite` with automatic `503`/`429` failover to `gemini-flash-lite-latest` → `gemini-3.1-flash-lite`), local Ollama Vision, or Local Inspector (`desktop/core/screenAnalyzer.ts`, `convex/vision.ts`).
- Connected push-to-talk voice commands through AssemblyAI (`server/assemblyai.ts`, `convex/voice.ts`, `desktop/core/voiceRouter.ts`) with an animated waveform, intent routing, and spoken replies via Web Speech API.
- Built the structured action planner (`desktop/core/planner.ts`), compiled Swift Accessibility helper (`desktop/mac/WindowDriver.swift` → `desktop/mac/neura-window`), and optional loopback-only (`127.0.0.1`) Python action server (`runtime/local_engine.py`).

### Day 3 — Playwright Browser Automation & Hybrid Routing
- Added multi-tab Playwright browser control (`desktop/browser/index.ts`, `network.ts`, `catalog.ts`) with SSRF-checked HTTPS navigation, sensitive-field blocking on form fill, structured extraction, and the local Switchboard demo catalog.
- Added the Hybrid Execution Router (`desktop/core/hybridEngine.ts`) to pick DOM-first Playwright when available and fall back cleanly to native macOS Accessibility, Python desktop runtime, disposable folder organizer, or Vision-Only mode.

### Day 4 — 6-Agent Orchestrator
- Split reasoning into six focused agents in `desktop/core/orchestrator.ts` (**Memory**, **Vision**, **Planner**, **Browser**, **Desktop**, **Verification**) with step limits, retry caps, dynamic replanning when UI shifts, approval gates, and instant cancellation.

### Day 5 — Teach Once, Automate Forever
- Built live recording for both Playwright browser flows and passive native macOS workflows (`desktop/browser/index.ts`, `desktop/core/desktopTeachWatcher.ts`, `desktop/core/workflowEngine.ts`). Passwords, OTPs, banking/login URLs, Terminal, and password managers are skipped automatically.
- Added automatic variable extraction (`{{query}}`, `{{searchQuery}}`, `{{limit}}`), parameterized zero-interpolation AppleScript helpers for Brave/Chrome/Safari/Notes (`desktop/core/macBrowserSearch.ts`), voice replay from the Dashboard, and a 20-second guided Switchboard demo banner.
- Added one-sentence **Prompt → Workflow** generation (`desktop/core/workflowGenerator.ts`), persistent **Version History & 1-Click Rollback** (`desktop/core/workflowVersions.ts`), auto-saving on compile, and restart persistence tests (`desktop/core/e2e-teach-persistence.test.ts`).

### Day 6 — Convex PrivateSync, Marketplace & Workflow Studio
- Connected the live Convex backend (`https://hip-ibis-577.ap-southeast-2.convex.cloud`) via `desktop/core/convexClient.ts` and `desktop/core/privateSync.ts`:
  - **Private Cloud Backup:** Local-only by default, SHA-256 diff preview before transfer, secret blocking, and restored memories start unapproved.
  - **Community Marketplace:** Publish confirmation modal, real download counters, 1–5 star ratings, and mandatory inspect-before-import checks.
- Polished the Visual Workflow Studio (`desktop/ui/components/WorkflowCanvas.tsx`) with step reordering, workflow duplication, interactive **Dry-Run Step-Through Preview**, inline **Approve & Continue** replay banners, **Applied Memory** chips on plans, and interval/daily **Automate Forever** scheduling (`desktop/core/scheduler.ts`).

### Day 7 & Polish — Skydive Parity, Porcelain UI & macOS Privacy Mode
- **Native CoreGraphics & Vision Drive:** Extended `desktop/mac/WindowDriver.swift` with real mouse clicks, Unicode typing, shortcuts, and scrolling, paired with the iterative **Vision Drive** operator (`desktop/core/visionOperator.ts`) and click-through macOS **Screen Spotlight** (`desktop/core/spotlight.ts`).
- **Porcelain Studio UI & Landing Page:** Redesigned the desktop UI and public landing page (`landing.html`, `src/Landing.tsx`) with `Plus Jakarta Sans` + `Inter` + `JetBrains Mono`, glass `AiOrb`, Raycast-style `⌘K` Command Palette (`desktop/ui/components/CommandPalette.tsx`), Menu Bar Tray, and `React.lazy` code-splitting (0 Vite chunk warnings).
- **Privacy Mode & Native Clean Share:** Compiled `desktop/mac/CleanShare.swift` (`neura-clean-share`) using Apple's `ScreenCaptureKit` + 30 FPS GPU `AVSampleBufferDisplayLayer` to render a shareable **`NEURA — Clean Share`** window excluding NEURA's PIDs and itself, plus all-window `setContentProtection`, opacity controls, notification muting, and configurable `⌘⇧P` / `⌘⇧H` / `⌘⇧S` shortcuts (`desktop/core/privacyMode.ts`, `desktop/ui/components/PrivacySettingsPanel.tsx`).
- **Extras & Reliability:** Opt-in `"Hey NEURA"` wake-word (`desktop/core/wakeWord.ts`), perceptual-diff Live Vision Watch (`desktop/core/liveVisionWatcher.ts`), Direct Connectors Hub (`desktop/core/connectors.ts`), PBKDF2 multi-device pairing (`desktop/core/workspaceAuth.ts`), local Ollama discovery (`desktop/core/ollamaDiscovery.ts`), persistent secret-scrubbed Audit Log & Circuit Breakers (`desktop/core/auditLog.ts`, `desktop/core/resilience.ts`), opt-in scrubbed Sentry telemetry (`desktop/core/telemetry.ts`), `electron-builder.yml`, `.github/workflows/ci-release.yml`, `DEMO_SCRIPT.md`, and `scripts/verify-release.mjs`.

## Code Highlights (Real Source Screenshots)

### 1. Native macOS ScreenCaptureKit — Clean Share Exclusion Filter (`desktop/mac/CleanShare.swift`)
Builds the `SCContentFilter` exclusion list from NEURA's running PIDs, bundle IDs, and the Clean Share window itself so there is never an infinite mirror.

![Native macOS Clean Share Exclusion Filter Code](./docs/screenshots/code/clean-share-swift.png)

### 2. Autonomous Vision Computer Operator (`desktop/core/visionOperator.ts`)
Runs a bounded, cancellable Observe → Decide → Safety Gate → Act → Verify loop across desktop apps.

![Autonomous Vision Computer Operator Code](./docs/screenshots/code/vision-operator-ts.png)

### 3. Safe Passive Teach-Mode Watcher (`desktop/core/desktopTeachWatcher.ts`)
Blocks login, banking, OAuth, password, and OTP URLs before passive desktop recording ever touches them.

![Safe Passive Teach-Mode Watcher Code](./docs/screenshots/code/teach-watcher-ts.png)

### 4. Convex Real-Time Backend & Session Isolation (`convex/neura.ts`)
Uses SHA-256 session tokens, bounded `.take(100)` queries, and strict schema validation before storing workflows.

![Convex Real-Time Backend Code](./docs/screenshots/code/convex-backend-ts.png)

### 5. Opt-In Sentry Telemetry & Recursive Secret Scrubber (`desktop/core/telemetry.ts`)
Strips API keys, Convex deploy keys, emails, home paths, and base64 screenshots/audio before sending any optional error envelope.

![Opt-In Sentry Secret Scrubber Code](./docs/screenshots/code/privacy-telemetry-ts.png)

## Latest Verification Run

- `npm run build` (`tsc --noEmit && vite build`): **Passed** (`dist/index.html` + `dist/landing.html`, 0 errors)
- `npm run build:desktop` (`build:mac` + `build:desktop:main` + `build:desktop:ui`): **Passed** (`neura-window` + `neura-clean-share`, 0 Swift/Vite/TS warnings)
- `npm test` (`vitest run`): **41/41 test files, 270/270 tests passed**
- `npm run test:py` (`python3 -m unittest runtime/test_local_engine.py -v`): **7/7 tests passed**
- `npm run verify` (`node scripts/verify-release.mjs`): **8/8 release & secret-hygiene checks passed**
- Live Convex endpoint (`https://hip-ibis-577.ap-southeast-2.convex.cloud` → `neura:listMarketplace`): **HTTP 200**
- Live macOS host check: Screen sharing, Gemini Vision screen analysis, and Clean Share tested on macOS arm64.

## Commands

```sh
# Install dependencies
npm ci

# Build Swift helpers, Electron bundles, UI, and launch NEURA
npm run desktop

# Run all 41 TypeScript/Vitest/Chromium test suites (270 tests)
npm test

# Run the 7 Python loopback runtime tests
npm run test:py

# Run the 8-check pre-flight release verifier
npm run verify

# Optional: start the Python loopback runtime
npm run runtime:py

# Optional: run the hosted Sales Workspace web demo + Convex
npx convex dev   # terminal 1
npm run dev      # terminal 2
```

## Honest Limitations

- macOS **Screen Recording**, **Accessibility**, **Microphone**, and **Automation** permissions have to be toggled on manually in System Settings (with a quick restart of `npm run desktop` after enabling Screen Recording).
- Signed/notarized `.dmg` and Windows `.exe` installers are configured in `electron-builder.yml` but haven't been built/notarized in CI yet (`neura-window` and `neura-clean-share` are verified on macOS 14+ arm64).
- Multi-user OAuth accounts are deferred for now; Convex tables isolate workspace records with SHA-256 session tokens.
