import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

if (process.platform !== 'darwin') {
  console.log('Skipping macOS native helper builds (only required on macOS).')
  process.exit(0)
}

const dir = dirname(fileURLToPath(import.meta.url))
const moduleCacheDir = '/tmp/neura-swift-module-cache'
const swiftArch = process.arch === 'arm64' ? 'arm64' : 'x86_64'
const architectures = process.argv.includes('--universal') ? ['arm64', 'x86_64'] : [swiftArch]

const targets = [
  {
    name: 'window helper',
    source: join(dir, 'WindowDriver.swift'),
    output: join(dir, 'neura-window'),
    frameworks: ['AppKit', 'ApplicationServices', 'ScreenCaptureKit', 'CoreGraphics'],
  },
  {
    name: 'Clean Share helper',
    source: join(dir, 'CleanShare.swift'),
    output: join(dir, 'neura-clean-share'),
    frameworks: [
      'AppKit',
      'CoreGraphics',
      'ScreenCaptureKit',
      'AVFoundation',
      'CoreMedia',
      'CoreVideo',
      'QuartzCore',
    ],
  },
]

const scratch = mkdtempSync(join(tmpdir(), 'neura-helpers-'))
try {
  for (const target of targets) {
    const slices = []
    for (const arch of architectures) {
      const output = architectures.length === 1 ? target.output : join(scratch, arch)
      console.log(`Building macOS ${target.name} for ${arch}`)
      execFileSync('swiftc', [
        '-O', '-parse-as-library', '-target', `${arch}-apple-macosx14.0`,
        '-module-cache-path', moduleCacheDir,
        ...target.frameworks.flatMap((fw) => ['-framework', fw]),
        target.source, '-o', output,
      ], { stdio: 'inherit', env: { ...process.env, TMPDIR: '/tmp', CLANG_MODULE_CACHE_PATH: moduleCacheDir } })
      slices.push(output)
    }
    if (slices.length > 1) {
      execFileSync('lipo', ['-create', ...slices, '-output', target.output], { stdio: 'inherit' })
    }
  }
} finally {
  rmSync(scratch, { recursive: true, force: true })
}
