import { clipSeconds, encodeClip, sampleRate } from './wav'

export type Recording = {
  stop: () => void
  audio: Promise<ArrayBuffer>
}

async function toWav(chunks: Blob[]): Promise<ArrayBuffer> {
  // Decode the browser's native recording format and resample locally.
  const decoder = new OfflineAudioContext(1, 1, sampleRate)
  const buffer = await decoder.decodeAudioData(await new Blob(chunks).arrayBuffer())
  return encodeClip(buffer.getChannelData(0))
}

export async function startRecording(signal?: AbortSignal): Promise<Recording> {
  signal?.throwIfAborted()
  if (
    !navigator.mediaDevices?.getUserMedia ||
    typeof MediaRecorder === 'undefined' ||
    typeof OfflineAudioContext === 'undefined'
  ) {
    throw new Error('Voice recording needs a supported browser on HTTPS or localhost.')
  }
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 } })
  const tracks = stream.getTracks()
  const release = () => tracks.splice(0).forEach((track) => track.stop())
  let recorder: MediaRecorder
  try {
    // Permission prompts can outlive the dialog that opened them.
    signal?.throwIfAborted()
    recorder = new MediaRecorder(stream)
    recorder.start()
  } catch (error) {
    release()
    throw error
  }

  const stop = () => {
    if (recorder.state === 'recording') recorder.stop()
    release()
  }
  const audio = new Promise<ArrayBuffer>((resolve, reject) => {
    const chunks: Blob[] = []
    const timer = setTimeout(stop, clipSeconds * 1000)
    const cancel = () => {
      reject(signal?.reason)
      stop()
    }
    signal?.addEventListener('abort', cancel, { once: true })
    recorder.ondataavailable = (event) => chunks.push(event.data)
    recorder.onerror = () => {
      reject(new Error('Recording failed. Check your microphone and try again.'))
      stop()
    }
    recorder.onstop = async () => {
      clearTimeout(timer)
      release()
      try {
        signal?.throwIfAborted()
        resolve(await toWav(chunks))
      } catch {
        reject(new Error('No usable recording. Speak for at least a second and try again.'))
      } finally {
        signal?.removeEventListener('abort', cancel)
      }
    }
  })
  return { audio, stop }
}
