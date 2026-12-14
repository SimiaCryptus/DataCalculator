# DataCalculator — Node.js CLI & Scripting Reference

**DataCalculator** ships a **single-file, zero-dependency Node.js (`>= 18`) ES module** (`datacalc.mjs`) that works both as a **command-line tool** for local agentic validation, prototyping, and CI checks, and as an **importable JavaScript library**.

---

## 1. Download & Install

Download the self-contained script directly from the hosted site (no `npm install` required; works offline afterward):

```bash
curl -fsSL https://calc.cognotik.com/datacalc.mjs -o datacalc.mjs
chmod +x datacalc.mjs
```

Or run directly from a repository checkout after `npm run build:cli`:

```bash
node dist/datacalc.mjs --help
```

---

## 2. Commands Overview

```text
node datacalc.mjs <command> [file|-] [options]
```

Pass `-` instead of a file path to read workbook source from `stdin`. Both `.datacalc` text DSL and Canonical JSON (`.dc.json`) inputs are auto-detected.

| Command                    | Description                                                                                  | Exit Code                                   |
| :------------------------- | :------------------------------------------------------------------------------------------- | :------------------------------------------ |
| `check <file\|->`          | Validate syntax, static diagnostics, runtime `#Error` values, `constraint`s, and assertions  | `0` clean · `1` failed · `2` usage/IO       |
| `eval <file\|-> [expr...]` | Evaluate one or more expressions (or all params if omitted), with optional `--set` overrides | `0` ok · `1` expr error · `2` usage/IO      |
| `solve <file\|->`          | Solve a declared `goal` or ad-hoc `--goal`/`--target` using the built-in solver suite        | `0` solved · `1` infeasible/err · `2` usage |
| `inspect <file\|->`        | Dump evaluated params, sheets, constraints, dependency graph, topo order, and schema as JSON | `0` ok · `2` usage/IO                       |
| `format <file\|->` (`fmt`) | Canonicalize `.datacalc` source (normalizes aliases and applies `--set` overrides)           | `0` ok · `1` `--check` diff · `2` usage/IO  |
| `convert <file\|->`        | Losslessly convert between `.datacalc` text DSL and Canonical JSON (`.dc.json`)              | `0` ok · `2` usage/IO                       |
| `share <file\|->`          | Generate a clickable `https://calc.cognotik.com/#w=...` Workbench URL                        | `0` ok · `2` usage/IO                       |
| `prompt`                   | Print the compact registry-generated LLM language cheatsheet                                 | `0` ok                                      |

---

## 3. Flags & Options

### Common Options

| Flag                           | Description                                                                                                               |
| :----------------------------- | :------------------------------------------------------------------------------------------------------------------------ |
| `-r, --rows <file.json>`       | Load initial sheet rows from a JSON file (`{ "SheetName": [ ... ] }`)                                                     |
| `--rows-json <json>`           | Load initial sheet rows from an inline JSON string                                                                        |
| `-s, --set <path=value>`       | Override an input parameter or sheet cell before running (repeatable, e.g. `-s principal=400000 -s 'Orders["#1"].qty=5'`) |
| `--json`                       | Emit structured machine-readable JSON on `stdout`                                                                         |
| `-o, --out <path>`             | Write command output to `<path>` instead of `stdout`                                                                      |
| `-h, --help` / `-v, --version` | Print help text or version and exit                                                                                       |

### Command-Specific Options

| Command   | Flag                  | Description                                                                                         |
| :-------- | :-------------------- | :-------------------------------------------------------------------------------------------------- |
| `check`   | `-c, --checks <file>` | File of boolean assertion expressions (one per line; `//` comments and blank lines ignored)         |
| `check`   | `-a, --assert <expr>` | Inline boolean assertion expression (repeatable)                                                    |
| `check`   | `--strict`            | Fail (exit `1`) on warning diagnostics as well as errors                                            |
| `check`   | `--allow-errors`      | Allow runtime cell/param `#Error` values without failing the check                                  |
| `eval`    | `--at <Sheet[row]>`   | Evaluate expression(s) in a specific row's scope (e.g. `--at 'Products["p1"]'`)                     |
| `eval`    | `--raw`               | Print bare value(s) without `expr = ` labels (ideal for shell command substitution)                 |
| `eval`    | `--format`            | Pretty-format output values via `Intl`                                                              |
| `solve`   | `--goal <spec>`       | Override goal: `minimize(e)`, `maximize(e)`, `target(e, v)`, or `satisfy`                           |
| `solve`   | `--target <expr=val>` | Ad-hoc goal seek target (e.g. `--target payment=2500 --vary principal`)                             |
| `solve`   | `--vary <path>`       | Decision variable path to vary (repeatable)                                                         |
| `solve`   | `--fix <path>`        | Decision variable path to hold fixed at its current value (repeatable)                              |
| `solve`   | `--max-evals <n>`     | Cap trial evaluations during solving                                                                |
| `solve`   | `--tol <num>`         | Convergence and constraint feasibility tolerance                                                    |
| `solve`   | `--write-json`        | Emit the solved workbook as Canonical JSON                                                          |
| `inspect` | `--only <section>`    | Output one section: `params`, `sheets`, `constraints`, `graph`, `order`, `schema`, or `diagnostics` |
| `format`  | `-w, --write`         | Rewrite the input file in place                                                                     |
| `format`  | `--check`             | Exit `1` if the file is not already in canonical form (useful in CI)                                |
| `convert` | `--to <json\|source>` | Target format (auto-inferred from input format/extension if omitted)                                |
| `share`   | `-c, --checks <file>` | Embed a checks file into the generated Workbench `#w=` link                                         |
| `share`   | `--base <url>`        | Override base URL (default: `https://calc.cognotik.com/`)                                           |

---

## 4. Stdin / Stdout & Exit Code Contract

- **`stdout`**: Reserved strictly for command results (JSON reports, evaluated values, canonical source, share URLs, or the system prompt) so scripts and agents can parse output cleanly.
- **`stderr`**: Used exclusively for CLI usage errors, I/O errors, and `--check` notices.
- **Exit Codes**:
  - `0` — Success (all diagnostics, constraints, and assertions passed)
  - `1` — Validation failure, failed constraint/assertion, runtime `#Error` in `eval`, or unformatted file in `format --check`
  - `2` — Invalid CLI arguments, missing file, or malformed JSON option

### `check --json` Output Schema

```json
{
  "ok": true,
  "summary": {
    "errors": 0,
    "warnings": 0,
    "runtimeErrors": 0,
    "constraints": { "total": 1, "passed": 1 },
    "assertions": { "total": 2, "passed": 2 }
  },
  "diagnostics": [],
  "runtimeErrors": [],
  "constraints": [{ "source": "payment > 0", "value": true, "ok": true }],
  "assertions": [{ "line": 2, "source": "round(payment, 2) == 1896.2", "value": true, "ok": true }]
}
```

---

## 5. Examples

```bash
# 1. Validate a workbook with row data and a checks file
node datacalc.mjs check orders.datacalc --rows rows.json --checks checks.txt --json

# 2. Capture a single computed number in a shell script
PAYMENT=$(node datacalc.mjs eval mortgage.datacalc 'round(payment, 2)' --set principal=450000 --set annualRate=6% --raw)
echo "Monthly payment: $PAYMENT"

# 3. Evaluate a sheet expression in a specific row's scope via stdin
cat orders.datacalc | node datacalc.mjs eval - 'revenue / unitsSold' --rows rows.json --at 'Products["p1"]'

# 4. Inspect the dependency graph and topological order
node datacalc.mjs inspect orders.datacalc --only graph

# 5. Convert .datacalc + rows.json into lossless Canonical JSON
node datacalc.mjs convert orders.datacalc --rows rows.json -o orders.dc.json

# 6. Check formatting in CI
node datacalc.mjs format orders.datacalc --check

# 7. Solve a declared optimization model or ad-hoc goal seek
node datacalc.mjs solve mix.datacalc --rows products.json --json
node datacalc.mjs solve mortgage.datacalc --target payment=2500 --vary principal --json

# 8. Generate a live Workbench link for review
node datacalc.mjs share orders.datacalc --rows rows.json --checks checks.txt
```

---

## 6. Importing `datacalc.mjs` as a Node.js Library

Because `datacalc.mjs` guards its CLI entry point with a direct-invocation check, you can `import` it directly in any Node.js ES module script without triggering CLI execution:

```js
import { load, formatValue, encodeShareUrl } from './datacalc.mjs';

const wb = load('input x: number = 10\ny = x ** 2 + 1');
wb.set('x', 12);
console.log(formatValue(wb.get('y'))); // 145
console.log(encodeShareUrl({ source: wb.toSource(), rows: '', checks: 'y == 145' }));
wb.dispose();
```

Exported symbols include `load`, `Workbook`, `DEFAULT_LIMITS`, `parseSource`, `parseExpr`, `printSource`, `jsonToSource`, `formatExpr`, `formatValue`, `coerce`, `STDLIB`, `SPECIAL`, `FUNCTIONS`, `isError`, `isRef`, `err`, `ref`, `deepEqual`, `textOf`, `collectRuntimeErrors`, `encodeShareUrl`, `buildSystemPrompt`, and `runCli`.
