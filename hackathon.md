# Hackathon log

- **Project:** Neura
- **Event:** Build Break
- **What it does:** Open-source screen-aware desktop AI agent for macOS (plus a hosted sales workspace demo) that watches demonstrations, turns them into replayable parameterized workflows, handles voice and screen vision with approval gates, stays private during screen sharing, and syncs backups and community workflows via Convex.
- **Live app:** not deployed
- **Repo:** https://github.com/ayush-khatode/neura-ai
- **Frontend:** not deployed
- **Convex deployment:** https://hip-ibis-577.ap-southeast-2.convex.cloud
- **Components:** none
- **Partner stack:** convex, assemblyai, sentry
- **Convex features:** schema, tables, indexes, queries, realtime queries, mutations, actions, crons
- **Auth:** none
- **AI models:** universal-3-6-pro, gemini-3.5-flash-lite, gemini-flash-lite-latest, gemini-3.1-flash-lite
- **Started:** 2026-12-23T08:33:55Z
- **Last updated:** 2026-12-26T18:25:00Z

## Partner evidence

- **Convex:** Stores session-scoped sales workflows, Neura workflows, run logs, secret-filtered memories, and community marketplace entries with scheduled cleanup, plus actions for voice transcription and Gemini screen analysis, and review-before-transfer PrivateSync backup (`convex/schema.ts`, `convex/workflows.ts`, `convex/neura.ts`, `convex/crons.ts`, `convex/voice.ts`, `convex/vision.ts`, `desktop/core/convexClient.ts`, `src/App.tsx`).
- **AssemblyAI:** Transcribes short push-to-talk voice clips through a quota-limited Convex action, the desktop dev middleware, and the Electron desktop main process (`server/assemblyai.ts`, `convex/voice.ts`, `convex/voiceQuota.ts`, `desktop/main.ts`, `desktop/vite.config.ts`, `src/Voice.tsx`).
- **Sentry:** Optional, off-by-default error telemetry wired into Electron main-process uncaught exception and IPC error handlers; activates only when `SENTRY_DSN` is set and scrubs API keys, emails, base64 media, and transcripts before sending (`desktop/core/telemetry.ts`, `desktop/main.ts`, `.env.example`).

## Log

### 2026-12-23 - d00e3fb

Built the sales workspace and recorded real control choices into a versioned workflow. Checked the INR 30,000 and INR 36,000 fixtures, both grouping choices, refresh, replacement and separate browser sessions against a development deployment (`src/report.ts`, `src/Sales.tsx`, `src/recipe.ts`, `e2e/day1.spec.ts`). Verified live transcription of a synthetic “Run daily sales” clip with `scripts/check-voice.mjs`. Replay and command execution remain future work.

### 2026-12-26 - 832f8df

Built out the full NEURA Electron desktop app on top of the Day 1 foundation across Days 2–7 and pushed the repo to `ayush-khatode/neura-ai`:

- **Screen Vision, Voice & Native macOS Control:** Added live in-memory screen streaming, perceptual-diff Live Vision Watch, and Gemini Vision (`gemini-3.5-flash-lite` with automatic `503`/`429` failover) alongside local Ollama model discovery (`desktop/core/screenAnalyzer.ts`, `desktop/core/liveVisionWatcher.ts`, `desktop/core/ollamaDiscovery.ts`). Wired AssemblyAI push-to-talk commands, opt-in `"Hey NEURA"` wake-word detection, a 6-agent orchestrator, an iterative **Vision Drive** operator, click-through macOS **Screen Spotlight**, and compiled Swift CoreGraphics + Accessibility control (`desktop/mac/WindowDriver.swift`, `desktop/core/visionOperator.ts`, `desktop/core/spotlight.ts`).
- **Teach Once, Automate Forever & Workflow Studio:** Implemented browser and passive non-keylogger macOS Teach recording (`desktop/browser/index.ts`, `desktop/core/desktopTeachWatcher.ts`), variable extraction, one-sentence **Prompt → Workflow** generation (`desktop/core/workflowGenerator.ts`), persistent version history with 1-click rollback (`desktop/core/workflowVersions.ts`), Dry-Run preview, voice replay, and interval/daily scheduling (`desktop/core/scheduler.ts`, `desktop/ui/components/WorkflowCanvas.tsx`).
- **macOS Privacy Mode & Clean Share:** Compiled a native Swift `ScreenCaptureKit` helper (`desktop/mac/CleanShare.swift`, `desktop/mac/cleanShare.ts`, `desktop/core/privacyMode.ts`) that renders a 30 FPS GPU-accelerated `NEURA — Clean Share` window while excluding NEURA's PIDs and itself, paired with all-window `setContentProtection`, configurable `⌘⇧P`/`⌘⇧H`/`⌘⇧S` shortcuts, and a dedicated Privacy Mode settings panel. Verified live screen sharing, screen analysis, and Clean Share on macOS arm64.
- **Convex Sync, Marketplace, Safety & Docs:** Deployed the extended Convex backend (`neuraWorkflows`, `neuraWorkflowRuns`, `neuraMemories`, `neuraMarketplace`, `vision.ts`) to `hip-ibis-577.ap-southeast-2.convex.cloud` with review-before-transfer PrivateSync backup, PBKDF2 multi-device pairing, 1–5 star Marketplace ratings, opt-in secret-scrubbed Sentry telemetry, `⌘K` Command Palette, Audit Log & Circuit Breakers, `landing.html`, `BUILDBREAK.md`, `DEMO_SCRIPT.md`, and `scripts/verify-release.mjs`. Verified 41/41 Vitest suites (270/270 tests), 7/7 Python runtime tests, and 8/8 `npm run verify` checks.
