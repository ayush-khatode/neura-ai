export const sampleRate = 16_000
export const clipSeconds = 5
const headerSize = 44

// Keep a single accepted wire format. The server compares every header byte,
// including the sizes, so extra chunks and misleading duration fields fail.
function header(dataBytes: number) {
  const bytes = new Uint8Array(headerSize)
  const view = new DataView(bytes.buffer)
  const tag = (offset: number, value: string) => {
    for (let i = 0; i < value.length; i++) bytes[offset + i] = value.charCodeAt(i)
  }
  tag(0, 'RIFF')
  view.setUint32(4, 36 + dataBytes, true)
  tag(8, 'WAVEfmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true) // Linear PCM
  view.setUint16(22, 1, true) // Mono
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  tag(36, 'data')
  view.setUint32(40, dataBytes, true)
  return bytes
}

export function isVoiceClip(audio: ArrayBuffer): boolean {
  const size = audio.byteLength - headerSize
  if (size <= 0 || size % 2 !== 0 || size > sampleRate * clipSeconds * 2) return false
  const actual = new Uint8Array(audio, 0, headerSize)
  return header(size).every((byte, i) => byte === actual[i])
}

export function encodeClip(samples: Float32Array): ArrayBuffer {
  const length = Math.min(samples.length, sampleRate * clipSeconds)
  const bytes = new Uint8Array(headerSize + length * 2)
  bytes.set(header(length * 2))
  const view = new DataView(bytes.buffer)
  for (let i = 0; i < length; i++) {
    const value = Math.round(samples[i]! * 32768)
    view.setInt16(headerSize + i * 2, Math.min(32767, Math.max(-32768, value)), true)
  }
  return bytes.buffer
}
