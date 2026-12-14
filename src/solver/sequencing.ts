import type { ShadowEvaluator } from './shadow';
import type { BackendSolution, CpProblemIR, SolverLimits } from './types';

interface PermGroup {
  readonly varIndices: readonly number[];
  readonly baseMin: number;
}

interface ScoredSeq {
  x: number[];
  obj: number;
  rawObj: number | null;
  viol: number;
  score: number;
  feasible: boolean;
}

function totalViolation(ineq: readonly number[], eq: readonly number[]): number {
  let s = 0;
  for (const g of ineq) if (g > 0) s += g;
  for (const h of eq) s += Math.abs(h);
  return s;
}

function findPermGroups(ir: CpProblemIR): PermGroup[] {
  const groups: PermGroup[] = [];
  const used = new Set<number>();
  for (const g of ir.globals) {
    if (g.kind !== 'allDifferent' || g.varIndices.length < 3) continue;
    if (g.varIndices.some((idx) => used.has(idx))) continue;
    const first = ir.vars[g.varIndices[0]!]!;
    if (first.kind !== 'integer' || !Number.isFinite(first.min) || !Number.isFinite(first.max)) continue;
    const span = first.max - first.min + 1;
    if (span !== g.varIndices.length) continue;
    const allMatch = g.varIndices.every((idx) => {
      const v = ir.vars[idx]!;
      return v.kind === 'integer' && v.min === first.min && v.max === first.max;
    });
    if (allMatch) {
      groups.push({ varIndices: g.varIndices, baseMin: first.min });
      for (const idx of g.varIndices) used.add(idx);
    }
  }
  return groups;
}

function applyPermToVector(baseX: readonly number[], group: PermGroup, perm: readonly number[]): number[] {
  const x = [...baseX];
  for (let pos = 0; pos < perm.length; pos++) {
    const varIdx = perm[pos]!;
    x[varIdx] = group.baseMin + pos;
  }
  return x;
}

function initPerm(ir: CpProblemIR, group: PermGroup): number[] {
  // Sort varIndices by their initial value (ties broken by index) to preserve valid initial order
  return [...group.varIndices].sort((a, b) => {
    const da = ir.vars[a]!.initial - ir.vars[b]!.initial;
    return da !== 0 ? da : a - b;
  });
}

/**
 * Deterministic sequencing / routing local search (2-opt reversal, Or-opt-1 relocate, and swap)
 * over ALLDIFFERENT permutation groups, with deterministic multi-start restarts.
 */
export function solveSequencing(ir: CpProblemIR, shadow: ShadowEvaluator, limits: SolverLimits): BackendSolution {
  const groups = findPermGroups(ir);
  const tol = Math.max(limits.tolerance * 100, 1e-5);
  const penalty = 1e6;

  const evalX = (x: readonly number[]): ScoredSeq => {
    if (!shadow.hasGas()) {
      return { x: [...x], obj: Infinity, rawObj: null, viol: Infinity, score: Infinity, feasible: false };
    }
    const r = shadow.evaluate(x);
    if (r.hasError || r.objective === null) {
      return { x: [...x], obj: Infinity, rawObj: null, viol: Infinity, score: Infinity, feasible: false };
    }
    const viol = totalViolation(r.ineqResiduals, r.eqResiduals);
    const feasible = viol <= tol;
    return {
      x: [...x],
      obj: r.objective,
      rawObj: r.rawObjective,
      viol,
      score: r.objective + penalty * viol,
      feasible,
    };
  };

  const isBetter = (a: ScoredSeq, b: ScoredSeq): boolean => {
    if (a.feasible !== b.feasible) return a.feasible;
    return a.score < b.score - 1e-9;
  };

  let baseX = ir.vars.map((v) => Math.round(Math.max(v.min, Math.min(v.max, v.initial))));
  const perms = groups.map((g) => initPerm(ir, g));
  for (let gIdx = 0; gIdx < groups.length; gIdx++) {
    baseX = applyPermToVector(baseX, groups[gIdx]!, perms[gIdx]!);
  }

  let globalBest = evalX(baseX);
  let iterations = 0;

  const runLocalSearch = (startPerms: number[][], startX: number[]): ScoredSeq => {
    const curPerms = startPerms.map((p) => [...p]);
    let curX = [...startX];
    let cur = evalX(curX);

    for (; iterations < limits.maxSolveIterations && shadow.hasGas(); iterations++) {
      let improved = false;

      for (let gIdx = 0; gIdx < groups.length && shadow.hasGas(); gIdx++) {
        const group = groups[gIdx]!;
        const perm = curPerms[gIdx]!;
        const m = perm.length;

        // 1. 2-opt segment reversals
        for (let i = 0; i < m - 1 && shadow.hasGas(); i++) {
          for (let j = i + 1; j < m && shadow.hasGas(); j++) {
            const nextPerm = [...perm];
            let l = i;
            let r = j;
            while (l < r) {
              const tmp = nextPerm[l]!;
              nextPerm[l] = nextPerm[r]!;
              nextPerm[r] = tmp;
              l++;
              r--;
            }
            const candX = applyPermToVector(curX, group, nextPerm);
            const cand = evalX(candX);
            if (isBetter(cand, cur)) {
              curPerms[gIdx] = nextPerm;
              curX = candX;
              cur = cand;
              improved = true;
              break;
            }
          }
          if (improved) break;
        }
        if (improved) continue;

        // 2. Or-opt-1 relocate (move item from i to j)
        const activePerm = curPerms[gIdx]!;
        for (let i = 0; i < m && shadow.hasGas(); i++) {
          for (let j = 0; j < m && shadow.hasGas(); j++) {
            if (i === j || j === i - 1) continue;
            const nextPerm = [...activePerm];
            const [item] = nextPerm.splice(i, 1);
            nextPerm.splice(j, 0, item!);
            const candX = applyPermToVector(curX, group, nextPerm);
            const cand = evalX(candX);
            if (isBetter(cand, cur)) {
              curPerms[gIdx] = nextPerm;
              curX = candX;
              cur = cand;
              improved = true;
              break;
            }
          }
          if (improved) break;
        }
      }

      if (!improved) break;
    }

    return cur;
  };

  // Run from initial permutation
  const firstRun = runLocalSearch(perms, baseX);
  if (isBetter(firstRun, globalBest)) globalBest = firstRun;

  // Deterministic stride / reversal restarts to escape local optima
  const maxRestarts = Math.min(4, groups[0]?.varIndices.length ?? 0);
  for (let r = 1; r <= maxRestarts && shadow.hasGas() && iterations < limits.maxSolveIterations; r++) {
    let restartX = [...baseX];
    const restartPerms = groups.map((g, gIdx) => {
      const p = perms[gIdx]!;
      const m = p.length;
      const shifted = new Array<number>(m);
      if (r === 1) {
        for (let k = 0; k < m; k++) shifted[k] = p[m - 1 - k]!;
      } else {
        for (let k = 0; k < m; k++) shifted[k] = p[(k + r * Math.max(1, Math.floor(m / 3))) % m]!;
      }
      restartX = applyPermToVector(restartX, g, shifted);
      return shifted;
    });
    const res = runLocalSearch(restartPerms, restartX);
    if (isBetter(res, globalBest)) globalBest = res;
  }

  if (globalBest.feasible) {
    return {
      status: shadow.hasGas() ? 'optimal' : 'feasible',
      x: globalBest.x,
      ...(globalBest.rawObj !== null ? { objectiveValue: globalBest.rawObj } : {}),
      iterations,
      evaluations: shadow.totalEvaluations,
    };
  }

  return {
    status: shadow.hasGas() ? 'infeasible' : 'limit_exceeded',
    x: globalBest.x,
    iterations,
    evaluations: shadow.totalEvaluations,
  };
}
