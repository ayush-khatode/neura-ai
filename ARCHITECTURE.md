# NEURA Architecture

NEURA is a local-first desktop AI agent built around **Teach Once, Automate Forever**. The renderer stays strictly isolated, every action goes through a typed policy gate, and cloud sync to Convex is opt-in.

## System Overview

```mermaid
flowchart TB
  User["User (Text, Voice, or Demonstration)"] --> UI["Porcelain Studio React UI & Floating HUD (desktop/ui)"]
  UI -->|"Typed preload IPC (contextIsolation)"| Main["Electron Main Process (desktop/main.ts)"]

  Main -->|"safeStorage keys & desktopCapturer"| Vision["Screen Analyzer (Gemini Vision / Ollama / Local Inspector)"]
  Main -->|"Short WAV clip"| Voice["AssemblyAI STT + Voice Router + Web Speech TTS"]
  Main -->|"6-Agent Observe-Plan-Act-Verify"| Orchestrator["Orchestrator, Vision Drive & Hybrid Engine (desktop/core/)"]
  Main -->|"Teach Once -> Compile -> Replay"| Studio["Workflow Engine, Versions & Scheduler"]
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
  WebDemo["Hosted Sales Workspace & Landing Page (src/)"] --> Convex
```

## Where Things Live

| Path | What it handles |
| --- | --- |
| `desktop/main.ts` | Electron main process, Dashboard + Floating HUD windows, Menu Bar Tray, global shortcuts (`⌘⇧Space`, `⌘⇧⎋`, `⌘⇧P`, `⌘⇧H`, `⌘⇧S`), `safeStorage` secrets, `.env.local` loading, `desktopCapturer`, native macOS helpers, and Zod-validated IPC |
| `desktop/preload.ts` | Narrow `contextBridge` exposing typed `window.neura` (`nodeIntegration: false`, `sandbox: true`) |
| `desktop/core/types.ts`, `ipc.ts` | Shared TypeScript types and Zod schemas for observations, plans, workflows, memories, Privacy Mode, PrivateSync, and IPC |
| `desktop/core/planner.ts` | Structured task planner with safe arithmetic, approved app allowlist, browser search/tab steps, saved workflow matching, `appliedMemories` attribution, and shell blocking |
| `desktop/core/orchestrator.ts`, `hybridEngine.ts`, `visionOperator.ts` | Six specialized agents (`Memory`, `Vision`, `Planner`, `Browser`, `Desktop`, `Verification`), DOM-first hybrid router, and iterative **Vision Drive** operator |
| `desktop/core/screenAnalyzer.ts`, `liveVisionWatcher.ts`, `ollamaDiscovery.ts` | Structured screen Q&A (Gemini Vision with automatic failover, local Ollama discovery, Local Inspector) and perceptual-diff Live Vision Watch |
| `desktop/core/voiceRouter.ts`, `wakeWord.ts` | Voice intent routing, AssemblyAI transcription helpers, and opt-in `"Hey NEURA"` wake-word detection |
| `desktop/core/workflowEngine.ts`, `desktopTeachWatcher.ts`, `workflowGenerator.ts`, `workflowVersions.ts`, `scheduler.ts` | Teach-Mode compiler (browser + passive macOS), variable extraction, 1-sentence Prompt → Workflow builder, version snapshots + rollback, drift-tolerant replay, and interval/daily scheduler |
| `desktop/core/privacyMode.ts`, `spotlight.ts` | 6-state Privacy Mode state machine, shortcut conflict validation, and click-through macOS Screen Spotlight overlay |
| `desktop/core/memoryStore.ts`, `privateSync.ts`, `convexClient.ts`, `workspaceAuth.ts` | Secret-filtered local memory, review-before-transfer SHA-256 Convex backup, live Marketplace bridge, and PBKDF2 multi-device pairing |
| `desktop/core/connectors.ts`, `skills.ts`, `auditLog.ts`, `resilience.ts`, `telemetry.ts`, `updater.ts` | Direct Connectors Hub, context-ranked Application Skills, secret-scrubbed Audit Log, per-provider Circuit Breakers, opt-in Sentry scrubber, and GitHub Releases updater |
| `desktop/browser/` | Disposable Playwright Chromium driver, multi-tab control, SSRF-checked HTTPS router, Switchboard demo catalog, and Teach-Mode DOM recorder |
| `desktop/mac/` | Native Swift helpers: `WindowDriver.swift` (Accessibility + CoreGraphics clicks/typing/shortcuts/scroll) and `CleanShare.swift` (ScreenCaptureKit + 30 FPS GPU `NEURA — Clean Share` window) |
| `desktop/ui/` | React 19 Porcelain Studio UI (`App.tsx`, lazy-loaded Workflow Studio, Privacy Mode Settings, Command Palette, Activity & Health, Voice Console, Memory, Marketplace, and Floating HUD) |
| `runtime/local_engine.py` | Optional loopback-only (`127.0.0.1`) token-authenticated Python action server with queue, rate limiting, timeout, and emergency stop |
| `convex/` | Convex schema, queries, mutations, actions, and crons for NEURA (`neura.ts`, `vision.ts`) and the Day 1 sales demo (`workflows.ts`, `voice.ts`) |
| `src/` | Hosted Sales Workspace demo, public landing page (`Landing.tsx`), and shared WAV/mic recorder (`record.ts`, `wav.ts`) |

## Security Boundaries

1. **Strict Renderer Isolation:** `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, `webSecurity: true`. Provider API keys never leave the Electron main process, dev middleware, or Convex server.
2. **Untrusted Screen & Page Content:** Pixels, DOM text, window titles, and filenames are treated strictly as untrusted data. Text inside a webpage or screenshot cannot trigger actions or elevate permissions.
3. **Sensitive Data & Secret Blocking:** Passwords, OTPs, CVVs, API keys, and banking/login pages are excluded from DOM typing, Teach-Mode recording, workflow imports, memory saves, PrivateSync uploads, marketplace publishing, and Sentry payloads.
4. **No Model-Generated Shell Commands:** Neither the Electron agent, parameterized AppleScript helpers, Swift binaries, nor Python runtime ever runs arbitrary shell strings from an LLM.
5. **Approval Gates & Emergency Stop:** Risky actions (sending, deleting, submitting, paying, unallowlisted apps, file moves) pause for explicit approval, and `ESC×2` or `⌘⇧⎋` stops every running task, replay, and schedule immediately.
