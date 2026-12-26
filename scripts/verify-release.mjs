#!/usr/bin/env node
/**
 * NEURA Automated Release & Build Break Pre-Flight Verifier
 *
 * Zero-dependency Node ESM script that validates:
 *   1. Required Open-Source & Build Break documentation files
 *   2. Real application screenshots (> 10 KB PNGs in docs/ and public/)
 *   3. Built web & Electron desktop bundles
 *   4. Native macOS Swift binaries + `neura-clean-share --check` JSON health
 *   5. Secret & PII hygiene across tracked/unignored files + hackathon.md
 *
 * Exits 0 only if every check passes.
 */

import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const ROOT = path.resolve(__dirname, '..')

const MIN_SCREENSHOT_BYTES = 10 * 1024
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

const REQUIRED_DOCS = [
  'README.md',
  'ARCHITECTURE.md',
  'PROGRESS.md',
  'CONTRIBUTING.md',
  'SECURITY.md',
  'LICENSE',
  '.env.example',
  'hackathon.md',
  'DEMO_SCRIPT.md',
  'electron-builder.yml',
  '.github/workflows/ci-release.yml',
]

const REQUIRED_SCREENSHOTS = [
  'dashboard.png',
  'workflow-studio.png',
  'memory-backup.png',
  'marketplace.png',
  'floating-overlay.png',
]

const SCREENSHOT_DIRS = ['docs/screenshots', 'public/screenshots']

const REQUIRED_BUNDLES = [
  'dist/index.html',
  'dist/landing.html',
  'dist-desktop/main.cjs',
  'dist-desktop/preload.cjs',
  'dist-desktop/ui/index.html',
]

const SECRET_RULES = [
  { name: 'Google / Gemini API key', regex: /AIza[0-9A-Za-z_-]{20,}/g },
  { name: 'AQ.Ab token', regex: /AQ\.Ab[0-9A-Za-z._-]{15,}/g },
  { name: 'OpenAI project key', regex: /sk-proj-[0-9A-Za-z_-]{15,}/g },
  { name: 'Convex deploy key', regex: /\bdev:[a-z0-9-]+\|[A-Za-z0-9+/=_-]{10,}/g },
  { name: 'GitHub PAT', regex: /\bghp_[0-9A-Za-z]{20,}\b/g },
]

const EMAIL_REGEX = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g

/** @type {Array<{ category: string, check: string, passed: boolean, details: string }>} */
const results = []

function record(category, check, passed, details) {
  results.push({ category, check, passed, details })
}

function formatKb(bytes) {
  return `${(bytes / 1024).toFixed(1)} KB`
}

function statFile(relPath) {
  const fullPath = path.join(ROOT, relPath)
  try {
    const st = fs.statSync(fullPath)
    return { exists: true, isFile: st.isFile(), size: st.size, fullPath }
  } catch {
    return { exists: false, isFile: false, size: 0, fullPath }
  }
}

// 1. Required Open-Source & Build Break Docs
function checkRequiredDocs() {
  const missing = []
  const empty = []
  for (const rel of REQUIRED_DOCS) {
    const info = statFile(rel)
    if (!info.exists || !info.isFile) {
      missing.push(rel)
    } else if (info.size === 0) {
      empty.push(rel)
    }
  }
  const passed = missing.length === 0 && empty.length === 0
  const details = passed
    ? `All ${REQUIRED_DOCS.length} required files present & non-empty`
    : [
        missing.length > 0 ? `Missing: ${missing.join(', ')}` : '',
        empty.length > 0 ? `Empty: ${empty.join(', ')}` : '',
      ]
        .filter(Boolean)
        .join('; ')
  record('Docs', 'Required open-source & Build Break files', passed, details)
}

// 2. Real Application Screenshots (> 10 KB PNGs in docs/ and public/)
function checkScreenshots() {
  for (const dir of SCREENSHOT_DIRS) {
    const problems = []
    let minBytes = Number.POSITIVE_INFINITY
    for (const filename of REQUIRED_SCREENSHOTS) {
      const rel = path.posix.join(dir, filename)
      const info = statFile(rel)
      if (!info.exists || !info.isFile) {
        problems.push(`${filename} (missing)`)
        continue
      }
      if (info.size <= MIN_SCREENSHOT_BYTES) {
        problems.push(`${filename} (${formatKb(info.size)} <= 10 KB)`)
        continue
      }
      const header = Buffer.alloc(8)
      const fd = fs.openSync(info.fullPath, 'r')
      try {
        fs.readSync(fd, header, 0, 8, 0)
      } finally {
        fs.closeSync(fd)
      }
      if (!header.equals(PNG_SIGNATURE)) {
        problems.push(`${filename} (invalid PNG header)`)
        continue
      }
      if (info.size < minBytes) minBytes = info.size
    }
    const passed = problems.length === 0
    const details = passed
      ? `All ${REQUIRED_SCREENSHOTS.length} PNGs valid (smallest: ${formatKb(minBytes)})`
      : problems.join(', ')
    record('Screenshots', `${dir}/ (5 PNGs > 10 KB)`, passed, details)
  }
}

// 3. Built Web & Electron Bundles
function checkBundles() {
  const problems = []
  let totalBytes = 0
  for (const rel of REQUIRED_BUNDLES) {
    const info = statFile(rel)
    if (!info.exists || !info.isFile) {
      problems.push(`${rel} (missing)`)
    } else if (info.size === 0) {
      problems.push(`${rel} (empty)`)
    } else {
      totalBytes += info.size
    }
  }
  const passed = problems.length === 0
  const details = passed
    ? `All ${REQUIRED_BUNDLES.length} web & Electron bundles built (${formatKb(totalBytes)} total)`
    : problems.join(', ')
  record('Bundles', 'Built web & Electron outputs', passed, details)
}

// 4. Native macOS Swift Binaries
function checkMacBinaries() {
  if (process.platform !== 'darwin') {
    record(
      'macOS Swift',
      'Native binaries & neura-clean-share --check',
      true,
      `Skipped on non-darwin platform (${process.platform})`,
    )
    return
  }

  const binaries = ['desktop/mac/neura-window', 'desktop/mac/neura-clean-share']
  const binaryProblems = []
  const sizes = []

  for (const rel of binaries) {
    const info = statFile(rel)
    if (!info.exists || !info.isFile) {
      binaryProblems.push(`${rel} (missing)`)
      continue
    }
    try {
      fs.accessSync(info.fullPath, fs.constants.X_OK)
      sizes.push(`${path.basename(rel)} ${formatKb(info.size)}`)
    } catch {
      binaryProblems.push(`${rel} (not executable)`)
    }
  }

  record(
    'macOS Swift',
    'Compiled Swift binaries exist & executable',
    binaryProblems.length === 0,
    binaryProblems.length === 0 ? sizes.join(', ') : binaryProblems.join(', '),
  )

  const cleanShareBin = path.join(ROOT, 'desktop/mac/neura-clean-share')
  try {
    const stdout = execFileSync(cleanShareBin, ['--check'], {
      cwd: ROOT,
      encoding: 'utf8',
      timeout: 10_000,
    }).trim()
    const parsed = JSON.parse(stdout)
    const ok = parsed && parsed.ok === true
    const displayCount = Array.isArray(parsed?.displays) ? parsed.displays.length : 0
    const details = ok
      ? `ok: true (helper=${parsed.helper ?? 'neura-clean-share'}, displays=${displayCount}, macOS=${parsed.macOSMajor ?? '?'}, screenRec=${Boolean(parsed.screenRecordingPermission)})`
      : `Unexpected JSON output: ${stdout.slice(0, 120)}`
    record('macOS Swift', 'neura-clean-share --check JSON health', ok, details)
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    record('macOS Swift', 'neura-clean-share --check JSON health', false, msg.split('\n')[0])
  }
}

// 5. Secret & PII Hygiene Scan
function checkSecretAndPiiHygiene() {
  let trackedFiles = []
  try {
    const out = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], {
      cwd: ROOT,
      encoding: 'utf8',
      maxBuffer: 20 * 1024 * 1024,
    })
    trackedFiles = out.split(/\r?\n/).filter(Boolean)
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    record('Hygiene', 'Secret scan (non-gitignored text files)', false, `git ls-files failed: ${msg}`)
    return
  }

  const findings = []
  let scannedCount = 0
  let skippedTestCount = 0

  for (const rel of trackedFiles) {
    if (rel.endsWith('.test.ts')) {
      skippedTestCount += 1
      continue
    }
    const info = statFile(rel)
    if (!info.exists || !info.isFile) continue

    const buf = fs.readFileSync(info.fullPath)
    // Skip binary files (NUL byte check)
    if (buf.includes(0)) continue

    scannedCount += 1
    const text = buf.toString('utf8')
    const lines = text.split(/\r?\n/)

    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i]
      for (const rule of SECRET_RULES) {
        rule.regex.lastIndex = 0
        const match = rule.regex.exec(line)
        if (match) {
          const redacted = `${match[0].slice(0, 8)}...`
          findings.push(`${rel}:${i + 1} [${rule.name}: ${redacted}]`)
        }
      }
    }
  }

  record(
    'Hygiene',
    'Secret scan (non-gitignored text files)',
    findings.length === 0,
    findings.length === 0
      ? `Clean (${scannedCount} text files scanned, ${skippedTestCount} *.test.ts fixtures skipped)`
      : `Found ${findings.length}: ${findings.slice(0, 4).join('; ')}${findings.length > 4 ? ' ...' : ''}`,
  )

  // Check hackathon.md for zero email addresses
  const hackathonInfo = statFile('hackathon.md')
  if (!hackathonInfo.exists || !hackathonInfo.isFile) {
    record('Hygiene', 'hackathon.md email/PII scan', false, 'hackathon.md not found')
  } else {
    const content = fs.readFileSync(hackathonInfo.fullPath, 'utf8')
    EMAIL_REGEX.lastIndex = 0
    const emails = content.match(EMAIL_REGEX) ?? []
    record(
      'Hygiene',
      'hackathon.md email/PII scan',
      emails.length === 0,
      emails.length === 0
        ? '0 email addresses found in hackathon.md'
        : `Found ${emails.length} email(s) in hackathon.md`,
    )
  }
}

function renderTable(rows) {
  const headers = ['Status', 'Category', 'Check', 'Details']
  const mapped = rows.map((r) => [
    r.passed ? 'PASS' : 'FAIL',
    r.category,
    r.check,
    r.details,
  ])

  const widths = headers.map((h, col) =>
    Math.max(h.length, ...mapped.map((row) => row[col].length)),
  )

  const sep = `+${widths.map((w) => '-'.repeat(w + 2)).join('+')}+`
  const fmtRow = (cols) =>
    `| ${cols.map((val, col) => val.padEnd(widths[col], ' ')).join(' | ')} |`

  console.log('')
  console.log('NEURA Release & Build Break Pre-Flight Verification')
  console.log(sep)
  console.log(fmtRow(headers))
  console.log(sep)
  for (const row of mapped) {
    console.log(fmtRow(row))
  }
  console.log(sep)

  const passedCount = rows.filter((r) => r.passed).length
  const failedCount = rows.length - passedCount
  console.log(
    `Result: ${failedCount === 0 ? 'ALL CHECKS PASSED' : 'VERIFICATION FAILED'} (${passedCount}/${rows.length} passed, ${failedCount} failed)`,
  )
  console.log('')
  return failedCount === 0
}

checkRequiredDocs()
checkScreenshots()
checkBundles()
checkMacBinaries()
checkSecretAndPiiHygiene()

const allPassed = renderTable(results)
process.exit(allPassed ? 0 : 1)
