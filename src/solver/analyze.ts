import { isError, isRef, type Diagnostic, type Value } from '../core/types';
import { formatExpr } from '../language/format';
import { parseExpr, type Expr } from '../language/parser';
import type { Opts } from '../syntax/statements';
import type { ColumnModel, GoalModel, ParamModel, SheetModel, SolverContext } from '../engine/workbook';
import type {
  CpBinaryConstraint,
  CpGlobalConstraint,
  CpProblemIR,
  DecisionVar,
  ProblemClass,
  SolveOptions,
} from './types';

export type ExprClass = 'constant' | 'affine' | 'smooth' | 'nonsmooth';

const CLASS_RANK: Record<ExprClass, number> = {
  constant: 0,
  affine: 1,
  smooth: 2,
  nonsmooth: 3,
};

function joinClass(a: ExprClass, b: ExprClass): ExprClass {
  return CLASS_RANK[a] >= CLASS_RANK[b] ? a : b;
}

export interface DecomposedConstraint {
  readonly source: string;
  readonly sheet?: string;
  readonly rowId?: string;
  readonly kind: 'ineq' | 'eq' | 'indicator';
  /** For 'ineq': lhs - rhs <= 0 (or + eps for strict). For 'eq': lhs - rhs == 0. */
  readonly lhs?: Expr;
  readonly rhs?: Expr;
  readonly strict?: boolean;
  /** Original expression for indicator constraints. */
  readonly expr: Expr;
  /** True if rhs - lhs (flipped from >= or >). */
  readonly flipped?: boolean;
  /** Optional local binding name when expanded from ALL(Sheet, x => ...). */
  readonly lambdaParam?: string;
}

export interface AnalyzedProblem {
  readonly vars: readonly DecisionVar[];
  readonly varNodes: ReadonlySet<string>;
  readonly varIndexByPath: ReadonlyMap<string, number>;
  readonly goal: GoalModel | undefined;
  readonly constraints: readonly DecomposedConstraint[];
  readonly activeOrder: readonly string[];
  readonly activeSet: ReadonlySet<string>;
  readonly problemClass: ProblemClass;
  readonly exprClasses: ReadonlyMap<string, ExprClass>;
  readonly cp?: CpProblemIR;
  readonly diagnostics: readonly Diagnostic[];
}

function parseEnumValues(type: string | undefined): string[] | undefined {
  if (!type) return undefined;
  const m = /^enum\((.*)\)$/.exec(type.replace(/\?\s*$/, '').trim());
  if (!m) return undefined;
  return m[1]!
    .split(',')
    .map((s) => s.trim().replace(/^["']|["']$/g, ''))
    .filter((s) => s.length > 0);
}

function parseRefTarget(type: string | undefined): string | undefined {
  if (!type) return undefined;
  const m = /^ref\s+([A-Za-z_]\w*)\s*\??$/.exec(type.trim());
  return m?.[1];
}

function varKindFor(type: string | undefined, discrete?: readonly Value[]): DecisionVar['kind'] {
  const base = (type ?? '').replace(/\?\s*$/, '').trim();
  if (base === 'boolean') return 'boolean';
  if (base.startsWith('enum(')) return 'enum';
  if (base.startsWith('ref ')) return 'ref';
  if (discrete && discrete.length > 0) {
    return discrete.every((v) => typeof v === 'number' && Number.isInteger(v)) ? 'integer' : 'enum';
  }
  if (base.startsWith('integer')) return 'integer';
  return 'continuous';
}

function evalBound(
  ctx: SolverContext,
  opts: Opts,
  key: 'min' | 'max',
  env?: { sheet?: string; row?: string },
): number | undefined {
  const e = opts[key];
  if (e === undefined || e === true) return undefined;
  const v = ctx.evalExpr(e, env);
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}

function exprRefsAnyNode(e: Expr, varNodes: ReadonlySet<string>, sheet?: string): boolean {
  switch (e.t) {
    case 'num':
    case 'str':
    case 'bool':
    case 'null':
    case 'this':
    case 'it':
      return false;
    case 'id':
      return varNodes.has(e.name) || (sheet !== undefined && varNodes.has(`${sheet}.${e.name}`));
    case 'un':
      return exprRefsAnyNode(e.e, varNodes, sheet);
    case 'bin':
      return exprRefsAnyNode(e.l, varNodes, sheet) || exprRefsAnyNode(e.r, varNodes, sheet);
    case 'cond':
      return (
        exprRefsAnyNode(e.c, varNodes, sheet) ||
        exprRefsAnyNode(e.a, varNodes, sheet) ||
        exprRefsAnyNode(e.b, varNodes, sheet)
      );
    case 'mem':
      return exprRefsAnyNode(e.o, varNodes, sheet);
    case 'filter':
      return exprRefsAnyNode(e.o, varNodes, sheet) || exprRefsAnyNode(e.pred, varNodes, sheet);
    case 'call':
      return (
        exprRefsAnyNode(e.callee, varNodes, sheet) ||
        e.args.some((a) => exprRefsAnyNode(a, varNodes, sheet)) ||
        Object.values(e.named).some((a) => exprRefsAnyNode(a, varNodes, sheet))
      );
    case 'lambda':
      return exprRefsAnyNode(e.body, varNodes, sheet);
    case 'arr':
      return e.items.some((x) => exprRefsAnyNode(x, varNodes, sheet));
    case 'obj':
      return e.entries.some(([, v]) => exprRefsAnyNode(v, varNodes, sheet));
  }
}

export function decodeVarValue(v: DecisionVar, numVal: number): Value {
  if (v.kind === 'boolean') return numVal >= 0.5;
  if ((v.kind === 'enum' || v.kind === 'ref') && v.discreteValues && v.discreteValues.length > 0) {
    const idx = Math.max(0, Math.min(v.discreteValues.length - 1, Math.round(numVal)));
    return v.discreteValues[idx]!;
  }
  if (v.kind === 'integer') {
    if (v.discreteValues && v.discreteValues.length > 0) {
      let best = v.discreteValues[0]!;
      let bestDist = Infinity;
      for (const dv of v.discreteValues) {
        if (typeof dv === 'number') {
          const d = Math.abs(dv - numVal);
          if (d < bestDist) {
            bestDist = d;
            best = dv;
          }
        }
      }
      return best;
    }
    return Math.round(numVal);
  }
  return numVal;
}

export function encodeVarValue(v: DecisionVar, val: Value): number {
  if (v.kind === 'boolean') return val === true ? 1 : 0;
  if ((v.kind === 'enum' || v.kind === 'ref') && v.discreteValues) {
    const target = isRef(val) ? val.id : val;
    const idx = v.discreteValues.indexOf(target);
    return idx >= 0 ? idx : 0;
  }
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (Number.isFinite(v.min) && Number.isFinite(v.max)) return (v.min + v.max) / 2;
  if (Number.isFinite(v.min)) return v.min;
  if (Number.isFinite(v.max)) return v.max;
  return 0;
}

function collectExprDeps(e: Expr, ctx: SolverContext, sheet?: string): Set<string> {
  const deps = new Set<string>();
  const walk = (x: Expr, curSheet?: string, candSheet?: string): void => {
    switch (x.t) {
      case 'num':
      case 'str':
      case 'bool':
      case 'null':
      case 'this':
      case 'it':
        return;
      case 'id':
        if (candSheet && ctx.sheets.get(candSheet)?.columns.has(x.name)) {
          deps.add(`${candSheet}.${x.name}`);
        } else if (curSheet && ctx.sheets.get(curSheet)?.columns.has(x.name)) {
          deps.add(`${curSheet}.${x.name}`);
        } else if (ctx.params.has(x.name)) {
          deps.add(x.name);
        } else if (ctx.sheets.has(x.name)) {
          deps.add(`${x.name}#rows`);
        }
        return;
      case 'un':
        walk(x.e, curSheet, candSheet);
        return;
      case 'bin':
        walk(x.l, curSheet, candSheet);
        walk(x.r, curSheet, candSheet);
        return;
      case 'cond':
        walk(x.c, curSheet, candSheet);
        walk(x.a, curSheet, candSheet);
        walk(x.b, curSheet, candSheet);
        return;
      case 'mem':
        walk(x.o, curSheet, candSheet);
        if (x.o.t === 'id' && ctx.sheets.has(x.o.name)) {
          deps.add(`${x.o.name}.${x.name}`);
        }
        return;
      case 'filter':
        walk(x.o, curSheet, candSheet);
        walk(x.pred, curSheet, x.o.t === 'id' && ctx.sheets.has(x.o.name) ? x.o.name : candSheet);
        return;
      case 'call':
        walk(x.callee, curSheet, candSheet);
        for (const a of x.args) walk(a, curSheet, candSheet);
        for (const a of Object.values(x.named)) walk(a, curSheet, candSheet);
        return;
      case 'lambda':
        walk(x.body, curSheet, candSheet);
        return;
      case 'arr':
        for (const item of x.items) walk(item, curSheet, candSheet);
        return;
      case 'obj':
        for (const [, v] of x.entries) walk(v, curSheet, candSheet);
        return;
    }
  };
  walk(e, sheet);
  return deps;
}

function decomposeExpr(
  e: Expr,
  source: string,
  ctx: SolverContext,
  out: DecomposedConstraint[],
  sheet?: string,
  rowId?: string,
  lambdaParam?: string,
): void {
  if (e.t === 'bin' && e.op === '&&') {
    decomposeExpr(e.l, formatExpr(e.l), ctx, out, sheet, rowId, lambdaParam);
    decomposeExpr(e.r, formatExpr(e.r), ctx, out, sheet, rowId, lambdaParam);
    return;
  }
  if (e.t === 'call' && e.callee.t === 'id') {
    const fn = e.callee.name.toUpperCase();
    if (fn === 'AND') {
      for (const a of e.args) decomposeExpr(a, formatExpr(a), ctx, out, sheet, rowId, lambdaParam);
      return;
    }
    if (fn === 'ALL' && e.args.length === 2 && e.args[0]!.t === 'id' && ctx.sheets.has(e.args[0].name)) {
      const targetSheet = ctx.sheets.get(e.args[0].name)!;
      const pred = e.args[1]!;
      const rows = ctx.orderedRows(targetSheet);
      for (const id of rows) {
        if (pred.t === 'lambda') {
          decomposeExpr(
            pred.body,
            `${targetSheet.name}[${JSON.stringify(id)}]: ${formatExpr(pred.body)}`,
            ctx,
            out,
            targetSheet.name,
            id,
            pred.param,
          );
        } else {
          decomposeExpr(
            pred,
            `${targetSheet.name}[${JSON.stringify(id)}]: ${formatExpr(pred)}`,
            ctx,
            out,
            targetSheet.name,
            id,
          );
        }
      }
      return;
    }
  }
  if (e.t === 'bin') {
    if (e.op === '<=' || e.op === '<') {
      out.push({
        source,
        ...(sheet !== undefined ? { sheet } : {}),
        ...(rowId !== undefined ? { rowId } : {}),
        ...(lambdaParam !== undefined ? { lambdaParam } : {}),
        kind: 'ineq',
        lhs: e.l,
        rhs: e.r,
        strict: e.op === '<',
        flipped: false,
        expr: e,
      });
      return;
    }
    if (e.op === '>=' || e.op === '>') {
      out.push({
        source,
        ...(sheet !== undefined ? { sheet } : {}),
        ...(rowId !== undefined ? { rowId } : {}),
        ...(lambdaParam !== undefined ? { lambdaParam } : {}),
        kind: 'ineq',
        lhs: e.r,
        rhs: e.l,
        strict: e.op === '>',
        flipped: true,
        expr: e,
      });
      return;
    }
    if (e.op === '==') {
      out.push({
        source,
        ...(sheet !== undefined ? { sheet } : {}),
        ...(rowId !== undefined ? { rowId } : {}),
        ...(lambdaParam !== undefined ? { lambdaParam } : {}),
        kind: 'eq',
        lhs: e.l,
        rhs: e.r,
        expr: e,
      });
      return;
    }
  }
  out.push({
    source,
    ...(sheet !== undefined ? { sheet } : {}),
    ...(rowId !== undefined ? { rowId } : {}),
    ...(lambdaParam !== undefined ? { lambdaParam } : {}),
    kind: 'indicator',
    expr: e,
  });
}

const SMOOTH_FNS = new Set(['SQRT', 'POW', 'EXP', 'LN', 'LOG', 'PMT']);
const AFFINE_AGG_FNS = new Set(['SUM', 'AVG']);

function classifyExpr(
  e: Expr,
  ctx: SolverContext,
  nodeClasses: ReadonlyMap<string, ExprClass>,
  varNodes: ReadonlySet<string>,
  sheet?: string,
  candSheet?: string,
  locals?: ReadonlyMap<string, { sheet?: string; cls: ExprClass }>,
): ExprClass {
  switch (e.t) {
    case 'num':
    case 'str':
    case 'bool':
    case 'null':
    case 'this':
    case 'it':
      return 'constant';
    case 'id': {
      const loc = locals?.get(e.name);
      if (loc) return loc.cls;
      if (candSheet && ctx.sheets.get(candSheet)?.columns.has(e.name)) {
        const key = `${candSheet}.${e.name}`;
        return varNodes.has(key) ? 'affine' : (nodeClasses.get(key) ?? 'constant');
      }
      if (sheet && ctx.sheets.get(sheet)?.columns.has(e.name)) {
        const key = `${sheet}.${e.name}`;
        return varNodes.has(key) ? 'affine' : (nodeClasses.get(key) ?? 'constant');
      }
      if (ctx.params.has(e.name)) {
        return varNodes.has(e.name) ? 'affine' : (nodeClasses.get(e.name) ?? 'constant');
      }
      return 'constant';
    }
    case 'un': {
      const c = classifyExpr(e.e, ctx, nodeClasses, varNodes, sheet, candSheet, locals);
      if (e.op === '-') return c;
      return c === 'constant' ? 'constant' : 'nonsmooth';
    }
    case 'bin': {
      const l = classifyExpr(e.l, ctx, nodeClasses, varNodes, sheet, candSheet, locals);
      const r = classifyExpr(e.r, ctx, nodeClasses, varNodes, sheet, candSheet, locals);
      if (l === 'constant' && r === 'constant') return 'constant';
      if (l === 'nonsmooth' || r === 'nonsmooth') return 'nonsmooth';
      switch (e.op) {
        case '+':
        case '-':
          return joinClass(l, r);
        case '*':
          if (l === 'constant') return r;
          if (r === 'constant') return l;
          return 'smooth';
        case '/':
          if (r === 'constant') return l;
          return 'smooth';
        case '**':
          return 'smooth';
        case '%':
        case '??':
        case '&&':
        case '||':
        case '==':
        case '!=':
        case '<':
        case '<=':
        case '>':
        case '>=':
          return 'nonsmooth';
        default:
          return 'nonsmooth';
      }
    }
    case 'cond': {
      const cc = classifyExpr(e.c, ctx, nodeClasses, varNodes, sheet, candSheet, locals);
      const a = classifyExpr(e.a, ctx, nodeClasses, varNodes, sheet, candSheet, locals);
      const b = classifyExpr(e.b, ctx, nodeClasses, varNodes, sheet, candSheet, locals);
      if (cc === 'constant') return joinClass(a, b);
      // IF(boolVar, constA, constB) is affine: constB + boolVar * (constA - constB)
      if (a === 'constant' && b === 'constant' && isBoolVarExpr(e.c, ctx, varNodes, sheet, candSheet, locals)) {
        return 'affine';
      }
      return 'nonsmooth';
    }
    case 'mem': {
      const targetSheet = resolveRowSheet(e.o, ctx, sheet, candSheet, locals);
      if (targetSheet) {
        const key = `${targetSheet}.${e.name}`;
        if (varNodes.has(key)) return 'affine';
        return nodeClasses.get(key) ?? 'constant';
      }
      return classifyExpr(e.o, ctx, nodeClasses, varNodes, sheet, candSheet, locals);
    }
    case 'filter': {
      const targetSheet = resolveRowSheet(e.o, ctx, sheet, candSheet, locals);
      const pCls = classifyExpr(e.pred, ctx, nodeClasses, varNodes, sheet, targetSheet ?? candSheet, locals);
      return pCls === 'constant' ? 'constant' : 'nonsmooth';
    }
    case 'call': {
      if (e.callee.t === 'mem' && (e.callee.name === 'map' || e.callee.name === 'where')) {
        const oCls = classifyExpr(e.callee.o, ctx, nodeClasses, varNodes, sheet, candSheet, locals);
        const targetSheet = resolveRowSheet(e.callee.o, ctx, sheet, candSheet, locals);
        const lam = e.args[0];
        if (lam?.t !== 'lambda') return 'nonsmooth';
        const nextLocals = new Map(locals ?? []);
        nextLocals.set(lam.param, { ...(targetSheet ? { sheet: targetSheet } : {}), cls: oCls });
        const bodyCls = classifyExpr(lam.body, ctx, nodeClasses, varNodes, sheet, candSheet, nextLocals);
        if (e.callee.name === 'where') return bodyCls === 'constant' ? oCls : 'nonsmooth';
        return joinClass(oCls, bodyCls);
      }
      if (e.callee.t !== 'id') return 'nonsmooth';
      const fn = e.callee.name.toUpperCase();
      if (fn === 'IF' && e.args.length >= 2) {
        const cc = classifyExpr(e.args[0]!, ctx, nodeClasses, varNodes, sheet, candSheet, locals);
        const a = classifyExpr(e.args[1]!, ctx, nodeClasses, varNodes, sheet, candSheet, locals);
        const b = e.args[2]
          ? classifyExpr(e.args[2], ctx, nodeClasses, varNodes, sheet, candSheet, locals)
          : 'constant';
        if (cc === 'constant') return joinClass(a, b);
        if (a === 'constant' && b === 'constant' && isBoolVarExpr(e.args[0]!, ctx, varNodes, sheet, candSheet, locals))
          return 'affine';
        return 'nonsmooth';
      }
      const argClasses = e.args.map((a) => classifyExpr(a, ctx, nodeClasses, varNodes, sheet, candSheet, locals));
      const worst = argClasses.reduce<ExprClass>(joinClass, 'constant');
      if (worst === 'constant') return 'constant';
      if (worst === 'nonsmooth') return 'nonsmooth';
      if (AFFINE_AGG_FNS.has(fn)) return worst;
      if (SMOOTH_FNS.has(fn)) return 'smooth';
      return 'nonsmooth';
    }
    case 'lambda':
      return 'nonsmooth';
    case 'arr':
      return e.items.reduce<ExprClass>(
        (acc, item) => joinClass(acc, classifyExpr(item, ctx, nodeClasses, varNodes, sheet, candSheet, locals)),
        'constant',
      );
    case 'obj':
      return e.entries.reduce<ExprClass>(
        (acc, [, v]) => joinClass(acc, classifyExpr(v, ctx, nodeClasses, varNodes, sheet, candSheet, locals)),
        'constant',
      );
  }
}

function resolveRowSheet(
  e: Expr,
  ctx: SolverContext,
  sheet?: string,
  candSheet?: string,
  locals?: ReadonlyMap<string, { sheet?: string; cls: ExprClass }>,
): string | undefined {
  if (e.t === 'this') return sheet;
  if (e.t === 'it') return candSheet;
  if (e.t === 'id') {
    const loc = locals?.get(e.name);
    if (loc?.sheet) return loc.sheet;
    if (ctx.sheets.has(e.name)) return e.name;
    if (candSheet) {
      const refT = ctx.sheets.get(candSheet)?.columns.get(e.name)?.refTarget;
      if (refT) return refT;
    }
    if (sheet) {
      const refT = ctx.sheets.get(sheet)?.columns.get(e.name)?.refTarget;
      if (refT) return refT;
    }
  }
  if (e.t === 'filter') return resolveRowSheet(e.o, ctx, sheet, candSheet, locals);
  if (e.t === 'mem') {
    const base = resolveRowSheet(e.o, ctx, sheet, candSheet, locals);
    if (base) return ctx.sheets.get(base)?.columns.get(e.name)?.refTarget;
  }
  return undefined;
}

function isBoolVarExpr(
  e: Expr,
  ctx: SolverContext,
  varNodes: ReadonlySet<string>,
  sheet?: string,
  candSheet?: string,
  locals?: ReadonlyMap<string, { sheet?: string; cls: ExprClass }>,
): boolean {
  if (e.t === 'id') {
    if (candSheet) {
      const col = ctx.sheets.get(candSheet)?.columns.get(e.name);
      if (col && varNodes.has(`${candSheet}.${e.name}`)) return (col.type ?? '').trim() === 'boolean';
    }
    if (sheet) {
      const col = ctx.sheets.get(sheet)?.columns.get(e.name);
      if (col && varNodes.has(`${sheet}.${e.name}`)) return (col.type ?? '').trim() === 'boolean';
    }
    const pm = ctx.params.get(e.name);
    if (pm && varNodes.has(e.name)) return (pm.type ?? '').trim() === 'boolean';
  }
  if (e.t === 'mem') {
    const targetSheet = resolveRowSheet(e.o, ctx, sheet, candSheet, locals);
    if (targetSheet) {
      const col = ctx.sheets.get(targetSheet)?.columns.get(e.name);
      if (col && varNodes.has(`${targetSheet}.${e.name}`)) return (col.type ?? '').trim() === 'boolean';
    }
  }
  return false;
}

const CELL_PATH_RE = /^([A-Za-z_]\w*)\[\s*(?:"((?:[^"\\]|\\.)*)"|'([^']*)'|([^\]"']+?))\s*\]\.([A-Za-z_]\w*)$/;

export function analyzeProblem(ctx: SolverContext, opts: SolveOptions = {}): AnalyzedProblem {
  const diagnostics: Diagnostic[] = [];
  const varySet = opts.vary ? new Set(opts.vary) : undefined;
  const fixSet = new Set(opts.fix ?? []);

  const vars: DecisionVar[] = [];
  const varNodes = new Set<string>();
  const varIndexByPath = new Map<string, number>();

  const addParamVar = (pm: ParamModel): void => {
    if (fixSet.has(pm.name)) return;
    const discVals = pm.discrete?.map((e) => ctx.evalExpr(e));
    const enumVals = parseEnumValues(pm.type);
    const refTarget = parseRefTarget(pm.type);
    const refVals = refTarget && ctx.sheets.has(refTarget) ? ctx.orderedRows(ctx.sheets.get(refTarget)!) : undefined;
    const discreteValues = discVals ?? enumVals ?? refVals;
    const kind = varKindFor(pm.type, discreteValues);
    let min = evalBound(ctx, pm.opts, 'min') ?? -Infinity;
    let max = evalBound(ctx, pm.opts, 'max') ?? Infinity;
    if (kind === 'boolean') {
      min = 0;
      max = 1;
    } else if ((kind === 'enum' || kind === 'ref') && discreteValues) {
      min = 0;
      max = Math.max(0, discreteValues.length - 1);
    }
    if (min > max) {
      diagnostics.push({
        severity: 'error',
        phase: 'solver',
        code: 'DC6003-invalid-bounds',
        message: `Variable "${pm.name}" has min (${min}) > max (${max})`,
        node: pm.name,
      });
    }
    const curVal = ctx.values.get(pm.name) ?? null;
    const dv: DecisionVar = {
      index: vars.length,
      path: pm.name,
      kind,
      min,
      max,
      ...(discreteValues ? { discreteValues } : {}),
      initial: 0,
      ...(pm.type ? { type: pm.type } : {}),
      paramName: pm.name,
    };
    const initial = encodeVarValue(dv, curVal);
    vars.push({ ...dv, initial });
    varNodes.add(pm.name);
    varIndexByPath.set(pm.name, dv.index);
  };

  const addCellVar = (sh: SheetModel, col: ColumnModel, rowId: string): void => {
    const path = `${sh.name}[${JSON.stringify(rowId)}].${col.name}`;
    if (fixSet.has(path)) return;
    const env = { sheet: sh.name, row: rowId };
    const discVals = col.discrete?.map((e) => ctx.evalExpr(e, env));
    const enumVals = parseEnumValues(col.type);
    const refTarget = col.refTarget ?? parseRefTarget(col.type);
    const refVals = refTarget && ctx.sheets.has(refTarget) ? ctx.orderedRows(ctx.sheets.get(refTarget)!) : undefined;
    const discreteValues = discVals ?? enumVals ?? refVals;
    const kind = varKindFor(col.type, discreteValues);
    let min = evalBound(ctx, col.opts, 'min', env) ?? -Infinity;
    let max = evalBound(ctx, col.opts, 'max', env) ?? Infinity;
    if (kind === 'boolean') {
      min = 0;
      max = 1;
    } else if ((kind === 'enum' || kind === 'ref') && discreteValues) {
      min = 0;
      max = Math.max(0, discreteValues.length - 1);
    }
    if (min > max) {
      diagnostics.push({
        severity: 'error',
        phase: 'solver',
        code: 'DC6003-invalid-bounds',
        message: `Variable "${path}" has min (${min}) > max (${max})`,
        node: `${sh.name}.${col.name}`,
      });
    }
    const curVal = sh.data.get(col.name)?.get(rowId) ?? null;
    const dv: DecisionVar = {
      index: vars.length,
      path,
      kind,
      min,
      max,
      ...(discreteValues ? { discreteValues } : {}),
      initial: 0,
      ...(col.type ? { type: col.type } : {}),
      sheet: sh.name,
      rowId,
      colName: col.name,
    };
    const initial = encodeVarValue(dv, curVal);
    vars.push({ ...dv, initial });
    varNodes.add(`${sh.name}.${col.name}`);
    varIndexByPath.set(path, dv.index);
  };

  // 1. Collect declared variables (or explicitly requested `vary` inputs/cells)
  for (const pm of ctx.params.values()) {
    if (varySet ? varySet.has(pm.name) && pm.input : pm.variable) {
      addParamVar(pm);
    }
  }
  for (const sh of ctx.sheets.values()) {
    const rows = ctx.orderedRows(sh);
    for (const col of sh.columns.values()) {
      if (!col.stored) continue;
      for (const rowId of rows) {
        const path = `${sh.name}[${JSON.stringify(rowId)}].${col.name}`;
        const colKey = `${sh.name}.${col.name}`;
        const include = varySet ? varySet.has(path) || varySet.has(colKey) : col.variable;
        if (include) addCellVar(sh, col, rowId);
      }
    }
  }
  // Check if opts.vary named any unknown path
  if (varySet) {
    for (const p of varySet) {
      if (varIndexByPath.has(p)) continue;
      const m = CELL_PATH_RE.exec(p.trim());
      if (m) {
        const sheetName = m[1]!;
        const rowKey = m[2] !== undefined ? (JSON.parse(`"${m[2]}"`) as string) : (m[3] ?? m[4]!.trim());
        const colName = m[5]!;
        const sh = ctx.sheets.get(sheetName);
        const col = sh?.columns.get(colName);
        if (sh && col?.stored && sh.ids.has(rowKey)) {
          addCellVar(sh, col, rowKey);
          continue;
        }
      }
      if (!ctx.sheets.has(p.split('.')[0] ?? '')) {
        diagnostics.push({
          severity: 'error',
          phase: 'solver',
          code: 'DC6006-unknown-variable',
          message: `Cannot vary "${p}": not a mutable input or stored column`,
        });
      }
    }
  }

  // Check bound cycles (DC6005)
  for (const pm of ctx.params.values()) {
    if (!varNodes.has(pm.name)) continue;
    for (const bk of ['min', 'max'] as const) {
      const be = pm.opts[bk];
      if (be && be !== true && exprRefsAnyNode(be, varNodes)) {
        diagnostics.push({
          severity: 'error',
          phase: 'solver',
          code: 'DC6005-variable-bound-cycle',
          message: `Variable "${pm.name}" ${bk} bound cannot depend on a decision variable`,
          node: pm.name,
        });
      }
    }
  }
  for (const sh of ctx.sheets.values()) {
    for (const col of sh.columns.values()) {
      if (!varNodes.has(`${sh.name}.${col.name}`)) continue;
      for (const bk of ['min', 'max'] as const) {
        const be = col.opts[bk];
        if (be && be !== true && exprRefsAnyNode(be, varNodes, sh.name)) {
          diagnostics.push({
            severity: 'error',
            phase: 'solver',
            code: 'DC6005-variable-bound-cycle',
            message: `Variable "${sh.name}.${col.name}" ${bk} bound cannot depend on a decision variable`,
            node: `${sh.name}.${col.name}`,
          });
        }
      }
    }
  }

  // 2. Resolve effective goal
  let goal: GoalModel | undefined = ctx.goal;
  if (opts.goal) {
    try {
      const gExpr = opts.goal.expr !== undefined ? parseExpr(opts.goal.expr) : undefined;
      const gTarget = opts.goal.target !== undefined ? parseExpr(opts.goal.target) : undefined;
      goal = {
        kind: opts.goal.kind,
        ...(gExpr ? { expr: gExpr } : {}),
        ...(gTarget ? { target: gTarget } : {}),
        src:
          opts.goal.kind === 'satisfy'
            ? 'goal satisfy'
            : opts.goal.kind === 'target'
              ? `goal target(${opts.goal.expr ?? ''}, ${opts.goal.target ?? ''})`
              : `goal ${opts.goal.kind}(${opts.goal.expr ?? ''})`,
      };
    } catch (e) {
      diagnostics.push({
        severity: 'error',
        phase: 'solver',
        code: 'DC6004-goal-not-numeric',
        message: `Invalid goal expression: ${e instanceof Error ? e.message : String(e)}`,
      });
    }
  }

  // 3. Active subgraph slicing: R_fwd ∩ R_bwd
  const rFwd = new Set<string>(varNodes);
  for (const sh of ctx.sheets.values()) {
    if (sh.orderedBy && varNodes.has(`${sh.name}.${sh.orderedBy}`)) {
      rFwd.add(`${sh.name}#rows`);
    }
  }
  const fwdQueue = [...rFwd];
  while (fwdQueue.length > 0) {
    const cur = fwdQueue.pop()!;
    for (const d of ctx.rdeps.get(cur) ?? []) {
      if (!rFwd.has(d)) {
        rFwd.add(d);
        fwdQueue.push(d);
      }
    }
  }

  const targetSeeds = new Set<string>();
  for (const c of ctx.constraints) targetSeeds.add(c.node);
  if (goal?.expr) {
    if (opts.goal) {
      for (const dep of collectExprDeps(goal.expr, ctx)) targetSeeds.add(dep);
    } else {
      targetSeeds.add('#goal');
    }
  }
  if (goal?.target) {
    if (opts.goal) {
      for (const dep of collectExprDeps(goal.target, ctx)) targetSeeds.add(dep);
    } else {
      targetSeeds.add('#goal:target');
    }
  }

  const rBwd = new Set<string>(targetSeeds);
  const bwdQueue = [...targetSeeds];
  while (bwdQueue.length > 0) {
    const cur = bwdQueue.pop()!;
    for (const d of ctx.deps.get(cur) ?? []) {
      if (!rBwd.has(d)) {
        rBwd.add(d);
        bwdQueue.push(d);
      }
    }
  }

  const activeSet = new Set<string>();
  const activeOrder: string[] = [];
  for (const n of ctx.order) {
    if (rFwd.has(n) && rBwd.has(n) && !n.startsWith('#constraint:') && !n.startsWith('#goal')) {
      activeSet.add(n);
      activeOrder.push(n);
    }
  }

  // Check unlinked goal warning (DC6010)
  if (goal?.expr && vars.length > 0) {
    const goalDeps = opts.goal ? collectExprDeps(goal.expr, ctx) : (ctx.deps.get('#goal') ?? new Set<string>());
    let linked = false;
    for (const d of goalDeps) {
      if (rFwd.has(d)) {
        linked = true;
        break;
      }
    }
    if (!linked) {
      diagnostics.push({
        severity: 'warning',
        phase: 'solver',
        code: 'DC6010-unlinked-goal',
        message: `Goal "${goal.src}" does not depend on any active decision variable`,
      });
    }
  }

  // Validate goal produces numeric value at initial point (if not satisfy)
  if (goal?.expr) {
    const initVal = ctx.evalExpr(goal.expr);
    if (initVal !== null && !isError(initVal) && typeof initVal !== 'number') {
      diagnostics.push({
        severity: 'error',
        phase: 'solver',
        code: 'DC6004-goal-not-numeric',
        message: `Goal expression must evaluate to a number, got ${typeof initVal}`,
      });
    }
  }

  // 4. Decompose constraints
  const constraints: DecomposedConstraint[] = [];
  for (const c of ctx.constraints) {
    if (c.sheet !== undefined) {
      const sh = ctx.sheets.get(c.sheet);
      if (!sh) continue;
      for (const rowId of ctx.orderedRows(sh)) {
        decomposeExpr(
          c.expr,
          `${sh.name}[${JSON.stringify(rowId)}]: ${formatExpr(c.expr)}`,
          ctx,
          constraints,
          sh.name,
          rowId,
        );
      }
    } else {
      decomposeExpr(c.expr, c.src, ctx, constraints);
    }
  }

  // 5. Classify expressions in activeOrder, goal, and constraints
  const exprClasses = new Map<string, ExprClass>();
  for (const vn of varNodes) exprClasses.set(vn, 'affine');
  for (const n of activeOrder) {
    const info = ctx.formulaInfo(n);
    if (!info) continue;
    const cls = classifyExpr(info.expr, ctx, exprClasses, varNodes, info.sheet);
    exprClasses.set(n, cls);
  }

  let overallClass: ExprClass = 'constant';
  if (goal?.expr) {
    overallClass = joinClass(overallClass, classifyExpr(goal.expr, ctx, exprClasses, varNodes));
  }
  if (goal?.target) {
    overallClass = joinClass(overallClass, classifyExpr(goal.target, ctx, exprClasses, varNodes));
  }
  for (const c of constraints) {
    if (c.kind === 'indicator') {
      const ic = classifyExpr(c.expr, ctx, exprClasses, varNodes, c.sheet);
      if (ic !== 'constant') overallClass = 'nonsmooth';
    } else {
      const locals =
        c.lambdaParam && c.sheet
          ? new Map<string, { sheet?: string; cls: ExprClass }>([[c.lambdaParam, { sheet: c.sheet, cls: 'constant' }]])
          : undefined;
      if (c.lhs)
        overallClass = joinClass(
          overallClass,
          classifyExpr(c.lhs, ctx, exprClasses, varNodes, c.sheet, undefined, locals),
        );
      if (c.rhs)
        overallClass = joinClass(
          overallClass,
          classifyExpr(c.rhs, ctx, exprClasses, varNodes, c.sheet, undefined, locals),
        );
    }
  }

  const hasIntOrBool = vars.some((v) => v.kind === 'integer' || v.kind === 'boolean');
  const hasEnumOrRef = vars.some((v) => v.kind === 'enum' || v.kind === 'ref');
  const allFiniteDiscrete =
    vars.length > 0 &&
    vars.every(
      (v) => v.kind !== 'continuous' && Number.isFinite(v.min) && Number.isFinite(v.max) && v.max - v.min <= 500,
    );
  const hasOrderedByVar = [...ctx.sheets.values()].some(
    (sh) => sh.orderedBy !== undefined && varNodes.has(`${sh.name}.${sh.orderedBy}`),
  );

  const cpIr = extractCpProblem(ctx, vars, varIndexByPath, constraints, goal);
  const hasPermGroup = cpIr.globals.some((g) => {
    if (g.kind !== 'allDifferent' || g.varIndices.length < 3) return false;
    const first = vars[g.varIndices[0]!]!;
    if (first.kind !== 'integer') return false;
    const span = first.max - first.min + 1;
    return (
      span === g.varIndices.length &&
      g.varIndices.every((idx) => {
        const dv = vars[idx]!;
        return dv.kind === 'integer' && dv.min === first.min && dv.max === first.max;
      })
    );
  });
  const hasCpSignals = cpIr.globals.length > 0 || cpIr.binaries.some((b) => b.kind === '!=') || hasEnumOrRef;

  const activeConstraints = constraints.filter((c) => {
    const locals =
      c.lambdaParam && c.sheet
        ? new Map<string, { sheet?: string; cls: ExprClass }>([[c.lambdaParam, { sheet: c.sheet, cls: 'constant' }]])
        : undefined;
    if (c.kind === 'indicator') return classifyExpr(c.expr, ctx, exprClasses, varNodes, c.sheet) !== 'constant';
    const lc = c.lhs ? classifyExpr(c.lhs, ctx, exprClasses, varNodes, c.sheet, undefined, locals) : 'constant';
    const rc = c.rhs ? classifyExpr(c.rhs, ctx, exprClasses, varNodes, c.sheet, undefined, locals) : 'constant';
    return lc !== 'constant' || rc !== 'constant';
  });

  let problemClass: ProblemClass;
  if (
    vars.length === 1 &&
    vars[0]!.kind === 'continuous' &&
    activeConstraints.length === 0 &&
    goal?.kind === 'target'
  ) {
    problemClass = '1d-root';
  } else if (
    vars.length === 1 &&
    vars[0]!.kind === 'continuous' &&
    activeConstraints.length === 0 &&
    (goal?.kind === 'minimize' || goal?.kind === 'maximize') &&
    overallClass !== 'affine'
  ) {
    problemClass = '1d-opt';
  } else if (
    allFiniteDiscrete &&
    hasPermGroup &&
    (goal?.kind === 'minimize' || goal?.kind === 'maximize') &&
    (hasOrderedByVar || vars.length > 6)
  ) {
    problemClass = 'sequencing';
  } else if (
    !hasEnumOrRef &&
    !hasCpSignals &&
    !hasOrderedByVar &&
    (overallClass === 'affine' || overallClass === 'constant') &&
    goal?.kind !== 'target'
  ) {
    problemClass = hasIntOrBool ? 'milp' : 'lp';
  } else if (!hasIntOrBool && !hasEnumOrRef && overallClass !== 'nonsmooth') {
    problemClass = 'nlp-smooth';
  } else if (allFiniteDiscrete && (hasCpSignals || goal?.kind === 'satisfy' || overallClass === 'nonsmooth')) {
    problemClass = 'cp';
  } else {
    problemClass = 'blackbox';
  }

  return {
    vars,
    varNodes,
    varIndexByPath,
    goal,
    constraints,
    activeOrder,
    activeSet,
    problemClass,
    exprClasses,
    ...(problemClass === 'cp' || problemClass === 'sequencing' ? { cp: cpIr } : {}),
    diagnostics,
  };
}

/** Resolve an expression to a single decision variable index + constant offset: `var + offset`, if possible. */
function resolveVarPlusOffset(
  e: Expr,
  ctx: SolverContext,
  varIndexByPath: ReadonlyMap<string, number>,
  sheet?: string,
  rowId?: string,
  lambdaParam?: string,
): { varIdx: number; offset: number } | undefined {
  if (e.t === 'id') {
    if (sheet !== undefined && rowId !== undefined) {
      const idx = varIndexByPath.get(`${sheet}[${JSON.stringify(rowId)}].${e.name}`);
      if (idx !== undefined) return { varIdx: idx, offset: 0 };
    }
    const pIdx = varIndexByPath.get(e.name);
    if (pIdx !== undefined) return { varIdx: pIdx, offset: 0 };
    return undefined;
  }
  if (e.t === 'mem') {
    if (
      (e.o.t === 'this' || (e.o.t === 'id' && e.o.name === lambdaParam)) &&
      sheet !== undefined &&
      rowId !== undefined
    ) {
      const idx = varIndexByPath.get(`${sheet}[${JSON.stringify(rowId)}].${e.name}`);
      if (idx !== undefined) return { varIdx: idx, offset: 0 };
    }
    // Forward ref: e.g. predecessor.start or predecessor.end
    const refVal = ctx.evalExpr(e.o, sheet && rowId ? { sheet, row: rowId } : undefined);
    if (isRef(refVal)) {
      const idx = varIndexByPath.get(`${refVal.sheet}[${JSON.stringify(refVal.id)}].${e.name}`);
      if (idx !== undefined) return { varIdx: idx, offset: 0 };
      // Also expand computed column like `end = start + duration`
      const colInfo = ctx.formulaInfo(`${refVal.sheet}.${e.name}`);
      if (colInfo) {
        return resolveVarPlusOffset(colInfo.expr, ctx, varIndexByPath, refVal.sheet, refVal.id);
      }
    }
    return undefined;
  }
  if (e.t === 'bin' && (e.op === '+' || e.op === '-')) {
    const env = sheet && rowId ? { sheet, row: rowId } : undefined;
    const lv = resolveVarPlusOffset(e.l, ctx, varIndexByPath, sheet, rowId, lambdaParam);
    if (lv) {
      const rv = ctx.evalExpr(e.r, env);
      if (typeof rv === 'number' && Number.isFinite(rv)) {
        return { varIdx: lv.varIdx, offset: lv.offset + (e.op === '+' ? rv : -rv) };
      }
    }
    if (e.op === '+') {
      const rv = resolveVarPlusOffset(e.r, ctx, varIndexByPath, sheet, rowId, lambdaParam);
      if (rv) {
        const lvNum = ctx.evalExpr(e.l, env);
        if (typeof lvNum === 'number' && Number.isFinite(lvNum)) {
          return { varIdx: rv.varIdx, offset: rv.offset + lvNum };
        }
      }
    }
  }
  return undefined;
}

/** Extract global constraints (ALLDIFFERENT, NO_OVERLAP, CUMULATIVE) and binary relations for CP / sequencing. */
export function extractCpProblem(
  ctx: SolverContext,
  vars: readonly DecisionVar[],
  varIndexByPath: ReadonlyMap<string, number>,
  constraints: readonly DecomposedConstraint[],
  goal: GoalModel | undefined,
): CpProblemIR {
  const globals: CpGlobalConstraint[] = [];
  const binaries: CpBinaryConstraint[] = [];

  for (const c of constraints) {
    let e = c.expr;
    const env = c.sheet && c.rowId ? { sheet: c.sheet, row: c.rowId } : undefined;

    // Unwrap guarded constraints like `predecessor == null || start >= predecessor.end`
    // when the guard does not depend on any decision variable.
    if (e.t === 'bin' && e.op === '||') {
      const lConst = !exprRefsAnyNode(
        e.l,
        new Set(vars.map((v) => v.paramName ?? `${v.sheet ?? ''}.${v.colName ?? ''}`)),
        c.sheet,
      );
      if (lConst) {
        const lv = ctx.evalExpr(e.l, env);
        if (lv === true) continue;
        if (lv === false) e = e.r;
      }
    }

    if (e.t === 'call' && e.callee.t === 'id') {
      const fn = e.callee.name.toUpperCase();
      if (fn === 'ALLDIFFERENT' && e.args.length >= 1) {
        const indices: number[] = [];
        const addArg = (arg: Expr): void => {
          if (arg.t === 'arr') {
            for (const item of arg.items) addArg(item);
            return;
          }
          if (arg.t === 'mem' && arg.o.t === 'id' && ctx.sheets.has(arg.o.name)) {
            const sh = ctx.sheets.get(arg.o.name)!;
            for (const id of ctx.orderedRows(sh)) {
              const idx = varIndexByPath.get(`${sh.name}[${JSON.stringify(id)}].${arg.name}`);
              if (idx !== undefined) indices.push(idx);
            }
            return;
          }
          if (arg.t === 'mem') {
            const coll = ctx.evalExpr(arg.o, env);
            if (Array.isArray(coll)) {
              for (const el of coll as Value[]) {
                if (isRef(el)) {
                  const idx = varIndexByPath.get(`${el.sheet}[${JSON.stringify(el.id)}].${arg.name}`);
                  if (idx !== undefined) indices.push(idx);
                }
              }
              return;
            }
          }
          const single = resolveVarPlusOffset(arg, ctx, varIndexByPath, c.sheet, c.rowId, c.lambdaParam);
          if (single?.offset === 0) indices.push(single.varIdx);
        };
        for (const a of e.args) addArg(a);
        if (indices.length >= 2) {
          globals.push({ kind: 'allDifferent', source: c.source, varIndices: indices });
        }
        continue;
      }

      if ((fn === 'NO_OVERLAP' && e.args.length === 3) || (fn === 'CUMULATIVE' && e.args.length === 5)) {
        const coll = ctx.evalExpr(e.args[0]!, env);
        if (Array.isArray(coll)) {
          const startArg = e.args[1]!;
          const durArg = e.args[2]!;
          const demArg = fn === 'CUMULATIVE' ? e.args[3]! : undefined;
          const items: { startVar?: number; startConst?: number; duration: number; demand: number }[] = [];
          let valid = true;

          for (const el of coll as Value[]) {
            if (!isRef(el)) {
              valid = false;
              break;
            }
            const rEnv = { sheet: el.sheet, row: el.id };
            const sExpr = startArg.t === 'lambda' ? startArg.body : startArg;
            const sParam = startArg.t === 'lambda' ? startArg.param : undefined;
            const dExpr = durArg.t === 'lambda' ? durArg.body : durArg;
            const dVal = ctx.evalExpr(dExpr, rEnv);
            if (typeof dVal !== 'number' || !Number.isFinite(dVal)) {
              valid = false;
              break;
            }
            let demand = 1;
            if (demArg) {
              const qExpr = demArg.t === 'lambda' ? demArg.body : demArg;
              const qVal = ctx.evalExpr(qExpr, rEnv);
              if (typeof qVal !== 'number' || !Number.isFinite(qVal)) {
                valid = false;
                break;
              }
              demand = qVal;
            }
            const sv = resolveVarPlusOffset(sExpr, ctx, varIndexByPath, el.sheet, el.id, sParam);
            if (sv?.offset === 0) {
              items.push({ startVar: sv.varIdx, duration: dVal, demand });
            } else {
              const sc = ctx.evalExpr(sExpr, rEnv);
              if (typeof sc === 'number' && Number.isFinite(sc)) {
                items.push({ startConst: sc, duration: dVal, demand });
              } else {
                valid = false;
                break;
              }
            }
          }

          if (valid && items.length >= 2) {
            if (fn === 'NO_OVERLAP') {
              globals.push({
                kind: 'noOverlap',
                source: c.source,
                items: items.map(({ startVar, startConst, duration }) => ({
                  ...(startVar !== undefined ? { startVar } : {}),
                  ...(startConst !== undefined ? { startConst } : {}),
                  duration,
                })),
              });
            } else {
              const capVal = ctx.evalExpr(e.args[4]!, env);
              if (typeof capVal === 'number' && Number.isFinite(capVal)) {
                globals.push({ kind: 'cumulative', source: c.source, items, capacity: capVal });
              }
            }
          }
        }
        continue;
      }
    }

    // Binary constraints between decision variables: e.g. x != y, start >= pred.end, x <= y + 2
    if (
      e.t === 'bin' &&
      (e.op === '!=' || e.op === '==' || e.op === '<=' || e.op === '<' || e.op === '>=' || e.op === '>')
    ) {
      const lv = resolveVarPlusOffset(e.l, ctx, varIndexByPath, c.sheet, c.rowId, c.lambdaParam);
      const rv = resolveVarPlusOffset(e.r, ctx, varIndexByPath, c.sheet, c.rowId, c.lambdaParam);
      if (lv && rv) {
        // lv.var + lv.offset <op> rv.var + rv.offset  ==>  lv.var - rv.var <op> (rv.offset - lv.offset)
        binaries.push({
          source: c.source,
          kind: e.op,
          leftVar: lv.varIdx,
          rightVar: rv.varIdx,
          offset: rv.offset - lv.offset,
        });
      } else if (lv) {
        const rc = ctx.evalExpr(e.r, env);
        if (typeof rc === 'number' && Number.isFinite(rc)) {
          binaries.push({
            source: c.source,
            kind: e.op,
            leftVar: lv.varIdx,
            offset: rc - lv.offset,
          });
        }
      }
    }
  }

  const sense: CpProblemIR['sense'] =
    goal?.kind === 'maximize' ? 'maximize' : goal?.kind === 'minimize' ? 'minimize' : 'satisfy';

  return { vars, sense, globals, binaries };
}
