'use node'

import { ConvexError, v } from 'convex/values'
import { internal } from './_generated/api'
import { action, env } from './_generated/server'
import { isVoiceClip } from '../src/wav'
import { transcribeClip } from '../server/assemblyai'

export const transcribe = action({
  args: { audio: v.bytes() },
  returns: v.object({ text: v.string() }),
  handler: async (ctx, { audio }): Promise<{ text: string }> => {
    if (!isVoiceClip(audio)) {
      throw new ConvexError('Use a mono 16 kHz PCM16 WAV clip of up to five seconds.')
    }
    const key = env.ASSEMBLYAI_API_KEY?.trim()
    if (!key) throw new ConvexError('Voice transcription is not configured yet.')
    await ctx.runMutation(internal.voiceQuota.reserve, {})
    return { text: await transcribeClip(audio, key) }
  },
})
