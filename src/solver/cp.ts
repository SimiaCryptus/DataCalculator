import type { ShadowEvaluator } from './shadow';
import type { BackendSolution, CpBinaryConstraint, CpGlobalConstraint, CpProblemIR, SolverLimits } from './types';

function buildInitialDomains(ir: CpProblemIR): number[][] | null {
  const domains: number[][] = [];
  for (const v of ir.vars) {
    if (!Number.isFinite(v.min) || !Number.isFinite(v.max) || v.min > v.max) return null;
    const lo = Math.ceil(v.min);
    const hi = Math.floor(v.max);
    if (hi - lo > 500) return null;
    const dom: number[] = [];
    for (let val = lo; val <= hi; val++) dom.push(val);
    if (dom.length === 0) return null;
    domains.push(dom);
  }
  return domains;
}

function cloneDomains(d: readonly (readonly number[])[]): number[][] {
  return d.map((arr) => [...arr]);
}

function propagateBinary(domains: number[][], c: CpBinaryConstraint): { ok: boolean; changed: boolean } {
  let changed = false;
  const dl = domains[c.leftVar]!;
  if (dl.length === 0) return { ok: false, changed: false };

  if (c.rightVar === undefined) {
    const k = c.offset;
    const next = dl.filter((v) => {
      switch (c.kind) {
        case '!=':
          return v !== k;
        case '==':
          return v === k;
        case '<=':
          return v <= k;
        case '<':
          return v < k;
        case '>=':
          return v >= k;
        case '>':
          return v > k;
      }
    });
    if (next.length !== dl.length) {
      domains[c.leftVar] = next;
      changed = true;
    }
    return { ok: next.length > 0, changed };
  }

  const dr = domains[c.rightVar]!;
  if (dr.length === 0) return { ok: false, changed: false };
  const off = c.offset;

  if (c.kind === '!=') {
    if (dl.length === 1) {
      const forbid = dl[0]! - off;
      const nextR = dr.filter((v) => v !== forbid);
      if (nextR.length !== dr.length) {
        domains[c.rightVar] = nextR;
        changed = true;
      }
    }
    const drNow = domains[c.rightVar]!;
    if (drNow.length === 0) return { ok: false, changed };
    if (drNow.length === 1) {
      const forbid = drNow[0]! + off;
      const nextL = dl.filter((v) => v !== forbid);
      if (nextL.length !== dl.length) {
        domains[c.leftVar] = nextL;
        changed = true;
      }
    }
    return { ok: domains[c.leftVar]!.length > 0 && domains[c.rightVar]!.length > 0, changed };
  }

  if (c.kind === '==') {
    const rSet = new Set(dr);
    const nextL = dl.filter((v) => rSet.has(v - off));
    if (nextL.length !== dl.length) {
      domains[c.leftVar] = nextL;
      changed = true;
    }
    if (nextL.length === 0) return { ok: false, changed };
    const lSet = new Set(nextL);
    const nextR = dr.filter((v) => lSet.has(v + off));
    if (nextR.length !== dr.length) {
      domains[c.rightVar] = nextR;
      changed = true;
    }
    return { ok: nextR.length > 0, changed };
  }

  // Bounds consistency for <=, <, >=, >: left - right <op> off
  const lMin = dl[0]!;
  const lMax = dl[dl.length - 1]!;
  const rMin = dr[0]!;
  const rMax = dr[dr.length - 1]!;

  let nextL = dl;
  let nextR = dr;
  if (c.kind === '<=' || c.kind === '<') {
    const eps = c.kind === '<' ? 1 : 0;
    // left <= rMax + off - eps, right >= lMin - off + eps
    const maxL = rMax + off - eps;
    const minR = lMin - off + eps;
    if (lMax > maxL) nextL = dl.filter((v) => v <= maxL);
    if (rMin < minR) nextR = dr.filter((v) => v >= minR);
  } else {
    const eps = c.kind === '>' ? 1 : 0;
    // left >= rMin + off + eps, right <= lMax - off - eps
    const minL = rMin + off + eps;
    const maxR = lMax - off - eps;
    if (lMin < minL) nextL = dl.filter((v) => v >= minL);
    if (rMax > maxR) nextR = dr.filter((v) => v <= maxR);
  }
  if (nextL.length !== dl.length) {
    domains[c.leftVar] = nextL;
    changed = true;
  }
  if (nextR.length !== dr.length) {
    domains[c.rightVar] = nextR;
    changed = true;
  }
  return { ok: nextL.length > 0 && nextR.length > 0, changed };
}

function propagateGlobal(domains: number[][], g: CpGlobalConstraint): { ok: boolean; changed: boolean } {
  let changed = false;

  if (g.kind === 'allDifferent') {
    const singletons = new Set<number>();
    const union = new Set<number>();
    for (const idx of g.varIndices) {
      const dom = domains[idx]!;
      if (dom.length === 0) return { ok: false, changed };
      if (dom.length === 1) {
        const val = dom[0]!;
        if (singletons.has(val)) return { ok: false, changed };
        singletons.add(val);
      }
      for (const v of dom) union.add(v);
    }
    if (union.size < g.varIndices.length) return { ok: false, changed };
    if (singletons.size > 0) {
      for (const idx of g.varIndices) {
        const dom = domains[idx]!;
        if (dom.length <= 1) continue;
        const next = dom.filter((v) => !singletons.has(v));
        if (next.length !== dom.length) {
          domains[idx] = next;
          changed = true;
          if (next.length === 0) return { ok: false, changed };
        }
      }
    }
    return { ok: true, changed };
  }

  if (g.kind === 'noOverlap') {
    const items = g.items;
    const boundsOf = (idx: number): [number, number] | null => {
      const it = items[idx]!;
      if (it.startVar !== undefined) {
        const d = domains[it.startVar]!;
        return d.length ? [d[0]!, d[d.length - 1]!] : null;
      }
      return it.startConst !== undefined ? [it.startConst, it.startConst] : null;
    };

    for (let i = 0; i < items.length; i++) {
      const itI = items[i]!;
      if (itI.duration <= 0) continue;
      const bI = boundsOf(i);
      if (!bI) return { ok: false, changed };
      const [minI, maxI] = bI;

      for (let j = 0; j < items.length; j++) {
        if (i === j) continue;
        const itJ = items[j]!;
        if (itJ.duration <= 0 || itJ.startVar === undefined) continue;
        const domJ = domains[itJ.startVar]!;
        if (domJ.length === 0) return { ok: false, changed };
        const minJ = domJ[0]!;
        const maxJ = domJ[domJ.length - 1]!;

        // If i is fixed, forbid overlapping starts for j
        if (minI === maxI) {
          const sI = minI;
          const nextJ = domJ.filter((sJ) => sJ + itJ.duration <= sI || sJ >= sI + itI.duration);
          if (nextJ.length !== domJ.length) {
            domains[itJ.startVar] = nextJ;
            changed = true;
            if (nextJ.length === 0) return { ok: false, changed };
          }
          continue;
        }

        // Compulsory precedence: if j cannot finish before i's latest start (minJ + durJ > maxI),
        // then i must precede j: sJ >= minI + durI
        if (minJ + itJ.duration > maxI) {
          const earliestJ = minI + itI.duration;
          if (minJ < earliestJ) {
            const nextJ = domJ.filter((sJ) => sJ >= earliestJ);
            if (nextJ.length !== domJ.length) {
              domains[itJ.startVar] = nextJ;
              changed = true;
              if (nextJ.length === 0) return { ok: false, changed };
            }
          }
        }
        // Symmetric: if i cannot start after j's earliest end (maxI < minJ + durJ) already handled above;
        // if i cannot finish before j's latest start (minI + durI > maxJ), j must precede i: sJ <= maxI - durJ
        if (minI + itI.duration > maxJ) {
          const latestJ = maxI - itJ.duration;
          if (maxJ > latestJ) {
            const nextJ = domJ.filter((sJ) => sJ <= latestJ);
            if (nextJ.length !== domJ.length) {
              domains[itJ.startVar] = nextJ;
              changed = true;
              if (nextJ.length === 0) return { ok: false, changed };
            }
          }
        }
      }
    }
    return { ok: true, changed };
  }

  // Timetable propagation for CUMULATIVE
  const items = g.items;
  const load = new Map<number, number>();
  const compRanges: ([number, number] | null)[] = [];

  for (const it of items) {
    if (it.duration <= 0 || it.demand <= 0) {
      compRanges.push(null);
      continue;
    }
    let minS: number;
    let maxS: number;
    if (it.startVar !== undefined) {
      const dom = domains[it.startVar]!;
      if (dom.length === 0) return { ok: false, changed };
      minS = dom[0]!;
      maxS = dom[dom.length - 1]!;
    } else if (it.startConst !== undefined) {
      minS = it.startConst;
      maxS = it.startConst;
    } else {
      compRanges.push(null);
      continue;
    }
    const compStart = maxS;
    const compEnd = minS + it.duration;
    if (compStart < compEnd) {
      compRanges.push([compStart, compEnd]);
      for (let t = compStart; t < compEnd; t++) {
        const nextLoad = (load.get(t) ?? 0) + it.demand;
        if (nextLoad > g.capacity + 1e-9) return { ok: false, changed };
        load.set(t, nextLoad);
      }
    } else {
      compRanges.push(null);
    }
  }

  for (let i = 0; i < items.length; i++) {
    const it = items[i]!;
    if (it.startVar === undefined || it.duration <= 0 || it.demand <= 0) continue;
    const dom = domains[it.startVar]!;
    if (dom.length <= 1) continue;
    const own = compRanges[i] ?? null;
    const next = dom.filter((s) => {
      for (let t = s; t < s + it.duration; t++) {
        const inOwn = own !== null && t >= own[0] && t < own[1];
        const base = (load.get(t) ?? 0) - (inOwn ? it.demand : 0);
        if (base + it.demand > g.capacity + 1e-9) return false;
      }
      return true;
    });
    if (next.length !== dom.length) {
      domains[it.startVar] = next;
      changed = true;
      if (next.length === 0) return { ok: false, changed };
    }
  }

  return { ok: true, changed };
}

function propagate(domains: number[][], ir: CpProblemIR): boolean {
  let changed = true;
  let guard = 0;
  while (changed && guard++ < 256) {
    changed = false;
    for (const b of ir.binaries) {
      const r = propagateBinary(domains, b);
      if (!r.ok) return false;
      if (r.changed) changed = true;
    }
    for (const g of ir.globals) {
      const r = propagateGlobal(domains, g);
      if (!r.ok) return false;
      if (r.changed) changed = true;
    }
  }
  return true;
}

/**
 * Deterministic Finite-Domain Constraint Programming (CP-FD) solver.
 * Combines AC/bounds/timetable propagation with fail-first (MRV) backtracking and Branch-and-Bound.
 */
export function solveCp(ir: CpProblemIR, shadow: ShadowEvaluator, limits: SolverLimits): BackendSolution {
  const initial = buildInitialDomains(ir);
  if (!initial) {
    return { status: 'infeasible', iterations: 0, evaluations: 0, branchNodes: 0 };
  }
  if (!propagate(initial, ir)) {
    return { status: 'infeasible', iterations: 0, evaluations: 0, branchNodes: 1 };
  }

  const tol = Math.max(limits.tolerance * 100, 1e-5);
  const state: {
    nodes: number;
    hitLimit: boolean;
    bestX: number[] | undefined;
    bestObj: number;
    bestRawObj: number | undefined;
  } = {
    nodes: 1,
    hitLimit: false,
    bestX: undefined,
    bestObj: Infinity,
    bestRawObj: undefined,
  };

  const isFeasibleLeaf = (ineq: readonly number[], eq: readonly number[]): boolean => {
    for (const g of ineq) if (g > tol) return false;
    for (const h of eq) if (Math.abs(h) > tol) return false;
    return true;
  };

  const dfs = (domains: number[][]): boolean => {
    // Pick unfixed variable with smallest domain (MRV, deterministic index tie-break)
    let pick = -1;
    let pickLen = Infinity;
    for (let i = 0; i < domains.length; i++) {
      const len = domains[i]!.length;
      if (len > 1 && len < pickLen) {
        pickLen = len;
        pick = i;
      }
    }

    if (pick < 0) {
      // Full assignment leaf: verify all workbook constraints & compute objective
      if (!shadow.hasGas()) {
        state.hitLimit = true;
        return true;
      }
      const x = domains.map((d) => d[0]!);
      const r = shadow.evaluate(x);
      if (!r.hasError && r.objective !== null && isFeasibleLeaf(r.ineqResiduals, r.eqResiduals)) {
        if (ir.sense === 'satisfy') {
          state.bestX = x;
          state.bestObj = 0;
          state.bestRawObj = r.rawObjective ?? 0;
          return true; // stop on first feasible solution
        }
        if (r.objective < state.bestObj - 1e-9) {
          state.bestObj = r.objective;
          state.bestX = x;
          if (r.rawObjective !== null) state.bestRawObj = r.rawObjective;
        }
      }
      return false;
    }

    const candidates = domains[pick]!;
    for (const val of candidates) {
      if (state.nodes >= limits.maxBranchNodes || !shadow.hasGas()) {
        state.hitLimit = true;
        return true;
      }
      state.nodes++;
      const next = cloneDomains(domains);
      next[pick] = [val];
      if (!propagate(next, ir)) continue;
      if (dfs(next)) return true;
    }
    return false;
  };

  dfs(initial);

  if (!state.bestX) {
    return {
      status: state.hitLimit ? 'limit_exceeded' : 'infeasible',
      iterations: state.nodes,
      evaluations: shadow.totalEvaluations,
      branchNodes: state.nodes,
    };
  }

  return {
    status: state.hitLimit && ir.sense !== 'satisfy' ? 'feasible' : 'optimal',
    x: state.bestX,
    ...(state.bestRawObj !== undefined ? { objectiveValue: state.bestRawObj } : {}),
    iterations: state.nodes,
    evaluations: shadow.totalEvaluations,
    branchNodes: state.nodes,
  };
}
