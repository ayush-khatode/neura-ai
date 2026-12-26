import { build } from 'esbuild'
import { mkdirSync } from 'node:fs'
import { resolve } from 'node:path'

const root = process.cwd()
const outDir = resolve(root, 'dist-desktop')

mkdirSync(outDir, { recursive: true })

await Promise.all([
  build({
    entryPoints: [resolve(root, 'desktop/main.ts')],
    outfile: resolve(outDir, 'main.cjs'),
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    sourcemap: true,
    external: ['electron', 'playwright', 'playwright-core'],
  }),
  build({
    entryPoints: [resolve(root, 'desktop/preload.ts')],
    outfile: resolve(outDir, 'preload.cjs'),
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node22',
    sourcemap: true,
    external: ['electron'],
  }),
])

console.log('✓ Built NEURA desktop bundles: dist-desktop/main.cjs, dist-desktop/preload.cjs')
