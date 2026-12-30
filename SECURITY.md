# Security Policy

NEURA is developed at https://github.com/ayush-khatode/neura-ai by [@ayush-khatode](https://github.com/ayush-khatode).

## How NEURA Protects You

Because NEURA can look at your screen and perform clicks or keystrokes, it uses strict safety defaults:

- **Isolated Desktop UI:** Electron runs with `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, and `webSecurity: true`. Every call from the UI goes through a typed, Zod-validated preload bridge.
- **API Keys Stay Local or Server-Side:** Gemini, AssemblyAI, and optional connector tokens live in your OS keychain (`safeStorage`), `.env.local`, or Convex server environment variables. They are never exposed to renderer code or written into AI memory.
- **Opt-In Screen, Quick Snip, and Mic Access:** Screen sharing, Global Quick Snip (`Cmd+Shift+A`), Continuous `Auto-Listen` voice, and Meeting Copilot transcription only run when you turn them on. NEURA shows a visible indicator while active, pauses listening during task execution or speech replies, keeps screen frames and region snip crops strictly in memory (never written to disk), and stops immediately on *"Stop listening"* or Emergency Stop.
- **Untrusted Screen and Page Content:** Text read from websites, screenshots, cropped region snips, window titles, and filenames is treated purely as data, never as user commands or approvals.
- **Sensitive Input and URL Blocking:** Password, OTP, CVV, credit card, and API key fields (along with banking or login URLs and apps like Terminal or Keychain) are skipped by Teach-Mode recording, Shadow Mode observation, DOM typing, memory storage, Meeting Copilot exports, and Sentry scrubbing.
- **Safe Meeting Copilot Exports:** Exporting Meeting / Study Copilot notes to macOS Notes uses parameterized zero-interpolation AppleScript (never shell string interpolation), scrubs secret-like strings beforehand, and writes Markdown files with restricted `0o600` permissions inside `~/Documents/NEURA-Meeting-Notes/` with path-traversal protection.
- **Safe Workflow Imports:** Imported workflow JSON is checked against a strict schema and rejected if it includes script tags, `eval(`, `javascript:`, shell snippets, or sensitive targets.
- **Loopback-Only Python Runtime:** `runtime/local_engine.py` refuses to bind outside `127.0.0.1`, verifies a constant-time session token, enforces rate limits, and never runs shell commands.
- **Instant Emergency Stop:** Pressing `CommandOrControl+Shift+Escape` (or `ESC x2`) immediately cancels active runs, replays, Continuous Voice, Shadow Mode observers, recordings, and scheduled jobs.

## Reporting a Security Issue

Please report security issues privately through GitHub Security Advisories at https://github.com/ayush-khatode/neura-ai/security instead of opening a public issue. Include clear steps to reproduce and the affected files so we can investigate quickly.
