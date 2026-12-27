import { describe, expect, it } from 'vitest'
import { generateExecutionPlan } from './planner'
import {
  VOICE_CONTEXT_TTL_MS,
  createEmptyVoiceContext,
  formatVoiceContextBadge,
  isStopListeningCommand,
  resolveFollowUpVoiceCommand,
} from './voiceFollowUp'

describe('voiceFollowUp conversational context and continuous voice routing', () => {
  it('handles multi-turn Brave + YouTube -> follow-up video search seamlessly', async () => {
    const t0 = 1_700_000_000_000

    // Turn 1: User opens Brave and opens a new tab to YouTube
    const turn1 = resolveFollowUpVoiceCommand(
      'open the brave and open the new tab youtube',
      createEmptyVoiceContext(t0),
      null,
      t0,
    )
    expect(turn1.rewritten).toBe(false)
    expect(turn1.nextContext.lastBrowser).toBe('Brave Browser')
    expect(turn1.nextContext.lastSite).toBe('youtube')
    expect(formatVoiceContextBadge(turn1.nextContext)).toBe('Brave Browser · youtube')

    // Verify planner generates a real YouTube browser_tab plan for Turn 1
    const plan1 = await generateExecutionPlan({
      goal: turn1.resolvedCommand,
      provider: 'direct',
    })
    expect(plan1.steps.some((s) => s.tool === 'browser_tab' && s.params?.url === 'https://www.youtube.com')).toBe(
      true,
    )

    // Turn 2: User says a follow-up search without mentioning Brave or YouTube again
    const turn2 = resolveFollowUpVoiceCommand(
      'search a specific video react 19 tutorial',
      turn1.nextContext,
      null,
      t0 + 4_000,
    )
    expect(turn2.rewritten).toBe(true)
    expect(turn2.resolvedCommand).toBe('Open Brave Browser and search youtube for react 19 tutorial')
    expect(turn2.nextContext.lastBrowser).toBe('Brave Browser')
    expect(turn2.nextContext.lastSite).toBe('youtube')

    // Verify planner generates a real YouTube browser_search plan for Turn 2
    const plan2 = await generateExecutionPlan({
      goal: turn2.resolvedCommand,
      provider: 'direct',
    })
    expect(
      plan2.steps.some(
        (s) =>
          s.tool === 'browser_search' &&
          s.params?.app === 'Brave Browser' &&
          s.params?.site === 'youtube' &&
          s.params?.query === 'react 19 tutorial',
      ),
    ).toBe(true)
  })

  it('supports follow-up tab switches and GitHub searches in the active browser', () => {
    const t0 = 1_700_000_000_000
    const turn1 = resolveFollowUpVoiceCommand('open brave', createEmptyVoiceContext(t0), null, t0)
    expect(turn1.nextContext.lastBrowser).toBe('Brave Browser')

    const turn2 = resolveFollowUpVoiceCommand('open new tab github', turn1.nextContext, null, t0 + 2_000)
    expect(turn2.rewritten).toBe(true)
    expect(turn2.resolvedCommand).toBe('Open Brave Browser and go to github')
    expect(turn2.nextContext.lastSite).toBe('github')

    const turn3 = resolveFollowUpVoiceCommand('search for convex', turn2.nextContext, null, t0 + 4_000)
    expect(turn3.rewritten).toBe(true)
    expect(turn3.resolvedCommand).toBe('Open Brave Browser and search github for convex')
  })

  it('uses live frontmost macOS browser info when no prior voice turn exists', () => {
    const t0 = 1_700_000_000_000
    const res = resolveFollowUpVoiceCommand(
      'play lofi beats',
      createEmptyVoiceContext(t0),
      {
        appName: 'Brave Browser',
        bundleId: 'com.brave.Browser',
        windowTitle: 'YouTube - Brave',
        displayWidth: 1470,
        displayHeight: 956,
        scaleFactor: 2,
      },
      t0,
    )
    expect(res.rewritten).toBe(true)
    expect(res.resolvedCommand).toBe('Open Brave Browser and search youtube for lofi beats')
  })

  it('expires stale context after VOICE_CONTEXT_TTL_MS', () => {
    const t0 = 1_700_000_000_000
    const stale = {
      lastBrowser: 'Brave Browser' as const,
      lastSite: 'youtube' as const,
      lastApp: 'Brave Browser',
      lastCommand: 'open brave and go to youtube',
      updatedAt: t0,
    }
    const res = resolveFollowUpVoiceCommand('search react 19', stale, null, t0 + VOICE_CONTEXT_TTL_MS + 1_000)
    expect(res.rewritten).toBe(false)
    expect(res.resolvedCommand).toBe('search react 19')
  })

  it('recognizes hands-free stop listening voice commands', () => {
    expect(isStopListeningCommand('stop listening')).toBe(true)
    expect(isStopListeningCommand('NEURA stop voice mode.')).toBe(true)
    expect(isStopListeningCommand('turn off continuous voice')).toBe(true)
    expect(isStopListeningCommand('go to sleep')).toBe(true)
    expect(isStopListeningCommand('search youtube for sleep music')).toBe(false)
  })
})
