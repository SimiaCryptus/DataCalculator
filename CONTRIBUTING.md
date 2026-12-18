# Contributing to DataCalculator

## Prerequisites

- **Node.js >= 22.0.0**
- **npm >= 10**

## Local Workflow

```bash
npm install
npm run dev          # Local Vite dev server
npm run format       # Format all files with Prettier
npm run check        # Run full fail-at-end quality gate
```

## Quality Gates

Every pull request must pass `npm run check` with zero warnings:

- **Formatting**: Prettier 3 (`npm run format:check`)
- **Linting**: ESLint 9 (`--max-warnings=0`), Stylelint 16, HTMLHint, markdownlint-cli2
- **Type Safety**: `tsc -p tsconfig.json --noEmit` (strict TypeScript)
- **Testing & Coverage**: Vitest unit & integration tests (`npm run coverage`)
- **Build**: Runtime-neutral core (`tsconfig.build.json`), Node entry points (`tsconfig.build.node.json`), standalone CLI (`npm run build:cli`), and static site (`npm run build:site`)
- **ThemeCAD**: `theme.themecad.js` solved with `--strict --json`

## Architecture Guidelines

- Keep `src/core`, `src/language`, `src/engine`, `src/solver`, `src/stdlib`, `src/syntax`, and `src/format` runtime-neutral with zero DOM or Node.js dependencies.
- Never use `eval` or `new Function` in formula parsing or evaluation.
- Use `createLogger(scope)` from `src/logger.ts` instead of ad-hoc `console.log` calls in production code.
