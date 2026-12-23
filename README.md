# Neura

Teach a daily sales report by demonstrating six actions in a browser. Neura stores the steps and grouping choice so you can inspect them after refreshing.

## Try the demo

1. Choose Dataset A, then **Start teaching**.
2. Select **Open report**, **Paid only** and **Hide notes**. Choose **By region** or **By channel**.
3. Choose **Create chart** and **Preview draft**. Dataset A has four paid orders worth ₹30,000. Dataset B has five worth ₹36,000.
4. Select **Finish teaching**, name the workflow and save. Refresh to check the version and steps. Replacing a saved workflow requires confirmation.
5. Open **Saved workflow → Reset demo** to clear the session. **Voice test** transcribes a separate short recording.

The current release records actions within the sample workspace. Automatic replay, voice-triggered execution and OS-level control are outside this release. No email is sent.

## Run locally

Use Node.js 24, npm and a separate Convex development project.

```sh
npm ci
npx convex dev
```

Keep Convex running. It writes the deployment and client URL to the ignored .env.local file. In another terminal run the following.

```sh
npm run dev
```

Voice is optional. Set ASSEMBLYAI_API_KEY in the Convex deployment's environment variables. Keep it out of the frontend, repository and VITE_* variables. Set VOICE_DAILY_LIMIT to 0 to disable the feature. It defaults to 30 transcriptions per UTC day across the deployment with a five-second cooldown. Requests may incur provider charges.

## Verify

```sh
npm test
npm run build
npm run test:e2e
```

End-to-end tests use installed Chrome, a temporary browser context and the configured development deployment. They create synthetic workflows that expire. For a hosted preview, set E2E_URL to its absolute URL including the trailing slash. To test speech explicitly with a non-sensitive mono 16 kHz PCM16 WAV up to five seconds long, use `node --env-file=.env.local scripts/check-voice.mjs sample.wav`. This sends a real clip to AssemblyAI through a Convex action.

## Demo boundaries

- Use synthetic data only. The parser accepts the two bundled unquoted CSV files. This is a browser-session demo without accounts.
- Convex stores a hash of a browser token, the workflow name, ordered steps, version and timestamp. The token in local storage grants access. Other tabs sharing this browser origin can access it. A scheduled job removes old workflows after roughly 24 hours.
- The recorder only captures supported report actions. Voice test requests microphone permission separately, then sends the clip to AssemblyAI via Convex. Neura does not write audio or transcripts to its database.
- The hosted development preview uses GitHub Pages. Build with the intended public VITE_CONVEX_URL, then publish only dist/ to the gh-pages branch. Deploy the matching Convex functions separately. No server secrets belong in static assets.
