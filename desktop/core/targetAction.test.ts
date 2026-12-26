import { expect, it, vi } from 'vitest'
import type { Control, Driver } from './types'
import { actOnControl } from './targetAction'

function fixture(controls: Control[]) {
  const act = vi.fn<Driver['act']>().mockResolvedValue('verified')
  const observe = vi.fn<Driver['observe']>().mockResolvedValue({controls,text:'',title:'Sample editor'})
  return { observe, act, close: async () => {} }
}
const field = {role:'TextField',id:'m2',label:'Search'}
const input = {kind:'type',text:'fixture'} as const
const signal = new AbortController().signal
it('uses the fresh writable AX control ID for a semantic label and an unnamed sole input', async () => {
  const driver=fixture([field,{role:'Button',label:'Search',id:'m3'}])
  for(const name of ['search','']) {
    await expect(actOnControl(driver,name,input,signal)).resolves.toBe('verified')
    expect(driver.act).toHaveBeenLastCalledWith({...input,target:'m2'},signal)
  }
  expect(driver.observe).toHaveBeenCalledTimes(2)
})
it('refuses stale or ambiguous targets', async () => {
  const driver=fixture([field,{...field,id:'m9'}])
  for(const name of ['m0','Search','']) await expect(actOnControl(driver,name,input,signal)).rejects.toThrow()
  expect(driver.act).not.toHaveBeenCalled()
})
