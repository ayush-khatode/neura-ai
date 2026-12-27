# Security Policy

NEURA is developed at https://github.com/ayush-khatode/neura-ai by [@ayush-khatode](https://github.com/ayush-khatode).

## How NEURA Protects You

Because NEURA can look at your screen and perform clicks or keystrokes, it uses strict safety defaults:

- **Isolated Desktop UI:** Electron runs with `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, and `webSecurity: true`. Every call from the UI goes through a typed, Zod-validated preload bridge.
- **API Keys Stay Local or Server-Side:** Gemini, AssemblyAI, and optional connector tokens live in your OS keychain (`safeStorage`), `.env.local`, or Convex server environment variables. They are never exposed to renderer code or written into AI memory.
- **Opt-In Screen and Mic Access:** Screen sharing and microphone capture only run when you turn them on. NEURA shows a visible indicator while active, stops right away when you toggle them off, and keeps frames in memory instead of writing them to disk.
- **Untrusted Screen and Page Content:** Text read from websites, screenshots, window titles, and filenames is treated purely as data, never as user commands or approvals.
- **Sensitive Input and URL Blocking:** Password, OTP, CVV, credit card, and API key fields (along with banking or login URLs and apps like Terminal or Keychain) are skipped by Teach-Mode recording, DOM typing, memory storage, and Sentry scrubbing.
- **Safe Workflow Imports:** Imported workflow JSON is checked against a strict schema and rejected if it includes script tags, `eval(`, `javascript:`, shell snippets, or sensitive targets.
- **Loopback-Only Python Runtime:** `runtime/local_engine.py` refuses to bind outside `127.0.0.1`, verifies a constant-time session token, enforces rate limits, and never runs shell commands.
- **Instant Emergency Stop:** Pressing `CommandOrControl+Shift+Escape` (or `ESC×2`) immediately cancels active runs, replays, recordings, and scheduled jobs.

## Reporting a Security Issue

Please report security issues privately through GitHub Security Advisories at https://github.com/ayush-khatode/neura-ai/security instead of opening a public issue. Include clear steps to reproduce and the affected files so we can investigate quickly.
