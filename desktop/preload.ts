import { contextBridge, ipcRenderer } from 'electron'
import type { Bridge, DesktopEvent } from './core/ipc'
import type { Update } from './core/agent'

const bridge: Bridge = {
  call: (req) => ipcRenderer.invoke('neura', req),
  subscribe: (fn) => {
    const listener = (_: unknown, evt: Update) => fn(evt)
    ipcRenderer.on('progress', listener)
    return () => ipcRenderer.removeListener('progress', listener)
  },
  subscribeEvents: (fn) => {
    const listener = (_: unknown, evt: DesktopEvent) => fn(evt)
    ipcRenderer.on('neura-event', listener)
    return () => ipcRenderer.removeListener('neura-event', listener)
  },
}

contextBridge.exposeInMainWorld('neura', bridge)
