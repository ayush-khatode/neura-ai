# NEURA: 3-Minute Live Demo Script

**Tagline:** *Analyze. Teach Once. Automate Forever.*  
**Author:** [@ayush-khatode](https://github.com/ayush-khatode)  
**Live Site:** [https://neura-desktop.vercel.app](https://neura-desktop.vercel.app)  
**Recorded Demo:** [Watch on Google Drive](https://drive.google.com/file/d/1FpotvrTsKwZsdghoKRhm-Zqsxns_gqkf/view?usp=drivesdk)  
**Repository:** [https://github.com/ayush-khatode/neura-ai](https://github.com/ayush-khatode/neura-ai)

This is a simple, timed walkthrough for showing NEURA live in 3 minutes: Clean Share privacy on macOS, voice + screen understanding, Teach Once & Replay with a new topic, and safety + Convex sync.

---

## Quick Pre-Demo Check (30 Seconds)

1. **macOS Permissions (System Settings -> Privacy & Security)**
   - **Screen Recording** ON for Electron / Terminal (needed for screen analysis and `NEURA - Clean Share`). Restart NEURA after turning this on.
   - **Accessibility** ON for Electron / Terminal (needed for native clicks, typing, and shortcuts).
   - **Microphone** ON for push-to-talk **Speak**.
   - **Automation** allowed for Brave / Notes if you plan to demo native browser or Notes steps.
2. **Optional Keys (`.env.local` or encrypted inside Settings)**
   - `VITE_CONVEX_URL` (PrivateSync backup and Community Marketplace)
   - `GEMINI_API_KEY` (Gemini Vision screen analysis and planning)
   - `ASSEMBLYAI_API_KEY` (push-to-talk speech-to-text)
   - *(Even offline or without keys, the built-in Switchboard sandbox browser, Workflow Studio, and Local Inspector still work locally.)*
3. **Run Pre-Flight Check & Launch**
   ```sh
   npm run verify
   npm run desktop
   ```
4. **Stage Your Desktop:** Keep Brave open on a clean tab behind NEURA and double-check that `Cmd+Shift+Space` toggles the Floating HUD.

---

## 0:00-0:35 - Keep NEURA Private While Screen Sharing

**Do:**
1. Open **Settings -> Privacy Mode & Clean Share** (or press **`Cmd+Shift+S`**) and click **Start Clean Share**.
2. In Meet, Zoom, Discord, Teams, or OBS, choose **Share Window -> `NEURA - Clean Share`** (not *Entire Screen*).
3. Press **`Cmd+Shift+Space`** to open the Floating HUD and **`Cmd+K`** to open the Command Palette right over your desktop.

**Say:**
> "Normally, the second you open an AI assistant during a call, it pops up right over your screen share. NEURA uses Apple's native ScreenCaptureKit to open a separate filtered window called **NEURA - Clean Share** that removes NEURA itself. So I can keep the HUD and Command Palette open right here while everyone on the call only sees a clean desktop."

*Fallback:* If macOS resets Screen Recording permission after a rebuild, NEURA shows **Permission Required** instead of leaking an unfiltered screen. Press **`Cmd+Shift+H`** to show instant hide and restore.

---

## 0:35-1:15 - Voice + Screen Vision + Spotlight

**Do:**
1. Click **Speak** on the Dashboard (or Floating HUD).
2. Say: **"What is on my screen?"** (or **"Open Brave, go to GitHub, and search for convex."**)
3. Point out the structured Gemini Vision result, the **Applied Memory** chips showing why the plan used your preferences, and the transparent **Screen Spotlight** highlighting the target before acting.

**Say:**
> "Using AssemblyAI for voice and Gemini Vision for the screen, NEURA reads what is actually on screen, shows which saved memories influenced its plan, and highlights where it is about to click with a click-through spotlight."

*Fallback:* If room noise messes with the mic, type the exact same command into the Dashboard bar or **`Cmd+K`** palette.

---

## 1:15-2:20 - Teach Once, Automate Forever

**Do:**
1. Open **Teach & Studio**.
2. Click **Quick Demo: Connect Switchboard & Record** (or click **Start Recording** and do a quick search in Brave).
3. Filter keyboards once in the Switchboard window so the recorded steps appear live in the bar.
4. Click **Convert to Reusable Workflow**.
5. Inside the Studio canvas, point out:
   - Auto-extracted variables (`{{query}}`, `{{limit}}`)
   - **Dry-Run Preview** stepping through actions safely without clicking anything live
   - **Versions** (automatic snapshots + 1-click rollback)
6. Go back to the Dashboard and say: **"Repeat Keyboard Research for wireless."** Watch NEURA swap in `"wireless"` and replay the workflow.

**Say:**
> "This is the core idea behind NEURA: **Teach Once, Automate Forever**. Instead of writing scripts or repeating prompts every day, I demonstrate a task once and convert it into a reusable workflow. NEURA extracts variables like `{{query}}` automatically, lets me dry-run or roll back versions, and then I can replay it by voice with a brand-new topic."

*Fallback:* Switchboard runs 100% locally with no internet required. You can also type one plain-English sentence into **Prompt to Workflow** to generate a workflow on the spot.

---

## 2:20-3:00 - Safety, Convex PrivateSync & Community Marketplace

**Do:**
1. Open **Memory** and try saving a fake secret (`api_key=demo-secret-1234`) to show NEURA blocking it automatically.
2. Show **Private Cloud Backup (Convex)**: local-only by default, with a diff preview before anything uploads.
3. Open **Marketplace** to show **1-to-5 star ratings**, then click a workflow to open the **Inspect & Approve** permissions drawer.
4. Briefly open **Activity & Health** (secret-scrubbed audit log + circuit breakers), then double-tap **`ESC x2`** to trigger **Emergency Stop**.

**Say:**
> "You can only trust a desktop agent when the guardrails are real. Memory blocks secrets, Convex PrivateSync makes you review diffs before uploading, every Marketplace import goes through a permissions check, and double-tapping Escape stops every active or scheduled run immediately. That is NEURA."

---

## Optional 30-Second Bonus Showcases

If you have an extra minute during Q&A, these four features are great crowd-pleasers:

- **Global Screen-Region Snip (`Cmd+Shift+A`):** Press `Cmd+Shift+A` over any code error, MCQ question, or chart, drag a box, and show the floating Answer Card with a direct answer, confidence meter, copyable fix, clickable Google Search citations (`Research + Cite`), and inline follow-up question.
- **Continuous Hands-Free Voice (`Auto-Listen`):** Toggle **Auto-Listen**, say *"Open Brave and open the new tab YouTube"*, wait for Brave to take focus, and immediately say *"Search lofi beats"* without switching back to NEURA.
- **Live Meeting / Study Copilot (On Top of Clean Share):** While `NEURA - Clean Share` is streaming, open the Floating HUD (`Cmd+Shift+Space`), switch to the **Copilot** tab, and show rolling Key Takeaways, instant Quick Answers, interactive Action Items, and 1-click export to **macOS Notes** or **Markdown**.
- **NEURA Shadow Mode:** Open **Teach & Studio** (or say *"Watch me work"*), start **Shadow Mode**, click through a short browser task, and show the proactive *"I noticed you performed N steps. Would you like me to save them as a workflow?"* review card where you can rename steps or toggle Approval Gates before saving.

---

## Hotkey Reference

| Shortcut | Action |
| --- | --- |
| `Cmd+Shift+A` | **Global Screen-Region Snip** (drag any region for an instant floating Answer Card) |
| `Cmd+Shift+Space` | Toggle Floating Companion HUD (`Assistant` and `Meeting Copilot` tabs) |
| `Cmd+K` | Open Command Palette (tabs, Quick Snip, Shadow Mode, saved workflows) |
| `Cmd+Shift+S` | Start or stop **Clean Share** (`NEURA - Clean Share`) |
| `Cmd+Shift+P` | Toggle Privacy Mode |
| `Cmd+Shift+H` | Instantly hide or restore all NEURA windows (`Ctrl+Shift+H` on Windows/Linux) |
| `ESC x2` or `Cmd+Shift+Esc` | **Emergency Stop** |
