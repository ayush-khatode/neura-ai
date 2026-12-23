import { ConvexError, v } from 'convex/values'
import { env, internalMutation } from './_generated/server'

// Atomically reserve capacity before a paid request. Failed requests count
// too, as they may have reached the provider before timing out.
export const reserve = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const now = Date.now()
    const utcDay = Math.floor(now / 86_400_000)
    const limit = Number(env.VOICE_DAILY_LIMIT ?? '30')
    const quota = await ctx.db.query('voiceQuota').unique()
    const daily = quota?.utcDay === utcDay ? quota.daily : 0
    if (!Number.isSafeInteger(limit) || daily >= limit) {
      throw new ConvexError('The daily voice limit has been reached. Try again tomorrow.')
    }
    if (quota && now < quota.nextAt) {
      throw new ConvexError('Please wait five seconds between voice requests.')
    }
    const next = { utcDay, daily: daily + 1, nextAt: now + 5000 }
    if (quota) await ctx.db.replace('voiceQuota', quota._id, next)
    else await ctx.db.insert('voiceQuota', next)
    return null
  },
})
