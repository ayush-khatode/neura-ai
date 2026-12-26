# Hackathon log

- **Project:** Neura
- **Event:** Build Break
- **What it does:** Open-source screen-aware desktop AI agent and hosted sales workspace that records demonstrations into replayable workflows, analyzes screens, routes voice commands with human-in-the-loop approvals, and syncs backups and community workflows via Convex.
- **Live app:** not deployed
- **Repo:** https://github.com/ayushonwork15-sys/neura
- **Frontend:** not deployed
- **Convex deployment:** https://hip-ibis-577.ap-southeast-2.convex.cloud
- **Components:** none
- **Partner stack:** convex, assemblyai, sentry
- **Convex features:** schema, tables, indexes, queries, realtime queries, mutations, actions, crons
- **Auth:** none
- **AI models:** universal-3-6-pro, gemini-3.5-flash-lite, gemini-flash-lite-latest, gemini-3.1-flash-lite
- **Started:** 2026-12-23T08:33:55Z
- **Last updated:** 2026-12-25T17:13:00Z

## Partner evidence

- **Convex:** Stores session-scoped sales workflows, Neura workflows, run logs, secret-filtered memories, and community marketplace entries with scheduled cleanup, plus actions for voice transcription and Gemini screen analysis, and review-before-transfer PrivateSync backup (`convex/schema.ts`, `convex/workflows.ts`, `convex/neura.ts`, `convex/crons.ts`, `convex/voice.ts`, `convex/vision.ts`, `desktop/core/convexClient.ts`, `src/App.tsx`).
- **AssemblyAI:** Transcribes short push-to-talk voice clips through a quota-limited Convex action, the desktop dev middleware, and the Electron desktop main process (`server/assemblyai.ts`, `convex/voice.ts`, `convex/voiceQuota.ts`, `desktop/main.ts`, `desktop/vite.config.ts`, `src/Voice.tsx`).
- **Sentry:** Optional, off-by-default error telemetry wired into Electron main-process uncaught exception and IPC error handlers; activates only when `SENTRY_DSN` is set and scrubs API keys, emails, base64 media, and transcripts before sending (`desktop/core/telemetry.ts`, `desktop/main.ts`, `.env.example`).

## Log

### 2026-12-23 - d00e3fb

Built the sales workspace and recorded real control choices into a versioned workflow. Checked the INR 30,000 and INR 36,000 fixtures, both grouping choices, refresh, replacement and separate browser sessions against a development deployment (`src/report.ts`, `src/Sales.tsx`, `src/recipe.ts`, `e2e/day1.spec.ts`). Verified live transcription of a synthetic “Run daily sales” clip with `scripts/check-voice.mjs`. Replay and command execution remain future work.

### 2026-12-23 - working tree

Expanded Neura into a full Skydive-parity Electron desktop AI agent across Days 1–7 with a Porcelain Studio light UI (`Plus Jakarta Sans` + `Inter` + `JetBrains Mono`, iridescent glass `AiOrb`, Raycast-style `⌘K` Command Palette), Freefall-style Operational Modes (`Dry-Run`, `Guide`, `Background`, `Drive` with hands-free safe actions and `ESC×2` emergency stop), native macOS Menu Bar Tray, Floating Companion HUD, Privacy Mode with native Swift ScreenCaptureKit Clean Share (`desktop/mac/CleanShare.swift`, `desktop/mac/cleanShare.ts`, `desktop/core/privacyMode.ts`, `desktop/ui/components/PrivacySettingsPanel.tsx` — GPU-accelerated 30 FPS filtered `NEURA — Clean Share` window, all-window `setContentProtection`, configurable `⌘⇧P`/`⌘⇧H`/`⌘⇧S` shortcuts, adjustable overlay opacity, presentation notification suppression), transparent click-through macOS Screen Spotlight overlay (`desktop/core/spotlight.ts`), opt-in `"Hey NEURA"` wake-word + VAD/barge-in voice listener (`desktop/core/wakeWord.ts`, `desktop/ui/wakeListener.ts`), live screen video streaming with perceptual-diff Live Vision Watch & rolling Screen Context Timeline (`desktop/core/liveVisionWatcher.ts`), Gemini Vision (`gemini-3.5-flash-lite` with automatic 503/429 failover), AssemblyAI push-to-talk voice commands, compiled Swift CoreGraphics native mouse/keyboard/shortcut/scroll control (`desktop/mac/WindowDriver.swift`), cross-platform Windows/Linux driver adapters (`desktop/core/platformDriver.ts`), an iterative Vision Computer Operator (`desktop/core/visionOperator.ts`), native macOS app launching/tab switching/safe site search/Notes screen summaries, live browser + safe passive non-keylogger desktop Teach-Once recording (`desktop/core/desktopTeachWatcher.ts`) with variable auto-detection, voice-triggered replay, and persistent interval/daily workflow scheduling (`desktop/core/scheduler.ts`), a 6-agent orchestrator, Direct Connectors Hub (`desktop/core/connectors.ts`), PBKDF2 multi-device workspace sync pairing (`desktop/core/workspaceAuth.ts`), declarative Application Skills (`desktop/core/skills.ts`), secret-scrubbed persistent Audit Log & Circuit Breaker System Health Monitor (`desktop/core/auditLog.ts`, `desktop/core/resilience.ts`, `desktop/ui/components/ActivityView.tsx`), GitHub Releases update checker (`desktop/core/updater.ts`), and cross-platform CI/Release workflow (`.github/workflows/ci-release.yml`). Wired live Convex PrivateSync review-before-transfer backup, community workflow publishing/rating/import, Applied Memory attribution, Workflow Studio duplication/reordering/Dry-Run preview/inline replay approvals, natural-language Prompt-to-Workflow generation (`desktop/core/workflowGenerator.ts`), persistent Workflow Version History & rollback (`desktop/core/workflowVersions.ts`), auto-persisted Teach Mode compilation verified across restarts (`desktop/core/e2e-teach-persistence.test.ts`), opt-in secret-scrubbed Sentry error reporting (`SENTRY_DSN`), `electron-builder.yml` packaging config, a public landing page (`landing.html`, `src/Landing.tsx`), and real UI screenshots. Deployed the extended Convex backend (`neuraWorkflows`, `neuraWorkflowRuns`, `neuraMemories`, `neuraMarketplace`, `vision.ts`) to `hip-ibis-577.ap-southeast-2.convex.cloud`, added local-first Ollama model discovery (`desktop/core/ollamaDiscovery.ts`), `React.lazy` UI code-splitting, 6 curated workflow templates, a timed 3-minute demo playbook (`DEMO_SCRIPT.md`), and an automated pre-flight verifier (`scripts/verify-release.mjs` — 8/8 passing), and verified 41/41 Vitest suites (270/270 tests) plus 7/7 Python runtime tests.
