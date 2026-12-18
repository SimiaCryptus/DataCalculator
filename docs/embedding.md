# DataCalculator — Host Integration & Embedding Guide

DataCalculator is designed to embed cleanly inside articles, documentation pages, plain HTML forms, and other Cognotik tools (such as Markdown2) with zero runtime dependencies and strict multi-instance isolation.

---

## 1. Integration Modes

### Mode A: Declarative HTML Forms (`mountDocument`)

Author normal HTML controls inside `<form data-calc="name">` and place formulas in an inert `<script type="text/x-datacalc" for="name">` block:

```html
<form data-calc="mortgage">
  <label>
    Principal
    <input type="number" name="principal" value="300000" min="0" data-type="money(USD)" />
  </label>
  <label>
    Annual rate (%)
    <input type="range" name="annualRate" value="6.5" min="0" max="15" step="0.125" data-type="percent" />
    <output name="annualRate" data-format="percent"></output>
  </label>
  <p>Monthly payment: <output name="payment" data-format="currency"></output></p>
  <pre data-calc-diagnostics></pre>
</form>

<script type="text/x-datacalc" for="mortgage">
  monthlyRate = annualRate / 12
  payment     = PMT(monthlyRate, 360, -principal)
</script>

<script type="module">
  import { mountDocument } from 'datacalc';
  const mounted = mountDocument(document);
</script>
```

### Mode B: Declarative Fixed Views (`[data-calc-mount]`)

Render a complete form, table, or value card with zero author markup:

```html
<div data-calc-mount="pricing"></div>
<script type="text/x-datacalc" for="pricing">
  input seats: integer = 10 { min: 1 }
  input price: money(USD) = 29 { min: 0 }
  mrr = seats * price
  view form(seats, price) -> mrr
</script>
```

### Mode C: Programmatic ES Module API (`load` + `mount` / `mountForm`)

```ts
import { load, mount } from 'datacalc';

const wb = load(source, {
  rows: { Products: [{ id: 'p1', name: 'Widget', cost: 10 }] },
  limits: { maxRows: 10_000, gasPerEvaluation: 250_000 },
});

const handle = mount(wb, container, { locale: 'en-US' });

const off = wb.on('change', ({ changed }) => {
  // React to incremental changes
});

// Cleanup when unmounting
off();
handle.destroy();
wb.dispose();
```

### Mode D: Sandboxed `<iframe>` Embed

For untrusted third-party pages or strict CSP isolation, embed a built standalone page (such as `examples/embed.html` or a custom host page) inside a sandboxed iframe:

```html
<iframe
  src="https://calc.cognotik.com/examples/embed.html"
  sandbox="allow-scripts"
  title="Embedded DataCalculator"
  loading="lazy"
></iframe>
```

---

## 2. Attributes, Options & API Reference

### HTML Attributes (`mountDocument` / `mountForm`)

| Attribute                | Element(s)                          | Purpose                                                                    |
| :----------------------- | :---------------------------------- | :------------------------------------------------------------------------- |
| `data-calc="name"`       | `<form>`                            | Binds form controls to `<script type="text/x-datacalc" for="name">`        |
| `data-calc-mount="name"` | Any container (`<div>`, etc.)       | Mounts declared `view`s (or default views) into the container              |
| `data-type`              | `<input>`, `<select>`, `<textarea>` | Declares input type (`money(USD)`, `percent`, `integer`, `date`, …)        |
| `data-format`            | `<output>`, `[data-bind]`           | Display format (`currency`, `percent`, `0.00`, …)                          |
| `data-currency`          | `<output>`, `[data-bind]`           | ISO 4217 currency code override (e.g., `EUR`, `USD`)                       |
| `data-bind="name"`       | Any element                         | Renders a model value as `textContent`                                     |
| `data-formula="expr"`    | Any element                         | Evaluates an inline formula and renders as `textContent`                   |
| `data-bind-attr`         | Any element                         | Binds whitelisted attributes (`disabled:isInvalid, aria-label:statusText`) |
| `data-calc-sheet`        | `<table>`                           | Renders a sheet table (`data-columns`, `data-editable` comma-separated)    |
| `data-calc-each`         | `<template>`                        | Repeats template clones for each row in a sheet or filtered collection     |
| `data-calc-rows`         | `<script type="application/json">`  | Supplies initial row data keyed by sheet name (`for="name"`)               |
| `data-calc-diagnostics`  | Any element                         | Displays active workbook and binding errors as plain text                  |
| `data-variable`          | `<input>`, `<select>`               | Marks an HTML control as a solvable `variable` inheriting `min`/`max`      |
| `data-calc-solve`        | `<button>`                          | Triggers `wb.solve()` and syncs solved variable values back to controls    |
| `data-calc-solve-status` | `<output>`, any element             | Displays solve status summary (e.g., `optimal (brent-min, 18 evals)`)      |

### Programmatic Options

| Option / Method        | Type / Signature                                | Default         | Effect                                                  |
| :--------------------- | :---------------------------------------------- | :-------------- | :------------------------------------------------------ |
| `LoadOptions.rows`     | `Record<string, Record<string, unknown>[]>`     | `{}`            | Initial sheet rows                                      |
| `LoadOptions.limits`   | `Partial<Limits>`                               | `100k / 1M`     | Caps `maxRows`, `gasPerEvaluation`, `maxCollectionSize` |
| `MountOptions.locale`  | `string`                                        | Browser default | `Intl` locale for currency/number/date formatting       |
| `Mounted.update()`     | `() => void`                                    | —               | Forces a DOM synchronization pass                       |
| `Mounted.destroy()`    | `() => void`                                    | —               | Removes listeners, unsubscribes, disposes workbook      |
| `wb.solve(opts?)`      | `(opts?: SolveOptions) => SolveResult`          | `apply: true`   | Runs deterministic optimization / CP / sequencing solve |
| `wb.solveAsync(opts?)` | `(opts?: SolveOptions) => Promise<SolveResult>` | —               | Async solve with `AbortSignal`, progress & WASM backend |
| `wb.goalSeek(...)`     | `(expr, target, varPath, opts?) => SolveResult` | —               | Ad-hoc 1D goal seek without modifying workbook source   |
| `wb.solve(opts?)`      | `(opts?: SolveOptions) => SolveResult`          | `apply: true`   | Runs deterministic optimization / CP / sequencing solve |
| `wb.solveAsync(opts?)` | `(opts?: SolveOptions) => Promise<SolveResult>` | —               | Async solve with `AbortSignal`, progress & WASM backend |
| `wb.goalSeek(...)`     | `(expr, target, varPath, opts?) => SolveResult` | —               | Ad-hoc 1D goal seek without modifying workbook source   |

---

## 3. Events, Lifecycle & Theme Synchronization

- **Change Events**: `const unsub = wb.on('change', ({ changed }) => ...)` delivers a `ReadonlySet<string>` of changed node names once per edit or `wb.batch(...)`.
- **Multi-Instance Safety**: Every `load()`, `mount()`, and `mountForm()` call creates an isolated workbook instance with zero shared mutable state. Always call `mounted.destroy()` (and `wb.dispose()` when you own the `Workbook`) when removing widgets from the DOM.
- **Theming**: Mounted elements use semantic class names (`.datacalc`, `.dc-form`, `.dc-field`, `.dc-output`, `.dc-table`, `.dc-value`, `.dc-diagnostics`) and inherit the host page's typography and CSS custom properties. Toggle light/dark themes by setting `data-theme="light"` or `data-theme="dark"` on `<html>` or the host container.
- **Structured Logging**: Libraries and host apps can control runtime logging via `setLogLevel('warn')`, `createLogger('embed', { logLevel: 'warn' })`, or `?log=debug`.

---

## 4. Security & CSP Compatibility

- **Zero `eval` / `new Function`**: Compatible with strict Content Security Policies (`script-src 'self'`, no `'unsafe-eval'`).
- **`textContent`-Only Output**: Model values are never written via `innerHTML`.
- **Attribute Whitelist (`isSafeAttr`)**: `data-bind-attr` only allows `value`, `min`, `max`, `disabled`, `readonly`, `aria-*`, and `data-*`. Binding `href`, `src`, `style`, or `on*` is rejected with a binding error.
- **Bounded Execution**: Per-evaluation gas budgets and row/collection caps prevent denial-of-service from untrusted formulas.

---

## 5. Live Embedding Demos

- [`examples/embed.html`](../examples/embed.html) — Multi-instance host page mounting two independent declarative `<form data-calc>` widgets plus a programmatic `mount()` instance with host event listening and light/dark theme switching.
- [`examples/mortgage.html`](../examples/mortgage.html) — Minimal plain-HTML mortgage calculator using `data-calc` and `<script type="text/x-datacalc">`.
- [`examples/views.html`](../examples/views.html) — Fixed view vocabulary (`[data-calc-mount]`), editable sheet grid, and `<template data-calc-each>` cards.
