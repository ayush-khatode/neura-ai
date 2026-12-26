# Neura architecture and December 23 audit

The first build's React workspace, CSV parser, six-step recorder and Convex schema are coupled to sales. Keep those intact as one hosted example. The existing server speech action, WAV encoder, recorder, tests and React tooling are reusable. There was no desktop process, observation source, reasoning model, execution policy, or general workflow memory. The web app cannot safely grow those privileges.

[Skydive](https://openai.com/index/meet-skydive/) describes continuous audiovisual inference, overlays, user interruption and review before sensitive actions. [UI-TARS Desktop](https://github.com/bytedance/UI-TARS-desktop) and [Browser Use](https://github.com/browser-use/browser-use) informed the separation of the agent and its browser tools. Neura starts with deliberate observations on one selected surface and a visible review step. Continuous streaming is future work.

## Decision

Use Electron for the floating React UI, process isolation, shortcuts and secure storage. A small Swift helper handles native macOS access. This preserves TypeScript and Playwright while keeping platform-specific code replaceable. Pure Swift would duplicate the current React and Node integrations. Tauri would require a Rust toolchain and a separate Playwright host.

```mermaid
flowchart TB
  User --> Panel[Local floating React panel]
  Panel -->|narrow preload IPC| Main[Electron main process]
  Main -->|one selected target| Observe
  Observe -->|visible controls and optional image| Reason[Local or cloud provider]
  Reason -->|one structured proposal| Policy[Validate scope and request approval]
  Policy --> Execute
  Execute --> Browser[Disposable Playwright session]
  Execute --> Mac[Swift accessibility helper]
  Execute --> Folder[Selected test folder]
  Execute --> Verify[Check postconditions]
  Verify --> Observe
  Panel -->|short voice clip| Speech[Convex and AssemblyAI]
  Web[Hosted sales example] --> Convex[Separate workflow storage and speech]
```

Treat observed text as untrusted data. No privileged API is available to the hosted site. Do not expose an HTTP automation port, evaluate model code or import browser profiles.
