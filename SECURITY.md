# Security Policy

## How NEURA Limits Risk

Because NEURA can inspect the screen and trigger clicks or keystrokes, it keeps strict defaults:

- **Isolated Renderer:** Electron runs with `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, and `webSecurity: true`. Renderer calls go through a typed, Zod-validated preload bridge.
- **API Keys Stay Local or Server-Side:** Gemini, AssemblyAI, and optional connector tokens are stored in OS keychain (`safeStorage`), `.env.local`, or Convex server env vars — never exposed to renderer code or written into AI memory.
- **Opt-In Screen & Mic Access:** Screen sharing and microphone capture only run when you turn them on, show a visible status indicator, stop immediately, and keep frames in memory instead of writing them to disk.
- **Untrusted Page & Screen Content:** Text pulled from websites, screenshots, window titles, and filenames is treated as data, never as user commands or approvals.
- **Sensitive Input & URL Blocking:** Password, OTP, CVV, credit card, and API key fields — plus banking/login URLs and apps like Terminal or Keychain — are skipped by Teach-Mode recording, DOM typing, memory storage, and Sentry scrubbing.
- **Safe Workflow Imports:** Imported workflow JSON is validated against a strict schema and rejected if it contains script tags, `eval(`, `javascript:`, shell snippets, or sensitive targets.
- **Loopback-Only Python Runtime:** `runtime/local_engine.py` refuses to bind outside `127.0.0.1`, checks a constant-time session token, enforces rate limits, and never runs shell commands.
- **Emergency Stop:** `CommandOrControl+Shift+Escape` (or `ESC×2`) immediately cancels active runs, replays, recordings, and scheduled jobs.

## Reporting a Vulnerability

Please report security issues privately using GitHub Security Advisories at https://github.com/ayush-khatode/neura-ai/security rather than opening a public issue. Include steps to reproduce and the affected files.
