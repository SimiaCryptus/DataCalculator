import type { BackendSolution, LinearProblemIR, SolverLimits } from './types';

const EPS = 1e-9;

interface VarTransform {
  kind: 'shifted' | 'reflected' | 'free';
  colPos: number;
  colNeg?: number;
  offset: number;
}

/**
 * Deterministic Two-Phase Simplex solver with Bland's anti-cycling rule.
 * Handles arbitrary variable bounds (lower, upper, box, free), <=, >=, == constraints,
 * and returns exact primal solution, dual shadow prices, and reduced costs.
 */
export function solveSimplex(
  ir: LinearProblemIR,
  limits: SolverLimits,
  boundOverrides?: readonly { min: number; max: number }[],
): BackendSolution {
  const n = ir.vars.length;
  const senseSign = ir.sense === 'maximize' ? -1 : 1; // internal minimization
  const tol = Math.max(limits.tolerance, 1e-9);

  // 1. Transform variables into non-negative y >= 0
  const transforms: VarTransform[] = [];
  const ubConstraints: { col: number; rhs: number }[] = [];
  let numY = 0;

  for (let j = 0; j < n; j++) {
    const v = ir.vars[j]!;
    const lo = boundOverrides ? boundOverrides[j]!.min : v.min;
    const hi = boundOverrides ? boundOverrides[j]!.max : v.max;
    if (lo > hi + tol) {
      return { status: 'infeasible', iterations: 0, evaluations: 0 };
    }
    if (Number.isFinite(lo)) {
      const col = numY++;
      transforms.push({ kind: 'shifted', colPos: col, offset: lo });
      if (Number.isFinite(hi)) {
        ubConstraints.push({ col, rhs: Math.max(0, hi - lo) });
      }
    } else if (Number.isFinite(hi)) {
      const col = numY++;
      transforms.push({ kind: 'reflected', colPos: col, offset: hi });
    } else {
      const colPos = numY++;
      const colNeg = numY++;
      transforms.push({ kind: 'free', colPos, colNeg, offset: 0 });
    }
  }

  // Objective in y coordinates: min cY^T y + cOffset
  const cY = new Float64Array(numY);
  let cOffset = ir.objectiveOffset * senseSign;
  if (ir.sense !== 'satisfy') {
    for (let j = 0; j < n; j++) {
      const cj = (ir.objectiveCoeffs[j] ?? 0) * senseSign;
      const tr = transforms[j]!;
      if (tr.kind === 'shifted') {
        cY[tr.colPos] = (cY[tr.colPos] ?? 0) + cj;
        cOffset += cj * tr.offset;
      } else if (tr.kind === 'reflected') {
        cY[tr.colPos] = (cY[tr.colPos] ?? 0) - cj;
        cOffset += cj * tr.offset;
      } else {
        cY[tr.colPos] = (cY[tr.colPos] ?? 0) + cj;
        cY[tr.colNeg!] = (cY[tr.colNeg!] ?? 0) - cj;
      }
    }
  }

  // 2. Build normalized constraints in y coordinates
  interface NormRow {
    origIdx: number; // -1 for bound constraint
    coeffs: Map<number, number>;
    op: '<=' | '==' | '>=';
    rhs: number;
    flipped: boolean;
  }
  const rows: NormRow[] = [];

  for (let i = 0; i < ir.constraints.length; i++) {
    const c = ir.constraints[i]!;
    const coeffs = new Map<number, number>();
    let rhs = c.rhs;
    for (const [j, aij] of c.coeffs) {
      const tr = transforms[j]!;
      if (tr.kind === 'shifted') {
        coeffs.set(tr.colPos, (coeffs.get(tr.colPos) ?? 0) + aij);
        rhs -= aij * tr.offset;
      } else if (tr.kind === 'reflected') {
        coeffs.set(tr.colPos, (coeffs.get(tr.colPos) ?? 0) - aij);
        rhs -= aij * tr.offset;
      } else {
        coeffs.set(tr.colPos, (coeffs.get(tr.colPos) ?? 0) + aij);
        coeffs.set(tr.colNeg!, (coeffs.get(tr.colNeg!) ?? 0) - aij);
      }
    }
    let op = c.op;
    let flipped = false;
    if (rhs < -EPS) {
      rhs = -rhs;
      flipped = true;
      for (const [k, v] of coeffs) coeffs.set(k, -v);
      if (op === '<=') op = '>=';
      else if (op === '>=') op = '<=';
    } else if (rhs < 0) {
      rhs = 0;
    }
    // Check trivially empty row
    let anyNonZero = false;
    for (const v of coeffs.values()) {
      if (Math.abs(v) > EPS) {
        anyNonZero = true;
        break;
      }
    }
    if (!anyNonZero) {
      if ((op === '<=' && 0 > rhs + tol) || (op === '>=' && 0 < rhs - tol) || (op === '==' && Math.abs(rhs) > tol)) {
        return { status: 'infeasible', iterations: 0, evaluations: 0 };
      }
      continue;
    }
    rows.push({ origIdx: i, coeffs, op, rhs, flipped });
  }

  for (const ub of ubConstraints) {
    rows.push({
      origIdx: -1,
      coeffs: new Map([[ub.col, 1]]),
      op: '<=',
      rhs: ub.rhs,
      flipped: false,
    });
  }

  const m = rows.length;
  if (m === 0) {
    // No constraints: check if objective is bounded below on y >= 0
    for (let j = 0; j < numY; j++) {
      if (cY[j]! < -EPS) return { status: 'unbounded', iterations: 0, evaluations: 0 };
    }
    const x = recoverPrimal(transforms, new Float64Array(numY));
    return {
      status: 'optimal',
      x,
      objectiveValue: cOffset * senseSign,
      duals: new Array<number>(ir.constraints.length).fill(0),
      reducedCosts: recoverReducedCosts(transforms, cY, senseSign),
      iterations: 0,
      evaluations: 0,
    };
  }

  // 3. Allocate slack, surplus, and artificial columns
  let numCols = numY;
  const slackColOfRow = new Int32Array(m).fill(-1);
  const artColOfRow = new Int32Array(m).fill(-1);
  const artificialCols: number[] = [];

  for (let i = 0; i < m; i++) {
    const r = rows[i]!;
    if (r.op === '<=') {
      slackColOfRow[i] = numCols++;
    } else if (r.op === '>=') {
      slackColOfRow[i] = numCols++; // surplus (-1)
      const ac = numCols++;
      artColOfRow[i] = ac;
      artificialCols.push(ac);
    } else {
      const ac = numCols++;
      artColOfRow[i] = ac;
      artificialCols.push(ac);
    }
  }

  const totalCols = numCols; // RHS sits at index totalCols
  const stride = totalCols + 1;
  // Tableau has (m + 1) rows: rows 0..m-1 are constraints, row m is objective
  const tab = new Float64Array((m + 1) * stride);
  const basis = new Int32Array(m);

  for (let i = 0; i < m; i++) {
    const r = rows[i]!;
    const base = i * stride;
    for (const [col, val] of r.coeffs) tab[base + col] = val;
    if (r.op === '<=') {
      tab[base + slackColOfRow[i]!] = 1;
      basis[i] = slackColOfRow[i]!;
    } else if (r.op === '>=') {
      tab[base + slackColOfRow[i]!] = -1;
      tab[base + artColOfRow[i]!] = 1;
      basis[i] = artColOfRow[i]!;
    } else {
      tab[base + artColOfRow[i]!] = 1;
      basis[i] = artColOfRow[i]!;
    }
    tab[base + totalCols] = r.rhs;
  }

  const pivot = (pRow: number, pCol: number): void => {
    const pBase = pRow * stride;
    const pVal = tab[pBase + pCol]!;
    const inv = 1 / pVal;
    for (let j = 0; j <= totalCols; j++) tab[pBase + j] = tab[pBase + j]! * inv;
    tab[pBase + pCol] = 1;
    for (let i = 0; i <= m; i++) {
      if (i === pRow) continue;
      const rBase = i * stride;
      const factor = tab[rBase + pCol]!;
      if (Math.abs(factor) <= 1e-15) continue;
      for (let j = 0; j <= totalCols; j++) {
        tab[rBase + j] = tab[rBase + j]! - factor * tab[pBase + j]!;
      }
      tab[rBase + pCol] = 0;
    }
    basis[pRow] = pCol;
  };

  let iterations = 0;
  const maxIter = Math.max(limits.maxSolveIterations, (m + totalCols) * 10);

  const runSimplex = (allowedCols: number): 'optimal' | 'unbounded' | 'limit' => {
    const objBase = m * stride;
    for (; iterations < maxIter; iterations++) {
      // Bland's rule: first column with reduced cost < -EPS
      let enter = -1;
      for (let j = 0; j < allowedCols; j++) {
        if (tab[objBase + j]! < -EPS) {
          enter = j;
          break;
        }
      }
      if (enter < 0) return 'optimal';

      // Minimum ratio test with Bland's tie-break (smallest basic variable index)
      let leave = -1;
      let minRatio = Infinity;
      for (let i = 0; i < m; i++) {
        const aij = tab[i * stride + enter]!;
        if (aij > EPS) {
          const rhs = Math.max(0, tab[i * stride + totalCols]!);
          const ratio = rhs / aij;
          if (
            ratio < minRatio - EPS ||
            (Math.abs(ratio - minRatio) <= EPS && leave >= 0 && basis[i]! < basis[leave]!)
          ) {
            minRatio = ratio;
            leave = i;
          }
        }
      }
      if (leave < 0) return 'unbounded';
      pivot(leave, enter);
    }
    return 'limit';
  };

  // 4. Phase I (if any artificial variables exist)
  const artSet = new Set(artificialCols);
  if (artificialCols.length > 0) {
    const objBase = m * stride;
    for (const ac of artificialCols) tab[objBase + ac] = 1;
    // Eliminate basic artificial variables from objective row
    for (let i = 0; i < m; i++) {
      if (artSet.has(basis[i]!)) {
        const rBase = i * stride;
        for (let j = 0; j <= totalCols; j++) {
          tab[objBase + j] = tab[objBase + j]! - tab[rBase + j]!;
        }
      }
    }
    const p1 = runSimplex(totalCols);
    if (p1 === 'limit') return { status: 'limit_exceeded', iterations, evaluations: 0 };
    const phase1Obj = -tab[objBase + totalCols]!;
    if (phase1Obj > tol * 10) {
      return { status: 'infeasible', iterations, evaluations: 0 };
    }
    // Pivot out any remaining basic artificial variables at level 0
    for (let i = 0; i < m; i++) {
      if (artSet.has(basis[i]!)) {
        const rBase = i * stride;
        for (let j = 0; j < totalCols; j++) {
          if (!artSet.has(j) && Math.abs(tab[rBase + j]!) > EPS) {
            pivot(i, j);
            break;
          }
        }
      }
    }
  }

  // 5. Phase II: set up original objective row and eliminate basic variables
  const objBase = m * stride;
  for (let j = 0; j <= totalCols; j++) tab[objBase + j] = 0;
  for (let j = 0; j < numY; j++) tab[objBase + j] = cY[j]!;
  // Block artificial columns by setting huge positive cost so Bland's rule never enters them
  for (const ac of artificialCols) tab[objBase + ac] = 1e30;
  for (let i = 0; i < m; i++) {
    const bCol = basis[i]!;
    if (artSet.has(bCol)) continue;
    const cb = tab[objBase + bCol]!;
    if (Math.abs(cb) <= 1e-15) continue;
    const rBase = i * stride;
    for (let j = 0; j <= totalCols; j++) {
      tab[objBase + j] = tab[objBase + j]! - cb * tab[rBase + j]!;
    }
  }
  for (const ac of artificialCols) tab[objBase + ac] = 1e30;

  if (ir.sense !== 'satisfy') {
    const p2 = runSimplex(totalCols);
    if (p2 === 'unbounded') return { status: 'unbounded', iterations, evaluations: 0 };
    if (p2 === 'limit') return { status: 'limit_exceeded', iterations, evaluations: 0 };
  }

  // 6. Recover primal solution, duals, and reduced costs
  const y = new Float64Array(numY);
  for (let i = 0; i < m; i++) {
    const bCol = basis[i]!;
    if (bCol < numY) y[bCol] = Math.max(0, tab[i * stride + totalCols]!);
  }
  const x = recoverPrimal(transforms, y);
  // In standard minimization tableau, tab[m, totalCols] == -z_min (before cOffset)
  const minVal = -tab[objBase + totalCols]! + cOffset;
  const objectiveValue = ir.sense === 'satisfy' ? 0 : minVal * senseSign;

  const duals = new Array<number>(ir.constraints.length).fill(0);
  for (let i = 0; i < m; i++) {
    const r = rows[i]!;
    if (r.origIdx < 0) continue;
    const sc = slackColOfRow[i]!;
    if (sc >= 0) {
      const sign = r.op === '<=' ? 1 : -1;
      const flipSign = r.flipped ? -1 : 1;
      duals[r.origIdx] = tab[objBase + sc]! * sign * flipSign * -senseSign;
    }
  }

  const rcY = new Float64Array(numY);
  for (let j = 0; j < numY; j++) rcY[j] = tab[objBase + j]!;
  const reducedCosts = recoverReducedCosts(transforms, rcY, senseSign);

  return {
    status: 'optimal',
    x,
    objectiveValue,
    duals,
    reducedCosts,
    iterations,
    evaluations: 0,
  };
}

function recoverPrimal(transforms: readonly VarTransform[], y: Float64Array): number[] {
  const x = new Array<number>(transforms.length);
  for (let j = 0; j < transforms.length; j++) {
    const tr = transforms[j]!;
    if (tr.kind === 'shifted') x[j] = tr.offset + y[tr.colPos]!;
    else if (tr.kind === 'reflected') x[j] = tr.offset - y[tr.colPos]!;
    else x[j] = y[tr.colPos]! - y[tr.colNeg!]!;
  }
  return x;
}

function recoverReducedCosts(transforms: readonly VarTransform[], rcY: Float64Array, senseSign: number): number[] {
  const out = new Array<number>(transforms.length);
  for (let j = 0; j < transforms.length; j++) {
    const tr = transforms[j]!;
    if (tr.kind === 'shifted') out[j] = rcY[tr.colPos]! * senseSign;
    else if (tr.kind === 'reflected') out[j] = -rcY[tr.colPos]! * senseSign;
    else out[j] = (rcY[tr.colPos]! - rcY[tr.colNeg!]!) * senseSign;
  }
  return out;
}
