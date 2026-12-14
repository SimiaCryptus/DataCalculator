import type { Diagnostic, Value } from '../core/types';
import type { CanonicalGoal } from '../syntax/json';

export type SolveStatus =
  'optimal' | 'feasible' | 'infeasible' | 'unbounded' | 'limit_exceeded' | 'no_convergence' | 'error';

export type ProblemClass = '1d-root' | '1d-opt' | 'lp' | 'milp' | 'nlp-smooth' | 'cp' | 'sequencing' | 'blackbox';

export interface SolverLimits {
  maxSolveEvaluations: number;
  maxSolveIterations: number;
  maxBranchNodes: number;
  solveGasBudget: number;
  tolerance: number;
}

export const DEFAULT_SOLVER_LIMITS: SolverLimits = {
  maxSolveEvaluations: 10_000,
  maxSolveIterations: 1_000,
  maxBranchNodes: 2_000,
  solveGasBudget: 50_000_000,
  tolerance: 1e-7,
};

export interface DecisionVar {
  readonly index: number;
  readonly path: string;
  readonly kind: 'continuous' | 'integer' | 'boolean' | 'enum' | 'ref';
  readonly min: number;
  readonly max: number;
  readonly discreteValues?: readonly Value[];
  readonly initial: number;
  readonly type?: string;
  readonly paramName?: string;
  readonly sheet?: string;
  readonly rowId?: string;
  readonly colName?: string;
}

export interface ConstraintReport {
  readonly source: string;
  readonly rowId?: string;
  readonly ok: boolean;
  readonly residual?: number;
  readonly slack?: number;
  readonly dual?: number;
}

export interface SolveProgress {
  readonly evaluations: number;
  readonly iterations: number;
  readonly bestObjective?: number;
  readonly feasible: boolean;
}

export interface LinearConstraintIR {
  readonly source: string;
  readonly rowId?: string;
  readonly coeffs: readonly [varIndex: number, coeff: number][];
  readonly op: '<=' | '==' | '>=';
  readonly rhs: number;
}

export interface LinearProblemIR {
  readonly vars: readonly DecisionVar[];
  readonly sense: 'minimize' | 'maximize' | 'satisfy';
  readonly objectiveOffset: number;
  readonly objectiveCoeffs: readonly number[];
  readonly constraints: readonly LinearConstraintIR[];
}

export type CpGlobalConstraint =
  | { readonly kind: 'allDifferent'; readonly source: string; readonly varIndices: readonly number[] }
  | {
      readonly kind: 'noOverlap';
      readonly source: string;
      readonly items: readonly {
        readonly startVar?: number;
        readonly startConst?: number;
        readonly duration: number;
      }[];
    }
  | {
      readonly kind: 'cumulative';
      readonly source: string;
      readonly items: readonly {
        readonly startVar?: number;
        readonly startConst?: number;
        readonly duration: number;
        readonly demand: number;
      }[];
      readonly capacity: number;
    };

export interface CpBinaryConstraint {
  readonly source: string;
  readonly kind: '!=' | '==' | '<=' | '<' | '>=' | '>';
  readonly leftVar: number;
  readonly rightVar?: number;
  readonly offset: number;
}

export interface CpProblemIR {
  readonly vars: readonly DecisionVar[];
  readonly sense: 'minimize' | 'maximize' | 'satisfy';
  readonly globals: readonly CpGlobalConstraint[];
  readonly binaries: readonly CpBinaryConstraint[];
}

export interface TrialResult {
  /** Scalar objective value (always formulated as minimization internally when applicable), or null/NaN if error. */
  readonly objective: number | null;
  /** Raw evaluated goal expression value (before sign flip or target subtraction). */
  readonly rawObjective: number | null;
  /** Inequality residuals g_i(x) <= 0 (positive means violated). */
  readonly ineqResiduals: readonly number[];
  /** Equality residuals h_j(x) == 0. */
  readonly eqResiduals: readonly number[];
  /** True if any evaluated node produced an ErrorValue or non-finite number. */
  readonly hasError: boolean;
  /** Gas consumed by this single trial evaluation. */
  readonly gasUsed: number;
}

export interface TrialGradResult extends TrialResult {
  readonly objGrad: readonly number[];
  readonly ineqGrads: readonly (readonly number[])[];
  readonly eqGrads: readonly (readonly number[])[];
}

export interface TrialOracle {
  readonly vars: readonly DecisionVar[];
  readonly sense: CanonicalGoal['kind'];
  readonly numIneq: number;
  readonly numEq: number;
  evaluate(x: readonly number[]): TrialResult;
  evaluateWithGrad?(x: readonly number[]): TrialGradResult;
}

export interface BackendSolution {
  readonly status: SolveStatus;
  readonly x?: readonly number[];
  readonly objectiveValue?: number;
  readonly duals?: readonly number[];
  readonly reducedCosts?: readonly number[];
  readonly mipGap?: number;
  readonly iterations?: number;
  readonly evaluations?: number;
  readonly branchNodes?: number;
  readonly message?: string;
}

export interface SolverBackend {
  readonly name: string;
  readonly supports: readonly ProblemClass[];
  solveLinear?(
    ir: LinearProblemIR,
    limits: SolverLimits,
    signal?: AbortSignal,
  ): Promise<BackendSolution> | BackendSolution;
  solveCp?(
    ir: CpProblemIR,
    oracle: TrialOracle,
    limits: SolverLimits,
    signal?: AbortSignal,
  ): Promise<BackendSolution> | BackendSolution;
  solveGeneral?(
    oracle: TrialOracle,
    limits: SolverLimits,
    signal?: AbortSignal,
  ): Promise<BackendSolution> | BackendSolution;
}

export interface SolveOptions {
  /** Override the workbook's declared goal for this run. */
  goal?: CanonicalGoal;
  /** Restrict solving to a subset of variable paths (others stay fixed). */
  vary?: readonly string[];
  /** Hold specific variable paths fixed at their current values. */
  fix?: readonly string[];
  /** Commit solution to the workbook on success (default: true). */
  apply?: boolean;
  /** Deterministic solver resource limits. */
  limits?: Partial<SolverLimits>;
  /** Optional external backend (e.g. HiGHS WASM). */
  backend?: SolverBackend;
  /** Optional cancellation signal (solveAsync only). */
  signal?: AbortSignal;
  /** Optional progress callback (solveAsync only). */
  onProgress?: (p: SolveProgress) => void;
}

export interface SolveResult {
  readonly status: SolveStatus;
  readonly problemClass: ProblemClass;
  readonly solver: string;
  readonly objective?: {
    readonly kind: CanonicalGoal['kind'];
    readonly expr?: string;
    readonly initialValue: number | null;
    readonly value: number | null;
  };
  readonly values: Readonly<Record<string, Value>>;
  readonly initialValues: Readonly<Record<string, Value>>;
  readonly constraints: readonly ConstraintReport[];
  readonly sensitivity?: {
    readonly reducedCosts?: Readonly<Record<string, number>>;
    readonly shadowPrices?: Readonly<Record<string, number>>;
    readonly mipGap?: number;
  };
  readonly stats: {
    readonly evaluations: number;
    readonly iterations: number;
    readonly gasUsed: number;
    readonly branchNodes?: number;
  };
  readonly diagnostics: readonly Diagnostic[];
  readonly apply: () => void;
}
