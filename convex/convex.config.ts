import { defineApp } from 'convex/server'
import { v } from 'convex/values'

export default defineApp({
  env: {
    ASSEMBLYAI_API_KEY: v.optional(v.string()),
    VOICE_DAILY_LIMIT: v.optional(v.string()),
    GEMINI_API_KEY: v.optional(v.string()),
  },
})
