import { join } from 'node:path'

export function resolveMacHelperPath(name: 'neura-window' | 'neura-clean-share'): string {
  if (process.versions.electron && !process.defaultApp) {
    return join(process.resourcesPath, 'mac', name)
  }
  return join(process.cwd(), 'desktop', 'mac', name)
}
