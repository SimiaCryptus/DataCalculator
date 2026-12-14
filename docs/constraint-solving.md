# DataCalculator — Constraint Programming & Sequencing Design

_Status: Design & Implementation Plan (extends [`docs/optimization.md`](optimization.md))_

---

## 1. Motivation & Problem Scope

[`docs/optimization.md`](optimization.md) adds continuous, linear, mixed-integer linear, smooth nonlinear, and black-box optimization (`1d-root`, `1d-opt`, `lp`, `milp`, `nlp-smooth`, `blackbox`).

A distinct family of spreadsheet and operations-research problems relies on **combinatorial structure, discrete assignment, interval scheduling, and permutation ordering**:

1. **Constraint Satisfaction & Assignment (CSP / CP):**
   - Shift rostering: assign each row in `Shifts` a `nurse: ref Nurses` subject to qualifications, no double-booking, and fairness limits.
   - Graph coloring, Sudoku, N-Queens, exam timetabling: finite-domain integers/enums with `!=` and `ALLDIFFERENT`.
2. **Interval Scheduling (Disjunctive & Cumulative):**
   - Job-shop / machine scheduling: choose integer `start` times for `Tasks` subject to precedence (`start >= predecessor.end`) and `NO_OVERLAP` on shared machines, minimizing makespan (`MAX(Tasks.end)`).
   - Resource-constrained project scheduling (RCPSP): `CUMULATIVE` resource capacity limits over time.
3. **Sequencing & Routing (Permutations):**
   - Traveling salesperson / delivery routing / job sequencing: choose a permutation `order: integer in [1, COUNT(Stops)]` with `ALLDIFFERENT(Stops.order)` on an `ordered by order` sheet so `prev` / `next` formulas compute leg distances, setup times, or running makespan.

General-purpose black-box search cannot propagate combinatorial constraints (`ALLDIFFERENT`, `NO_OVERLAP`, `CUMULATIVE`), and hand-linearizing them into big-M MILP models is verbose and scales poorly. DataCalculator's relational primitives (`ref` columns, `ordered by`, `prev`/`next`, typed sheets) make Constraint Programming (CP) and Sequencing first-class, readable, and statically analyzable.

---

## 2. Language & Standard Library Additions

All new primitives are **pure boolean functions** during normal directed evaluation, so workbooks remain 100% deterministic, inspectable, and valid even without invoking the solver.

### 2.1 Solvable `ref Sheet` Decision Variables

Lift the `DC6001-invalid-variable-type` restriction for `ref TargetSheet` columns and parameters:

```text
sheet Shifts {
  key id: string
  day: integer
  variable nurse: ref Nurses
  cost = nurse.hourlyRate * 8
}
```

- **Directed semantics:** `Shifts[r].nurse` is a normal stored `ref Nurses` column (defaulting to the first row of `Nurses` if omitted).
- **Solver semantics:** Maps to a finite-domain `ref` decision variable over `0 .. COUNT(Nurses) - 1`, with `discreteValues` holding the ordered `RefValue`s (or row IDs) of `Nurses`. Following `nurse.hourlyRate` behaves like a CP **Element** constraint.

### 2.2 Global Constraint Functions

| Function           | Signature                                                         | Directed Evaluation Semantics                                                                                                              | CP / Sequencing Semantics                                                                                          |
| :----------------- | :---------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------- |
| **`ALLDIFFERENT`** | `ALLDIFFERENT(list)`                                              | `true` iff all non-null elements in `list` are pairwise distinct (`deepEqual`).                                                            | Global `allDifferent` propagator; triggers permutation / sequencing detection when domain size equals list length. |
| **`NO_OVERLAP`**   | `NO_OVERLAP(rows, startExpr, durationExpr)`                       | `true` iff for every pair of rows $i \ne j$ in `rows`, $s_i + d_i \le s_j$ or $s_j + d_j \le s_i$ (zero-duration intervals never overlap). | Disjunctive scheduling constraint (`noOverlap`); propagates interval start-time bounds directly.                   |
| **`CUMULATIVE`**   | `CUMULATIVE(rows, startExpr, durationExpr, demandExpr, capacity)` | `true` iff at every interval start point $t = s_i$, $\sum_{j : s_j \le t < s_j + d_j} \text{demand}_j \le \text{capacity}$.                | Cumulative resource constraint (`cumulative`); propagates timetable energy/capacity bounds.                        |

Like `ALL`, `ANY`, and `SORT`, `NO_OVERLAP` and `CUMULATIVE` bind candidate rows (`cand: el`) in their row-level expressions (`startExpr`, `durationExpr`, `demandExpr`) and also accept single-argument lambdas (`t => t.start`).

### 2.3 Dynamic `ordered by` on Variable Columns

When a sheet is declared `sheet Stops ordered by sequence` where `sequence` is a `variable` column:

- `ShadowEvaluator` dynamically sorts the sheet's row IDs by the trial `sequence` values during each evaluation so `prev` and `next` reflect the candidate permutation!
- This makes routing, changeover/setup-time sequencing, and running-schedule models expressible in 5 lines of `.datacalc`.

---

## 3. Classification & `CpProblemIR`

### 3.1 Extended `ProblemClass`

Add two classes to `ProblemClass`:

```ts
export type ProblemClass = '1d-root' | '1d-opt' | 'lp' | 'milp' | 'nlp-smooth' | 'cp' | 'sequencing' | 'blackbox';
```

Classification priority (after `1d-root`, `1d-opt`, `lp`, `milp`, `nlp-smooth`):

1. **`sequencing`**:
   - All active decision variables are discrete (`integer`), and at least one group of $k \ge 3$ variables shares an `ALLDIFFERENT` constraint whose integer domain `[min, max]` has size $k$ (a permutation group, e.g., `order in [1, N]` with `ALLDIFFERENT(Stops.order)`), AND there is an optimization goal (`minimize` / `maximize`) or `ordered by` variable dependency.
   - _(Note: small exact permutation CSPs with `goal satisfy` or $k \le 8$ with complex side constraints still route to `cp` for exact solving; larger permutation optimization routes to `sequencing`.)_
2. **`cp`**:
   - All active decision variables are discrete (`integer`, `boolean`, `enum`, `ref`) with **finite domains**, and the problem contains combinatorial constraints (`ALLDIFFERENT`, `NO_OVERLAP`, `CUMULATIVE`, `!=`, `ref` variables, `enum` variables, or `goal satisfy` over discrete variables).
3. **`blackbox`**:
   - Anything remaining (continuous nonsmooth, mixed continuous+discrete nonlinear, unbounded discrete nonlinear).

### 3.2 `CpProblemIR` (for Built-In CP & External CP-SAT Backends)

```ts
export type CpGlobalConstraint =
  | { readonly kind: 'allDifferent'; readonly source: string; readonly varIndices: readonly number[] }
  | {
      readonly kind: 'noOverlap';
      readonly source: string;
      readonly items: readonly {
        readonly startVar?: number;
        readonly startConst?: number;
        readonly duration: number;
      }[];
    }
  | {
      readonly kind: 'cumulative';
      readonly source: string;
      readonly items: readonly {
        readonly startVar?: number;
        readonly startConst?: number;
        readonly duration: number;
        readonly demand: number;
      }[];
      readonly capacity: number;
    };

export interface CpBinaryConstraint {
  readonly source: string;
  readonly kind: '!=' | '==' | '<=' | '<' | '>=' | '>';
  readonly leftVar: number;
  readonly rightVar?: number;
  readonly offset: number; // leftVar - rightVar (or leftVar) <op> offset
}

export interface CpProblemIR {
  readonly vars: readonly DecisionVar[];
  readonly sense: 'minimize' | 'maximize' | 'satisfy';
  readonly globals: readonly CpGlobalConstraint[];
  readonly binaries: readonly CpBinaryConstraint[];
}
```

`SolverBackend` gains an optional method:

```ts
solveCp?(
  ir: CpProblemIR,
  oracle: TrialOracle,
  limits: SolverLimits,
  signal?: AbortSignal,
): Promise<BackendSolution> | BackendSolution;
```

---

## 4. Built-In Zero-Dependency Solvers

### 4.1 Finite-Domain Constraint Programming (`src/solver/cp.ts`)

A compact, deterministic CP-FD engine (~250 lines, zero dependencies):

1. **Domain Store:** Each variable $i$ holds a sorted `number[]` of remaining valid integer domain values (for `boolean`: `[0, 1]`; for `enum`/`ref`: `[0 .. k-1]`; for `integer in [lo, hi]`: `[lo .. hi]`, capped safely by `maxCpDomainSize`).
2. **Constraint Propagators (Fixed-Point Loop):**
   - **Binary constraints** (`x_a != x_b + k`, `x_a == x_b + k`, `x_a <= x_b + k`, `x_a < x_b + k`): arc-consistency / bounds-consistency pruning.
   - **`ALLDIFFERENT(vars)`:** whenever any variable in the group becomes a singleton `{v}`, remove `v` from all other variables in the group (forward checking + recursive singleton cascade). Fail immediately if any domain empties or if the union of remaining domains has fewer values than variables.
   - **`NO_OVERLAP(items)`:** whenever item $i$ is fixed to start $s_i$ with duration $d_i$, prune $(s_i - d_j, s_i + d_i)$ from every other item $j$'s start-time domain; also apply bounds consistency when $\max(s_i) < \min(s_j) + d_j$ forces $i$ before $j$.
   - **`CUMULATIVE(items, capacity)`:** timetable propagation—for every item $i$ whose compulsory part $[\max(s_i), \min(s_i) + d_i)$ is non-empty, accumulate mandatory resource usage on the timeline and prune any start time $t$ of another item $j$ that would exceed `capacity`.
3. **Deterministic Search:**
   - **Variable ordering:** **MRV (Minimum Remaining Values / fail-first)** — pick the unfixed variable with the smallest domain size (deterministic index tie-break).
   - **Value ordering:** Ascending domain order (deterministic).
   - **Leaf verification & Optimization:** At each full assignment (when all variables are singletons), evaluate the full workbook via `ShadowEvaluator` to verify any general side constraints not captured in `globals`/`binaries` and compute the exact objective.
     - For `goal satisfy`: stop on the first verified feasible solution (`status: 'optimal'`).
     - For `minimize`/`maximize`: continue Branch-and-Bound search, recording the best verified incumbent. If the search tree completes, return `'optimal'`; if `limits.maxBranchNodes` or `solveGasBudget` is hit with an incumbent, return `'feasible'`.

### 4.2 Deterministic Sequencing Local Search (`src/solver/sequencing.ts`)

For permutation / routing / job-sequencing problems (`ALLDIFFERENT` over `1..N` or `0..N-1`):

1. **Initialization:** Start from a valid permutation (preserving initial order if already a valid permutation, otherwise assigning `min .. max` in deterministic row order). If multiple permutation groups exist, initialize each independently.
2. **Deterministic Neighborhood Search (Best-Improvement / First-Improvement Loop):**
   - **2-opt segment reversal:** For each pair $(i, j)$ with $i < j$, reverse the sub-sequence $[i \dots j]$ (classic TSP / tour uncrossing move).
   - **Relocate (Or-opt-1 / insertion):** Remove element at position $i$ and insert at position $j$ (classic job-shop / setup-time sequencing move).
   - **Pairwise swap:** Swap positions $i$ and $j$.
   - Any non-permutation discrete variables are swept via coordinate search in the outer loop.
3. **Feasibility-First Scoring:** Identical to `blackbox.ts`—feasible solutions always dominate infeasible ones; among infeasible solutions, minimize constraint violation; among feasible ones, minimize objective.
4. **Deterministic Multi-Start:** If budget remains after reaching a local optimum, run deterministic cyclic-shift / stride restarts (zero `Math.random()`) to escape local traps.

### 4.3 Pluggable CP-SAT Adapter (`src/solver/cpSatAdapter.ts`)

Structural adapter `createCpSatBackend(solver: CpSatLike): SolverBackend` (mirroring `createHighsBackend`) so hosts that install OR-Tools CP-SAT WASM or another CP solver can plug it in without adding any runtime dependency to DataCalculator.

---

## 5. Phased Implementation Plan

| Phase                                                 | Scope                                                                                                                                                                                                         | Files                                                                                                                                             |
| :---------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | :------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Phase A: Stdlib, Ref Variables & Dynamic Ordering** | `ALLDIFFERENT`, `NO_OVERLAP`, `CUMULATIVE` in `stdlib` & `workbook.ts`; allow `ref` variables in `workbook.ts` & `analyze.ts`; dynamic `ordered by` sorting in `ShadowEvaluator`.                             | `src/stdlib/index.ts`, `src/engine/workbook.ts`, `src/solver/shadow.ts`                                                                           |
| **Phase B: CP Classification & `CpProblemIR`**        | Add `'cp'` & `'sequencing'` to `ProblemClass`; extract `CpProblemIR` (`allDifferent`, `noOverlap`, `cumulative`, binary relations) in `analyze.ts`.                                                           | `src/solver/types.ts`, `src/solver/analyze.ts`                                                                                                    |
| **Phase C: Built-In CP-FD Solver**                    | Finite-domain propagation (`ALLDIFFERENT`, `NO_OVERLAP`, `CUMULATIVE`, binary constraints) + MRV backtracking + B&B.                                                                                          | `src/solver/cp.ts`                                                                                                                                |
| **Phase D: Built-In Sequencing Solver**               | Deterministic 2-opt, relocate (Or-opt-1), and swap local search over permutation groups.                                                                                                                      | `src/solver/sequencing.ts`                                                                                                                        |
| **Phase E: Adapter, Exports, Examples & Tests**       | `cpSatAdapter.ts`, dispatcher in `solver/index.ts`, exports in `src/index.ts`, CLI `prompt` update, Workbench examples (Job Scheduling, Shift Rostering, Delivery Routing), unit tests, full `npm run check`. | `src/solver/cpSatAdapter.ts`, `src/solver/index.ts`, `src/index.ts`, `src/node/cli.ts`, `harness/examples.ts`, `tests/constraint-solving.test.ts` |
