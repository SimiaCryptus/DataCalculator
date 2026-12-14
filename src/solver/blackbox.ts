import type { ShadowEvaluator } from './shadow';
import type { BackendSolution, DecisionVar, SolverLimits } from './types';

const PRIMES = [2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37, 41, 43, 47, 53, 59, 61, 67, 71, 73, 79, 83, 89, 97];

/** Deterministic Halton quasi-random sequence in [0, 1). */
function halton(index: number, dim: number): number {
  const base = PRIMES[dim % PRIMES.length]!;
  let f = 1;
  let r = 0;
  let i = index;
  while (i > 0) {
    f /= base;
    r += f * (i % base);
    i = Math.floor(i / base);
  }
  return r;
}

function clampVar(v: DecisionVar, val: number): number {
  const lo = Number.isFinite(v.min) ? v.min : -1e9;
  const hi = Number.isFinite(v.max) ? v.max : 1e9;
  let c = Math.max(lo, Math.min(hi, val));
  if (v.kind === 'boolean') c = c >= 0.5 ? 1 : 0;
  else if (v.kind === 'integer' || v.kind === 'enum') c = Math.round(c);
  return c;
}

function totalViolation(ineq: readonly number[], eq: readonly number[]): number {
  let s = 0;
  for (const g of ineq) if (g > 0) s += g;
  for (const h of eq) s += Math.abs(h);
  return s;
}

interface ScoredPoint {
  x: number[];
  obj: number;
  viol: number;
  score: number;
  feasible: boolean;
}

/**
 * Deterministic derivative-free solver for nonsmooth, discrete, and mixed-integer nonlinear models.
 * Uses Halton low-discrepancy multi-start + Nelder-Mead (continuous) / Pattern Search (mixed/discrete).
 */
export function solveBlackbox(shadow: ShadowEvaluator, limits: SolverLimits): BackendSolution {
  const vars = shadow.vars;
  const n = vars.length;
  const tol = Math.max(limits.tolerance, 1e-6);
  const hasDiscrete = vars.some((v) => v.kind !== 'continuous');
  const penalty = 1e6;

  const evalPoint = (rawX: readonly number[]): ScoredPoint => {
    const x = rawX.map((val, i) => clampVar(vars[i]!, val));
    if (!shadow.hasGas()) {
      return { x, obj: Infinity, viol: Infinity, score: Infinity, feasible: false };
    }
    const r = shadow.evaluate(x);
    if (r.hasError || r.objective === null) {
      return { x, obj: Infinity, viol: Infinity, score: Infinity, feasible: false };
    }
    const viol = totalViolation(r.ineqResiduals, r.eqResiduals);
    const feasible = viol <= tol * 10;
    const score = r.objective + penalty * viol;
    return { x, obj: r.objective, viol, score, feasible };
  };

  let best: ScoredPoint = evalPoint(vars.map((v) => v.initial));
  let iterations = 0;

  const updateBest = (p: ScoredPoint): void => {
    if (p.feasible && !best.feasible) {
      best = p;
    } else if (p.feasible === best.feasible && p.score < best.score) {
      best = p;
    }
  };

  // Generate deterministic Halton multi-start seeds
  const starts: number[][] = [best.x];
  const nSamples = Math.min(24, Math.max(6, n * 4));
  const sampled: ScoredPoint[] = [];
  for (let s = 1; s <= nSamples && shadow.hasGas(); s++) {
    const pt = vars.map((v, d) => {
      const h = halton(s, d);
      if (Number.isFinite(v.min) && Number.isFinite(v.max)) {
        return clampVar(v, v.min + h * (v.max - v.min));
      }
      const center = v.initial;
      const span = Math.max(10, Math.abs(center) * 2);
      return clampVar(v, center + (h - 0.5) * span);
    });
    const sp = evalPoint(pt);
    updateBest(sp);
    sampled.push(sp);
  }
  sampled.sort((a, b) => a.score - b.score);
  for (let k = 0; k < Math.min(3, sampled.length); k++) {
    starts.push(sampled[k]!.x);
  }

  if (!hasDiscrete && n >= 1) {
    // Nelder-Mead Simplex from top starts
    for (const startX of starts) {
      if (!shadow.hasGas()) break;
      const simplex: ScoredPoint[] = [evalPoint(startX)];
      for (let i = 0; i < n && shadow.hasGas(); i++) {
        const v = vars[i]!;
        const span =
          Number.isFinite(v.min) && Number.isFinite(v.max)
            ? (v.max - v.min) * 0.1
            : Math.max(1, Math.abs(startX[i]!) * 0.1);
        const pt = [...startX];
        pt[i] = clampVar(v, pt[i]! + (pt[i]! + span <= v.max ? span : -span));
        simplex.push(evalPoint(pt));
      }
      if (simplex.length < n + 1) break;

      const maxNmIter = Math.min(Math.floor(limits.maxSolveIterations / starts.length), 250);
      for (let it = 0; it < maxNmIter && shadow.hasGas(); it++) {
        iterations++;
        simplex.sort((a, b) => a.score - b.score);
        updateBest(simplex[0]!);

        const spread = simplex[n]!.score - simplex[0]!.score;
        if (spread <= tol && simplex[0]!.feasible) break;

        // Centroid of best n vertices
        const centroid = new Array<number>(n).fill(0);
        for (let k = 0; k < n; k++) {
          for (let j = 0; j < n; j++) centroid[j] = centroid[j]! + simplex[k]!.x[j]! / n;
        }

        const worst = simplex[n]!;
        // Reflect
        const reflX = centroid.map((c, j) => c + (c - worst.x[j]!));
        const refl = evalPoint(reflX);
        if (refl.score < simplex[0]!.score) {
          const expX = centroid.map((c, j) => c + 2 * (refl.x[j]! - c));
          const exp = evalPoint(expX);
          simplex[n] = exp.score < refl.score ? exp : refl;
        } else if (refl.score < simplex[n - 1]!.score) {
          simplex[n] = refl;
        } else {
          // Contract
          const contX = centroid.map((c, j) => c + 0.5 * (worst.x[j]! - c));
          const cont = evalPoint(contX);
          if (cont.score < worst.score) {
            simplex[n] = cont;
          } else {
            // Shrink toward best
            for (let k = 1; k <= n && shadow.hasGas(); k++) {
              const shX = simplex[0]!.x.map((b, j) => b + 0.5 * (simplex[k]!.x[j]! - b));
              simplex[k] = evalPoint(shX);
            }
          }
        }
      }
    }
  } else {
    // Pattern / Coordinate Search for discrete & mixed-integer problems
    for (const startX of starts) {
      if (!shadow.hasGas()) break;
      let cur = evalPoint(startX);
      updateBest(cur);

      const steps = vars.map((v) => {
        if (v.kind === 'boolean' || v.kind === 'enum') return 1;
        if (Number.isFinite(v.min) && Number.isFinite(v.max)) {
          const span = (v.max - v.min) * 0.25;
          return v.kind === 'integer' ? Math.max(1, Math.round(span)) : Math.max(tol, span);
        }
        return v.kind === 'integer' ? 4 : 1;
      });

      const maxPatIter = Math.min(Math.floor(limits.maxSolveIterations / starts.length), 200);
      for (let it = 0; it < maxPatIter && shadow.hasGas(); it++) {
        iterations++;
        let improved = false;

        for (let i = 0; i < n && shadow.hasGas(); i++) {
          const v = vars[i]!;
          if (v.kind === 'boolean') {
            const alt = [...cur.x];
            alt[i] = cur.x[i]! >= 0.5 ? 0 : 1;
            const cand = evalPoint(alt);
            if (cand.score < cur.score - tol) {
              cur = cand;
              updateBest(cur);
              improved = true;
            }
          } else if (v.kind === 'enum' && v.discreteValues) {
            for (let k = 0; k < v.discreteValues.length && shadow.hasGas(); k++) {
              if (k === Math.round(cur.x[i]!)) continue;
              const alt = [...cur.x];
              alt[i] = k;
              const cand = evalPoint(alt);
              if (cand.score < cur.score - tol) {
                cur = cand;
                updateBest(cur);
                improved = true;
              }
            }
          } else {
            const step = steps[i]!;
            for (const dir of [1, -1]) {
              const alt = [...cur.x];
              const nextVal = clampVar(v, cur.x[i]! + dir * step);
              if (nextVal === cur.x[i]!) continue;
              alt[i] = nextVal;
              const cand = evalPoint(alt);
              if (cand.score < cur.score - tol) {
                cur = cand;
                updateBest(cur);
                improved = true;
                break;
              }
            }
          }
        }

        if (!improved) {
          let anyShrinkable = false;
          for (let i = 0; i < n; i++) {
            const v = vars[i]!;
            if (v.kind === 'continuous' && steps[i]! > tol) {
              steps[i] = steps[i]! * 0.5;
              anyShrinkable = true;
            } else if (v.kind === 'integer' && steps[i]! > 1) {
              steps[i] = Math.max(1, Math.floor(steps[i]! * 0.5));
              anyShrinkable = true;
            }
          }
          if (!anyShrinkable) break;
        }
      }
    }
  }

  if (best.feasible) {
    return {
      status: shadow.hasGas() ? 'optimal' : 'feasible',
      x: best.x,
      iterations,
      evaluations: shadow.totalEvaluations,
    };
  }

  return {
    status: shadow.hasGas() ? 'infeasible' : 'limit_exceeded',
    x: best.x,
    iterations,
    evaluations: shadow.totalEvaluations,
  };
}
