import type { ShadowEvaluator } from './shadow';
import type { BackendSolution, DecisionVar, SolverLimits } from './types';

const GOLDEN = 0.3819660112501051; // (3 - sqrt(5)) / 2

/**
 * 1D root finding for `goal target(expr, targetExpr)` using Brent's method
 * (inverse quadratic interpolation + secant + bisection fallback).
 */
export function solveBrentRoot(shadow: ShadowEvaluator, v: DecisionVar, limits: SolverLimits): BackendSolution {
  const tol = limits.tolerance;
  const lo = Number.isFinite(v.min) ? v.min : -1e12;
  const hi = Number.isFinite(v.max) ? v.max : 1e12;
  const clamp = (x: number): number => Math.max(lo, Math.min(hi, x));

  const f = (x: number): number | null => {
    if (!shadow.hasGas()) return null;
    const r = shadow.evaluateRootResidual(x);
    return r.hasError ? null : r.residual;
  };

  const x0 = clamp(v.initial);
  const f0 = f(x0);
  if (f0 !== null && Math.abs(f0) <= tol) {
    return { status: 'optimal', x: [x0], iterations: 0, evaluations: shadow.totalEvaluations };
  }

  // Build candidate bracket points deterministically
  let a = x0;
  let b = x0;
  let fa = f0;
  let fb = f0;
  let bracketed = false;

  if (Number.isFinite(v.min) && Number.isFinite(v.max)) {
    const samples = 16;
    let prevX = v.min;
    let prevF = f(prevX);
    if (prevF !== null && Math.abs(prevF) <= tol) {
      return { status: 'optimal', x: [prevX], iterations: 0, evaluations: shadow.totalEvaluations };
    }
    for (let i = 1; i <= samples; i++) {
      const curX = v.min + ((v.max - v.min) * i) / samples;
      const curF = f(curX);
      if (curF !== null && Math.abs(curF) <= tol) {
        return { status: 'optimal', x: [curX], iterations: 0, evaluations: shadow.totalEvaluations };
      }
      if (prevF !== null && curF !== null && Math.sign(prevF) !== Math.sign(curF)) {
        a = prevX;
        fa = prevF;
        b = curX;
        fb = curF;
        bracketed = true;
        break;
      }
      if (curF !== null) {
        prevX = curX;
        prevF = curF;
      }
    }
  } else {
    // Expand geometrically around x0 in both directions
    let step = Math.max(1, Math.abs(x0) * 0.25);
    let leftX = x0;
    let leftF = f0;
    let rightX = x0;
    let rightF = f0;
    for (let k = 0; k < 40 && shadow.hasGas(); k++) {
      const candR = clamp(x0 + step);
      const fr = f(candR);
      if (fr !== null) {
        if (Math.abs(fr) <= tol) {
          return { status: 'optimal', x: [candR], iterations: k, evaluations: shadow.totalEvaluations };
        }
        if (rightF !== null && Math.sign(rightF) !== Math.sign(fr)) {
          a = rightX;
          fa = rightF;
          b = candR;
          fb = fr;
          bracketed = true;
          break;
        }
        rightX = candR;
        rightF = fr;
      }
      const candL = clamp(x0 - step);
      const fl = f(candL);
      if (fl !== null) {
        if (Math.abs(fl) <= tol) {
          return { status: 'optimal', x: [candL], iterations: k, evaluations: shadow.totalEvaluations };
        }
        if (leftF !== null && Math.sign(leftF) !== Math.sign(fl)) {
          a = candL;
          fa = fl;
          b = leftX;
          fb = leftF;
          bracketed = true;
          break;
        }
        leftX = candL;
        leftF = fl;
      }
      step *= 2;
    }
  }

  // Fallback for tangent roots (e.g. (x - 3)^2 == 0) or unattainable targets: minimize residual^2
  if (!bracketed || fa === null || fb === null) {
    const minRes = solveBrentMin(shadow, v, limits);
    if (minRes.x?.length === 1) {
      const r = shadow.evaluateRootResidual(minRes.x[0]!);
      if (!r.hasError && r.residual !== null && Math.abs(r.residual) <= Math.max(tol * 100, 1e-5)) {
        return { ...minRes, status: 'optimal' };
      }
    }
    return {
      status: shadow.hasGas() ? 'infeasible' : 'limit_exceeded',
      ...(minRes.x ? { x: minRes.x } : {}),
      iterations: minRes.iterations ?? 0,
      evaluations: shadow.totalEvaluations,
      message: 'Could not bracket a sign change for target goal within variable bounds',
    };
  }

  // Standard Brent's root-finding algorithm
  let c = a;
  let fc = fa;
  let d = b - a;
  let e = d;
  let iter = 0;

  for (; iter < limits.maxSolveIterations && shadow.hasGas(); iter++) {
    if ((fb > 0 && fc > 0) || (fb < 0 && fc < 0)) {
      c = a;
      fc = fa;
      d = b - a;
      e = d;
    }
    if (Math.abs(fc) < Math.abs(fb)) {
      a = b;
      b = c;
      c = a;
      fa = fb;
      fb = fc;
      fc = fa;
    }
    const tol1 = 2 * Number.EPSILON * Math.abs(b) + 0.5 * tol;
    const m = 0.5 * (c - b);
    if (Math.abs(fb) <= tol || Math.abs(m) <= tol1) {
      return { status: 'optimal', x: [b], iterations: iter, evaluations: shadow.totalEvaluations };
    }
    if (Math.abs(e) >= tol1 && Math.abs(fa) > Math.abs(fb)) {
      let p: number;
      let q: number;
      const s = fb / fa;
      if (a === c) {
        p = 2 * m * s;
        q = 1 - s;
      } else {
        const q0 = fa / fc;
        const r = fb / fc;
        p = s * (2 * m * q0 * (q0 - r) - (b - a) * (r - 1));
        q = (q0 - 1) * (r - 1) * (s - 1);
      }
      if (p > 0) q = -q;
      else p = -p;
      if (2 * p < Math.min(3 * m * q - Math.abs(tol1 * q), Math.abs(e * q))) {
        e = d;
        d = p / q;
      } else {
        d = m;
        e = m;
      }
    } else {
      d = m;
      e = m;
    }
    a = b;
    fa = fb;
    b += Math.abs(d) > tol1 ? d : m > 0 ? tol1 : -tol1;
    const nextF = f(b);
    if (nextF === null) {
      return {
        status: shadow.hasGas() ? 'no_convergence' : 'limit_exceeded',
        x: [a],
        iterations: iter,
        evaluations: shadow.totalEvaluations,
      };
    }
    fb = nextF;
  }

  return {
    status: Math.abs(fb) <= tol * 100 ? 'optimal' : shadow.hasGas() ? 'no_convergence' : 'limit_exceeded',
    x: [b],
    iterations: iter,
    evaluations: shadow.totalEvaluations,
  };
}

/**
 * 1D bounded minimization using Brent's parabolic interpolation + golden-section search.
 */
export function solveBrentMin(shadow: ShadowEvaluator, v: DecisionVar, limits: SolverLimits): BackendSolution {
  const tol = Math.max(limits.tolerance, 1e-8);
  const f = (x: number): number => {
    if (!shadow.hasGas()) return Infinity;
    const r = shadow.evaluate([x]);
    return r.hasError || r.objective === null ? Infinity : r.objective;
  };

  let a: number;
  let b: number;
  if (Number.isFinite(v.min) && Number.isFinite(v.max)) {
    // Deterministic 10-interval scan to pick the best unimodal basin inside [min, max]
    const nGrid = 10;
    const xs: number[] = [];
    const fs: number[] = [];
    let bestIdx = 0;
    for (let i = 0; i <= nGrid; i++) {
      const xi = v.min + ((v.max - v.min) * i) / nGrid;
      const fi = f(xi);
      xs.push(xi);
      fs.push(fi);
      if (fi < fs[bestIdx]!) bestIdx = i;
    }
    a = xs[Math.max(0, bestIdx - 1)]!;
    b = xs[Math.min(nGrid, bestIdx + 1)]!;
  } else {
    // Bracket minimum around v.initial
    const lo = Number.isFinite(v.min) ? v.min : -1e9;
    const hi = Number.isFinite(v.max) ? v.max : 1e9;
    const clamp = (x: number): number => Math.max(lo, Math.min(hi, x));
    let x1 = clamp(v.initial);
    let f1 = f(x1);
    let step = Math.max(1, Math.abs(x1) * 0.25);
    let x2 = clamp(x1 + step);
    let f2 = f(x2);
    if (f2 > f1) {
      step = -step;
      x2 = clamp(x1 + step);
      f2 = f(x2);
    }
    let x0 = x1 - step;
    for (let k = 0; k < 30 && f2 < f1 && shadow.hasGas(); k++) {
      x0 = x1;
      x1 = x2;
      f1 = f2;
      step *= 2;
      x2 = clamp(x1 + step);
      f2 = f(x2);
      if (x2 === x1) break;
    }
    a = clamp(Math.min(x0, x2));
    b = clamp(Math.max(x0, x2));
    if (a === b) {
      a = clamp(x1 - 1);
      b = clamp(x1 + 1);
    }
  }

  let x = a + GOLDEN * (b - a);
  let w = x;
  let vx = x;
  let fx = f(x);
  let fw = fx;
  let fv = fx;
  let d = 0;
  let e = 0;
  let iter = 0;

  for (; iter < limits.maxSolveIterations && shadow.hasGas(); iter++) {
    const xm = 0.5 * (a + b);
    const tol1 = Math.sqrt(Number.EPSILON) * Math.abs(x) + tol / 3;
    const tol2 = 2 * tol1;
    if (Math.abs(x - xm) <= tol2 - 0.5 * (b - a)) {
      return {
        status: Number.isFinite(fx) ? 'optimal' : 'error',
        x: [x],
        iterations: iter,
        evaluations: shadow.totalEvaluations,
      };
    }
    let u: number;
    if (Math.abs(e) > tol1) {
      const r = (x - w) * (fx - fv);
      let q = (x - vx) * (fx - fw);
      let p = (x - vx) * q - (x - w) * r;
      q = 2 * (q - r);
      if (q > 0) p = -p;
      else q = -q;
      const eTemp = e;
      e = d;
      if (Math.abs(p) < Math.abs(0.5 * q * eTemp) && p > q * (a - x) && p < q * (b - x)) {
        d = p / q;
        u = x + d;
        if (u - a < tol2 || b - u < tol2) d = x < xm ? tol1 : -tol1;
      } else {
        e = x >= xm ? a - x : b - x;
        d = GOLDEN * e;
      }
    } else {
      e = x >= xm ? a - x : b - x;
      d = GOLDEN * e;
    }
    u = Math.abs(d) >= tol1 ? x + d : x + (d >= 0 ? tol1 : -tol1);
    const fu = f(u);
    if (fu <= fx) {
      if (u >= x) a = x;
      else b = x;
      vx = w;
      fv = fw;
      w = x;
      fw = fx;
      x = u;
      fx = fu;
    } else {
      if (u < x) a = u;
      else b = u;
      if (fu <= fw || w === x) {
        vx = w;
        fv = fw;
        w = u;
        fw = fu;
      } else if (fu <= fv || vx === x || vx === w) {
        vx = u;
        fv = fu;
      }
    }
  }

  return {
    status: Number.isFinite(fx) ? (shadow.hasGas() ? 'optimal' : 'limit_exceeded') : 'error',
    x: [x],
    iterations: iter,
    evaluations: shadow.totalEvaluations,
  };
}
