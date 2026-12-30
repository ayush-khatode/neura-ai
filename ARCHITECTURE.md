# How NEURA Works

NEURA is a local-first desktop AI agent built around **Teach Once, Automate Forever** by [@ayush-khatode](https://github.com/ayush-khatode) ([neura-ai](https://github.com/ayush-khatode/neura-ai)).

The desktop interface stays strictly isolated from your operating system, every action passes through a safety policy before it runs, and cloud sync to Convex is always opt-in.

## Big Picture

```mermaid
flowchart TB
  User["User (Text, Voice, Snip, or Demo)"] --> UI["Porcelain Studio UI, Snip Cards & 2-Tab Floating HUD (desktop/ui)"]
  UI -->|"Typed preload bridge (contextIsolation)"| Main["Electron Main Process (desktop/main.ts)"]

  Main -->|"safeStorage keys & desktopCapturer"| Vision["Screen Analyzer & Global Quick Snip Cmd+Shift+A (Gemini Vision + Search / Ollama)"]
  Main -->|"Short WAV clips + Auto-Listen VAD"| Voice["AssemblyAI STT + Follow-Up Context + Meeting Copilot"]
  Main -->|"6-Agent Observe-Plan-Act-Verify"| Orchestrator["Orchestrator, Vision Drive & Hybrid Engine (desktop/core/)"]
  Main -->|"Teach Once + Shadow Mode -> Compile -> Replay"| Studio["Workflow Engine, Shadow Mode, Versions & Scheduler"]
  Main -->|"Approved memories (secret-filtered)"| Memory["Memory Store & PrivateSync"]
  Main -->|"SCContentFilter (30 FPS GPU)"| Privacy["Privacy Mode & Clean Share (desktop/mac/CleanShare.swift)"]
  Main -.->|"Opt-in scrubbed errors"| Sentry["Optional Sentry Telemetry (desktop/core/telemetry.ts)"]

  Orchestrator --> Drivers["Scoped Execution Drivers"]
  Studio --> Drivers

  Drivers --> Browser["Playwright Browser Driver (desktop/browser/index.ts)"]
  Drivers --> Mac["macOS Swift AX & CoreGraphics Helper (desktop/mac/WindowDriver.swift)"]
  Drivers --> Folder["Disposable Folder Driver (desktop/core/folder.ts)"]
  Drivers --> PyRuntime["Optional Loopback Python Runtime (runtime/local_engine.py)"]

  Main -.->|"PrivateSync & Live Marketplace"| Convex["Convex Backend (convex/neura.ts, convex/vision.ts, convex/voice.ts)"]
  Landing["Public Landing Page (src/Landing.tsx)"] --> UI
```

## Where Everything Lives

| Path | What it handles |
| --- | --- |
| `desktop/main.ts` | Electron main process, Dashboard, 2-tab Floating HUD, frameless Quick Snip overlay/answer windows, Menu Bar Tray (with Quick Snip & Shadow Mode controls), global shortcuts (`⌘⇧A`, `⌘⇧Space`, `⌘⇧⎋`, `⌘⇧P`, `⌘⇧H`, `⌘⇧S`), `backgroundThrottling: false` for continuous voice, `safeStorage` secrets, `.env.local` loading, `desktopCapturer`, native macOS helpers, Notes/Markdown exports, and Zod-validated IPC |
| `desktop/preload.ts` | Narrow `contextBridge` exposing typed `window.neura` (`nodeIntegration: false`, `sandbox: true`) |
| `desktop/core/types.ts`, `ipc.ts` | Shared TypeScript types and Zod schemas for observations, plans, workflows, Shadow Mode, Quick Snip, Meeting Copilot, memories, Privacy Mode, PrivateSync, and IPC |
| `desktop/core/planner.ts` | Structured task planner with safe arithmetic, approved app allowlist, browser search and tab steps, saved workflow matching, `appliedMemories` attribution, and shell blocking |
| `desktop/core/orchestrator.ts`, `hybridEngine.ts`, `visionOperator.ts` | Six specialized agents (`Memory`, `Vision`, `Planner`, `Browser`, `Desktop`, `Verification`), a DOM-first hybrid router, and the iterative **Vision Drive** operator |
| `desktop/core/screenAnalyzer.ts`, `regionSnip.ts`, `liveVisionWatcher.ts`, `ollamaDiscovery.ts` | Screen Q&A, **Global Screen-Region Snip (`Cmd+Shift+A`)** with `Ultra-Fast` and `Research + Cite` Google Search grounding + failover, local Ollama discovery, Local Inspector, and perceptual-diff Live Vision Watch |
| `desktop/core/voiceRouter.ts`, `voiceFollowUp.ts`, `wakeWord.ts` | Voice intent routing, AssemblyAI transcription helpers, multi-turn browser/site **Follow-Up Context** (paired with `desktop/ui/continuousVoice.ts` Auto-Listen VAD), and opt-in `"Hey NEURA"` wake-word detection |
| `desktop/core/workflowEngine.ts`, `desktopTeachWatcher.ts`, `shadowMode.ts`, `workflowGenerator.ts`, `workflowVersions.ts`, `scheduler.ts` | Teach-Mode compiler (browser and passive macOS), **NEURA Shadow Mode** passive observation + action coalescing + idle workflow suggestions + editable pre-save compiler, variable extraction, 1-sentence Prompt-to-Workflow builder, version snapshots with rollback, drift-tolerant replay, and interval/daily scheduler |
| `desktop/core/meetingCopilot.ts`, `privacyMode.ts`, `spotlight.ts` | **Live Meeting / Study Copilot** (rolling transcript summaries, automatic question detection + Quick Answers, secret scrubbing, and macOS Notes / `0o600` Markdown export), 6-state Privacy Mode state machine, shortcut conflict checks, and click-through macOS Screen Spotlight overlay |
| `desktop/core/memoryStore.ts`, `privateSync.ts`, `convexClient.ts`, `workspaceAuth.ts` | Secret-filtered local memory, review-before-transfer SHA-256 Convex backup, live Marketplace bridge, and PBKDF2 multi-device pairing |
| `desktop/core/connectors.ts`, `skills.ts`, `auditLog.ts`, `resilience.ts`, `telemetry.ts`, `updater.ts` | Direct Connectors Hub, context-ranked Application Skills (including `skill-region-snip`), secret-scrubbed Audit Log, per-provider Circuit Breakers, opt-in Sentry scrubber, and GitHub Releases updater |
| `desktop/browser/` | Disposable Playwright Chromium driver, multi-tab control, SSRF-checked HTTPS router, Switchboard demo catalog, and Teach-Mode / Shadow Mode DOM recorder |
| `desktop/mac/` | Native Swift helpers: `WindowDriver.swift` (Accessibility and CoreGraphics clicks, typing, shortcuts, and scrolling) and `CleanShare.swift` (ScreenCaptureKit 30 FPS GPU `NEURA - Clean Share` window) |
| `desktop/ui/` | React 19 Porcelain Studio UI (`App.tsx`, `continuousVoice.ts`, lazy-loaded Workflow Studio, `ShadowModePanel.tsx`, `SnipOverlay.tsx`, `SnipAnswerCard.tsx`, `MeetingCopilotPanel.tsx`, Privacy Mode Settings, Command Palette, Activity & Health, Voice Console, Memory, Marketplace, and 2-tab Floating HUD) |
| `runtime/local_engine.py` | Optional loopback-only (`127.0.0.1`) token-authenticated Python action server with queue, rate limiting, timeouts, and emergency stop |
| `convex/` | Convex schema, queries, mutations, and actions for NEURA (`neura.ts`, `vision.ts`, `voice.ts`, `voiceQuota.ts`) |
| `src/` | Public NEURA landing page (`Landing.tsx`) and shared WAV/mic recorder (`record.ts`, `wav.ts`) |

## How NEURA Keeps You Safe

1. **Strict Renderer Isolation:** Electron runs with `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, and `webSecurity: true`. Provider API keys never leave the Electron main process, dev middleware, or Convex server.
2. **Untrusted Screen and Page Content:** Pixels, cropped region snips, DOM text, window titles, and filenames are treated strictly as untrusted data. Text inside a webpage or screenshot can never trigger actions or raise permissions.
3. **In-Memory Captures & Sensitive Data Blocking:** Screen shares and `Cmd+Shift+A` region snips stay strictly in memory (never written to disk). Passwords, OTPs, CVVs, API keys, and banking or login pages are skipped by DOM typing, Teach-Mode, Shadow Mode observation, workflow imports, memory saves, Meeting Copilot exports, PrivateSync uploads, marketplace publishing, and Sentry payloads.
4. **No Model-Generated Shell Commands & Safe File Exports:** Neither the Electron agent, parameterized zero-interpolation AppleScript helpers (including macOS Notes export), Swift binaries, nor the Python runtime ever runs arbitrary shell commands produced by an LLM. Meeting Copilot Markdown exports write with restricted `0o600` permissions inside `~/Documents/NEURA-Meeting-Notes/` with path-traversal protection.
5. **Approval Gates and Emergency Stop:** Risky actions (sending, deleting, submitting, paying, opening unallowlisted apps, or moving files) pause for explicit confirmation. Pressing `ESC x2` or `⌘⇧⎋` stops every active task, voice session, Shadow Mode observer, replay, and schedule right away.

## Repository

- Source code: https://github.com/ayush-khatode/neura-ai
- Maintainer: [@ayush-khatode](https://github.com/ayush-khatode)
