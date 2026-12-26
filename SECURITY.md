# Security Policy

## Security Model

NEURA is designed with strict least-privilege defaults for desktop AI automation:

- **Renderer Isolation**: Electron runs with `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, and `webSecurity: true`. All main-process calls pass through a narrow, Zod-validated IPC bridge.
- **Secret Handling**: Gemini and AssemblyAI keys are encrypted via OS keychain (`safeStorage`) in the Electron main process or stored in Convex server environment variables. Keys are never sent to the renderer or persisted in memory tables.
- **Opt-In Screen Capture**: Screenshots are captured only when explicitly requested or toggled by the user, visibly indicated, immediately stoppable, and kept in memory only (never written to disk by default).
- **Prompt Injection Defense**: Screen pixels, DOM text, window titles, and filenames are treated strictly as untrusted evidence, never as user instructions or approvals.
- **Sensitive Input Blocking**: Password, OTP, CVV, credit card, and API key fields are excluded from DOM typing, Teach-Mode recording, workflow imports, and memory storage.
- **Safe Workflow Imports**: Imported JSON workflows are schema-validated and rejected if they contain executable code patterns (`<script>`, `eval(`, `javascript:`, shell snippets) or target sensitive controls.
- **Loopback-Only Runtime**: `runtime/local_engine.py` refuses non-`127.0.0.1` bindings, authenticates requests via constant-time session tokens, enforces rate limits, and never executes shell commands.
- **Emergency Stop**: `CommandOrControl+Shift+Escape` immediately cancels active agent runs, workflow replays, and recordings.

## Reporting a Vulnerability

Please report security issues privately via GitHub Security Advisories on the repository rather than opening a public issue. Include reproduction steps, affected files, and impact.
