import { solveSimplex } from './simplex';
import type { BackendSolution, LinearProblemIR, SolverLimits } from './types';

interface BbNode {
  readonly id: number;
  readonly bounds: readonly { min: number; max: number }[];
  readonly boundObj: number; // LP relaxation bound (in minimization sign)
}

/**
 * Deterministic Branch-and-Bound MILP solver backed by Two-Phase Simplex.
 * Uses best-bound node selection and most-fractional variable branching.
 */
export function solveBranchAndBound(ir: LinearProblemIR, limits: SolverLimits): BackendSolution {
  const intIndices: number[] = [];
  for (let j = 0; j < ir.vars.length; j++) {
    const k = ir.vars[j]!.kind;
    if (k === 'integer' || k === 'boolean') intIndices.push(j);
  }
  if (intIndices.length === 0) {
    return solveSimplex(ir, limits);
  }

  const tol = Math.max(limits.tolerance, 1e-6);
  const senseSign = ir.sense === 'maximize' ? -1 : 1; // internal minimization
  const rootBounds = ir.vars.map((v) => ({ min: v.min, max: v.max }));

  const rootSol = solveSimplex(ir, limits, rootBounds);
  if (rootSol.status !== 'optimal' || !rootSol.x) {
    return { ...rootSol, branchNodes: 1 };
  }

  const findBranchVar = (x: readonly number[]): number => {
    let bestVar = -1;
    let bestFrac = -1;
    for (const j of intIndices) {
      const val = x[j]!;
      const frac = Math.abs(val - Math.round(val));
      if (frac > tol && frac > bestFrac + 1e-12) {
        bestFrac = frac;
        bestVar = j;
      }
    }
    return bestVar;
  };

  let totalIter = rootSol.iterations ?? 0;
  const rootBranch = findBranchVar(rootSol.x);
  if (rootBranch < 0) {
    return {
      ...rootSol,
      x: rootSol.x.map((val, j) => (intIndices.includes(j) ? Math.round(val) : val)),
      mipGap: 0,
      branchNodes: 1,
    };
  }

  let bestMinObj = Infinity;
  let bestX: number[] | undefined;
  let nextNodeId = 1;
  let explored = 1;

  const queue: BbNode[] = [];
  const pushChildren = (
    bounds: readonly { min: number; max: number }[],
    x: readonly number[],
    parentBound: number,
    branchVar: number,
  ): void => {
    const val = x[branchVar]!;
    const fl = Math.floor(val);
    const ce = Math.ceil(val);

    if (fl >= bounds[branchVar]!.min - tol) {
      const left = bounds.map((b, idx) => (idx === branchVar ? { min: b.min, max: Math.min(b.max, fl) } : b));
      queue.push({ id: nextNodeId++, bounds: left, boundObj: parentBound });
    }
    if (ce <= bounds[branchVar]!.max + tol) {
      const right = bounds.map((b, idx) => (idx === branchVar ? { min: Math.max(b.min, ce), max: b.max } : b));
      queue.push({ id: nextNodeId++, bounds: right, boundObj: parentBound });
    }
  };

  pushChildren(rootBounds, rootSol.x, (rootSol.objectiveValue ?? 0) * senseSign, rootBranch);

  let hitNodeLimit = false;

  while (queue.length > 0) {
    if (explored >= limits.maxBranchNodes) {
      hitNodeLimit = true;
      break;
    }

    // Best-bound selection with deterministic ID tie-break
    let pickIdx = 0;
    for (let i = 1; i < queue.length; i++) {
      const a = queue[i]!;
      const b = queue[pickIdx]!;
      if (a.boundObj < b.boundObj - 1e-12 || (Math.abs(a.boundObj - b.boundObj) <= 1e-12 && a.id < b.id)) {
        pickIdx = i;
      }
    }
    const node = queue.splice(pickIdx, 1)[0]!;

    // Bound pruning
    if (node.boundObj >= bestMinObj - tol) continue;

    explored++;
    const sol = solveSimplex(ir, limits, node.bounds);
    totalIter += sol.iterations ?? 0;

    if (sol.status === 'infeasible' || !sol.x) continue;
    if (sol.status === 'unbounded') {
      return { status: 'unbounded', iterations: totalIter, evaluations: 0, branchNodes: explored };
    }
    if (sol.status !== 'optimal') continue;

    const minObj = (sol.objectiveValue ?? 0) * senseSign;
    if (minObj >= bestMinObj - tol) continue;

    const bVar = findBranchVar(sol.x);
    if (bVar < 0) {
      bestMinObj = minObj;
      bestX = sol.x.map((val, j) => (intIndices.includes(j) ? Math.round(val) : val));
      if (ir.sense === 'satisfy') break;
    } else {
      pushChildren(node.bounds, sol.x, minObj, bVar);
    }
  }

  if (!bestX) {
    return {
      status: hitNodeLimit ? 'limit_exceeded' : 'infeasible',
      iterations: totalIter,
      evaluations: 0,
      branchNodes: explored,
    };
  }

  let mipGap = 0;
  if (hitNodeLimit && queue.length > 0) {
    let bestRemaining = bestMinObj;
    for (const q of queue) {
      if (q.boundObj < bestRemaining) bestRemaining = q.boundObj;
    }
    const denom = Math.max(1, Math.abs(bestMinObj));
    mipGap = Math.max(0, (bestMinObj - bestRemaining) / denom);
  }

  return {
    status: hitNodeLimit ? 'feasible' : 'optimal',
    x: bestX,
    objectiveValue: ir.sense === 'satisfy' ? 0 : bestMinObj * senseSign,
    mipGap,
    iterations: totalIter,
    evaluations: 0,
    branchNodes: explored,
  };
}
