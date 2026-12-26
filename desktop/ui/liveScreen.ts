// Shared opt-in live screen video stream manager (in-memory only, never written to disk)

export type LiveScreenState = {
  starting: boolean
  active: boolean
  stream: MediaStream | null
  label: string
}

let generation = 0
let starting = false
let cancelReadiness: (() => void) | undefined
let activeStream: MediaStream | null = null
let activeLabel = ''
let hiddenVideo: HTMLVideoElement | null = null
const listeners = new Set<(state: LiveScreenState) => void>()

function emit() {
  const snapshot = getLiveScreenState()
  listeners.forEach((fn) => fn(snapshot))
}

export function getLiveScreenState(): LiveScreenState {
  return {
    starting,
    active: !starting && Boolean(activeStream?.active),
    stream: activeStream,
    label: activeLabel,
  }
}

export function subscribeLiveScreen(fn: (state: LiveScreenState) => void): () => void {
  listeners.add(fn)
  fn(getLiveScreenState())
  return () => {
    listeners.delete(fn)
  }
}

export function stopLiveScreen(): void {
  generation++
  starting = false
  cancelReadiness?.()
  cancelReadiness = undefined
  if (activeStream) {
    activeStream.getTracks().forEach((track) => {
      track.onended = null
      track.stop()
    })
    activeStream = null
  }
  activeLabel = ''
  if (hiddenVideo) {
    hiddenVideo.srcObject = null
    hiddenVideo = null
  }
  emit()
}

export async function startLiveScreen(): Promise<{ stream: MediaStream; label: string }> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getDisplayMedia) {
    throw new Error('Live screen streaming is not supported in this browser.')
  }
  if (starting) throw new Error('A screen selection is already in progress.')
  stopLiveScreen()
  const attempt = generation
  starting = true
  emit()
  try {
    const stream = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: { ideal: 15, max: 30 } },
      audio: false,
    })
    if (generation !== attempt) {
      stream.getTracks().forEach(track => track.stop())
      throw new Error('Screen sharing cancelled.')
    }
    activeStream = stream
    const track = stream.getVideoTracks()[0]
    if (!track || track.readyState === 'ended') throw new Error('No active video track was returned.')
    activeLabel = track.label?.trim() || 'Shared screen'
    track.onended = () => { if (generation === attempt) stopLiveScreen() }
    const video = document.createElement('video')
    hiddenVideo = video
    video.muted = true
    video.playsInline = true
    video.srcObject = stream
    await new Promise<void>((resolve, reject) => {
      const ready = () => {
        if (video.readyState >= 2 && video.videoWidth && video.videoHeight) resolve()
      }
      const timeout = setTimeout(() => reject(new Error('No video frames arrived. Stop sharing, check screen recording permissions, and try again.')), 10000)
      cancelReadiness = () => {
        clearTimeout(timeout)
        video.onloadeddata = null
        reject(new Error('Screen sharing cancelled.'))
      }
      video.onloadeddata = ready
      void video.play().then(ready, reject)
      ready()
    })
    if (attempt !== generation) throw new Error('Screen sharing cancelled.')
    cancelReadiness?.()
    cancelReadiness = undefined
    starting = false
    emit()
    return { stream, label: activeLabel }
  } catch (error) {
    if (attempt === generation) stopLiveScreen()
    // Electron may report a dismissed fallback picker as "Invalid capture constraints".
    const pickerDismissed = error instanceof Error && error.message === 'Invalid capture constraints'
    if (pickerDismissed || (error instanceof DOMException && ['NotAllowedError', 'NotReadableError'].includes(error.name))) {
      throw new Error('Screen sharing was cancelled or unavailable. On macOS, allow your browser or Electron in System Settings → Privacy & Security → Screen & System Audio Recording, then reopen it.')
    }
    throw error
  }
}

export async function grabLiveFrame(
  settleMs = 0,
): Promise<{ image: string; sourceName: string; width: number; height: number } | null> {
  if (!activeStream || !activeStream.active || !hiddenVideo) {
    return null
  }
  const attempt = generation
  if (settleMs > 0) {
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, settleMs))),
    )
  }
  if (!activeStream || !activeStream.active || !hiddenVideo) {
    return null
  }
  if (generation !== attempt || starting || hiddenVideo.readyState < 2 || !hiddenVideo.videoWidth || !hiddenVideo.videoHeight) return null
  const srcW = hiddenVideo.videoWidth
  const srcH = hiddenVideo.videoHeight
  const maxW = 1280
  const scale = srcW > maxW ? maxW / srcW : 1
  const width = Math.max(1, Math.round(srcW * scale))
  const height = Math.max(1, Math.round(srcH * scale))
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) return null
  ctx.drawImage(hiddenVideo, 0, 0, width, height)
  const image = canvas.toDataURL('image/jpeg', 0.85)
  return {
    image,
    sourceName: activeLabel.slice(0,512) || `Live Screen (${srcW}×${srcH})`,
    width: srcW,
    height: srcH,
  }
}
