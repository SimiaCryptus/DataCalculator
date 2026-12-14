import { readFileSync, writeFileSync } from 'node:fs';
import { extname } from 'node:path';
import {
  DcError,
  deepEqual,
  err,
  isError,
  isRef,
  ref,
  textOf,
  type Diagnostic,
  type ErrorValue,
  type RefValue,
  type Value,
} from '../core/types';
import { coerce } from '../engine/coerce';
import { DEFAULT_LIMITS, load, Workbook, type Limits, type LoadOptions } from '../engine/workbook';
import { formatValue } from '../format';
import { formatExpr } from '../language/format';
import { lex } from '../language/lexer';
import { parseExpr } from '../language/parser';
import { CANONICAL, FUNCTIONS, SPECIAL, STDLIB } from '../stdlib';
import { jsonToSource, type CanonicalGoal, type CanonicalJson } from '../syntax/json';
import { type SolveOptions, type SolverLimits } from '../solver/types';
import { printSource, valueLiteral } from '../syntax/printer';
import { parseSource } from '../syntax/statements';

export {
  CANONICAL,
  DcError,
  DEFAULT_LIMITS,
  deepEqual,
  err,
  formatExpr,
  formatValue,
  FUNCTIONS,
  isError,
  isRef,
  jsonToSource,
  lex,
  load,
  parseExpr,
  parseSource,
  printSource,
  ref,
  SPECIAL,
  STDLIB,
  textOf,
  valueLiteral,
  Workbook,
  coerce,
  type CanonicalJson,
  type Diagnostic,
  type ErrorValue,
  type Limits,
  type LoadOptions,
  type RefValue,
  type Value,
};

export const CLI_VERSION = '0.1.0-alpha.0';
export const DEFAULT_SHARE_BASE = 'https://calc.cognotik.com/';

export interface CliIo {
  readFile(filePath: string): string;
  writeFile(filePath: string, content: string): void;
  readStdin(): string;
  stdout(text: string): void;
  stderr(text: string): void;
}

export const defaultCliIo: CliIo = {
  readFile: (p) => readFileSync(p, 'utf8'),
  writeFile: (p, content) => {
    writeFileSync(p, content, 'utf8');
  },
  readStdin: () => readFileSync(0, 'utf8'),
  stdout: (text) => {
    process.stdout.write(text);
  },
  stderr: (text) => {
    process.stderr.write(text);
  },
};

export interface RuntimeErrorEntry {
  path: string;
  code: string;
  message: string;
  raw?: string;
}

export interface AssertionResult {
  line: number;
  source: string;
  value: Value;
  ok: boolean;
}

export interface ShareDoc {
  source: string;
  rows: string;
  checks: string;
}

/** Encode a workbook document into a clickable DataCalculator workbench URL (`#w=<base64url>`). */
export function encodeShareUrl(doc: ShareDoc, base = DEFAULT_SHARE_BASE): string {
  const b64 = Buffer.from(JSON.stringify(doc), 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
  const normalizedBase = base.endsWith('/') || base.endsWith('.html') ? base : `${base}/`;
  return `${normalizedBase}#w=${b64}`;
}

/** Collect every param or sheet cell that evaluated to an ErrorValue. */
export function collectRuntimeErrors(wb: Workbook): RuntimeErrorEntry[] {
  const out: RuntimeErrorEntry[] = [];
  const schema = wb.schema();
  for (const p of schema.params) {
    const v = wb.get(p.name);
    if (isError(v)) {
      out.push({
        path: p.name,
        code: v.code,
        message: v.message,
        ...(v.raw !== undefined ? { raw: v.raw } : {}),
      });
    }
  }
  for (const sh of schema.sheets) {
    const rows = wb.get(sh.name);
    if (!Array.isArray(rows)) continue;
    for (const r of rows) {
      if (!isRef(r)) continue;
      for (const col of sh.columns) {
        const path = `${sh.name}[${JSON.stringify(r.id)}].${col.name}`;
        const v = wb.get(path);
        if (isError(v)) {
          out.push({
            path,
            code: v.code,
            message: v.message,
            ...(v.raw !== undefined ? { raw: v.raw } : {}),
          });
        }
      }
    }
  }
  return out;
}

/** Parse a CLI `--set key=val` value string into a JS primitive when appropriate. */
function parseCliScalar(raw: string): unknown {
  const trimmed = raw.trim();
  if (trimmed === 'null') return null;
  if (trimmed === 'true') return true;
  if (trimmed === 'false') return false;
  if (/^[+-]?\d+(?:\.\d+)?%$/.test(trimmed)) {
    return Number(trimmed.slice(0, -1)) / 100;
  }
  if (/^[+-]?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/.test(trimmed)) {
    return Number(trimmed);
  }
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    try {
      return trimmed.startsWith('"') ? (JSON.parse(trimmed) as unknown) : trimmed.slice(1, -1);
    } catch {
      return trimmed;
    }
  }
  return raw;
}

/** Parse a `--at Sheet[row]` scope specifier. */
function parseAtScope(spec: string): { sheet: string; row: string } {
  const m = /^([A-Za-z_]\w*)\[\s*(?:"((?:[^"\\]|\\.)*)"|'([^']*)'|([^\]"']+?))\s*\]$/.exec(spec.trim());
  if (!m) {
    throw new Error(`Invalid --at scope "${spec}". Expected Sheet[rowId] or Sheet["key"].`);
  }
  const sheet = m[1]!;
  const row = m[2] !== undefined ? (JSON.parse(`"${m[2]}"`) as string) : (m[3] ?? m[4]!.trim());
  return { sheet, row };
}

/** Detect whether input text is Canonical JSON or `.datacalc` DSL text. */
function isCanonicalJsonText(text: string): boolean {
  const trimmed = text.trimStart();
  if (!trimmed.startsWith('{')) return false;
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    return typeof parsed === 'object' && parsed !== null && 'datacalc' in parsed;
  } catch {
    return false;
  }
}

function readInput(target: string, io: CliIo): string {
  return target === '-' ? io.readStdin() : io.readFile(target);
}

function loadRowsOption(
  rowsFile: string | undefined,
  rowsJson: string | undefined,
  io: CliIo,
): Record<string, Record<string, unknown>[]> | undefined {
  const raw = rowsJson ?? (rowsFile !== undefined ? readInput(rowsFile, io) : undefined);
  if (raw === undefined || raw.trim() === '') return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch (e) {
    throw new Error(`Invalid rows JSON: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('Rows JSON must be an object mapping sheet names to arrays of row objects.');
  }
  return parsed as Record<string, Record<string, unknown>[]>;
}

function loadWorkbookFromInput(
  rawSource: string,
  opts: {
    rows?: Record<string, Record<string, unknown>[]>;
    sets?: string[];
  },
): { wb: Workbook; isJson: boolean } {
  const isJson = isCanonicalJsonText(rawSource);
  const input: string | CanonicalJson = isJson ? (JSON.parse(rawSource) as CanonicalJson) : rawSource;
  const loadOpts: LoadOptions = opts.rows ? { rows: opts.rows } : {};
  const wb = load(input, loadOpts);
  if (opts.sets && opts.sets.length > 0) {
    wb.batch(() => {
      for (const entry of opts.sets!) {
        const eq = entry.indexOf('=');
        if (eq <= 0) {
          throw new Error(`Invalid --set "${entry}". Expected path=value (e.g. principal=400000).`);
        }
        const path = entry.slice(0, eq).trim();
        const valStr = entry.slice(eq + 1);
        wb.set(path, parseCliScalar(valStr));
      }
    });
  }
  return { wb, isJson };
}

function evalSafe(wb: Workbook, expr: string, at?: { sheet: string; row: string }): Value {
  try {
    return wb.evaluate(expr, at);
  } catch (e) {
    if (e instanceof DcError) return err('TypeMismatch', `${e.diagnostic.code}: ${e.diagnostic.message}`);
    return err('TypeMismatch', e instanceof Error ? e.message : String(e));
  }
}

function runAssertions(wb: Workbook, checksText: string | undefined, asserts: string[]): AssertionResult[] {
  const results: AssertionResult[] = [];
  if (checksText !== undefined) {
    const lines = checksText.replace(/\r\n/g, '\n').split('\n');
    lines.forEach((raw, idx) => {
      const src = raw.trim();
      if (src === '' || src.startsWith('//')) return;
      const value = evalSafe(wb, src);
      results.push({ line: idx + 1, source: src, value, ok: value === true });
    });
  }
  for (const src of asserts) {
    const trimmed = src.trim();
    if (!trimmed) continue;
    const value = evalSafe(wb, trimmed);
    results.push({ line: 0, source: trimmed, value, ok: value === true });
  }
  return results;
}

function displayValue(v: Value, pretty: boolean): string {
  if (isError(v)) return `#${v.code}(${v.message})`;
  if (isRef(v)) return `${v.sheet}[${JSON.stringify(v.id)}]`;
  if (v === null) return 'null';
  if (typeof v === 'object') return JSON.stringify(v);
  if (pretty) return formatValue(v);
  return String(v);
}

/** Generate a concise, authoritative system-prompt / language reference directly from the runtime registry. */
export function buildSystemPrompt(): string {
  const stdNames = Object.keys(STDLIB)
    .map((k) => CANONICAL[k] ?? k)
    .sort((a, b) => a.localeCompare(b));
  const specialNames = [...SPECIAL].sort((a, b) => a.localeCompare(b));

  return [
    '# DataCalculator — Agent Language Cheatsheet',
    '',
    'DataCalculator is a typed, relational, reactive workbook DSL (`.datacalc`) with pure formulas and zero `eval`.',
    '',
    '## Declarations',
    '- Input parameter: `input name: type = default { min: 0, max: 100, required }`',
    '- Decision variable: `variable price: money(USD) = 50 in [10, 100]` (or inside a sheet: `variable units: integer = 0 { min: 0, max: maxDemand }`)',
    '- Derived parameter: `name = expr` or `name: type = expr`',
    '- Sheet: `sheet Name [ordered by col] { ... }`',
    '  - Key column (immutable unique ID): `key id: string`',
    '  - Stored column: `qty: integer = 1 { min: 0, required }` (default must be a literal)',
    '  - Reference column: `product: ref Products`',
    '  - Computed column: `total = qty * product.price` or `total: money(USD) = qty * product.price { overridable }`',
    '  - Sheet constraint: `constraint units <= maxDemand`',
    '- Constraint: `constraint expr` (must evaluate to `true`)',
    '- Optimization goal: `goal minimize(expr)` | `goal maximize(expr)` | `goal target(expr, targetExpr)` | `goal satisfy`',
    '- Views: `view form(a, b) -> out` | `view table(Sheet, col1, col2)` | `view value(expr)`',
    '- Comments: `// line comment`',
    '',
    '## Types',
    '`number`, `integer`, `string`, `boolean`, `date`, `percent` (`6.5%` = `0.065`), `money(USD)` (any ISO code), `ref SheetName`, `enum("a", "b")`',
    '',
    '## Expressions & Relational Navigation',
    '- Precedence (low→high): `??`, `||`, `&&`, `== != < <= > >=`, `+ -`, `* / %`, `**` (right-assoc), unary `- ! +`, `.col`, `Sheet[pred]`, `FN(...)`',
    '- Inside a sheet formula: bare names resolve to current sheet columns first, then workbook params. `this` is the current row.',
    '- Ordered sheets (`ordered by col`): `prev` and `next` access adjacent rows (`prev.balance ?? 0`).',
    '- Relations: follow forward refs with `refCol.col`; query reverse relations with `Orders[product == this]` (auto-indexed).',
    '- Inside a filter predicate `Sheet[pred]`: use `it.col` for candidate row and `this.col` for enclosing row when names collide (`DC2041`).',
    '- Null semantics: `null` propagates through arithmetic/ordering; aggregates (`SUM`, `AVG`, `MIN`, `MAX`, `COUNT`) skip `null`; use `??` for defaults.',
    '- Errors are values (`#DivideByZero`, `#TypeMismatch`, `#NotFound`, `#InvalidInput`, `#ConstraintViolation`, `#CycleDetected`, `#LimitExceeded`). Catch with `try(expr, fallback)`.',
    '',
    `## Standard Functions (${stdNames.length})`,
    stdNames.join(', '),
    '',
    `## Special / Lazy / Relational Forms (${specialNames.length})`,
    specialNames.join(', '),
    '- `IF(cond, then, else)` · `IFS(c1, v1, c2, v2, ...)` · `SWITCH(x, k1, v1, ..., default)`',
    '- `AND(a, b, ...)` · `OR(a, b, ...)` · `try(expr, fallback)`',
    '- `SORT(rows, keyExpr[, "desc"])` · `TOP(n, rows, keyExpr[, "desc"])` · `LOOKUP(rows, pred, valueExpr)`',
    '- Global CP / scheduling constraints: `ALL(rows, pred)`, `ANY(rows, pred)`, `ALLDIFFERENT(list)`, `NO_OVERLAP(rows, start, dur)`, `CUMULATIVE(rows, start, dur, demand, cap)`',
    '',
    '## CLI Verification Loop (`datacalc.mjs`)',
    '1. `node datacalc.mjs check model.datacalc --rows rows.json --checks checks.txt --json`',
    '2. `node datacalc.mjs eval model.datacalc payment --set principal=400000 --set annualRate=7%`',
    '3. `node datacalc.mjs solve model.datacalc --rows rows.json --json`',
    '4. `node datacalc.mjs inspect model.datacalc --rows rows.json`',
    '5. `node datacalc.mjs share model.datacalc --rows rows.json --checks checks.txt`',
    '',
  ].join('\n');
}

function helpText(): string {
  return [
    `datacalc ${CLI_VERSION} — standalone Node.js CLI for DataCalculator workbooks`,
    '',
    'Usage:',
    '  node datacalc.mjs <command> [file|-] [options]',
    '',
    'Commands:',
    '  check <file|->                 Validate syntax, diagnostics, runtime errors, constraints & checks',
    '  eval <file|-> [expr...]        Evaluate expression(s) (or all params if none given)',
    '  solve <file|->                 Solve declared optimization goal or ad-hoc goal/target',
    '  inspect <file|->               Dump evaluated params, sheets, constraints, graph & schema',
    '  format <file|->                Canonicalize .datacalc source (alias: fmt)',
    '  convert <file|->               Convert between .datacalc text DSL and Canonical JSON',
    '  share <file|->                 Generate a clickable https://calc.cognotik.com/#w=... link',
    '  prompt                         Print compact LLM language cheatsheet',
    '',
    'Common Options:',
    '  -r, --rows <file.json>         Load initial sheet rows from a JSON file',
    '  --rows-json <json>             Load initial sheet rows from an inline JSON string',
    '  -s, --set <path=value>         Override an input or cell before running (repeatable)',
    '  --json                         Emit machine-readable JSON on stdout',
    '  -o, --out <path>               Write output to file instead of stdout',
    '  -h, --help                     Show this help message',
    '  -v, --version                  Show version',
    '',
    'Command-Specific Options:',
    '  check:   -c, --checks <file>   File of boolean assertion expressions (one per line)',
    '           -a, --assert <expr>   Inline boolean assertion expression (repeatable)',
    '           --strict              Fail (exit 1) on warnings as well as errors',
    '           --allow-errors        Do not fail on runtime cell/param #Error values',
    '  eval:    --at <Sheet[row]>     Evaluate expression(s) in a specific row scope',
    '           --raw                 Print bare value(s) without labels (for shell scripts)',
    '           --format              Pretty-format values using Intl formatting',
    '  solve:   --goal <spec>         Override goal: minimize(e), maximize(e), target(e,v), satisfy',
    '           --target <expr=val>   Ad-hoc goal seek target (e.g. payment=2500)',
    '           --vary <path>         Decision variable path to vary (repeatable)',
    '           --fix <path>          Decision variable path to hold fixed (repeatable)',
    '           --max-evals <n>       Maximum trial evaluations',
    '           --tol <num>           Convergence tolerance',
    '           --write-json          Emit solved workbook as Canonical JSON',
    '  inspect: --only <section>      One of: params, sheets, constraints, graph, order, schema',
    '  format:  -w, --write           Rewrite the input file in place',
    '           --check               Exit 1 if file is not already in canonical form',
    '  convert: --to <json|source>    Target format (auto-inferred from input if omitted)',
    '  share:   -c, --checks <file>   Include checks in the generated workbench link',
    '           --base <url>          Base workbench URL (default: https://calc.cognotik.com/)',
    '',
    'Exit Codes:',
    '  0  Success / all checks passed',
    '  1  Validation, constraint, check, or --check failure',
    '  2  CLI usage, I/O, or argument error',
    '',
  ].join('\n');
}

interface ParsedArgs {
  positionals: string[];
  flags: Record<string, string | boolean | string[]>;
}

const REPEATABLE_FLAGS = new Set(['set', 'assert', 'vary', 'fix']);
const VALUE_FLAGS = new Set([
  'rows',
  'rows-json',
  'set',
  'checks',
  'assert',
  'out',
  'at',
  'only',
  'to',
  'base',
  'goal',
  'target',
  'vary',
  'fix',
  'max-evals',
  'tol',
]);
const SHORT_MAP: Record<string, string> = {
  r: 'rows',
  s: 'set',
  c: 'checks',
  a: 'assert',
  o: 'out',
  w: 'write',
  h: 'help',
  v: 'version',
};

function parseArgs(argv: string[]): ParsedArgs {
  const positionals: string[] = [];
  const flags: Record<string, string | boolean | string[]> = {};
  let endOfFlags = false;

  const setFlag = (name: string, val: string | boolean): void => {
    if (REPEATABLE_FLAGS.has(name)) {
      const existing = flags[name];
      const arr = Array.isArray(existing) ? existing : [];
      arr.push(String(val));
      flags[name] = arr;
    } else {
      flags[name] = val;
    }
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (endOfFlags || arg === '-' || !arg.startsWith('-')) {
      positionals.push(arg);
      continue;
    }
    if (arg === '--') {
      endOfFlags = true;
      continue;
    }
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      const name = eq > 0 ? arg.slice(2, eq) : arg.slice(2);
      if (eq > 0) {
        setFlag(name, arg.slice(eq + 1));
      } else if (VALUE_FLAGS.has(name)) {
        const next = argv[i + 1];
        if (next === undefined) throw new Error(`Missing value for --${name}`);
        i++;
        setFlag(name, next);
      } else {
        setFlag(name, true);
      }
      continue;
    }
    // Short flag(s)
    const short = arg.slice(1);
    const mapped = SHORT_MAP[short];
    if (!mapped) throw new Error(`Unknown flag: ${arg}`);
    if (VALUE_FLAGS.has(mapped)) {
      const next = argv[i + 1];
      if (next === undefined) throw new Error(`Missing value for ${arg}`);
      i++;
      setFlag(mapped, next);
    } else {
      setFlag(mapped, true);
    }
  }
  return { positionals, flags };
}

function strFlag(flags: ParsedArgs['flags'], name: string): string | undefined {
  const v = flags[name];
  return typeof v === 'string' ? v : undefined;
}

function boolFlag(flags: ParsedArgs['flags'], name: string): boolean {
  return flags[name] === true;
}

function arrFlag(flags: ParsedArgs['flags'], name: string): string[] {
  const v = flags[name];
  if (Array.isArray(v)) return v;
  if (typeof v === 'string') return [v];
  return [];
}

function emitOutput(text: string, outPath: string | undefined, io: CliIo): void {
  if (outPath !== undefined) {
    io.writeFile(outPath, text);
  } else {
    io.stdout(text);
  }
}

export function runCli(argv: string[], io: CliIo = defaultCliIo): number {
  let parsed: ParsedArgs;
  try {
    parsed = parseArgs(argv);
  } catch (e) {
    io.stderr(`Error: ${e instanceof Error ? e.message : String(e)}\n`);
    return 2;
  }

  const { positionals, flags } = parsed;
  if (boolFlag(flags, 'version')) {
    io.stdout(`${CLI_VERSION}\n`);
    return 0;
  }
  if (boolFlag(flags, 'help') || positionals.length === 0) {
    io.stdout(helpText());
    return 0;
  }

  const cmd = positionals[0]!;
  const rest = positionals.slice(1);
  const outPath = strFlag(flags, 'out');
  const jsonMode = boolFlag(flags, 'json');

  try {
    if (cmd === 'prompt') {
      emitOutput(buildSystemPrompt(), outPath, io);
      return 0;
    }

    if (cmd === 'help') {
      io.stdout(helpText());
      return 0;
    }

    const FILE_COMMANDS = new Set(['check', 'eval', 'solve', 'inspect', 'format', 'fmt', 'convert', 'share']);
    if (!FILE_COMMANDS.has(cmd)) {
      io.stderr(`Error: Unknown command "${cmd}". Run with --help for usage.\n`);
      return 2;
    }

    const fileArg = rest[0];
    if (!fileArg) {
      io.stderr(`Error: "${cmd}" requires a <file|-> argument.\n`);
      return 2;
    }

    const rawSource = readInput(fileArg, io);
    const rows = loadRowsOption(strFlag(flags, 'rows'), strFlag(flags, 'rows-json'), io);
    const sets = arrFlag(flags, 'set');
    const loadOpts: { rows?: Record<string, Record<string, unknown>[]>; sets?: string[] } = {
      ...(rows ? { rows } : {}),
      ...(sets.length ? { sets } : {}),
    };

    if (cmd === 'check') {
      const { wb } = loadWorkbookFromInput(rawSource, loadOpts);
      const checksFile = strFlag(flags, 'checks');
      const checksText = checksFile !== undefined ? readInput(checksFile, io) : undefined;
      const asserts = arrFlag(flags, 'assert');
      const strict = boolFlag(flags, 'strict');
      const allowErrors = boolFlag(flags, 'allow-errors');

      const diagnostics = wb.diagnostics;
      const diagErrors = diagnostics.filter((d) => d.severity === 'error');
      const diagWarnings = diagnostics.filter((d) => d.severity === 'warning');
      const runtimeErrors = collectRuntimeErrors(wb);
      const constraints = wb.constraints();
      const assertions = runAssertions(wb, checksText, asserts);

      const failedConstraints = constraints.filter((c) => !c.ok);
      const failedAssertions = assertions.filter((a) => !a.ok);

      const ok =
        diagErrors.length === 0 &&
        (!strict || diagWarnings.length === 0) &&
        (allowErrors || runtimeErrors.length === 0) &&
        failedConstraints.length === 0 &&
        failedAssertions.length === 0;

      if (jsonMode) {
        const payload = {
          ok,
          summary: {
            errors: diagErrors.length,
            warnings: diagWarnings.length,
            runtimeErrors: runtimeErrors.length,
            constraints: { total: constraints.length, passed: constraints.length - failedConstraints.length },
            assertions: { total: assertions.length, passed: assertions.length - failedAssertions.length },
          },
          diagnostics,
          runtimeErrors,
          constraints,
          assertions,
        };
        emitOutput(`${JSON.stringify(payload, null, 2)}\n`, outPath, io);
      } else {
        const lines: string[] = [];
        lines.push(`${ok ? 'OK' : 'FAIL'}: ${fileArg}`);
        for (const d of diagnostics) {
          lines.push(`  [${d.severity}] ${d.code}: ${d.message}`);
        }
        for (const re of runtimeErrors) {
          lines.push(`  [runtime-error] ${re.path}: #${re.code} — ${re.message}`);
        }
        for (const c of constraints) {
          lines.push(`  [constraint ${c.ok ? 'PASS' : 'FAIL'}] ${c.source} => ${displayValue(c.value, false)}`);
        }
        for (const a of assertions) {
          const loc = a.line > 0 ? `:${a.line}` : '';
          lines.push(`  [check${loc} ${a.ok ? 'PASS' : 'FAIL'}] ${a.source} => ${displayValue(a.value, false)}`);
        }
        if (lines.length === 1) {
          const s = wb.schema();
          lines.push(`  ${s.params.length} param(s), ${s.sheets.length} sheet(s), 0 errors`);
        }
        emitOutput(`${lines.join('\n')}\n`, outPath, io);
      }
      wb.dispose();
      return ok ? 0 : 1;
    }

    if (cmd === 'eval') {
      const { wb } = loadWorkbookFromInput(rawSource, loadOpts);
      const atStr = strFlag(flags, 'at');
      const at = atStr !== undefined ? parseAtScope(atStr) : undefined;
      const rawMode = boolFlag(flags, 'raw');
      const pretty = boolFlag(flags, 'format');
      const exprs = rest.slice(1);

      if (exprs.length === 0) {
        const params = Object.fromEntries(wb.schema().params.map((p) => [p.name, wb.get(p.name)]));
        if (jsonMode) {
          emitOutput(`${JSON.stringify(params, null, 2)}\n`, outPath, io);
        } else {
          const lines = Object.entries(params).map(([k, v]) => `${k} = ${displayValue(v, pretty)}`);
          emitOutput(`${lines.join('\n')}\n`, outPath, io);
        }
        wb.dispose();
        return 0;
      }

      const results = exprs.map((expr) => ({ expr, value: evalSafe(wb, expr, at) }));
      const hasErr = results.some((r) => isError(r.value));
      if (jsonMode) {
        const out = results.length === 1 ? results[0] : results;
        emitOutput(`${JSON.stringify(out, null, 2)}\n`, outPath, io);
      } else if (rawMode) {
        emitOutput(`${results.map((r) => displayValue(r.value, pretty)).join('\n')}\n`, outPath, io);
      } else {
        const lines = results.map((r) => `${r.expr} = ${displayValue(r.value, pretty)}`);
        emitOutput(`${lines.join('\n')}\n`, outPath, io);
      }
      wb.dispose();
      return hasErr ? 1 : 0;
    }

    if (cmd === 'solve') {
      const { wb } = loadWorkbookFromInput(rawSource, loadOpts);
      const goalFlag = strFlag(flags, 'goal');
      const targetFlag = strFlag(flags, 'target');
      const vary = arrFlag(flags, 'vary');
      const fix = arrFlag(flags, 'fix');
      const maxEvalsStr = strFlag(flags, 'max-evals');
      const tolStr = strFlag(flags, 'tol');
      const writeJson = boolFlag(flags, 'write-json');

      let goalOverride: CanonicalGoal | undefined;
      if (targetFlag !== undefined) {
        const eq = targetFlag.indexOf('=');
        if (eq <= 0) {
          wb.dispose();
          io.stderr(`Error: Invalid --target "${targetFlag}". Expected expr=value (e.g. payment=2500).\n`);
          return 2;
        }
        goalOverride = {
          kind: 'target',
          expr: targetFlag.slice(0, eq).trim(),
          target: targetFlag.slice(eq + 1).trim(),
        };
      } else if (goalFlag !== undefined) {
        const g = goalFlag.trim();
        if (g === 'satisfy' || g === 'satisfy()') {
          goalOverride = { kind: 'satisfy' };
        } else {
          const m = /^(minimize|maximize|target)\(([\s\S]+)\)$/.exec(g);
          if (!m) {
            wb.dispose();
            io.stderr(
              `Error: Invalid --goal "${goalFlag}". Expected minimize(e), maximize(e), target(e, v), or satisfy.\n`,
            );
            return 2;
          }
          if (m[1] === 'target') {
            const comma = m[2]!.lastIndexOf(',');
            if (comma < 0) {
              wb.dispose();
              io.stderr(`Error: Invalid --goal "${goalFlag}". target() requires two arguments.\n`);
              return 2;
            }
            goalOverride = {
              kind: 'target',
              expr: m[2]!.slice(0, comma).trim(),
              target: m[2]!.slice(comma + 1).trim(),
            };
          } else {
            goalOverride = { kind: m[1] as 'minimize' | 'maximize', expr: m[2]!.trim() };
          }
        }
      }

      const limits: Partial<SolverLimits> = {};
      if (maxEvalsStr !== undefined) {
        const n = Number(maxEvalsStr);
        if (!Number.isFinite(n) || n <= 0) {
          wb.dispose();
          io.stderr(`Error: Invalid --max-evals "${maxEvalsStr}".\n`);
          return 2;
        }
        limits.maxSolveEvaluations = Math.floor(n);
      }
      if (tolStr !== undefined) {
        const t = Number(tolStr);
        if (!Number.isFinite(t) || t <= 0) {
          wb.dispose();
          io.stderr(`Error: Invalid --tol "${tolStr}".\n`);
          return 2;
        }
        limits.tolerance = t;
      }

      const solveOpts: SolveOptions = {
        ...(goalOverride ? { goal: goalOverride } : {}),
        ...(vary.length ? { vary } : {}),
        ...(fix.length ? { fix } : {}),
        ...(Object.keys(limits).length ? { limits } : {}),
      };
      const result = wb.solve(solveOpts);
      const ok = result.status === 'optimal' || result.status === 'feasible';

      if (writeJson) {
        emitOutput(`${JSON.stringify(wb.toJSON(), null, 2)}\n`, outPath, io);
      } else if (jsonMode) {
        const { apply: _apply, ...serializable } = result;
        emitOutput(`${JSON.stringify(serializable, null, 2)}\n`, outPath, io);
      } else {
        const lines: string[] = [];
        lines.push(`${result.status.toUpperCase()} (${result.problemClass} via ${result.solver})`);
        if (result.objective) {
          lines.push(
            `  objective [${result.objective.kind}]: ${result.objective.initialValue ?? 'null'} -> ${result.objective.value ?? 'null'}`,
          );
        }
        for (const [k, v] of Object.entries(result.values)) {
          lines.push(
            `  ${k} = ${displayValue(v, false)} (was ${displayValue(result.initialValues[k] ?? null, false)})`,
          );
        }
        lines.push(
          `  stats: ${result.stats.evaluations} evals, ${result.stats.iterations} iters, ${result.stats.gasUsed} gas`,
        );
        for (const d of result.diagnostics) {
          lines.push(`  [${d.severity}] ${d.code}: ${d.message}`);
        }
        emitOutput(`${lines.join('\n')}\n`, outPath, io);
      }
      wb.dispose();
      return ok ? 0 : 1;
    }

    if (cmd === 'inspect') {
      const { wb } = loadWorkbookFromInput(rawSource, loadOpts);
      const full = {
        ...wb.inspect(),
        schema: wb.schema(),
        diagnostics: wb.diagnostics,
      };
      const only = strFlag(flags, 'only');
      let payload: unknown = full;
      if (only !== undefined) {
        if (!(only in full)) {
          wb.dispose();
          io.stderr(
            `Error: Unknown --only section "${only}". Known: params, sheets, constraints, graph, order, schema, diagnostics.\n`,
          );
          return 2;
        }
        payload = (full as Record<string, unknown>)[only];
      }
      emitOutput(`${JSON.stringify(payload, null, 2)}\n`, outPath, io);
      wb.dispose();
      return 0;
    }

    if (cmd === 'format' || cmd === 'fmt') {
      const { wb } = loadWorkbookFromInput(rawSource, loadOpts);
      const formatted = `${wb.toSource().trimEnd()}\n`;
      wb.dispose();
      if (boolFlag(flags, 'check')) {
        const same = rawSource.replace(/\r\n/g, '\n') === formatted;
        if (!same) io.stderr(`Not formatted: ${fileArg}\n`);
        return same ? 0 : 1;
      }
      if (boolFlag(flags, 'write')) {
        if (fileArg === '-') {
          io.stderr('Error: --write cannot be used with stdin (-).\n');
          return 2;
        }
        io.writeFile(fileArg, formatted);
        return 0;
      }
      emitOutput(formatted, outPath, io);
      return 0;
    }

    if (cmd === 'convert') {
      const { wb, isJson } = loadWorkbookFromInput(rawSource, loadOpts);
      let target = strFlag(flags, 'to');
      if (!target) {
        const ext = fileArg === '-' ? '' : extname(fileArg).toLowerCase();
        target = isJson || ext === '.json' ? 'source' : 'json';
      }
      if (target !== 'json' && target !== 'source') {
        wb.dispose();
        io.stderr(`Error: Unknown --to format "${target}". Expected "json" or "source".\n`);
        return 2;
      }
      const output = target === 'json' ? `${JSON.stringify(wb.toJSON(), null, 2)}\n` : `${wb.toSource().trimEnd()}\n`;
      wb.dispose();
      emitOutput(output, outPath, io);
      return 0;
    }

    if (cmd === 'share') {
      const { wb } = loadWorkbookFromInput(rawSource, loadOpts);
      const sourceText = wb.toSource();
      const rowsText = rows ? JSON.stringify(rows, null, 2) : (strFlag(flags, 'rows-json') ?? '');
      const checksFile = strFlag(flags, 'checks');
      const checksText = checksFile !== undefined ? readInput(checksFile, io) : '';
      const base = strFlag(flags, 'base') ?? DEFAULT_SHARE_BASE;
      const url = encodeShareUrl({ source: sourceText, rows: rowsText, checks: checksText }, base);
      wb.dispose();
      emitOutput(`${url}\n`, outPath, io);
      return 0;
    }

    io.stderr(`Error: Unknown command "${cmd}". Run with --help for usage.\n`);
    return 2;
  } catch (e) {
    io.stderr(`Error: ${e instanceof Error ? e.message : String(e)}\n`);
    return 2;
  }
}
