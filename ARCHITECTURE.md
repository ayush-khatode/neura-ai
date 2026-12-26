# NEURA Architecture

NEURA is an open-source, screen-aware desktop AI agent built around **Teach Once, Automate Forever** — observe a surface, plan and verify actions with human-in-the-loop safety gates, convert live demonstrations into reusable parameterized automations, and sync approved backups and community workflows through Convex.

## High-Level System Diagram

```mermaid
flowchart TB
  User["User (Text, Voice, or Demonstration)"] --> UI["Editorial Light React UI & Floating Overlay (desktop/ui)"]
  UI -->|"Typed preload IPC (contextIsolation)"| Main["Electron Main Process (desktop/main.ts)"]

  Main -->|"safeStorage keys & desktopCapturer"| Vision["Screen Analyzer (Gemini 3.5 Flash-Lite / Ollama / Local Inspector)"]
  Main -->|"Short WAV clip"| Voice["AssemblyAI STT + Smart Voice Router + Web Speech TTS"]
  Main -->|"6-Agent Observe-Plan-Act-Verify"| Orchestrator["Multi-Agent Orchestrator & Hybrid Engine (desktop/core/)"]
  Main -->|"Teach Once -> Compile -> Replay"| Studio["Workflow Engine & Visual Studio (desktop/core/workflowEngine.ts)"]
  Main -->|"Approved memories (secret-filtered)"| Memory["Memory Store & PrivateSync (desktop/core/memoryStore.ts, privateSync.ts)"]
  Main -.->|"Opt-in scrubbed errors"| Sentry["Optional Sentry Telemetry (desktop/core/telemetry.ts)"]

  Orchestrator --> Drivers["Scoped Execution Drivers"]
  Studio --> Drivers

  Drivers --> Browser["Playwright Browser Driver (desktop/browser/index.ts)"]
  Drivers --> Mac["macOS Swift AX + AppleScript Helper (desktop/mac/)"]
  Drivers --> Folder["Disposable Folder Driver (desktop/core/folder.ts)"]
  Drivers --> PyRuntime["Optional Loopback Python Runtime (runtime/local_engine.py)"]

  Main -.->|"PrivateSync & Live Marketplace"| Convex["Convex Realtime Backend (convex/neura.ts, convex/vision.ts, convex/voice.ts)"]
  WebDemo["Hosted Sales Workspace Demo (src/)"] --> Convex
```

## Module Layout

| Path | Responsibility |
| --- | --- |
| `desktop/main.ts` | Electron main process, hardened `BrowserWindow`, Dashboard + Overlay modes, global shortcuts, `safeStorage` secrets, `.env.local` discovery, `desktopCapturer`, native macOS app/tab/Notes helpers, Zod-validated IPC |
| `desktop/preload.ts` | Minimal `contextBridge` exposing typed `window.neura` (`nodeIntegration: false`, `sandbox: true`) |
| `desktop/core/types.ts` & `ipc.ts` | Shared contracts for surfaces, observations, actions, screen analysis, execution plans, workflows, memories, PrivateSync, marketplace, and IPC |
| `desktop/core/planner.ts` | Structured action planner with safe recursive-descent arithmetic, approved app allowlist, browser search/tab planning, saved workflow matching, `appliedMemories` attribution, and shell blocking |
| `desktop/core/orchestrator.ts` & `hybridEngine.ts` | 6 specialized agents (`MemoryAgent`, `VisionAgent`, `PlannerAgent`, `BrowserAgent`, `DesktopAgent`, `VerificationAgent`) + DOM-first hybrid execution router |
| `desktop/core/agent.ts` & `session.ts` | Controlled 12-step observe-plan-act-verify loop with approval gates, pause/resume, cancellation, and stale-target replanning |
| `desktop/core/screenAnalyzer.ts` | Opt-in structured screen Q&A engine with Gemini 3.5 Flash-Lite (`503`/`429` failover chain), verified-local Ollama Vision, Local Inspector, and prompt-injection defenses |
| `desktop/core/voiceRouter.ts` | Smart voice intent classifier (screen Q&A, workflow replay, desktop/browser commands) and Convex/AssemblyAI transcription helpers |
| `desktop/core/workflowEngine.ts` | Teach-Mode event compiler (browser + desktop steps), variable auto-detection, safe JSON import/export, and step-by-step replay with fuzzy UI drift recovery |
| `desktop/core/memoryStore.ts`, `privateSync.ts`, `convexClient.ts` | Secret-filtered local memory, explicit review-before-transfer SHA-256 `PrivateSync` backup, and live Convex marketplace/rating/run-log bridge |
| `desktop/core/telemetry.ts` | Optional, off-by-default Sentry envelope reporter (`SENTRY_DSN`) with recursive secret/email/screenshot/transcript scrubbing |
| `desktop/browser/` | Playwright Chromium driver, multi-tab control, SSRF-safe public HTTPS network router (`network.ts`), Switchboard catalog (`catalog.ts`), live Teach-Mode DOM recorder |
| `desktop/mac/` | Native macOS Swift Accessibility & ScreenCaptureKit helper (`WindowDriver.swift`), build script, Node wrapper |
| `desktop/ui/` | Warm-alabaster editorial light React 19 UI, Floating Overlay HUD, live `<video>` screen streaming, interactive Workflow Studio with Dry-Run Preview, Voice Console, Memory & PrivateSync Dashboard, Community Marketplace |
| `runtime/local_engine.py` | Optional loopback-only (`127.0.0.1`) token-authenticated Python action server with rate limiting, queue, timeout, and emergency stop |
| `convex/` | Convex schema & functions for the hosted sales workspace (`workflows.ts`, `voice.ts`) and NEURA workflows, runs, memories, marketplace, and server-side Gemini Vision (`neura.ts`, `vision.ts`) |
| `src/` | Preserved hosted Sales Workspace web demo and reusable WAV/microphone recorder (`src/record.ts`, `src/wav.ts`) |

## Security Boundaries

1. **Process Isolation**: Renderer has `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, and `webSecurity: true`. API keys never leave the Electron main process, Node dev middleware, or Convex server environment.
2. **Untrusted Content Defense**: Pixels, page text, window titles, filenames, and DOM labels are wrapped as untrusted evidence; models cannot elevate permissions or follow instructions embedded in websites/screenshots.
3. **Sensitive Field & Secret Protection**: Password, OTP, CVV, API key, and credit card fields are blocked from observation typing, Teach-Mode recording, workflow imports, memory persistence, PrivateSync uploads, marketplace publishing, and Sentry error payloads.
4. **No Arbitrary Shell Execution**: Neither the Electron agent, AppleScript helpers (zero-interpolation parameterized `argv`), Swift helper, nor Python runtime ever executes model-generated shell commands.
5. **Human-in-the-Loop & Emergency Stop**: High-impact actions (delete, send, submit, pay, unallowlisted apps, folder moves) always require explicit approval; `CommandOrControl+Shift+Escape` and `ESC×2` immediately cancel active runs, replays, and recordings.
