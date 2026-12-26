import { expect, it } from 'vitest'
import { verifyAppWindow, verifyObservedText } from './postconditions'
import { Session } from './session'

it('requires actual text or a visible control label in a fresh observation', () => {
  const obs = {title:'Calculator', text:'Result 200', controls:[]}
  expect(verifyObservedText('200', obs)).toContain('200')
  expect(() => verifyObservedText('8', { ...obs, controls: [{ id: 'm8', role: 'button', label: '8' }] })).toThrow('Expected')
  expect(() => verifyObservedText('20', obs)).toThrow('Expected')
  expect(() => verifyObservedText('500', obs)).toThrow('Expected')
  expect(() => verifyObservedText('', {...obs, text:'', title:''})).toThrow()
})

it('matches the owner of the window', () => {
  expect(verifyAppWindow('Notes', [{title:'Notes — Untitled'}])).toContain('Verified')
  expect(() => verifyAppWindow('Notes', [{title:'Safari — Notes'}])).toThrow()
})

it('propagates driver failure to a parent plan', async () => {
  const session = new Session(() => {})
  const outcome = await session.run('Read', 'browser', {
    observe: async () => { throw new Error('Browser closed') },
    act: async () => '', close: async () => {},
  }, { next: async () => ({kind:'answer',text:'Done'}) }, false)
  expect(outcome).toEqual({completed:false, reason:'Browser closed'})
})
