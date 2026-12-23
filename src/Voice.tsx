import { useAction } from 'convex/react'
import { ConvexError } from 'convex/values'
import { useEffect, useRef, useState } from 'react'
import { Mic, Square } from 'lucide-react'
import { api } from '../convex/_generated/api'
import { startRecording, type Recording } from './record'

export function Voice() {
  const transcribe = useAction(api.voice.transcribe)
  const [phase, setPhase] = useState<'ready' | 'waiting' | 'recording' | 'sending'>('ready')
  const [error, setError] = useState('')
  const [text, setText] = useState('')
  const rec = useRef<Recording | null>(null)
  const active = useRef<AbortController | null>(null)
  useEffect(() => () => active.current?.abort(), [])
  async function record() {
    if (phase === 'recording') {
      rec.current?.stop()
      return
    }
    const controller = new AbortController()
    active.current = controller
    setPhase('waiting')
    setText('')
    setError('')
    let timeout: number | undefined
    try {
      rec.current = await startRecording(controller.signal)
      setPhase('recording')
      const audio = await rec.current.audio
      controller.signal.throwIfAborted()
      setPhase('sending')
      const result = await Promise.race([
        transcribe({ audio }),
        new Promise<never>((_, reject) => {
          timeout = window.setTimeout(() => reject(new Error('timeout')), 20000)
        }),
      ])
      if (!controller.signal.aborted) setText(result.text)
    } catch (e) {
      if (!controller.signal.aborted)
        setError(
          e instanceof ConvexError
            ? String(e.data)
            : e instanceof DOMException && e.name === 'NotAllowedError'
              ? 'Microphone permission was denied. Check your browser permissions.'
              : timeout
                ? 'Transcription failed or timed out. Try again.'
                : 'Check your microphone and try recording again.',
        )
    } finally {
      clearTimeout(timeout)
      if (!controller.signal.aborted) setPhase('ready')
    }
  }
  return (
    <>
      <h2>Voice test</h2>
      <p>Say “Run daily sales” to test transcription. This test won’t run a workflow.</p>
      <p>Recording stops after five seconds. Your clip goes to AssemblyAI for transcription.</p>
      <button className="primary" disabled={phase === 'waiting' || phase === 'sending'} onClick={record}>
        {phase === 'recording' ? <Square /> : <Mic />}
        {
          {
            ready: 'Record voice test',
            waiting: 'Waiting for microphone…',
            recording: 'Stop and transcribe',
            sending: 'Transcribing…',
          }[phase]
        }
      </button>
      <div aria-live="polite">
        {text && <p className="result">{text}</p>}
        {error && <p role="alert">{error}</p>}
      </div>
    </>
  )
}
