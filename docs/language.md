# DataCalculator — Language & Standard Library Reference

This document is the complete reference for authoring `.datacalc` workbooks: declarations, types, expressions, relational navigation, every built-in function, and diagnostics.

---

## 1. Declarations

Workbooks are plain UTF-8 text files (`.datacalc`). Comments start with `//` and run to the end of the line.

### 1.1 Input Parameters & Derived Parameters

```text
input principal: money(USD) = 300000 { min: 0 }
input annualRate: percent   = 6.5%   { min: 0, max: 30% }
input years: integer        = 30     { min: 1, max: 50 }
input region: enum("US", "EU", "APAC") = "US" { required }

monthlyRate = annualRate / 12
payment: money(USD) = PMT(monthlyRate, years * 12, -principal)
```

- `input` declares a mutable scalar parameter with an initial default value.
- Omitting `input` declares a pure derived parameter (formula).
- Trailing `{ ... }` options support `min: <expr>`, `max: <expr>`, and `required`.

### 1.2 Sheets & Columns

```text
sheet Accounts ordered by sortOrder {
  key code: string
  sortOrder: integer = 0
  label: string { required }
  amount: money(USD) = 0
  runningTotal: money(USD) = (prev.runningTotal ?? 0) + amount { overridable }
}
```

- **Keyed sheets** include one `key <name>: <type>` column. Key values are unique and immutable after row insertion.
- **Keyless sheets** omit `key` and receive stable synthetic row IDs (`#1`, `#2`, …).
- **Ordered sheets** (`ordered by <storedCol>`) sort rows deterministically by a stored column (ties broken by insertion order; `null` sorted last), enabling `prev` and `next`.
- **Stored vs. Computed columns**:
  - `col: type` or `col: type = <literal>` declares a **stored** column (with an optional literal default).
  - `col = <expr>` or `col: type = <non-literal expr>` declares a **computed** column shared by every row.
  - Adding `{ overridable }` to a computed column permits per-cell manual overrides while keeping the underlying formula inspectable.

### 1.3 Constraints, Decision Variables, Goals & Views

```text
variable price: money(USD) = 50 in [10, 100]
variable tier: integer = 1 in { 1, 2, 5 }

sheet Products {
  key id: string
  maxDemand: integer
  variable units: integer = 0 { min: 0, max: maxDemand }
  constraint units <= maxDemand
}

constraint payment > 0
constraint SUM(Weights.pct) == 1
goal maximize(totalProfit)

view form(principal, annualRate, years) -> payment
view table(Products, id, name, price)
view value(total)
```

- `variable` declares a solvable decision variable (scalar param or stored sheet column) with optional `in [lo, hi]` or `in { ... }` domain bounds. Supports `number`, `integer`, `money(...)`, `percent`, `boolean`, `enum(...)`, and `ref SheetName`.
- `constraint <expr>` checks a boolean invariant against the live workbook (and acts as a hard constraint during `wb.solve()`). Constraints may also be declared inside a `sheet { ... }` block (expanded per row).
- `goal minimize(expr)`, `goal maximize(expr)`, `goal target(expr, targetValue)`, and `goal satisfy` declare the workbook's optimization or feasibility objective.
- `view form(...)`, `view table(...)`, and `view value(...)` declare UI projections used by the Workbench and `[data-calc-mount]`.

---

## 2. Types & Coercion

| Type      | Syntax           | Notes                                                                        |
| :-------- | :--------------- | :--------------------------------------------------------------------------- |
| Number    | `number`         | IEEE-754 finite double (`42`, `3.14`, `1e-5`)                                |
| Integer   | `integer`        | Finite whole number; rejects fractional values as `#InvalidInput`            |
| String    | `string`         | UTF-8 text (`"hello"`)                                                       |
| Boolean   | `boolean`        | `true` or `false`                                                            |
| Date      | `date`           | ISO-8601 date string (`"2026-01-15"`)                                        |
| Percent   | `percent`        | Stored as a decimal ratio; `6.5%` parses as `0.065`                          |
| Money     | `money(USD)`     | Numeric value tagged with an ISO 4217 currency code (`USD`, `EUR`, `GBP`, …) |
| Reference | `ref SheetName`  | Points to a row identity in `SheetName`; dangling refs yield `#NotFound`     |
| Enum      | `enum("a", "b")` | String restricted to the declared literal set                                |

Invalid stored values coerce to `#InvalidInput` while preserving their raw text so nothing is silently dropped.

---

## 3. Operators, Precedence & Aliases

Listed from **lowest** to **highest** precedence:

| Precedence | Operators                        | Notes                                                                                                                     |
| :--------- | :------------------------------- | :------------------------------------------------------------------------------------------------------------------------ |
| 1          | `??`                             | Null coalescing (lazy: right-hand side evaluated only if left is `null`)                                                  |
| 2          | `\|\|`                           | Logical OR (lazy, short-circuiting)                                                                                       |
| 3          | `&&`                             | Logical AND (lazy, short-circuiting)                                                                                      |
| 4          | `==`, `!=`, `<`, `<=`, `>`, `>=` | `==`/`!=` compare `null` strictly (`null == null` is `true`, `null == 0` is `false`); ordering with `null` returns `null` |
| 5          | `+`, `-`                         | Addition, subtraction (numeric; `null` propagates)                                                                        |
| 6          | `*`, `/`, `%`                    | Multiplication, division, modulo (`x / 0` or `x % 0` yields `#DivideByZero`)                                              |
| 7          | `**`                             | Exponentiation (**right-associative**: `2 ** 3 ** 2` = `512`)                                                             |
| 8          | `-`, `!`, `+`                    | Unary prefix                                                                                                              |
| 9          | `.col`, `Sheet[pred]`, `FN(...)` | Member access, filter predicate, function call                                                                            |
| 10         | Atoms                            | Literals (`42`, `6.5%`, `"text"`, `true`, `false`, `null`), identifiers (`this`, `it`, `prev`, `next`), `(expr)`          |

### Accepted Aliases (Canonicalized by `format`)

| Input Alias          | Canonical Form       |
| :------------------- | :------------------- |
| `a ^ b`              | `a ** b`             |
| `a <> b`             | `a != b`             |
| `Math.round(x)`      | `round(x)`           |
| `sum(xs)`, `avg(xs)` | `SUM(xs)`, `AVG(xs)` |

---

## 4. Relational Navigation & Scope Rules

- **Current sheet scope**: Inside a sheet column formula, bare names resolve to the current sheet's columns first, then to workbook parameters. `this` refers to the current row.
- **Forward references**: If column `product` has type `ref Products`, `product.price` reads the referenced row's `price`.
- **Whole-column projection**: `Orders.lineTotal` returns the list of `lineTotal` values across all rows of `Orders`.
- **Filtering & Reverse Relations**: `Orders[product == this]` returns all `Orders` rows referencing the current row.
  - Reverse relations of the form `Target[refCol == this]` are automatically hash-indexed (`O(N + M)`).
  - Inside a filter predicate `Sheet[pred]`, use `it.col` to refer to the candidate row and `this.col` to refer to the enclosing row whenever both sheets share a column name (otherwise diagnostic `DC2041` is emitted).
- **Ordered positional navigation**: On a sheet with `ordered by <col>`, `prev` and `next` reference the adjacent row (or `null` at the boundary). Self-referential running totals like `(prev.balance ?? 0) + delta` are supported natively.

---

## 5. Standard Library Reference

Function names are case-insensitive when parsed and normalize to their canonical casing on `format`.

### 5.1 Aggregates (skip `null`, propagate first `#Error`)

| Function   | Signature                   | Description                                             |
| :--------- | :-------------------------- | :------------------------------------------------------ |
| `SUM`      | `SUM(list_or_vals...)`      | Sum of numeric values (`0` for empty list)              |
| `AVG`      | `AVG(list_or_vals...)`      | Arithmetic mean (`#DivideByZero` if no non-null values) |
| `COUNT`    | `COUNT(list_or_vals...)`    | Count of non-`null` elements                            |
| `COUNTALL` | `COUNTALL(list_or_vals...)` | Total element count including `null`                    |
| `MIN`      | `MIN(list_or_vals...)`      | Minimum numeric value (`null` if empty)                 |
| `MAX`      | `MAX(list_or_vals...)`      | Maximum numeric value (`null` if empty)                 |
| `MEDIAN`   | `MEDIAN(list_or_vals...)`   | Median numeric value (`null` if empty)                  |

### 5.2 Math & Finance (propagate `null` and `#Error`)

| Function | Signature                               | Description                                          |
| :------- | :-------------------------------------- | :--------------------------------------------------- |
| `abs`    | `abs(x)`                                | Absolute value                                       |
| `round`  | `round(x, digits = 0)`                  | Round half away from zero to `digits` decimal places |
| `floor`  | `floor(x)`                              | Largest integer `<= x`                               |
| `ceil`   | `ceil(x)`                               | Smallest integer `>= x`                              |
| `sqrt`   | `sqrt(x)`                               | Square root (`#TypeMismatch` for negative inputs)    |
| `pow`    | `pow(x, y)`                             | `x ** y`                                             |
| `exp`    | `exp(x)`                                | `e ** x`                                             |
| `ln`     | `ln(x)`                                 | Natural logarithm                                    |
| `log`    | `log(x, base = 10)`                     | Logarithm with optional base                         |
| `clamp`  | `clamp(x, lo, hi)`                      | Constrain `x` to `[lo, hi]`                          |
| `PMT`    | `PMT(rate, nper, pv, fv = 0, type = 0)` | Periodic loan/annuity payment (supports `rate == 0`) |

### 5.3 Text & Logic

| Function | Signature         | Description                                                 |
| :------- | :---------------- | :---------------------------------------------------------- |
| `concat` | `concat(vals...)` | Concatenate string representations (`null` renders as `""`) |
| `upper`  | `upper(s)`        | Uppercase string                                            |
| `lower`  | `lower(s)`        | Lowercase string                                            |
| `trim`   | `trim(s)`         | Strip leading and trailing whitespace                       |
| `len`    | `len(s)`          | Unicode code-point length of string                         |
| `NOT`    | `NOT(b)`          | Boolean negation (`null` returns `null`)                    |

### 5.4 List & Relation Helpers

| Function       | Signature            | Description                                                                    |
| :------------- | :------------------- | :----------------------------------------------------------------------------- |
| `FIRST`        | `FIRST(list)`        | First element of list, or `null` if empty                                      |
| `ONE`          | `ONE(list)`          | Sole element of a 1-item list, or `#NotFound` if length `!= 1`                 |
| `UNIQUE`       | `UNIQUE(list)`       | Deduplicated list using structural `deepEqual`                                 |
| `ALLDIFFERENT` | `ALLDIFFERENT(list)` | `true` iff all non-null elements are pairwise distinct (also a CP global rule) |

### 5.5 Special Lazy & Row-Binding Forms

| Form         | Signature                                            | Description                                                                                      |
| :----------- | :--------------------------------------------------- | :----------------------------------------------------------------------------------------------- |
| `IF`         | `IF(cond, thenExpr, elseExpr)`                       | Lazy conditional; untaken branch is not evaluated                                                |
| `IFS`        | `IFS(c1, v1, c2, v2, ...)`                           | First matching condition's branch; `#NotFound` if none match                                     |
| `SWITCH`     | `SWITCH(expr, k1, v1, ..., [default])`               | Strict equality dispatch with optional final default                                             |
| `AND`        | `AND(a, b, ...)`                                     | Short-circuiting logical AND                                                                     |
| `OR`         | `OR(a, b, ...)`                                      | Short-circuiting logical OR                                                                      |
| `try`        | `try(expr, fallback)`                                | Returns `expr` unless it produces an `#Error`, in which case evaluates `fallback`                |
| `SORT`       | `SORT(rows, keyExpr[, "desc"])`                      | Sorts a row collection by `keyExpr` evaluated per row (`null` last)                              |
| `TOP`        | `TOP(n, rows, keyExpr[, "desc"])`                    | Returns top `n` rows sorted by `keyExpr`                                                         |
| `LOOKUP`     | `LOOKUP(rows, pred, valueExpr)`                      | Finds the first row matching `pred` and evaluates `valueExpr` in its scope (`#NotFound` if none) |
| `ALL`        | `ALL(rows, pred)`                                    | `true` iff `pred` (row expression or lambda) holds for every row in `rows`                       |
| `ANY`        | `ANY(rows, pred)`                                    | `true` iff `pred` (row expression or lambda) holds for at least one row in `rows`                |
| `NO_OVERLAP` | `NO_OVERLAP(rows, startExpr, durExpr)`               | `true` iff intervals `[start, start + dur)` do not overlap (disjunctive CP scheduling)           |
| `CUMULATIVE` | `CUMULATIVE(rows, startExpr, durExpr, demExpr, cap)` | `true` iff concurrent `demand` of active intervals never exceeds `cap` (CP resource scheduling)  |

---

## 6. Runtime Error Codes & Static Diagnostics

### Runtime `#Error` Values

| Code                  | Cause                                                                       |
| :-------------------- | :-------------------------------------------------------------------------- |
| `DivideByZero`        | Division/modulo by zero, or `AVG` of an empty set                           |
| `TypeMismatch`        | Wrong operand/argument type, or non-finite numeric result                   |
| `NotFound`            | Dangling `ref`, `ONE(...)` with `!= 1` items, or unmatched `LOOKUP` / `IFS` |
| `InvalidInput`        | Stored value failed type coercion (raw text preserved)                      |
| `ConstraintViolation` | Input or cell violates a declared bound or constraint                       |
| `CycleDetected`       | Static or data-level circular dependency                                    |
| `LimitExceeded`       | Formula hit `gasPerEvaluation`, `maxRows`, or `maxCollectionSize`           |

### Key Static Diagnostics

| Code                           | Meaning                                                                              |
| :----------------------------- | :----------------------------------------------------------------------------------- |
| `DC2013`                       | `ordered by` references a computed or unknown column (must be stored)                |
| `DC2041`                       | Ambiguous bare identifier inside `Sheet[pred]` — qualify with `it.col` or `this.col` |
| `DC4003-bad-json`              | Malformed Canonical JSON or invalid identifier/formula                               |
| `DC4004-bad-rows`              | Malformed `<script type="application/json" data-calc-rows>` block                    |
| `DC6001-invalid-variable-type` | `variable` declared with an unsolvable type (`string`, `date`, `time`)               |
| `DC6002-multiple-goals`        | More than one `goal` declaration in the same workbook                                |
| `DC6003-invalid-bounds`        | Variable lower bound exceeds upper bound (`min > max`)                               |
| `DC6004-goal-not-numeric`      | `minimize`/`maximize`/`target` expression does not evaluate to a scalar number       |
| `DC6005-variable-bound-cycle`  | A variable's `min`/`max` expression depends on a decision variable                   |
| `DC6010-unlinked-goal`         | Warning: `goal` expression does not depend on any active decision variable           |
