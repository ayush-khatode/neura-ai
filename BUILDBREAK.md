# NEURA: Build Break Partners & Sponsors

- **Project:** NEURA (*Analyze. Teach Once. Automate Forever.*)
- **Event:** Build Break (https://buildbreak.sh)
- **Author:** [@ayush-khatode](https://github.com/ayush-khatode)
- **Live Site:** [https://neura-desktop.vercel.app](https://neura-desktop.vercel.app)
- **Demo Video:** [Watch on Google Drive](https://drive.google.com/file/d/1FpotvrTsKwZsdghoKRhm-Zqsxns_gqkf/view?usp=drivesdk)
- **Repository:** [https://github.com/ayush-khatode/neura-ai](https://github.com/ayush-khatode/neura-ai)
- **Convex Deployment:** `https://hip-ibis-577.ap-southeast-2.convex.cloud`

This page lists the exact Build Break partners integrated into NEURA and points to the real source files for each one.

## Partner Stack (`convex`, `assemblyai`, `sentry`)

| Partner ID | Partner | Status | What it does in NEURA |
| --- | --- | --- | --- |
| `convex` | **Convex** | Active & Deployed | Database tables, PrivateSync cloud backup, Community Workflow Marketplace, and server-side voice/vision actions |
| `assemblyai` | **AssemblyAI** | Active | Speech-to-text (`universal-3-6-pro`) powering push-to-talk, Continuous Auto-Listen voice, and Live Meeting / Study Copilot transcription |
| `sentry` | **Sentry** | Wired (Opt-In via `SENTRY_DSN`) | Secret-scrubbed Electron crash and IPC error reporting |

---

## How Each Partner Is Used

### 1. Convex (`convex`)
- **Docs:** https://docs.convex.dev
- **Deployment:** `https://hip-ibis-577.ap-southeast-2.convex.cloud`

Convex is NEURA's backend for cloud backup, community sharing, and server-side actions:

- **Typed tables & workspace isolation** (`convex/schema.ts`, `convex/neura.ts`): Stores saved workflows (`neuraWorkflows`), run history (`neuraWorkflowRuns`), secret-filtered memories (`neuraMemories`), marketplace workflows and ratings (`neuraMarketplace`), and voice quota buckets (`voiceQuota`). Workspaces stay isolated with SHA-256 session tokens and PBKDF2 pairing codes (`desktop/core/workspaceAuth.ts`).
- **PrivateSync backup** (`desktop/core/convexClient.ts`, `desktop/core/privateSync.ts`, `desktop/ui/components/PrivateBackup.tsx`): NEURA stays local-only until you choose to turn on backup. Before uploading anything, it shows a SHA-256 diff preview, blocks secret-like strings, and marks restored memories as unapproved until you review them.
- **Community Workflow Marketplace** (`convex/neura.ts`, `desktop/ui/components/MarketplaceView.tsx`): Powers workflow discovery, publishing with a review modal, download counters, 1-to-5 star ratings, and inspect-before-import checks.
- **Server-side actions** (`convex/vision.ts`, `convex/voice.ts`, `convex/voiceQuota.ts`): Runs Gemini Vision screen analysis and quota-limited AssemblyAI transcription on the backend so API keys never reach the UI renderer.

---

### 2. AssemblyAI (`assemblyai`)
- **Docs:** https://www.assemblyai.com/docs
- **Model:** `universal-3-6-pro`

AssemblyAI handles voice input so you can talk to NEURA naturally and run rolling transcription during calls:

- **Push-to-talk & Continuous Auto-Listen transcription** (`server/assemblyai.ts`, `convex/voice.ts`, `convex/voiceQuota.ts`, `src/record.ts`, `desktop/ui/continuousVoice.ts`): Captures short opt-in WAV clips from the Dashboard **Speak** / **Auto-Listen** buttons, Voice Console, or Floating HUD, uploads them to AssemblyAI, and polls for the transcript through Electron (`desktop/main.ts`), local dev middleware (`desktop/vite.config.ts`), or the quota-limited Convex action.
- **Voice command routing & Follow-Up Context** (`desktop/core/voiceRouter.ts`, `desktop/core/voiceFollowUp.ts`, `desktop/ui/components/VoiceConsole.tsx`): Sends transcripts directly into screen Q&A (*"What is on my screen?"*), multi-turn browser commands (*"Open Brave and open the new tab YouTube"* followed by *"Search lofi beats"*), Shadow Mode (*"Watch me work"*), or saved workflow replays (*"Repeat Keyboard Research for wireless"*).
- **Live Meeting / Study Copilot transcription** (`desktop/core/meetingCopilot.ts`, `desktop/ui/components/MeetingCopilotPanel.tsx`): Feeds rolling voice segments into the Meeting / Study Copilot (paired with Clean Share) to generate live Key Takeaways, interactive Action Items, and instant Quick Answers.
- **Key isolation:** `ASSEMBLYAI_API_KEY` stays only in `.env.local`, Convex environment variables, or Electron's encrypted `safeStorage`. It is never exposed to renderer code.

---

### 3. Sentry (`sentry`)
- **Docs:** https://docs.sentry.io
- **Mode:** Optional, off by default until `SENTRY_DSN` is configured (`.env.example`)

Sentry provides opt-in crash visibility without leaking private desktop data:

- **Main-process & IPC error capture** (`desktop/core/telemetry.ts`, `desktop/main.ts`): Hooks Electron `uncaughtException`, `unhandledRejection`, and IPC failures, and sends structured Sentry envelopes when a valid HTTPS `SENTRY_DSN` is set.
- **Recursive secret & PII scrubbing** (`desktop/core/telemetry.ts`, `desktop/core/telemetry.test.ts`): Strips API keys, Convex deploy keys, emails, local home paths, base64 screenshots/audio, and voice transcripts before anything leaves your computer.

---

## Honest Note on the Rest of the Stack

- **Not claimed as a Build Break partner:** Early planning notes mentioned Mastra, but NEURA actually runs a custom TypeScript 6-agent orchestrator (`desktop/core/orchestrator.ts`) and Vision Computer Operator (`desktop/core/visionOperator.ts`) without `@mastra/core`. Only partners backed by real checked-in code (`convex`, `assemblyai`, `sentry`) are listed here and in [`hackathon.md`](./hackathon.md).
- **Other technologies used:** Electron, React 19 + TypeScript, Swift (`ScreenCaptureKit` for `NEURA - Clean Share`, plus `CoreGraphics` and `Accessibility`), Gemini Vision with Google Search grounding (`desktop/core/regionSnip.ts`, `desktop/core/meetingCopilot.ts`, `desktop/core/screenAnalyzer.ts`) + local Ollama discovery, Playwright (browser automation, Teach Once, and Shadow Mode observation in `desktop/core/shadowMode.ts`), and an optional loopback-only Python FastAPI runtime (`runtime/local_engine.py`).

## Verify Locally

```sh
npm run build
npm run build:desktop
npm test
npm run test:py
npm run verify
```
