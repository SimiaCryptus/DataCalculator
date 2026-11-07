# DataCalculator

**Fill in a form, and the answers update themselves.**

DataCalculator is a way to build small, live calculators and models: a mortgage estimator, an invoice, a savings plan, a project budget. You describe how the numbers relate to each other, and the numbers stay correct as people change the inputs.

It is a working idea with a first running version, not a finished product. The last section says plainly what works today and what doesn't.

---

## The idea in one minute

Most of us have used a web calculator: you type in a loan amount, slide a slider, and a monthly payment appears. Behind the scenes, someone usually had to build a small software application to make that happen. That is a lot of effort for what is really just a relationship between numbers.

DataCalculator takes a simpler view. Such a calculator is made of three things:

1. **Things people can change.** The loan amount, the interest rate, the number of years.
2. **Rules that connect the numbers.** "The monthly payment is worked out from the amount, the rate and the term."
3. **Results that follow automatically.** Whenever an input changes, every result that depends on it updates, and nothing else is recalculated.

You write down the first two, and DataCalculator takes care of the third. Our shorthand for this is:

> **A form plus formulas makes a small, self-running application.**

A tiny example, written the way an author would write it:

    Loan amount:    300,000
    Interest rate:  6.5%
    Years:          30

    Monthly rate  = interest rate / 12
    Payments      = years x 12
    Monthly cost  = (a standard loan formula using the three lines above)

That is the whole calculator. There are no buttons to wire up and no code to run when something changes. Change the interest rate, and the monthly cost changes.

---

## How it differs from a spreadsheet

A spreadsheet is the most successful "do-it-yourself software" tool ever made, and DataCalculator borrows its best idea: values that update when the values they depend on change.

But spreadsheets also have well-known problems:

- **Meaning hides in coordinates.** A formula says "multiply F36 by G36". Nothing says what those cells are, or why they sit side by side.
- **Formulas get overwritten.** You fill a formula down a column, someone types a number over row 214, and nobody notices.
- **Mistakes look confident.** A total can be wrong and still be nicely formatted. Text sneaks into a number column. A lookup returns the wrong row after a sort.

DataCalculator keeps the live recalculation and changes how things are described:

- **Names instead of cell addresses.** You write "quantity x unit price", not "B2 x C2".
- **Tables with a defined shape.** A table of products has columns that are declared to be money, dates, percentages or choices from a list. A formula column is written once and applies to every row.
- **Links between tables are real links.** An order line points at a product. It does not hunt for it by position, so sorting a table can never scramble the connection.
- **Problems are visible.** If something can't be calculated, the result says so, says where the problem started, and says why. The rest of the model keeps working.

A fair summary is: *what if spreadsheets had been invented after web forms, rather than before the web?*

---

## What using it looks like

There are three ways a person meets a DataCalculator model. All three are views of the same underlying model, so they always agree.

**1. A form.** Labelled boxes, sliders, date pickers and drop-downs for the things you can change, with the results shown beside them. This is what most readers of a page will see. It uses ordinary web form controls, so it feels familiar and works with keyboards and screen readers.

**2. A table.** For models with lists of things (products, invoice lines, monthly ledger entries), a table shows the rows. The columns you can type into are editable. The columns that are worked out for you are read-only. If someone does need to make a one-off exception, such as a negotiated discount on a single order, they can, and that cell is clearly marked. The normal calculated value stays visible next to it, and the exception can be undone.

**3. A single value.** Just one result, for example "Your payment is $1,896", that can sit inside a sentence or a headline.

If an author doesn't say how to display things, DataCalculator makes a sensible form on its own from the inputs and results.

These three display styles are deliberately all there is. DataCalculator is not trying to be a page-design tool or a charting package. Anything fancier is left to ordinary web page design and existing charting tools.

### The test bench

The project includes a browser-based workbench for trying things out. It is aimed at authors and curious people:

- **Left side:** write or edit a model, enter table data, and add "checks", plain statements that should always be true.
- **Right side:** a live preview of the form and table as a reader would see them. Other tabs show every calculated value, whether each check passes, which numbers depend on which (as a diagram), and a running log of what changed after each edit.
- **Helpful errors.** Mistakes are explained in plain terms, point to the exact spot, and suggest a fix when a name looks like a typo. Clicking a message jumps to the place in the text.
- **Also included:** built-in examples to start from, a "copy link" button that shares a whole model through the web address, automatic saving, and light and dark themes.

---

## Why this is interesting

**It makes the common case simple.** Most calculators on the web are small relationships between numbers. Describing the relationship directly is shorter, clearer, and easier to check than building an application around it.

**It catches the quiet mistakes.** The kind of spreadsheet error that goes unnoticed for years is what this design targets. The design calls for:
- amounts of money to be handled exactly, so that 0.1 + 0.2 really is 0.3
- units to be understood, so that adding kilometres to hours is refused instead of producing a number
- messy data, such as "TBD" typed into a number column, to be kept and flagged, not silently dropped or allowed to wreck a total

**It is safe to place in a page.** Formulas can only do arithmetic and look up data. They cannot reach the rest of the web page, the network, or your files, and they cannot run forever. This means a calculator from an outside source, including one an AI assistant has just written, can be shown directly in a document without special containment.

**It suits AI assistants as much as people.** Models are good at describing things by name and poor at reasoning about grid coordinates. A named, declarative model is short enough to read at a glance, and the checker gives instant feedback on mistakes. A request like "make the assumptions adjustable" becomes a few small edits instead of a software project.

**Everything is the same model underneath.** The form, the table, the diagram of dependencies and, eventually, typeset equations and generated documentation are all views of one source. Because they come from the same place, they can't drift out of date with each other.

**It leaves room to grow.** Today, answers flow in one direction: inputs in, results out. The design deliberately stores the relationships in a way that could one day answer the reverse question, such as "what loan amount gives me a payment of $2,000?", without changing the file format.

---

## Who might find it useful

- **Writers and educators** who want an explainer, a lesson or an article to include a live "try it with your own numbers" calculator, without hiring a developer.
- **Finance, planning and operations people** who build budgets, quotes, pricing models and schedules, and are tired of fragile spreadsheets that only their author understands.
- **Small businesses and consultants** who want a branded quote or estimate calculator on their own site.
- **Analysts and reviewers** who need to check someone else's model. A named, typed model is far easier to audit than a sheet of cell references.
- **Anyone using an AI assistant** to produce interactive tools, who wants the result to be small, readable and safe to display.
- **Documentation and note-taking tools.** DataCalculator is designed to sit inside Markdown2, a sister project for rich documents, the same way diagrams and maths can, so that a document can contain live calculations.

It is **not** meant to replace a full spreadsheet for open-ended exploration, heavy data analysis, or building complete web applications. It is for models whose rules you can write down.

---

## Where things stand

The project has a clear written design and a first working version, which covers the core of the idea:

- **Working now:** the formula language and its error messages; named inputs, tables, links between tables and running balances; automatic recalculation that updates only what changed; detection of circular logic, reported with the path that forms the loop; checks that report problems; saving and loading models as readable text or as a structured file; forms and tables that display on a web page; and the test bench described above.
- **Not yet:** exact decimal arithmetic for money (numbers are currently ordinary computer numbers, so tiny rounding differences are still possible), unit checking, a faster formula engine, a command-line tool, the shared test suite for other implementations, a ready-made connection to Markdown2, and the answering of reverse questions.
- **Still a working name.** "DataCalculator" describes the purpose but sounds more like office software than the idea deserves, and a better name is still being sought.

If you want the full story, the design document describes the thinking behind each choice, and the project plan lays out the road to a first public release.