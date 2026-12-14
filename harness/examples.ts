/** Built-in workbooks for the harness. Organized across foundational demos and a 5-persona × 9-feature library. */

import { BLACKBOX_EXAMPLES } from './examples/blackbox';
import { CORE_EXAMPLES } from './examples/core';
import { CP_EXAMPLES } from './examples/cp';
import { GOAL_SEEK_EXAMPLES } from './examples/goalSeek';
import { LP_EXAMPLES } from './examples/lp';
import { MILP_EXAMPLES } from './examples/milp';
import { NLP_EXAMPLES } from './examples/nlp';
import { OPT_1D_EXAMPLES } from './examples/opt1d';
import { SEQUENCING_EXAMPLES } from './examples/sequencing';
import { rows, type Example } from './examples/types';

export { FEATURES, PERSONAS, type Doc, type Example, type FeatureId, type PersonaId } from './examples/types';

export const FOUNDATION_EXAMPLES: Example[] = [
  {
    id: 'mortgage',
    title: 'Mortgage calculator',
    blurb:
      'Params only: a plain form calculator (§5.2). Percent inputs hold fractions, so annualRate / 12 is the monthly rate.',
    source: `// A form calculator made of params only (§5.2).
input principal: money(USD) = 300000   { min: 0 }
input annualRate: percent   = 6.5%     { min: 0, max: 30% }
input years: integer        = 30       { min: 1, max: 50 }

monthlyRate = annualRate / 12
n           = years * 12
payment: money(USD)   = principal * monthlyRate / (1 - (1 + monthlyRate) ** -n)
viaPmt: money(USD)    = PMT(monthlyRate, n, -principal)
totalPaid: money(USD) = payment * n
interest: money(USD)  = totalPaid - principal

view form(principal, annualRate, years) -> payment, totalPaid, interest
`,
    rows: '',
    checks: `// One boolean formula per line. true passes.
abs(payment - 1896.20) < 0.01
abs(payment - viaPmt) < 0.000001
n == 360
interest > 0
`,
    watches: ['round(interest / totalPaid * 100, 1)', 'payment * 12'],
  },
  {
    id: 'invoice',
    title: 'Invoice (refs & overrides)',
    blurb:
      'Sheets with forward refs, a reverse relation (answered by an index), aggregates, and an overridable discount (§5.4, §5.8).',
    source: `taxRate = 7.5%

sheet Products {
  key id: string
  name: string           { required }
  price: money(USD)      { min: 0 }
}

sheet Customers {
  key id: string
  name: string
  discount: percent = 0%
}

sheet Orders {
  key id: string
  customer: ref Customers
  lines = OrderLines[order == this]

  subtotal: money(USD) = SUM(lines.total)
  discount: money(USD) = subtotal * customer.discount   { overridable }
  tax: money(USD)      = (subtotal - discount) * taxRate
  total: money(USD)    = subtotal - discount + tax
}

sheet OrderLines {
  order: ref Orders
  product: ref Products
  quantity: integer      { min: 1 }

  unitPrice: money(USD) = product.price
  total: money(USD)     = quantity * unitPrice
}

grandTotal: money(USD) = SUM(Orders.total)
constraint grandTotal >= 0

view value(grandTotal)
view table(Orders: id, customer, subtotal, discount, tax, total)
view table(OrderLines: order, product, product.name, quantity, unitPrice, total)
view table(Products)
`,
    rows: rows({
      Products: [
        { id: 'P1', name: 'Widget', price: 10 },
        { id: 'P2', name: 'Gadget', price: 24.5 },
      ],
      Customers: [
        { id: 'C1', name: 'Ada', discount: 0.1 },
        { id: 'C2', name: 'Grace' },
      ],
      Orders: [
        { id: 'A-1', customer: 'C1' },
        { id: 'A-2', customer: 'C2' },
      ],
      OrderLines: [
        { order: 'A-1', product: 'P1', quantity: 3 },
        { order: 'A-1', product: 'P2', quantity: 1 },
        { order: 'A-2', product: 'P1', quantity: 2 },
      ],
    }),
    checks: `LOOKUP(Orders, "A-1").subtotal == 54.5
LOOKUP(Orders, "A-2").discount == 0
COUNT(LOOKUP(Orders, "A-1").lines) == 2
abs(grandTotal - 74.22875) < 0.000001
`,
    watches: ['SUM(Orders.discount)', 'TOP(Products, 1, by: price).name'],
  },
  {
    id: 'ledger',
    title: 'Ledger (ordered rows)',
    blurb:
      'An ordered sheet: rows sort by date, and each balance reads prev?.balance (§5.6). Change a date and watch the order move.',
    source: `input openingBalance: money(USD) = 100

sheet Ledger ordered by date {
  date: date
  memo: string
  amount: money(USD)
  balance: money(USD) = (prev?.balance ?? openingBalance) + amount
}

closing: money(USD) = openingBalance + SUM(Ledger.amount)

view form(openingBalance) -> closing
view table(Ledger)
`,
    rows: rows({
      Ledger: [
        { date: '2024-03-01', memo: 'Invoice #12', amount: 10 },
        { date: '2024-01-15', memo: 'Deposit', amount: 5 },
        { date: '2024-02-01', memo: 'Fees', amount: -3 },
      ],
    }),
    checks: `closing == 112
FIRST(Ledger).memo == "Deposit"
MIN(Ledger.balance) >= 0
`,
    watches: ['Ledger.balance', 'COUNT(Ledger[amount < 0])'],
  },
  {
    id: 'org',
    title: 'Org chart (self-refs)',
    blurb:
      'A hierarchy through a self-reference (§8.3). Set Ada’s manager to Cy to create a data loop: those cells become CycleDetected and everything else keeps computing.',
    source: `sheet Employees {
  key id: string
  name: string
  manager: ref Employees?
  depth = (manager?.depth ?? -1) + 1
  reports = COUNT(Employees[it.manager == this])
}

view table(Employees: id, name, manager, depth, reports)
`,
    rows: rows({
      Employees: [
        { id: 'a', name: 'Ada' },
        { id: 'b', name: 'Grace', manager: 'a' },
        { id: 'c', name: 'Cy', manager: 'b' },
        { id: 'd', name: 'Lin', manager: 'a' },
      ],
    }),
    checks: `MAX(Employees.depth) == 2
LOOKUP(Employees, "a").reports == 2
// Holds for any tree:
SUM(Employees.reports) == COUNT(Employees) - 1
`,
    watches: ['Employees[depth == 1].name'],
  },
  {
    id: 'shop',
    title: 'Shop (default views)',
    blurb: 'No view declarations: the host generates a default form from inputs/outputs and a grid per sheet (§10.3).',
    source: `input factor: number = 1.2 { min: 1 }

sheet Products {
  key id: string
  name: string { required }
  cost: number { min: 0 }
  price = cost * factor
  margin = price - cost
}

avgMargin = AVG(Products.margin)
`,
    rows: rows({
      Products: [
        { id: 'p1', name: 'Widget', cost: 10 },
        { id: 'p2', name: 'Gadget', cost: 25 },
      ],
    }),
    checks: `abs(avgMargin - 3.5) < 1e-9
COUNT(Products[margin > 3]) == 1
`,
    watches: ['Products.price', 'MAX(Products.margin)'],
  },
  {
    id: 'errors',
    title: 'Error tour',
    blurb:
      'Deliberate mistakes. Each one is visible and none is silent: authoring errors, error values, a draft "TBD", a dangling ref, and a failing check.',
    source: `// Every mistake below is visible; none is silent.
input a: number = 4
input b: number = 0

ratio = a / b            // DivideByZero becomes a value
safe  = try(a / b, 0)    // ...and try() recovers it

x = y + 1                // a static cycle, reported with its path
y = x + 1

typo = aa * 2            // unknown name, with "did you mean"

sheet Orders {
  key id: string
  discount: number
  // ambiguous: discount exists on Lines and on Orders
  flagged = COUNT(Lines[discount > 0])
}

sheet Lines {
  order: ref Orders
  discount: number
}

constraint a < 3
variable b in [0, 10]
goal minimize(ratio)

view form(a, b) -> ratio, safe, typo
view table(Lines)
`,
    rows: rows({
      Orders: [{ id: 'o1', discount: 5 }],
      Lines: [
        { order: 'o1', discount: 0 },
        { order: 'o1', discount: 'TBD' },
        { order: 'zz', discount: 1 },
      ],
    }),
    checks: `safe == 0
try(ratio, -1) == -1
// This one fails on purpose:
typo == 8
`,
    watches: ['ratio', 'Lines.discount'],
  },
];

export const EXAMPLES: Example[] = [
  ...FOUNDATION_EXAMPLES,
  ...CORE_EXAMPLES,
  ...GOAL_SEEK_EXAMPLES,
  ...OPT_1D_EXAMPLES,
  ...LP_EXAMPLES,
  ...MILP_EXAMPLES,
  ...NLP_EXAMPLES,
  ...CP_EXAMPLES,
  ...SEQUENCING_EXAMPLES,
  ...BLACKBOX_EXAMPLES,
];
