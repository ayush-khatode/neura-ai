# NEURA — 3-Minute Live Demo Script

**Tagline:** *Teach Once. Automate Forever.*

This is a simple, timed run-through for showing NEURA live in 3 minutes: Clean Share privacy on macOS, voice + screen understanding, Teach Once & Replay with a new input, and safety + Convex sync.

---

## Quick Pre-Demo Check (30 Seconds)

1. **macOS Permissions (System Settings → Privacy & Security)**
   - **Screen Recording** ON for Electron / Terminal (needed for screen analysis and `NEURA — Clean Share`).
   - **Accessibility** ON for Electron / Terminal (needed for native clicks, typing, and shortcuts).
   - **Microphone** ON for push-to-talk **Speak**.
   - **Automation** allowed for Brave / Notes if you plan to demo native browser or Notes steps.
2. **Keys (`.env.local` or encrypted inside Settings)**
   - `VITE_CONVEX_URL` (PrivateSync backup & Community Marketplace)
   - `GEMINI_API_KEY` (Gemini Vision screen analysis & planning)
   - `ASSEMBLYAI_API_KEY` (push-to-talk speech-to-text)
   - *(Even offline or without keys, the Switchboard sandbox browser, Workflow Studio, and Local Inspector still run locally.)*
3. **Run Pre-Flight Check & Launch**
   ```sh
   npm run verify
   npm run desktop
   ```
4. **Stage Desktop:** Keep Brave open on a clean tab behind NEURA and double-check that `⌘⇧Space` toggles the Floating HUD.

---

## 0:00–0:35 — Keep NEURA Private While Screen Sharing

**Do:**
1. Open **Settings → Privacy Mode & Clean Share** (or press **`⌘⇧S`**) and click **Start Clean Share**.
2. In Meet / Zoom / Discord / OBS, pick **Share Window → `NEURA — Clean Share`** instead of *Entire Screen*.
3. Hit **`⌘⇧Space`** to bring up the Floating HUD and **`⌘K`** to open the Command Palette right over your desktop.

**Say:**
> "Usually the moment you open an AI assistant during a call, it covers your screen share. NEURA uses Apple's native ScreenCaptureKit to open a separate filtered window called **NEURA — Clean Share** that excludes NEURA itself. So I can keep the HUD and Command Palette open right here while you only see a clean desktop."

*Fallback:* If Screen Recording permission gets reset after a rebuild, NEURA shows **Permission Required** instead of leaking an unfiltered screen — press **`⌘⇧H`** to show instant hide/restore.

---

## 0:35–1:15 — Voice + Screen Vision + Spotlight

**Do:**
1. Click **Speak** on the Dashboard (or Floating HUD).
2. Say: **"What is on my screen?"** — or **"Open Brave, go to GitHub, and search for convex."**
3. Point out the structured Gemini Vision result, the **Applied Memory** chips showing why the plan used your preferences, and the transparent **Screen Spotlight** pulsing over the target before acting.

**Say:**
> "Using AssemblyAI for voice and Gemini Vision for the screen, NEURA reads the actual UI elements, shows which saved memories influenced the plan, and highlights where it's about to act with a click-through spotlight."

*Fallback:* If room noise messes with the mic, type the exact same command into the Dashboard bar or **`⌘K`** palette.

---

## 1:15–2:20 — Teach Once, Automate Forever

**Do:**
1. Open **Teach & Studio**.
2. Click **Quick Demo: Connect Switchboard & Record** (or hit **Start Recording** and do a quick search in Brave).
3. Filter keyboards once in the Switchboard window so the captured events stream live into the bar.
4. Click **Convert to Reusable Workflow**.
5. On the Studio canvas, point out:
   - Auto-extracted variables (`{{query}}`, `{{limit}}`)
   - **Dry-Run Preview** stepping through actions safely
   - **Versions** (automatic snapshots + 1-click rollback)
6. Go back to the Dashboard and say: **"Repeat Keyboard Research for wireless."** Watch NEURA plug in `"wireless"` and replay it.

**Say:**
> "This is the core idea behind NEURA: **Teach Once, Automate Forever**. Instead of writing scripts or re-prompting every day, I demonstrate a task once and convert it into a reusable workflow. NEURA pulls out variables like `{{query}}` automatically, lets me dry-run or roll back versions, and then I can replay it by voice with a brand-new topic."

*Fallback:* Switchboard runs 100% locally with zero internet. You can also type a single sentence into **Prompt → Workflow** to generate a workflow on the spot.

---

## 2:20–3:00 — Safety, Convex PrivateSync & Community Marketplace

**Do:**
1. Open **Memory** and try saving a fake secret (`api_key=demo-secret-1234`) → show NEURA blocking it automatically.
2. Show **Private Cloud Backup (Convex)** — local-only by default, with a diff preview before anything syncs.
3. Open **Marketplace** → show **1–5 star ratings** and click a workflow to open the **Inspect & Approve** permissions drawer.
4. Briefly open **Activity & Health** (scrubbed audit log + circuit breakers), then double-tap **`ESC×2`** to trigger **Emergency Stop**.

**Say:**
> "You can only trust a desktop agent if the guardrails are real. Memory blocks secrets, Convex PrivateSync makes you review diffs before uploading, every Marketplace import goes through a permissions check, and double-tapping Escape kills every active or scheduled run immediately. That's NEURA."

---

## Hotkey Reference

| Shortcut | Action |
| --- | --- |
| `⌘⇧Space` | Toggle Floating Companion HUD |
| `⌘K` | Open Command Palette |
| `⌘⇧S` | Start / stop **Clean Share** |
| `⌘⇧P` | Toggle Privacy Mode |
| `⌘⇧H` | Instantly hide / restore all NEURA windows |
| `ESC×2` or `⌘⇧⎋` | **Emergency Stop** |
