# DataCalculator — Agent Onboarding & Authoring Guide

_For humans and AI coding agents._
Everything you need to author typed, relational, reactive `.datacalc` workbooks, validate and evaluate them locally from the command line with Node.js (zero install), script scenarios programmatically, and hand off live interactive models in the DataCalculator Workbench.

- **DataCalculator Workbench Web UI:** `https://calc.cognotik.com/`
- **Standalone Node.js CLI & Library (Node 18+, zero deps):** `https://calc.cognotik.com/datacalc.mjs`
- **Documentation Reader:** `https://calc.cognotik.com/docs.html`

## Documentation Map

- **[Agent Onboarding Guide (`onboarding.md`)](./onboarding.md)** — Quick start, local agent verification loop, optimization & solving workflow, programmatic scripting, and share link handoff.
- **[Language & Standard Library Reference (`language.md`)](./language.md)** — Complete syntax, types, relational queries, operator precedence, all 41 built-in functions & special forms (including `ALL`, `ANY`, `ALLDIFFERENT`, `NO_OVERLAP`, `CUMULATIVE`), and error codes.
- **[Optimization & Solvers (`optimization.md`)](./optimization.md)** — Declarative `variable` & `goal` modeling, automatic classification (`1d-root`, `1d-opt`, `lp`, `milp`, `nlp-smooth`, `blackbox`), Dual-Number AD, sensitivity analysis, and optional HiGHS WASM adapter.
- **[Constraint Programming & Sequencing (`constraint-solving.md`)](./constraint-solving.md)** — Finite-domain CP (`cp-fd`), scheduling (`NO_OVERLAP`, `CUMULATIVE`), solvable `ref` variables, permutation routing (`seq-2opt`), and optional CP-SAT adapter.
- **[Node.js CLI & Scripting (`cli.md`)](./cli.md)** — Downloadable single-file `datacalc.mjs` CLI subcommands (`check`, `eval`, `solve`, `inspect`, `format`, `convert`, `share`, `prompt`), flags, exit codes, and ES module imports.
- **[Workbook DSL & JSON Format (`format.md`)](./format.md)** — EBNF grammar, alias normalization, lossless Canonical JSON interchange, and HTML `<script type="text/x-datacalc">` blocks.
- **[Reactive Model & Semantics (`model.md`)](./model.md)** — Value algebra, null/error propagation, topological evaluation, early cutoff, instance recursion, and relation indexing.
- **[Host Integration & Embedding (`embedding.md`)](./embedding.md)** — Declarative `<form data-calc>`, `[data-calc-mount]` views, programmatic `load()`/`mount()`, and sandboxed `<iframe>` embedding.

---

## 1. Quick Start

### 1.1 Download the standalone Node.js CLI (zero install)

DataCalculator ships a single-file, zero-dependency ES module directly from the website — no `npm install`, `package.json`, or repository clone required:

```bash
mkdir -p .datacalc
curl -fsSL https://calc.cognotik.com/datacalc.mjs -o .datacalc/datacalc.mjs
chmod +x .datacalc/datacalc.mjs
```

### 1.2 Print the compact language cheatsheet (optional)

Emit a registry-generated system prompt summarizing declarations, types, relational operators, and every built-in function:

```bash
node .datacalc/datacalc.mjs prompt
```

### 1.3 Write a workbook (`pricing.datacalc`)

```text
// SaaS pricing & unit economics model
input seats: integer = 25          { min: 1, max: 10000 }
input pricePerSeat: money(USD) = 29 { min: 0 }
input annualDiscount: percent = 15% { min: 0, max: 50% }
input infraCostPerSeat: money(USD) = 4.50 { min: 0 }

monthlyRevenue = seats * pricePerSeat
annualRevenue  = monthlyRevenue * 12 * (1 - annualDiscount)
annualCost     = seats * infraCostPerSeat * 12
grossMargin    = (annualRevenue - annualCost) / annualRevenue

constraint annualRevenue > 0
constraint grossMargin >= 60%

view form(seats, pricePerSeat, annualDiscount) -> monthlyRevenue, annualRevenue, grossMargin
```

### 1.4 Validate, check assertions, and run scenarios

```bash
# 1. Validate syntax, diagnostics, runtime errors, constraints, and assertions
node .datacalc/datacalc.mjs check pricing.datacalc \
  --assert "grossMargin > 0.75" \
  --json

# 2. Evaluate specific expressions with temporary input overrides
node .datacalc/datacalc.mjs eval pricing.datacalc annualRevenue grossMargin \
  --set seats=100 \
  --set annualDiscount=20%

# 3. Inspect the full evaluated state and dependency graph
node .datacalc/datacalc.mjs inspect pricing.datacalc --only params
```

### 1.5 Mint a clickable Workbench link for a human

Once verified, generate a self-contained `#w=` URL that opens your exact model, row data, and checks directly in the live browser workbench:

```bash
node .datacalc/datacalc.mjs share pricing.datacalc
```

---

## 2. Recommended Agent Verification Loop

When prototyping financial models, capacity plans, pricing calculators, or relational data checks:

1. **Author** the `.datacalc` model (and optional `rows.json` + `checks.txt`).
2. **Validate** with `node .datacalc/datacalc.mjs check model.datacalc --rows rows.json --checks checks.txt --json`.
   - Confirm `"ok": true`.
   - Fix any `diagnostics` errors (and warnings with `--strict`), `runtimeErrors` (such as `#DivideByZero`, `#TypeMismatch`, `#NotFound`, `#CycleDetected`), failed `constraints`, or failed `assertions`.
3. **Probe edge cases** with `eval` + `--set` overrides (e.g., zero inputs, extreme bounds, missing rows):
   ```bash
   node .datacalc/datacalc.mjs eval model.datacalc payment --set annualRate=0% --raw
   ```
4. **Solve** (for optimization, scheduling, or goal-seek models):
   ```bash
   node .datacalc/datacalc.mjs solve model.datacalc --rows rows.json --json
   ```
   Or run an ad-hoc goal seek on any workbook without editing source:
   ```bash
   node .datacalc/datacalc.mjs solve pricing.datacalc --target annualRevenue=25000 --vary seats --json
   ```
5. **Canonicalize** before saving or committing:
   ```bash
   node .datacalc/datacalc.mjs format model.datacalc --write
   ```
6. **Hand off** to a human via `share` (clickable `#w=` link) or **convert** to Canonical JSON (`convert model.datacalc --rows rows.json -o model.dc.json`) for storage or embedding.

---

## 3. Dual-Use Programmatic Scripting in Node.js

`datacalc.mjs` is both an executable CLI and a standard ES module exporting the full DOM-free DataCalculator engine (`load`, `Workbook`, `formatValue`, `isError`, `STDLIB`, etc.):

```js
import { load, isError } from './.datacalc/datacalc.mjs';

const wb = load(`
  input rate: percent = 6.5%
  input principal: money(USD) = 300000
  payment = PMT(rate / 12, 360, -principal)
`);

for (const r of [0.05, 0.06, 0.07, 0.08]) {
  wb.set('rate', r);
  const p = wb.get('payment');
  if (isError(p)) throw new Error(`${p.code}: ${p.message}`);
  console.log(`${(r * 100).toFixed(1)}% -> $${p.toFixed(2)}/mo`);
}

wb.dispose();
```

---

## 4. Worked Relational Example (Products & Orders)

**`orders.datacalc`:**

```text
input taxRate: percent = 8% { min: 0, max: 30% }

sheet Products {
  key id: string
  name: string { required }
  price: money(USD) { min: 0 }
  unitsSold = SUM(Orders[product == this].qty)
  revenue   = SUM(Orders[product == this].lineTotal)
}

sheet Orders {
  product: ref Products
  qty: integer = 1 { min: 1 }
  lineTotal = qty * product.price
}

subtotal = SUM(Orders.lineTotal)
total    = subtotal * (1 + taxRate)

constraint total >= subtotal
view table(Products, id, name, price, unitsSold, revenue)
view table(Orders, product, qty, lineTotal)
```

**`rows.json`:**

```json
{
  "Products": [
    { "id": "p1", "name": "Widget", "price": 25 },
    { "id": "p2", "name": "Gadget", "price": 40 }
  ],
  "Orders": [
    { "product": "p1", "qty": 2 },
    { "product": "p2", "qty": 1 }
  ]
}
```

**`checks.txt`:**

```text
// Every line is a boolean expression checked against the live workbook
subtotal == 90
round(total, 2) == 97.2
Products["p1"].unitsSold == 2
Products["p2"].revenue == 40
```

Verify and share in two commands:

```bash
node .datacalc/datacalc.mjs check orders.datacalc --rows rows.json --checks checks.txt --json
node .datacalc/datacalc.mjs share orders.datacalc --rows rows.json --checks checks.txt
```

---

## 5. Optimization, Constraint Solving & Sequencing

DataCalculator includes a built-in, zero-dependency deterministic solver suite covering **8 problem classes**, selected automatically from your workbook's AST:

| Problem Class | Built-In Solver   | Typical Use Cases                                                               |
| :------------ | :---------------- | :------------------------------------------------------------------------------ |
| `1d-root`     | `brent-root`      | 1D goal seek (`goal target(payment, 2500)`)                                     |
| `1d-opt`      | `brent-min`       | 1D nonlinear optimization (EOQ, pricing curve, batch sizing)                    |
| `lp`          | `simplex-2phase`  | Continuous linear allocation across sheets (with shadow prices & reduced costs) |
| `milp`        | `bnb-simplex`     | Integer/binary selection & staffing (`IF(boolVar, cost, 0)` auto-linearized)    |
| `nlp-smooth`  | `lbfgs-alm`       | Smooth constrained nonlinear models via Forward-Mode Dual-Number AD             |
| `cp`          | `cp-fd`           | Finite-domain CSP, `ref` assignment, `ALLDIFFERENT`, `NO_OVERLAP`, `CUMULATIVE` |
| `sequencing`  | `seq-2opt`        | Routing & ordering on `ordered by` sheets (`ALLDIFFERENT` + `prev` transitions) |
| `blackbox`    | `blackbox-halton` | Nonsmooth (`abs`, `SWITCH`, `IF`) or mixed continuous + discrete models         |

### Quick Optimization Example

```text
variable price: money(USD) = 30 in [10, 120]
demand = 1000 - 8 * price
profit = (price - 15) * demand
goal maximize(profit)
```

Run from the CLI or programmatically in Node.js:

```bash
node .datacalc/datacalc.mjs solve pricing.datacalc --json
```

```js
import { load } from './.datacalc/datacalc.mjs';

const wb = load(
  'variable price: money(USD) = 30 in [10, 120]\nprofit = (price - 15) * (1000 - 8 * price)\ngoal maximize(profit)',
);
const res = wb.solve();
console.log(res.status, res.problemClass, wb.get('price'), wb.get('profit'));
// Or ad-hoc goal seek on any input:
// wb.goalSeek('profit', 20000, 'price');
wb.dispose();
```

See [Optimization & Solvers (`optimization.md`)](./optimization.md) and [Constraint Programming & Sequencing (`constraint-solving.md`)](./constraint-solving.md) for full details, sheet-level decision variables, and pluggable WASM adapters (`createHighsBackend`, `createCpSatBackend`).

---

## 6. Pre-Ship Checklist

- `node .datacalc/datacalc.mjs check <file> --strict --json` exits `0` with `"ok": true`.
- Every `input` declares explicit types and sensible `{ min, max }` bounds where applicable.
- Domain invariants are encoded as `constraint` statements (and edge-case regression tests in a `checks.txt` file).
- Reverse-relation queries use the indexed `Sheet[refCol == this]` shape and disambiguate colliding column names with `it.col` vs `this.col` (no `DC2041` warnings).
- Division or lookup expressions that can legitimately encounter zero or missing rows are guarded with `IF(...)`, `??`, or `try(expr, fallback)`.
