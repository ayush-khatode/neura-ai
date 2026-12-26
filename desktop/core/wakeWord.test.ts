import { describe, expect, it } from 'vitest'
import { VadStateMachine, computeRmsEnergy, extractWakeCommand } from './wakeWord'

describe('wakeWord', () => {
  it('matches exact wake phrases case-insensitively and extracts the cleaned command', () => {
    expect(extractWakeCommand('Hey NEURA open Safari')).toEqual({
      matched: true,
      wakePhrase: 'Hey NEURA',
      command: 'open Safari',
    })

    expect(extractWakeCommand('ok neura, summarize this screen')).toEqual({
      matched: true,
      wakePhrase: 'ok neura',
      command: 'summarize this screen',
    })

    expect(extractWakeCommand('Hi NEURA - check my open tabs')).toEqual({
      matched: true,
      wakePhrase: 'Hi NEURA',
      command: 'check my open tabs',
    })

    expect(extractWakeCommand('NEURA, search GitHub for vitest')).toEqual({
      matched: true,
      wakePhrase: 'NEURA,',
      command: 'search GitHub for vitest',
    })
  })

  it('matches fuzzy ASR variants both at start and mid-sentence', () => {
    expect(extractWakeCommand('hey nura open notes')).toEqual({
      matched: true,
      wakePhrase: 'hey nura',
      command: 'open notes',
    })

    expect(extractWakeCommand('um actually hey neural what is on my screen?')).toEqual({
      matched: true,
      wakePhrase: 'hey neural',
      command: 'what is on my screen?',
    })

    expect(extractWakeCommand('wait, OK Nora, scroll down')).toEqual({
      matched: true,
      wakePhrase: 'OK Nora',
      command: 'scroll down',
    })

    expect(extractWakeCommand('hi newra find react docs')).toEqual({
      matched: true,
      wakePhrase: 'hi newra',
      command: 'find react docs',
    })

    expect(extractWakeCommand('okay nyura: organize downloads')).toEqual({
      matched: true,
      wakePhrase: 'okay nyura',
      command: 'organize downloads',
    })
  })

  it('returns empty command when only the wake phrase is spoken', () => {
    expect(extractWakeCommand('Hey NEURA')).toEqual({
      matched: true,
      wakePhrase: 'Hey NEURA',
      command: '',
    })

    expect(extractWakeCommand('  OK Nura...  ')).toEqual({
      matched: true,
      wakePhrase: 'OK Nura',
      command: '',
    })

    expect(extractWakeCommand('NEURA,')).toEqual({
      matched: true,
      wakePhrase: 'NEURA,',
      command: '',
    })
  })

  it('ignores non-matching speech and avoids false positives on normal words', () => {
    expect(extractWakeCommand('')).toEqual({
      matched: false,
      wakePhrase: null,
      command: '',
    })

    expect(extractWakeCommand('I am training a neural network right now')).toEqual({
      matched: false,
      wakePhrase: null,
      command: '',
    })

    expect(extractWakeCommand('Let us meet Nora at the coffee shop')).toEqual({
      matched: false,
      wakePhrase: null,
      command: '',
    })

    expect(extractWakeCommand('Open Safari and search for TypeScript')).toEqual({
      matched: false,
      wakePhrase: null,
      command: '',
    })
  })

  it('computes RMS energy accurately for silent, constant, and alternating signals', () => {
    expect(computeRmsEnergy(new Float32Array(0))).toBe(0)
    expect(computeRmsEnergy(new Float32Array([0, 0, 0, 0]))).toBe(0)
    expect(computeRmsEnergy(new Float32Array([0.5, 0.5, 0.5, 0.5]))).toBeCloseTo(0.5, 6)
    expect(computeRmsEnergy(new Float32Array([1, -1, 1, -1]))).toBeCloseTo(1, 6)
    expect(computeRmsEnergy(new Float32Array([0, 1, 0, -1]))).toBeCloseTo(Math.SQRT1_2, 6)
  })

  it('drives VadStateMachine through idle -> speech_start -> speaking -> utterance_end', () => {
    const vad = new VadStateMachine()
    expect(vad.threshold).toBe(0.025)
    expect(vad.minSpeechMs).toBe(280)
    expect(vad.silenceTimeoutMs).toBe(1100)

    // Background noise stays idle
    expect(vad.process(0.005, 0)).toBe('idle')
    expect(vad.isSpeaking()).toBe(false)

    // Voice crosses threshold at t=100, still below minSpeechMs at t=250
    expect(vad.process(0.06, 100)).toBe('idle')
    expect(vad.process(0.07, 250)).toBe('idle')
    expect(vad.isSpeaking()).toBe(false)

    // Sustained voice reaches minSpeechMs (100 + 280 = 380) -> speech_start
    expect(vad.process(0.08, 380)).toBe('speech_start')
    expect(vad.isSpeaking()).toBe(true)

    // Continued voice emits speaking
    expect(vad.process(0.05, 500)).toBe('speaking')

    // Brief silence (< 1100ms) keeps state in speaking
    expect(vad.process(0.004, 600)).toBe('speaking')
    expect(vad.process(0.003, 1200)).toBe('speaking')

    // Silence reaching silenceTimeoutMs (600 + 1100 = 1700) emits utterance_end
    expect(vad.process(0.002, 1700)).toBe('utterance_end')
    expect(vad.isSpeaking()).toBe(false)

    // Subsequent silence returns to idle
    expect(vad.process(0.002, 1800)).toBe('idle')
  })

  it('rejects brief transient clicks below minSpeechMs and survives short mid-speech pauses', () => {
    const vad = new VadStateMachine({ threshold: 0.03, minSpeechMs: 200, silenceTimeoutMs: 600 })

    // Short spike for 100ms then silence -> never enters speech_start
    expect(vad.process(0.1, 0)).toBe('idle')
    expect(vad.process(0.1, 100)).toBe('idle')
    expect(vad.process(0.005, 150)).toBe('idle')
    expect(vad.isSpeaking()).toBe(false)

    // Real speech onset with Float32Array samples
    const loudFrame = new Float32Array([0.1, -0.1, 0.1, -0.1])
    const quietFrame = new Float32Array([0.001, -0.001, 0.001, -0.001])

    expect(vad.process(loudFrame, 300)).toBe('idle')
    expect(vad.process(loudFrame, 500)).toBe('speech_start')

    // Short 400ms pause followed by speech resets silence timeout
    expect(vad.process(quietFrame, 600)).toBe('speaking')
    expect(vad.process(quietFrame, 950)).toBe('speaking')
    expect(vad.process(loudFrame, 1000)).toBe('speaking')

    // Now silence starts fresh at 1100; still speaking at 1600, ends at 1700
    expect(vad.process(quietFrame, 1100)).toBe('speaking')
    expect(vad.process(quietFrame, 1600)).toBe('speaking')
    expect(vad.process(quietFrame, 1700)).toBe('utterance_end')
  })
})
