# DataCalculator Reference Implementation: Project Plan

_Targets: DataCalculator Design Draft (`idea.md`)_
_Sister project of: Markdown2 (Working Draft 0.2, see `md2_plan.md`)_
_Stack: TypeScript, Vite, optional PWA playground_

## 1. Purpose and Scope

We are building the **reference engine, view layer and host adapters** described in `idea.md`. It ships as a small, embeddable library plus a static playground.

DataCalculator is **independent of Markdown2** and **destined to be embedded in it**. Both statements are requirements and they shape the architecture:

- **Independent.** The core packages are framework-free and DOM-free. They run in Node, Deno, Bun, workers and a CLI. Nothing outside `@datacalc/markdown2` imports, or even knows about, Markdown2. The project can be released, versioned, tested and used on a bare HTML page with no Markdown2 present (design §10.2, modes 1–3).
- **Embeddable.** Markdown2 renders a `datacalc` resource through a handler. The handler contract is implemented in one small adapter package. It is structurally typed against Markdown2's published `Handler` interface, so we take no runtime dependency on `@markdown2/*`. The reverse holds too: Markdown2 takes no dependency on us. The handler is registered by the host at build time or loaded lazily.

The reference implementation is _a_ realisation of the design, not the design. Two consequences follow:

- Everything that defines behaviour lives in packages with no DOM and no framework dependency.
- The conformance suite is published as **language-neutral fixtures**: a source workbook, a scripted sequence of edits, and the expected values, diagnostics and change notifications as JSON. Implementations in other languages can run it without our code.

### In scope

1. **Language front end** (§7 of the design):
   - lexer with forbidden-token rejection (`__proto__`, `prototype`, `constructor`)
   - parser for the JavaScript-compatible pure subset
   - the closed alias set (`^`, `<>`, `Math.*`, `.filter`, case-insensitive function names)
   - canonical formatter that rewrites aliases
   - name resolution with the strict ambiguity rule for predicates
2. **Type system** (§6):
   - core types, nullability, `ref`, `list`, `record`
   - exact `decimal`/`money` as scaled integers
   - `percent`
   - linear units with dimensional analysis
   - optional result-type annotations
3. **Engine** (§8):
   - two-level dependency graph
   - static and instance-level cycle detection with paths
   - relation indexes
   - ordered sheets with `prev`/`next`
   - overridable computed columns and `InvalidInput` draft values
   - compiled evaluation with gas metering
   - incremental recalculation with early cutoff
   - batched change notifications
   - typed error values
4. **Model and serialization** (§5, §11, §12.2):
   - text syntax and canonical JSON, round-tripping
   - constraints evaluated as validations
   - `variable` and `goal` parsed, preserved and flagged unsolved
5. **Views** (§9):
   - plain-HTML binding (`data-calc`, `data-type`, `data-unit`, the attribute whitelist)
   - `data-calc-sheet` grids, `data-calc-each` templates, row forms
   - the fixed `form` / `table` / `value` vocabulary
   - formatting
   - adapter hooks for third-party grids and charts
6. **Hosts** (§10):
   - plain HTML auto-mount
   - **Markdown2 handler adapter** (§7 of this plan)
   - standalone document builder
   - optional iframe mode
7. **Tooling:**
   - CLI: `dc check | eval | fmt | inspect | graph | import-csv`
   - the CSV importer with `InvalidInput` preservation
   - the playground app
8. **Conformance suite** for categories A–J, plus a runner.

### Out of scope for v0.1

- Solving: goal seek, bidirectional editing, optimisation (§12). The model stores the declarations; nothing evaluates them.
- The **A1 spreadsheet migration tool** (§7.8). It is an external, LLM-assisted companion. We publish only the _target contract_ it must satisfy: its output is ordinary source that passes `check`. The runtime has no A1 mode and never will.
- Rich grid and chart implementations. Only adapter hooks ship, plus one reference adapter demo in the playground.
- Pivot and matrix views, affine and logarithmic units, incremental aggregate maintenance, Web Worker evaluation (the notification contract is already worker-ready, §8.4).
- Collaborative editing and schema migration.
- **Prose interpolation across a Markdown2 document** (`{{mortgage.payment}}`, design §10.3). It needs same-document references, which Markdown2 defers (its §7.4). We build the engine-side support (named workbooks, a read-only `get`), and the adapter wires it only when Markdown2 specifies it.

## 2. Guiding Constraints

| Constraint                                              | Consequence for the implementation                                                                                                                                                                            |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Design is the source of truth                           | Every normative rule gets a requirement ID linked to a test. Ambiguities go to `design-issues.md` (§12 of this plan) and are never resolved silently in code.                                                 |
| Expressions are pure (Principle 3)                      | The evaluator has no escape hatch to the host. There is no `eval`, no `Function`, no host object reachable from a formula. Enforced by property tests (M7).                                                   |
| Deterministic (§8.6)                                    | The same workbook state gives bit-identical results on every runtime. No `Date.now`, no `Math.random`, no locale-dependent computation, no float for money. Limits are counted in gas, never wall-clock time. |
| Incremental equals from-scratch                         | For any workbook and any edit sequence, incremental results equal a full recomputation. This is the central differential-testing invariant.                                                                   |
| Model is the truth, views are projections (Principle 8) | The engine has no DOM knowledge. Views depend on the engine's public API only. The headless engine is a first-class deliverable.                                                                              |
| Names, not coordinates (Principle 4)                    | No code path accepts or produces A1 references.                                                                                                                                                               |
| Fail visible, not silent                                | Errors are typed values that propagate with an origin trace. Nothing is coerced quietly, and nothing is dropped.                                                                                              |
| Safe to embed without an iframe                         | The view layer never uses `innerHTML`. It writes text content and whitelisted attributes only (§9.2, §10.4).                                                                                                  |
| Implementable from the design alone                     | Tunables such as limits and rounding modes are documented constants. There is no hidden behaviour.                                                                                                            |

## 3. Technology Stack

### Language and tooling

Aligned with the Markdown2 toolchain so that the two repositories can share CI templates and contributor habits.

- **Runtime and tools:** Node 22 LTS, pnpm 9 workspaces, ESM only.
- **TypeScript 5.6+** with these settings:
  - `strict`
  - `noUncheckedIndexedAccess`
  - `exactOptionalPropertyTypes`
  - `verbatimModuleSyntax`
  - `isolatedDeclarations` for library packages
- **Lint and format:**
  - ESLint flat config with `typescript-eslint` `strictTypeChecked`
  - `eslint-plugin-security` on core packages
  - a custom lint rule banning `eval`, `new Function`, `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `Date.now`, `Math.random`, `Intl.*` and `toLocale*` in all packages except `@datacalc/format`
  - Prettier
- **Build:**
  - Vite 6 for the playground
  - `tsup` or `tsc -b` for libraries, emitting ESM and `.d.ts`
  - a separate single-file IIFE build for plain-HTML and standalone use
- **Testing:**
  - Vitest for unit tests and the conformance runner
  - `fast-check` for property-based and fuzz tests
  - Playwright for end-to-end tests on Chromium, Firefox and WebKit
  - `@axe-core/playwright` for accessibility checks
  - `tinybench` for performance budgets
- **Release and maintenance:** Changesets, Renovate, GitHub Actions.

### Language implementation

- **Hand-written lexer and Pratt parser.** The grammar is small and the diagnostics must be precise ("did you mean", expected versus actual type, exact source ranges). Parser generators make good error messages harder. The lexer is the single place that rejects forbidden tokens, so they never reach the parser.
- **Statement-level parser** for the text syntax (`input`, `sheet`, `view`, `constraint`, `variable`, `goal`, assignments). It is separate from the expression parser, and both share one lexer.
- **Compiler to flat instruction arrays**, with a small stack interpreter and a gas counter (§8.7).
- **Reference tree-walking evaluator.** It is written first, is slow, and is the semantic oracle. The compiled VM is differentially tested against it. If the two ever disagree, the oracle wins until the design says otherwise.
- **Node and row storage** uses null-prototype objects or `Map`s only (§10.4). Row IDs are interned integers internally and opaque strings externally.

### Numerics

- **`decimal(p, s)` and `money`:** scaled integers.
  - Start with `BigInt` everywhere. ADR-004 records the decision, and a benchmark gate decides whether to add a safe-integer fast path.
  - Rounding mode, division scale and overflow limits are documented constants.
  - `money(CUR)` carries its currency as a type parameter. Mixing currencies is a type error.
- **`number`:** IEEE-754 double. Only `number` may use `Math.*` internally. The whitelisted functions wrap it.
- **Units:** a dimension vector over a closed base set, plus a linear scale factor to the base unit. Only multiplicative units exist in v1. A built-in registry covers SI, common imperial and time, and metadata may add user units that reduce to base dimensions.
- **Dates and times:** a self-contained civil-calendar implementation, with days since epoch as the integer core. Computation never calls `Intl` or the host `Date` for calendar arithmetic. Time-zone conversion is the single open risk (§11, R-3).
- **Iterative functions** (`IRR`, `RATE`, `NPER`) use fixed algorithms, fixed tolerances and hard iteration caps. They return `NoConvergence` instead of spinning.

### Views and DOM

- **View layer split:**
  - `@datacalc/view` has no DOM. It turns a workbook plus a view declaration into a **view tree**, a plain serialisable structure with bound node paths, display types and constraints.
  - `@datacalc/dom` renders that tree to DOM and binds events.
  - This split lets the fixed vocabulary be rendered by _any_ trusted renderer, including a host's own templates, and it is what makes iframe and worker modes cheap.
- **No UI framework in the library.** The DOM binder is plain TypeScript using `textContent`, `setAttribute` through the whitelist, and event delegation. The playground app uses Preact with `@preact/signals`, mirroring Markdown2.
- **Formatting** (`@datacalc/format`) is the only package allowed to use `Intl`. It affects display only and never feeds back into values (§9.4).
- **Playground:** CodeMirror 6 with a DataCalculator language extension, live diagnostics, a formula-value hover overlay (§10.1), a dependency graph rendered as Mermaid text, and a recalculation-order trace. It is static-hostable, and an installable PWA is optional because it is cheap to add the same way as Markdown2.

### Rendering and embedding security

- All model-derived strings go to the DOM as text content or through the attribute whitelist: `value`, `min`, `max`, `disabled`, `readonly`, `aria-*`, `data-*`. Never `href`, `src`, `style` or `on*`.
- `<script type="text/x-datacalc">` is read as text and never executed.
- Projections (Mermaid, MathJax or Temml, CSV) go through per-target escaping functions tested with hostile names.
- The library runs unmodified under a strict CSP (`script-src 'self'`, no `unsafe-eval`, no `unsafe-inline`) and with `require-trusted-types-for 'script'`. It creates no TrustedHTML sinks, so no policy is needed.

## 4. Repository Layout

```text
datacalc/
├─ packages/
│  ├─ core/            @datacalc/core
│  │    Value and Error types, Diagnostic, SourceRange, limits,
│  │    canonical-JSON schema and types, text/JSON model types
│  ├─ numeric/         @datacalc/numeric
│  │    decimal, money, percent, units and dimensions, civil dates, durations
│  ├─ language/        @datacalc/language
│  │    lexer, expression parser, AST, aliases, canonical formatter
│  ├─ syntax/          @datacalc/syntax
│  │    text-syntax statement parser, model builder, source printer
│  ├─ analyzer/        @datacalc/analyzer
│  │    name resolution, scope rules, type and unit checker,
│  │    schema-level graph, static cycle detection, diagnostics
│  ├─ stdlib/          @datacalc/stdlib
│  │    pure function library, whitelisted Math aliases
│  ├─ engine/          @datacalc/engine
│  │    compiler, VM and gas, reference evaluator, instance graph,
│  │    relation indexes, scheduler, early cutoff, change batching, Workbook API
│  ├─ view/            @datacalc/view
│  │    DOM-free view tree, fixed vocabulary (form/table/value), default views
│  ├─ format/          @datacalc/format
│  │    locale-aware display formatting (the only Intl user)
│  ├─ dom/             @datacalc/dom
│  │    HTML binding, grids, templates, row forms, adapter hooks, mount()
│  ├─ markdown2/       @datacalc/markdown2
│  │    Markdown2 handler adapter (structurally typed, no @markdown2/* dependency)
│  ├─ project/         @datacalc/project
│  │    projections: Mermaid graph, equations, CSV export, generated docs
│  ├─ conformance/     @datacalc/conformance
│  │    fixtures/**, JSON Schema, runner
│  └─ cli/             @datacalc/cli  (dc check | eval | fmt | inspect | graph | import-csv)
├─ apps/
│  └─ playground/      Vite + Preact app
├─ examples/           mortgage, invoice, ledger, employees, plain-HTML page
├─ docs/               architecture, ADRs, API reference (TypeDoc), embedding guide
├─ idea.md             the design
├─ plan.md             this file
├─ md2_plan.md         sister project plan, for reference
└─ design-issues.md    ambiguities found during implementation
```

Dependency direction is strictly one-way:

```text
core
  ← numeric
  ← language
  ← syntax
  ← analyzer  (uses stdlib signatures)
  ← stdlib
  ← engine
  ← view
  ← format
  ← dom
  ← markdown2, project, cli, apps/playground
```

`core`, `numeric`, `language`, `syntax`, `analyzer`, `stdlib`, `engine` and `view` have **no DOM dependency** and must run in Node and in workers. Only `format` touches `Intl`. Only `dom` touches the DOM. Only `markdown2` knows about Markdown2.

## 5. Key Interfaces (Draft)

```ts
// @datacalc/core
export type ErrorCode =
  | 'DivideByZero'
  | 'TypeMismatch'
  | 'NotFound'
  | 'InvalidInput'
  | 'ConstraintViolation'
  | 'CycleDetected'
  | 'LimitExceeded' // gas, size, depth, bit-length
  | 'NoConvergence'; // IRR, RATE, NPER

export interface ErrorValue {
  readonly kind: 'error';
  readonly code: ErrorCode;
  readonly message: string;
  readonly origin: NodeRef; // where it was first produced
  readonly trace: readonly NodeRef[]; // propagation path, bounded
  readonly raw?: string; // preserved text of InvalidInput
}

export type Value =
  | null
  | boolean
  | string
  | number
  | Decimal
  | Money
  | Quantity
  | DateValue
  | RefValue
  | readonly Value[]
  | Readonly<Record<string, Value>>
  | ErrorValue;

export interface Diagnostic {
  readonly severity: 'error' | 'warning' | 'info';
  readonly phase: 'lex' | 'parse' | 'resolve' | 'type' | 'graph' | 'limit' | 'perf' | 'unsupported';
  readonly code: string; // stable, e.g. 'DC2041-ambiguous-name'
  readonly message: string;
  readonly range: SourceRange;
  readonly expected?: string;
  readonly actual?: string;
  readonly suggestions?: readonly string[];
  readonly cycle?: readonly NodeRef[];
}
```

```ts
// @datacalc/engine
export interface LoadOptions {
  readonly limits?: Partial<Limits>; // documented constants; host may only tighten by default
  readonly now?: () => DateValue; // explicit input, never ambient
  readonly random?: () => number; // explicit input, never ambient
}

export interface Limits {
  maxSourceBytes: number;
  maxNodes: number;
  maxRows: number;
  maxCollectionSize: number;
  maxLambdaDepth: number;
  maxExprDepth: number;
  gasPerEvaluation: number; // counted steps, not time
  maxBitLength: number; // for ** on integers
  maxIterations: number; // IRR, RATE, NPER
}

export interface ChangeSet {
  readonly changed: ReadonlySet<NodeRef>;
  readonly diagnostics?: readonly Diagnostic[]; // present if the set of diagnostics changed
}

export interface Workbook {
  readonly diagnostics: readonly Diagnostic[]; // authoring errors, structured
  get(path: string): Value;
  set(path: string, value: unknown): void; // inputs, stored cells, overrides
  batch<T>(fn: () => T): T; // coalesce writes into one recalculation
  addRow(sheet: string, row: Record<string, unknown>): RowId;
  removeRow(sheet: string, id: RowId): void;
  on(event: 'change', cb: (c: ChangeSet) => void): Unsubscribe;
  inspect(): Inspection; // model, graph, values as JSON
  toSource(): string; // canonical text syntax
  toJSON(): CanonicalJson; // canonical JSON
  dispose(): void;
}

export function load(source: string | CanonicalJson, opts?: LoadOptions): Workbook;
```

```ts
// @datacalc/view  (DOM-free)
export type ViewDecl =
  | { kind: 'form'; inputs: readonly string[]; outputs: readonly string[] }
  | { kind: 'table'; sheet: string; columns: readonly string[] }
  | { kind: 'value'; path: string };

export interface ViewTree {
  /* serialisable: labels, display types,
                               constraints, bound paths, current values,
                               error and override markers */
}

export function defaultViews(wb: Workbook): readonly ViewDecl[];
export function buildView(wb: Workbook, decl: ViewDecl): ViewTree;
```

```ts
// @datacalc/dom
export interface Mounted {
  update(): void; // normally automatic, via change events
  destroy(): void;
}
export function mount(wb: Workbook, el: Element, opts?: MountOptions): Mounted;
export function mountDocument(root: ParentNode): readonly Mounted[]; // data-calc containers
```

```ts
// @datacalc/markdown2  (structural; see §7 of this plan)
export interface Markdown2HandlerLike {
  readonly types: readonly string[];
  readonly capabilities: readonly ('view' | 'thumbnail' | 'validate')[];
  render(bytes: Uint8Array, node: unknown, ctx: unknown): Promise<unknown>;
}
export function createHandler(opts?: HandlerOptions): Markdown2HandlerLike;
```

### Path addressing

A path names a node: `payment`, `Products[“P-7”].margin`, `Orders["A-1001"].subtotal`. It is a semantic address and never a coordinate. Path syntax is specified in `docs/paths.md`, and the parser for it is shared by `get`, `set`, diagnostics and `inspect`.

## 6. Milestones

Each milestone ends with its listed exit criteria green in CI.

### M0: Foundations (week 1)

- Monorepo, TypeScript project references, lint with the custom ban rules, format and Vitest.
- CI matrix: Node 22, plus Playwright on three browsers.
- Conformance package skeleton:
  - JSON Schema for a fixture: `source`, `steps[]` (`set`, `addRow`, `removeRow`, `batch`), `expect` (values, diagnostics, change sets)
  - fixture runner
  - one passing smoke fixture (`a * b`)
- ADR-001 (hand-written Pratt parser), ADR-002 (decimal representation), ADR-003 (reference evaluator as oracle), ADR-004 (view-tree split), ADR-005 (packaging for plain-HTML and Markdown2 modes).
- Requirement-ID scheme and traceability table skeleton (`docs/traceability.md`).
- **Exit:** `pnpm test` and `pnpm build` pass in CI. Fixture format reviewed.

### M1: Language Front End (weeks 2–3)

- **Lexer:**
  - numbers, strings, percent literals, unit literals
  - `//` comments
  - rejection of `__proto__`, `prototype`, `constructor`, and of every forbidden keyword and operator (bitwise, assignment inside expressions, `new`, loops)
  - rule for `%` as a postfix percent marker versus infix modulo (`design-issues.md` Q2)
- **Pratt parser:**
  - arithmetic, comparisons, logic, ternary, `??`, `?.`
  - array and object literals
  - calls, member access, filter brackets `Sheet[pred]`
  - single-expression lambdas
  - named arguments (`by: marginPct`)
- **Aliases:** `^` to `**`, `<>` to `!=`, `Math.round` and friends, `.filter` to `.where`, case-insensitive function names. The set is closed and a test asserts that nothing outside it is accepted.
- **Canonical formatter:** idempotent and alias-rewriting, with comments preserved, and a stable diff-friendly layout.
- **Diagnostics:** precise ranges and "did you mean" for near-miss functions and names.
- **Exit:** conformance categories **A** (lexing and parsing) pass. The format-parse-format fixed point is verified by property test. Fuzzing the lexer for forbidden tokens finds zero leaks.

### M2: Numerics and Types (weeks 3–5)

- `decimal`, `money` and `percent` with the documented rounding and scale rules. `0.1 + 0.2` equals `0.3` exactly.
- Civil dates, durations, and an `eomonth`, `addMonths`, `diff` library with fixtures.
- Unit registry and dimension algebra: `km + km`, `km / hour`, a `km + hour` type error, `convert`, `unitOf`, `stripUnit`.
- Type lattice: nullability, `list<T>`, `record`, `enum`, `ref`, and the optional result-type annotation check.
- **Analyzer part 1:**
  - name resolution in the §7.3 order
  - strict ambiguity rule: a bare name in a predicate that exists on both candidate and outer row is a compile error
  - `this` and `it` semantics
  - type, unit and nullability checking
- **Exit:** categories **B** (resolution and scope) and **C** (types, units, decimals) pass. Property tests confirm that decimal arithmetic is exact and associative-within-scale for money, and that dimension algebra matches an independent oracle.

### M3: Model, Text Syntax and Serialization (weeks 5–6)

- Text-syntax statement parser: `input`, `sheet`, stored and computed columns, `key`, `ref`, `ordered by`, `{ constraints }`, `{ overridable }`, `view`, `constraint`, `variable`, `goal`.
- Canonical JSON schema (§11.2) and both-way conversion. Formulas stay as canonical source text and are never compiled or ordered in storage.
- Source printer that round-trips: text to JSON to text is byte-stable after formatting.
- Unsolved declarations: `variable` and `goal` parse, type-check, are preserved, and emit the explicit "v1 does not solve this" diagnostic. Constraints become validation nodes.
- Never encode "formulas are acyclic" in the format (§12.3). A cyclic constraint file is valid, loads, and reports clearly.
- **Exit:** category **G** (serialization) passes. Text and JSON round trips are lossless in property tests over generated models.

### M4: Engine (weeks 6–10)

- **Reference evaluator** first (ADR-003), covering all three formula levels, collections, lambdas and the stdlib.
- **Null and error semantics** (§7.6): null propagation, aggregates skip nulls, errors as values, `??`, `try`, short-circuit `AND`, `OR`, `IF`, `IFS`, `SWITCH`.
- **Schema graph and static cycle detection** with full paths. Bounded exceptions: `prev` in ordered sheets and self-`ref` hierarchies.
- **Instance graph:** the edges follow actual relations.
- **Relation indexes:** an incremental `Map<RowId, Set<RowId>>` per equality predicate on `ref` and `key` columns. Reverse relations and `LOOKUP` become O(1) per row. Non-indexable predicates scan, and large sheets get a performance diagnostic naming the formula.
- **Ordered sheets:** an order index for `prev` and `next`, with the declared sort key and a documented tie-break (`design-issues.md` Q5).
- **Instance-level data-loop detection** for self-refs: affected cells become `CycleDetected` with the loop path, and the rest of the workbook keeps computing.
- **Overrides and draft data:** `override ?? formula`, visible override markers, `InvalidInput(raw)` preservation.
- **Incremental scheduler:** dirty marking, topological evaluation, early cutoff, batching, and one `ChangeSet` per host event.
- **Compiler and VM** with gas metering, differentially tested against the reference evaluator on every fixture and on generated workbooks.
- **Hard caps** on `**` bit length, `SEQUENCE`, collection constructors, lambda depth and iterations.
- **Exit:** categories **D** (evaluation semantics), **E** (graph, cycles, incremental, cutoff, batching) and **F** (relations, indexes, ordered sheets) pass. The invariant _incremental equals from-scratch_ holds across 10⁵ generated edit sequences. Gas exhaustion occurs at the same step on Node, Chromium, Firefox and WebKit.

### M5: Views and HTML Binding (weeks 10–12)

- **View tree builder:**
  - default views from inputs and outputs when none are declared
  - the fixed `form`, `table` and `value` vocabulary, rendered with no author markup
- **Plain-HTML binding (§9.2):**
  - named controls become input params, with type inference from the control
  - `data-type` and `data-unit` overrides
  - `data-type="percent"` scaling, so `"6.5"` means `0.065`. The §5.2 and §9.2 mortgage formulas are verified to be **identical** and to give the same answers.
  - HTML validation attributes become constraints, interpreted in display scale
  - `<output>` and `data-bind` sinks
  - `data-formula` shorthand
  - the attribute whitelist
  - `<script type="text/x-datacalc">` as data
- **Grids and templates (§9.3):** `data-calc-sheet`, `data-columns`, `data-editable`, `data-calc-each`. Editing follows the schema, `ref` columns use pickers, and sort and filter are view state only. Overridden cells are marked, with the formula value alongside and a clear action.
- **Formatting:** `@datacalc/format` with type defaults and `data-format` patterns. It is the only `Intl` user.
- **Adapter hooks (§9.6):** subscribe, read collections, write back with `set`.
- **Accessibility:** `<output>` live regions, error text associated with its control, keyboard-operable grid, and visible focus.
- **Exit:** category **I** (view binding) passes in Chromium, Firefox and WebKit. Hostile-name and hostile-value tests confirm no markup injection reaches the DOM. axe reports zero serious issues on the example pages.

### M6: Markdown2 Integration (weeks 12–13)

- `@datacalc/markdown2` handler per §7 of this plan.
- A **stub Markdown2 host harness** in this repo implements only the published `Handler` contract (registry by capability × type, fallback, recursion and size limits). It lets us test integration without the Markdown2 repo.
- An **optional CI job** runs the same fixtures against the real Markdown2 PWA at a pinned version.
- Sandboxed-iframe packaging of the same handler, with the `postMessage` protocol and a documented view-tree wire format.
- **Exit:** category **J** (embedding) passes in the stub harness. The optional real-host job is green against the pinned Markdown2 release. The handler works under the Markdown2 CSP and Trusted Types headers.

### M7: Hardening (weeks 13–15)

- **Property-based tests:**
  - **Purity and determinism:** the same workbook state and edit history give identical values, notifications and gas use.
  - **No host reachability:** no formula, however generated, can reach a prototype, global or host object. Generated hostile identifiers and member chains are rejected at lex or resolve time.
  - **No prototype surface:** every internal record and row is verified to be null-prototype or a `Map`.
  - **Incremental equals from-scratch**, with row insertions, deletions, reference changes and data loops.
- **Fuzzing** of the lexer, the statement parser, the HTML binder and the CSV importer, with corpus seeds from the fixtures.
- **Differential testing:** VM against reference evaluator, and `numeric` against an independent bignum and rational oracle in CI.
- **Security review:**
  - CSP and Trusted Types audit
  - attribute-whitelist bypass attempts
  - projection escaping (Mermaid, MathJax, CSV formula injection)
  - gas and size DoS corpus
  - iframe sandbox review
- **Performance budgets** (`tinybench`, run in CI):
  - core + engine + stdlib ≤ 60 KB gzip
  - `dom` + `view` + `format` ≤ 25 KB gzip additional
  - a typical edit on a 5,000-row, 4-sheet workbook recalculates in under one frame (16 ms) on mid-range hardware
  - a 10,000-row load in under 300 ms
  - reverse-relation lookups show no quadratic regression
- **Accessibility:** WCAG 2.2 AA, with a manual screen-reader pass on the mortgage and invoice examples.
- **Exit:** the threat model is signed off, all budgets are met in CI, and no high-severity finding remains open.

### M8: Release 0.1 (week 16)

- Publish npm packages, the plain-HTML IIFE bundle, and the conformance fixtures as a versioned tarball plus JSON Schema.
- Deploy the playground as a static site with security headers.
- Documentation:
  - an implementer guide mapping design sections to modules
  - API reference
  - an authoring guide for people and agents (including the diagnostics-as-reward-signal loop of §13.1)
  - an **embedding guide for Markdown2 and other hosts**
- Submit `design-issues.md` findings back into the design draft, and submit to Markdown2 the media-type and capability questions of §12 (Q16–Q19).

## 7. Embedding in Markdown2

### 7.1 Contract

Markdown2 selects a handler by an **exact lookup on the declared type**, with no sniffing (Markdown2 §6.1). `@datacalc/markdown2` therefore registers exact strings and no wildcards:

| Type (proposed, see Q16)        | Payload                |
| ------------------------------- | ---------------------- |
| `text/vnd.datacalc`             | text syntax (UTF-8)    |
| `application/vnd.datacalc+json` | canonical JSON (UTF-8) |

- The `datacalc` fence is a Markdown2 _fence compatibility alias_ (its §7.2). It affects handler selection only, never the tree, and it is Markdown2's to define. We supply the mapping `datacalc` to `text/vnd.datacalc` in our embedding guide.
- By the time the handler runs, Markdown2 has already applied the decoder stack (`base64`, `gzip`, `age`, …). The handler receives **final bytes** and knows nothing about encodings, keys or grants.
- Payloads that were `locked`, `unsupported` or `failed` upstream never reach us. The fail-closed behaviour stays entirely Markdown2's.

### 7.2 Handler behaviour

- **`render`:**
  1. Validate the bytes as UTF-8. Invalid input throws to the Markdown2 fallback representation (`design-issues.md` Q18).
  2. `load()` with limits derived from the host's own limits. Our defaults are always at most the host's, and the host can only tighten them.
  3. Authoring diagnostics render as an inline, accessible diagnostics list **inside the handler's own view**. The block does not disappear, and the rest of the document is unaffected.
  4. If the source declares no view, generate the default form from inputs and outputs (§10.3).
  5. Otherwise, build each declared view from the fixed vocabulary and render it with trusted templates. **No author-supplied markup exists in this path.**
- **`validate`** capability: `load()` only, with diagnostics returned as data for the Markdown2 diagnostics panel. It performs no rendering and no DOM access, so it runs in a worker.
- **`thumbnail`** capability: a static snapshot at default input state with no controls, for galleries and print.
- **Statelessness:** the handler returns a `View` with its own `destroy`. Each resource node gets its own workbook and disposes it with the view. There is no shared mutable state across nodes, and **no cross-block references in v0.1**.
- **Edit and live-preview stability.** Input values are session state and live in memory only. They are never written back into the document. When the same node re-renders:
  - same source digest: the existing workbook is reused
  - changed source: reload, then re-apply prior input values whose name and type still match
- **A "save inputs as defaults" action** produces new source text through `toSource()`. It is an authoring operation and goes through the host's normal edit path.

### 7.3 Deployment modes inside Markdown2

| Mode                    | When                                                                             | Properties                                                                                                                                                                                                            |
| ----------------------- | -------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Native, first-party** | Default for the Markdown2 PWA and trusted builds.                                | Handler runs in-realm and is lazy-loaded and precached by the service worker. Safe because the language is pure and the DOM writer is whitelisted (§10.4).                                                            |
| **Sandboxed**           | A host that treats all handlers as third-party, or that wants style containment. | Same code in `<iframe sandbox="allow-scripts">`, no `allow-same-origin`. Bytes arrive by `postMessage` only. Edits and change events return as messages. Matches Markdown2's isolation rule for third-party handlers. |

Both modes share the view tree, so there is a single rendering implementation. The native mode additionally uses a shadow root for style containment, themed through CSS custom properties that inherit from the host.

### 7.4 Integration rules

- **No ambient authority.** The handler requests no network, filesystem or key capabilities. Formulas cannot fetch, and external CSV or JSON data arrives only as an input the host hands to `load()`. Via Markdown2 it arrives as a sibling resource that the host resolves, never as a URL we fetch.
- **No sniffing.** The declared type decides the parser. A `+json` payload that is actually text syntax fails with a diagnostic.
- **Recursion.** DataCalculator output never contains Markdown2 resources, so it adds no recursion depth.
- **Limits are inherited.** Markdown2's total decoded size and resource-count limits bound the input bytes. Our gas, row and collection limits bound the compute.
- **`rel` semantics.** We render under `inline`. For `metadata`, `attachment`, `alternate` and `describedby` we defer to the Markdown2 runtime (`design-issues.md` Q19).
- **Interpolation.** `{{block.value}}` in prose is deferred until Markdown2 specifies same-document references. The engine already exposes named workbooks and read-only `get`, so only the adapter wiring remains.
- **Independent release cadence.** The adapter's compatibility is declared against a _range_ of Markdown2 Handler-contract versions, with a contract test suite that Markdown2 can run against any handler.

### 7.5 Standalone and plain-HTML use stay first-class

- One `<script>` plus `data-calc` attributes (§10.2, mode 2). `mountDocument()` finds containers and mounts them.
- The standalone-document builder emits a single self-contained HTML file with schema, data, views and runtime inlined. It is the same engine and the same bundle as the Markdown2 path.
- No example, test or doc in the core packages may require Markdown2.

## 8. Conformance Suite Categories

Fixtures are language-neutral JSON: source, scripted steps and expected output. Each fixture carries requirement IDs.

| Cat.  | Area                   | Examples                                                                                                                                           |
| ----- | ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| **A** | Lexing and parsing     | forbidden tokens, alias acceptance and rejection, `%` percent versus modulo, formatter idempotence, diagnostics ranges                             |
| **B** | Resolution and scope   | §7.3 order, `this` and `it`, **ambiguous-name compile error**, `it.discount` fix, library-name shadowing                                           |
| **C** | Types, units, decimals | `0.1 + 0.2`, mixed currencies error, `km + hour` error, percent scaling, result-type annotations                                                   |
| **D** | Evaluation semantics   | null propagation, aggregates skip nulls, `COUNT` versus `COUNTALL`, error propagation and `try`, strict `==`, short-circuit, determinism           |
| **E** | Graph and engine       | static cycle path, `prev` acceptance, data-loop `CycleDetected` with the rest still computing, early cutoff, batching, change-set contents         |
| **F** | Relations              | forward ref, reverse relation, aggregate over relation, `NotFound` on deleted ref, key and opaque IDs, ordered sheets, index equivalence with scan |
| **G** | Serialization          | text↔JSON round trip, unsolved `variable` and `goal` preservation, cyclic constraint file loads, overrides and `InvalidInput` raw text preserved   |
| **H** | Limits and security    | gas exhaustion point, `**` bit limit, `SEQUENCE` cap, lambda depth, `IRR` non-convergence, prototype tokens, resource DoS corpus                   |
| **I** | View binding           | §9.2 mortgage form equals §5.2 text workbook, attribute whitelist, `<script>` as data, grid editing, hostile names                                 |
| **J** | Embedding              | Markdown2 contract: exact type match, UTF-8 validation, diagnostics-in-view, default form, `validate` and `thumbnail`, state reuse on re-render    |

Categories A–H run headless, and I–J run in browsers.

## 9. Testing Strategy

| Layer                                            | Tooling                                                                          | Coverage target                                                              |
| ------------------------------------------------ | -------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Unit (core, numeric, language, analyzer, engine) | Vitest                                                                           | ≥ 95% branches                                                               |
| Conformance (A–J)                                | Fixture runner (Node, and browser through Vitest browser mode)                   | 100% of normative cases                                                      |
| Differential                                     | VM vs reference evaluator; incremental vs from-scratch; numeric vs bignum oracle | zero disagreements                                                           |
| Property and fuzz                                | fast-check                                                                       | purity, determinism, no host reachability, round trips, no quadratic indexes |
| Performance                                      | tinybench in CI                                                                  | budgets in M7                                                                |
| E2E                                              | Playwright (3 engines)                                                           | plain-HTML example, grid editing, playground, Markdown2 stub harness         |
| Accessibility                                    | axe + manual screen-reader pass                                                  | WCAG 2.2 AA                                                                  |
| Security                                         | CSP report-only in staging, dependency audit, manual review                      | zero high findings                                                           |

Every normative MUST and SHOULD in `idea.md` receives a requirement ID, such as `R-7.3-ambiguous-name`. `docs/traceability.md` maps each ID to its tests. CI fails if a MUST has no test.

## 10. Security Checklist (tracked per milestone)

- [ ] The lexer rejects `__proto__`, `prototype` and `constructor`, so they never reach the parser.
- [ ] No `eval`, `new Function`, `innerHTML`, `outerHTML` or `insertAdjacentHTML` anywhere, enforced by lint and by a CI grep of the built bundles.
- [ ] Internal records and rows are null-prototype objects or `Map`s.
- [ ] Formulas have no route to globals, the DOM, `Math` (only whitelisted equivalents), storage, network or timers.
- [ ] `now` and `random` exist only as explicit host-supplied inputs.
- [ ] Gas, row, collection, lambda-depth, expression-depth, iteration and bit-length limits are enforced and tested with hostile workbooks.
- [ ] View writes use `textContent` or the attribute whitelist only. Never `href`, `src`, `style` or `on*`.
- [ ] `<script type="text/x-datacalc">` is never executed.
- [ ] The fixed view vocabulary renders from the AST with trusted templates, and no author markup reaches the DOM.
- [ ] Projection outputs (Mermaid, MathJax, CSV) escape identifiers and strings per target, including CSV formula-injection prefixes.
- [ ] The Markdown2 handler requests no capabilities, and cannot reach keys, grants or `uri` policy.
- [ ] External data enters only through the host. No formula, decoder or importer fetches anything.
- [ ] Sandboxed mode runs with no `allow-same-origin` and receives data by `postMessage` only.
- [ ] Runs unchanged under a strict CSP and Trusted Types.

## 11. Risks and Mitigations

| ID   | Risk                                                                                                                              | Impact                                      | Mitigation                                                                                                                                                                                           |
| ---- | --------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R-1  | A compiled VM diverges from the intended semantics, or from itself across engines.                                                | Wrong answers that look confident           | The reference evaluator is the oracle. Differential tests run on every fixture and on generated workbooks, in all three browser engines.                                                             |
| R-2  | Incremental recalculation has subtle bugs (missed dirty edges, stale indexes after reference changes).                            | Silent stale values, the worst class of bug | The _incremental equals from-scratch_ property runs on 10⁵ generated edit sequences in CI, including row deletes and reference rewrites.                                                             |
| R-3  | Time zones need data that `Intl` supplies non-deterministically across runtimes.                                                  | Breaks the determinism guarantee            | v1 `datetime` stores an instant plus an explicit offset or zone ID. Zone-rule conversion is isolated behind one module, with a bundled rules table if `Intl` proves inconsistent. Open question Q11. |
| R-4  | `BigInt` decimals are too slow for large recalculations.                                                                          | Misses the frame budget                     | ADR-002 benchmark gate. Add a safe-integer fast path only when numbers justify it, with the oracle comparing both paths.                                                                             |
| R-5  | Implicit scope shifting in predicates causes silent logic bugs.                                                                   | Wrong aggregates                            | The ambiguity rule is a **compile error**, tested in category B. The formatter can offer an autofix to `it.x` / `this.x`.                                                                            |
| R-6  | Pressure to grow the fixed view vocabulary into a layout or widget language.                                                      | Scope creep against Principle 2             | The vocabulary is closed in v0.1 by test. Additions need a design change, and custom layouts stay in HTML plus adapters.                                                                             |
| R-7  | Authors rely on spreadsheet and JS muscle memory beyond the closed alias set.                                                     | Poor first-run UX                           | Precise diagnostics with "did you mean" and autofix suggestions. The alias list is documented, and the playground teaches it inline.                                                                 |
| R-8  | Markdown2's handler contract or media types change underneath us.                                                                 | Broken embedding                            | A structural adapter, a contract test suite, a pinned-version real-host CI job, and the questions in §12 filed early.                                                                                |
| R-9  | Gas calibration: a per-instruction cost that is too low permits slow workbooks, and one that is too high rejects legitimate ones. | Either DoS or false limit errors            | Calibrate against the performance corpus, document the cost table as constants, and keep limits host-tunable downward.                                                                               |
| R-10 | The A1 migration tool, being external, ships output that fails `check`.                                                           | Adoption friction                           | Publish the target contract and a `dc check --json` mode designed for the tool's repair loop. Conformance fixtures include migration-shaped inputs, such as `InvalidInput` drafts.                   |
| R-11 | Large sheets in the built-in grid are slow.                                                                                       | UX                                          | Virtualised rows in `dom`, and delegation to third-party grids through adapter hooks (§9.6).                                                                                                         |

## 12. Known Design Questions (seed for `design-issues.md`)

1. **Statement syntax.** Are statements newline-terminated? How are multi-line expressions continued? Are `;` or `,` allowed as separators? Where do comments attach in the canonical formatter?
2. **`%` ambiguity.** `7.5%` is a percent literal and `a % b` is modulo. Proposed lexer rule: `%` is postfix only directly after a numeric literal or `)` with no whitespace and no following operand start. Confirm, and decide whether `x%` on a name is allowed.
3. **Strict equality across numeric types.** Is `money(USD) == decimal` an error, `false`, or compared by value? Is `1 == 1.0` across `integer` and `number`? Proposed: compare by value within a dimension family, and a type error across dimensions or currencies.
4. **Decimal division.** What are the result scale and rounding mode for `decimal / decimal` and `money * percent`? Proposed: round half to even at the left operand's scale, with an explicit `round()` for anything else.
5. **Ordered-sheet ties.** What is the order when two rows share the sort key? Proposed: tie-break by row insertion sequence, which is documented and stable.
6. **Default iteration order.** What is the order for a sheet with no `ordered by`? Proposed: insertion order, and `SORT` returns a new list.
7. **Null in comparisons and `SORT`.** Does `null < 1` give `null` or `false`? Where do nulls sort? Proposed: comparisons with null yield `null`, and `SORT` places nulls last and records that in the fixtures.
8. **Multiple errors in an aggregate.** Which error propagates from `SUM` over rows with several different errors? Proposed: the first by iteration order, with the others available through `inspect()`.
9. **Gas scope.** Is the budget per node evaluation, per recalculation batch, or both? Does an aggregate over 10,000 rows draw from one budget? Proposed: per node evaluation, plus a larger per-batch ceiling.
10. **Laziness.** `IF`, `IFS`, `SWITCH`, `AND`, `OR`, `try` and `??` must not evaluate untaken branches (otherwise `try` is meaningless). Confirm this is normative, and that errors in untaken branches never surface or draw gas.
11. **Datetime and zones.** What does `datetime` store, and where does zone data come from (R-3)? How do `now` and `date` interact with an explicit zone input?
12. **Name collisions with functions.** A column named `sum` versus the case-insensitive alias `sum()`. Proposed: function-call position resolves to the library, value position resolves to columns and params, and a declaration shadowing a library name emits a warning.
13. **Percent input scale.** For `data-type="percent"`, are `min` and `max` in display scale (`0–15`) and are values stored as fractions? §9.2 says yes. Confirm that `step` and `data-format` follow the display scale as well.
14. **Constraint violations: diagnostic or error value?** §7.6 lists `ConstraintViolation` as an error value, and §12.2 says violations appear as diagnostics. Proposed: both. A diagnostic on the constrained node, and the value itself stays valid unless the author marks it `strict`.
15. **Override semantics under type change.** If a column's type changes in a source edit, are existing overrides preserved as `InvalidInput`, or dropped with a warning? Proposed: preserved as `InvalidInput`.
16. **Media types for Markdown2.** `text/vnd.datacalc` and `application/vnd.datacalc+json` are placeholders. Should they be registered, and should `text/x-datacalc` (the script-tag type, §9.2) be accepted as an alias at the handler layer?
17. **Fence alias ownership.** Does Markdown2's §7.2 alias table accept third-party entries, or is it fixed? Either way the mapping `datacalc` to `text/vnd.datacalc` must be defined on their side.
18. **Failure mapping.** For an authoring error, should the handler return a normal `View` containing diagnostics, or reject so that Markdown2 shows its fallback representation with state `failed`? Proposed: a `View` with diagnostics for authoring errors, and rejection only for non-UTF-8 or non-parseable-as-any-syntax payloads.
19. **`rel` interaction.** A DataCalculator resource with `rel="metadata"` or `rel="alternate"`: is it rendered, ignored or attached? Confirm with Markdown2's Appendix A.
20. **Row-ID stability across `toSource()`.** Rows without a declared key have opaque runtime IDs. Are those IDs persisted in canonical JSON, so that `ref` columns to keyless sheets survive a round trip? Proposed: yes, as explicit `_id` fields, emitted only for sheets that are referenced.

## 13. Team and Roles

This plan assumes a small team of 2–3 engineers, plus a part-time liaison with the Markdown2 team.

- **Language and types lead:** M1, M2, M3, the analyzer, diagnostics quality and the conformance suite.
- **Engine lead:** M4, M7 performance and determinism, relation indexes and the VM.
- **Views and integration lead:** M5, M6, accessibility, the playground and the Markdown2 contract tests.
- **Shared:** reviews, M7 hardening, `design-issues.md` triage and documentation.
- **Markdown2 liaison (part-time):** keeps §7 and Q16–Q19 aligned with the Markdown2 spec and handler contract, and owns the pinned-version CI job.

## 14. Definition of Done (per feature)

- All requirement IDs are implemented, with linked tests passing on Node and all three browser engines where applicable.
- If the feature touches evaluation, the VM and the reference evaluator agree, and the _incremental equals from-scratch_ property still holds.
- Public API documented with TSDoc, and its behaviour described in terms of design sections.
- No new `any`. No ESLint or type errors. Bundle and performance budgets respected.
- Security checklist items affected by the change re-verified.
- The change works with no Markdown2 present, and works inside the Markdown2 stub harness.
- Changeset added. Docs, the conformance fixtures and the traceability table updated.
