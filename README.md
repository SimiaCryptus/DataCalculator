# DataCalculator

[![CI](https://github.com/SimiaCryptus/DataCalculator/actions/workflows/ci.yml/badge.svg)](https://github.com/SimiaCryptus/DataCalculator/actions/workflows/ci.yml)
[![License: Apache-2.0](https://img.shields.io/badge/License-Apache--2.0-blue.svg)](LICENSE)
[![Live App](https://img.shields.io/badge/Live-calc.cognotik.com-5a4ff3.svg)](https://calc.cognotik.com/)

A typed, relational, reactive workbook engine, deterministic optimization & constraint solver suite, and embeddable browser library in zero-dependency TypeScript. Named inputs, decision variables, typed sheets, references, and pure formulas recalculate incrementally with early cutoff, solve goal-seek / LP / MILP / NLP / CP / sequencing models, and mount onto plain HTML forms or declarative views.

For a non-technical overview and walkthrough of the browser workbench, see [`COGNOTIK.md`](COGNOTIK.md) or try the live app at [calc.cognotik.com](https://calc.cognotik.com/).

## Quickstart

Requires **Node.js >= 22**.

```bash
npm install
npm run dev          # Start the browser workbench at http://localhost:5173
npm run check        # Full fail-at-end quality gate (deps, format, lint, typecheck, coverage, build)
npm run build:site   # Build the static PWA workbench + HTML demos into site-dist/
```

## Library Usage

### Programmatic API

```ts
import { load, mount } from 'datacalc';

const wb = load(`
  input principal: money(USD) = 300000 { min: 0 }
  input annualRate: percent   = 6.5%   { min: 0, max: 30% }
  input years: integer        = 30     { min: 1, max: 50 }
  payment = PMT(annualRate / 12, years * 12, -principal)
  view form(principal, annualRate, years) -> payment
`);

const handle = mount(wb, document.getElementById('app')!);
wb.on('change', ({ changed }) => {
  console.info('Recalculated:', [...changed], 'payment =', wb.get('payment'));
});
```

### Plain HTML (`mountDocument`)

```html
<form data-calc="mortgage">
  <input type="number" name="principal" value="300000" min="0" data-type="money(USD)" />
  <input type="number" name="annualRate" value="6.5" min="0" max="30" data-type="percent" />
  <input type="number" name="years" value="30" min="1" max="50" />
  <output name="payment" data-format="currency"></output>
</form>

<script type="text/x-datacalc" for="mortgage">
  payment = PMT(annualRate / 12, years * 12, -principal)
</script>

<script type="module">
  import { mountDocument } from 'datacalc';
  mountDocument();
</script>
```

## Architecture

| Path            | Responsibility                                                                                                 |
| :-------------- | :------------------------------------------------------------------------------------------------------------- |
| `src/core/`     | Value, error, reference, and diagnostic types; deep equality; Levenshtein suggestions                          |
| `src/language/` | Lexer (with forbidden-token rejection), Pratt expression parser, closed alias set, formatter                   |
| `src/syntax/`   | Statement parser (`input`, `sheet`, `constraint`, `view`), canonical printer, JSON codec                       |
| `src/stdlib/`   | Built-in aggregate, math, text, financial (`PMT`), and collection functions                                    |
| `src/engine/`   | Dependency graph, cycle detection, incremental recalculation, relation indexes, coercion                       |
| `src/solver/`   | Zero-dependency solvers (Brent 1D, Simplex LP, B&B MILP, Dual-AD NLP, CP-FD, 2-opt, Black-Box) & WASM adapters |
| `src/format/`   | Display formatting via `Intl`                                                                                  |
| `src/view/`     | DOM-free view tree builder (`form`, `table`, `value`, default views)                                           |
| `src/dom/`      | Safe DOM adapter (`mountDocument`, `mountForm`, `mount`, attribute whitelist, `textContent`)                   |
| `src/logger.ts` | Structured, level-gated browser logger with ring buffer, redaction, and diagnostics export                     |
| `harness/`      | Browser workbench PWA (`index.html`, `harness/harness.ts`, `harness/examples.ts`)                              |
| `examples/`     | Standalone plain-HTML demos (`mortgage.html`, `views.html`, `embed.html`)                                      |

## Documentation

- [`docs/model.md`](docs/model.md) — Relational reactive model, value algebra, dependency graph, and evaluation semantics
- [`docs/format.md`](docs/format.md) — Workbook DSL grammar, canonical JSON schema, and `<script type="text/x-datacalc">` spec
- [`docs/optimization.md`](docs/optimization.md) — Declarative optimization (`variable`, `goal`, goal seek, LP, MILP, smooth NLP, black-box, HiGHS adapter)
- [`docs/constraint-solving.md`](docs/constraint-solving.md) — Finite-domain constraint programming (`ALLDIFFERENT`, `NO_OVERLAP`, `CUMULATIVE`, solvable `ref`), sequencing, and CP-SAT adapter
- [`docs/embedding.md`](docs/embedding.md) — Host integration guide, options, events, security, and live demos
- [`COGNOTIK.md`](COGNOTIK.md) — End-user portal guide and conceptual walkthrough
- [`IMPLEMENTATION.md`](IMPLEMENTATION.md) — Current v0.1 slice status and recorded design decisions
- [`idea.md`](idea.md) & [`plan.md`](plan.md) — Original design rationale and milestone roadmap

## Quality Gates

Run `npm run check` before opening a pull request. It executes Prettier formatting, ESLint (`--max-warnings=0`), strict TypeScript typechecking, Vitest unit + jsdom tests with >= 80% coverage across `src/`, and both runtime-neutral and Node TypeScript builds.

## License

Licensed under the [Apache License, Version 2.0](LICENSE).
