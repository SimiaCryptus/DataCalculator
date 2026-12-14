import type { BackendSolution, LinearProblemIR, SolverBackend } from './types';

/** Structural interface matching the `highs` npm / WASM package without taking a runtime dependency. */
export interface HighsLike {
  solve(problem: string, options?: Record<string, unknown>): HighsSolutionLike;
}

export interface HighsSolutionLike {
  Status: string;
  ObjectiveValue?: number;
  Columns?: Record<string, { Primal?: number; Dual?: number }>;
  Rows?: { Dual?: number }[];
}

/** Format a LinearProblemIR into standard CPLEX LP format accepted by HiGHS and other LP/MILP solvers. */
export function linearIrToCplexLp(ir: LinearProblemIR): string {
  const lines: string[] = [];
  const varName = (j: number): string => `x${j}`;

  lines.push(ir.sense === 'maximize' ? 'Maximize' : 'Minimize');
  const objTerms: string[] = [];
  for (let j = 0; j < ir.vars.length; j++) {
    const c = ir.objectiveCoeffs[j] ?? 0;
    if (Math.abs(c) <= 1e-15) continue;
    objTerms.push(`${c >= 0 ? '+' : '-'} ${Math.abs(c)} ${varName(j)}`);
  }
  lines.push(`  obj: ${objTerms.length ? objTerms.join(' ') : '0 x0'}`);

  lines.push('Subject To');
  ir.constraints.forEach((c, idx) => {
    const terms = c.coeffs
      .filter(([, v]) => Math.abs(v) > 1e-15)
      .map(([j, v]) => `${v >= 0 ? '+' : '-'} ${Math.abs(v)} ${varName(j)}`);
    const op = c.op === '==' ? '=' : c.op;
    lines.push(`  c${idx}: ${terms.length ? terms.join(' ') : '0 x0'} ${op} ${c.rhs}`);
  });

  lines.push('Bounds');
  for (let j = 0; j < ir.vars.length; j++) {
    const v = ir.vars[j]!;
    const lo = Number.isFinite(v.min) ? String(v.min) : '-inf';
    const hi = Number.isFinite(v.max) ? String(v.max) : '+inf';
    lines.push(`  ${lo} <= ${varName(j)} <= ${hi}`);
  }

  const generals: string[] = [];
  const binaries: string[] = [];
  for (let j = 0; j < ir.vars.length; j++) {
    const k = ir.vars[j]!.kind;
    if (k === 'boolean') binaries.push(varName(j));
    else if (k === 'integer') generals.push(varName(j));
  }
  if (generals.length) {
    lines.push('Generals');
    lines.push(`  ${generals.join(' ')}`);
  }
  if (binaries.length) {
    lines.push('Binaries');
    lines.push(`  ${binaries.join(' ')}`);
  }
  lines.push('End');
  return `${lines.join('\n')}\n`;
}

/**
 * Create a pluggable `SolverBackend` wrapping an external `highs` (WASM) instance.
 * Keeps DataCalculator's core bundle 100% zero-dependency while enabling industrial-scale LP/MILP solving.
 */
export function createHighsBackend(highs: HighsLike): SolverBackend {
  return {
    name: 'highs-wasm',
    supports: ['lp', 'milp'],
    solveLinear(ir: LinearProblemIR): BackendSolution {
      const lp = linearIrToCplexLp(ir);
      const res = highs.solve(lp);
      const st = res.Status.toLowerCase();
      if (st.includes('infeasible')) return { status: 'infeasible' };
      if (st.includes('unbounded')) return { status: 'unbounded' };
      if (!st.includes('optimal') && !st.includes('feasible')) {
        return { status: 'error', message: `HiGHS status: ${res.Status}` };
      }
      const x = ir.vars.map((_, j) => res.Columns?.[`x${j}`]?.Primal ?? 0);
      const reducedCosts = ir.vars.map((_, j) => res.Columns?.[`x${j}`]?.Dual ?? 0);
      const duals = ir.constraints.map((_, i) => res.Rows?.[i]?.Dual ?? 0);
      return {
        status: st.includes('optimal') ? 'optimal' : 'feasible',
        x,
        ...(res.ObjectiveValue !== undefined ? { objectiveValue: res.ObjectiveValue + ir.objectiveOffset } : {}),
        reducedCosts,
        duals,
      };
    },
  };
}
