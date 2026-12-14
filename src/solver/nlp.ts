import type { ShadowEvaluator } from './shadow';
import type { BackendSolution, SolverLimits } from './types';

function projectBox(x: number[], mins: readonly number[], maxs: readonly number[]): number[] {
  const out = new Array<number>(x.length);
  for (let i = 0; i < x.length; i++) {
    out[i] = Math.max(mins[i]!, Math.min(maxs[i]!, x[i]!));
  }
  return out;
}

function maxViolation(ineq: readonly number[], eq: readonly number[]): number {
  let v = 0;
  for (const g of ineq) if (g > v) v = g;
  for (const h of eq) {
    const ah = Math.abs(h);
    if (ah > v) v = ah;
  }
  return v;
}

/**
 * Smooth continuous NLP solver using Forward-Mode Automatic Differentiation (dual numbers)
 * with Projected Barzilai-Borwein gradient descent and Augmented Lagrangian multipliers.
 */
export function solveSmoothNlp(shadow: ShadowEvaluator, limits: SolverLimits): BackendSolution {
  const n = shadow.vars.length;
  const mins = shadow.vars.map((v) => (Number.isFinite(v.min) ? v.min : -1e12));
  const maxs = shadow.vars.map((v) => (Number.isFinite(v.max) ? v.max : 1e12));
  const tol = Math.max(limits.tolerance, 1e-7);

  let x = projectBox(
    shadow.vars.map((v) => v.initial),
    mins,
    maxs,
  );

  const hasConstraints = shadow.numIneq > 0 || shadow.numEq > 0;
  const lambda = new Float64Array(shadow.numEq); // equality multipliers
  const mu = new Float64Array(shadow.numIneq); // inequality multipliers >= 0
  let rho = 10.0;

  let totalIter = 0;
  let bestFeasibleX: number[] | undefined;
  let bestFeasibleObj = Infinity;

  const evalAugLag = (
    cand: readonly number[],
  ): { val: number; grad: number[]; viol: number; rawObj: number | null; obj: number | null; ok: boolean } => {
    const r = shadow.evaluateWithGrad(cand);
    if (r.hasError || r.objective === null) {
      return { val: Infinity, grad: new Array<number>(n).fill(0), viol: Infinity, rawObj: null, obj: null, ok: false };
    }
    let val = r.objective;
    const grad = [...r.objGrad];

    for (let j = 0; j < shadow.numEq; j++) {
      const hj = r.eqResiduals[j]!;
      const mult = lambda[j]! + rho * hj;
      val += lambda[j]! * hj + 0.5 * rho * hj * hj;
      const gj = r.eqGrads[j]!;
      for (let k = 0; k < n; k++) grad[k] = grad[k]! + mult * gj[k]!;
    }
    for (let i = 0; i < shadow.numIneq; i++) {
      const gi = r.ineqResiduals[i]!;
      const shifted = mu[i]! + rho * gi;
      if (shifted > 0) {
        val += (shifted * shifted - mu[i]! * mu[i]!) / (2 * rho);
        const gGrad = r.ineqGrads[i]!;
        for (let k = 0; k < n; k++) grad[k] = grad[k]! + shifted * gGrad[k]!;
      } else {
        val -= (mu[i]! * mu[i]!) / (2 * rho);
      }
    }

    const viol = maxViolation(r.ineqResiduals, r.eqResiduals);
    if (viol <= tol * 10 && r.objective < bestFeasibleObj) {
      bestFeasibleObj = r.objective;
      bestFeasibleX = [...cand];
    }
    return { val, grad, viol, rawObj: r.rawObjective, obj: r.objective, ok: true };
  };

  const maxOuter = hasConstraints ? 25 : 1;
  const maxInner = hasConstraints
    ? Math.max(40, Math.floor(limits.maxSolveIterations / 10))
    : limits.maxSolveIterations;
  let prevViol = Infinity;

  for (let outer = 0; outer < maxOuter && shadow.hasGas(); outer++) {
    let cur = evalAugLag(x);
    if (!cur.ok) {
      return {
        status: bestFeasibleX ? 'feasible' : 'error',
        ...(bestFeasibleX ? { x: bestFeasibleX } : {}),
        iterations: totalIter,
        evaluations: shadow.totalEvaluations,
      };
    }

    let prevX: number[] | undefined;
    let prevG: number[] | undefined;

    for (let inner = 0; inner < maxInner && shadow.hasGas(); inner++) {
      totalIter++;

      // Projected gradient norm check for stationarity
      let pgNormSq = 0;
      for (let i = 0; i < n; i++) {
        const stepped = Math.max(mins[i]!, Math.min(maxs[i]!, x[i]! - cur.grad[i]!));
        const d = stepped - x[i]!;
        pgNormSq += d * d;
      }
      if (Math.sqrt(pgNormSq) <= tol * (1 + Math.abs(cur.val))) break;

      // Barzilai-Borwein initial step size
      let alpha = 1.0;
      if (prevX && prevG) {
        let sDotS = 0;
        let sDotY = 0;
        for (let i = 0; i < n; i++) {
          const si = x[i]! - prevX[i]!;
          const yi = cur.grad[i]! - prevG[i]!;
          sDotS += si * si;
          sDotY += si * yi;
        }
        if (sDotY > 1e-14 && sDotS > 0) {
          alpha = Math.max(1e-8, Math.min(1e4, sDotS / sDotY));
        }
      } else {
        const gNorm = Math.sqrt(cur.grad.reduce((acc, v) => acc + v * v, 0));
        if (gNorm > 1) alpha = 1 / gNorm;
      }

      // Projected Armijo backtracking line search
      let accepted = false;
      let nextX = x;
      let nextCur = cur;
      for (let ls = 0; ls < 24 && shadow.hasGas(); ls++) {
        const cand = new Array<number>(n);
        let dirDotGrad = 0;
        for (let i = 0; i < n; i++) {
          cand[i] = Math.max(mins[i]!, Math.min(maxs[i]!, x[i]! - alpha * cur.grad[i]!));
          dirDotGrad += (cand[i]! - x[i]!) * cur.grad[i]!;
        }
        if (Math.abs(dirDotGrad) <= 1e-16) break;
        const evalCand = evalAugLag(cand);
        if (evalCand.ok && evalCand.val <= cur.val + 1e-4 * dirDotGrad) {
          nextX = cand;
          nextCur = evalCand;
          accepted = true;
          break;
        }
        alpha *= 0.4;
      }

      if (!accepted) break;
      prevX = x;
      prevG = cur.grad;
      x = nextX;
      cur = nextCur;
    }

    if (!hasConstraints) break;

    // Evaluate raw residuals at x for multiplier update
    const check = shadow.evaluate(x);
    if (check.hasError) break;
    const viol = maxViolation(check.ineqResiduals, check.eqResiduals);
    if (viol <= tol * 10 && check.objective !== null && check.objective < bestFeasibleObj) {
      bestFeasibleObj = check.objective;
      bestFeasibleX = [...x];
    }

    if (viol <= tol * 10 && outer >= 2) break;

    // Update multipliers
    for (let j = 0; j < shadow.numEq; j++) {
      lambda[j] = lambda[j]! + rho * check.eqResiduals[j]!;
    }
    for (let i = 0; i < shadow.numIneq; i++) {
      mu[i] = Math.max(0, mu[i]! + rho * check.ineqResiduals[i]!);
    }
    if (viol > 0.25 * prevViol) {
      rho = Math.min(rho * 4, 1e8);
    }
    prevViol = viol;
  }

  const finalCheck = shadow.evaluate(bestFeasibleX ?? x);
  const finalViol = finalCheck.hasError ? Infinity : maxViolation(finalCheck.ineqResiduals, finalCheck.eqResiduals);
  const feasible = !finalCheck.hasError && finalViol <= Math.max(tol * 100, 1e-5);

  if (feasible) {
    return {
      status: 'optimal',
      x: bestFeasibleX ?? x,
      ...(finalCheck.rawObjective !== null ? { objectiveValue: finalCheck.rawObjective } : {}),
      iterations: totalIter,
      evaluations: shadow.totalEvaluations,
    };
  }

  return {
    status: shadow.hasGas() ? 'infeasible' : 'limit_exceeded',
    ...(bestFeasibleX ? { x: bestFeasibleX } : {}),
    iterations: totalIter,
    evaluations: shadow.totalEvaluations,
  };
}
