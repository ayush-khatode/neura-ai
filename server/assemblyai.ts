import { ConvexError } from 'convex/values'

// https://www.assemblyai.com/docs/sync-stt/getting-started/transcribe-a-short-audio-file
export async function transcribeClip(audio: ArrayBuffer, key: string): Promise<string> {
  const form = new FormData()
  form.append('audio', new Blob([audio], { type: 'audio/wav' }), 'command.wav')
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 18_000)
  let body: unknown
  try {
    const response = await fetch('https://sync.assemblyai.com/v1/transcribe', {
      method: 'POST',
      headers: { Authorization: key, 'X-AAI-Model': 'universal-3-6-pro' },
      body: form,
      signal: controller.signal,
      redirect: 'error',
    })
    if (!response.ok) throw new Error()
    body = await response.json()
  } catch {
    // Never expose the upstream request, error payload, credentials or audio.
    throw new ConvexError(
      controller.signal.aborted
        ? 'Transcription timed out. Try a shorter clip.'
        : 'Voice transcription is unavailable. Please try again later.',
    )
  } finally {
    clearTimeout(timeout)
  }
  if (!body || typeof body !== 'object' || !('text' in body) || typeof body.text !== 'string') {
    throw new ConvexError('The transcription service returned an invalid response.')
  }
  const text = body.text.trim()
  if (!text) throw new ConvexError('No speech detected. Please try again.')
  return text
}
