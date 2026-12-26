# NEURA — Development Progress

**Tagline:** Teach Once. Automate Forever.  
**Last Updated:** 2026-12-23  
**Status:** Days 1–7 Complete & Verified

## Completed & Verified (Days 1–7)

### Day 1 — Foundation, Desktop Shell & Editorial Light UI
- **Electron Main Process (`desktop/main.ts`, `desktop/preload.ts`, `desktop/core/ipc.ts`)**: Hardened `BrowserWindow` (`contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, `webSecurity: true`), Dashboard (`1320×840`) + Floating Overlay HUD (`420×680`), global shortcuts (`⌘⇧Space`, `⌘⇧⎋` / `ESC×2`), `safeStorage`-encrypted secrets + `.env.local` auto-discovery, and Zod-validated IPC.
- **Warm-Alabaster Editorial Light Interface (`desktop/ui/`)**: `VT323` display headings, `Source Serif 4` copy, `JetBrains Mono` controls/logs, Freefall-style Operational Modes (`Dry-Run`, `Guide`, `Background`, `Drive` with hands-free safe actions), animated AI Orb, and Live Execution Panel.
- **Preserved Hosted Sales Demo (`src/`, `convex/workflows.ts`)**: Original 6-step sales workspace, Convex persistence, and AssemblyAI voice test remain intact.

### Day 2 — Screen Vision, Live Video, Voice Commands & Desktop Control
- **Live Screen Video & Gemini Vision (`desktop/ui/liveScreen.ts`, `desktop/core/screenAnalyzer.ts`, `convex/vision.ts`)**: Opt-in real-time `<video>` live screen streaming (in-memory only), one-click **Analyze My Screen**, and structured observations via `gemini-3.5-flash-lite` (with automatic `503`/`429` failover to `gemini-flash-lite-latest` → `gemini-3.1-flash-lite`), local Ollama Vision, or Local Inspector.
- **Voice Assistant (`src/record.ts`, `server/assemblyai.ts`, `convex/voice.ts`, `desktop/core/voiceRouter.ts`)**: Push-to-talk **Speak** button on Dashboard + Voice Console, AssemblyAI transcription (direct or Convex fallback), animated waveform, smart intent router, and Web Speech API spoken responses.
- **Action Planner & Local Desktop Runtime (`desktop/core/planner.ts`, `runtime/local_engine.py`, `desktop/core/localRuntimeClient.ts`, `desktop/mac/WindowDriver.swift`)**: Structured action planner with safe arithmetic, approved macOS app launching, compiled Swift Accessibility helper (`desktop/mac/neura-window`), and loopback-only (`127.0.0.1`) token-authenticated Python runtime.

### Day 3 — Intelligent Playwright Browser Automation & Hybrid Engine
- **Playwright Driver (`desktop/browser/index.ts`, `desktop/browser/network.ts`, `desktop/browser/catalog.ts`)**: Multi-tab `openTab` / `listTabs` / `switchTab`, SSRF-checked & IP-pinned public HTTPS routing, sensitive-field-blocking `fillForm`, structured `extractPage`, and Switchboard demo catalog.
- **Hybrid Execution Router (`desktop/core/hybridEngine.ts`)**: Automatically selects DOM-first Playwright, macOS Accessibility (`mac-ax`), Python desktop runtime (`python-desktop`), disposable Folder driver, or Vision-Only mode.

### Day 4 — Autonomous 6-Agent Orchestrator
- **Multi-Agent Orchestrator (`desktop/core/orchestrator.ts`)**: 6 specialized agents (**MemoryAgent**, **VisionAgent**, **PlannerAgent**, **BrowserAgent**, **DesktopAgent**, **VerificationAgent**) with controlled retries, dynamic replanning on UI drift, step caps, approval gates, and cancellation.

### Day 5 — Teach Once, Automate Forever (Browser + Native Desktop)
- **Live Browser & Desktop Recording (`desktop/browser/index.ts`, `desktop/main.ts`, `desktop/core/workflowEngine.ts`)**: Opt-in recording of Playwright browser interactions (excluding passwords/OTPs) and native macOS desktop flows (`open_app`, `browser_tab`, `browser_search`) with automatic variable detection (`{{query}}`, `{{searchQuery}}`, `{{limit}}`) and UI drift recovery on replay.
- **Native macOS In-App Actions (`desktop/core/macBrowserSearch.ts`, `desktop/main.ts`)**: Zero-interpolation parameterized AppleScripts for Brave/Chrome/Safari tab switching, safe site search, and writing screen summaries into Notes/TextEdit.
- **Direct Voice Replay & Guided Teach Banner (`desktop/ui/App.tsx`, `desktop/ui/components/WorkflowCanvas.tsx`)**: Replay saved workflows via Dashboard voice commands (*"Repeat Keyboard Research for wireless"*) plus a 20-second Guided Teach Demo Banner.

### Day 6 — Live Convex Cloud Sync, Real Marketplace & Workflow Studio Polish
- **Live Convex Cloud Bridge (`desktop/core/convexClient.ts`, `desktop/core/privateSync.ts`, `desktop/main.ts`)**: Connected `https://hip-ibis-577.ap-southeast-2.convex.cloud` for explicit review-before-transfer **Private Cloud Backup** (SHA-256 drift checks, secret blocking, restored memories start unapproved), live **Community Marketplace** publish/import/1–5 star ratings/downloads, and opt-in workflow run logging.
- **Workflow Studio Polish & Memory Attribution (`desktop/ui/components/WorkflowCanvas.tsx`, `desktop/ui/components/ExecutionPanel.tsx`, `desktop/ui/components/MemoryDashboard.tsx`, `desktop/ui/components/MarketplaceView.tsx`)**: Added **Duplicate Workflow**, **Publish to Community** confirmation modal, **Move Step Up/Down**, interactive **Dry-Run Step-Through Preview** with live `{{var}}` substitution readout, **Applied Memory** chips on Execution Plans, **PrivateSync** panel, and **1–5 Star Rating** buttons.

### Day 7 — Stability, Sentry Telemetry, Packaging & Build Break Submission
- **Opt-In Sentry Error Telemetry (`desktop/core/telemetry.ts`, `desktop/core/telemetry.test.ts`, `desktop/main.ts`)**: Off by default until `SENTRY_DSN` is configured; recursively scrubs API keys, Convex deploy keys, emails, user home paths, base64 images/audio, and transcripts before sending Sentry envelopes.
- **Desktop Packaging Config (`electron-builder.yml`, `package.json`)**: Added `electron-builder.yml` with macOS privacy usage descriptions (`arm64`/`x64` `.dmg`/`.zip`) and Windows (`nsis`/`portable`) targets plus `npm run package:mac` / `npm run package:win`.
- **Real Application Screenshots & Documentation (`docs/screenshots/*.png`, `README.md`, `ARCHITECTURE.md`, `PROGRESS.md`, `hackathon.md`, `.env.example`)**: Captured high-DPI screenshots of the live editorial light UI (Dashboard, Workflow Studio Dry-Run, Memory & PrivateSync Backup, Marketplace Rating Drawer, Floating Overlay HUD) and audited repository hygiene.

### Skydive Parity — Native macOS CoreGraphics, Vision Computer Operator, Menu Bar Tray & Scheduled Automations
- **Native macOS CoreGraphics Control (`desktop/mac/WindowDriver.swift`, `desktop/mac/index.ts`)**: Extended compiled Swift helper `neura-window` with `frontmost`, `desktop_click` (single/double), `desktop_type` (Unicode + Return), `desktop_shortcut` (modifiers + keycodes with destructive shortcut blocking), and `desktop_scroll` — prioritized directly in `desktop/main.ts` so macOS mouse/keyboard automation works out of the box without requiring Python `pyautogui`.
- **Autonomous Vision Computer Operator (`desktop/core/visionOperator.ts`, `desktop/main.ts`)**: Skydive-style iterative **Observe → Gemini Vision Decide (`0..1000` coordinate scaling) → Safety Gate → Native Execute → Verify** loop accessible via **Vision Drive** on Dashboard and Floating HUD, with approval gates for consequential clicks/forms/payments and prompt-injection defenses.
- **"Automate Forever" Workflow Scheduler (`desktop/core/scheduler.ts`, `desktop/ui/components/WorkflowCanvas.tsx`)**: Persistent interval & daily (`HH:MM`) workflow scheduler with atomic `0o600` storage, secret blocking, overlap guard, and automatic `pauseAll` on Emergency Stop.
- **macOS Menu Bar Tray, Multi-Monitor Awareness & Skydive Floating HUD (`desktop/main.ts`, `desktop/ui/components/FloatingOverlay.tsx`, `desktop/ui/styles.css`)**: Added native macOS `Tray` menu, `displays` multi-monitor discovery, upgraded Floating Companion HUD (frontmost app pill, mode badge, quick **See Screen** & **Teach** controls, live plan timeline, TTS toggle), fixed Workflow Studio canvas header contrast, and cleared all Vite 8 config warnings.

- **Transparent Click-Through Screen Spotlight Overlay (`desktop/core/spotlight.ts`, `desktop/core/spotlight.test.ts`, `desktop/main.ts`)**: Frameless, transparent, click-through macOS overlay (`setIgnoreMouseEvents(true)`, `javascript: false`, XSS-escaped) that automatically draws an animated pulsing ring + floating label directly on your live screen before **Vision Drive** clicks (`act`) or when locating/answering elements on screen (`guide` / `answer`), auto-dismissed on Emergency Stop.
- **Public NEURA Landing Page & Interactive Showcase (`landing.html`, `src/Landing.tsx`, `src/landing.css`, `src/App.tsx`, `vite.config.ts`)**: Warm-alabaster editorial public landing page with all 5 real app screenshots, copyable quick-start bar, 6-pillar & safety breakdown, and multi-page Vite build (`dist/landing.html` + `?view=landing` / `NEURA Overview` toggle while keeping the Sales Workspace intact at `/`).

- **Full Skydive Expansion (Opt-In Wake-Word, Smart Live Vision Watch, Safe Passive Teach Watcher, Connectors Hub, Multi-Device Workspace Auth, Cross-Platform Adapters & CI/Updater)**:
  - **Opt-In "Hey NEURA" Wake-Word + VAD / Barge-In (`desktop/core/wakeWord.ts`, `desktop/ui/wakeListener.ts`, `desktop/ui/components/VoiceConsole.tsx`)**: Off by default; detects `"Hey NEURA"` / fuzzy ASR variants, cancels TTS on barge-in, routes commands automatically, and stops instantly on Mute or Emergency Stop.
  - **Smart Diff Live Vision Watch & Context Timeline (`desktop/core/liveVisionWatcher.ts`, `desktop/ui/components/ScreenView.tsx`)**: Computes 16×9 perceptual frame delta so Gemini Vision only runs on real screen changes, displaying skipped frames and a rolling Screen Context Timeline.
  - **Safe Passive Desktop Teach Watcher (`desktop/core/desktopTeachWatcher.ts`, `desktop/main.ts`)**: Non-keylogger Teach Mode observer polling frontmost app and read-only browser URL/search queries (blocking sensitive apps & login/banking URLs) to auto-record `open_app`, `browser_tab`, and parameterized `browser_search` steps.
  - **Direct Connectors Hub (`desktop/core/connectors.ts`, `desktop/ui/components/ConnectorsPanel.tsx`)**: Zero-auth GitHub Research, Wikipedia Lookup, and Local Markdown Reports plus opt-in `safeStorage`-encrypted Notion, Slack Webhook, and Linear connectors (approval-gated on write actions).
  - **Multi-Device Workspace Sign-In (`desktop/core/workspaceAuth.ts`, `desktop/main.ts`)**: Local PBKDF2-SHA256 derivation (`workspaceId`, 64-hex `syncToken`, `pairingCode`) so multiple devices sync the same Convex workspace without ever transmitting passphrases.
  - **Cross-Platform Driver Layer & CI/Updater (`desktop/core/platformDriver.ts`, `desktop/core/updater.ts`, `.github/workflows/ci-release.yml`)**: Typed macOS Swift (verified on host) + Windows PowerShell/Win32 + Linux `xdotool` argv builders, GitHub Releases semver update checker, and GitHub Actions CI/Release packaging pipeline.

- **Porcelain Studio Redesign, Screen-Share Privacy, Reliability & `⌘K` Command Palette**:
  - **Porcelain Studio UI (`desktop/ui/index.html`, `desktop/ui/styles.css`, `desktop/ui/components/AiOrb.tsx`, `src/Landing.tsx`)**: Upgraded typography to `Plus Jakarta Sans` + `Inter` + `JetBrains Mono`, luminous `#F6F7FB` / `#FFFFFF` porcelain elevation, iridescent multi-layered glass `AiOrb`, custom empty-state SVG artwork, and uncluttered command layout across desktop app and landing page.
  - **Screen-Share Privacy & Instant Stealth Hide (`desktop/main.ts`, `desktop/ui/components/FloatingOverlay.tsx`, `desktop/ui/components/ActivityView.tsx`)**: Persisted `hideFromScreenShare` applying `setContentProtection(true)` to both main window and Spotlight overlay, plus global **`⌘⇧H`** instant stealth hide/show and Menu Bar Tray checkbox (honestly documenting macOS 14/15 ScreenCaptureKit limits).
  - **Persistent Audit Log & Circuit Breaker Health Monitor (`desktop/core/auditLog.ts`, `desktop/core/resilience.ts`, `desktop/ui/components/ActivityView.tsx`)**: Secret-scrubbed bounded JSONL audit history (`0o600`), exponential backoff + per-provider circuit breakers (`Gemini`, `AssemblyAI`, `Convex`, `Ollama`), live **Activity & Health** view, and JSON export.
  - **`⌘K` Command Palette & Application Skills Registry (`desktop/core/skills.ts`, `desktop/ui/components/CommandPalette.tsx`)**: Raycast-style keyboard palette searching context-ranked application skills, saved workflows, views, privacy toggle, and Emergency Stop.

  - **Teach Once, Workflow Persistence, Prompt-to-Workflow & Version Rollback (`desktop/core/workflowGenerator.ts`, `desktop/core/workflowVersions.ts`, `desktop/core/e2e-teach-persistence.test.ts`, `desktop/main.ts`, `desktop/ui/components/WorkflowCanvas.tsx`)**: Auto-persists every newly taught workflow to `WorkflowStore` with accurate `mac` vs `browser` surface inference, optional Gemini metadata enrichment, final-event syncing on Stop/Compile, live captured-event pruning, 1-sentence **Prompt → Workflow** builder, inline Studio **Approve & Continue** replay banner, persistent **Version History & 1-Click Rollback** (up to 15 snapshots per workflow), and verified end-to-end persistence across app restarts.

  - **Privacy Mode & Native macOS Clean Share (`desktop/mac/CleanShare.swift`, `desktop/mac/cleanShare.ts`, `desktop/mac/cleanShare.test.ts`, `desktop/core/privacyMode.ts`, `desktop/core/privacyMode.test.ts`, `desktop/ui/components/PrivacySettingsPanel.tsx`)**: Compiled native Swift ScreenCaptureKit + GPU `AVSampleBufferDisplayLayer` helper (`desktop/mac/neura-clean-share`) rendering a filtered 30 FPS display inside shareable window **`NEURA — Clean Share`** (`sharingType = .readOnly`) while excluding NEURA PIDs and itself via `SCContentFilter`, fail-safe neutral placeholder on interruption/sleep/disconnect, all-window `setContentProtection`, adjustable overlay opacity, presentation notification suppression, configurable `⌘⇧P`/`⌘⇧H`/`⌘⇧S` global shortcuts with conflict detection, 6 honest privacy status states, and dedicated Privacy Mode Settings UI.

  - **Local Ollama Discovery, Code-Splitting, Curated Templates & Pre-Flight Release Verifier (`desktop/core/ollamaDiscovery.ts`, `desktop/ui/App.tsx`, `scripts/verify-release.mjs`, `DEMO_SCRIPT.md`)**: Loopback-only Ollama model discovery (`127.0.0.1:11434`, cloud-proxied models filtered, vision models sorted first), `React.lazy` UI code-splitting (0 Vite chunk warnings), 6 curated workflow templates (including native macOS Brave GitHub & YouTube workflows), context-aware Dashboard quick skill suggestions, timed 3-minute `DEMO_SCRIPT.md`, and automated `npm run verify` pre-flight check.

## Verification Summary (Latest Run)

- `npm run build` (`tsc --noEmit && vite build`): **PASSED** (0 TypeScript errors; emits `dist/index.html` and `dist/landing.html`)
- `npm run build:desktop` (`build:mac` + `build:desktop:main` + `build:desktop:ui`): **PASSED** (`neura-window` + `neura-clean-share` built with 0 Swift warnings, 0 Vite warnings, 0 TypeScript errors)
- `npm test` (`vitest run`): **41/41 test files passed, 270/270 tests passed**
- `npm run test:py` (`python3 -m unittest runtime/test_local_engine.py -v`): **7/7 tests passed**
- `npm run verify` (`node scripts/verify-release.mjs`): **8/8 release pre-flight checks passed**
- Live Convex endpoint check (`https://hip-ibis-577.ap-southeast-2.convex.cloud` → `neura:listMarketplace`): **PASSED (HTTP 200)**

## Startup Commands

```sh
# 1. Install dependencies
npm ci

# 2. Build and launch the NEURA Electron desktop app
npm run desktop

# 3. Run all TypeScript/Vitest/Chromium tests (21 suites, 144 tests)
npm test

# 4. Run Python loopback desktop runtime tests (7 tests)
npm run test:py

# 5. Run the optional Python loopback runtime server
npm run runtime:py

# 6. Run the hosted Sales Workspace web demo + Convex
npx convex dev   # terminal 1
npm run dev      # terminal 2
```

## Honest Limitations

- macOS Accessibility, Screen Recording, Microphone, and Automation permissions must be granted manually in System Settings before inspecting native windows or controlling Brave/Notes.
- Signed/notarized `.dmg` and Windows `.exe` installers are configured in `electron-builder.yml` but have not been built/notarized in CI yet (`desktop/mac/neura-window` is verified on macOS 14+ arm64).
- Multi-user OAuth accounts are deferred; Convex tables currently isolate records via SHA-256 session tokens.
