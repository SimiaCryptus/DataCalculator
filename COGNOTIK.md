# DataCalculator

**A workbook of live, named relationships. Forms, tables, and results are all views of it.**

> Form + Formula = a small, declarative application.

DataCalculator is a typed, relational, reactive workbook that runs entirely in your browser. Instead of starting from an anonymous grid of `B2` and `F37` cells, it starts from three simple questions: _what are the values, what do they mean, and how does each one follow from the others?_ You write those relationships down once by name, and DataCalculator keeps every result up to date as you change inputs—showing them as an interactive form, a structured table, a single figure, or a live dependency graph.

- **Launch the app**: [calc.cognotik.com](https://calc.cognotik.com/)
- **Explore the suite**: [Cognotik Tools](https://tools.cognotik.com)
- **Source code**: [github.com/SimiaCryptus/DataCalculator](https://github.com/SimiaCryptus/DataCalculator)

---

## A first look

Here is a complete mortgage calculator:

```text
input principal: money(USD) = 300000   { min: 0 }
input annualRate: percent   = 6.5%     { min: 0, max: 30% }
input years: integer        = 30       { min: 1, max: 50 }

monthlyRate = annualRate / 12
n           = years * 12
payment     = principal * monthlyRate / (1 - (1 + monthlyRate) ** -n)
```

The first three lines declare the adjustable inputs with their types and bounds. The last three lines declare how the answer follows from them. DataCalculator builds the interactive form automatically: adjust the rate or loan amount and the monthly payment updates immediately.

---

## Background & theory

### Web forms already solved half the problem

Many online calculators are built as full custom web applications just to multiply a few numbers. Web pages already give us number inputs, sliders, checkboxes, dropdowns, and validation rules—the only missing piece is declaring _how one value is derived from others_. DataCalculator supplies that missing layer.

### Spreadsheets got calculation right and addressing wrong

Spreadsheets proved that live reactive recalculation is empowering for everyone. Their limitation is that a single grid acts as data, layout, addressing, formulas, and file format all at once. Cell coordinates like `F37` carry no meaning, shift when rows are inserted, and silently misalign when ranges are sorted.

DataCalculator keeps what spreadsheets do best—live formulas, totals, cross-references, and instant recalculation—and replaces coordinates with **names**, **types**, and **relationships**:

- **Names, not coordinates**: Write `total = quantity * unitPrice`, not `=B2*C2`.
- **Typed sheets**: A sheet is a collection of records sharing a schema. Computed columns are defined once for every row, and optional per-cell overrides stay visibly marked alongside the formula value.
- **Relationships instead of lookup tricks**: Sheets reference each other by row identity (`product: ref Products`), and reverse collections (`OrderLines[order == this]`) replace fragile `VLOOKUP` and `SUMIF` patterns.
- **Pure, safe formulas**: Formulas can only compute—they cannot touch the network, mutate outside state, or loop forever. A workbook from a colleague or an AI assistant is safe to open.
- **Visible mistakes**: Blanks stay blank, errors propagate as labelled values without crashing the rest of the workbook, invalid text input is preserved for inspection, and circular logic is reported with the full cycle path.
- **One model, many views**: Forms, tables, single figures, dependency diagrams, canonical text, and JSON are all synchronized views of the same underlying workbook.

---

## Using the workbench

The DataCalculator workbench is a two-pane browser workspace:

- **Top bar**: Switch between 50+ built-in examples grouped by feature and solver across 5 user personas (Financial Analyst, Operations, Product, Healthcare, and Engineering), reset the current example, copy a self-contained **Share link** encoding the entire workbook in the URL hash, install the app offline, toggle light/dark mode, or open **About** for links and diagnostics.
- **Left pane (Workbook)**:
  - **Source**: Edit inputs, sheets, formulas, constraints, and views.
  - **Rows (JSON)**: Edit structured row data for each sheet.
  - **Checks**: Write one boolean assertion per line (e.g., `payment > 0`) to verify model invariants live.
  - **Diagnostics**: Plain-language errors and warnings with "did you mean?" suggestions that jump straight to the source location.
- **Right pane (Output)**:
  - **Preview**: Live interactive form and editable tables generated automatically from the workbook (with a built-in **Solve** bar when a `goal` is declared).
  - **Values**: Every named parameter, sheet row, computed value, and override.
  - **Solver**: Detected problem class (`1d-root`, `1d-opt`, `lp`, `milp`, `nlp-smooth`, `cp`, `sequencing`, `blackbox`), **Solve & Apply** / **Preview** / **Revert** controls, variable before/after diffs, reduced costs, constraint slacks, and shadow prices.
  - **Checks**: Live pass/fail summary for your checks and declared constraints.
  - **Console**: Ad-hoc watch expressions that re-evaluate on every edit.
  - **Graph**: Topological evaluation order, dependency table, and copyable Mermaid diagram.
  - **Changes**: Live incremental change log showing that only affected nodes recalculate.
  - **Canonical**: Standardized text and JSON representations with an automated lossless round-trip check.

---

## Who will find it useful

- **Web authors & educators** who want interactive loan, pricing, savings, or science calculators embedded directly inside articles and explanations.
- **Spreadsheet power users** who want models that state what they mean without broken lookups or drifted formulas.
- **Small teams** managing structured products, orders, inventories, or ledgers that need real relationships without standing up a database.
- **Anyone collaborating with AI assistants** who wants readable, verifiable, safe 10-line models instead of opaque generated scripts.

---

## Privacy & offline support

DataCalculator is **100% local-first** and installs as a **Progressive Web App (PWA)**:

- All parsing, formula evaluation, and rendering happen locally in your browser.
- Your workbooks are never uploaded to a server; autosave stays in your browser's `localStorage`, and share links encode the workbook directly in the URL fragment (`#w=...`).
- Once visited, the workbench works offline via its built-in service worker.
