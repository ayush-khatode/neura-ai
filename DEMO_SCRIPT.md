# NEURA — 3-Minute Build Break Demo Playbook

> **Tagline:** *Teach Once. Automate Forever.*  
> **Goal:** Show judges a live, open-source, screen-aware macOS desktop AI operator that stays private during screen sharing, sees and acts on your screen by voice, learns repeatable multi-step workflows from a single demonstration, and enforces hard safety boundaries with Convex PrivateSync and Community Marketplace.

---

## 30-Second Pre-Demo Checklist

Run through these five checks right before stepping up to present:

1. **macOS Permissions (System Settings → Privacy & Security)**
   - **Screen Recording:** Enabled for Electron / Terminal (required for `NEURA — Clean Share` and live screen capture).
   - **Accessibility:** Enabled for Electron / Terminal (required for native `desktop/mac/neura-window` clicks, typing, and shortcuts).
   - **Microphone:** Enabled for push-to-talk **Speak** and optional *"Hey NEURA"* wake-word.
   - **Automation:** Allowed for Brave Browser / Notes if demonstrating native browser tab or Notes actions.
2. **Environment Keys (`.env.local` or encrypted in NEURA Settings)**
   - `VITE_CONVEX_URL` — Live Convex PrivateSync backup & Community Marketplace.
   - `GEMINI_API_KEY` — Gemini Vision (`gemini-3.5-flash-lite` with automatic fallback) & LLM planning.
   - `ASSEMBLYAI_API_KEY` — Push-to-talk speech-to-text transcription.
   - *(Optional)* `SENTRY_DSN` — Off by default; scrubbed error telemetry when set.
   - *No-key fallback:* Without API keys, NEURA still runs locally via Direct / Local Inspector + Switchboard sandbox browser.
3. **Run the Automated Pre-Flight Verifier**
   ```sh
   npm run verify
   ```
   Confirm **ALL CHECKS PASSED** (docs, screenshots, web + Electron bundles, native Swift `neura-clean-share --check`, and secret/PII hygiene).
4. **Launch NEURA Desktop**
   ```sh
   npm run desktop
   ```
   *(Optional)* Run `npx convex dev` in a second terminal only if testing un-deployed local Convex changes.
5. **Stage Your Desktop**
   - Open Brave Browser on a clean tab behind NEURA.
   - Verify the **Floating Companion HUD** (`⌘⇧Space`) opens smoothly and your microphone input is selected.

---

## Timed 3-Minute Demo Script

### 0:00–0:35 — Privacy Mode & Native macOS Clean Share

**What to do on screen:**
1. Open **Settings → Privacy Mode & Clean Share** (or press **`⌘⇧S`**).
2. Select your primary display and click **Start Clean Share** — macOS opens the native GPU-accelerated **`NEURA — Clean Share`** window powered by Apple `ScreenCaptureKit`.
3. In your meeting/demo share picker (Google Meet, Zoom, Discord, Teams, or OBS), select **Window Share → `NEURA — Clean Share`** (not Entire Screen).
4. Press **`⌘⇧Space`** to summon the **Floating Companion HUD** and press **`⌘K`** to open the **Command Palette** right on top of your desktop.
5. Point out the **Clean Share Live** shield badge: NEURA stays fully visible and interactive on your Mac while viewers only see the filtered desktop (zero infinite mirror, zero unfiltered fallback).

**Spoken line:**
> *"Every desktop AI demo has an awkward problem: your assistant covers your screen share. NEURA solves this natively on macOS using Apple's ScreenCaptureKit. We start **NEURA — Clean Share** as a filtered window share, so I can keep the Floating Companion HUD and `⌘K` Command Palette live and interactive right here on my Mac—while you only see a clean desktop."*

**Backup tip:**
- If macOS Screen Recording permission was reset after a fresh build, NEURA honestly displays **Permission Required** (never leaking an unfiltered stream) — click **Open macOS Screen Recording Settings** or tap **`⌘⇧H`** to demonstrate instant all-window hide/restore.

---

### 0:35–1:15 — Voice + Screen Vision + Screen Spotlight

**What to do on screen:**
1. From the Dashboard or Floating Companion HUD, click **Speak** (or say ***"Hey NEURA"*** if hands-free wake-word is toggled on in Voice Console).
2. Say: ***"What is on my screen?"*** — OR for an active cross-app command, say: ***"Open Brave, go to GitHub, and search for convex."***
3. As NEURA responds, highlight three live artifacts:
   - **Gemini Vision structured output:** visible apps, detected UI controls with confidence & coordinates, and clickable suggested actions.
   - **Applied Memory attribution:** shows which saved user preferences/context shaped the plan.
   - **Screen Spotlight:** transparent, click-through macOS overlay pulsing directly over the target element on screen so you always see *where* NEURA is about to act.

**Spoken line:**
> *"Now let's give NEURA eyes and ears. Using AssemblyAI push-to-talk and Gemini Vision, NEURA doesn't just chat—it parses live UI elements, surfaces **Applied Memory** so I know why it made a choice, and pulses **Screen Spotlight** directly over the target before acting."*

**Backup tip:**
- If room audio is loud or mic input glitches, type the exact same command into the Dashboard Command Bar or **`⌘K` Command Palette** — the entire Vision, Applied Memory, and Screen Spotlight pipeline runs identically.

---

### 1:15–2:20 — Flagship Differentiator: Teach Once, Automate Forever

**What to do on screen:**
1. Navigate to **Teach & Studio** in the sidebar.
2. Click **Quick Demo: Connect Switchboard & Record** (or record a live Brave search / generate steps from natural language with **Prompt → Workflow**).
3. Perform the task once in the connected browser (e.g., filter keyboards by query and result limit) so live captured events stream into the panel.
4. Click **Convert to Reusable Workflow**.
5. Walk judges quickly across the visual **Workflow Studio** canvas:
   - Point out the auto-detected **`{{variables}}`** (e.g., `{{query}}`, `{{limit}}`) extracted automatically from your demonstration.
   - Click **Dry-Run Preview** to step through the exact actions before touching anything live.
   - Click **Version History** to show automatic version snapshots and one-click rollback.
6. Return to the Dashboard (or stay in the HUD) and replay via voice with a brand-new input:
   - Say: ***"Repeat Keyboard Research for wireless."***
7. Watch NEURA inject `"wireless"` into the compiled workflow and replay it hands-free.

**Spoken line:**
> *"Here is our flagship differentiator: **Teach Once, Automate Forever.** Instead of writing fragile scripts or prompts, I click **Quick Demo: Connect Switchboard & Record**, show NEURA how to filter keyboards once, and hit **Convert to Reusable Workflow**. It automatically extracts reusable `{{variables}}`, lets me inspect a **Dry-Run Preview** and **Version History**, and now I can replay it by voice for a brand-new input—'Repeat Keyboard Research for wireless'—hands-free."*

**Backup tip:**
- If conference Wi-Fi is slow, **Quick Demo: Connect Switchboard & Record** runs 100% locally against the built-in Switchboard sandbox browser with zero internet required. You can also show **Prompt → Workflow** to generate an editable multi-step workflow from one sentence.

---

### 2:20–3:00 — Safety, Convex PrivateSync & Community Marketplace

**What to do on screen:**
1. **Memory & Secret Blocking:** Open **Memory** and attempt to save a synthetic secret string such as `api_key=demo-secret-1234` → point out that NEURA automatically blocks secrets from being stored.
2. **Private Cloud Backup (Convex):** Show the **Private Cloud Backup (Convex)** panel — off by default in Local-Only mode, with an explicit **review-before-transfer** step before anything syncs to Convex.
3. **Community Marketplace:** Open **Marketplace** → show **1–5 star ratings** and click a workflow to open the mandatory **Inspect & Approve** drawer (reviewing permissions & steps before import).
4. **Activity & Health:** Open **Activity & Health** briefly to show the secret-scrubbed Audit Log and live **Circuit Breakers** health status.
5. **Emergency Stop:** Double-tap **`ESC×2`** (or press **`⌘⇧⎋`** / click the persistent **Emergency Stop** button) to demonstrate instant global halt across all active and scheduled automations.

**Spoken line:**
> *"Autonomy only works if you trust it. NEURA's Memory engine automatically rejects pasted secrets, **Private Cloud Backup** on Convex stays local-only until you review every item, and our **Community Marketplace** pairs 1–5 star ratings with a mandatory inspect-before-import permissions check. Behind the scenes, **Activity & Health** tracks circuit breakers and scrubbed audit logs—and anytime you want control back, `ESC×2` or `⌘⇧⎋` kills every running automation immediately. That's NEURA: teach once, automate forever."*

**Backup tip:**
- If Convex cloud is unreachable on restricted Wi-Fi, Memory secret blocking, Activity & Health circuit breakers, local Workflow Studio, and `ESC×2` Emergency Stop all operate 100% offline without errors.

---

## Presenter Hotkey Cheat Sheet

| Shortcut | Action |
| --- | --- |
| `⌘⇧Space` | Toggle Floating Companion HUD |
| `⌘K` | Open Command Palette |
| `⌘⇧S` | Start / Stop native macOS **Clean Share** (`NEURA — Clean Share`) |
| `⌘⇧P` | Toggle Privacy Mode (`setContentProtection`) |
| `⌘⇧H` | Instant Hide / Restore all NEURA windows |
| `ESC×2` or `⌘⇧⎋` | **Emergency Stop** — halt all active & scheduled automation immediately |
