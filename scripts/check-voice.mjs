import { readFile } from 'node:fs/promises'
import { ConvexHttpClient } from 'convex/browser'
import { api } from '../convex/_generated/api.js'

const path = process.argv[2]
if (!path || !process.env.VITE_CONVEX_URL) {
  throw new Error('Pass a short PCM16 mono 16 kHz WAV file and set VITE_CONVEX_URL.')
}
const bytes = await readFile(path)
const client = new ConvexHttpClient(process.env.VITE_CONVEX_URL)
const result = await client.action(api.voice.transcribe, { audio: Uint8Array.from(bytes).buffer })
console.log(result.text)
