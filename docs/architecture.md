# NEURA Architecture Notes

This note explains the core design decisions behind NEURA ([neura-ai](https://github.com/ayush-khatode/neura-ai)), created by [@ayush-khatode](https://github.com/ayush-khatode).

## Background

The Day 1 prototype proved out the server speech action, WAV encoder, microphone recorder, test harness, and React tooling. From there, NEURA moved into a dedicated Electron desktop app with scoped screen observation, structured reasoning, safety policies, and reusable workflow memory so normal web pages never receive desktop privileges.

Three open references shaped this separation of concerns:

- [Skydive](https://openai.com/index/meet-skydive/) highlighted continuous audiovisual context, lightweight overlays, instant user interruption, and confirmation before sensitive actions.
- [UI-TARS Desktop](https://github.com/bytedance/UI-TARS-desktop) and [Browser Use](https://github.com/browser-use/browser-use) informed the clean boundary between the reasoning agent and its browser and desktop execution tools.

## Why Electron + Native Swift Helpers

NEURA uses Electron for the floating React UI, strict process isolation, global shortcuts, and encrypted keychain storage (`safeStorage`). For macOS-specific features, it delegates to two small native Swift helpers:

- `desktop/mac/WindowDriver.swift` for macOS Accessibility and CoreGraphics clicks, typing, scrolling, and window actions
- `desktop/mac/CleanShare.swift` for ScreenCaptureKit capture and the `NEURA - Clean Share` privacy window

This keeps the main codebase in TypeScript and Playwright while isolating OS-specific code so it stays small and easy to replace.

```mermaid
flowchart TB
  User --> Panel["Local floating React panel"]
  Panel -->|"narrow preload IPC"| Main["Electron main process"]
  Main -->|"one selected target"| Observe["Observe screen or DOM"]
  Observe -->|"visible controls and optional image"| Reason["Local or cloud provider"]
  Reason -->|"one structured proposal"| Policy["Validate scope and request approval"]
  Policy --> Execute["Run approved step"]
  Execute --> Browser["Disposable Playwright session"]
  Execute --> Mac["Swift Accessibility & CoreGraphics helper"]
  Execute --> Folder["Selected test folder"]
  Execute --> Verify["Check postconditions"]
  Verify --> Observe
  Panel -->|"short voice clip"| Speech["Convex and AssemblyAI"]
```

## Layering New Features on the Same Core

The same process boundary and safety layer also power NEURA's newer workflows without adding extra risk:

- **Global Screen-Region Snip (`Cmd+Shift+A`):** Captures the active display in memory, lets you drag a region in a frameless overlay (`SnipOverlay.tsx`), and opens a floating Answer Card (`SnipAnswerCard.tsx`) backed by `desktop/core/regionSnip.ts` (Gemini Vision + optional Google Search grounding or local Ollama fallback).
- **Continuous Hands-Free Voice & Follow-Up Context:** `desktop/ui/continuousVoice.ts` keeps listening in the background (`backgroundThrottling: false`) while `desktop/core/voiceFollowUp.ts` remembers your active browser and site for natural follow-up commands.
- **Live Meeting / Study Copilot:** Runs right on top of Clean Share inside both the main app and the 2-tab Floating HUD (`MeetingCopilotPanel.tsx`, `desktop/core/meetingCopilot.ts`), turning rolling transcripts into Key Takeaways, Quick Answers, Action Items, and scrubbed macOS Notes or `0o600` Markdown exports.
- **NEURA Shadow Mode:** Extends the Teach & Studio recorder with passive observation, action coalescing, idle workflow suggestions, and an editable pre-save review card (`desktop/core/shadowMode.ts`, `ShadowModePanel.tsx`).

## Core Safety Rules

- Treat every pixel, webpage element, window title, and filename as untrusted data, never as an instruction.
- Never open an unauthenticated HTTP automation port.
- Never run model-generated shell commands or evaluate untrusted code.
- Never import personal browser profiles into the automation browser.
