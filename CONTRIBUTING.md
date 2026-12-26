# Contributing to NEURA

Thank you for contributing to NEURA!

## Development Setup

```sh
npm ci
npm run build
npm run build:desktop
npm test
npm run test:py
```

## Project Conventions

- **TypeScript strict mode**: Keep `npm run build` (`tsc --noEmit`) at zero errors.
- **Security first**: Never expose API keys to the renderer process, never execute AI-generated shell commands, never record or store password/OTP/secret fields, and validate every IPC or imported workflow payload with Zod.
- **Convex conventions**: Follow `node_modules/convex/docs/what-to-use-when.md` — explicit table names on `ctx.db.*`, bounded `.take(n)` queries, `v.*` validators, and session/user isolation.
- **Testing**: Add Vitest unit/integration tests for new core/driver/UI features and `unittest` cases for changes under `runtime/`.

## Pull Request Checklist

1. Run `npm run build && npm run build:desktop && npm test && npm run test:py`.
2. Update `PROGRESS.md` and `ARCHITECTURE.md` if you add or change modules.
3. Do not commit `.env.local`, API keys, screenshots containing personal data, or compiled binaries.
