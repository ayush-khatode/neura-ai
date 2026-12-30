# Hackathon log

- **Project:** Neura
- **Event:** Build Break
- **What it does:** Open-source screen-aware desktop AI agent for macOS that watches demonstrations, turns them into replayable parameterized workflows, handles voice and screen vision with approval gates, stays private during screen sharing, and syncs backups and community workflows via Convex.
- **Live app:** https://neura-desktop.vercel.app
- **Repo:** https://github.com/ayush-khatode/neura-ai
- **Author:** ayush-khatode (https://github.com/ayush-khatode)
- **Frontend:** Vercel
- **Convex deployment:** https://hip-ibis-577.ap-southeast-2.convex.cloud
- **Components:** none
- **Partner stack:** convex, assemblyai, sentry
- **Convex features:** schema, tables, indexes, queries, mutations, actions
- **Auth:** none
- **AI models:** universal-3-6-pro, gemini-3.5-flash-lite, gemini-flash-lite-latest, gemini-3.1-flash-lite
- **Started:** 2026-12-23T08:33:55Z
- **Last updated:** 2026-12-30T08:45:00Z

## Partner evidence

- **Convex:** Stores session-scoped Neura workflows, run logs, secret-filtered memories, and community marketplace entries, plus actions for voice transcription and Gemini screen analysis, and review-before-transfer PrivateSync backup (`convex/schema.ts`, `convex/neura.ts`, `convex/voice.ts`, `convex/voiceQuota.ts`, `convex/vision.ts`, `desktop/core/convexClient.ts`).
- **AssemblyAI:** Transcribes short push-to-talk clips, Continuous Auto-Listen voice sessions, and rolling Live Meeting / Study Copilot audio through a quota-limited Convex action, the desktop dev middleware, and the Electron desktop main process (`server/assemblyai.ts`, `convex/voice.ts`, `convex/voiceQuota.ts`, `desktop/main.ts`, `desktop/vite.config.ts`, `desktop/ui/continuousVoice.ts`, `desktop/core/meetingCopilot.ts`).
- **Sentry:** Optional, off-by-default error telemetry wired into Electron main-process uncaught exception and IPC error handlers; activates only when `SENTRY_DSN` is set and scrubs API keys, emails, base64 media, and transcripts before sending (`desktop/core/telemetry.ts`, `desktop/main.ts`, `.env.example`).

## Log

### 2026-12-23 - d00e3fb

Built the initial Day 1 workflow teaching prototype and verified live AssemblyAI voice transcription with `scripts/check-voice.mjs` alongside Convex session storage. (Later retired in favor of the standalone NEURA desktop app and landing page.)

### 2026-12-26 - 832f8df

Built out the full NEURA Electron desktop app on top of the Day 1 foundation across Days 2-7 and pushed the repo to `ayush-khatode/neura-ai`:

- **Screen Vision, Voice & Native macOS Control:** Added live in-memory screen streaming, perceptual-diff Live Vision Watch, and Gemini Vision (`gemini-3.5-flash-lite` with automatic `503`/`429` failover) alongside local Ollama model discovery (`desktop/core/screenAnalyzer.ts`, `desktop/core/liveVisionWatcher.ts`, `desktop/core/ollamaDiscovery.ts`). Wired AssemblyAI push-to-talk commands, opt-in `"Hey NEURA"` wake-word detection, a 6-agent orchestrator, an iterative **Vision Drive** operator, click-through macOS **Screen Spotlight**, and compiled Swift CoreGraphics + Accessibility control (`desktop/mac/WindowDriver.swift`, `desktop/core/visionOperator.ts`, `desktop/core/spotlight.ts`).
- **Teach Once, Automate Forever & Workflow Studio:** Implemented browser and passive non-keylogger macOS Teach recording (`desktop/browser/index.ts`, `desktop/core/desktopTeachWatcher.ts`), variable extraction, one-sentence **Prompt -> Workflow** generation (`desktop/core/workflowGenerator.ts`), persistent version history with 1-click rollback (`desktop/core/workflowVersions.ts`), Dry-Run preview, voice replay, and interval/daily scheduling (`desktop/core/scheduler.ts`, `desktop/ui/components/WorkflowCanvas.tsx`).
- **macOS Privacy Mode & Clean Share:** Compiled a native Swift `ScreenCaptureKit` helper (`desktop/mac/CleanShare.swift`, `desktop/mac/cleanShare.ts`, `desktop/core/privacyMode.ts`) that renders a 30 FPS GPU-accelerated `NEURA - Clean Share` window while excluding NEURA's PIDs and itself, paired with all-window `setContentProtection`, configurable `⌘⇧P`/`⌘⇧H`/`⌘⇧S` shortcuts, and a dedicated Privacy Mode settings panel. Verified live screen sharing, screen analysis, and Clean Share on macOS arm64.
- **Convex Sync, Marketplace, Safety & Docs:** Deployed the extended Convex backend (`neuraWorkflows`, `neuraWorkflowRuns`, `neuraMemories`, `neuraMarketplace`, `vision.ts`) to `hip-ibis-577.ap-southeast-2.convex.cloud` with review-before-transfer PrivateSync backup, PBKDF2 multi-device pairing, 1-5 star Marketplace ratings, opt-in secret-scrubbed Sentry telemetry, `⌘K` Command Palette, Audit Log & Circuit Breakers, `landing.html`, `BUILDBREAK.md`, `DEMO_SCRIPT.md`, and `scripts/verify-release.mjs`. Verified 38/38 Vitest suites (250/250 tests), 7/7 Python runtime tests, and 8/8 `npm run verify` checks.

### 2026-12-27 - 70523cb

Added Continuous Hands-Free Voice (`Auto-Listen`) with background-safe VAD (`desktop/ui/continuousVoice.ts`, `backgroundThrottling: false` in `desktop/main.ts`) and multi-turn browser/site follow-up context (`desktop/core/voiceFollowUp.ts`, `desktop/core/planner.ts`) so follow-up commands like searching YouTube work even while another app is in front of NEURA. Updated the live Vercel landing page (`src/Landing.tsx`), recorded the full feature demo video (`docs/demo/neura-demo.mp4` and `docs/demo/neura-demo.gif`), and added the Clean Share laptop compatibility guide across docs.

### 2026-12-30 - working tree

Shipped three major desktop productivity features on top of the Electron core, Vision/AssemblyAI stack, and Clean Share:

- **Global Screen-Region Snip (`Cmd+Shift+A`):** Added global macOS hotkey, Menu Bar Tray trigger, active-display drag selector (`desktop/ui/components/SnipOverlay.tsx`), floating Answer Card (`desktop/ui/components/SnipAnswerCard.tsx`), and fast + Google Search grounded Q&A engine (`desktop/core/regionSnip.ts`, `desktop/core/regionSnip.test.ts` - 16 tests) keeping cropped frames strictly in memory.
- **Live Meeting / Study Copilot (Built On Top of Clean Share):** Added 1-click Clean Share pairing, rolling AssemblyAI transcription with live Key Takeaways, interactive Action Items, automatic question detection + Quick Answers, a 2-tab Floating Companion HUD (`Assistant` | `Meeting Copilot`), and 1-click export to macOS Notes (parameterized AppleScript) or `0o600` secret-scrubbed Markdown (`desktop/core/meetingCopilot.ts`, `desktop/core/meetingCopilot.test.ts` - 18 tests, `desktop/ui/components/MeetingCopilotPanel.tsx`, `desktop/ui/components/FloatingOverlay.tsx`).
- **NEURA Shadow Mode (Passive Observation & Proactive Workflow Suggestions):** Extended Teach & Studio with an opt-in observation session that coalesces safe browser and macOS actions into an Action Timeline (skipping passwords, OTPs, and banking pages), proactively prompts to save detected steps as a workflow after idle completion, and lets users rename, reorder, include/exclude, and toggle Approval Gates before saving to Workflow Studio (`desktop/core/shadowMode.ts`, `desktop/core/shadowMode.test.ts` - 17 tests, `desktop/ui/components/ShadowModePanel.tsx`).
- Verified locally with `npm run build`, `npm run build:desktop`, 42/42 Vitest suites (313/313 tests, including 5/5 Playwright E2E UI smoke tests in `desktop/ui/ui-smoke.test.ts`), and 8/8 `npm run verify` checks.
