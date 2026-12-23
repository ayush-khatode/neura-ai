# Hackathon log

- **Project:** Neura
- **Event:** Build Break
- **What it does:** Records and saves six actions for a synthetic sales report, with a separate voice transcription test.
- **Live app:** not deployed
- **Repo:** https://github.com/ayushonwork15-sys/neura
- **Frontend:** not deployed
- **Convex deployment:** https://hip-ibis-577.ap-southeast-2.convex.cloud
- **Components:** none
- **Partner stack:** convex, assemblyai
- **Convex features:** schema, indexes, realtime queries, mutations, actions, crons
- **Auth:** none
- **AI models:** universal-3-6-pro
- **Started:** 2026-12-23T08:34:00Z
- **Last updated:** 2026-12-23T08:34:00Z

## Partner evidence

- **Convex:** Stores session-scoped workflows with version checks and scheduled cleanup (`convex/schema.ts`, `convex/workflows.ts`, `convex/crons.ts`, `src/App.tsx`).
- **AssemblyAI:** Transcribes short voice clips through a quota-limited backend action (`convex/voice.ts`, `convex/voiceQuota.ts`, `server/assemblyai.ts`, `src/Voice.tsx`).

## Log

### 2026-12-23 - working tree

Built the sales workspace and recorded real control choices into a versioned workflow. Checked the INR 30,000 and INR 36,000 fixtures, both grouping choices, refresh, replacement and separate browser sessions against a development deployment (`src/report.ts`, `src/Sales.tsx`, `src/recipe.ts`, `e2e/day1.spec.ts`). Verified live transcription of a synthetic “Run daily sales” clip with `scripts/check-voice.mjs`. Replay and command execution remain future work.
