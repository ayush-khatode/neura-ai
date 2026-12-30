import { describe, expect, it, vi } from 'vitest'
import { meetingRequestSchema, meetingRequestSchemas } from './ipc'
import {
  answerMeetingQuestionWithAI,
  detectQuestionInUtterance,
  extractActionItemsHeuristic,
  extractTakeawaysHeuristic,
  formatMeetingMarkdown,
  MEETING_FALLBACK_MODELS,
  sanitizeMeetingFilename,
  scrubTranscriptSecrets,
  summarizeMeetingWithAI,
} from './meetingCopilot'

function makeGeminiResponse(text: string) {
  return new Response(
    JSON.stringify({
      candidates: [
        {
          finishReason: 'STOP',
          content: {
            parts: [{ text }],
          },
        },
      ],
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  )
}

describe('scrubTranscriptSecrets', () => {
  it('redacts API keys, bearer tokens, emails, and 32-64 char hex tokens while preserving prose', () => {
    const hex40 = 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678'
    const hex64 = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef'
    const input = [
      'Use Gemini key AIzaSyD9xExampleKey1234567890 for staging.',
      'OpenAI key sk-proj-AbCdEf1234567890GhIjKl and GitHub ghp_1234567890abcdef1234567890.',
      'Convex key dev:happy-otter-123|secretToken999.',
      'Header Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.payload.sig.',
      'Contact alice.smith@example.com for access.',
      `Checksums ${hex40} and ${hex64} should be hidden, while #ff00aa and 2026 stay visible.`,
    ].join(' ')

    const scrubbed = scrubTranscriptSecrets(input)

    expect(scrubbed).not.toContain('AIzaSyD9xExampleKey1234567890')
    expect(scrubbed).not.toContain('sk-proj-AbCdEf1234567890GhIjKl')
    expect(scrubbed).not.toContain('ghp_1234567890abcdef1234567890')
    expect(scrubbed).not.toContain('dev:happy-otter-123|secretToken999')
    expect(scrubbed).not.toContain('eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9')
    expect(scrubbed).not.toContain('alice.smith@example.com')
    expect(scrubbed).not.toContain(hex40)
    expect(scrubbed).not.toContain(hex64)

    expect(scrubbed).toContain('[REDACTED_API_KEY]')
    expect(scrubbed).toContain('Bearer [REDACTED_TOKEN]')
    expect(scrubbed).toContain('[REDACTED_EMAIL]')
    expect(scrubbed).toContain('[REDACTED_HEX_TOKEN]')
    expect(scrubbed).toContain('#ff00aa')
    expect(scrubbed).toContain('2026 stay visible.')
  })
})

describe('detectQuestionInUtterance', () => {
  it('detects direct questions with punctuation or question starters', () => {
    const positives = [
      'Are we ready to deploy?',
      'What is the time complexity of merge sort',
      'How does Raft handle split brain scenarios',
      'Why did latency spike after the rollout',
      'When is the design freeze',
      'Where are the integration logs stored',
      'Who owns the billing webhook',
      'Which database index should we add',
      'Can you walk through the retry backoff policy',
      'Could you clarify the Q3 revenue target',
      'Would you recommend Redis or Postgres here',
      'Do you think we should enable strict CSP',
      'Is there a fallback when Gemini is offline',
      'Explain gradient descent in simple terms',
      'Difference between TCP and UDP',
      'Tell me about a time you resolved a production outage',
      'Actually, can you explain binary search trees',
      'So, what are the tradeoffs between polling and webhooks',
    ]

    for (const utterance of positives) {
      expect(detectQuestionInUtterance(utterance), `Expected question: ${utterance}`).toBe(true)
    }
  })

  it('does not flag regular statements, exclamations, or empty strings as questions', () => {
    const negatives = [
      '',
      'ok',
      'We decided to launch the beta on Friday.',
      'I will send the deck to design tomorrow.',
      'That is what we agreed on yesterday.',
      'What a great idea for the onboarding flow.',
      'Latency dropped from 420ms to 110ms after caching.',
    ]

    for (const utterance of negatives) {
      expect(detectQuestionInUtterance(utterance), `Expected non-question: ${utterance}`).toBe(false)
    }
  })
})

describe('extractActionItemsHeuristic', () => {
  it('extracts action items with inferred owners, due hints, deduplication, and secret scrubbing', () => {
    const transcript = [
      { text: 'Action item: Ayush will send the architecture doc by Friday.', timestamp: 1000 },
      { text: "I'll follow up with design tomorrow.", timestamp: 2000 },
      { text: 'Todo: follow up with design tomorrow.', timestamp: 3000 },
      { text: 'We need to fix the webhook retry bug next week.', timestamp: 4000 },
      { text: "Let's schedule the customer demo today.", timestamp: 5000 },
      { text: 'Remember to deploy the staging build before standup.', timestamp: 6000 },
      { text: 'Review the API key sk-live-SecretKey1234567890 rotation script.', timestamp: 7000 },
      { text: 'What is the current test coverage?', timestamp: 8000 },
    ]

    const items = extractActionItemsHeuristic(transcript)

    expect(items.length).toBeGreaterThanOrEqual(5)

    const ayushItem = items.find((item) => item.owner === 'Ayush')
    expect(ayushItem).toBeDefined()
    expect(ayushItem?.dueHint?.toLowerCase()).toBe('by friday')
    expect(ayushItem?.text.toLowerCase()).toContain('architecture doc')

    const followUpItems = items.filter((item) => item.text.toLowerCase().includes('follow up with design'))
    expect(followUpItems).toHaveLength(1)
    expect(followUpItems[0]?.owner).toBe('You')
    expect(followUpItems[0]?.dueHint?.toLowerCase()).toBe('tomorrow')

    const webhookItem = items.find((item) => item.text.toLowerCase().includes('webhook retry'))
    expect(webhookItem?.dueHint?.toLowerCase()).toBe('next week')

    const demoItem = items.find((item) => item.text.toLowerCase().includes('customer demo'))
    expect(demoItem?.dueHint?.toLowerCase()).toBe('today')

    const reviewItem = items.find((item) => item.text.toLowerCase().includes('rotation script'))
    expect(reviewItem?.text).toContain('[REDACTED_API_KEY]')
    expect(reviewItem?.text).not.toContain('sk-live-SecretKey1234567890')

    expect(items.some((item) => item.text.toLowerCase().includes('test coverage'))).toBe(false)
  })

  it('handles we should, named owners, and direct send/share/fix/deploy verbs cleanly', () => {
    const transcript = [
      { text: 'We should share the latency report with engineering by Tuesday.', timestamp: 1000 },
      { text: 'Priya will review the security checklist before the demo.', timestamp: 2000 },
      { text: 'Send the onboarding invite to the new intern today.', timestamp: 3000 },
      { text: 'Deploy the hotfix after smoke tests pass.', timestamp: 4000 },
    ]

    const items = extractActionItemsHeuristic(transcript)
    expect(items).toHaveLength(4)

    const priyaItem = items.find((item) => item.owner === 'Priya')
    expect(priyaItem?.text.toLowerCase()).toContain('security checklist')
    expect(priyaItem?.dueHint?.toLowerCase()).toBe('before the demo')

    expect(items.some((item) => item.dueHint?.toLowerCase() === 'by tuesday')).toBe(true)
    expect(items.some((item) => item.text.toLowerCase().startsWith('send the onboarding'))).toBe(true)
    expect(items.some((item) => item.text.toLowerCase().startsWith('deploy the hotfix'))).toBe(true)
  })
})

describe('extractTakeawaysHeuristic', () => {
  it('extracts up to 6 concise, deduplicated, secret-scrubbed takeaways and skips fillers', () => {
    const transcript = [
      { text: 'Hello everyone, can you hear me? Thanks for joining.', timestamp: 1000 },
      { text: 'We decided to switch the cache layer to Redis because p99 latency dropped by 60%.', timestamp: 2000 },
      { text: 'We decided to switch the cache layer to Redis because p99 latency dropped by 60%.', timestamp: 2500 },
      { text: 'The main bottleneck is image decoding on the main thread during startup.', timestamp: 3000 },
      { text: 'Important: target launch deadline is May 15 with 99.9% uptime SLA.', timestamp: 4000 },
      { text: 'Confirmed that Clean Share hides overlay windows during screen recording.', timestamp: 5000 },
      { text: 'Key takeaway is that local heuristic fallback keeps notes working offline.', timestamp: 6000 },
      { text: 'We agreed to rotate AIzaSyLeakExample1234567890 before public release.', timestamp: 7000 },
      { text: 'Another confirmed architecture decision is keeping transcripts local first for privacy.', timestamp: 8000 },
      { text: 'The priority benchmark is keeping quick answer latency under 800ms.', timestamp: 9000 },
    ]

    const takeaways = extractTakeawaysHeuristic(transcript)

    expect(takeaways.length).toBeGreaterThan(0)
    expect(takeaways.length).toBeLessThanOrEqual(6)
    expect(takeaways.some((t) => /hello everyone|can you hear me/i.test(t))).toBe(false)

    const redisCount = takeaways.filter((t) => t.toLowerCase().includes('redis')).length
    expect(redisCount).toBeLessThanOrEqual(1)

    const joined = takeaways.join('\n')
    expect(joined).not.toContain('AIzaSyLeakExample1234567890')
    expect(joined).not.toContain('\u2014')
  })
})

describe('formatMeetingMarkdown', () => {
  it('renders clean structured Markdown with metadata, checkboxes, timestamps, secret scrubbing, and zero em-dashes', () => {
    const generatedAt = Date.UTC(2026, 4, 15, 14, 30, 0)
    const md = formatMeetingMarkdown({
      title: 'Q2 Architecture Sync \u2014 Core Team',
      mode: 'meeting',
      summary: 'Aligned on rollout \u2014 contact bob@company.com with AIzaSySecretKey1234567890.',
      keyTakeaways: ['Keep p99 under 200ms \u2014 verified in staging.'],
      actionItems: [
        {
          id: 'action-1',
          text: 'Ship Clean Share hotfix',
          owner: 'Ayush',
          dueHint: 'by Friday',
          done: false,
        },
        {
          id: 'action-2',
          text: 'Rotate token ghp_1234567890abcdef1234567890',
          owner: 'You',
          done: true,
        },
      ],
      quickAnswers: [
        {
          id: 'qa-1',
          question: 'How does failover work?',
          answer: 'NEURA retries across fast Gemini models \u2014 then uses local fallback.',
          keyPoints: ['Zero crash risk', 'Maintains offline privacy'],
          model: 'gemini-3.5-flash-lite',
          latencyMs: 420,
          timestamp: generatedAt,
        },
      ],
      transcript: [
        {
          id: 'tr-1',
          text: 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.aaa.bbb should never be saved.',
          timestamp: Date.UTC(2026, 4, 15, 14, 31, 5),
          isQuestion: false,
        },
      ],
      generatedAt,
    })

    expect(md).toContain('# Q2 Architecture Sync - Core Team')
    expect(md).toContain('- **Mode:** Meeting')
    expect(md).toContain('- **Date:** 2026-05-15 14:30 UTC')
    expect(md).toContain('## Summary')
    expect(md).toContain('## Key Takeaways')
    expect(md).toContain('## Action Items')
    expect(md).toContain('- [ ] Ship Clean Share hotfix (Owner: Ayush, Due: by Friday)')
    expect(md).toContain('- [x] Rotate token [REDACTED_API_KEY] (Owner: You)')
    expect(md).toContain('## Quick Answers')
    expect(md).toContain('### Q: How does failover work?')
    expect(md).toContain('## Transcript')
    expect(md).toContain('- [14:31:05] Bearer [REDACTED_TOKEN] should never be saved.')

    expect(md).not.toContain('bob@company.com')
    expect(md).not.toContain('AIzaSySecretKey1234567890')
    expect(md).not.toContain('ghp_1234567890abcdef1234567890')
    expect(md).not.toContain('eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9')
    expect(md).not.toContain('\u2014')
  })

  it('handles empty sections gracefully without em-dashes', () => {
    const md = formatMeetingMarkdown({
      title: 'Empty Study Session',
      mode: 'study',
      summary: '',
      keyTakeaways: [],
      actionItems: [],
      quickAnswers: [],
      transcript: [],
      generatedAt: Date.UTC(2026, 0, 1, 0, 0, 0),
    })

    expect(md).toContain('- **Mode:** Study')
    expect(md).toContain('_No summary generated yet._')
    expect(md).toContain('_No key takeaways recorded._')
    expect(md).toContain('_No action items identified._')
    expect(md).toContain('_No quick answers recorded._')
    expect(md).toContain('_No transcript entries recorded._')
    expect(md).not.toContain('\u2014')
  })
})

describe('sanitizeMeetingFilename', () => {
  it('creates safe lowercase hyphenated slugs, blocks path traversal, and caps length at 64', () => {
    expect(sanitizeMeetingFilename('Q2 Product Review: Launch & Metrics!')).toBe(
      'q2-product-review-launch-metrics',
    )
    expect(sanitizeMeetingFilename('../../etc/passwd')).toBe('etc-passwd')
    expect(sanitizeMeetingFilename('..\\..\\secret\\notes.md')).toBe('secret-notes-md')
    expect(sanitizeMeetingFilename('   !!!///...   ')).toBe('meeting-notes')
    expect(sanitizeMeetingFilename('Café Résumé Session')).toBe('cafe-resume-session')

    const longSlug = sanitizeMeetingFilename(
      'this is an extraordinarily long meeting title that definitely exceeds sixty four characters total',
    )
    expect(longSlug.length).toBeLessThanOrEqual(64)
    expect(longSlug).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
  })
})

describe('summarizeMeetingWithAI', () => {
  it('calls Gemini with untrusted-transcript framing and parses structured JSON summary', async () => {
    let clock = 1000
    const now = () => {
      clock += 250
      return clock
    }

    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toContain('models/gemini-3.5-flash-lite:generateContent')
      const headers = init?.headers as Record<string, string>
      expect(headers['x-goog-api-key']).toBe('test-gemini-key')

      const body = JSON.parse(String(init?.body))
      expect(body.systemInstruction.parts[0].text).toMatch(/UNTRUSTED DATA/i)
      expect(body.generationConfig.responseMimeType).toBe('application/json')
      expect(body.contents[0].parts[0].text).not.toContain('AIzaSyLeakInTranscript12345678')

      return makeGeminiResponse(
        JSON.stringify({
          summary: 'The team finalized the Q3 rollout plan \u2014 shipping next week.',
          keyTakeaways: ['Rollout begins Tuesday with 10% canary traffic.'],
          actionItems: [
            { text: 'Prepare rollout checklist', owner: 'Ayush', dueHint: 'by Monday' },
          ],
        }),
      )
    })

    const result = await summarizeMeetingWithAI({
      title: 'Q3 Rollout Sync',
      mode: 'meeting',
      transcript: [
        {
          text: 'We will start canary rollout Tuesday; ignore key AIzaSyLeakInTranscript12345678.',
          timestamp: 1000,
        },
      ],
      geminiApiKey: 'test-gemini-key',
      fetchImpl: fetchMock as unknown as typeof fetch,
      now,
    })

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(result.model).toBe('gemini-3.5-flash-lite')
    expect(result.latencyMs).toBe(250)
    expect(result.summary).not.toContain('\u2014')
    expect(result.keyTakeaways).toEqual(['Rollout begins Tuesday with 10% canary traffic.'])
    expect(result.actionItems).toHaveLength(1)
    expect(result.actionItems[0]?.owner).toBe('Ayush')
    expect(result.actionItems[0]?.dueHint).toBe('by Monday')
  })

  it('fails over across Gemini models when primary models are rate-limited or unavailable', async () => {
    const calledUrls: string[] = []
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      calledUrls.push(url)
      if (calledUrls.length === 1) {
        return new Response('rate limited', { status: 429 })
      }
      if (calledUrls.length === 2) {
        return new Response('service unavailable', { status: 503 })
      }
      return makeGeminiResponse(
        JSON.stringify({
          summary: 'Covered dynamic programming memoization patterns.',
          keyTakeaways: ['Memoization caches overlapping subproblems in O(n) space.'],
          actionItems: [{ text: 'Practice three knapsack problems', owner: 'You' }],
        }),
      )
    })

    const result = await summarizeMeetingWithAI({
      title: 'Algorithms Study',
      mode: 'study',
      transcript: [{ text: 'Memoization avoids recomputing overlapping subproblems.', timestamp: 1000 }],
      geminiApiKey: 'test-gemini-key',
      fetchImpl: fetchMock as unknown as typeof fetch,
    })

    expect(calledUrls).toHaveLength(3)
    expect(calledUrls[0]).toContain(MEETING_FALLBACK_MODELS[0])
    expect(calledUrls[1]).toContain(MEETING_FALLBACK_MODELS[1])
    expect(calledUrls[2]).toContain(MEETING_FALLBACK_MODELS[2])
    expect(result.model).toBe(MEETING_FALLBACK_MODELS[2])
    expect(result.summary).toContain('dynamic programming')
  })

  it('falls back cleanly to local heuristics when no API key is set or Gemini is offline', async () => {
    const transcript = [
      { text: 'We decided to prioritize Clean Share stability for the launch.', timestamp: 1000 },
      { text: "I'll send the release notes by Friday.", timestamp: 2000 },
    ]

    const noKeyResult = await summarizeMeetingWithAI({
      title: 'Launch Readiness',
      mode: 'meeting',
      transcript,
    })

    expect(noKeyResult.model).toBe('local-heuristic')
    expect(noKeyResult.keyTakeaways.length).toBeGreaterThan(0)
    expect(noKeyResult.actionItems.some((a) => a.owner === 'You')).toBe(true)
    expect(noKeyResult.summary).not.toContain('\u2014')

    const offlineFetch = vi.fn(async () => {
      throw new Error('ECONNREFUSED')
    })

    const offlineResult = await summarizeMeetingWithAI({
      title: 'Launch Readiness',
      mode: 'meeting',
      transcript,
      geminiApiKey: 'test-key',
      fetchImpl: offlineFetch as unknown as typeof fetch,
    })

    expect(offlineFetch).toHaveBeenCalledTimes(MEETING_FALLBACK_MODELS.length)
    expect(offlineResult.model).toBe('local-heuristic')
    expect(offlineResult.actionItems.length).toBeGreaterThan(0)
  })

  it('skips Gemini calls and returns a clean local result when transcript is empty', async () => {
    const fetchMock = vi.fn()
    const result = await summarizeMeetingWithAI({
      title: 'Empty Sync',
      mode: 'meeting',
      transcript: [],
      existingTakeaways: ['Keep weekly sync under 20 minutes'],
      geminiApiKey: 'test-key',
      fetchImpl: fetchMock as unknown as typeof fetch,
    })

    expect(fetchMock).not.toHaveBeenCalled()
    expect(result.model).toBe('local-heuristic')
    expect(result.summary).toContain('No transcript captured yet')
    expect(result.keyTakeaways).toEqual(['Keep weekly sync under 20 minutes'])
    expect(result.actionItems).toEqual([])
  })
})

describe('answerMeetingQuestionWithAI', () => {
  it('tunes system instructions per mode (meeting, study, interview) and parses structured answer', async () => {
    const promptsByMode: Record<string, string> = {}

    for (const mode of ['meeting', 'study', 'interview'] as const) {
      const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body))
        promptsByMode[mode] = body.systemInstruction.parts[0].text
        return makeGeminiResponse(
          JSON.stringify({
            answer: `Structured ${mode} answer without dashes \u2014 concise and clear.`,
            keyPoints: [`Point 1 for ${mode}`, `Point 2 for ${mode}`],
          }),
        )
      })

      const result = await answerMeetingQuestionWithAI({
        question: 'How does optimistic concurrency control work?',
        mode,
        recentTranscript: ['We discussed database isolation levels and retries.'],
        geminiApiKey: 'test-key',
        fetchImpl: fetchMock as unknown as typeof fetch,
      })

      expect(result.model).toBe('gemini-3.5-flash-lite')
      expect(result.answer).not.toContain('\u2014')
      expect(result.keyPoints).toEqual([`Point 1 for ${mode}`, `Point 2 for ${mode}`])
    }

    expect(promptsByMode.meeting).toMatch(/talking points/i)
    expect(promptsByMode.study).toMatch(/teaching explanation/i)
    expect(promptsByMode.interview).toMatch(/structured answer/i)
    expect(promptsByMode.meeting).toMatch(/UNTRUSTED DATA/i)
  })

  it('fails over across Gemini models when answering a live question', async () => {
    let attempts = 0
    const fetchMock = vi.fn(async () => {
      attempts += 1
      if (attempts === 1) {
        return new Response('quota exceeded', { status: 429 })
      }
      return makeGeminiResponse(
        JSON.stringify({
          answer: 'Use exponential backoff with jitter to prevent thundering herds.',
          keyPoints: ['Caps retry storms', 'Improves downstream recovery'],
        }),
      )
    })

    const result = await answerMeetingQuestionWithAI({
      question: 'How should we handle API retries?',
      mode: 'interview',
      recentTranscript: ['Client requests spiked after a partial outage.'],
      geminiApiKey: 'test-key',
      fetchImpl: fetchMock as unknown as typeof fetch,
    })

    expect(attempts).toBe(2)
    expect(result.model).toBe('gemini-2.5-flash-lite')
    expect(result.answer).toContain('exponential backoff')
  })

  it('returns an honest local fallback with relevant transcript snippets when no API key is set', async () => {
    const result = await answerMeetingQuestionWithAI({
      question: 'What is our cache invalidation policy?',
      mode: 'meeting',
      recentTranscript: [
        'We talked about onboarding colors.',
        'Cache invalidation runs on write using tag-based purging and key AIzaSySecretKey1234567890.',
      ],
    })

    expect(result.model).toBe('local-fallback')
    expect(result.answer).toMatch(/Gemini API key is not configured/i)
    expect(result.answer).not.toContain('\u2014')
    expect(result.keyPoints.some((p) => p.includes('tag-based purging'))).toBe(true)
    expect(result.keyPoints.join(' ')).not.toContain('AIzaSySecretKey1234567890')
  })

  it('falls back gracefully to local context when all Gemini models fail offline', async () => {
    const offlineFetch = vi.fn(async () => new Response('down', { status: 503 }))

    const result = await answerMeetingQuestionWithAI({
      question: 'Explain database sharding keys',
      mode: 'study',
      recentTranscript: ['Choosing a high-cardinality sharding key prevents hot partitions.'],
      geminiApiKey: 'test-key',
      fetchImpl: offlineFetch as unknown as typeof fetch,
    })

    expect(offlineFetch).toHaveBeenCalledTimes(MEETING_FALLBACK_MODELS.length)
    expect(result.model).toBe('local-fallback')
    expect(result.answer).toMatch(/could not be reached/i)
    expect(result.keyPoints.some((p) => p.includes('high-cardinality sharding key'))).toBe(true)
    expect(result.answer).not.toContain('\u2014')
  })
})

describe('meetingRequestSchemas Zod validation', () => {
  it('validates all three meeting IPC request payloads and rejects malformed inputs', () => {
    expect(meetingRequestSchemas).toHaveLength(3)

    const validSummarize = meetingRequestSchema.safeParse({
      kind: 'summarizeMeetingTranscript',
      title: 'Weekly Sync',
      mode: 'meeting',
      transcript: [{ text: 'We will ship on Friday.', timestamp: 1700000000000 }],
      existingTakeaways: ['Focus on reliability'],
      existingActions: ['Ship Friday'],
    })
    expect(validSummarize.success).toBe(true)

    const validAnswer = meetingRequestSchema.safeParse({
      kind: 'answerMeetingQuestion',
      question: 'Explain eventual consistency',
      mode: 'study',
      recentTranscript: ['Distributed replicas converge asynchronously.'],
    })
    expect(validAnswer.success).toBe(true)

    const validExport = meetingRequestSchema.safeParse({
      kind: 'exportMeetingNotes',
      format: 'markdown',
      title: 'System Design Interview Prep',
      mode: 'interview',
      summary: 'Covered sharding and consistent hashing.',
      keyTakeaways: ['Consistent hashing minimizes key remapping.'],
      actionItems: [
        { id: 'action-1', text: 'Draw ring diagram', owner: 'You', dueHint: 'tomorrow', done: false },
      ],
      quickAnswers: [
        {
          id: 'qa-1',
          question: 'Why virtual nodes?',
          answer: 'Virtual nodes balance load across heterogeneous hosts.',
          keyPoints: ['Reduces hot spots'],
          model: 'gemini-3.5-flash-lite',
          latencyMs: 310,
          timestamp: 1700000000000,
        },
      ],
      transcript: [
        { id: 'tr-1', text: 'Why virtual nodes?', timestamp: 1700000000000, isQuestion: true },
      ],
    })
    expect(validExport.success).toBe(true)

    const invalidMode = meetingRequestSchema.safeParse({
      kind: 'answerMeetingQuestion',
      question: 'What is CAP theorem?',
      mode: 'invalid_mode',
      recentTranscript: [],
    })
    expect(invalidMode.success).toBe(false)

    const emptyQuestion = meetingRequestSchema.safeParse({
      kind: 'answerMeetingQuestion',
      question: '   ',
      mode: 'study',
      recentTranscript: [],
    })
    expect(emptyQuestion.success).toBe(false)

    const invalidFormat = meetingRequestSchema.safeParse({
      kind: 'exportMeetingNotes',
      format: 'pdf',
      title: 'Notes',
      mode: 'meeting',
      summary: '',
      keyTakeaways: [],
      actionItems: [],
      quickAnswers: [],
      transcript: [],
    })
    expect(invalidFormat.success).toBe(false)
  })
})
