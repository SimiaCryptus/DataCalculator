import {
  DcError,
  deepEqual,
  err,
  isError,
  isRef,
  ref,
  suggest,
  textOf,
  type Diagnostic,
  type ErrorValue,
  type RefValue,
  type SourceRange,
  type Value,
  type ValueRecord,
} from '../core/types';
import { parseExpr, type CallExpr, type Expr } from '../language/parser';
import { FUNCTIONS, STDLIB } from '../stdlib';
import { parseSource, type Decl, type GoalDecl, type Opts } from '../syntax/statements';
import { printSource, valueLiteral } from '../syntax/printer';
import {
  jsonToSource,
  type CanonicalColumn,
  type CanonicalGoal,
  type CanonicalJson,
  type CanonicalOpts,
  type CanonicalParam,
  type CanonicalSheet,
} from '../syntax/json';
import { formatExpr } from '../language/format';
import { solveWorkbook, solveWorkbookAsync } from '../solver';
import type { SolveOptions, SolveResult } from '../solver/types';
import { coerce } from './coerce';

type ST = { k: 's' } | { k: 'row'; sheet: string } | { k: 'rows'; sheet: string };
const S: ST = { k: 's' };

interface Ctx {
  sheet?: string;
  cand?: string;
  node?: string;
  locals: Map<string, ST>;
  deps: Set<string>;
}
interface Env {
  sheet?: string;
  row?: string;
  cand?: RefValue;
  locals?: Map<string, Value>;
}
type FilterExpr = Extract<Expr, { t: 'filter' }>;
interface ActiveColumn {
  sheet: string;
  col: string;
  expr: Expr;
  vals: Map<string, Value>;
  busy: string[];
}

export interface Limits {
  maxRows: number;
  gasPerEvaluation: number;
  maxCollectionSize: number;
}
export const DEFAULT_LIMITS: Limits = { maxRows: 100_000, gasPerEvaluation: 1_000_000, maxCollectionSize: 100_000 };

export interface LoadOptions {
  rows?: Record<string, Record<string, unknown>[]>;
  limits?: Partial<Limits>;
}

export interface ChangeSet {
  readonly changed: ReadonlySet<string>;
}
export type Unsubscribe = () => void;
/** Read-only model introspection for views (§9). Bounds are evaluated option values. */
export interface SchemaParam {
  name: string;
  input: boolean;
  variable?: boolean;
  type?: string;
  min?: number;
  max?: number;
  required: boolean;
}
export interface SchemaColumn {
  name: string;
  stored: boolean;
  key: boolean;
  variable?: boolean;
  overridable: boolean;
  type?: string;
  refTarget?: string;
  min?: number;
  max?: number;
  required: boolean;
}
export interface SchemaSheet {
  name: string;
  key?: string;
  orderedBy?: string;
  columns: SchemaColumn[];
}
export interface WorkbookSchema {
  params: SchemaParam[];
  sheets: SchemaSheet[];
  goal?: CanonicalGoal;
}

export interface ColumnModel {
  name: string;
  stored: boolean;
  key: boolean;
  variable: boolean;
  type?: string;
  refTarget?: string;
  expr?: Expr;
  default?: Expr;
  discrete?: Expr[];
  overridable: boolean;
  opts: Opts;
}
export interface SheetConstraintModel {
  node: string;
  sheet: string;
  src: string;
  expr: Expr;
}
export interface SheetModel {
  name: string;
  columns: Map<string, ColumnModel>;
  constraints: SheetConstraintModel[];
  keyCol?: string;
  rows: string[];
  ids: Set<string>;
  data: Map<string, Map<string, Value>>;
  overrides: Map<string, Map<string, Value>>;
  nextId: number;
  orderedBy?: string;
  ordCache?: string[] | undefined;
  ordPos?: Map<string, number> | undefined;
}
export interface ParamModel {
  name: string;
  input: boolean;
  variable: boolean;
  type?: string;
  expr?: Expr;
  discrete?: Expr[];
  opts: Opts;
}
export interface GoalModel {
  kind: GoalDecl['kind'];
  expr?: Expr;
  target?: Expr;
  src: string;
}
export interface ConstraintModel {
  node: string;
  src: string;
  expr: Expr;
  sheet?: string;
}
export interface SolverContext {
  readonly params: ReadonlyMap<string, ParamModel>;
  readonly values: ReadonlyMap<string, Value>;
  readonly sheets: ReadonlyMap<string, SheetModel>;
  readonly constraints: readonly ConstraintModel[];
  readonly goal: GoalModel | undefined;
  readonly deps: ReadonlyMap<string, ReadonlySet<string>>;
  readonly rdeps: ReadonlyMap<string, ReadonlySet<string>>;
  readonly order: readonly string[];
  readonly limits: Limits;
  readonly selfRefs: ReadonlySet<string>;
  orderedRows(sh: SheetModel): string[];
  formulaInfo(node: string): FormulaInfo | undefined;
  evalExpr(expr: Expr, env?: { sheet?: string; row?: string }): Value;
}
export interface FormulaInfo {
  expr: Expr;
  sheet?: string;
}

class LimitHit extends Error {
  constructor() {
    super('Evaluation step budget exhausted');
  }
}

const PATH = /^([A-Za-z_]\w*)(?:\[\s*(?:"((?:[^"\\]|\\.)*)"|'([^']*)'|([^\]"']+?))\s*\])?(?:\.([A-Za-z_]\w*))?$/;

function parsePath(path: string): { name: string; key?: string; col?: string } {
  const m = PATH.exec(path.trim());
  if (!m) throw new Error(`Invalid path "${path}"`);
  const key = m[2] !== undefined ? (JSON.parse(`"${m[2]}"`) as string) : (m[3] ?? m[4]?.trim());
  return { name: m[1]!, ...(key !== undefined ? { key } : {}), ...(m[5] ? { col: m[5] } : {}) };
}

function mapEqual(a: Map<string, Value> | undefined, b: Map<string, Value>): boolean {
  if (a === undefined) return false;
  if (a.size !== b.size) return false;
  for (const [k, v] of b) {
    const o = a.get(k);
    if (o === undefined || !deepEqual(o, v)) return false;
  }
  return true;
}

function cmp(a: Value, b: Value): number {
  if ((typeof a === 'number' && typeof b === 'number') || (typeof a === 'string' && typeof b === 'string'))
    return a < b ? -1 : a > b ? 1 : 0;
  return 0;
}

const tm = (m: string): ErrorValue => err('TypeMismatch', m);
function jsonValue(v: Value): unknown {
  if (isError(v)) return v.raw ?? null;
  if (isRef(v)) return v.id;
  return v;
}
function optsJson(o: Opts): { opts?: CanonicalOpts } {
  const e = Object.entries(o);
  return e.length ? { opts: Object.fromEntries(e.map(([k, v]) => [k, v === true ? true : formatExpr(v)])) } : {};
}

export class Workbook {
  readonly diagnostics: Diagnostic[] = [];
  readonly views: string[] = [];
  readonly variables: string[] = [];
  readonly goals: string[] = [];

  private readonly params = new Map<string, ParamModel>();
  private readonly values = new Map<string, Value>();
  private readonly sheets = new Map<string, SheetModel>();
  private readonly constraintList: ConstraintModel[] = [];
  private goalModel: GoalModel | undefined;
  private readonly deps = new Map<string, Set<string>>();
  private readonly rdeps = new Map<string, Set<string>>();
  private readonly types = new Map<string, ST>();
  private readonly analyzing = new Set<string>();
  private readonly broken = new Map<string, ErrorValue>();
  private order: string[] = [];
  private gas = 0;
  private batchDepth = 0;
  private readonly pending = new Set<string>();
  private readonly forced = new Set<string>();
  private readonly listeners = new Set<(c: ChangeSet) => void>();
  private readonly limits: Limits;
  /** Columns that read themselves only through other rows (prev/next/ref); acyclic unless the data loops. */
  private readonly selfRefs = new Set<string>();
  /** Relation indexes: "Sheet.refCol" → target row id → referring row ids (null = must scan). */
  private readonly indexes = new Map<string, Map<string, string[]> | null>();
  private active: ActiveColumn | undefined;

  private readonly decls: Decl[];

  constructor(
    private readonly source: string,
    decls: Decl[],
    diags: Diagnostic[],
    opts: LoadOptions = {},
  ) {
    this.decls = decls;
    this.limits = { ...DEFAULT_LIMITS, ...opts.limits };
    this.diagnostics.push(...diags);
    this.build(decls);
    for (const [name, rows] of Object.entries(opts.rows ?? {})) {
      const sh = this.sheets.get(name);
      if (!sh) {
        this.diag('data', 'DC4002-unknown-sheet', `Rows supplied for unknown sheet "${name}"`);
        continue;
      }
      for (const r of rows) {
        try {
          this.insertRow(sh, r);
        } catch (e) {
          this.diag('data', 'DC4001-bad-row', `${name}: ${(e as Error).message}`);
        }
      }
    }
    for (const n of this.formulaNodes()) this.nodeType(n);
    this.sortGraph();
    for (const n of this.order) this.compute(n);
  }

  // ---------- model building ----------

  private diag(
    phase: Diagnostic['phase'],
    code: string,
    message: string,
    extra: Partial<Diagnostic> = {},
    severity: Diagnostic['severity'] = 'error',
  ): void {
    this.diagnostics.push({ severity, phase, code, message, ...extra });
  }

  private isUnsolvableType(type: string | undefined): boolean {
    if (!type) return false;
    const base = type.replace(/\?\s*$/, '').trim();
    return base === 'string' || base === 'date' || base === 'time' || base === 'datetime';
  }

  private defaultVariableValue(type: string | undefined, opts: Opts, discrete?: Expr[]): Value {
    if (discrete && discrete.length > 0) {
      return coerce(
        type,
        this.safe(() => this.ev(discrete[0]!, {})),
      );
    }
    const base = (type ?? '').replace(/\?\s*$/, '').trim();
    if (base === 'boolean') return false;
    const em = /^enum\((.*)\)$/.exec(base);
    if (em) {
      const first = em[1]!
        .split(',')
        .map((s) => s.trim().replace(/^["']|["']$/g, ''))
        .find((s) => s.length > 0);
      return first ?? null;
    }
    const min = this.bound(opts, 'min');
    const max = this.bound(opts, 'max');
    if (min !== undefined && max !== undefined) {
      const mid = (min + max) / 2;
      return coerce(type, base.startsWith('integer') ? Math.round(mid) : mid);
    }
    if (min !== undefined) return coerce(type, min);
    if (max !== undefined) return coerce(type, max);
    return coerce(type, 0);
  }

  private validateVariableDecl(name: string, type: string | undefined, opts: Opts): void {
    if (this.isUnsolvableType(type)) {
      this.diag('solver', 'DC6001-invalid-variable-type', `Variable "${name}" has unsolvable type "${type ?? ''}"`, {
        node: name,
      });
    }
    const min = this.bound(opts, 'min');
    const max = this.bound(opts, 'max');
    if (min !== undefined && max !== undefined && min > max) {
      this.diag(
        'solver',
        'DC6003-invalid-bounds',
        `Variable "${name}" has invalid bounds: min (${min}) > max (${max})`,
        { node: name },
      );
    }
  }

  private build(decls: Decl[]): void {
    for (const d of decls) {
      switch (d.k) {
        case 'param': {
          const existing = this.params.get(d.name);
          // Modifier form: `input price = 10` followed by `variable price in [10, 100]`
          if (d.variable && existing?.input) {
            existing.variable = true;
            if (d.type && !existing.type) existing.type = d.type;
            if (d.discrete) existing.discrete = d.discrete;
            Object.assign(existing.opts, d.opts);
            if (d.expr) {
              existing.expr = d.expr;
              this.values.set(
                d.name,
                coerce(
                  existing.type,
                  this.safe(() => this.ev(d.expr!, {})),
                ),
              );
            }
            this.variables.push(d.name);
            this.validateVariableDecl(d.name, existing.type, existing.opts);
            break;
          }
          if (this.params.has(d.name) || this.sheets.has(d.name)) {
            this.diag('resolve', 'DC2002-duplicate', `"${d.name}" is defined more than once`);
            break;
          }
          const pm: ParamModel = {
            name: d.name,
            input: d.input,
            variable: d.variable === true,
            ...(d.type ? { type: d.type } : {}),
            ...(d.expr ? { expr: d.expr } : {}),
            ...(d.discrete ? { discrete: d.discrete } : {}),
            opts: d.opts,
          };
          this.params.set(d.name, pm);
          if (d.variable) {
            this.variables.push(d.name);
            this.validateVariableDecl(d.name, d.type, d.opts);
          }
          if (d.input) {
            const init = d.expr
              ? coerce(
                  d.type,
                  this.safe(() => this.ev(d.expr!, {})),
                )
              : this.defaultVariableValue(d.type, d.opts, d.discrete);
            this.values.set(d.name, init);
          }
          break;
        }
        case 'sheet': {
          if (this.params.has(d.name) || this.sheets.has(d.name)) {
            this.diag('resolve', 'DC2002-duplicate', `"${d.name}" is defined more than once`);
            break;
          }
          const sh: SheetModel = {
            name: d.name,
            columns: new Map(),
            constraints: [],
            rows: [],
            ids: new Set(),
            data: new Map(),
            overrides: new Map(),
            nextId: 1,
          };
          for (const c of d.columns) {
            if (sh.columns.has(c.name)) {
              this.diag('resolve', 'DC2002-duplicate', `Column ${d.name}.${c.name} is defined more than once`);
              continue;
            }
            const refMatch = c.type ? /^ref\s+([A-Za-z_]\w*)\s*\??$/.exec(c.type) : null;
            const col: ColumnModel = {
              name: c.name,
              stored: c.stored,
              key: c.key,
              variable: c.variable === true,
              overridable: c.opts.overridable === true,
              opts: c.opts,
              ...(c.type ? { type: c.type } : {}),
              ...(refMatch ? { refTarget: refMatch[1]! } : {}),
              ...(c.stored ? (c.expr ? { default: c.expr } : {}) : { expr: c.expr! }),
              ...(c.discrete ? { discrete: c.discrete } : {}),
            };
            sh.columns.set(c.name, col);
            sh.data.set(c.name, new Map());
            sh.overrides.set(c.name, new Map());
            if (c.key) sh.keyCol = c.name;
            if (c.variable) {
              this.variables.push(`${d.name}.${c.name}`);
              this.validateVariableDecl(`${d.name}.${c.name}`, c.type, c.opts);
            }
          }
          for (const sc of d.constraints ?? []) {
            const node = `#constraint:${this.constraintList.length}`;
            const entry: SheetConstraintModel = { node, sheet: d.name, src: sc.src, expr: sc.expr };
            sh.constraints.push(entry);
            this.constraintList.push({ node, sheet: d.name, src: `${d.name}: ${sc.src}`, expr: sc.expr });
          }
          if (d.orderedBy) {
            if (sh.columns.get(d.orderedBy)?.stored) sh.orderedBy = d.orderedBy;
            else
              this.diag(
                'resolve',
                'DC2013-order-key',
                `Sheet ${d.name} is ordered by "${d.orderedBy}", which must be a stored column`,
              );
          }
          this.sheets.set(d.name, sh);
          break;
        }
        case 'constraint': {
          const node = `#constraint:${this.constraintList.length}`;
          this.constraintList.push({ node, src: d.src, expr: d.expr });
          break;
        }
        case 'view':
          this.views.push(d.src);
          break;
        case 'goal': {
          this.goals.push(d.src);
          if (this.goalModel !== undefined) {
            this.diag('solver', 'DC6002-multiple-goals', 'Workbook may declare at most one goal');
            break;
          }
          this.goalModel = {
            kind: d.kind,
            ...(d.expr ? { expr: d.expr } : {}),
            ...(d.target ? { target: d.target } : {}),
            src: d.src,
          };
          break;
        }
      }
    }
    for (const sh of this.sheets.values()) {
      for (const col of sh.columns.values()) {
        if (col.refTarget && !this.sheets.has(col.refTarget)) {
          this.diag(
            'resolve',
            'DC2004-unknown-sheet',
            `${sh.name}.${col.name} references unknown sheet "${col.refTarget}"`,
            {},
            'error',
          );
        }
      }
    }
  }

  private formulaNodes(): string[] {
    const out: string[] = [];
    for (const p of this.params.values()) if (!p.input) out.push(p.name);
    for (const sh of this.sheets.values())
      for (const c of sh.columns.values()) if (!c.stored) out.push(`${sh.name}.${c.name}`);
    for (const c of this.constraintList) out.push(c.node);
    if (this.goalModel?.expr) out.push('#goal');
    if (this.goalModel?.target) out.push('#goal:target');
    return out;
  }

  private formulaInfo(node: string): FormulaInfo | undefined {
    if (node === '#goal') return this.goalModel?.expr ? { expr: this.goalModel.expr } : undefined;
    if (node === '#goal:target') return this.goalModel?.target ? { expr: this.goalModel.target } : undefined;
    if (node.startsWith('#constraint:')) {
      const c = this.constraintList.find((x) => x.node === node);
      if (!c) return undefined;
      return c.sheet !== undefined ? { expr: c.expr, sheet: c.sheet } : { expr: c.expr };
    }
    const dot = node.indexOf('.');
    if (dot < 0) {
      const p = this.params.get(node);
      return p && !p.input && p.expr ? { expr: p.expr } : undefined;
    }
    const sheet = node.slice(0, dot);
    const col = this.sheets.get(sheet)?.columns.get(node.slice(dot + 1));
    return col && !col.stored && col.expr ? { expr: col.expr, sheet } : undefined;
  }

  private hasCol(sheet: string, name: string): boolean {
    return this.sheets.get(sheet)?.columns.has(name) ?? false;
  }

  // ---------- static analysis ----------

  private range(pos: number | undefined, len = 1): SourceRange | undefined {
    if (pos === undefined) return undefined;
    const before = this.source.slice(0, pos);
    const line = before.split('\n').length;
    return { start: pos, end: pos + len, line, col: pos - before.lastIndexOf('\n') };
  }

  private rerr(message: string, code: string, pos?: number, suggestions?: string[]): DcError {
    const range = this.range(pos);
    return new DcError({
      severity: 'error',
      phase: 'resolve',
      code,
      message,
      ...(range ? { range } : {}),
      ...(suggestions?.length ? { suggestions } : {}),
    });
  }

  private nodeType(node: string): ST {
    const memo = this.types.get(node);
    if (memo) return memo;
    if (this.analyzing.has(node)) return S;
    const info = this.formulaInfo(node);
    if (!info) {
      const dot = node.indexOf('.');
      if (dot > 0) {
        const col = this.sheets.get(node.slice(0, dot))?.columns.get(node.slice(dot + 1));
        if (col?.refTarget && this.sheets.has(col.refTarget)) return { k: 'row', sheet: col.refTarget };
      }
      return S;
    }
    this.analyzing.add(node);
    const deps = new Set<string>();
    let st: ST = S;
    try {
      st = this.infer(info.expr, {
        ...(info.sheet !== undefined ? { sheet: info.sheet } : {}),
        node,
        locals: new Map(),
        deps,
      });
    } catch (e) {
      if (!(e instanceof DcError)) throw e;
      this.diagnostics.push({ ...e.diagnostic, node });
      this.broken.set(node, err('TypeMismatch', `Authoring error: ${e.diagnostic.message}`));
    }
    if (info.sheet !== undefined) deps.add(`${info.sheet}#rows`);
    this.deps.set(node, deps);
    this.analyzing.delete(node);
    this.types.set(node, st);
    return st;
  }

  private infer(e: Expr, c: Ctx): ST {
    switch (e.t) {
      case 'num':
      case 'str':
      case 'bool':
      case 'null':
        return S;
      case 'id':
        return this.inferId(e.name, e.pos, c);
      case 'this':
        if (c.sheet === undefined) throw this.rerr('"this" is only valid in a row formula', 'DC2010-this');
        return { k: 'row', sheet: c.sheet };
      case 'it':
        if (c.cand === undefined) throw this.rerr('"it" is only valid inside a filter', 'DC2011-it');
        return { k: 'row', sheet: c.cand };
      case 'un':
        this.infer(e.e, c);
        return S;
      case 'bin': {
        const l = this.infer(e.l, c);
        this.infer(e.r, c);
        return e.op === '??' ? l : S;
      }
      case 'cond': {
        this.infer(e.c, c);
        const a = this.infer(e.a, c);
        this.infer(e.b, c);
        return a;
      }
      case 'mem': {
        const o = this.infer(e.o, c);
        if (o.k === 's') return S;
        const sh = this.sheets.get(o.sheet)!;
        if (!sh.columns.has(e.name))
          throw this.rerr(
            `${o.sheet} has no column "${e.name}"`,
            'DC2003-unknown-column',
            undefined,
            suggest(e.name, sh.columns.keys()),
          );
        const target = `${o.sheet}.${e.name}`;
        // Reading one's own column through another row (prev, next, a self-ref, a reverse relation)
        // is a schema-level self-edge that is acyclic unless the data loops (§8.3).
        if (target === c.node && e.o.t !== 'this' && e.o.t !== 'it') this.selfRefs.add(target);
        else c.deps.add(target);
        c.deps.add(`${o.sheet}#rows`);
        const t = this.nodeType(`${o.sheet}.${e.name}`);
        if (o.k === 'rows') return t.k === 'row' ? { k: 'rows', sheet: t.sheet } : S;
        return t;
      }
      case 'filter': {
        const o = this.infer(e.o, c);
        if (o.k !== 'rows') throw this.rerr('Filter brackets need a sheet or a collection of rows', 'DC2020-filter');
        this.infer(e.pred, { ...c, cand: o.sheet });
        return o;
      }
      case 'call':
        return this.inferCall(e, c);
      case 'lambda':
        throw this.rerr('A lambda can only be passed to .where() or .map()', 'DC2021-lambda');
      case 'arr':
        for (const x of e.items) this.infer(x, c);
        return S;
      case 'obj':
        for (const [, v] of e.entries) this.infer(v, c);
        return S;
    }
  }

  private inferId(n: string, pos: number, c: Ctx): ST {
    const local = c.locals.get(n);
    if (local) return local;
    const inCand = c.cand !== undefined && this.hasCol(c.cand, n);
    const inRow = c.sheet !== undefined && this.hasCol(c.sheet, n);
    if (inCand && inRow) {
      throw this.rerr(
        `"${n}" is a column of both ${c.cand} (candidate row) and ${c.sheet} (this row); write it.${n} or this.${n}`,
        'DC2041-ambiguous-name',
        pos,
        [`it.${n}`, `this.${n}`],
      );
    }
    const colRef = (sheet: string): ST => {
      c.deps.add(`${sheet}.${n}`);
      return this.nodeType(`${sheet}.${n}`);
    };
    if (inCand) return colRef(c.cand!);
    if (inRow) return colRef(c.sheet!);
    if ((n === 'prev' || n === 'next') && c.sheet !== undefined) {
      if (!this.sheets.get(c.sheet)!.orderedBy)
        throw this.rerr(`"${n}" needs a sheet declared "ordered by"`, 'DC2012-prev', pos);
      c.deps.add(`${c.sheet}#rows`);
      return { k: 'row', sheet: c.sheet };
    }
    if (this.params.has(n)) {
      c.deps.add(n);
      return this.params.get(n)!.input ? S : this.nodeType(n);
    }
    if (this.sheets.has(n)) {
      c.deps.add(`${n}#rows`);
      return { k: 'rows', sheet: n };
    }
    if (FUNCTIONS.has(n.toUpperCase()))
      throw this.rerr(`"${n}" is a function; call it as ${n}(...)`, 'DC2005-function-as-value', pos);
    const scope = [
      ...this.params.keys(),
      ...this.sheets.keys(),
      ...(c.sheet ? this.sheets.get(c.sheet)!.columns.keys() : []),
      ...(c.cand ? this.sheets.get(c.cand)!.columns.keys() : []),
    ];
    throw this.rerr(`Unknown name "${n}"`, 'DC2001-unknown-name', pos, suggest(n, scope));
  }

  private inferCall(e: CallExpr, c: Ctx): ST {
    const callee = e.callee;
    if (callee.t === 'mem' && (callee.name === 'where' || callee.name === 'map')) {
      const o = this.infer(callee.o, c);
      const lam = e.args[0];
      if (lam?.t !== 'lambda' || e.args.length !== 1)
        throw this.rerr(`.${callee.name}() expects one lambda, e.g. x => x.price > 10`, 'DC2022-method');
      const el: ST = o.k === 'rows' ? { k: 'row', sheet: o.sheet } : S;
      const body = this.infer(lam.body, { ...c, locals: new Map(c.locals).set(lam.param, el) });
      if (callee.name === 'where') return o;
      return body.k === 'row' ? { k: 'rows', sheet: body.sheet } : S;
    }
    if (callee.t !== 'id') throw this.rerr('Only named functions can be called', 'DC2023-call');
    const fn = callee.name.toUpperCase();
    if (!FUNCTIONS.has(fn))
      throw this.rerr(
        `Unknown function "${callee.name}"`,
        'DC2006-unknown-function',
        callee.pos,
        suggest(callee.name, FUNCTIONS),
      );
    if (fn === 'ALL' || fn === 'ANY') {
      if (e.args.length !== 2) throw this.rerr(`${fn} needs a collection and a predicate`, 'DC2022-method');
      const coll = this.infer(e.args[0]!, c);
      const pred = e.args[1]!;
      if (pred.t === 'lambda') {
        const el: ST = coll.k === 'rows' ? { k: 'row', sheet: coll.sheet } : S;
        this.infer(pred.body, { ...c, locals: new Map(c.locals).set(pred.param, el) });
      } else {
        this.infer(pred, coll.k === 'rows' ? { ...c, cand: coll.sheet } : c);
      }
      return S;
    }
    if (fn === 'NO_OVERLAP' || fn === 'CUMULATIVE') {
      const expected = fn === 'NO_OVERLAP' ? 3 : 5;
      if (e.args.length !== expected) throw this.rerr(`${fn} expects ${expected} arguments`, 'DC2022-method');
      const coll = this.infer(e.args[0]!, c);
      const rowArgCount = fn === 'NO_OVERLAP' ? 2 : 3;
      for (let i = 1; i <= rowArgCount; i++) {
        const arg = e.args[i]!;
        if (arg.t === 'lambda') {
          const el: ST = coll.k === 'rows' ? { k: 'row', sheet: coll.sheet } : S;
          this.infer(arg.body, { ...c, locals: new Map(c.locals).set(arg.param, el) });
        } else {
          this.infer(arg, coll.k === 'rows' ? { ...c, cand: coll.sheet } : c);
        }
      }
      if (fn === 'CUMULATIVE') this.infer(e.args[4]!, c);
      return S;
    }
    const args = e.args.map((a) => this.infer(a, c));
    for (const [k, v] of Object.entries(e.named)) {
      if (!((fn === 'SORT' || fn === 'TOP') && (k === 'by' || k === 'desc')))
        throw this.rerr(`${fn} has no named argument "${k}"`, 'DC2024-named-arg');
      const a0 = args[0];
      this.infer(v, a0?.k === 'rows' && k === 'by' ? { ...c, cand: a0.sheet } : c);
    }
    switch (fn) {
      case 'SORT':
      case 'TOP':
      case 'UNIQUE':
        return args[0] ?? S;
      case 'FIRST':
      case 'ONE':
      case 'LOOKUP': {
        const a0 = args[0];
        return a0?.k === 'rows' ? { k: 'row', sheet: a0.sheet } : S;
      }
      case 'IF':
        return args[1] ?? S;
      default:
        return S;
    }
  }

  private sortGraph(): void {
    const state = new Map<string, number>();
    const path: string[] = [];
    const reported = new Set<string>();
    const visit = (n: string): void => {
      state.set(n, 1);
      path.push(n);
      for (const d of this.deps.get(n) ?? []) {
        if (!this.formulaInfo(d)) continue;
        const s = state.get(d) ?? 0;
        if (s === 1) {
          const cyc = [...path.slice(path.indexOf(d)), d];
          const msg = `Cycle: ${cyc.join(' → ')}`;
          const key = [...new Set(cyc)].sort().join('|');
          if (!reported.has(key)) {
            reported.add(key);
            this.diag('graph', 'DC3001-cycle', msg, { cycle: cyc, node: d });
          }
          for (const x of cyc) this.broken.set(x, err('CycleDetected', msg));
        } else if (s === 0) visit(d);
      }
      path.pop();
      state.set(n, 2);
      this.order.push(n);
    };
    for (const n of this.formulaNodes()) if (!state.has(n)) visit(n);
    for (const [n, ds] of this.deps) {
      for (const d of ds) {
        let set = this.rdeps.get(d);
        if (!set) {
          set = new Set();
          this.rdeps.set(d, set);
        }
        set.add(n);
      }
    }
  }

  // ---------- evaluation ----------

  private safe(f: () => Value): Value {
    this.gas = this.limits.gasPerEvaluation;
    try {
      return f();
    } catch (x) {
      if (x instanceof LimitHit) return err('LimitExceeded', 'Evaluation step budget exhausted');
      if (x instanceof RangeError) return err('LimitExceeded', 'Expression too deeply nested');
      throw x;
    }
  }

  private compute(n: string): boolean {
    const info = this.formulaInfo(n)!;
    const broken = this.broken.get(n);
    if (info.sheet !== undefined) {
      const sh = this.sheets.get(info.sheet)!;
      if (n.startsWith('#constraint:')) {
        const ids = this.orderedRows(sh);
        let allTrue: Value = true;
        for (const id of ids) {
          const v = broken ?? this.safe(() => this.ev(info.expr, { sheet: sh.name, row: id }));
          if (isError(v)) {
            allTrue = v;
            break;
          }
          if (v !== true) {
            allTrue = false;
            break;
          }
        }
        const prev = this.values.get(n);
        this.values.set(n, allTrue);
        return prev === undefined || !deepEqual(prev, allTrue);
      }
      const col = n.slice(info.sheet.length + 1);
      const ids = this.orderedRows(sh);
      let next = new Map<string, Value>();
      if (!broken && this.selfRefs.has(n)) {
        const saved = this.active;
        const act: ActiveColumn = { sheet: sh.name, col, expr: info.expr, vals: new Map(), busy: [] };
        this.active = act;
        try {
          for (const id of ids) {
            if (act.vals.has(id)) continue;
            this.gas = this.limits.gasPerEvaluation;
            this.activeCell(id);
          }
        } finally {
          this.active = saved;
        }
        next = act.vals;
      } else {
        for (const id of ids) next.set(id, broken ?? this.safe(() => this.ev(info.expr, { sheet: sh.name, row: id })));
      }
      const prev = sh.data.get(col);
      sh.data.set(col, next);
      return !mapEqual(prev, next);
    }
    const v = broken ?? this.safe(() => this.ev(info.expr, {}));
    const prev = this.values.get(n);
    this.values.set(n, v);
    return prev === undefined || !deepEqual(prev, v);
  }

  private cell(sheet: string, id: string, c: string): Value {
    const sh = this.sheets.get(sheet)!;
    if (!sh.ids.has(id)) return err('NotFound', `${sheet} row "${id}" not found`);
    const ov = sh.overrides.get(c)?.get(id);
    if (ov !== undefined) return ov;
    if (this.active?.sheet === sheet && this.active.col === c) return this.activeCell(id);
    const v = sh.data.get(c)?.get(id);
    if (v === undefined) return null;
    const col = sh.columns.get(c)!;
    if (col.refTarget && typeof v === 'string') {
      const t = this.sheets.get(col.refTarget);
      if (!t?.ids.has(v)) return err('NotFound', `${col.refTarget} "${v}" not found`);
      return ref(col.refTarget, v);
    }
    return v;
  }

  private rowsOf(sheet: string): Value[] {
    return this.orderedRows(this.sheets.get(sheet)!).map((id) => ref(sheet, id));
  }

  /** Memoised per-cell evaluation of a self-referencing column; data loops become CycleDetected (§8.3). */
  private activeCell(id: string): Value {
    const a = this.active!;
    const done = a.vals.get(id);
    if (done !== undefined) return done;
    const at = a.busy.indexOf(id);
    if (at >= 0) {
      const loop = [...a.busy.slice(at), id].map((r) => `${a.sheet}["${r}"].${a.col}`);
      return err('CycleDetected', `Cycle: ${loop.join(' → ')}`);
    }
    a.busy.push(id);
    let v: Value;
    try {
      v = this.ev(a.expr, { sheet: a.sheet, row: id });
    } catch (x) {
      if (x instanceof LimitHit) v = err('LimitExceeded', 'Evaluation step budget exhausted');
      else if (x instanceof RangeError) v = err('LimitExceeded', 'Expression too deeply nested');
      else throw x;
    } finally {
      a.busy.pop();
    }
    a.vals.set(id, v);
    return v;
  }

  /** Row ids in declared order (sort key, then insertion; null keys last), or insertion order (§5.6). */
  private orderedRows(sh: SheetModel): string[] {
    if (!sh.orderedBy) return sh.rows;
    if (!sh.ordCache) {
      const keys = sh.data.get(sh.orderedBy)!;
      const ins = new Map(sh.rows.map((id, i) => [id, i]));
      const keyOf = (id: string): Value => {
        const v = keys.get(id) ?? null;
        return isError(v) ? null : v;
      };
      sh.ordCache = [...sh.rows].sort((a, b) => {
        const x = keyOf(a),
          y = keyOf(b);
        const tie = ins.get(a)! - ins.get(b)!;
        if (x === null || y === null) return (x === null ? 1 : 0) - (y === null ? 1 : 0) || tie;
        return cmp(x, y) || tie;
      });
      sh.ordPos = new Map(sh.ordCache.map((id, i) => [id, i]));
    }
    return sh.ordCache;
  }

  private resetCaches(sh: SheetModel): void {
    sh.ordCache = undefined;
    sh.ordPos = undefined;
    this.indexes.clear();
  }

  private resolvesToSheet(name: string, env: Env): boolean {
    if (env.locals?.has(name)) return false;
    if (env.cand && this.hasCol(env.cand.sheet, name)) return false;
    if (env.sheet !== undefined && this.hasCol(env.sheet, name)) return false;
    return !this.params.has(name) && this.sheets.has(name);
  }

  /** Answer `Sheet[refCol == this]` from a relation index (§8.5). Undefined means "scan instead". */
  private indexedFilter(e: FilterExpr, env: Env): Value[] | undefined {
    if (env.sheet === undefined || env.row === undefined || e.o.t !== 'id' || !this.resolvesToSheet(e.o.name, env))
      return undefined;
    const p = e.pred;
    if (p.t !== 'bin' || p.op !== '==') return undefined;
    const side = p.l.t === 'this' ? p.r : p.r.t === 'this' ? p.l : undefined;
    const name = side ? this.candidateColumn(side, env) : undefined;
    if (name === undefined) return undefined;
    const sheet = e.o.name;
    const col = this.sheets.get(sheet)!.columns.get(name);
    if (!col?.stored || col.refTarget !== env.sheet) return undefined;
    const idx = this.index(sheet, col.name, col.refTarget);
    if (!idx) return undefined;
    return (idx.get(env.row) ?? []).map((id) => ref(sheet, id));
  }
  /** The candidate column named by `col` or `it.col` in an index-eligible predicate (§7.3, §8.5). */
  private candidateColumn(x: Expr, env: Env): string | undefined {
    if (x.t === 'id') return env.locals?.has(x.name) ? undefined : x.name;
    if (x.t === 'mem' && x.o.t === 'it') return x.name;
    return undefined;
  }

  private index(sheet: string, col: string, targetName: string): Map<string, string[]> | undefined {
    const key = `${sheet}.${col}`;
    let ix = this.indexes.get(key);
    if (ix === undefined) {
      const sh = this.sheets.get(sheet)!,
        target = this.sheets.get(targetName);
      const data = sh.data.get(col)!;
      let built: Map<string, string[]> | null = target ? new Map() : null;
      if (built && target) {
        for (const id of this.orderedRows(sh)) {
          const v = data.get(id) ?? null;
          if (v === null) continue;
          // Dangling or invalid refs make the scan produce an error; scan so results stay identical.
          if (typeof v !== 'string' || !target.ids.has(v)) {
            built = null;
            break;
          }
          const b = built.get(v);
          if (b) b.push(id);
          else built.set(v, [id]);
        }
      }
      ix = built;
      this.indexes.set(key, ix);
    }
    return ix ?? undefined;
  }

  private evId(name: string, env: Env): Value {
    if (env.locals?.has(name)) return env.locals.get(name)!;
    if (env.cand && this.hasCol(env.cand.sheet, name)) return this.cell(env.cand.sheet, env.cand.id, name);
    if (env.sheet !== undefined && env.row !== undefined && this.hasCol(env.sheet, name))
      return this.cell(env.sheet, env.row, name);
    if ((name === 'prev' || name === 'next') && env.sheet !== undefined && env.row !== undefined) {
      const sh = this.sheets.get(env.sheet)!;
      if (sh.orderedBy) {
        const ord = this.orderedRows(sh);
        const i = sh.ordPos!.get(env.row);
        if (i === undefined) return null;
        const id = ord[name === 'prev' ? i - 1 : i + 1];
        return id === undefined ? null : ref(sh.name, id);
      }
    }
    if (this.params.has(name)) return this.values.get(name) ?? null;
    if (this.sheets.has(name)) return this.rowsOf(name);
    return err('NotFound', `Unknown name "${name}"`);
  }

  private member(o: Value, name: string): Value {
    if (isError(o)) return o;
    if (o === null) return null;
    if (isRef(o))
      return this.hasCol(o.sheet, name)
        ? this.cell(o.sheet, o.id, name)
        : err('NotFound', `${o.sheet} has no column "${name}"`);
    if (Array.isArray(o)) return (o as Value[]).map((x) => this.member(x, name));
    if (typeof o === 'object') {
      const r = o as ValueRecord;
      return Object.prototype.hasOwnProperty.call(r, name) ? r[name]! : null;
    }
    return tm(`Cannot read "${name}" of ${typeof o}`);
  }

  private ev(e: Expr, env: Env): Value {
    if (--this.gas < 0) throw new LimitHit();
    switch (e.t) {
      case 'num':
      case 'str':
      case 'bool':
        return e.v;
      case 'null':
        return null;
      case 'id':
        return this.evId(e.name, env);
      case 'this':
        return env.sheet !== undefined && env.row !== undefined ? ref(env.sheet, env.row) : tm('"this" outside a row');
      case 'it':
        return env.cand ?? tm('"it" outside a filter');
      case 'un': {
        const v = this.ev(e.e, env);
        if (isError(v) || v === null) return v;
        if (e.op === '!') return typeof v === 'boolean' ? !v : tm('"!" needs a boolean');
        return typeof v === 'number' ? -v : tm('"-" needs a number');
      }
      case 'bin':
        return this.evBin(e.op, e.l, e.r, env);
      case 'cond': {
        const c = this.ev(e.c, env);
        if (isError(c) || c === null) return c;
        if (typeof c !== 'boolean') return tm('Condition must be boolean');
        return this.ev(c ? e.a : e.b, env);
      }
      case 'mem':
        return this.member(this.ev(e.o, env), e.name);
      case 'filter': {
        const hit = this.indexedFilter(e, env);
        if (hit) return hit;
        const o = this.ev(e.o, env);
        if (isError(o)) return o;
        if (!Array.isArray(o)) return tm('Cannot filter a non-collection');
        const out: Value[] = [];
        for (const el of o as Value[]) {
          if (!isRef(el)) return tm('Filter brackets need rows');
          const p = this.ev(e.pred, { ...env, cand: el });
          if (isError(p)) return p;
          if (p === true) out.push(el);
        }
        return out;
      }
      case 'call':
        return this.evCall(e, env);
      case 'arr':
        return e.items.map((x) => this.ev(x, env));
      case 'obj': {
        const r = Object.create(null) as Record<string, Value>;
        for (const [k, v] of e.entries) r[k] = this.ev(v, env);
        return r;
      }
      case 'lambda':
        return tm('A lambda is not a value');
    }
  }

  private evBin(op: string, le: Expr, re: Expr, env: Env): Value {
    if (op === '&&' || op === '||') {
      const l = this.ev(le, env);
      if (isError(l)) return l;
      if (l !== null && typeof l !== 'boolean') return tm(`"${op}" needs booleans`);
      if (op === '&&' && l === false) return false;
      if (op === '||' && l === true) return true;
      const r = this.ev(re, env);
      if (isError(r)) return r;
      if (r !== null && typeof r !== 'boolean') return tm(`"${op}" needs booleans`);
      return l === null ? (r === (op === '||') ? r : null) : r;
    }
    if (op === '??') {
      return this.ev(le, env) ?? this.ev(re, env);
    }
    const l = this.ev(le, env),
      r = this.ev(re, env);
    if (isError(l)) return l;
    if (isError(r)) return r;
    if (op === '==' || op === '!=') {
      const eq = deepEqual(l, r);
      return op === '==' ? eq : !eq;
    }
    if (l === null || r === null) return null;
    if (op === '<' || op === '<=' || op === '>' || op === '>=') {
      if (!((typeof l === 'number' && typeof r === 'number') || (typeof l === 'string' && typeof r === 'string')))
        return tm(`Cannot compare ${typeof l} with ${typeof r}`);
      return op === '<' ? l < r : op === '<=' ? l <= r : op === '>' ? l > r : l >= r;
    }
    if (op === '+' && typeof l === 'string' && typeof r === 'string') return l + r;
    if (typeof l !== 'number' || typeof r !== 'number')
      return tm(`Cannot apply "${op}" to ${typeof l} and ${typeof r}`);
    switch (op) {
      case '+':
        return l + r;
      case '-':
        return l - r;
      case '*':
        return l * r;
      case '/':
        return r === 0 ? err('DivideByZero', 'Division by zero') : l / r;
      case '%':
        return r === 0 ? err('DivideByZero', 'Modulo by zero') : l % r;
      case '**': {
        const v = l ** r;
        return Number.isFinite(v) ? v : err('LimitExceeded', 'Result of ** is not finite');
      }
    }
    return tm(`Unknown operator ${op}`);
  }

  private evCall(e: CallExpr, env: Env): Value {
    const callee = e.callee;
    if (callee.t === 'mem' && (callee.name === 'where' || callee.name === 'map')) {
      const coll = this.ev(callee.o, env);
      if (isError(coll)) return coll;
      if (!Array.isArray(coll)) return tm(`.${callee.name}() needs a collection`);
      const lam = e.args[0];
      if (lam?.t !== 'lambda') return tm('Expected a lambda');
      const out: Value[] = [];
      for (const el of coll as Value[]) {
        const v = this.ev(lam.body, { ...env, locals: new Map(env.locals ?? []).set(lam.param, el) });
        if (callee.name === 'map') out.push(v);
        else if (isError(v)) return v;
        else if (v === true) out.push(el);
      }
      return out;
    }
    if (callee.t !== 'id') return tm('Not callable');
    const fn = callee.name.toUpperCase();
    const a = e.args;
    switch (fn) {
      case 'IF': {
        if (a.length < 2) return tm('IF needs a condition and a value');
        const c = this.ev(a[0]!, env);
        if (isError(c) || c === null) return c;
        if (typeof c !== 'boolean') return tm('IF condition must be boolean');
        return c ? this.ev(a[1]!, env) : a[2] ? this.ev(a[2], env) : null;
      }
      case 'IFS': {
        for (let i = 0; i + 1 < a.length; i += 2) {
          const c = this.ev(a[i]!, env);
          if (isError(c)) return c;
          if (c === true) return this.ev(a[i + 1]!, env);
        }
        return null;
      }
      case 'AND':
      case 'OR': {
        let sawNull = false;
        for (const x of a) {
          const v = this.ev(x, env);
          if (isError(v)) return v;
          if (v === null) {
            sawNull = true;
            continue;
          }
          if (typeof v !== 'boolean') return tm(`${fn} needs booleans`);
          if (fn === 'AND' && !v) return false;
          if (fn === 'OR' && v) return true;
        }
        return sawNull ? null : fn === 'AND';
      }
      case 'TRY': {
        if (a.length !== 2) return tm('try needs an expression and a fallback');
        const v = this.ev(a[0]!, env);
        return isError(v) ? this.ev(a[1]!, env) : v;
      }
      case 'SWITCH': {
        if (!a[0]) return tm('SWITCH needs a value');
        const x = this.ev(a[0], env);
        if (isError(x)) return x;
        let i = 1;
        for (; i + 1 < a.length; i += 2) if (deepEqual(x, this.ev(a[i]!, env))) return this.ev(a[i + 1]!, env);
        return i < a.length ? this.ev(a[i]!, env) : null;
      }
      case 'SORT':
      case 'TOP': {
        if (!a[0]) return tm(`${fn} needs a collection`);
        const coll = this.ev(a[0], env);
        if (isError(coll)) return coll;
        if (!Array.isArray(coll)) return tm(`${fn} needs a collection`);
        const by = e.named.by;
        const descV = e.named.desc ? this.ev(e.named.desc, env) === true : fn === 'TOP';
        const keyed = (coll as Value[]).map((el, i) => ({
          el,
          i,
          k: by && isRef(el) ? this.ev(by, { ...env, cand: el }) : el,
        }));
        const bad = keyed.find((x) => isError(x.k));
        if (bad) return bad.k;
        keyed.sort((x, y) => {
          if (x.k === null || y.k === null) return (x.k === null ? 1 : 0) - (y.k === null ? 1 : 0) || x.i - y.i;
          const c = cmp(x.k, y.k);
          return (descV ? -c : c) || x.i - y.i;
        });
        let out = keyed.map((x) => x.el);
        if (fn === 'TOP') {
          const n = a[1] ? this.ev(a[1], env) : 1;
          if (isError(n)) return n;
          if (typeof n !== 'number') return tm('TOP count must be a number');
          out = out.slice(0, Math.max(0, Math.floor(n)));
        }
        return out;
      }
      case 'ALL':
      case 'ANY': {
        if (a.length !== 2) return tm(`${fn} needs a collection and a predicate`);
        const coll = this.ev(a[0]!, env);
        if (isError(coll)) return coll;
        if (!Array.isArray(coll)) return tm(`${fn} needs a collection`);
        const pred = a[1]!;
        let sawNull = false;
        for (const el of coll as Value[]) {
          let v: Value;
          if (pred.t === 'lambda') {
            v = this.ev(pred.body, { ...env, locals: new Map(env.locals ?? []).set(pred.param, el) });
          } else if (isRef(el)) {
            v = this.ev(pred, { ...env, cand: el });
          } else {
            v = this.ev(pred, env);
          }
          if (isError(v)) return v;
          if (v === null) {
            sawNull = true;
            continue;
          }
          if (typeof v !== 'boolean') return tm(`${fn} predicate must evaluate to boolean`);
          if (fn === 'ALL' && !v) return false;
          if (fn === 'ANY' && v) return true;
        }
        return sawNull ? null : fn === 'ALL';
      }
      case 'NO_OVERLAP':
      case 'CUMULATIVE': {
        const expected = fn === 'NO_OVERLAP' ? 3 : 5;
        if (a.length !== expected) return tm(`${fn} expects ${expected} arguments`);
        const coll = this.ev(a[0]!, env);
        if (isError(coll)) return coll;
        if (!Array.isArray(coll)) return tm(`${fn} needs a collection`);
        const evalRowArg = (arg: Expr, el: Value): Value => {
          if (arg.t === 'lambda') {
            return this.ev(arg.body, { ...env, locals: new Map(env.locals ?? []).set(arg.param, el) });
          }
          return isRef(el) ? this.ev(arg, { ...env, cand: el }) : this.ev(arg, env);
        };
        const intervals: { s: number; d: number; q: number }[] = [];
        for (const el of coll as Value[]) {
          const sv = evalRowArg(a[1]!, el);
          const dv = evalRowArg(a[2]!, el);
          if (isError(sv)) return sv;
          if (isError(dv)) return dv;
          if (sv === null || dv === null) continue;
          if (typeof sv !== 'number' || typeof dv !== 'number') return tm(`${fn} start and duration must be numbers`);
          let q = 1;
          if (fn === 'CUMULATIVE') {
            const qv = evalRowArg(a[3]!, el);
            if (isError(qv)) return qv;
            if (qv === null) continue;
            if (typeof qv !== 'number') return tm('CUMULATIVE demand must be a number');
            q = qv;
          }
          if (dv > 0) intervals.push({ s: sv, d: dv, q });
        }
        if (fn === 'NO_OVERLAP') {
          for (let i = 0; i < intervals.length; i++) {
            const ai = intervals[i]!;
            for (let j = i + 1; j < intervals.length; j++) {
              const aj = intervals[j]!;
              if (ai.s < aj.s + aj.d && aj.s < ai.s + ai.d) return false;
            }
          }
          return true;
        }
        const capV = this.ev(a[4]!, env);
        if (isError(capV)) return capV;
        if (typeof capV !== 'number') return tm('CUMULATIVE capacity must be a number');
        for (const iv of intervals) {
          const t = iv.s;
          let load = 0;
          for (const other of intervals) {
            if (other.s <= t && t < other.s + other.d) load += other.q;
          }
          if (load > capV + 1e-9) return false;
        }
        return true;
      }
      case 'LOOKUP': {
        if (a.length !== 2) return tm('LOOKUP needs a sheet and a key');
        const coll = this.ev(a[0]!, env),
          key = this.ev(a[1]!, env);
        if (isError(coll)) return coll;
        if (isError(key)) return key;
        if (!Array.isArray(coll)) return tm('LOOKUP needs a sheet');
        const k = textOf(key);
        const hit = (coll as Value[]).find((x) => isRef(x) && x.id === k);
        return hit ?? err('NotFound', `No row with key "${k}"`);
      }
    }
    const impl = STDLIB[fn];
    if (!impl) return err('NotFound', `Unknown function "${callee.name}"`);
    return impl(a.map((x) => this.ev(x, env)));
  }

  // ---------- rows ----------

  private insertRow(sh: SheetModel, row: Record<string, unknown>): string {
    if (sh.rows.length >= this.limits.maxRows) throw new Error(`Sheet ${sh.name} exceeds maxRows`);
    for (const k of Object.keys(row)) {
      const col = sh.columns.get(k);
      if (k !== '_id' && !col) throw new Error(`Unknown column "${k}"`);
      if (col && !col.stored) throw new Error(`"${k}" is computed and cannot be stored`);
    }
    let id: string;
    if (sh.keyCol) {
      const k = row[sh.keyCol];
      if (k === undefined || k === null || k === '') throw new Error(`Row needs key "${sh.keyCol}"`);
      id = textOf(k);
    } else {
      const given = row._id;
      if (typeof given === 'string') {
        id = given;
        const m = /^#(\d+)$/.exec(given);
        if (m) sh.nextId = Math.max(sh.nextId, Number(m[1]) + 1);
      } else id = `#${sh.nextId++}`;
    }
    if (sh.ids.has(id)) throw new Error(`Duplicate row id "${id}"`);
    sh.ids.add(id);
    sh.rows.push(id);
    this.resetCaches(sh);
    for (const col of sh.columns.values()) {
      if (!col.stored) continue;
      let v: unknown = row[col.name];
      if (v === undefined && col.default) {
        const d = col.default;
        v = this.safe(() => this.ev(d, {}));
      }
      sh.data.get(col.name)!.set(id, col.key ? id : coerce(col.type, v));
    }
    return id;
  }

  private markRows(sh: SheetModel): void {
    this.pending.add(`${sh.name}#rows`);
    for (const c of sh.columns.values()) if (c.stored) this.pending.add(`${sh.name}.${c.name}`);
  }

  private sheetOrThrow(name: string): SheetModel {
    const sh = this.sheets.get(name);
    if (!sh) throw new Error(`Unknown sheet "${name}"`);
    return sh;
  }

  // ---------- recalculation ----------

  private flush(): void {
    if (this.batchDepth > 0 || (this.pending.size === 0 && this.forced.size === 0)) return;
    const sources = new Set(this.pending),
      forced = new Set(this.forced);
    this.pending.clear();
    this.forced.clear();
    const changed = new Set<string>(sources);
    const dirty = new Set<string>(forced);
    for (const s of sources) for (const d of this.rdeps.get(s) ?? []) dirty.add(d);
    for (const n of this.order) {
      if (!dirty.has(n)) continue;
      const ch = this.compute(n);
      if (ch || forced.has(n)) {
        changed.add(n);
        for (const d of this.rdeps.get(n) ?? []) dirty.add(d);
      }
    }
    const cs: ChangeSet = { changed };
    for (const l of [...this.listeners]) l(cs);
  }

  // ---------- public API ----------

  get(path: string): Value {
    const p = parsePath(path);
    if (p.key === undefined && p.col === undefined) {
      if (this.params.has(p.name)) return this.values.get(p.name) ?? null;
      if (this.sheets.has(p.name)) return this.rowsOf(p.name);
      throw new Error(`Unknown path "${path}"`);
    }
    const sh = this.sheetOrThrow(p.name);
    if (p.col !== undefined && !sh.columns.has(p.col)) throw new Error(`${sh.name} has no column "${p.col}"`);
    if (p.key === undefined) return this.orderedRows(sh).map((id) => this.cell(sh.name, id, p.col!));
    if (p.col === undefined)
      return sh.ids.has(p.key) ? ref(sh.name, p.key) : err('NotFound', `${sh.name} row "${p.key}" not found`);
    return this.cell(sh.name, p.key, p.col);
  }

  set(path: string, value: unknown): void {
    const p = parsePath(path);
    if (p.key === undefined && p.col === undefined) {
      const param = this.params.get(p.name);
      if (!param) throw new Error(`Unknown input "${p.name}"`);
      if (!param.input) throw new Error(`"${p.name}" is a formula and cannot be set`);
      this.values.set(p.name, coerce(param.type, value));
      this.pending.add(p.name);
      this.flush();
      return;
    }
    if (p.key === undefined || p.col === undefined)
      throw new Error(`Path "${path}" must name a cell, e.g. Sheet["key"].column`);
    const sh = this.sheetOrThrow(p.name);
    const col = sh.columns.get(p.col);
    if (!col) throw new Error(`${sh.name} has no column "${p.col}"`);
    if (!sh.ids.has(p.key)) throw new Error(`${sh.name} has no row "${p.key}"`);
    if (col.stored) {
      if (col.key) throw new Error('Key columns are immutable');
      sh.data.get(col.name)!.set(p.key, coerce(col.type, value));
      this.pending.add(`${sh.name}.${col.name}`);
      if (col.refTarget) this.indexes.clear();
      if (sh.orderedBy === col.name) {
        this.resetCaches(sh);
        this.pending.add(`${sh.name}#rows`);
      }
    } else if (col.overridable) {
      const ov = sh.overrides.get(col.name)!;
      if (value === null || value === undefined) ov.delete(p.key);
      else ov.set(p.key, coerce(col.type, value));
      this.forced.add(`${sh.name}.${col.name}`);
    } else {
      throw new Error(`${sh.name}.${col.name} is computed; mark it { overridable } to allow per-row overrides`);
    }
    this.flush();
  }

  /** The formula value of an overridable cell, ignoring any override (§5.8). */
  formulaValue(path: string): Value {
    const p = parsePath(path);
    const sh = this.sheetOrThrow(p.name);
    return sh.data.get(p.col ?? '')?.get(p.key ?? '') ?? null;
  }

  isOverridden(path: string): boolean {
    const p = parsePath(path);
    return (
      this.sheets
        .get(p.name)
        ?.overrides.get(p.col ?? '')
        ?.has(p.key ?? '') ?? false
    );
  }

  addRow(sheet: string, row: Record<string, unknown>): string {
    const sh = this.sheetOrThrow(sheet);
    const id = this.insertRow(sh, row);
    this.markRows(sh);
    this.flush();
    return id;
  }

  removeRow(sheet: string, id: string): void {
    const sh = this.sheetOrThrow(sheet);
    if (!sh.ids.has(id)) throw new Error(`${sheet} has no row "${id}"`);
    sh.ids.delete(id);
    sh.rows.splice(sh.rows.indexOf(id), 1);
    for (const m of sh.data.values()) m.delete(id);
    for (const m of sh.overrides.values()) m.delete(id);
    this.resetCaches(sh);
    this.markRows(sh);
    this.flush();
  }

  batch<T>(fn: () => T): T {
    this.batchDepth++;
    try {
      return fn();
    } finally {
      this.batchDepth--;
      this.flush();
    }
  }

  on(_event: 'change', cb: (c: ChangeSet) => void): Unsubscribe {
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
    };
  }

  constraints(): { source: string; value: Value; ok: boolean }[] {
    return this.constraintList.map((c) => {
      const value = this.values.get(c.node) ?? null;
      return { source: c.src, value, ok: value === true };
    });
  }

  inspect(): Record<string, unknown> {
    return {
      params: Object.fromEntries([...this.params.keys()].map((k) => [k, this.values.get(k) ?? null])),
      sheets: Object.fromEntries(
        [...this.sheets.values()].map((sh) => [
          sh.name,
          this.orderedRows(sh).map((id) => ({
            _id: id,
            ...Object.fromEntries([...sh.columns.keys()].map((c) => [c, this.cell(sh.name, id, c)])),
          })),
        ]),
      ),
      graph: Object.fromEntries([...this.deps].map(([k, v]) => [k, [...v]])),
      order: [...this.order],
      constraints: this.constraints(),
    };
  }
  /** Canonical text syntax, with current input values as their defaults (§11.1). Rows live in toJSON(). */
  toSource(): string {
    const seenParams = new Set<string>();
    const normalized: Decl[] = [];
    for (const d of this.decls) {
      if (d.k === 'param') {
        if (seenParams.has(d.name)) continue;
        seenParams.add(d.name);
        const pm = this.params.get(d.name);
        if (pm) {
          normalized.push({
            k: 'param',
            name: pm.name,
            input: pm.input,
            ...(pm.variable ? { variable: true } : {}),
            ...(pm.type ? { type: pm.type } : {}),
            ...(pm.expr ? { expr: pm.expr } : {}),
            src: d.src,
            ...(pm.discrete ? { discrete: pm.discrete } : {}),
            opts: pm.opts,
          });
          continue;
        }
      }
      normalized.push(d);
    }
    return printSource(normalized, (n) =>
      this.params.get(n)?.input ? valueLiteral(this.values.get(n) ?? null) : undefined,
    );
  }
  /** Canonical JSON (§11.2): schema as canonical source text, stored values, overrides and raw draft text. */
  toJSON(): CanonicalJson {
    const params: Record<string, CanonicalParam> = {};
    const sheets: Record<string, CanonicalSheet> = {};
    const constraints: string[] = [],
      views: string[] = [];
    let goal: CanonicalGoal | undefined;
    for (const d of this.decls) {
      switch (d.k) {
        case 'param': {
          if (Object.hasOwn(params, d.name)) break;
          const pm = this.params.get(d.name);
          const isInput = pm?.input === true;
          const isVar = pm?.variable === true;
          const formula = isInput
            ? valueLiteral(this.values.get(d.name) ?? null)
            : pm?.expr
              ? formatExpr(pm.expr)
              : 'null';
          params[d.name] = {
            ...(isInput && !isVar ? { input: true as const } : {}),
            ...(isVar ? { variable: true as const } : {}),
            ...(pm?.type ? { type: pm.type } : {}),
            formula,
            ...(pm?.discrete?.length ? { discrete: pm.discrete.map(formatExpr) } : {}),
            ...optsJson(pm?.opts ?? d.opts),
          };
          break;
        }
        case 'sheet': {
          const sh = this.sheets.get(d.name);
          if (!sh || Object.hasOwn(sheets, d.name)) break;
          const columns: Record<string, CanonicalColumn> = {};
          for (const c of d.columns) {
            if (Object.hasOwn(columns, c.name)) continue;
            columns[c.name] = {
              ...(c.type ? { type: c.type } : {}),
              ...(c.key ? { key: true as const } : {}),
              ...(c.variable ? { variable: true as const } : {}),
              ...(c.expr ? (c.stored ? { default: formatExpr(c.expr) } : { formula: formatExpr(c.expr) }) : {}),
              ...(c.discrete?.length ? { discrete: c.discrete.map(formatExpr) } : {}),
              ...optsJson(c.opts),
            };
          }
          const rows = sh.rows.map((id) => {
            const r: Record<string, unknown> = {};
            if (!sh.keyCol) r._id = id;
            for (const col of sh.columns.values())
              if (col.stored) r[col.name] = jsonValue(sh.data.get(col.name)!.get(id) ?? null);
            return r;
          });
          const overrides: Record<string, Record<string, unknown>> = {};
          for (const [col, m] of sh.overrides) {
            for (const [id, v] of m) (overrides[id] ??= {})[col] = jsonValue(v);
          }
          const shConstraints = sh.constraints.map((sc) => formatExpr(sc.expr));
          sheets[d.name] = {
            ...(sh.orderedBy ? { orderedBy: sh.orderedBy } : {}),
            columns,
            ...(shConstraints.length ? { constraints: shConstraints } : {}),
            rows,
            ...(Object.keys(overrides).length ? { overrides } : {}),
          };
          break;
        }
        case 'constraint':
          constraints.push(formatExpr(d.expr));
          break;
        case 'view':
          views.push(d.src);
          break;
        case 'goal': {
          goal ??= {
            kind: d.kind,
            ...(d.expr ? { expr: formatExpr(d.expr) } : {}),
            ...(d.target ? { target: formatExpr(d.target) } : {}),
          };
          break;
        }
      }
    }
    return {
      datacalc: '1.0',
      params,
      sheets,
      constraints,
      views,
      ...(goal ? { goal } : {}),
    };
  }
  // ---------- introspection for views (M5) ----------
  private bound(o: Opts, k: string): number | undefined {
    const e = o[k];
    if (e === undefined || e === true) return undefined;
    const v = this.safe(() => this.ev(e, {}));
    return typeof v === 'number' ? v : undefined;
  }
  private bounds(o: Opts): { min?: number; max?: number; required: boolean } {
    const min = this.bound(o, 'min'),
      max = this.bound(o, 'max');
    return {
      ...(min !== undefined ? { min } : {}),
      ...(max !== undefined ? { max } : {}),
      required: o.required === true,
    };
  }
  /** Names, types, keys, refs and bounds of every param and column. */
  schema(): WorkbookSchema {
    const g = this.goalModel;
    return {
      params: [...this.params.values()].map((p) => ({
        name: p.name,
        input: p.input,
        ...(p.variable ? { variable: true } : {}),
        ...(p.type ? { type: p.type } : {}),
        ...this.bounds(p.opts),
      })),
      sheets: [...this.sheets.values()].map((sh) => ({
        name: sh.name,
        ...(sh.keyCol ? { key: sh.keyCol } : {}),
        ...(sh.orderedBy ? { orderedBy: sh.orderedBy } : {}),
        columns: [...sh.columns.values()].map((c) => ({
          name: c.name,
          stored: c.stored,
          key: c.key,
          ...(c.variable ? { variable: true } : {}),
          overridable: c.overridable,
          ...(c.type ? { type: c.type } : {}),
          ...(c.refTarget ? { refTarget: c.refTarget } : {}),
          ...this.bounds(c.opts),
        })),
      })),
      ...(g
        ? {
            goal: {
              kind: g.kind,
              ...(g.expr ? { expr: formatExpr(g.expr) } : {}),
              ...(g.target ? { target: formatExpr(g.target) } : {}),
            },
          }
        : {}),
    };
  }
  /** Internal read-only snapshot for the solver engine. */
  _solverContext(): SolverContext {
    return {
      params: this.params,
      values: this.values,
      sheets: this.sheets,
      constraints: this.constraintList,
      goal: this.goalModel,
      deps: this.deps,
      rdeps: this.rdeps,
      order: this.order,
      limits: this.limits,
      selfRefs: this.selfRefs,
      orderedRows: (sh) => this.orderedRows(sh),
      formulaInfo: (node) => this.formulaInfo(node),
      evalExpr: (expr, env) => this.safe(() => this.ev(expr, env ?? {})),
    };
  }
  /** Validation messages for an input param or a cell: bad input, `required`, `min`, `max` (§6.1). */
  issues(path: string): string[] {
    const p = parsePath(path);
    let opts: Opts, v: Value;
    if (p.key === undefined && p.col === undefined) {
      const pm = this.params.get(p.name);
      if (!pm) return [];
      opts = pm.opts;
      v = this.values.get(p.name) ?? null;
    } else {
      if (p.key === undefined || p.col === undefined) return [];
      const sh = this.sheets.get(p.name);
      const col = sh?.columns.get(p.col);
      if (!sh || !col || !sh.ids.has(p.key)) return [];
      opts = col.opts;
      v = this.cell(sh.name, p.key, p.col);
    }
    if (isError(v)) return [v.message];
    const out: string[] = [];
    if (opts.required === true && (v === null || v === '')) out.push('A value is required');
    if (typeof v === 'number') {
      const min = this.bound(opts, 'min'),
        max = this.bound(opts, 'max');
      if (min !== undefined && v < min) out.push(`Must be at least ${min}`);
      if (max !== undefined && v > max) out.push(`Must be at most ${max}`);
    }
    return out;
  }
  /** Evaluate a checked ad-hoc expression, optionally in a row context. Authoring errors become error values. */
  evaluate(src: string, at?: { sheet: string; row: string }): Value {
    let expr: Expr;
    try {
      expr = parseExpr(src);
      if (at && !this.sheets.get(at.sheet)?.ids.has(at.row))
        return err('NotFound', `${at.sheet} row "${at.row}" not found`);
      this.infer(expr, { ...(at ? { sheet: at.sheet } : {}), locals: new Map(), deps: new Set() });
    } catch (e) {
      if (e instanceof DcError) return err('TypeMismatch', `Authoring error: ${e.diagnostic.message}`);
      throw e;
    }
    return this.safe(() => this.ev(expr, at ? { sheet: at.sheet, row: at.row } : {}));
  }

  /** Solve the workbook's optimization goal (or an ad-hoc goal) deterministically. */
  solve(opts?: SolveOptions): SolveResult {
    return solveWorkbook(this, opts);
  }

  /** Asynchronous solve supporting AbortSignal, progress callbacks, and async WASM backends. */
  solveAsync(opts?: SolveOptions): Promise<SolveResult> {
    return solveWorkbookAsync(this, opts);
  }

  /** Convenience helper for 1D goal seek: vary `variablePath` until `targetExpr == targetValue`. */
  goalSeek(
    targetExpr: string,
    targetValue: number,
    variablePath: string,
    opts?: Omit<SolveOptions, 'goal' | 'vary'>,
  ): SolveResult {
    return solveWorkbook(this, {
      ...opts,
      goal: { kind: 'target', expr: targetExpr, target: String(targetValue) },
      vary: [variablePath],
    });
  }

  dispose(): void {
    this.listeners.clear();
  }
}

export function load(source: string | CanonicalJson, opts: LoadOptions = {}): Workbook {
  if (typeof source !== 'string') {
    const j = jsonToSource(source);
    const parsed = parseSource(j.source);
    const wb = new Workbook(j.source, parsed.decls, [...j.diagnostics, ...parsed.diagnostics], {
      ...opts,
      rows: { ...j.rows, ...opts.rows },
    });
    wb.batch(() => {
      for (const o of j.overrides) {
        try {
          wb.set(`${o.sheet}[${JSON.stringify(o.id)}].${o.col}`, o.value);
        } catch (e) {
          wb.diagnostics.push({
            severity: 'error',
            phase: 'data',
            code: 'DC4003-bad-json',
            message: `Override ${o.sheet}.${o.col}: ${(e as Error).message}`,
          });
        }
      }
    });
    return wb;
  }
  const { decls, diagnostics } = parseSource(source);
  return new Workbook(source, decls, diagnostics, opts);
}
