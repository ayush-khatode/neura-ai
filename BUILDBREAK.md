# NEURA — Build Break Partners & Sponsors

**Project:** NEURA (*Teach Once. Automate Forever.*)  
**Event:** Build Break (https://buildbreak.sh)  
**Repository:** https://github.com/ayush-khatode/neura-ai  
**GitHub Profile:** https://github.com/ayush-khatode  
**Convex Deployment:** `https://hip-ibis-577.ap-southeast-2.convex.cloud`

This document maps every **official Build Break partner / sponsor** used in NEURA directly to the checked-in source files, architecture role, and security boundaries that prove its usage.

---

## Official Build Break Partner Stack (`convex`, `assemblyai`, `sentry`)

| Partner ID | Partner | Status in NEURA | Primary Role |
| --- | --- | --- | --- |
| `convex` | **Convex** | Active & Deployed | Real-time database, PrivateSync cloud backup, Community Workflow Marketplace, voice/vision backend actions, and scheduled crons |
| `assemblyai` | **AssemblyAI** | Active | Push-to-talk speech-to-text transcription (`universal-3-6-pro`) powering voice commands across desktop and web |
| `sentry` | **Sentry** | Wired (Opt-In via `SENTRY_DSN`) | Secret-scrubbed Electron main-process crash and IPC error monitoring |

---

## Detailed Partner Breakdown

### 1. Convex (`convex`)
- **Site / Docs:** https://www.convex.dev · https://docs.convex.dev
- **Deployment:** `https://hip-ibis-577.ap-southeast-2.convex.cloud`
- **How NEURA uses Convex:**
  1. **Typed Schema & Session-Scoped Persistence (`convex/schema.ts`, `convex/neura.ts`, `convex/workflows.ts`):**
     - Stores user-taught reusable workflows (`neuraWorkflows`), workflow execution history (`neuraWorkflowRuns`), secret-filtered approved memories (`neuraMemories`), community marketplace entries and 1–5 star ratings (`neuraMarketplace`), hosted sales demo workflows (`workflows`), and voice transcription quota buckets (`voiceQuotas`).
     - Isolates per-workspace data using SHA-256 session tokens and PBKDF2 multi-device pairing (`desktop/core/workspaceAuth.ts`).
  2. **Review-Before-Transfer PrivateSync Backup (`desktop/core/convexClient.ts`, `desktop/core/privateSync.ts`, `desktop/ui/components/PrivateBackup.tsx`):**
     - Local-first by default. When a user opts into cloud backup, NEURA computes a SHA-256 diff preview, blocks secret-like fields, and syncs approved workflows and memories to Convex. Restored memories always begin unapproved until reviewed.
  3. **Live Community Workflow Marketplace (`convex/neura.ts`, `desktop/ui/components/MarketplaceView.tsx`):**
     - Powers real-time workflow discovery, publishing (with confirmation modal), real download counters, 1–5 star ratings, and inspect-before-import security validation.
  4. **Server-Side Actions & Scheduled Cleanup (`convex/vision.ts`, `convex/voice.ts`, `convex/crons.ts`):**
     - Executes server-side Gemini Vision screen analysis and quota-limited AssemblyAI voice transcription without ever exposing provider API keys to the renderer.
     - Runs scheduled cron jobs to clean up expired session records and quota buckets.
  5. **Real-Time Sales Workspace (`src/App.tsx`, `src/Sales.tsx`):**
     - Uses live Convex queries and mutations for the hosted Day 1 sales workflow workspace.

---

### 2. AssemblyAI (`assemblyai`)
- **Site / Docs:** https://www.assemblyai.com · https://www.assemblyai.com/docs
- **Model Used:** `universal-3-6-pro`
- **How NEURA uses AssemblyAI:**
  1. **Push-to-Talk Audio Upload & Transcription (`server/assemblyai.ts`, `convex/voice.ts`, `convex/voiceQuota.ts`):**
     - Captures short opt-in push-to-talk audio clips (`src/record.ts`) from the Dashboard **Speak** button, **Voice Console**, **Floating Overlay HUD**, or hosted web workspace (`src/Voice.tsx`).
     - Uploads audio bytes to AssemblyAI and polls for clean transcripts either through the Electron main process (`desktop/main.ts`), the desktop dev middleware (`desktop/vite.config.ts`), or the quota-limited Convex action fallback (`convex/voice.ts`).
  2. **Voice-to-Action Routing (`desktop/core/voiceRouter.ts`, `desktop/ui/components/VoiceConsole.tsx`):**
     - Routes returned AssemblyAI transcripts directly into Gemini Vision screen Q&A (*"What is on my screen?"*), native macOS app/browser actions (*"Open Calculator and calculate 25 multiplied by 8"*), or saved workflow replay (*"Repeat Keyboard Research for wireless"*), with spoken Web Speech API replies and instant barge-in/mute controls.
  3. **API Key Isolation:**
     - `ASSEMBLYAI_API_KEY` stays strictly server-side (Convex env vars, `.env.local`, or Electron OS keychain `safeStorage`) and is never sent to the browser or Electron renderer.

---

### 3. Sentry (`sentry`)
- **Site / Docs:** https://sentry.io · https://docs.sentry.io
- **Activation:** Optional and **off by default** until `SENTRY_DSN` is set (`.env.example`).
- **How NEURA uses Sentry:**
  1. **Main-Process & IPC Error Capture (`desktop/core/telemetry.ts`, `desktop/main.ts`):**
     - Wired into Electron `uncaughtException`, `unhandledRejection`, and IPC handler failures to report structured error envelopes to the configured Sentry ingest endpoint.
  2. **Mandatory Secret & PII Scrubbing (`desktop/core/telemetry.ts`, `desktop/core/telemetry.test.ts`):**
     - Before any event leaves the machine, NEURA recursively redacts API keys, Convex deploy keys, email addresses, local user home directory paths, base64 screenshots/audio payloads, and voice transcripts.

---

## Honest Transparency on Non-Partner & Supporting Stack

To keep Build Break partner claims strictly evidence-based:

- **Not claimed as a Build Break partner:** While early planning drafts mentioned Mastra, NEURA currently runs a custom TypeScript 6-agent orchestrator (`desktop/core/orchestrator.ts`) and Vision Computer Operator (`desktop/core/visionOperator.ts`) without `@mastra/core`. Only partners with checked-in implementation evidence (`convex`, `assemblyai`, `sentry`) are listed above and in [`hackathon.md`](./hackathon.md).
- **Supporting Open-Source & Platform Technologies:**
  - **Electron + React + TypeScript + Tailwind CSS (Porcelain Studio UI)** — Desktop shell, Floating Companion HUD, Visual Workflow Studio, and `⌘K` Command Palette.
  - **Apple Swift (`ScreenCaptureKit`, `AppKit`, `CoreGraphics`, `Accessibility`)** — Native macOS window/input driver (`desktop/mac/WindowDriver.swift`) and GPU-accelerated 30 FPS **Clean Share** privacy pipeline (`desktop/mac/CleanShare.swift`).
  - **Google Gemini Vision (`gemini-3.5-flash-lite` with automatic fallback) + Local Ollama Discovery (`desktop/core/ollamaDiscovery.ts`)** — Screen understanding and iterative vision-guided desktop execution.
  - **Playwright** — DOM-first multi-tab browser automation and Teach-Once browser recording (`desktop/browser/index.ts`).
  - **Python FastAPI (Loopback-Only Runtime)** — Optional local action runtime (`runtime/local_engine.py`).

---

## Quick Verification

```sh
npm run build
npm run build:desktop
npm test
npm run test:py
npm run verify
```

See [`hackathon.md`](./hackathon.md) for the chronological Build Break evidence log and [`DEMO_SCRIPT.md`](./DEMO_SCRIPT.md) for the timed 3-minute demo flow.
