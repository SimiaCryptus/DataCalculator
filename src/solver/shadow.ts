import {
  deepEqual,
  err,
  isError,
  isRef,
  ref,
  textOf,
  type RefValue,
  type Value,
  type ValueRecord,
} from '../core/types';
import type { CallExpr, Expr } from '../language/parser';
import { STDLIB } from '../stdlib';
import type { SolverContext } from '../engine/workbook';
import { decodeVarValue, type AnalyzedProblem, type DecomposedConstraint } from './analyze';
import type {
  LinearConstraintIR,
  LinearProblemIR,
  SolverLimits,
  TrialGradResult,
  TrialOracle,
  TrialResult,
} from './types';

interface ShadowEnv {
  sheet?: string;
  row?: string;
  cand?: RefValue;
  locals?: Map<string, Value>;
}

interface AffineVal {
  readonly kind: 'affine';
  readonly c: number;
  readonly m: Map<number, number>; // varIndex -> coeff
}

interface DualVal {
  readonly kind: 'dual';
  readonly v: number;
  readonly g: Float64Array;
}

type GenVal = Value | AffineVal | DualVal;

function isAffine(v: unknown): v is AffineVal {
  return typeof v === 'object' && v !== null && !Array.isArray(v) && (v as { kind?: unknown }).kind === 'affine';
}

function isDual(v: unknown): v is DualVal {
  return typeof v === 'object' && v !== null && !Array.isArray(v) && (v as { kind?: unknown }).kind === 'dual';
}

function affineConst(c: number): AffineVal {
  return { kind: 'affine', c, m: new Map() };
}

function affineVar(idx: number): AffineVal {
  return { kind: 'affine', c: 0, m: new Map([[idx, 1]]) };
}

function toAffine(v: GenVal): AffineVal | null {
  if (isAffine(v)) return v;
  if (typeof v === 'number' && Number.isFinite(v)) return affineConst(v);
  if (typeof v === 'boolean') return affineConst(v ? 1 : 0);
  return null;
}

function affineAdd(a: AffineVal, b: AffineVal, sign = 1): AffineVal {
  const m = new Map(a.m);
  for (const [k, coeff] of b.m) {
    const next = (m.get(k) ?? 0) + sign * coeff;
    if (Math.abs(next) <= 1e-15) m.delete(k);
    else m.set(k, next);
  }
  return { kind: 'affine', c: a.c + sign * b.c, m };
}

function affineScale(a: AffineVal, s: number): AffineVal {
  if (s === 0) return affineConst(0);
  const m = new Map<number, number>();
  for (const [k, coeff] of a.m) {
    const next = coeff * s;
    if (Math.abs(next) > 1e-15) m.set(k, next);
  }
  return { kind: 'affine', c: a.c * s, m };
}

function dualConst(v: number, n: number): DualVal {
  return { kind: 'dual', v, g: new Float64Array(n) };
}

function dualVar(v: number, idx: number, n: number): DualVal {
  const g = new Float64Array(n);
  g[idx] = 1;
  return { kind: 'dual', v, g };
}

function toDual(val: GenVal, n: number): DualVal | null {
  if (isDual(val)) return val;
  if (typeof val === 'number' && Number.isFinite(val)) return dualConst(val, n);
  return null;
}

function dualAdd(a: DualVal, b: DualVal, sign = 1): DualVal {
  const n = a.g.length;
  const g = new Float64Array(n);
  for (let i = 0; i < n; i++) g[i] = a.g[i]! + sign * b.g[i]!;
  return { kind: 'dual', v: a.v + sign * b.v, g };
}

function dualMul(a: DualVal, b: DualVal): DualVal {
  const n = a.g.length;
  const g = new Float64Array(n);
  for (let i = 0; i < n; i++) g[i] = a.g[i]! * b.v + a.v * b.g[i]!;
  return { kind: 'dual', v: a.v * b.v, g };
}

function dualDiv(a: DualVal, b: DualVal): DualVal | null {
  if (b.v === 0) return null;
  const n = a.g.length;
  const g = new Float64Array(n);
  const inv2 = 1 / (b.v * b.v);
  for (let i = 0; i < n; i++) g[i] = (a.g[i]! * b.v - a.v * b.g[i]!) * inv2;
  return { kind: 'dual', v: a.v / b.v, g };
}

function dualPow(a: DualVal, b: DualVal): DualVal | null {
  const v = a.v ** b.v;
  if (!Number.isFinite(v)) return null;
  const n = a.g.length;
  const g = new Float64Array(n);
  const bConst = b.g.every((x) => x === 0);
  if (bConst) {
    const deriv = b.v === 0 ? 0 : b.v * a.v ** (b.v - 1);
    if (!Number.isFinite(deriv)) return null;
    for (let i = 0; i < n; i++) g[i] = deriv * a.g[i]!;
    return { kind: 'dual', v, g };
  }
  if (a.v <= 0) return null;
  const lnA = Math.log(a.v);
  for (let i = 0; i < n; i++) {
    g[i] = v * ((b.v * a.g[i]!) / a.v + b.g[i]! * lnA);
  }
  return { kind: 'dual', v, g };
}

function dualUnary(a: DualVal, v: number, dv: number): DualVal | null {
  if (!Number.isFinite(v) || !Number.isFinite(dv)) return null;
  const n = a.g.length;
  const g = new Float64Array(n);
  for (let i = 0; i < n; i++) g[i] = dv * a.g[i]!;
  return { kind: 'dual', v, g };
}

class GasExhausted extends Error {
  constructor() {
    super('Solver gas budget exhausted');
  }
}

export class ShadowEvaluator implements TrialOracle {
  readonly vars;
  readonly sense;
  readonly numIneq: number;
  readonly numEq: number;
  readonly ineqConstraints: readonly DecomposedConstraint[];
  readonly eqConstraints: readonly DecomposedConstraint[];

  totalGasUsed = 0;
  totalEvaluations = 0;

  private gasLeft = 0;
  private paramOverlay = new Map<string, GenVal>();
  private cellOverlay = new Map<string, Map<string, GenVal>>(); // "Sheet.col" -> rowId -> val
  private dynamicOrdCache = new Map<string, string[]>();
  private mode: 'standard' | 'affine' | 'dual' = 'standard';

  constructor(
    private readonly ctx: SolverContext,
    private readonly problem: AnalyzedProblem,
    private readonly limits: SolverLimits,
  ) {
    this.vars = problem.vars;
    this.sense = problem.goal?.kind ?? 'satisfy';
    this.ineqConstraints = problem.constraints.filter((c) => c.kind === 'ineq' || c.kind === 'indicator');
    this.eqConstraints = problem.constraints.filter((c) => c.kind === 'eq');
    this.numIneq = this.ineqConstraints.length;
    this.numEq = this.eqConstraints.length;
  }

  hasGas(): boolean {
    return this.totalGasUsed < this.limits.solveGasBudget && this.totalEvaluations < this.limits.maxSolveEvaluations;
  }

  private resetOverlays(): void {
    this.paramOverlay.clear();
    this.cellOverlay.clear();
    this.dynamicOrdCache.clear();
  }

  private shadowOrderedRows(sheetName: string): string[] {
    const sh = this.ctx.sheets.get(sheetName)!;
    if (!sh.orderedBy) return this.ctx.orderedRows(sh);
    const key = `${sheetName}.${sh.orderedBy}`;
    const ovMap = this.cellOverlay.get(key);
    if (!ovMap || this.mode !== 'standard') return this.ctx.orderedRows(sh);
    const cached = this.dynamicOrdCache.get(sheetName);
    if (cached) return cached;
    const baseRows = sh.rows;
    const ins = new Map(baseRows.map((id, i) => [id, i]));
    const sorted = [...baseRows].sort((a, b) => {
      const va = ovMap.get(a) ?? sh.data.get(sh.orderedBy!)?.get(a) ?? null;
      const vb = ovMap.get(b) ?? sh.data.get(sh.orderedBy!)?.get(b) ?? null;
      const tie = ins.get(a)! - ins.get(b)!;
      if (va === null || vb === null || isError(va) || isError(vb)) {
        const na = va === null || isError(va) ? 1 : 0;
        const nb = vb === null || isError(vb) ? 1 : 0;
        return na - nb || tie;
      }
      if ((typeof va === 'number' && typeof vb === 'number') || (typeof va === 'string' && typeof vb === 'string')) {
        return (va < vb ? -1 : va > vb ? 1 : 0) || tie;
      }
      return tie;
    });
    this.dynamicOrdCache.set(sheetName, sorted);
    return sorted;
  }

  private seedVars(x: readonly number[]): void {
    const n = this.vars.length;
    for (let i = 0; i < n; i++) {
      const v = this.vars[i]!;
      const numVal = x[i]!;
      let gv: GenVal;
      if (this.mode === 'affine') {
        gv = affineVar(i);
      } else if (this.mode === 'dual') {
        gv = dualVar(numVal, i, n);
      } else {
        gv = decodeVarValue(v, numVal);
      }
      if (v.paramName !== undefined) {
        this.paramOverlay.set(v.paramName, gv);
      } else if (v.sheet !== undefined && v.colName !== undefined && v.rowId !== undefined) {
        const key = `${v.sheet}.${v.colName}`;
        let colMap = this.cellOverlay.get(key);
        if (!colMap) {
          colMap = new Map();
          this.cellOverlay.set(key, colMap);
        }
        colMap.set(v.rowId, gv);
      }
    }
  }

  private computeActiveSubgraph(): void {
    for (const node of this.problem.activeOrder) {
      const info = this.ctx.formulaInfo(node);
      if (!info) continue;
      if (info.sheet !== undefined) {
        const sh = this.ctx.sheets.get(info.sheet)!;
        const colName = node.slice(info.sheet.length + 1);
        const colMap = new Map<string, GenVal>();
        this.cellOverlay.set(node, colMap);
        const ids = this.shadowOrderedRows(sh.name);
        for (const id of ids) {
          const ov = sh.overrides.get(colName)?.get(id);
          if (ov !== undefined) {
            colMap.set(id, ov);
          } else {
            colMap.set(id, this.ev(info.expr, { sheet: sh.name, row: id }));
          }
        }
      } else {
        this.paramOverlay.set(node, this.ev(info.expr, {}));
      }
    }
  }

  private constraintEnv(c: DecomposedConstraint): ShadowEnv {
    if (c.sheet !== undefined && c.rowId !== undefined) {
      if (c.lambdaParam !== undefined) {
        return { locals: new Map([[c.lambdaParam, ref(c.sheet, c.rowId)]]) };
      }
      return { sheet: c.sheet, row: c.rowId };
    }
    return {};
  }

  evaluate(x: readonly number[]): TrialResult {
    this.mode = 'standard';
    this.resetOverlays();
    this.totalEvaluations++;
    const budget = Math.min(this.ctx.limits.gasPerEvaluation, this.limits.solveGasBudget - this.totalGasUsed);
    this.gasLeft = budget;
    let hasError = false;
    let rawObjective: number | null = null;
    let objective: number | null = null;
    const ineqResiduals: number[] = [];
    const eqResiduals: number[] = [];

    try {
      this.seedVars(x);
      this.computeActiveSubgraph();

      const g = this.problem.goal;
      if (g?.expr) {
        const val = this.ev(g.expr, {}) as Value;
        if (isError(val) || typeof val !== 'number' || !Number.isFinite(val)) {
          hasError = true;
        } else {
          rawObjective = val;
          if (g.kind === 'minimize') {
            objective = val;
          } else if (g.kind === 'maximize') {
            objective = -val;
          } else if (g.kind === 'target' && g.target) {
            const tgt = this.ev(g.target, {}) as Value;
            if (isError(tgt) || typeof tgt !== 'number' || !Number.isFinite(tgt)) {
              hasError = true;
            } else {
              const diff = val - tgt;
              objective = diff * diff;
            }
          }
        }
      } else {
        objective = 0;
        rawObjective = 0;
      }

      const eps = Math.max(this.limits.tolerance * 10, 1e-6);
      for (const c of this.ineqConstraints) {
        const env = this.constraintEnv(c);
        if (c.kind === 'indicator') {
          const v = this.ev(c.expr, env) as Value;
          if (isError(v)) {
            hasError = true;
            ineqResiduals.push(1e6);
          } else {
            ineqResiduals.push(v === true ? 0 : 1);
          }
        } else {
          const l = this.ev(c.lhs!, env) as Value;
          const r = this.ev(c.rhs!, env) as Value;
          if (
            isError(l) ||
            isError(r) ||
            typeof l !== 'number' ||
            typeof r !== 'number' ||
            !Number.isFinite(l) ||
            !Number.isFinite(r)
          ) {
            hasError = true;
            ineqResiduals.push(1e6);
          } else {
            ineqResiduals.push(l - r + (c.strict ? eps : 0));
          }
        }
      }

      for (const c of this.eqConstraints) {
        const env = this.constraintEnv(c);
        const l = this.ev(c.lhs!, env) as Value;
        const r = this.ev(c.rhs!, env) as Value;
        if (
          isError(l) ||
          isError(r) ||
          typeof l !== 'number' ||
          typeof r !== 'number' ||
          !Number.isFinite(l) ||
          !Number.isFinite(r)
        ) {
          hasError = true;
          eqResiduals.push(1e6);
        } else {
          eqResiduals.push(l - r);
        }
      }
    } catch (e) {
      if (e instanceof GasExhausted) {
        hasError = true;
      } else {
        throw e;
      }
    }

    const gasUsed = Math.max(0, budget - this.gasLeft);
    this.totalGasUsed += gasUsed;
    return { objective, rawObjective, ineqResiduals, eqResiduals, hasError, gasUsed };
  }

  /** Evaluate 1D root residual f(x) - target(x) directly (signed) for Brent root finding. */
  evaluateRootResidual(xVal: number): { residual: number | null; rawObjective: number | null; hasError: boolean } {
    this.mode = 'standard';
    this.resetOverlays();
    this.totalEvaluations++;
    const budget = Math.min(this.ctx.limits.gasPerEvaluation, this.limits.solveGasBudget - this.totalGasUsed);
    this.gasLeft = budget;
    let residual: number | null = null;
    let rawObjective: number | null = null;
    let hasError = false;
    try {
      this.seedVars([xVal]);
      this.computeActiveSubgraph();
      const g = this.problem.goal;
      if (g?.expr && g.target) {
        const v = this.ev(g.expr, {}) as Value;
        const t = this.ev(g.target, {}) as Value;
        if (
          isError(v) ||
          isError(t) ||
          typeof v !== 'number' ||
          typeof t !== 'number' ||
          !Number.isFinite(v) ||
          !Number.isFinite(t)
        ) {
          hasError = true;
        } else {
          rawObjective = v;
          residual = v - t;
        }
      }
    } catch (e) {
      if (e instanceof GasExhausted) hasError = true;
      else throw e;
    }
    this.totalGasUsed += Math.max(0, budget - this.gasLeft);
    return { residual, rawObjective, hasError };
  }

  /** Forward-mode AD evaluation returning values and exact gradients for smooth NLP. */
  evaluateWithGrad(x: readonly number[]): TrialGradResult {
    const n = this.vars.length;
    this.mode = 'dual';
    this.resetOverlays();
    this.totalEvaluations++;
    const budget = Math.min(this.ctx.limits.gasPerEvaluation, this.limits.solveGasBudget - this.totalGasUsed);
    this.gasLeft = budget;

    let hasError = false;
    let rawObjective: number | null = null;
    let objective: number | null = null;
    let objGrad: number[] = new Array<number>(n).fill(0);
    const ineqResiduals: number[] = [];
    const ineqGrads: number[][] = [];
    const eqResiduals: number[] = [];
    const eqGrads: number[][] = [];

    try {
      this.seedVars(x);
      this.computeActiveSubgraph();

      const g = this.problem.goal;
      if (g?.expr) {
        const d = toDual(this.ev(g.expr, {}), n);
        if (!d || !Number.isFinite(d.v)) {
          hasError = true;
        } else {
          rawObjective = d.v;
          if (g.kind === 'minimize') {
            objective = d.v;
            objGrad = Array.from(d.g);
          } else if (g.kind === 'maximize') {
            objective = -d.v;
            objGrad = Array.from(d.g, (v) => -v);
          } else if (g.kind === 'target' && g.target) {
            const td = toDual(this.ev(g.target, {}), n);
            if (!td || !Number.isFinite(td.v)) {
              hasError = true;
            } else {
              const diff = dualAdd(d, td, -1);
              objective = diff.v * diff.v;
              objGrad = Array.from(diff.g, (v) => 2 * diff.v * v);
            }
          }
        }
      } else {
        objective = 0;
        rawObjective = 0;
      }

      const eps = Math.max(this.limits.tolerance * 10, 1e-6);
      for (const c of this.ineqConstraints) {
        const env = this.constraintEnv(c);
        if (c.kind === 'indicator') {
          hasError = true;
          ineqResiduals.push(1e6);
          ineqGrads.push(new Array<number>(n).fill(0));
        } else {
          const l = toDual(this.ev(c.lhs!, env), n);
          const r = toDual(this.ev(c.rhs!, env), n);
          if (!l || !r) {
            hasError = true;
            ineqResiduals.push(1e6);
            ineqGrads.push(new Array<number>(n).fill(0));
          } else {
            const diff = dualAdd(l, r, -1);
            ineqResiduals.push(diff.v + (c.strict ? eps : 0));
            ineqGrads.push(Array.from(diff.g));
          }
        }
      }

      for (const c of this.eqConstraints) {
        const env = this.constraintEnv(c);
        const l = toDual(this.ev(c.lhs!, env), n);
        const r = toDual(this.ev(c.rhs!, env), n);
        if (!l || !r) {
          hasError = true;
          eqResiduals.push(1e6);
          eqGrads.push(new Array<number>(n).fill(0));
        } else {
          const diff = dualAdd(l, r, -1);
          eqResiduals.push(diff.v);
          eqGrads.push(Array.from(diff.g));
        }
      }
    } catch (e) {
      if (e instanceof GasExhausted) hasError = true;
      else throw e;
    }

    const gasUsed = Math.max(0, budget - this.gasLeft);
    this.totalGasUsed += gasUsed;
    return { objective, rawObjective, ineqResiduals, eqResiduals, hasError, gasUsed, objGrad, ineqGrads, eqGrads };
  }

  /** Single-pass affine-form symbolic extraction of exact LP/MILP matrices. */
  extractLinear(): LinearProblemIR | null {
    const n = this.vars.length;
    this.mode = 'affine';
    this.resetOverlays();
    const budget = Math.min(this.ctx.limits.gasPerEvaluation, this.limits.solveGasBudget - this.totalGasUsed);
    this.gasLeft = budget;

    try {
      this.seedVars(new Array<number>(n).fill(0));
      this.computeActiveSubgraph();

      const g = this.problem.goal;
      const sense: LinearProblemIR['sense'] =
        g?.kind === 'maximize' ? 'maximize' : g?.kind === 'minimize' ? 'minimize' : 'satisfy';

      const objectiveCoeffs = new Array<number>(n).fill(0);
      let objectiveOffset = 0;
      if (g?.expr && sense !== 'satisfy') {
        const a = toAffine(this.ev(g.expr, {}));
        if (!a || !Number.isFinite(a.c)) return null;
        objectiveOffset = a.c;
        for (const [idx, coeff] of a.m) {
          if (!Number.isFinite(coeff)) return null;
          objectiveCoeffs[idx] = coeff;
        }
      }

      const constraints: LinearConstraintIR[] = [];
      const eps = Math.max(this.limits.tolerance * 10, 1e-6);
      for (const c of this.problem.constraints) {
        if (c.kind === 'indicator') return null;
        const env = this.constraintEnv(c);
        const l = toAffine(this.ev(c.lhs!, env));
        const r = toAffine(this.ev(c.rhs!, env));
        if (!l || !r) return null;
        // lhs - rhs <= 0  ==>  (lhs.m - rhs.m) * x <= rhs.c - lhs.c
        const diff = affineAdd(l, r, -1);
        const coeffs: [number, number][] = [];
        for (const [idx, coeff] of diff.m) {
          if (!Number.isFinite(coeff)) return null;
          coeffs.push([idx, coeff]);
        }
        const rhs = -diff.c - (c.strict ? eps : 0);
        if (!Number.isFinite(rhs)) return null;
        constraints.push({
          source: c.source,
          ...(c.rowId !== undefined ? { rowId: c.rowId } : {}),
          coeffs,
          op: c.kind === 'eq' ? '==' : '<=',
          rhs,
        });
      }

      this.totalGasUsed += Math.max(0, budget - this.gasLeft);
      return { vars: this.vars, sense, objectiveOffset, objectiveCoeffs, constraints };
    } catch (e) {
      if (e instanceof GasExhausted) return null;
      throw e;
    }
  }

  // ---------- expression evaluation (standard + affine + dual) ----------

  private cell(sheet: string, id: string, c: string): GenVal {
    const sh = this.ctx.sheets.get(sheet)!;
    if (!sh.ids.has(id)) return err('NotFound', `${sheet} row "${id}" not found`);
    const col = sh.columns.get(c)!;
    const ovMap = this.cellOverlay.get(`${sheet}.${c}`);
    if (ovMap?.has(id)) {
      const ovVal = ovMap.get(id)!;
      if (col.refTarget && typeof ovVal === 'string') {
        const t = this.ctx.sheets.get(col.refTarget);
        return t?.ids.has(ovVal) ? ref(col.refTarget, ovVal) : err('NotFound', `${col.refTarget} "${ovVal}" not found`);
      }
      return ovVal;
    }
    const ov = sh.overrides.get(c)?.get(id);
    if (ov !== undefined) return ov;
    const v = sh.data.get(c)?.get(id);
    if (v === undefined) return null;
    if (col.refTarget && typeof v === 'string') {
      const t = this.ctx.sheets.get(col.refTarget);
      if (!t?.ids.has(v)) return err('NotFound', `${col.refTarget} "${v}" not found`);
      return ref(col.refTarget, v);
    }
    return v;
  }

  private evId(name: string, env: ShadowEnv): GenVal {
    if (env.locals?.has(name)) return env.locals.get(name)!;
    if (env.cand && this.ctx.sheets.get(env.cand.sheet)?.columns.has(name)) {
      return this.cell(env.cand.sheet, env.cand.id, name);
    }
    if (env.sheet !== undefined && env.row !== undefined && this.ctx.sheets.get(env.sheet)?.columns.has(name)) {
      return this.cell(env.sheet, env.row, name);
    }
    if ((name === 'prev' || name === 'next') && env.sheet !== undefined && env.row !== undefined) {
      const sh = this.ctx.sheets.get(env.sheet)!;
      if (sh.orderedBy) {
        const ord = this.shadowOrderedRows(sh.name);
        const i = ord.indexOf(env.row);
        if (i < 0) return null;
        const id = ord[name === 'prev' ? i - 1 : i + 1];
        return id === undefined ? null : ref(sh.name, id);
      }
    }
    if (this.paramOverlay.has(name)) return this.paramOverlay.get(name)!;
    if (this.ctx.params.has(name)) return this.ctx.values.get(name) ?? null;
    if (this.ctx.sheets.has(name)) {
      return this.shadowOrderedRows(name).map((id) => ref(name, id));
    }
    return err('NotFound', `Unknown name "${name}"`);
  }

  private member(o: GenVal, name: string): GenVal {
    if (isError(o)) return o;
    if (o === null) return null;
    if (isRef(o)) {
      const sh = this.ctx.sheets.get(o.sheet);
      return sh?.columns.has(name)
        ? this.cell(o.sheet, o.id, name)
        : err('NotFound', `${o.sheet} has no column "${name}"`);
    }
    if (Array.isArray(o)) return (o as GenVal[]).map((x) => this.member(x, name)) as unknown as GenVal;
    if (typeof o === 'object' && !isAffine(o) && !isDual(o)) {
      const r = o as ValueRecord;
      return Object.prototype.hasOwnProperty.call(r, name) ? r[name]! : null;
    }
    return err('TypeMismatch', `Cannot read "${name}"`);
  }

  private ev(e: Expr, env: ShadowEnv): GenVal {
    if (--this.gasLeft < 0) throw new GasExhausted();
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
        return env.sheet !== undefined && env.row !== undefined
          ? ref(env.sheet, env.row)
          : err('TypeMismatch', '"this" outside a row');
      case 'it':
        return env.cand ?? err('TypeMismatch', '"it" outside a filter');
      case 'un': {
        const v = this.ev(e.e, env);
        if (isError(v) || v === null) return v;
        if (e.op === '!') return typeof v === 'boolean' ? !v : err('TypeMismatch', '"!" needs a boolean');
        if (isAffine(v)) return affineScale(v, -1);
        if (isDual(v)) return dualUnary(v, -v.v, -1) ?? err('TypeMismatch', 'Invalid unary -');
        return typeof v === 'number' ? -v : err('TypeMismatch', '"-" needs a number');
      }
      case 'bin':
        return this.evBin(e.op, e.l, e.r, env);
      case 'cond':
        return this.evIf(e.c, e.a, e.b, env);
      case 'mem':
        return this.member(this.ev(e.o, env), e.name);
      case 'filter': {
        const o = this.ev(e.o, env);
        if (isError(o)) return o;
        if (!Array.isArray(o)) return err('TypeMismatch', 'Cannot filter a non-collection');
        const out: Value[] = [];
        for (const el of o as Value[]) {
          if (!isRef(el)) return err('TypeMismatch', 'Filter brackets need rows');
          const p = this.ev(e.pred, { ...env, cand: el });
          if (isError(p)) return p;
          if (p === true) out.push(el);
        }
        return out;
      }
      case 'call':
        return this.evCall(e, env);
      case 'arr':
        return e.items.map((x) => this.ev(x, env)) as unknown as GenVal;
      case 'obj': {
        const r = Object.create(null) as Record<string, GenVal>;
        for (const [k, v] of e.entries) r[k] = this.ev(v, env);
        return r as unknown as GenVal;
      }
      case 'lambda':
        return err('TypeMismatch', 'A lambda is not a value');
    }
  }

  private evIf(ce: Expr, ae: Expr, be: Expr | undefined, env: ShadowEnv): GenVal {
    const c = this.ev(ce, env);
    if (this.mode === 'affine' && isAffine(c) && c.m.size === 1 && c.c === 0) {
      // Linearize IF(boolVar, constA, constB) => constB + boolVar * (constA - constB)
      const [varIdx, coeff] = [...c.m.entries()][0]!;
      if (coeff === 1 && this.vars[varIdx]?.kind === 'boolean') {
        const a = toAffine(this.ev(ae, env));
        const b = be ? toAffine(this.ev(be, env)) : affineConst(0);
        if (a && b && a.m.size === 0 && b.m.size === 0) {
          return affineAdd(b, affineScale(affineVar(varIdx), a.c - b.c));
        }
      }
      return err('TypeMismatch', 'Non-affine IF condition');
    }
    if (isError(c) || c === null) return c;
    if (typeof c !== 'boolean') return err('TypeMismatch', 'Condition must be boolean');
    return c ? this.ev(ae, env) : be ? this.ev(be, env) : null;
  }

  private evBin(op: string, le: Expr, re: Expr, env: ShadowEnv): GenVal {
    if (op === '&&' || op === '||') {
      const l = this.ev(le, env);
      if (isError(l)) return l;
      if (l !== null && typeof l !== 'boolean') return err('TypeMismatch', `"${op}" needs booleans`);
      if (op === '&&' && l === false) return false;
      if (op === '||' && l === true) return true;
      const r = this.ev(re, env);
      if (isError(r)) return r;
      if (r !== null && typeof r !== 'boolean') return err('TypeMismatch', `"${op}" needs booleans`);
      return l === null ? (r === (op === '||') ? r : null) : r;
    }
    if (op === '??') {
      return this.ev(le, env) ?? this.ev(re, env);
    }
    const l = this.ev(le, env);
    const r = this.ev(re, env);
    if (isError(l)) return l;
    if (isError(r)) return r;

    if (this.mode === 'affine' && (isAffine(l) || isAffine(r))) {
      const la = toAffine(l);
      const ra = toAffine(r);
      if (!la || !ra) return err('TypeMismatch', `Non-affine "${op}"`);
      if (op === '+') return affineAdd(la, ra, 1);
      if (op === '-') return affineAdd(la, ra, -1);
      if (op === '*') {
        if (la.m.size === 0) return affineScale(ra, la.c);
        if (ra.m.size === 0) return affineScale(la, ra.c);
        return err('TypeMismatch', 'Nonlinear multiplication');
      }
      if (op === '/') {
        if (ra.m.size === 0 && ra.c !== 0) return affineScale(la, 1 / ra.c);
        return err('TypeMismatch', 'Nonlinear division');
      }
      return err('TypeMismatch', `Non-affine operator "${op}"`);
    }

    if (this.mode === 'dual' && (isDual(l) || isDual(r))) {
      const n = this.vars.length;
      const ld = toDual(l, n);
      const rd = toDual(r, n);
      if (!ld || !rd) return err('TypeMismatch', `Non-differentiable "${op}"`);
      if (op === '+') return dualAdd(ld, rd, 1);
      if (op === '-') return dualAdd(ld, rd, -1);
      if (op === '*') return dualMul(ld, rd);
      if (op === '/') return dualDiv(ld, rd) ?? err('DivideByZero', 'Division by zero');
      if (op === '**') return dualPow(ld, rd) ?? err('LimitExceeded', 'Invalid **');
      return err('TypeMismatch', `Non-differentiable operator "${op}"`);
    }

    const lv = l as Value;
    const rv = r as Value;
    if (op === '==' || op === '!=') {
      const eq = deepEqual(lv, rv);
      return op === '==' ? eq : !eq;
    }
    if (lv === null || rv === null) return null;
    if (op === '<' || op === '<=' || op === '>' || op === '>=') {
      if (!((typeof lv === 'number' && typeof rv === 'number') || (typeof lv === 'string' && typeof rv === 'string')))
        return err('TypeMismatch', `Cannot compare ${typeof lv} with ${typeof rv}`);
      return op === '<' ? lv < rv : op === '<=' ? lv <= rv : op === '>' ? lv > rv : lv >= rv;
    }
    if (op === '+' && typeof lv === 'string' && typeof rv === 'string') return lv + rv;
    if (typeof lv !== 'number' || typeof rv !== 'number')
      return err('TypeMismatch', `Cannot apply "${op}" to ${typeof lv} and ${typeof rv}`);
    switch (op) {
      case '+':
        return lv + rv;
      case '-':
        return lv - rv;
      case '*':
        return lv * rv;
      case '/':
        return rv === 0 ? err('DivideByZero', 'Division by zero') : lv / rv;
      case '%':
        return rv === 0 ? err('DivideByZero', 'Modulo by zero') : lv % rv;
      case '**': {
        const v = lv ** rv;
        return Number.isFinite(v) ? v : err('LimitExceeded', 'Result of ** is not finite');
      }
    }
    return err('TypeMismatch', `Unknown operator ${op}`);
  }

  private flattenGen(args: readonly GenVal[]): GenVal[] {
    const out: GenVal[] = [];
    for (const a of args) {
      if (Array.isArray(a)) out.push(...(a as GenVal[]));
      else out.push(a);
    }
    return out;
  }

  private evCall(e: CallExpr, env: ShadowEnv): GenVal {
    const callee = e.callee;
    if (callee.t === 'mem' && (callee.name === 'where' || callee.name === 'map')) {
      const coll = this.ev(callee.o, env);
      if (isError(coll)) return coll;
      if (!Array.isArray(coll)) return err('TypeMismatch', `.${callee.name}() needs a collection`);
      const lam = e.args[0];
      if (lam?.t !== 'lambda') return err('TypeMismatch', 'Expected a lambda');
      const out: GenVal[] = [];
      for (const el of coll as Value[]) {
        const v = this.ev(lam.body, { ...env, locals: new Map(env.locals ?? []).set(lam.param, el) });
        if (callee.name === 'map') out.push(v);
        else if (isError(v)) return v;
        else if (v === true) out.push(el);
      }
      return out as unknown as GenVal;
    }
    if (callee.t !== 'id') return err('TypeMismatch', 'Not callable');
    const fn = callee.name.toUpperCase();
    const a = e.args;

    switch (fn) {
      case 'IF':
        if (a.length < 2) return err('TypeMismatch', 'IF needs a condition and a value');
        return this.evIf(a[0]!, a[1]!, a[2], env);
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
          if (typeof v !== 'boolean') return err('TypeMismatch', `${fn} needs booleans`);
          if (fn === 'AND' && !v) return false;
          if (fn === 'OR' && v) return true;
        }
        return sawNull ? null : fn === 'AND';
      }
      case 'TRY': {
        if (a.length !== 2) return err('TypeMismatch', 'try needs an expression and a fallback');
        const v = this.ev(a[0]!, env);
        return isError(v) ? this.ev(a[1]!, env) : v;
      }
      case 'SWITCH': {
        if (!a[0]) return err('TypeMismatch', 'SWITCH needs a value');
        const x = this.ev(a[0], env);
        if (isError(x)) return x;
        let i = 1;
        for (; i + 1 < a.length; i += 2) {
          const k = this.ev(a[i]!, env);
          if (deepEqual(x as Value, k as Value)) return this.ev(a[i + 1]!, env);
        }
        return i < a.length ? this.ev(a[i]!, env) : null;
      }
      case 'ALL':
      case 'ANY': {
        if (a.length !== 2) return err('TypeMismatch', `${fn} needs a collection and a predicate`);
        const coll = this.ev(a[0]!, env);
        if (isError(coll)) return coll;
        if (!Array.isArray(coll)) return err('TypeMismatch', `${fn} needs a collection`);
        const pred = a[1]!;
        let sawNull = false;
        for (const el of coll as Value[]) {
          const v =
            pred.t === 'lambda'
              ? this.ev(pred.body, { ...env, locals: new Map(env.locals ?? []).set(pred.param, el) })
              : isRef(el)
                ? this.ev(pred, { ...env, cand: el })
                : this.ev(pred, env);
          if (isError(v)) return v;
          if (v === null) {
            sawNull = true;
            continue;
          }
          if (typeof v !== 'boolean') return err('TypeMismatch', `${fn} predicate must be boolean`);
          if (fn === 'ALL' && !v) return false;
          if (fn === 'ANY' && v) return true;
        }
        return sawNull ? null : fn === 'ALL';
      }
      case 'NO_OVERLAP':
      case 'CUMULATIVE': {
        const expected = fn === 'NO_OVERLAP' ? 3 : 5;
        if (a.length !== expected) return err('TypeMismatch', `${fn} expects ${expected} arguments`);
        const coll = this.ev(a[0]!, env);
        if (isError(coll)) return coll;
        if (!Array.isArray(coll)) return err('TypeMismatch', `${fn} needs a collection`);
        const evalRowArg = (arg: Expr, el: Value): Value => {
          const r =
            arg.t === 'lambda'
              ? this.ev(arg.body, { ...env, locals: new Map(env.locals ?? []).set(arg.param, el) })
              : isRef(el)
                ? this.ev(arg, { ...env, cand: el })
                : this.ev(arg, env);
          return r as Value;
        };
        const intervals: { s: number; d: number; q: number }[] = [];
        for (const el of coll as Value[]) {
          const sv = evalRowArg(a[1]!, el);
          const dv = evalRowArg(a[2]!, el);
          if (isError(sv)) return sv;
          if (isError(dv)) return dv;
          if (sv === null || dv === null) continue;
          if (typeof sv !== 'number' || typeof dv !== 'number')
            return err('TypeMismatch', `${fn} start and duration must be numbers`);
          let q = 1;
          if (fn === 'CUMULATIVE') {
            const qv = evalRowArg(a[3]!, el);
            if (isError(qv)) return qv;
            if (qv === null) continue;
            if (typeof qv !== 'number') return err('TypeMismatch', 'CUMULATIVE demand must be a number');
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
        const capV = this.ev(a[4]!, env) as Value;
        if (isError(capV)) return capV;
        if (typeof capV !== 'number') return err('TypeMismatch', 'CUMULATIVE capacity must be a number');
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
        if (a.length !== 2) return err('TypeMismatch', 'LOOKUP needs a sheet and a key');
        const coll = this.ev(a[0]!, env),
          key = this.ev(a[1]!, env);
        if (isError(coll)) return coll;
        if (isError(key)) return key;
        if (!Array.isArray(coll)) return err('TypeMismatch', 'LOOKUP needs a sheet');
        const k = textOf(key);
        const hit = (coll as Value[]).find((x) => isRef(x) && x.id === k);
        return hit ?? err('NotFound', `No row with key "${k}"`);
      }
    }

    const evArgs = a.map((x) => this.ev(x, env));

    // Affine mode aggregates
    if (this.mode === 'affine' && (fn === 'SUM' || fn === 'AVG')) {
      const items = this.flattenGen(evArgs);
      let acc = affineConst(0);
      let count = 0;
      for (const item of items) {
        if (isError(item)) return item;
        if (item === null) continue;
        const af = toAffine(item);
        if (!af) return err('TypeMismatch', `Non-affine argument to ${fn}`);
        acc = affineAdd(acc, af, 1);
        count++;
      }
      if (fn === 'AVG') {
        if (count === 0) return err('DivideByZero', 'AVG of no values');
        return affineScale(acc, 1 / count);
      }
      return acc;
    }

    // Dual mode differentiable functions
    if (this.mode === 'dual') {
      const n = this.vars.length;
      if (fn === 'SUM' || fn === 'AVG') {
        const items = this.flattenGen(evArgs);
        let acc = dualConst(0, n);
        let count = 0;
        for (const item of items) {
          if (isError(item)) return item;
          if (item === null) continue;
          const d = toDual(item, n);
          if (!d) return err('TypeMismatch', `Expected numbers in ${fn}`);
          acc = dualAdd(acc, d, 1);
          count++;
        }
        if (fn === 'AVG') {
          if (count === 0) return err('DivideByZero', 'AVG of no values');
          return dualDiv(acc, dualConst(count, n)) ?? err('DivideByZero', 'AVG of no values');
        }
        return acc;
      }
      const d0 = evArgs[0] !== undefined ? toDual(evArgs[0], n) : null;
      if (fn === 'SQRT' && d0) {
        if (d0.v <= 0) return err('TypeMismatch', 'SQRT domain');
        const s = Math.sqrt(d0.v);
        return dualUnary(d0, s, 0.5 / s) ?? err('TypeMismatch', 'SQRT domain');
      }
      if (fn === 'EXP' && d0) {
        const ex = Math.exp(d0.v);
        return dualUnary(d0, ex, ex) ?? err('LimitExceeded', 'EXP overflow');
      }
      if (fn === 'LN' && d0) {
        if (d0.v <= 0) return err('TypeMismatch', 'LN domain');
        return dualUnary(d0, Math.log(d0.v), 1 / d0.v) ?? err('TypeMismatch', 'LN domain');
      }
      if (fn === 'LOG' && d0) {
        if (d0.v <= 0) return err('TypeMismatch', 'LOG domain');
        const base = evArgs[1] !== undefined ? toDual(evArgs[1], n) : dualConst(10, n);
        if (!base || base.v <= 0 || base.v === 1) return err('TypeMismatch', 'LOG base');
        const lnB = Math.log(base.v);
        return dualUnary(d0, Math.log(d0.v) / lnB, 1 / (d0.v * lnB)) ?? err('TypeMismatch', 'LOG domain');
      }
      if (fn === 'POW' && d0 && evArgs[1] !== undefined) {
        const d1 = toDual(evArgs[1], n);
        if (d1) return dualPow(d0, d1) ?? err('LimitExceeded', 'POW domain');
      }
      if (fn === 'PMT' && evArgs.length >= 3) {
        const rate = toDual(evArgs[0]!, n);
        const nper = toDual(evArgs[1]!, n);
        const pv = toDual(evArgs[2]!, n);
        const fv = evArgs[3] !== undefined ? toDual(evArgs[3], n) : dualConst(0, n);
        const type = evArgs[4] !== undefined ? toDual(evArgs[4], n) : dualConst(0, n);
        if (rate && nper && pv && fv && type) {
          if (Math.abs(rate.v) < 1e-12) {
            const num = dualAdd(pv, fv, 1);
            const neg = dualUnary(num, -num.v, -1);
            return neg ? (dualDiv(neg, nper) ?? err('DivideByZero', 'PMT nper=0')) : err('TypeMismatch', 'PMT');
          }
          const onePlusR = dualAdd(dualConst(1, n), rate, 1);
          const f = dualPow(onePlusR, nper);
          if (!f) return err('LimitExceeded', 'PMT overflow');
          const pvF = dualMul(pv, f);
          const num = dualMul(rate, dualAdd(fv, pvF, 1));
          const negNum = dualUnary(num, -num.v, -1);
          const den = dualMul(dualAdd(dualConst(1, n), dualMul(rate, type), 1), dualAdd(f, dualConst(1, n), -1));
          return negNum ? (dualDiv(negNum, den) ?? err('DivideByZero', 'PMT')) : err('TypeMismatch', 'PMT');
        }
      }
    }

    const impl = STDLIB[fn];
    if (!impl) return err('NotFound', `Unknown function "${callee.name}"`);
    return impl(evArgs as Value[]);
  }
}
