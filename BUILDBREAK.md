# NEURA — Build Break Partners & Sponsors

- **Project:** NEURA (*Teach Once. Automate Forever.*)
- **Event:** Build Break (https://buildbreak.sh)
- **Repository:** https://github.com/ayush-khatode/neura-ai
- **Author:** https://github.com/ayush-khatode
- **Convex Deployment:** `https://hip-ibis-577.ap-southeast-2.convex.cloud`

This page lists the exact Build Break partners integrated in NEURA and points to the source files that prove each one.

## Partner Stack (`convex`, `assemblyai`, `sentry`)

| Partner ID | Partner | Status | What it does in NEURA |
| --- | --- | --- | --- |
| `convex` | **Convex** | Active & Deployed | Database tables, PrivateSync backup, Community Workflow Marketplace, voice/vision actions, and cleanup crons |
| `assemblyai` | **AssemblyAI** | Active | Push-to-talk speech-to-text (`universal-3-6-pro`) driving voice commands |
| `sentry` | **Sentry** | Wired (Opt-In via `SENTRY_DSN`) | Secret-scrubbed Electron crash and IPC error reporting |

---

## How Each Partner Is Used

### 1. Convex (`convex`)
- **Docs:** https://docs.convex.dev
- **Deployment:** `https://hip-ibis-577.ap-southeast-2.convex.cloud`

Convex is NEURA's backend for cloud sync, community sharing, and server-side actions:

- **Typed tables & session isolation** (`convex/schema.ts`, `convex/neura.ts`, `convex/workflows.ts`): Stores saved workflows (`neuraWorkflows`), run history (`neuraWorkflowRuns`), secret-filtered memories (`neuraMemories`), marketplace workflows & ratings (`neuraMarketplace`), the Day 1 sales demo (`workflows`), and voice quota buckets (`voiceQuotas`). Workspaces are isolated with SHA-256 session tokens and PBKDF2 pairing codes (`desktop/core/workspaceAuth.ts`).
- **PrivateSync backup** (`desktop/core/convexClient.ts`, `desktop/core/privateSync.ts`, `desktop/ui/components/PrivateBackup.tsx`): NEURA stays local-only until you opt in. Before syncing, it computes a SHA-256 diff preview, blocks secret-like strings, and marks any restored memories as unapproved until you review them.
- **Community Workflow Marketplace** (`convex/neura.ts`, `desktop/ui/components/MarketplaceView.tsx`): Handles live workflow discovery, publishing with a review modal, download counts, 1–5 star ratings, and inspect-before-import validation.
- **Backend actions & scheduled cleanup** (`convex/vision.ts`, `convex/voice.ts`, `convex/crons.ts`): Runs server-side Gemini Vision screen analysis and quota-limited AssemblyAI transcription so keys never touch the renderer, plus scheduled cleanup crons.
- **Hosted Sales Workspace** (`src/App.tsx`, `src/Sales.tsx`): Uses live Convex queries and mutations for the web demo.

---

### 2. AssemblyAI (`assemblyai`)
- **Docs:** https://www.assemblyai.com/docs
- **Model:** `universal-3-6-pro`

AssemblyAI handles voice input so you can talk to NEURA instead of typing:

- **Push-to-talk transcription** (`server/assemblyai.ts`, `convex/voice.ts`, `convex/voiceQuota.ts`, `src/record.ts`): Records short opt-in WAV clips from the Dashboard **Speak** button, Voice Console, Floating HUD, or web workspace (`src/Voice.tsx`), uploads them to AssemblyAI, and polls for the transcript via Electron (`desktop/main.ts`), local dev middleware (`desktop/vite.config.ts`), or the quota-limited Convex action.
- **Command routing** (`desktop/core/voiceRouter.ts`, `desktop/ui/components/VoiceConsole.tsx`): Sends transcripts straight into screen Q&A (*"What is on my screen?"*), app/browser actions (*"Open Calculator and calculate 25 multiplied by 8"*), or saved workflow replays (*"Repeat Keyboard Research for wireless"*).
- **Key isolation:** `ASSEMBLYAI_API_KEY` lives only in `.env.local`, Convex env vars, or Electron `safeStorage` — never in renderer code.

---

### 3. Sentry (`sentry`)
- **Docs:** https://docs.sentry.io
- **Mode:** Optional, off by default until `SENTRY_DSN` is set (`.env.example`)

Sentry gives opt-in crash visibility without leaking private desktop data:

- **Main-process & IPC error capture** (`desktop/core/telemetry.ts`, `desktop/main.ts`): Hooks Electron `uncaughtException`, `unhandledRejection`, and IPC failures and posts structured Sentry envelopes when a valid HTTPS `SENTRY_DSN` is configured.
- **Recursive secret & PII scrubbing** (`desktop/core/telemetry.ts`, `desktop/core/telemetry.test.ts`): Strips API keys, Convex deploy keys, emails, local home paths, base64 screenshots/audio, and voice transcripts before anything leaves the machine.

---

## Honest Note on the Rest of the Stack

- **Not claimed as a Build Break partner:** Early planning notes mentioned Mastra, but NEURA currently runs a custom TypeScript 6-agent orchestrator (`desktop/core/orchestrator.ts`) and Vision Computer Operator (`desktop/core/visionOperator.ts`) without `@mastra/core`. Only partners backed by real checked-in code (`convex`, `assemblyai`, `sentry`) are listed here and in [`hackathon.md`](./hackathon.md).
- **Other technologies used:** Electron, React 19 + TypeScript, Swift (`ScreenCaptureKit` / `CoreGraphics` / `Accessibility`), Gemini Vision + local Ollama discovery, Playwright, and an optional loopback-only Python FastAPI runtime (`runtime/local_engine.py`).

## Verify Locally

```sh
npm run build
npm run build:desktop
npm test
npm run test:py
npm run verify
```
