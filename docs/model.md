# DataCalculator — Relational Reactive Model & Evaluation Semantics

This document specifies the mathematical and algorithmic model of DataCalculator, independent of any UI layout or host language implementation.

---

## 1. Domain Model & Entities

A DataCalculator **Workbook** is a closed, deterministic system of typed values and pure formulas composed of:

1. **Parameters**:
   - **Inputs** (`input name: type = default { opts }`): Mutable scalar values supplied by a user or host, coerced against their declared type and checked against bounds (`min`, `max`, `required`).
   - **Derived Parameters** (`name = expr`): Pure formulas evaluated in workbook scope.
2. **Sheets**:
   - Named, typed collections of **Rows**.
   - **Keyed Sheets** declare a unique immutable `key` column; each row's key is its stable identity (`RefValue`).
   - **Keyless Sheets** assign stable synthetic identifiers (`#1`, `#2`, …).
   - **Ordered Sheets** (`ordered by <storedCol>`) maintain a deterministic sort order over a stored key column (ties broken by insertion order, `null` keys sorted last), enabling positional navigation (`prev`, `next`).
3. **Columns**:
   - **Stored Columns** hold per-row data (with optional default literals and constraints).
   - **Reference Columns** (`col: ref TargetSheet`) store row identities pointing into `TargetSheet`.
   - **Computed Columns** (`col = expr`) define one pure formula shared by every row in the sheet.
   - **Overridable Computed Columns** (`{ overridable }`) permit a per-cell manual override while keeping the underlying formula value inspectable.
4. **Constraints**:
   - Boolean formulas (`constraint expr`) evaluated against the live model to surface domain invariants.
5. **Views, Decision Variables & Goals**:
   - Declarative projections (`view form(...)`, `view table(...)`, `view value(...)`).
   - First-class optimization and constraint-solving declarations (`variable` params and sheet columns, sheet-scoped `constraint`, `goal minimize/maximize/target/satisfy`) solved deterministically via `wb.solve()` / `wb.goalSeek()` without mutating the workbook until a verified solution is committed in a single `batch()`. See [`optimization.md`](optimization.md) and [`constraint-solving.md`](constraint-solving.md).

---

## 2. Value Algebra & Semantics

Every cell or parameter evaluates to a **Value** in the closed universe:

```text
Value ::= null
        | boolean
        | number
        | string
        | Ref(sheet, id)
        | Error(code, message, raw?)
        | List<Value>
        | Record<string, Value>
```

### 2.1 Blanks (`null`)

- `null` represents an absent value—never coerced silently to `0` or `""`.
- Arithmetic and ordering comparisons (`<`, `<=`, `>`, `>=`) with `null` yield `null`.
- Strict equality (`==`, `!=`) compares `null` directly (`null == null` is `true`, `null == 0` is `false`).
- Aggregates (`SUM`, `AVG`, `MIN`, `MAX`, `COUNT`) skip `null` elements.
- `SORT` places `null` keys last.

### 2.2 Errors as First-Class Values

Errors never abort evaluation of unrelated nodes. Instead, they materialize as tagged `Error` values:

| Error Code            | Meaning                                                                         |
| :-------------------- | :------------------------------------------------------------------------------ |
| `DivideByZero`        | Division or modulo by zero                                                      |
| `TypeMismatch`        | Operation or function received an incompatible value type                       |
| `NotFound`            | Reference points to a deleted/missing row, or lookup found no match             |
| `InvalidInput`        | Coercion failed; preserves original `raw` input text without discarding it      |
| `ConstraintViolation` | Input or cell violates a declared bound or constraint                           |
| `CycleDetected`       | Static circular dependency or runtime self-reference loop in data               |
| `LimitExceeded`       | Formula exceeded the per-evaluation step budget (`gas`) or collection/row limit |
| `NoConvergence`       | Reserved for iterative goal-seeking / solver extensions                         |

- Strict operators and aggregates propagate the **first error** encountered in evaluation/iteration order.
- **Lazy forms** (`IF`, `IFS`, `SWITCH`, `AND`, `OR`, `&&`, `||`, `??`, `try`) evaluate only the branch needed, allowing errors in untaken branches to be bypassed or caught with `try(expr, fallback)`.

---

## 3. Dependency Graph & Evaluation Algorithm

```mermaid
flowchart LR
  Source["Workbook Source + Rows"] --> Parse["Lex & Parse"]
  Parse --> Resolve["Scope Resolution & Static Dep Extraction"]
  Resolve --> Topo["Topological Sort & Cycle Detection"]
  Topo --> Eval["Evaluate Dirty Nodes"]
  Eval --> Cutoff{"deepEqual(old, new)?"}
  Cutoff -->|Yes| Stop["Early Cutoff (Stop Propagation)"]
  Cutoff -->|No| Downstream["Mark Dependents Dirty"]
  Downstream --> Eval
  Eval --> Emit["Emit Single Batched ChangeSet"]
```

### 3.1 Static Dependency Extraction & Scope Rules

During resolution, every formula is walked to collect its static read set (parameters, `Sheet.col`, and `Sheet#rows` structural dependencies):

- Inside a sheet formula, bare names resolve first to the current sheet's columns, then to workbook parameters.
- Inside a filter predicate (`Sheet[pred]`), candidate columns and enclosing sheet columns are checked; ambiguous bare names emit diagnostic `DC2041` so authors disambiguate with `it.col` vs `this.col`.
- Self-references through `this`, `it`, or a bare column name form a **static cycle** and are rejected before evaluation with the full cycle path (e.g., `tax -> total -> discount -> tax`).

### 3.2 Self-Referential Columns (Running Balances & Hierarchies)

A computed column **may** read itself through a _different_ row via:

- Positional navigation (`prev`, `next`) on an ordered sheet
- A self-referencing `ref` column (e.g., `manager.depth + 1`)
- A reverse relation on its own sheet (e.g., `Employees[manager == this]`)

Such columns are flagged as **instance-recursive** and evaluated per cell with memoization and an active-call stack (`busy`). If a row transitively visits itself in the actual data (e.g., A manages B and B manages A), only the cells participating in the loop receive `#CycleDetected`; acyclic rows in the same sheet still compute normally.

### 3.3 Incremental Recalculation, Batching & Early Cutoff

```mermaid
stateDiagram-v2
  [*] --> Clean
  Clean --> Dirty: Input / row mutation
  Dirty --> Evaluating: Commit / end of batch
  Evaluating --> Clean: Value unchanged (early cutoff)
  Evaluating --> Propagating: Value changed (!deepEqual)
  Propagating --> Evaluating: Downstream nodes in topo order
  Propagating --> Clean: All affected nodes settled
```

1. **Topological Order**: Nodes are sorted in topological order (`O(V + E)`). When a mutation occurs, only reachable downstream nodes are scheduled in topological order, guaranteeing every node is evaluated **at most once** per update wave (glitch-free).
2. **Early Cutoff**: After evaluating a dirty node, the new value is compared against its cached value using structural `deepEqual`. If unchanged, its outgoing edges are pruned and downstream nodes are not re-evaluated.
3. **Batching**: Multiple host mutations inside `batch(() => { ... })` coalesce into a single recalculation wave and emit exactly one `ChangeSet`.

### 3.4 Relation Indexing

Reverse-relation filters of the shape `TargetSheet[refCol == this]` automatically construct a lazy hash index mapping `targetRowId -> referringRowIds[]`, turning `O(N * M)` nested scans into `O(N + M)` lookups.

- **Soundness invariant**: If any referring row holds a dangling or invalid reference, the evaluator falls back to a full scan for that evaluation so that error semantics (including `#NotFound` propagation) remain bit-for-bit identical to the naive specification.
- Non-indexable predicates on large sheets emit a `perf` diagnostic warning.

---

## 4. Determinism, Purity & Resource Bounds

- **Purity**: Formulas have no side effects, no I/O, no wall-clock/random access, and no access to host globals. Equal inputs always produce equal outputs.
- **Termination**: Every parameter or cell evaluation runs under a deterministic step counter (`gasPerEvaluation`, default `1,000,000`). Exceeding the budget yields `#LimitExceeded` without hanging the host thread.
- **Memory Bounds**: Row counts (`maxRows`, default `100,000`) and intermediate collection sizes (`maxCollectionSize`, default `100,000`) are bounded by configurable `Limits`.

---

## 5. Trade-offs & Non-Goals

- **Column-granularity scheduling (v0.1)**: Non-recursive computed columns currently schedule at column granularity with early cutoff per column; fine-grained cell-level dependency tracking is a future optimization.
- **IEEE-754 numbers (v0.1)**: `money` and `decimal` currently use IEEE-754 doubles; exact fixed-point decimal arithmetic is planned without changing the workbook format.
- **No imperative macros**: Imperative scripting is an explicit non-goal so workbooks remain statically analyzable and safe to open from untrusted sources.
