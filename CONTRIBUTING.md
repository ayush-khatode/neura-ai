# Contributing to NEURA

Pull requests, bug reports, and workflow templates are always welcome at https://github.com/ayush-khatode/neura-ai (maintained by [@ayush-khatode](https://github.com/ayush-khatode)).

## Getting Started Locally

```sh
git clone https://github.com/ayush-khatode/neura-ai
cd neura-ai
npm ci
npm run build
npm run build:desktop
npm test
npm run test:py
```

## Coding Guidelines

- **Keep TypeScript strict:** `npm run build` (`tsc --noEmit`) should pass with zero errors.
- **Keep secrets out of the renderer:** Never pass API keys to renderer code, never run model-generated shell commands, never record password/OTP/secret fields, and always validate IPC messages and imported JSON payloads with Zod.
- **Follow Convex conventions:** Read `node_modules/convex/docs/what-to-use-when.md` before editing `convex/`. Use explicit table names, bounded `.take(n)` queries, `v.*` validators, and session isolation.
- **Add tests for behavior changes:** Put TypeScript tests in Vitest (`*.test.ts`) and Python runtime tests in `runtime/test_local_engine.py`.

## Before Opening a Pull Request

1. Run `npm run build && npm run build:desktop && npm test && npm run test:py && npm run verify`.
2. Update `PROGRESS.md` or `ARCHITECTURE.md` if you add or move modules.
3. Double-check that `.env.local`, API keys, compiled Swift binaries, or screenshots with personal info are not staged.
