# Implementation status (v0.1 slice)

This is the first working slice of `plan.md`. It is a single package whose folders mirror the planned packages:

| Folder         | Planned package                 | Status                                                                                                                                                                                                                                                                                                                                 |
| -------------- | ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/core`     | `@datacalc/core`                | Value, error and diagnostic types; deep equality; "did you mean"                                                                                                                                                                                                                                                                       |
| `src/language` | `@datacalc/language`            | Lexer with forbidden-token rejection, Pratt parser, closed alias set, canonical formatter                                                                                                                                                                                                                                              |
| `src/syntax`   | `@datacalc/syntax`              | Statements: `input`, params, `sheet` (key/ref/stored/computed/opts), `constraint`, `view`, `variable`, `goal`; canonical printer; canonical JSON ↔ text (M3)                                                                                                                                                                           |
| `src/stdlib`   | `@datacalc/stdlib`              | Aggregates, math, text, `PMT`, `FIRST`/`ONE`/`UNIQUE`; lazy forms in the evaluator                                                                                                                                                                                                                                                     |
| `src/engine`   | `@datacalc/engine` (+ analyzer) | Scope rules (incl. DC2041 ambiguity error), static dependency graph, cycle paths, incremental recalculation with early cutoff and batching, refs, reverse relations, `NotFound`, overrides, `InvalidInput`, step budget, ordered sheets with `prev`/`next`, self-ref hierarchies with instance-level `CycleDetected`, relation indexes |
| `src/format`   | `@datacalc/format`              | Display formatting (only `Intl` user)                                                                                                                                                                                                                                                                                                  |
| `src/view`     | `@datacalc/view`                | DOM-free view trees, fixed `form`/`table`/`value` vocabulary, default views (M5)                                                                                                                                                                                                                                                       |
| `src/dom`      | `@datacalc/dom`                 | `data-calc` forms, `data-type="percent"` scaling, `<output>`/`data-bind`/`data-formula` sinks, grids, templates, attribute whitelist, `mount()`, `textContent` only                                                                                                                                                                    |

Run `npm install && npm test`, or `npm run check` for the full gate (deps, format, lint, typecheck, tests with
coverage, build). The DOM suites (`tests/*.dom.test.ts`) run under `jsdom`.
`scripts/preflight.mjs` runs before `npm test`, `npm run coverage` and `npm run check`. It fails with a clear
message if a dependency is not installed or missing from `package-lock.json`. Fix that with `npm install`, then commit the lockfile.

## Harness

`npm run dev` serves `harness/index.html`, a browser test and demo bench that imports the library straight from `src/`.

- **Editor:** source, rows (JSON) and checks, where each check is one boolean formula per line. Diagnostics are clickable and jump to their location.
- **Output tabs:** live `mount()` preview, all values, checks and constraints, watched formulas, the dependency graph (with Mermaid export), the change-set log, and canonical text/JSON with a round-trip check.
- **Extras:** built-in examples, share links (the workbook is encoded in the URL hash), autosave, and light and dark themes.

## Design decisions taken (log in `design-issues.md`)

- **Q2:** `%` is a percent marker only when it is glued to a number and not followed by an operand. Otherwise it is modulo.
- **Sheet member ambiguity:** `name: type = literal` is a stored column with a default (§5.4 `discount: percent = 0%`). `name: type = formula` is a computed column with a result annotation (§5.3).
- **Q7:** comparisons with `null` yield `null`, except `==` and `!=`, which compare strictly. `SORT` places nulls last.
- **Q8:** an aggregate propagates the first error in iteration order.
- **Q9:** the step budget applies per cell or param evaluation.
- **Q10:** `IF`, `IFS`, `SWITCH`, `AND`, `OR`, `try`, `??`, `&&` and `||` are lazy.
- **Q20:** keyless rows accept an explicit `_id`.
- Keyed rows use their key as row ID, and key columns are immutable.

## Not yet implemented

- Exact decimals for `money` and `decimal`. Numbers are IEEE doubles for now (ADR-002 is pending).
- Units and dimensional analysis, and type checking beyond input coercion.
- Compiled VM. A tree-walking evaluator with a step counter serves as the reference oracle.
- Recalculation at cell granularity. It currently works at column granularity, with early cutoff per column.
- CLI, conformance fixtures, the Markdown2 adapter, grids, templates, the fixed view vocabulary and the playground.

## M3: serialization (done)

- `toSource()` prints canonical text. Aliases are rewritten and inputs carry their current values. Comments are not yet preserved.
- `toJSON()` and `load(json)` round-trip losslessly.
  - Stored values, overrides (`sheet.overrides[id][col]`) and `InvalidInput` raw text are all preserved.
  - Keyless sheets always emit `_id` (Q20). Loaded `#n` ids advance the id counter.
- Column options are stored under `opts` as canonical expression text, or `true` for flags.
- JSON formulas are re-parsed individually and names must be identifiers, so JSON cannot inject statements (`DC4003-bad-json`).
- Param/sheet interleaving is not kept in JSON. JSON→JSON is stable, and text→text is stable after one pass.
- **Q5/Q6:** ordered sheets sort by a _stored_ key column (DC2013 otherwise); ties use insertion order and null keys sort last. Unordered sheets iterate in insertion order.
- **§8.3 self-references:** a column may read itself through another row (`prev`, `next`, a self-`ref`, or a reverse relation on its own sheet). Such columns are evaluated per cell with memoisation. Reading itself through `this`, `it` or a bare name is still a static cycle.
- **§8.5 indexes:** `Sheet[refCol == this]` uses a lazily built index. If any referring row holds a dangling or invalid ref, it falls back to a scan so the result (including `NotFound`) is identical.
- Performance diagnostics for non-indexable predicates on large sheets. `LOOKUP` still scans.

`npm run build:site` compiles the harness and the `examples/` pages into `site-dist/`. `npm run preview` serves that
build locally. `deploy.sh` builds and syncs only `site-dist/` to S3. Never upload the source tree: browsers cannot run
`.ts` files, and S3 serves them with a non-JavaScript MIME type.
