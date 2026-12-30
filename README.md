# NEURA

**Analyze. Teach Once. Automate Forever.**

Built by [@ayush-khatode](https://github.com/ayush-khatode) for the [Build Break](https://buildbreak.sh) hackathon.  
Live Site: [https://neura-desktop.vercel.app](https://neura-desktop.vercel.app)  
Repo: [https://github.com/ayush-khatode/neura-ai](https://github.com/ayush-khatode/neura-ai)

NEURA is an open-source desktop AI assistant for macOS (inspired by Skydive AI) that sees your screen, listens to voice commands, and automates repetitive tasks with clear approval gates. Instead of typing the same long prompt every day, you show NEURA a task once and it turns your demonstration into a reusable workflow you can edit, schedule, or replay by voice.

[![NEURA Full Feature Walkthrough Demo](./docs/demo/neura-demo.gif)](https://drive.google.com/file/d/1FpotvrTsKwZsdghoKRhm-Zqsxns_gqkf/view?usp=drivesdk)

**Watch the full demo video:** [Watch on Google Drive](https://drive.google.com/file/d/1FpotvrTsKwZsdghoKRhm-Zqsxns_gqkf/view?usp=drivesdk) · [Local MP4](./docs/demo/neura-demo.mp4)

*What the demo covers: Dashboard and planning, Teach Once and Workflow Studio, Screen Vision, Voice commands, Memory and Convex backup, Marketplace, Privacy Mode and Clean Share, the Cmd+K palette, and the Floating HUD.*

## Why I Built NEURA

Two things always frustrated me about desktop AI tools:

1. **You have to explain the same task over and over.** Showing an app what to do once and having it pull out variables like `{{query}}` and `{{limit}}` into a visual workflow is much faster than writing brittle scripts or re-prompting every morning.
2. **Opening your AI assistant ruins your screen share.** On Zoom, Google Meet, or Discord, your assistant window pops up right on top of what everyone else is watching. NEURA uses Apple's native ScreenCaptureKit to open a separate **Clean Share** window (`NEURA - Clean Share`) with NEURA filtered out, so you can keep using the assistant privately while your audience sees a clean desktop.

## Features Explained Simply

### 1. Dashboard & Operational Modes
The Dashboard is your home base. Type or speak what you want done, review the step-by-step plan NEURA builds, and pick how much control you want to give it:

- **Dry-Run:** NEURA builds and previews the plan without clicking or changing anything on your machine. Great for checking a new task first.
- **Guide:** NEURA suggests each step and waits for your approval before acting.
- **Background:** NEURA runs safe browser and folder steps quietly in the background without taking over your cursor.
- **Drive (plus Hands-Free):** NEURA takes active control to click, type, and navigate across apps, pausing on sensitive steps unless you turn on Hands-Free mode.

### 2. Teach Once, Automate Forever & Workflow Studio
Stop repeating the same clicks every week. Open **Teach & Studio** and either:

- **Shadow Mode (Watch Me Work):** Click **Start Shadow Mode** (in Teach & Studio, `Cmd+K`, the macOS Menu Bar Tray, or say *"Watch me work"* by voice) and do your task normally. NEURA passively observes safe browser and desktop actions into a clean **Action Timeline** (skipping passwords, OTPs, and banking pages), then proactively asks *"I noticed you performed N steps. Would you like me to save them as a workflow?"* so you can rename steps, toggle Approval Gates, include/exclude actions, and save straight into Workflow Studio.
- **Record it once:** Click **Start Recording** and do the task in NEURA's built-in Playwright browser or across your native macOS apps (NEURA tracks safe actions like opening apps, tabs, and searches, never keylogs passwords, and automatically skips login or banking pages).
- **Or type one sentence:** Use **Prompt to Workflow** to describe what you want in plain English.

NEURA turns your recording or sentence into a reusable workflow with smart variables (like `{{query}}` or `{{limit}}`). Inside the visual **Workflow Studio**, you can drag to reorder steps, run a safe **Dry-Run Preview**, roll back through automatic **Version History**, schedule it on an interval or daily time, or replay it later by voice with a brand-new topic (for example: *"Repeat Keyboard Research for wireless"*).

### 3. Screen Vision & Global Quick Snip (`Cmd+Shift+A`)
NEURA can look at your screen only when you turn it on. Captures stay strictly in memory and are never saved to disk.

- **Global Screen-Region Snip (`Cmd+Shift+A`):** Press `Cmd+Shift+A` from any app (or click **Quick Snip** in the Top Bar, Dashboard, Floating HUD, or `Cmd+K` palette) and drag a box over just one question, code error, formula, or chart. NEURA crops only that area in memory and opens a floating Answer Card right next to it with a **Direct Answer**, confidence meter, clear explanation, copyable code fix, clickable **Google Search Grounding citations** (`Research + Cite` mode, or `Ultra-Fast` mode), Read Aloud, Save to Notes, and inline follow-up questions.
- **Analyze My Screen:** Click once and NEURA reads what is open on your screen and gives you structured suggestions using Gemini Vision (with automatic failover if a model is busy) or a local Ollama Vision model.
- **Live Vision Watch:** Keeps an eye on your screen in the background and only analyzes frames when something actually changes, saving API calls and battery.

### 4. Voice Commands, Continuous Auto-Listen & Follow-Up Context
- **Push-to-Talk:** Click **Speak** on the Dashboard, Voice Console, or Floating HUD to talk instead of typing. AssemblyAI (`universal-3-6-pro`) transcribes your voice and routes it straight to screen Q&A (*"What is on my screen?"*), app actions, or saved workflow replays.
- **Continuous Hands-Free Mode (Auto-Listen):** Click **Auto-Listen** next to **Speak** (or in the Voice Console / Floating HUD) so NEURA keeps listening after finishing each task, even while Brave or another app is in front of it. It automatically pauses while running a task or speaking back, then resumes listening right away without you coming back to NEURA or clicking Speak again.
- **Multi-Turn Follow-Up Context:** NEURA remembers the browser and site you just opened. For example, say *"Open Brave and open the new tab YouTube"*, wait for YouTube to open, and then simply say *"Search lofi beats"* or *"Search a specific video React 19 tutorial"* without switching back to NEURA. Say *"Stop listening"* (or hit Emergency Stop) anytime to turn the mic off.
- **Optional "Hey NEURA" Wake-Word:** Turn on the opt-in wake-word listener in Voice Console (off by default) if you prefer triggering commands with *"Hey NEURA ..."*.

### 5. Vision Drive & Screen Spotlight
When NEURA needs to click or type in a native macOS app, it uses a compiled Swift helper (`neura-window`) through an Observe -> Decide -> Safety Gate -> Act -> Verify loop. Before clicking anything on your desktop, a transparent click-through **Screen Spotlight** highlights the exact spot on your screen so you always know what NEURA is about to touch.

### 6. Privacy Mode, Clean Share & Live Meeting / Study Copilot
- **Privacy Mode & Clean Share:** Keep NEURA open and usable while sharing your screen on a call. NEURA's native **Clean Share** window (`NEURA - Clean Share`) streams your desktop at 30 FPS with all NEURA windows filtered out. You also get one-hotkey window hiding, adjustable Floating HUD transparency, and presentation notification muting. See the full compatibility table and setup guide below.
- **Live Meeting / Study Copilot:** Built right on top of Clean Share and available in both the **Meeting Copilot** tab and the **Floating Companion HUD** (`Copilot` tab). Pair it with Clean Share in one click, run rolling live transcription (`Meeting`, `Study`, or `Interview` mode) to surface live **Key Takeaways**, **Action Items** with interactive checkboxes, and automatic **Quick Answers** whenever a question is asked, then export structured notes in one click to **macOS Notes** or **Markdown** (`~/Documents/NEURA-Meeting-Notes/`).

### 7. Memory, Private Cloud Backup (Convex) & Community Marketplace
- **Memory:** NEURA remembers your preferences (like your favorite browser or research format) and shows **Applied Memory** chips on every plan so you can see why it made a choice. It automatically blocks passwords, API keys, and other secrets from ever being saved.
- **Private Cloud Backup (Convex):** Everything stays local on your machine by default. If you turn on cloud sync, NEURA shows you a full diff preview before uploading anything, and any restored memories stay unapproved until you review them.
- **Community Marketplace:** Browse workflows shared by other users, check 1-to-5 star ratings, and inspect every step and permission in a review drawer before importing anything into your workspace.

### 8. Activity & Health, Cmd+K Palette, Floating HUD & Emergency Stop
- **Activity & Health:** A clean audit log (with secrets scrubbed out) plus circuit-breaker health checks for every service.
- **Cmd+K Command Palette:** Press `Cmd+K` anywhere in the app to jump to a tab, run a saved workflow, or trigger a quick action from your keyboard.
- **Floating Companion HUD:** Press `Cmd+Shift+Space` to summon a compact, always-on-top mini window over your other apps.
- **Emergency Stop:** Tap `ESC` twice (`ESC x2`) or press `Cmd+Shift+Esc` at any moment to immediately cancel active runs, stop voice playback, and pause automation.

## Clean Share: Supported Laptops & How to Use It

Clean Share uses Apple's native `ScreenCaptureKit` to open a clean copy of your display (`NEURA - Clean Share`) with all NEURA windows removed, so you can keep using NEURA locally during a presentation without anyone else seeing it.

### Laptop Compatibility

| Laptop / OS | Clean Share Support | Details |
| --- | --- | --- |
| **Apple Silicon Macs (M1, M2, M3, M4)** on **macOS 14 Sonoma or newer** | **Supported** | Native 30 FPS GPU window via ScreenCaptureKit. Built and tested on Apple Silicon. |
| **Intel Macs** on **macOS 14 Sonoma or newer** | **Supported (Universal Build)** | Supported via the universal macOS build (`npm run package:mac`), though not yet live-tested on a physical Intel Mac. |
| **Older Macs (macOS 13 Ventura or earlier)** | **Not supported** | Apple's ScreenCaptureKit filtering APIs require macOS 14+. Instant hide (`Cmd+Shift+H`) still works. |
| **Windows & Linux laptops** | **Not supported yet** | Clean Share is macOS-only for now because it relies on Apple ScreenCaptureKit. The NEURA UI, Workflow Studio, Playwright browser automation, and instant hide (`Ctrl+Shift+H`) all work on Windows and Linux. |

```mermaid
flowchart LR
  Desktop["Your Mac Desktop"] --> Local["Your Screen (NEURA stays visible and interactive)"]
  Desktop --> SCK["Apple ScreenCaptureKit (filters out NEURA windows)"]
  SCK --> CleanWin["Shareable Window: NEURA - Clean Share (30 FPS)"]
  CleanWin --> Meet["Zoom / Google Meet / Discord / Teams / OBS"]
```

### How to Use Clean Share in Zoom, Google Meet, Discord, Teams, or OBS

1. Open **Settings -> Privacy Mode & Clean Share** (or press **`Cmd+Shift+S`**).
2. If macOS asks for **Screen Recording** permission, turn it on in **System Settings -> Privacy & Security -> Screen Recording**, then **quit and restart NEURA** so macOS applies the permission.
3. Choose the display you want to present and click **Start Clean Share**. A separate window titled **`NEURA - Clean Share`** will open.
4. In **Zoom, Google Meet, Discord, Microsoft Teams, or OBS**, click **Share Screen** and pick **Share Window** (do **not** pick *Entire Screen*), then select **`NEURA - Clean Share`**.
5. Keep using NEURA's Dashboard, Floating HUD (`Cmd+Shift+Space`), or `Cmd+K` palette on your Mac as usual. Your audience only sees your clean desktop.

### Keyboard Shortcuts
- **`Cmd+Shift+A`** - Global Screen-Region Snip (drag any area of your screen for an instant grounded answer card)
- **`Cmd+Shift+Space`** - Toggle the Floating Companion HUD (Assistant + Meeting Copilot tabs)
- **`Cmd+K`** - Open the Command Palette (jump to any tab, start Shadow Mode, or run a saved workflow)
- **`Cmd+Shift+S`** - Start or stop Clean Share (`NEURA - Clean Share`)
- **`Cmd+Shift+H`** (or **`Ctrl+Shift+H`** on Windows/Linux) - Instantly hide or bring back all NEURA windows
- **`Cmd+Shift+P`** - Toggle Privacy Mode (`setContentProtection` across assistant windows)
- **`ESC x2`** or **`Cmd+Shift+Esc`** - Emergency Stop (immediately cancels runs, voice, Shadow Mode, and schedules)

### Honest macOS Privacy Notes
- On macOS 14 and 15+, Apple's `setContentProtection(true)` flag is best-effort only: modern entire-screen sharing in Chrome, Zoom, or OBS can ignore it. Always use **Clean Share** (window share) or **`Cmd+Shift+H`** when you need reliable privacy.
- If Screen Recording permission is turned off, a monitor disconnects, or filtering cannot be verified, `neura-clean-share` pauses and shows a neutral placeholder screen instead of leaking an unfiltered view.
- Clean Share's compiled Swift binary, display picker, and exclusion filter have been tested locally on Apple Silicon (macOS arm64). You should do a quick test call on your own meeting app before presenting live.

## App Screenshots

| Main Dashboard & Plan Review | Teach Once & Visual Workflow Studio |
| --- | --- |
| ![NEURA Desktop Dashboard](./docs/screenshots/dashboard.png) | ![NEURA Workflow Studio](./docs/screenshots/workflow-studio.png) |

| Privacy Mode & Native Clean Share | Screen Vision & Live Watch |
| --- | --- |
| ![NEURA Privacy Mode & Clean Share](./docs/screenshots/privacy-mode.png) | ![NEURA Screen Vision](./docs/screenshots/screen-vision.png) |

| Voice Console & Optional Wake-Word | Memory & Private Cloud Backup (Convex) |
| --- | --- |
| ![NEURA Voice Console](./docs/screenshots/voice-console.png) | ![NEURA Memory & Private Backup](./docs/screenshots/memory-backup.png) |

| Community Marketplace (Ratings & Inspect) | Activity Log & System Health |
| --- | --- |
| ![NEURA Community Marketplace](./docs/screenshots/marketplace.png) | ![NEURA Activity & System Health](./docs/screenshots/activity-health.png) |

| Cmd+K Command Palette | Floating Companion HUD |
| --- | --- |
| ![NEURA Command Palette](./docs/screenshots/command-palette.png) | ![NEURA Floating Overlay HUD](./docs/screenshots/floating-overlay.png) |

## Getting Started

### Requirements
- **Node.js 24+** and **npm**
- **macOS 14+** for the native Swift helpers (`neura-window` and `neura-clean-share`). The Playwright browser, Workflow Studio, folder tools, and UI also run on Windows and Linux.
- **Python 3.9+** (optional, only if you want to run `runtime/local_engine.py`).

### Clone & Launch the Desktop App

```sh
git clone https://github.com/ayush-khatode/neura-ai
cd neura-ai
npm ci
npm run desktop
```

This compiles the two native macOS Swift helpers (`desktop/mac/neura-window` and `desktop/mac/neura-clean-share`), builds the Electron main/preload bundles and React UI, and opens NEURA.

### Optional API Keys

Copy `.env.example` to `.env.local` (gitignored), or paste your keys directly inside **Settings** (Electron encrypts them in your OS keychain via `safeStorage`):

- `VITE_CONVEX_URL` / `CONVEX_DEPLOYMENT`: Connects live Convex PrivateSync backup, Community Marketplace, and backend actions.
- `GEMINI_API_KEY`: Enables Gemini Vision screen analysis and AI action planning.
- `ASSEMBLYAI_API_KEY`: Enables push-to-talk voice transcription.
- `SENTRY_DSN`: Optional and off by default. Turns on secret-scrubbed crash reporting.

You do **not** need any API keys just to try NEURA. Leaving them blank still lets you use the built-in Switchboard demo browser, Workflow Studio, Teach & Replay, local Memory, and Local Inspector.

### Run the Web Landing Page + Convex Dev (Optional)

```sh
npx convex dev   # Terminal 1
npm run dev      # Terminal 2
```

### Packaging Targets

```sh
npm run package:mac   # macOS .dmg / .zip via electron-builder.yml
npm run package:win   # Windows NSIS / portable via electron-builder.yml
```

*Note: `electron-builder.yml` is configured for macOS and Windows, and the desktop bundle plus Swift helpers have been built and verified locally on Apple Silicon macOS. Signed/notarized `.dmg` and Windows `.exe` installers have not been built in CI yet.*

## Tests & Verification

```sh
npm run build           # TypeScript check + web and landing page build
npm run build:desktop   # macOS Swift helpers + Electron main/preload + Desktop UI
npm test                # 42 Vitest suites (313 tests)
npm run test:py         # 7 Python loopback runtime tests
npm run verify          # 8-point release and secret-hygiene check
```

## Known Limitations

- macOS **Screen Recording**, **Accessibility**, **Microphone**, and **Automation** permissions must be granted manually in System Settings (and Electron needs a restart after enabling Screen Recording).
- Signed/notarized `.dmg` installers and physical Windows/Linux machine runs have not been verified yet.
- Multi-user OAuth login is not wired yet; Convex data isolation currently uses SHA-256 session tokens and local PBKDF2 pairing codes.

## Links & Docs

- **GitHub Repo:** [https://github.com/ayush-khatode/neura-ai](https://github.com/ayush-khatode/neura-ai)
- **Author:** [@ayush-khatode](https://github.com/ayush-khatode)
- [BUILDBREAK.md](./BUILDBREAK.md) - Which Build Break partners NEURA uses and where
- [hackathon.md](./hackathon.md) - Chronological Build Break build log
- [ARCHITECTURE.md](./ARCHITECTURE.md) - System design, module map, and security boundaries
- [PROGRESS.md](./PROGRESS.md) - Day-by-day build progress with code screenshots
- [DEMO_SCRIPT.md](./DEMO_SCRIPT.md) - 3-minute live demo walkthrough
- [CONTRIBUTING.md](./CONTRIBUTING.md) - Local dev setup and PR checklist
- [SECURITY.md](./SECURITY.md) - Security model and reporting
