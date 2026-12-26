'use node'

import { ConvexError, v } from 'convex/values'
import { action, env } from './_generated/server'
import { analyzeScreen as runScreenAnalysis } from '../desktop/core/screenAnalyzer'

const MAX_IMAGE_BYTES = 8 * 1024 * 1024

const elementBoundsValidator = v.object({
  x: v.number(),
  y: v.number(),
  width: v.number(),
  height: v.number(),
})

const detectedElementValidator = v.object({
  label: v.string(),
  role: v.string(),
  confidence: v.number(),
  hint: v.optional(v.string()),
  bounds: v.optional(elementBoundsValidator),
})

export const analyzeScreen = action({
  args: {
    imageBase64: v.string(),
    sourceName: v.string(),
    question: v.optional(v.string()),
  },
  returns: v.object({
    sourceName: v.string(),
    capturedAt: v.number(),
    summary: v.string(),
    answer: v.string(),
    visibleApps: v.array(v.string()),
    detectedErrors: v.array(v.string()),
    suggestedActions: v.array(v.string()),
    elements: v.array(detectedElementValidator),
    provider: v.string(),
  }),
  handler: async (_ctx, { imageBase64, sourceName, question }) => {
    const convexEnv = env as typeof env & { readonly GEMINI_API_KEY?: string }
    const apiKey = convexEnv.GEMINI_API_KEY?.trim()
    if (!apiKey) {
      throw new ConvexError('Gemini Vision is not configured yet.')
    }

    const trimmedImage = imageBase64.trim()
    if (!trimmedImage) {
      throw new ConvexError('Screenshot image payload is required.')
    }

    if (Buffer.byteLength(trimmedImage, 'utf8') > MAX_IMAGE_BYTES) {
      throw new ConvexError('Screenshot image exceeds the 8 MB limit.')
    }

    try {
      const result = await runScreenAnalysis({
        sourceName: sourceName.trim() || 'Screen Capture',
        image: trimmedImage,
        question: question?.trim() || undefined,
        provider: 'gemini',
        model: 'gemini-3.5-flash-lite',
        apiKey,
      })

      return {
        sourceName: result.sourceName,
        capturedAt: result.capturedAt,
        summary: result.summary,
        answer: result.answer,
        visibleApps: result.visibleApps ?? [],
        detectedErrors: result.detectedErrors ?? [],
        suggestedActions: result.suggestedActions ?? [],
        elements: result.elements.map((el) => ({
          label: el.label,
          role: el.role,
          confidence: el.confidence,
          ...(el.hint !== undefined ? { hint: el.hint } : {}),
          ...(el.bounds !== undefined ? { bounds: el.bounds } : {}),
        })),
        provider: result.provider,
      }
    } catch (err) {
      if (err instanceof ConvexError) throw err
      const message = err instanceof Error ? err.message : 'Screen analysis failed.'
      throw new ConvexError(message.replaceAll(apiKey, '[REDACTED]'))
    }
  },
})
