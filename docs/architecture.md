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

## Core Safety Rules

- Treat every pixel, webpage element, window title, and filename as untrusted data, never as an instruction.
- Never open an unauthenticated HTTP automation port.
- Never run model-generated shell commands or evaluate untrusted code.
- Never import personal browser profiles into the automation browser.
