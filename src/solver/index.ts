import type { Diagnostic, Value } from '../core/types';
import { formatExpr } from '../language/format';
import type { Workbook } from '../engine/workbook';
import { analyzeProblem, decodeVarValue, type AnalyzedProblem } from './analyze';
import { solveBlackbox } from './blackbox';
import { solveBranchAndBound } from './branchBound';
import { solveBrentMin, solveBrentRoot } from './brent';
import { solveCp } from './cp';
import { solveSmoothNlp } from './nlp';
import { solveSequencing } from './sequencing';
import { ShadowEvaluator } from './shadow';
import { solveSimplex } from './simplex';
import {
  DEFAULT_SOLVER_LIMITS,
  type BackendSolution,
  type ConstraintReport,
  type ProblemClass,
  type SolveOptions,
  type SolveResult,
  type SolveStatus,
  type SolverLimits,
} from './types';

export * from './types';
export {
  analyzeProblem,
  decodeVarValue,
  encodeVarValue,
  extractCpProblem,
  type AnalyzedProblem,
  type ExprClass,
} from './analyze';
export { createHighsBackend, linearIrToCplexLp, type HighsLike, type HighsSolutionLike } from './highsAdapter';
export { createCpSatBackend, type CpSatLike, type CpSatSolutionLike } from './cpSatAdapter';

function buildResult(
  wb: Workbook,
  problem: AnalyzedProblem,
  shadow: ShadowEvaluator,
  limits: SolverLimits,
  solverName: string,
  sol: BackendSolution,
  initialValues: Record<string, Value>,
  initialObj: number | null,
  extraDiags: Diagnostic[],
  autoApply: boolean,
): SolveResult {
  const diagnostics: Diagnostic[] = [...problem.diagnostics, ...extraDiags];
  const values: Record<string, Value> = {};
  const x = sol.x;
  let status: SolveStatus = sol.status;

  if (x?.length === problem.vars.length) {
    for (let i = 0; i < problem.vars.length; i++) {
      const v = problem.vars[i]!;
      values[v.path] = decodeVarValue(v, x[i]!);
    }
  }

  // Independent verification of winning solution against shadow evaluator
  let finalObj: number | null = sol.objectiveValue ?? null;
  const constraints: ConstraintReport[] = [];

  if (x?.length === problem.vars.length) {
    const check = shadow.evaluate(x);
    if (!check.hasError && check.rawObjective !== null) {
      finalObj = check.rawObjective;
    }
    const tol = Math.max(limits.tolerance * 100, 1e-5);
    let ineqIdx = 0;
    let eqIdx = 0;
    let anyViolated = false;

    for (let ci = 0; ci < problem.constraints.length; ci++) {
      const c = problem.constraints[ci]!;
      const dual = sol.duals?.[ci];
      if (c.kind === 'eq') {
        const res = check.eqResiduals[eqIdx++] ?? 0;
        const ok = !check.hasError && Math.abs(res) <= tol;
        if (!ok) anyViolated = true;
        constraints.push({
          source: c.source,
          ...(c.rowId !== undefined ? { rowId: c.rowId } : {}),
          ok,
          residual: res,
          slack: 0,
          ...(dual !== undefined ? { dual } : {}),
        });
      } else {
        const res = check.ineqResiduals[ineqIdx++] ?? 0;
        const ok = !check.hasError && res <= tol;
        if (!ok) anyViolated = true;
        constraints.push({
          source: c.source,
          ...(c.rowId !== undefined ? { rowId: c.rowId } : {}),
          ok,
          residual: res,
          slack: Math.max(0, -res),
          ...(dual !== undefined ? { dual } : {}),
        });
      }
    }

    if ((status === 'optimal' || status === 'feasible') && (check.hasError || anyViolated)) {
      status = 'infeasible';
    }
  }

  const apply = (): void => {
    if (Object.keys(values).length === 0) return;
    wb.batch(() => {
      for (const [path, val] of Object.entries(values)) {
        wb.set(path, val);
      }
    });
  };

  if (autoApply && (status === 'optimal' || status === 'feasible')) {
    apply();
  }

  const sensitivity: SolveResult['sensitivity'] =
    sol.reducedCosts || sol.duals || sol.mipGap !== undefined
      ? {
          ...(sol.reducedCosts
            ? {
                reducedCosts: Object.fromEntries(problem.vars.map((v, i) => [v.path, sol.reducedCosts![i] ?? 0])),
              }
            : {}),
          ...(sol.duals
            ? {
                shadowPrices: Object.fromEntries(problem.constraints.map((c, i) => [c.source, sol.duals![i] ?? 0])),
              }
            : {}),
          ...(sol.mipGap !== undefined ? { mipGap: sol.mipGap } : {}),
        }
      : undefined;

  const g = problem.goal;
  const objective: SolveResult['objective'] = g
    ? {
        kind: g.kind,
        ...(g.expr ? { expr: formatExpr(g.expr) } : {}),
        initialValue: initialObj,
        value: finalObj,
      }
    : undefined;

  return {
    status,
    problemClass: problem.problemClass,
    solver: solverName,
    ...(objective ? { objective } : {}),
    values,
    initialValues,
    constraints,
    ...(sensitivity ? { sensitivity } : {}),
    stats: {
      evaluations: shadow.totalEvaluations + (sol.evaluations ?? 0),
      iterations: sol.iterations ?? 0,
      gasUsed: shadow.totalGasUsed,
      ...(sol.branchNodes !== undefined ? { branchNodes: sol.branchNodes } : {}),
    },
    diagnostics,
    apply,
  };
}

function dispatchBuiltin(
  problem: AnalyzedProblem,
  shadow: ShadowEvaluator,
  limits: SolverLimits,
): { solverName: string; sol: BackendSolution } {
  const cls: ProblemClass = problem.problemClass;
  switch (cls) {
    case '1d-root':
      return { solverName: 'brent-root', sol: solveBrentRoot(shadow, problem.vars[0]!, limits) };
    case '1d-opt':
      return { solverName: 'brent-min', sol: solveBrentMin(shadow, problem.vars[0]!, limits) };
    case 'lp': {
      const ir = shadow.extractLinear();
      if (ir) return { solverName: 'simplex-2phase', sol: solveSimplex(ir, limits) };
      return { solverName: 'lbfgs-alm', sol: solveSmoothNlp(shadow, limits) };
    }
    case 'milp': {
      const ir = shadow.extractLinear();
      if (ir) return { solverName: 'bnb-simplex', sol: solveBranchAndBound(ir, limits) };
      return { solverName: 'pattern-halton', sol: solveBlackbox(shadow, limits) };
    }
    case 'nlp-smooth':
      return { solverName: 'lbfgs-alm', sol: solveSmoothNlp(shadow, limits) };
    case 'cp':
      if (problem.cp) return { solverName: 'cp-fd', sol: solveCp(problem.cp, shadow, limits) };
      return { solverName: 'blackbox-halton', sol: solveBlackbox(shadow, limits) };
    case 'sequencing':
      if (problem.cp) return { solverName: 'seq-2opt', sol: solveSequencing(problem.cp, shadow, limits) };
      return { solverName: 'blackbox-halton', sol: solveBlackbox(shadow, limits) };
    case 'blackbox':
      return { solverName: 'blackbox-halton', sol: solveBlackbox(shadow, limits) };
  }
}

export function solveWorkbook(wb: Workbook, opts: SolveOptions = {}): SolveResult {
  const ctx = wb._solverContext();
  const limits: SolverLimits = { ...DEFAULT_SOLVER_LIMITS, ...opts.limits };
  const problem = analyzeProblem(ctx, opts);
  const shadow = new ShadowEvaluator(ctx, problem, limits);

  const initialValues: Record<string, Value> = {};
  for (const v of problem.vars) {
    initialValues[v.path] = decodeVarValue(v, v.initial);
  }
  const initEval = problem.vars.length > 0 ? shadow.evaluate(problem.vars.map((v) => v.initial)) : null;
  const initialObj = initEval && !initEval.hasError ? initEval.rawObjective : null;

  const hasErrors = problem.diagnostics.some((d) => d.severity === 'error');
  if (hasErrors) {
    return buildResult(wb, problem, shadow, limits, 'none', { status: 'error' }, initialValues, initialObj, [], false);
  }
  if (problem.vars.length === 0) {
    const diag: Diagnostic = {
      severity: 'error',
      phase: 'solver',
      code: 'DC6007-no-variables',
      message: 'No active decision variables to solve',
    };
    return buildResult(
      wb,
      problem,
      shadow,
      limits,
      'none',
      { status: 'error' },
      initialValues,
      initialObj,
      [diag],
      false,
    );
  }

  const autoApply = opts.apply !== false;

  if (opts.backend?.supports.includes(problem.problemClass)) {
    const b = opts.backend;
    if ((problem.problemClass === 'lp' || problem.problemClass === 'milp') && b.solveLinear) {
      const ir = shadow.extractLinear();
      if (ir) {
        const res = b.solveLinear(ir, limits, opts.signal);
        if (!(res instanceof Promise)) {
          return buildResult(wb, problem, shadow, limits, b.name, res, initialValues, initialObj, [], autoApply);
        }
      }
    } else if ((problem.problemClass === 'cp' || problem.problemClass === 'sequencing') && b.solveCp && problem.cp) {
      const res = b.solveCp(problem.cp, shadow, limits, opts.signal);
      if (!(res instanceof Promise)) {
        return buildResult(wb, problem, shadow, limits, b.name, res, initialValues, initialObj, [], autoApply);
      }
    } else if (b.solveGeneral) {
      const res = b.solveGeneral(shadow, limits, opts.signal);
      if (!(res instanceof Promise)) {
        return buildResult(wb, problem, shadow, limits, b.name, res, initialValues, initialObj, [], autoApply);
      }
    }
  }

  const { solverName, sol } = dispatchBuiltin(problem, shadow, limits);
  return buildResult(wb, problem, shadow, limits, solverName, sol, initialValues, initialObj, [], autoApply);
}

export async function solveWorkbookAsync(wb: Workbook, opts: SolveOptions = {}): Promise<SolveResult> {
  if (opts.signal?.aborted) {
    const ctx = wb._solverContext();
    const limits: SolverLimits = { ...DEFAULT_SOLVER_LIMITS, ...opts.limits };
    const problem = analyzeProblem(ctx, opts);
    const shadow = new ShadowEvaluator(ctx, problem, limits);
    const initialValues: Record<string, Value> = {};
    for (const v of problem.vars) initialValues[v.path] = decodeVarValue(v, v.initial);
    return buildResult(
      wb,
      problem,
      shadow,
      limits,
      'cancelled',
      { status: 'limit_exceeded', message: 'Solve aborted' },
      initialValues,
      null,
      [],
      false,
    );
  }

  const ctx = wb._solverContext();
  const limits: SolverLimits = { ...DEFAULT_SOLVER_LIMITS, ...opts.limits };
  const problem = analyzeProblem(ctx, opts);
  const shadow = new ShadowEvaluator(ctx, problem, limits);

  const initialValues: Record<string, Value> = {};
  for (const v of problem.vars) initialValues[v.path] = decodeVarValue(v, v.initial);
  const initEval = problem.vars.length > 0 ? shadow.evaluate(problem.vars.map((v) => v.initial)) : null;
  const initialObj = initEval && !initEval.hasError ? initEval.rawObjective : null;

  const hasErrors = problem.diagnostics.some((d) => d.severity === 'error');
  if (hasErrors || problem.vars.length === 0) {
    return solveWorkbook(wb, opts);
  }

  const autoApply = opts.apply !== false;
  if (opts.backend?.supports.includes(problem.problemClass)) {
    const b = opts.backend;
    if ((problem.problemClass === 'lp' || problem.problemClass === 'milp') && b.solveLinear) {
      const ir = shadow.extractLinear();
      if (ir) {
        const sol = await b.solveLinear(ir, limits, opts.signal);
        return buildResult(wb, problem, shadow, limits, b.name, sol, initialValues, initialObj, [], autoApply);
      }
    } else if ((problem.problemClass === 'cp' || problem.problemClass === 'sequencing') && b.solveCp && problem.cp) {
      const sol = await b.solveCp(problem.cp, shadow, limits, opts.signal);
      return buildResult(wb, problem, shadow, limits, b.name, sol, initialValues, initialObj, [], autoApply);
    } else if (b.solveGeneral) {
      const sol = await b.solveGeneral(shadow, limits, opts.signal);
      return buildResult(wb, problem, shadow, limits, b.name, sol, initialValues, initialObj, [], autoApply);
    }
  }

  const { solverName, sol } = dispatchBuiltin(problem, shadow, limits);
  opts.onProgress?.({
    evaluations: shadow.totalEvaluations,
    iterations: sol.iterations ?? 0,
    ...(sol.objectiveValue !== undefined ? { bestObjective: sol.objectiveValue } : {}),
    feasible: sol.status === 'optimal' || sol.status === 'feasible',
  });
  return buildResult(wb, problem, shadow, limits, solverName, sol, initialValues, initialObj, [], autoApply);
}
