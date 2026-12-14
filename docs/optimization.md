# DataCalculator — Optimization & Solving Design

_Status: Proposed Design (targets DataCalculator v0.2+)_
_Builds on: [`idea.md`](../idea.md) §12, [`docs/model.md`](model.md), [`docs/format.md`](format.md)_

---

## 1. Purpose & Motivation

DataCalculator v0.1 is strictly directional:

```text
inputs + stored cells  ──▶  pure formulas (DAG)  ──▶  outputs + constraint checks
```

As anticipated in [`idea.md` §12](../idea.md), many real-world spreadsheet and calculator questions run in the reverse direction:

- **Goal seek (1D inverse):** _"What `principal` gives a \$2,500 monthly `payment`?"_
- **Pricing / continuous optimization (NLP):** _"What `price` maximizes `profit`, given a nonlinear demand curve?"_
- **Resource allocation (LP):** _"How many units of each product in `Products` should we manufacture to maximize margin without exceeding material capacities?"_
- **Portfolio & budgeting (Constrained NLP):** _"Choose asset weights in `Assets` summing to 100% that maximize return while keeping portfolio variance below a threshold."_
- **Selection & scheduling (MILP / Discrete):** _"Pick a subset of rows in `Projects` (`boolean` / `integer` decisions) maximizing value within a budget and prerequisite constraints."_

In v0.1, `variable` and `goal` statements are already preserved as raw lines in `src/syntax/statements.ts` and `src/syntax/json.ts`, and flagged with info diagnostic `DC9001-unsolved` in `src/engine/workbook.ts`. `ErrorCode` in `src/core/types.ts` already reserves `'NoConvergence'`.

This document specifies how to turn those placeholders into a first-class, deterministic, embeddable optimization system that preserves DataCalculator's core principles:

1. **Declarative, not imperative.** Authors declare decision variables, constraints, and goals in `.datacalc`; the runtime selects and runs an appropriate solver.
2. **Names and relations, not coordinates.** Decision variables can be scalar parameters or **per-row sheet columns**, addressed by row identity (`Products["P-1"].units`), never cell ranges like `B2:B50`.
3. **Pure, deterministic, and safe to embed.** Solving runs under deterministic evaluation/iteration/gas budgets (never wall-clock timers by default), uses no `eval`, and stays safe on untrusted workbooks without an iframe.
4. **Zero-dependency core, pluggable heavy backends.** Common calculator-scale problems (1D goal seek, small-to-medium LP/MILP, smooth and black-box NLP) are solved by a tiny, zero-dependency TypeScript solver portfolio. Large industrial problems can opt into WASM backends (such as HiGHS or OR-Tools) via a clean `SolverBackend` adapter interface.
5. **Directed reactivity stays intact.** Optimization is an explicit, transactional operation (`wb.solve()`) that commits winning values in a single `wb.batch()`, rather than turning every keystroke into an opaque search.

### Explicit Non-Goals (Optimization v1)

- **Symbolic algebra / closed-form formula inversion** (e.g., algebraically rearranging `y = a * x + b` into `x = (y - b) / a`).
- **General cyclic simultaneous equation solving** across arbitrary formula cycles (formulas remain a DAG; solving varies explicit `variable` nodes to satisfy `constraint`s and optimize a `goal`).
- **Stochastic / non-deterministic search by default.** Any multi-start or metaheuristic fallback uses deterministic low-discrepancy sequences (e.g., Halton/Sobol) or a fixed-seed PRNG so identical inputs always produce identical solutions across runtimes.

---

## 2. DSL Syntax & Semantics

### 2.1 Upgrading `variable` and `goal` from Raw Declarations

Currently (`src/syntax/statements.ts`), `variable` and `goal` are parsed via `rawLine()` into `RawDecl`. Optimization replaces them with structured AST nodes (`VariableDecl` / `ParamDecl` with `role: 'variable'`, `ColumnDecl` with `role: 'variable'`, and `GoalDecl`).

#### Scalar Decision Variables

A `variable` declaration is a **solvable input**: during normal directed evaluation it behaves identically to an `input` (holds an initial/current value, is editable via `wb.set()`, and appears in forms), while also registering itself as a decision variable for `wb.solve()`.

```text
// Continuous variable with domain bounds
variable price: money(USD) = 50 in [10, 100]

// Equivalent form using standard options block
variable price: money(USD) = 50 { min: 10, max: 100 }

// Integer, boolean, and discrete enum variables
variable headcount: integer = 10 in [1, 50]
variable expandFactory: boolean = false
variable plan: enum("starter", "pro", "enterprise") = "pro"

// Variable without explicit initial value defaults to midpoint of [min, max],
// min if lower-bounded, max if upper-bounded, or 0 / false / first enum option
variable x: number in [0, 10]
```

**Backward compatibility with v0.1 tests and drafts:** Existing v0.1 source such as:

```text
input price: number = 10
variable price in [10, 100]
```

(seen in `tests/engine.test.ts`) is accepted as a **modifier form**: if `variable <name> ...` references an already-declared `input`, it promotes that input to a decision variable and merges its domain bounds instead of emitting `DC2002-duplicate`. Canonical formatting (`toSource()`) normalizes both forms cleanly.

#### Sheet-Level (Relational) Decision Variables

DataCalculator's key advantage over traditional spreadsheets is that sheets are typed collections. A `sheet` may declare one or more `variable` columns:

```text
sheet Products {
  key id: string
  name: string
  margin: money(USD)
  maxDemand: integer { min: 0 }

  variable units: integer = 0 { min: 0, max: maxDemand }
  profit = units * margin
}
```

Semantics of a `variable` column:

- It is a **stored column** (each row holds a concrete value persisted in `toJSON()` and editable via `wb.set()`).
- At solve time, every row `r` in `Products` instantiates one decision variable addressed by `Products[r].units`.
- **Row-scoped bounds:** `min` and `max` expressions on a variable column may reference other stored/computed columns of the same row (like `max: maxDemand`) provided those bound expressions do not depend on any decision variable (enforced statically; cyclic bounds emit `DC6005-variable-bound-cycle`).
- **Fixed / pinned cells:** A host or user may pass `fix: ['Products["P-1"].units']` in `SolveOptions` (or mark a cell fixed in UI) to hold specific decision cells at their current values during a solve.

#### Goal Declarations

```text
goal minimize(totalCost)
goal maximize(totalProfit)
goal target(payment, 2500)
goal satisfy
```

| Form                            | Meaning                                                                                                                                                                                |
| :------------------------------ | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `goal minimize(expr)`           | Minimize scalar numeric `expr` subject to all constraints and variable bounds.                                                                                                         |
| `goal maximize(expr)`           | Maximize scalar numeric `expr` subject to all constraints and variable bounds.                                                                                                         |
| `goal target(expr, targetExpr)` | Drive `expr` to equal `targetExpr` (goal seek). Equivalent to finding a root of `expr - targetExpr = 0` (or minimizing `(expr - targetExpr) ** 2` when multi-variable or constrained). |
| `goal satisfy`                  | Feasibility-only: find any variable assignment satisfying all constraints and bounds.                                                                                                  |

In Optimization v1, a workbook may declare **at most one** `goal` (multiple `goal` statements emit `DC6002-multiple-goals`; multi-objective Pareto / lexicographic goals are left for v2). Callers may also supply an ad-hoc `goal` in `wb.solve({ goal: ... })` without modifying workbook source.

#### Constraints (Scalar and Relational)

Existing workbook-level `constraint <expr>` declarations automatically become **hard constraints** for the solver:

```text
constraint SUM(Products.laborHours) <= availableHours
constraint SUM(Allocation.weight) == 1
```

To make relational constraints ergonomic and statically analyzable for LP/MILP extraction, Optimization adds two clean extensions:

1. **Sheet-scoped constraints** inside `sheet { ... }`:

   ```text
   sheet Products {
     key id: string
     maxDemand: integer
     variable units: integer = 0 { min: 0 }
     constraint units <= maxDemand
   }
   ```

   A sheet-scoped constraint expands to one constraint per row during solving (and evaluates to a boolean per row in `wb.constraints()`).

2. **`ALL(collection, predicate)` and `ANY(collection, predicate)`** in `src/stdlib/` / evaluator (or `.every()`/`.some()` aliases):
   ```text
   constraint ALL(Resources, used <= capacity)
   ```
   This replaces opaque `COUNT(Resources[used > capacity]) == 0` patterns with a structure the solver analyzer can decompose into individual per-row linear/smooth inequalities `Resources[r].used <= Resources[r].capacity`.

### 2.2 Grammar Additions (EBNF)

```ebnf
variable_decl  = "variable" ident [ ":" type_expr ] [ "=" expr ] [ domain_clause ] [ opts ] ;
domain_clause  = "in" "[" expr "," expr "]"
               | "in" "{" expr { "," expr } "}" ;

goal_decl      = "goal" ( "minimize" "(" expr ")"
                        | "maximize" "(" expr ")"
                        | "target" "(" expr "," expr ")"
                        | "satisfy" ) ;

sheet_member   = column_decl
               | "variable" column_decl
               | "constraint" expr ;
```

### 2.3 Canonical JSON Representation

To preserve lossless round-tripping (`docs/format.md` §3) and backward compatibility with v0.1 JSON files:

```ts
export interface CanonicalParam {
  input?: true;
  variable?: true; // true for scalar decision variables (implies mutable like input)
  type?: string;
  formula: string;
  opts?: CanonicalOpts;
}

export interface CanonicalColumn {
  type?: string;
  key?: true;
  variable?: true; // true for per-row decision variable columns (implies stored)
  formula?: string;
  default?: string;
  opts?: CanonicalOpts;
}

export interface CanonicalSheet {
  orderedBy?: string;
  columns: Record<string, CanonicalColumn>;
  constraints?: string[]; // sheet-scoped constraints
  rows?: Record<string, unknown>[];
  overrides?: Record<string, Record<string, unknown>>;
}

export interface CanonicalGoal {
  kind: 'minimize' | 'maximize' | 'target' | 'satisfy';
  expr?: string;
  target?: string;
}

export interface CanonicalJson {
  datacalc: string;
  params?: Record<string, CanonicalParam>;
  sheets?: Record<string, CanonicalSheet>;
  constraints?: string[];
  views?: string[];
  goal?: CanonicalGoal;
  // Legacy v0.1 fields still accepted on load():
  variables?: string[];
  goals?: string[];
}
```

Every expression inside `goal` and `constraints` continues to be individually re-parsed via `parseExpr()` on load, preserving the statement-injection defense (`DC4003-bad-json`).

---

## 3. Static Analysis, Problem Classification & IR

Because DataCalculator formulas are pure, typed, and already organized into a schema-level dependency graph (`this.deps` and `this.rdeps` in `src/engine/workbook.ts`), the solver does not have to treat every workbook as an opaque black box.

```mermaid
flowchart TD
  WB["Workbook Model + Rows"] --> Extract["1. Extract Decision Vector X & Bounds"]
  Extract --> Slice["2. Active Subgraph Slicing"]
  Slice --> Decomp["3. Constraint Decomposition"]
  Decomp --> Classify["4. AST Linearity & Smoothness Analysis"]
  Classify --> Dispatch{"Problem Class"}
  Dispatch -->|"1D Continuous"| S1["Brent Root / 1D Min"]
  Dispatch -->|"Linear (Continuous)"| S2["Two-Phase Revised Simplex (LP)"]
  Dispatch -->|"Linear + Int/Bool"| S3["Branch-and-Bound + Simplex (MILP)"]
  Dispatch -->|"Smooth Nonlinear"| S4["Forward-Mode AD + Projected L-BFGS / AugLag"]
  Dispatch -->|"Nonsmooth / Mixed"| S5["Nelder-Mead / Pattern Search + Low-Discrepancy Multi-Start"]
  Dispatch -->|"Optional Backend"| S6["WASM Adapter (HiGHS / OR-Tools)"]
  S1 & S2 & S3 & S4 & S5 & S6 --> Verify["5. Independent Full-Workbook Verification"]
  Verify --> Commit["6. Single Transactional batch() Commit"]
```

### 3.1 Decision Vector Extraction

At solve time, the analyzer flattens all active (unfixed) decision variables into an ordered vector $x = (x_0, x_1, \dots, x_{n-1})$ with deterministic ordering (declaration order for params, then sheet declaration order × `orderedRows(sh)` order for sheet variable columns):

```ts
export interface DecisionVar {
  readonly index: number;
  readonly path: string; // e.g. "price" or 'Products["P-1"].units'
  readonly kind: 'continuous' | 'integer' | 'boolean' | 'enum';
  readonly min: number; // -Infinity if unbounded below
  readonly max: number; // +Infinity if unbounded above
  readonly discreteValues?: readonly Value[]; // for enum or `in { ... }`
  readonly initial: number; // current numeric value (or index for enum)
}
```

- `percent` and `money(CUR)` map directly to `'continuous'` in internal numeric scale (`6.5%` = `0.065`).
- `boolean` maps to `'boolean'` with `min: 0, max: 1` (converted to `false`/`true` on writeback).
- `enum(...)` maps to `'enum'` indexed `0 .. k-1`.

### 3.2 Active Subgraph Slicing

Given the set of schema nodes touched by $X$ and the target nodes (the `goal` expression plus all `constraint` expressions):

1. Compute $R_{\text{fwd}}$: all nodes reachable downstream from any variable node via `rdeps`.
2. Compute $R_{\text{bwd}}$: all nodes reachable upstream from the `goal` and `constraint` nodes via `deps`.
3. The **active subgraph** is $A = R_{\text{fwd}} \cap R_{\text{bwd}}$, ordered by `this.order`.

During solver iterations, **only nodes in $A$ are evaluated**. Unrelated sheets, formatting, display-only columns, and views are untouched. Any constant sub-expressions outside $R_{\text{fwd}}$ are read directly from cached workbook values.

### 3.3 Constraint Decomposition (Boolean → Numerical Residuals)

A naive black-box solver evaluating `constraint a <= b` only sees `true` or `false`, giving zero gradient information about _how close_ a candidate is to feasibility. The analyzer decomposes constraint ASTs into numerical residual functions:

| Constraint AST                                     | Residual Representation                                                                                        | Feasibility Condition          |
| :------------------------------------------------- | :------------------------------------------------------------------------------------------------------------- | :----------------------------- |
| `lhs <= rhs`                                       | Inequality: $g(x) = \text{lhs} - \text{rhs}$                                                                   | $g(x) \le 0$                   |
| `lhs >= rhs`                                       | Inequality: $g(x) = \text{rhs} - \text{lhs}$                                                                   | $g(x) \le 0$                   |
| `lhs < rhs`                                        | Strict inequality: $g(x) = \text{lhs} - \text{rhs} + \varepsilon$                                              | $g(x) \le 0$                   |
| `lhs > rhs`                                        | Strict inequality: $g(x) = \text{rhs} - \text{lhs} + \varepsilon$                                              | $g(x) \le 0$                   |
| `lhs == rhs`                                       | Equality: $h(x) = \text{lhs} - \text{rhs}$                                                                     | $                              | h(x) | \le \text{tol}$ |
| `c1 && c2` or `AND(c1, c2)`                        | Conjunction: split into separate constraints $[c_1, c_2]$                                                      | All hold                       |
| `ALL(Sheet, pred)`                                 | Expand over current rows of `Sheet` (if `Sheet` membership doesn't depend on $X$), decompose each row's `pred` | All hold                       |
| Other boolean expr (e.g., `c1 \|\| c2`, `IF(...)`) | Indicator constraint: $0$ if `true`, $+1$ if `false`                                                           | $= 0$ (forces nonsmooth class) |

### 3.4 Structural Classification (Affine / Smooth / Black-Box)

The analyzer walks the AST of nodes in $A$ using an abstract domain over expressions:

```text
ExprClass ::= Constant | Affine | Smooth | Nonsmooth
```

Propagation rules:

- **Constant:** literals, non-variable inputs, stored non-variable cells, any node not in $R_{\text{fwd}}$.
- **Affine:** decision variable; `Affine ± Affine`; `Constant * Affine`; `Affine / Constant` (nonzero); `SUM(list of Affine)`; `AVG(fixed-length list of Affine)`; `-Affine`.
- **Smooth:** `Affine * Affine`; `Smooth / Smooth`; `Smooth ** Constant`; `Constant ** Smooth`; `sqrt`, `exp`, `ln`, `log`, `pow`, `PMT` (in `principal`, `rate`, `nper`, `fv`).
- **Nonsmooth:** `IF`/`IFS`/`SWITCH`/`?:` whose condition is non-Constant; `MIN`/`MAX`/`ABS`/`CLAMP`/`ROUND`/`FLOOR`/`CEIL`/`MEDIAN`; `%` (modulo); filters `Sheet[pred]` or `SORT`/`TOP` whose predicate/key is non-Constant; any indicator constraint; any `enum` variable.

From this classification, the dispatcher selects the strongest applicable problem class:

| Problem Class    | Condition                                                                                                                                  |
| :--------------- | :----------------------------------------------------------------------------------------------------------------------------------------- |
| **`1d-root`**    | 1 continuous variable, `goal target(f, t)`, no other active constraints.                                                                   |
| **`1d-opt`**     | 1 continuous variable, `minimize`/`maximize`, no other active constraints.                                                                 |
| **`lp`**         | All variables continuous; objective (if any) and all constraints are `Affine`.                                                             |
| **`milp`**       | Objective and all constraints are `Affine`; at least one `integer` or `boolean` variable (and no `enum` variables unless one-hot encoded). |
| **`nlp-smooth`** | All variables continuous; objective and all constraints are `Smooth` (or `Affine`).                                                        |
| **`blackbox`**   | Nonsmooth expressions, `enum` variables, or mixed-integer nonlinear models.                                                                |

### 3.5 Exact Sparse LP/MILP Matrix Extraction

When the problem classifies as `lp` or `milp`, we need the exact standard form:

$$\min_x \; c^\top x + c_0 \quad \text{subject to} \quad A_{\text{ub}} x \le b_{\text{ub}}, \quad A_{\text{eq}} x = b_{\text{eq}}, \quad l \le x \le u$$

Instead of error-prone numerical finite differences, DataCalculator can extract $(c, A, b)$ **algebraically and exactly** by running the active-subgraph evaluator once in **Affine Form** (`{ constant: number, coeffs: Map<number, number> }`):

- Each decision variable $x_j$ evaluates to `{ constant: 0, coeffs: Map([[j, 1]]) }`.
- Every affine operator (`+`, `-`, `*` by scalar, `/` by scalar, `SUM`, `AVG`) combines sparse maps in $O(\text{nnz})$.
- Sheet relations, `LOOKUP`, `this`, `prev`, and `OrderLines[order == this]` work automatically with zero special-casing!
- If any operation produces a non-finite number or encounters a dynamic error (`#DivideByZero`, `#NotFound`), extraction aborts cleanly and reports a structured diagnostic.

This single-pass symbolic evaluation handles relational sheet models effortlessly—a 50-product, 10-resource LP extracts its exact sparse matrix in under 1 ms.

### 3.6 New Authoring & Solver Diagnostics

Aligned with existing error code ranges (`DC1xxx` lex/parse, `DC2xxx` resolve, `DC3xxx` graph, `DC4xxx` data, `DC5xxx` view, `DC9xxx` unsupported):

| Code                           | Severity  | Meaning                                                                              |
| :----------------------------- | :-------- | :----------------------------------------------------------------------------------- |
| `DC6001-invalid-variable-type` | `error`   | `variable` declared with unsolvable type (e.g., `string`, `date`, `ref`).            |
| `DC6002-multiple-goals`        | `error`   | More than one `goal` declaration in the same workbook.                               |
| `DC6003-invalid-bounds`        | `error`   | Variable lower bound exceeds upper bound (`min > max`).                              |
| `DC6004-goal-not-numeric`      | `error`   | `minimize`/`maximize`/`target` expression does not produce a scalar numeric value.   |
| `DC6005-variable-bound-cycle`  | `error`   | A variable's `min`/`max` expression depends on a decision variable.                  |
| `DC6010-unlinked-goal`         | `warning` | Goal expression does not depend on any declared `variable`.                          |
| `DC6011-unbounded-variable`    | `info`    | Continuous variable has no finite bounds (useful warning for NLP/black-box solvers). |

---

## 4. Solver Architecture & Algorithm Portfolio

### 4.1 Module Layout & Dependency Direction

`src/solver/` sits beside `src/engine/` and preserves the strict downward dependency rule (`plan.md` §4): **zero DOM imports, zero `Intl` imports, zero runtime dependencies**.

```text
src/solver/
├─ types.ts          SolveOptions, SolveResult, SolveStatus, SolverBackend, DecisionVar
├─ analyze.ts        Variable extraction, active subgraph slicing, constraint decomposition, classification
├─ shadow.ts         Lightweight trial evaluator (standard, affine-form, and dual-number modes)
├─ brent.ts          1D root finding (Brent) & 1D bounded minimization (Brent/golden-section)
├─ simplex.ts        Two-Phase Revised Simplex (LP) with Bland's anti-cycling rule + duals
├─ branchBound.ts    Deterministic Branch-and-Bound over Simplex (MILP)
├─ nlp.ts            Forward-mode AD (dual numbers) + Projected L-BFGS-B + Augmented Lagrangian
├─ blackbox.ts       Bounded Nelder-Mead + Deterministic Pattern Search + Halton multi-start
└─ index.ts          Dispatcher, verification pass, and public solve() entry point
```

### 4.2 Pluggable `SolverBackend` Interface

The built-in portfolio covers interactive calculator workloads with zero external dependencies (~10–15 KB gzip). For large-scale MILP, QP, or scheduling workloads, hosts can register an optional external backend (such as HiGHS WASM or OR-Tools WASM):

```ts
export interface LinearProblemIR {
  readonly vars: readonly DecisionVar[];
  readonly sense: 'minimize' | 'maximize' | 'satisfy';
  readonly objectiveOffset: number;
  readonly objectiveCoeffs: readonly number[]; // length n
  readonly constraints: readonly {
    readonly source: string;
    readonly coeffs: readonly [varIndex: number, coeff: number][]; // sparse row
    readonly op: '<=' | '==' | '>=';
    readonly rhs: number;
  }[];
}

export interface SolverBackend {
  readonly name: string;
  readonly supports: readonly ProblemClass[];
  solveLinear?(
    ir: LinearProblemIR,
    limits: SolverLimits,
    signal?: AbortSignal,
  ): Promise<BackendSolution> | BackendSolution;
  solveGeneral?(
    oracle: TrialOracle,
    limits: SolverLimits,
    signal?: AbortSignal,
  ): Promise<BackendSolution> | BackendSolution;
}
```

### 4.3 Built-In Zero-Dependency Solvers

#### 1. 1D Goal Seek & Bounded Minimization (`brent.ts`)

- **Goal seek (`1d-root`):** Expands a deterministic search bracket around the variable's initial value (respecting `[min, max]`), then runs **Brent's method** (combining bisection, secant, and inverse quadratic interpolation).
  - Guaranteed convergence on any continuous sign-changing bracket; superlinear speed (~8–15 evaluations for mortgage `PMT` goal seek).
  - If no sign change is found, falls back to 1D minimization of $(f(x) - t)^2$ to report either an exact tangent root or the closest achievable value (`NoConvergence` / `infeasible` with diagnostic).
- **1D optimization (`1d-opt`):** **Brent's parabolic + golden-section search** over `[min, max]` (with deterministic multi-bracket sweep across `[min, max]` if non-unimodal).

#### 2. Linear Programming (`simplex.ts`)

- **Algorithm:** **Two-Phase Simplex** (Revised/tableau form with sparse-friendly column pricing and **Bland's rule** for tie-breaking).
  - Bland's rule guarantees finite termination with zero cycling, even on degenerate relational models (common in assignment/transportation problems).
  - Phase I finds a basic feasible solution or proves **infeasibility** with a certificate.
  - Phase II finds the **provable global optimum** or detects **unboundedness**.
- **Sensitivity analysis for free:** The final Simplex basis directly yields **shadow prices (dual values)** for every constraint and **reduced costs** for every variable—a major analytical upgrade over simple goal seek.

#### 3. Mixed-Integer Linear Programming (`branchBound.ts`)

- **Algorithm:** **Branch-and-Bound** using `simplex.ts` for LP relaxations at each node:
  - Best-bound node selection (with deterministic tie-breaking by node ID).
  - Most-fractional variable branching (deterministic index tie-break).
  - Bounded by `limits.maxBranchNodes` (default `2_000`) and `limits.solveGasBudget`.
  - If the node budget is reached after finding at least one integer-feasible solution, returns `status: 'feasible'` with the incumbent solution and its optimality gap (`mipGap`), rather than discarding good work.
- **Target scale:** Instant (< 50 ms) for typical workbook problems (10–80 integer/binary variables). Larger MILPs emit a hint suggesting the optional HiGHS WASM backend.

#### 4. Smooth Constrained Nonlinear Programming (`nlp.ts`)

- **Exact Gradients via Forward-Mode Automatic Differentiation (Dual Numbers):**
  - Because DataCalculator evaluates formulas with a compact pure AST interpreter, adding a dual-number evaluation mode (`{ v: number, d: number }`) takes ~100 lines of code and covers `+`, `-`, `*`, `/`, `**`, `sqrt`, `exp`, `ln`, `log`, `PMT`, `SUM`, `AVG`.
  - Exact gradients eliminate finite-difference step-size tuning and cancellation error.
- **Unconstrained / Box-Constrained:** **Projected L-BFGS-B** (or projected gradient with Barzilai-Borwein step sizes + Armijo backtracking line search) for fast convergence on smooth objectives like pricing curves or unconstrained least squares.
- **Equality & Inequality Constraints:** **Augmented Lagrangian Method (ALM)** wrapping the box-constrained inner solver:
  - Smoothly penalizes constraint violations $h(x) = 0$ and $\max(0, g(x)) = 0$ while updating Lagrange multipliers $\lambda, \mu$ across outer iterations.
  - Handles nonlinear constraints (e.g., quadratic portfolio variance $\le \sigma_{\max}^2$) cleanly in pure TypeScript without requiring a full interior-point linear algebra stack.

#### 5. Nonsmooth, Discrete & Black-Box Fallback (`blackbox.ts`)

- **Continuous nonsmooth** (e.g., models containing `IF`, `MIN`, `MAX`, `ROUND`, or variable-dependent filters): **Box-projected Nelder-Mead Simplex** with exact $L_1$ constraint penalty, plus deterministic restarts from a **Halton low-discrepancy sequence** over `[min, max]`.
- **Mixed-integer / `enum` nonlinear:** **Deterministic Pattern / Coordinate Search** (sweeping discrete choices and continuous step sizes $\Delta \to \Delta / 2$) seeded by Halton multi-start.

### 4.4 Solver Portfolio Summary

| Problem Class        | Built-In Algorithm                      | Optimality Guarantee                 | Typical Scale                | External Backend Option             |
| :------------------- | :-------------------------------------- | :----------------------------------- | :--------------------------- | :---------------------------------- |
| `1d-root` / `1d-opt` | Brent's method                          | Local / global on bracket            | 1 var                        | —                                   |
| `lp`                 | Two-Phase Simplex (Bland)               | **Global optimum** + duals           | ≤ 300 vars × 300 constraints | `@datacalc/solver-highs`            |
| `milp`               | Branch-and-Bound + Simplex              | **Global optimum** (within node cap) | ≤ 60–100 int/bool vars       | `@datacalc/solver-highs`            |
| `nlp-smooth`         | Dual-number AD + Projected L-BFGS / ALM | Local KKT optimum                    | ≤ 100 continuous vars        | Custom `SolverBackend`              |
| `blackbox`           | Nelder-Mead / Pattern Search + Halton   | Best-found feasible                  | ≤ 30 vars                    | `@datacalc/solver-ortools` (CP-SAT) |

---

## 5. Execution Semantics, Transactions & Resource Safety

### 5.1 Shadow Evaluation (Zero Side Effects During Search)

During solving, candidate assignments $x^{(k)}$ are **never** written directly into `Workbook.values` or `SheetModel.data`, and **never** fire `wb.on('change', ...)` listeners.

Instead, `ShadowEvaluator` holds a lightweight overlay map for nodes in the active subgraph $A$:

- Reads of variable nodes return $x^{(k)}_j$.
- Reads of computed nodes in $A$ evaluate and memoize into the trial overlay.
- Reads of all other nodes pass straight through to the underlying `Workbook` caches.
- Relation indexes (`this.indexes`) remain valid whenever no `ref` column is a decision variable (which is always true in Optimization v1 since `ref` is not a solvable type).

### 5.2 Independent Verification & Transactional Commit

Before returning a `'optimal'` or `'feasible'` result:

1. The winning vector $x^*$ is checked against the **full, unmodified evaluator** (catching any edge cases where a relaxation or numerical tolerance could mask a `#DivideByZero`, `#ConstraintViolation`, or `#InvalidInput`).
2. If `opts.apply !== false`, the workbook commits all variable values in **one `wb.batch(() => { ... })`**, emitting a single glitch-free `ChangeSet` to all views and subscribers.
3. If the solver returns `'infeasible'`, `'unbounded'`, `'limit_exceeded'`, `'no_convergence'`, or `'error'`, the live workbook state is **never mutated**.

### 5.3 Deterministic Resource Metering

Consistent with [`plan.md` §2](../plan.md) and [`docs/model.md` §4](model.md), solver limits are measured in **deterministic counts**, never wall-clock time:

```ts
export interface SolverLimits {
  maxSolveEvaluations: number; // default: 10_000 trial evaluations
  maxSolveIterations: number; // default: 1_000 algorithm iterations
  maxBranchNodes: number; // default: 2_000 MILP branch-and-bound nodes
  solveGasBudget: number; // default: 50_000_000 total evaluator steps
  tolerance: number; // default: 1e-7 feasibility & optimality tolerance
}
```

- Every trial evaluation deducts its actual evaluator step count from `solveGasBudget`.
- Exceeding any budget halts immediately and deterministically at the exact same iteration on Node, Chromium, Firefox, and WebKit, returning `status: 'limit_exceeded'` (with best-found feasible point attached if one exists).
- For interactive browser UIs, `solveAsync()` additionally accepts a standard `AbortSignal` so the host can cancel a long solve cleanly without affecting deterministic batch/CLI runs.

### 5.4 Explicit vs. Reactive Solving

- **Default: Explicit (`wb.solve()`).** Solving is triggered by user action (clicking "Solve" in UI, calling `wb.solve()` in code, or running `datacalc solve` in CLI). This prevents unexpected jumps while editing inputs and keeps keystroke latency under 16 ms.
- **Opt-in Reactive Pattern:** Hosts that want live goal-seeking or live LP re-optimization on slider drag can subscribe to `wb.on('change', ...)` (filtering out solver-originated batches) and call `wb.solveAsync({ signal })` inside a debounced handler or Web Worker. Because `Workbook` notifications are already batched and worker-ready (`idea.md` §8.4), no engine redesign is required.

---

## 6. Programmatic API

### 6.1 Workbook Methods

```ts
export type SolveStatus =
  'optimal' | 'feasible' | 'infeasible' | 'unbounded' | 'limit_exceeded' | 'no_convergence' | 'error';

export type ProblemClass = '1d-root' | '1d-opt' | 'lp' | 'milp' | 'nlp-smooth' | 'blackbox';

export interface SolveOptions {
  /** Override the workbook's declared goal for this run. */
  goal?: CanonicalGoal;
  /** Restrict solving to a subset of variable paths (others stay fixed). */
  vary?: readonly string[];
  /** Hold specific variable paths fixed at their current values. */
  fix?: readonly string[];
  /** Commit solution to the workbook on success (default: true). */
  apply?: boolean;
  /** Deterministic solver resource limits. */
  limits?: Partial<SolverLimits>;
  /** Optional external backend (e.g. HiGHS WASM). */
  backend?: SolverBackend;
  /** Optional cancellation signal (solveAsync only). */
  signal?: AbortSignal;
  /** Optional progress callback (solveAsync only). */
  onProgress?: (p: SolveProgress) => void;
}

export interface ConstraintReport {
  readonly source: string;
  readonly rowId?: string;
  readonly ok: boolean;
  readonly residual?: number; // <= 0 when satisfied
  readonly slack?: number; // >= 0 for inequalities
  readonly dual?: number; // shadow price (LP / smooth NLP)
}

export interface SolveResult {
  readonly status: SolveStatus;
  readonly problemClass: ProblemClass;
  readonly solver: string; // e.g. 'brent-root', 'simplex-2phase', 'bnb-simplex', 'lbfgs-alm', 'highs-wasm'
  readonly objective?: {
    readonly kind: CanonicalGoal['kind'];
    readonly expr?: string;
    readonly initialValue: number | null;
    readonly value: number | null;
  };
  /** Map of variable path -> solved value. */
  readonly values: Readonly<Record<string, Value>>;
  /** Map of variable path -> value prior to solving (for diffing/revert). */
  readonly initialValues: Readonly<Record<string, Value>>;
  readonly constraints: readonly ConstraintReport[];
  readonly sensitivity?: {
    readonly reducedCosts?: Readonly<Record<string, number>>;
    readonly shadowPrices?: Readonly<Record<string, number>>;
    readonly mipGap?: number;
  };
  readonly stats: {
    readonly evaluations: number;
    readonly iterations: number;
    readonly gasUsed: number;
    readonly branchNodes?: number;
  };
  readonly diagnostics: readonly Diagnostic[];
  /** Commit this solution into the workbook (useful when run with apply: false). */
  apply(): void;
}
```

Added to `Workbook` (`src/engine/workbook.ts`):

```ts
class Workbook {
  solve(opts?: SolveOptions): SolveResult;
  solveAsync(opts?: SolveOptions): Promise<SolveResult>;

  /** Convenience helper for 1D goal seek without editing workbook source. */
  goalSeek(
    targetExpr: string,
    targetValue: number,
    variablePath: string,
    opts?: Omit<SolveOptions, 'goal' | 'vary'>,
  ): SolveResult;
}
```

### 6.2 Example Usage

```ts
import { load } from 'datacalc';

const wb = load(`
  variable principal: money(USD) = 300000 in [50000, 1000000]
  input annualRate: percent = 6.5%
  input years: integer = 30
  payment = PMT(annualRate / 12, years * 12, -principal)
  goal target(payment, 2500)
`);

const res = wb.solve();
// res.status === 'optimal'
// res.problemClass === '1d-root'
// res.solver === 'brent-root'
// wb.get('principal') ≈ 395526.78
```

Ad-hoc goal seek on an ordinary workbook with no `variable` or `goal` declarations:

```ts
const res = wb.goalSeek('payment', 2500, 'principal');
```

---

## 7. Views, Plain HTML, Workbench UI & CLI Integration

### 7.1 DOM-Free View Tree (`src/view/`)

To respect Principle 2 (keep the fixed view vocabulary small and never turn it into a layout language):

- `FieldNode` and `ColumnNode` gain `variable?: boolean` so trusted renderers can visually distinguish solvable decision variables from ordinary inputs (e.g., a subtle badge or lock/pin toggle).
- `FormTree` gains an optional `solver?: { goal: string; hasVariables: boolean }` summary when the workbook declares a `goal` (or when `defaultViews()` builds a view for a workbook with a `goal`).
- `src/dom/views.ts` renders a standard accessible `<button type="button">Solve</button>` + `<output role="status">` using `textContent` and whitelisted attributes only—no author markup, no `innerHTML`.

### 7.2 Plain HTML Binding (`mountDocument`)

```html
<form data-calc="pricing">
  <label
    >Price ($)
    <input type="number" name="price" value="50" min="10" max="100" data-variable />
  </label>
  <p>Profit: <output name="profit" data-format="currency"></output></p>
  <button type="button" data-calc-solve>Optimize Price</button>
  <output data-calc-solve-status></output>
</form>

<script type="text/x-datacalc" for="pricing">
  demand = 1000 - 8 * price
  profit = (price - 15) * demand
  goal maximize(profit)
</script>
```

- `data-variable` marks an HTML control as a decision variable (inheriting its `min`, `max`, `step`, and `data-type` bounds).
- `data-calc-solve` wires a button to `wb.solve()` and updates `data-calc-solve-status` with the human-readable outcome (e.g., `"Optimal (12 evals)"` or `"Infeasible: 1 constraint violated"`).

### 7.3 Workbench Harness (`harness/`)

- Add a **Solver** tab (alongside Values, Checks, Graph, JSON) that displays:
  - Detected problem class (`1D Root`, `LP`, `MILP`, `Smooth NLP`, `Black-Box`) and active solver.
  - **Solve** (preview or apply) and **Revert** buttons.
  - Variable diff table (`path`, `before`, `after`, `delta`, `bounds`, `reduced cost`).
  - Constraint table (`constraint`, `status`, `slack`, `shadow price`).
  - Iteration, evaluation, and gas counters.
- Add built-in optimization examples to `harness/examples.ts` (Mortgage Goal Seek, Production Mix LP, Portfolio Allocation NLP, Project Selection MILP).

### 7.4 CLI (`src/node/cli.ts`)

Add a `solve` subcommand to `datacalc.mjs`:

```bash
# Solve a workbook's declared goal
node datacalc.mjs solve model.datacalc --rows rows.json --json

# Ad-hoc goal seek
node datacalc.mjs solve mortgage.datacalc --target payment=2500 --vary principal

# Ad-hoc optimization with custom limits
node datacalc.mjs solve mix.datacalc --rows products.json --goal "maximize(totalProfit)" --max-evals 5000

# Write solved values back as Canonical JSON
node datacalc.mjs solve mix.datacalc --rows products.json --out solved.dc.json
```

Exit codes align with existing CLI conventions (`src/node/cli.ts`):

- `0` — `optimal` or `feasible`
- `1` — `infeasible`, `unbounded`, `no_convergence`, `limit_exceeded`, or `error`
- `2` — CLI usage / I/O error

Update `buildSystemPrompt()` (`datacalc prompt`) to document `variable`, `goal`, sheet-scoped `constraint`, `ALL()`, and `datacalc solve`, enabling AI agents to author, check, and solve models in a single verification loop.

---

## 8. Worked Examples

### 8.1 Mortgage Goal Seek (`1d-root`)

```text
variable principal: money(USD) = 300000 in [50000, 2000000]
input annualRate: percent      = 6.5%   { min: 0%, max: 30% }
input years: integer           = 30     { min: 1, max: 50 }

payment = PMT(annualRate / 12, years * 12, -principal)

goal target(payment, 2500)
view form(principal, annualRate, years) -> payment
```

### 8.2 Relational Production Mix (`lp`)

```text
sheet Resources {
  key id: string
  capacity: number { min: 0 }
  used = SUM(Recipe[resource == this].totalRequired)
  constraint used <= capacity
}

sheet Products {
  key id: string
  margin: money(USD)
  maxDemand: number { min: 0 }
  variable units: number = 0 { min: 0, max: maxDemand }
  profit = units * margin
}

sheet Recipe {
  product: ref Products
  resource: ref Resources
  perUnit: number { min: 0 }
  totalRequired = product.units * perUnit
}

totalProfit = SUM(Products.profit)
goal maximize(totalProfit)
```

Notice how `Recipe` and `Resources` use ordinary relational links and reverse-relation indexes (`Recipe[resource == this]`). Affine-form extraction automatically builds the exact sparse constraint matrix $A x \le b$ and returns shadow prices for each `Resource` row's `capacity`.

### 8.3 Portfolio Allocation (`nlp-smooth`)

```text
input riskAversion: number = 2.0 { min: 0 }

sheet Assets {
  key ticker: string
  expectedReturn: percent
  volatility: percent
  maxWeight: percent = 40%
  variable weight: percent = 0% { min: 0%, max: maxWeight }
}

portfolioReturn   = SUM(Assets.map(a => a.weight * a.expectedReturn))
portfolioVariance = SUM(Assets.map(a => (a.weight * a.volatility) ** 2))
utility           = portfolioReturn - riskAversion * portfolioVariance

constraint SUM(Assets.weight) == 1
goal maximize(utility)
```

### 8.4 Project Selection / Knapsack (`milp`)

```text
input budget: money(USD) = 500000 { min: 0 }

sheet Projects {
  key id: string
  name: string
  cost: money(USD)
  value: money(USD)
  variable selected: boolean = false
}

totalCost  = SUM(Projects.map(p => IF(p.selected, p.cost, 0)))
totalValue = SUM(Projects.map(p => IF(p.selected, p.value, 0)))

constraint totalCost <= budget
goal maximize(totalValue)
```

_(Note: Recognizing `IF(boolVar, constExpr, 0)` as `boolVar * constExpr` during affine analysis lets idiomatic `IF`-based knapsack models classify as `milp` rather than falling back to `blackbox`.)_

---

## 9. Testing, Verification & Security

### 9.1 Verification Invariants

1. **Independent Feasibility Check:** Every `'optimal'` or `'feasible'` result is verified against a fresh evaluation of the full workbook: all variable bounds, types (`integer`/`boolean`/`enum`), and `wb.constraints()` must hold within `tolerance`.
2. **Differential Oracle Testing:**
   - Test `simplex.ts` and `branchBound.ts` against an external LP/MILP oracle (HiGHS in dev/CI tests) on generated random LPs/MILPs and classic benchmarks (diet, transportation, knapsack, degenerate LPs).
   - Test dual-number gradients in `nlp.ts` against central finite differences across every differentiable operator and stdlib function.
3. **Determinism Property Tests (`fast-check`):** Running `wb.solve()` twice on cloned workbooks (and across Node + browser engines) yields bit-identical `values`, `objective.value`, `evaluations`, and `gasUsed`.
4. **No-Mutation-on-Failure Invariant:** Failed solves (`infeasible`, `unbounded`, `limit_exceeded`, `no_convergence`) leave `wb.toJSON()` byte-identical to before `wb.solve()`.

### 9.2 Conformance Suite — Category K (Optimization)

Extend the language-neutral JSON conformance suite (`plan.md` §8) with **Category K**:

- 1D goal seek (exact root, bounded infeasible target, non-monotonic function)
- LP (optimal with shadow prices, degenerate basis anti-cycling, infeasible, unbounded)
- MILP (knapsack, assignment, integer-infeasible LP-feasible case, node-cap incumbent)
- Smooth NLP (quadratic box-constrained, equality-constrained simplex, nonlinear inequality)
- Nonsmooth / discrete fallback (`IF`, `MIN`/`MAX`, `enum` variable)
- Relational sheet variables with row-scoped bounds and `fix` overrides
- Deterministic gas/evaluation limit exhaustion

### 9.3 Security & Host Protection

- **Gas & Iteration Caps:** All solvers enforce `solveGasBudget`, `maxSolveEvaluations`, `maxSolveIterations`, and `maxBranchNodes`. Hostile models (high-dimensional MILP, non-convex traps, `DivideByZero` / `NaN` in objectives) terminate deterministically without freezing the host thread.
- **No Dynamic Code:** Affine extraction, dual-number AD, and all built-in solvers operate on the parsed AST and numeric arrays only—preserving strict CSP (`no unsafe-eval`) and Trusted Types compliance.
- **Optional WASM Isolation:** External WASM backends (`@datacalc/solver-highs`) are opt-in and never bundled into the default core library, keeping the default bundle within the `plan.md` M7 budget.

---

## 10. Phased Implementation Plan

| Phase                                        | Scope                                                                                                                                                                                                            | Exit Criteria                                                                                                    |
| :------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------- |
| **Phase 1: Syntax, Schema & Analysis**       | Structured `variable` (param + sheet column), `goal`, sheet-scoped `constraint`, `ALL()`/`ANY()`, Canonical JSON v1.1 round-trip, `DC6xxx` diagnostics, active subgraph slicer, problem classifier.              | Existing tests pass; `variable`/`goal` round-trip losslessly; classifier unit tests cover all 6 problem classes. |
| **Phase 2: Shadow Evaluator & 1D Goal Seek** | `ShadowEvaluator`, `brent.ts`, `wb.solve()`, `wb.goalSeek()`, transactional `batch()` commit, `datacalc solve` CLI command.                                                                                      | Mortgage and nonlinear 1D goal-seek fixtures pass; gas exhaustion deterministic.                                 |
| **Phase 3: Built-In LP & MILP**              | Affine-form sparse extractor, `simplex.ts` (Two-Phase + Bland's rule + duals), `branchBound.ts`, `IF(boolVar, c, 0)` linearization.                                                                              | Differential tests against HiGHS pass with zero disagreements on feasible/infeasible/unbounded LPs and MILPs.    |
| **Phase 4: Built-In NLP & Black-Box**        | Dual-number AD mode in `ShadowEvaluator`, Projected L-BFGS-B + Augmented Lagrangian (`nlp.ts`), Nelder-Mead + Pattern Search + Halton multi-start (`blackbox.ts`).                                               | Gradient checks pass; portfolio NLP and nonsmooth/enum benchmarks converge deterministically.                    |
| **Phase 5: Views, Harness & WASM Adapter**   | `FieldNode.variable`, `data-variable` / `data-calc-solve` DOM bindings, Workbench Solver tab + 4 examples, `solveAsync()` with `AbortSignal`, optional `@datacalc/solver-highs` adapter, Conformance Category K. | Browser/jsdom tests and axe accessibility checks pass; `npm run check` green with ≥ 80% coverage.                |

---

## 11. Open Design Questions

1. **Interaction with Exact Decimal / Money (ADR-002):** When `money(USD)` moves from IEEE-754 doubles to scaled `BigInt` decimals, solvers should run internally in IEEE-754 `number` (for speed and linear algebra compatibility) and quantize/round back to the column's decimal scale during the final verification pass—explicitly re-checking constraints after rounding so no penny-rounding violation slips through.
2. **Dynamic Row Membership in Filters:** If a filter predicate `Sheet[price < x]` depends on a decision variable `x`, the set of matching rows changes discontinuously as `x` varies. In Optimization v1, any variable-dependent filter automatically demotes the problem to `blackbox`. Supporting big-M linearization for indicator filters is a potential v2 enhancement.
3. **Soft Constraints & Priorities:** Real-world scheduling models often have "preferable" constraints (e.g., `{ soft: true, penalty: 100 }`). The options syntax `{ ... }` on `constraint` can support this cleanly in v2 without grammar breakage; v1 keeps all constraints hard.
4. **Multi-Objective Optimization:** Supporting multiple `goal` statements via lexicographic priority (`goal minimize(cost) { priority: 1 }`) or Pareto frontier sweeps (`wb.pareto(...)`) is a natural follow-on once single-objective solving is proven.
