import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { startRecording } from './record'
import { isVoiceClip } from './wav'

const release = vi.fn()
const decode = vi.fn()
const stream = { getTracks: () => [{ stop: release }] }
const getUserMedia = vi.fn()

class MockRecorder {
  state = 'inactive'
  onstop?: () => void
  ondataavailable?: (event: { data: Blob }) => void
  start() {
    this.state = 'recording'
  }
  stop() {
    this.state = 'inactive'
    this.ondataavailable?.({ data: new Blob(['mock audio']) })
    this.onstop?.()
  }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  getUserMedia.mockResolvedValue(stream)
  decode.mockResolvedValue({ getChannelData: () => new Float32Array(16000) })
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } })
  vi.stubGlobal('MediaRecorder', MockRecorder)
  vi.stubGlobal(
    'OfflineAudioContext',
    class {
      decodeAudioData = decode
    },
  )
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('stops the microphone after five seconds and returns a canonical WAV', async () => {
  const recording = await startRecording()
  expect(release).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(5000)
  expect(release).toHaveBeenCalledOnce()
  expect(isVoiceClip(await recording.audio)).toBe(true)
})

it('releases all tracks even when stopped early and decoding fails', async () => {
  decode.mockRejectedValueOnce(new Error('bad audio'))
  const recording = await startRecording()
  recording.stop()
  expect(release).toHaveBeenCalledOnce()
  await expect(recording.audio).rejects.toThrow('No usable recording')
})

it('releases the stream when permission arrives after cancellation', async () => {
  const controller = new AbortController()
  const pending = startRecording(controller.signal)
  controller.abort()
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  expect(release).toHaveBeenCalledOnce()
})

it('does not return audio on cancellation', async () => {
  const controller = new AbortController()
  const recording = await startRecording(controller.signal)
  controller.abort()
  await expect(recording.audio).rejects.toMatchObject({ name: 'AbortError' })
  expect(release).toHaveBeenCalledOnce()
  expect(decode).not.toHaveBeenCalled()
})
