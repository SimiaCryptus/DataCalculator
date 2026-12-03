# DataCalculator

**A workbook of live, named relationships. Forms, tables and results are all views of it.**

> Form + Formula = a small, declarative application.

DataCalculator is an experiment in a different kind of spreadsheet. It doesn't start from a grid of cells. It starts from a few
questions: _what are the values, what do they mean, and how does each one follow from the others?_ You write those
relationships down once, by name. The calculator keeps every result up to date as you change things. It shows them as a
form, a table, a single figure, or a diagram, whichever suits the reader.

---

## A first look

Here is a complete mortgage calculator:

    input principal: money(USD) = 300000   { min: 0 }
    input annualRate: percent   = 6.5%     { min: 0, max: 30 }
    input years: integer        = 30       { min: 1, max: 50 }

    monthlyRate = annualRate / 12
    n           = years * 12
    payment     = principal * monthlyRate / (1 - (1 + monthlyRate) ** -n)

The first three lines are the things a person can adjust: the loan amount, the interest rate and the term. Each has a type
and sensible limits. The last three lines say how the answer follows from them.

The page builds the rest from this. It makes a slider or number box for each input and shows the payment. When you drag the
rate, the payment changes immediately. Nobody had to write "when this changes, update that." The relationships are the
whole program.

---

## Background

### Web forms already solved half the problem

Many of the calculators you meet online are built as full software applications. That is often a large amount of
engineering just to multiply three numbers. Yet the web page already provides the controls: number boxes, sliders, date
pickers, checkboxes, drop-down lists and output fields, with built-in rules like "at least 0" or "required."

What a web page cannot do on its own is say _how one value is derived from others_. DataCalculator supplies only that
missing piece. The page provides the controls and the formulas provide the logic. DataCalculator connects the two.

### Spreadsheets got the calculation right and the addressing wrong

Spreadsheets are the most successful tool ever made for people who aren't programmers. Their central idea is excellent: some
cells hold values, some hold formulas, and everything recalculates when something changes.

But a spreadsheet makes one surface do six jobs at once. The grid is the data, the layout, the addressing system, the
formula language, the calculation order and the saved file. A cell address like `F37` ends up carrying most of the meaning,
and an address tells you nothing. It doesn't say what the value is, what kind of thing it should be, or why it sits next to
`F36`. Insert a row and meanings shift. Sort a range carelessly and a lookup quietly points at the wrong customer. Type
"N/A" into a column of prices and nothing complains until a total three sheets away comes out wrong.

DataCalculator keeps what spreadsheets do well: live formulas, totals, cross-references and instant recalculation. It
replaces coordinates with **names**, **types** and **relationships**.

> What if spreadsheets had been invented after web forms, instead of before the web?

---

## The theory

### Names, not coordinates

Every value has a name that says what it is: `payment`, `taxRate`, `Orders.total`. A formula reads like a sentence about the
problem, such as `total = quantity * unitPrice`. It does not read like a map reference, such as `=B2*C2`.

### Sheets are typed collections, not grids

A sheet is a list of records that share a shape, much like a small database table:

    sheet Products {
      key id: string
      name: string           { required }
      price: money(USD)      { min: 0 }
      cost: money(USD)       { min: 0 }

      margin    = price - cost
      marginPct = margin / price
    }

`price` and `cost` are columns of data that each row stores. `margin` and `marginPct` are computed columns, defined
**once** for every row. There is no "fill the formula down and hope nobody overwrites row 214." When a single row
genuinely needs to differ, such as a negotiated discount, the column can allow an explicit override. The override is marked
visibly, and the formula's value stays visible next to it.

### Relationships instead of lookup tricks

Sheets can point at each other:

    sheet OrderLines {
      order: ref Orders
      product: ref Products
      quantity: integer      { min: 1 }

      unitPrice = product.price
      total     = quantity * unitPrice
    }

    sheet Orders {
      key id: string
      customer: ref Customers
      lines    = OrderLines[order == this]
      subtotal = SUM(lines.total)
    }

An order line refers to its product _by identity_. It does not depend on the product's position in a list, so sorting or
filtering can never make it point at the wrong product. The order collects "all the lines that belong to me" and adds them
up. This covers most of what people do in spreadsheets with `VLOOKUP` and `SUMIF`, and it states plainly what is meant.

### Formulas are pure

A formula can only compute. It can't change other values, contact a website, read files or run forever. Because of this:

- The same inputs always give the same answers.
- A workbook received from a stranger, or written by an AI assistant, is safe to open. Its formulas cannot do anything harmful.
- The calculator always knows exactly which values depend on which. When you change one input, only the affected results
  are recalculated. If a recalculated value comes out the same as before, the work stops there.

### Mistakes are visible, never silent

Missing values, errors and bad data each have a defined behavior:

- **Blank means blank.** It is not zero and it is not an empty string. Totals skip blanks, and arithmetic on a blank stays blank.
- **Errors are values.** Dividing by zero, following a link to a deleted row, or pasting "TBD" into a number column each
  produces a labelled error. The error appears exactly where the problem is and passes down to anything that depends on it.
  The rest of the workbook keeps working, and the original "TBD" text is kept rather than thrown away.
- **Circular logic is caught.** If a total depends on a discount that depends on the total, you are told the full loop
  (`tax → total → discount → tax`) before anything is calculated. Running balances and org charts, where a row depends on
  _another_ row of the same kind, are allowed. Real loops in the data, such as "A manages B and B manages A", are flagged
  on just the affected rows.

### Familiar habits are welcome

Spreadsheet users will type `^` and `<>`. People with a programming background will type `Math.round` or a lowercase `sum`.
DataCalculator accepts a small, closed set of these habits and quietly rewrites them to one standard spelling, so saved
workbooks stay tidy.

### The model is the truth, and everything else is a view

The same workbook can appear as:

- a **form** of inputs with live results
- a **table** of a sheet's rows
- a single highlighted **value**
- a **diagram** of what depends on what
- plain **text** that people can read and compare, or structured **JSON** for other tools

None of these views is the "real" one. They all show the same underlying model, and they all update together.

---

## The workbench (UI)

The project includes a browser-based workbench for trying ideas, testing behavior and showing the concept to others. It is a
two-pane page.

**Top bar**

- **Example**: pick one of the built-in workbooks, such as the mortgage calculator, to load it instantly.
- **Reset**: return the current example to its original state.
- **Copy link**: put the entire workbook into a link you can send to someone. Opening the link restores exactly what you
  were looking at.
- **Theme**: switch between light and dark.

Your work is also saved automatically in the browser, so a refresh doesn't lose it.

**Left pane: the workbook**

- **Source**: the formulas and declarations, as in the examples above.
- **Rows**: the data in each sheet.
- **Checks**: one yes/no statement per line that should always hold, such as `payment > 0`. These are handy for checking a
  model as you change it.
- Under the editor is a list of **problems**, each in plain language, with suggestions like "did you mean `principal`?"
  Clicking a problem jumps to where it occurs.

**Right pane: what the workbook produces**

- **Preview**: the live interactive form, built automatically from the inputs and results. Change an input here and watch
  everything respond.
- **Values**: every named value and its current result, errors included.
- **Checks**: which of your checks and constraints currently pass, with a count on the tab.
- **Console**: watch individual formulas while you experiment.
- **Graph**: the web of dependencies, showing what feeds into what. It can be exported as a diagram.
- **Changes**: a log of exactly which values changed after each edit. It shows that only the affected parts were
  recalculated.
- **Canonical**: the workbook rewritten in its standard text and data forms. It includes a round-trip check confirming that
  nothing is lost when converting between them.
- **HTML demos**: ordinary web pages with plain form controls, brought to life by a block of formulas. This is the
  "form + formula" idea in its simplest form.

---

## Why it is interesting

- **It separates what a spreadsheet tangles together.** Data, meaning, layout and calculation become distinct, so each can
  be done well. A tidy table, a friendly form and a dependency diagram can all come from one description.
- **It makes the most expensive spreadsheet mistakes impossible or visible.** These are the mistakes that produce a
  confident, nicely formatted, wrong answer: misaligned lookups, text in number columns, formulas overwritten in one row.
  Here they either can't happen or they show up where they occur.
- **It is small enough to live inside documents.** A calculator can sit in an article, a report, a help page or a
  note-taking system, much as a chart or diagram can, with no separate application behind it.
- **It is safe by construction.** Formulas cannot reach outside the workbook, so an interactive document from an unknown
  source can be opened with confidence.
- **It suits AI assistants unusually well.** Language models struggle with grid coordinates. They are good at named,
  meaningful relationships. An assistant can describe a calculator in ten readable lines instead of a large application.
  It can then check its own work against DataCalculator's precise feedback before showing anything to a person.
- **It leaves room to grow.** Today, calculation runs one way, from inputs to results. The model already records goals and
  constraints, such as "revenue must be at least 1,000,000" or "find the price that maximizes profit." A future version can
  answer "what would it take?" questions without changing the format.

---

## Who might find it useful

- **People who build calculators for the web**, such as loan, pricing, savings or dosage calculators, and who would rather
  write a page and a few formulas than commission an app.
- **Spreadsheet power users** who have been burned by broken lookups, drifting formulas or mystery cell references, and
  want their models to say what they mean.
- **Analysts, teachers and writers** who want live numbers inside an explanation, so readers can change the assumptions
  and see the consequences.
- **Small teams with structured data**, such as products, orders, inventories, ledgers or rosters. Their data needs
  relationships and totals but doesn't justify a database.
- **Publishers and platform builders** who want readers or contributors to share interactive content safely.
- **Anyone working with AI assistants** who wants "make these assumptions adjustable" to produce something small,
  readable and checkable.

DataCalculator is meant to sit alongside other "describe it, don't program it" formats used in rich documents. Math
notation describes equations and diagram languages describe structure. **DataCalculator describes live functional
relationships.** It is designed to work on its own, and also to be embedded in the Markdown2 document format.

---

## Where it stands today

This is an early working version. The core ideas already work in the workbench:

- named inputs and formulas
- typed sheets with stored and computed columns
- links between sheets and "all rows that point at me" collections
- running balances and hierarchies
- overrides and preserved bad input
- clear errors and loop detection
- live forms and tables
- saving to text and JSON and loading back without loss

Some parts of the design are still to come:

- exact money arithmetic (amounts currently use ordinary computer numbers)
- units such as km and hours, with checks against mixing them
- richer editable grids and templates
- a spreadsheet migration assistant
- the goal-seeking and "what would it take?" features

---

## Learn more

- [`idea.md`](idea.md): the full design, explaining the reasoning behind every choice.
- [`plan.md`](plan.md): how the design is being turned into a working, embeddable tool.
- [`IMPLEMENTATION.md`](IMPLEMENTATION.md): what is built so far, for those who want the technical detail.
