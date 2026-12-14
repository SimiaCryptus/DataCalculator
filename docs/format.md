# DataCalculator — Workbook DSL & Serialization Format Specification

This document specifies the DataCalculator text DSL, the `<script type="text/x-datacalc">` HTML embedding block, and the lossless Canonical JSON interchange format.

---

## 1. Format Identity

| Representation    | Extension   | MIME Type          | Encoding | Version |
| :---------------- | :---------- | :----------------- | :------- | :------ |
| Workbook Text DSL | `.datacalc` | `text/x-datacalc`  | UTF-8    | `0.1`   |
| Canonical JSON    | `.dc.json`  | `application/json` | UTF-8    | `"0.1"` |
| Row Data JSON     | `.json`     | `application/json` | UTF-8    | `0.1`   |

Line endings are normalized to LF (`\n`). Comments begin with `//` and run to the end of the line.

---

## 2. Text DSL Grammar (EBNF)

```ebnf
workbook       = { statement newline } ;
statement      = input_decl
               | param_decl
               | sheet_decl
               | constraint_decl
               | view_decl
               | variable_decl
               | goal_decl ;

input_decl     = "input" ident [ ":" type_expr ] "=" expr [ opts ] ;
param_decl     = ident [ ":" type_expr ] "=" expr [ opts ] ;

sheet_decl     = "sheet" ident [ "ordered" "by" ident ] "{" { sheet_member newline } "}" ;
sheet_member   = column_decl
               | "variable" column_decl
               | "constraint" expr ;
column_decl    = [ "key" ] ident ":" type_expr [ "=" literal ] [ domain_clause ] [ opts ]
               | ident [ ":" type_expr ] "=" expr [ opts ] ;

constraint_decl = "constraint" expr ;
view_decl      = "view" ( form_view | table_view | value_view ) ;
form_view      = "form" "(" ident_list ")" [ "->" ident_list ] ;
table_view     = "table" "(" ident [ "," ident_list ] ")" ;
value_view     = "value" "(" expr ")" ;

variable_decl  = "variable" ident [ ":" type_expr ] [ "=" expr ] [ domain_clause ] [ opts ] ;
domain_clause  = "in" "[" expr "," expr "]"
               | "in" "{" expr { "," expr } "}" ;
goal_decl      = "goal" ( "minimize" "(" expr ")"
                        | "maximize" "(" expr ")"
                        | "target" "(" expr "," expr ")"
                        | "satisfy" [ "(" ")" ] ) ;

opts           = "{" opt_entry { "," opt_entry } "}" ;
opt_entry      = ident [ ":" expr ] ;

type_expr      = "number" | "integer" | "string" | "boolean" | "date"
               | "percent" | "money" "(" ident ")"
               | "ref" ident
               | "enum" "(" string_list ")" ;
```

### 2.1 Expression Precedence (Lowest to Highest)

1. Null coalescing: `??`
2. Logical OR: `||`
3. Logical AND: `&&`
4. Equality & comparison: `==`, `!=`, `<`, `<=`, `>`, `>=`
5. Addition & subtraction: `+`, `-`
6. Multiplication, division & modulo: `*`, `/`, `%`
7. Exponentiation (right-associative): `**`
8. Unary prefix: `-`, `!`, `+`
9. Postfix: member access `.name`, filter `Sheet[predicate]`, function call `FN(args...)`
10. Atoms: number (`42`, `6.5%`), string (`"..."`), boolean (`true`, `false`), `null`, identifier (`this`, `it`, `prev`, `next`, names), parenthesized `(expr)`.

### 2.2 Closed Alias Normalization

To welcome spreadsheet and programming habits without fragmenting saved files, the parser accepts a small, closed alias set and canonicalizes it when printing:

| Accepted Habit       | Canonical Form       |
| :------------------- | :------------------- |
| `a ^ b`              | `a ** b`             |
| `a <> b`             | `a != b`             |
| `Math.round(x)`      | `ROUND(x)`           |
| `sum(xs)`, `avg(xs)` | `SUM(xs)`, `AVG(xs)` |

`%` is parsed as a percent literal suffix (`6.5%` → `0.065`) only when glued directly to a number and not followed by an operand; otherwise it is the modulo operator.

---

## 3. Canonical JSON Schema

`wb.toJSON()` emits and `load(json)` accepts the following JSON object:

```ts
interface CanonicalJson {
  datacalc: string;
  params?: Record<string, CanonicalParam>;
  sheets?: Record<string, CanonicalSheet>;
  constraints?: string[];
  views?: string[];
  goal?: CanonicalGoal;
  variables?: string[]; // legacy v0.1 compatibility
  goals?: string[]; // legacy v0.1 compatibility
}

interface CanonicalGoal {
  kind: 'minimize' | 'maximize' | 'target' | 'satisfy';
  expr?: string;
  target?: string;
}

interface CanonicalParam {
  input?: true;
  variable?: true;
  type?: string;
  formula?: string; // canonical expression string
  discrete?: string[];
  opts?: Record<string, string | true>;
}

interface CanonicalSheet {
  orderedBy?: string;
  columns: Record<string, CanonicalColumn>;
  constraints?: string[];
  rows?: Record<string, unknown>[]; // keyless rows include "_id"
  overrides?: Record<string, Record<string, unknown>>; // rowId -> col -> value
}

interface CanonicalColumn {
  type?: string;
  key?: true;
  variable?: true;
  formula?: string; // present on computed columns
  default?: string; // present on stored columns with defaults
  discrete?: string[];
  opts?: Record<string, string | true>;
}
```

### 3.1 HTML Embedding Blocks

When embedded in HTML via `mountDocument()`:

- **Formula block**: `<script type="text/x-datacalc" for="calcName">...</script>` — read as inert text data, never executed as JavaScript.
- **Row data block**: `<script type="application/json" data-calc-rows for="calcName">{ "SheetName": [ ... ] }</script>` — parsed with `JSON.parse`, never executed.

---

## 4. Semantics & Validation Rules

- **Stored vs. computed column disambiguation**: Inside a `sheet`, `name: type = literal` declares a **stored** column with a default value; `name: type = formula` (non-literal expression) declares a **computed** column with a result type annotation.
- **Immutability of keys**: Key columns cannot be mutated after row insertion.
- **Preserved invalid input**: Invalid stored values coerce to `#InvalidInput` while preserving their `raw` text across `toJSON()` and `load()`.
- **Diagnostics**: Structured objects `{ severity, phase, code, message, range?, node?, suggestions?, cycle? }`:
  - `DC2013`: `ordered by` references a non-stored column.
  - `DC2041`: Ambiguous bare identifier inside a filter predicate.
  - `DC4003-bad-json`: Malformed canonical JSON or invalid identifier/formula in JSON input.
  - `DC4004-bad-rows`: Malformed `<script type="application/json" data-calc-rows>` block.

---

## 5. Versioning & Compatibility

- Canonical JSON carries a top-level `"datacalc": "0.1"` version string.
- `JSON -> load() -> toJSON()` is **lossless** and idempotent (preserving stored values, overrides, `_id` on keyless sheets, and `InvalidInput` raw text).
- `Text -> load() -> toSource()` is idempotent after one normalization pass (aliases rewritten, inputs carrying current values).

---

## 6. Security & Limits

- **No `eval` / `new Function`**: Expressions are parsed by a dedicated Pratt parser and evaluated by a pure AST interpreter.
- **Forbidden tokens**: The lexer rejects host-escape syntax and unsupported control constructs.
- **Injection-safe JSON loading**: Every formula string inside Canonical JSON is re-parsed individually as an expression (not concatenated as raw statements), and all param/sheet/column names must match `/^[A-Za-z_]\w*$/`, preventing statement injection (`DC4003-bad-json`).
- **Default resource caps**: `maxRows: 100_000`, `gasPerEvaluation: 1_000_000`, `maxCollectionSize: 100_000`.

---

## 7. Complete Annotated Examples

### 7.1 Minimal Example (Mortgage Calculator)

```text
input principal: money(USD) = 300000   { min: 0 }
input annualRate: percent   = 6.5%     { min: 0, max: 30% }
input years: integer        = 30       { min: 1, max: 50 }

monthlyRate = annualRate / 12
n           = years * 12
payment     = principal * monthlyRate / (1 - (1 + monthlyRate) ** -n)

constraint payment > 0
view form(principal, annualRate, years) -> payment
```

### 7.2 Relational Example (Products & Orders — Canonical JSON)

```json
{
  "datacalc": "0.1",
  "params": {
    "taxRate": {
      "input": true,
      "type": "percent",
      "formula": "0.08",
      "opts": { "min": "0", "max": "0.5" }
    }
  },
  "sheets": {
    "Products": {
      "columns": {
        "id": { "type": "string", "key": true },
        "name": { "type": "string", "opts": { "required": true } },
        "price": { "type": "money(USD)", "opts": { "min": "0" } }
      },
      "rows": [
        { "id": "p1", "name": "Widget", "price": 25 },
        { "id": "p2", "name": "Gadget", "price": 40 }
      ]
    },
    "OrderLines": {
      "columns": {
        "product": { "type": "ref Products" },
        "qty": { "type": "integer", "opts": { "min": "1" } },
        "total": { "formula": "qty * product.price" }
      },
      "rows": [
        { "_id": "#1", "product": "p1", "qty": 2 },
        { "_id": "#2", "product": "p2", "qty": 1 }
      ]
    }
  }
}
```
