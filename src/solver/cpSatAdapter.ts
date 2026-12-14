import type { BackendSolution, CpProblemIR, SolverBackend, SolverLimits, TrialOracle } from './types';

/** Structural interface for an external CP-SAT / CP solver (e.g. OR-Tools CP-SAT WASM). */
export interface CpSatSolutionLike {
  readonly status: 'OPTIMAL' | 'FEASIBLE' | 'INFEASIBLE' | 'MODEL_INVALID' | 'UNKNOWN';
  readonly values?: readonly number[];
  readonly objectiveValue?: number;
  readonly branches?: number;
}

export interface CpSatLike {
  solveCp(ir: CpProblemIR, limits: SolverLimits): Promise<CpSatSolutionLike> | CpSatSolutionLike;
}

/**
 * Create a pluggable `SolverBackend` wrapping an external CP-SAT solver without adding runtime dependencies.
 */
export function createCpSatBackend(solver: CpSatLike): SolverBackend {
  const mapResult = (res: CpSatSolutionLike): BackendSolution => {
    switch (res.status) {
      case 'OPTIMAL':
        return {
          status: 'optimal',
          ...(res.values ? { x: res.values } : {}),
          ...(res.objectiveValue !== undefined ? { objectiveValue: res.objectiveValue } : {}),
          ...(res.branches !== undefined ? { branchNodes: res.branches } : {}),
        };
      case 'FEASIBLE':
        return {
          status: 'feasible',
          ...(res.values ? { x: res.values } : {}),
          ...(res.objectiveValue !== undefined ? { objectiveValue: res.objectiveValue } : {}),
          ...(res.branches !== undefined ? { branchNodes: res.branches } : {}),
        };
      case 'INFEASIBLE':
        return { status: 'infeasible' };
      case 'MODEL_INVALID':
        return { status: 'error', message: 'CP-SAT reported MODEL_INVALID' };
      case 'UNKNOWN':
        return { status: 'limit_exceeded' };
    }
  };

  return {
    name: 'cp-sat',
    supports: ['cp', 'sequencing'],
    solveCp(ir: CpProblemIR, _oracle: TrialOracle, limits: SolverLimits): Promise<BackendSolution> | BackendSolution {
      const out = solver.solveCp(ir, limits);
      return out instanceof Promise ? out.then(mapResult) : mapResult(out);
    },
  };
}
