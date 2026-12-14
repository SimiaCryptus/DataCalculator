import { describe, expect, it } from 'vitest';
import {
  analyzeProblem,
  createHighsBackend,
  linearIrToCplexLp,
  load,
  type HighsLike,
  type SolveProgress,
} from '../src';
import { runCli, type CliIo } from '../src/node/cli';

function makeCliIo(files: Record<string, string>): { io: CliIo; out: () => string; err: () => string } {
  let stdout = '';
  let stderr = '';
  const io: CliIo = {
    readFile: (p) => {
      if (!(p in files)) throw new Error(`ENOENT: ${p}`);
      return files[p]!;
    },
    writeFile: (p, c) => {
      files[p] = c;
    },
    readStdin: () => '',
    stdout: (t) => {
      stdout += t;
    },
    stderr: (t) => {
      stderr += t;
    },
  };
  return { io, out: () => stdout, err: () => stderr };
}

describe('optimization syntax, serialization & diagnostics', () => {
  it('round-trips variable params, sheet variables, sheet constraints, and goals through text & JSON', () => {
    const src = `
variable price: money(USD) = 50 in [10, 100]
variable tier: enum("a", "b") = "a"

sheet Products {
  key id: string
  maxQty: integer = 10
  variable qty: integer = 1 in [0, 10]
  constraint qty <= maxQty
}

goal maximize(price * SUM(Products.qty))
`;
    const wb = load(src, { rows: { Products: [{ id: 'P1', maxQty: 5, qty: 2 }] } });
    expect(wb.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);

    const once = wb.toSource();
    expect(load(once).toSource()).toBe(once);

    const json = wb.toJSON();
    expect(json.params?.price?.variable).toBe(true);
    expect(json.sheets?.Products?.columns.qty?.variable).toBe(true);
    expect(json.sheets?.Products?.constraints).toEqual(['qty <= maxQty']);
    expect(json.goal).toEqual({ kind: 'maximize', expr: 'price * SUM(Products.qty)' });

    const wb2 = load(json);
    expect(wb2.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expect(wb2.toJSON()).toEqual(json);
  });

  it('supports ALL() and ANY() collection quantifiers', () => {
    const wb = load(
      `
sheet Items {
  key id: string
  v: number
}
allPos = ALL(Items, v > 0)
anyBig = ANY(Items, x => x.v >= 10)
`,
      {
        rows: {
          Items: [
            { id: 'a', v: 2 },
            { id: 'b', v: 12 },
          ],
        },
      },
    );
    expect(wb.get('allPos')).toBe(true);
    expect(wb.get('anyBig')).toBe(true);
    wb.set('Items["a"].v', -1);
    expect(wb.get('allPos')).toBe(false);
  });

  it('emits structured DC6xxx diagnostics for invalid optimization declarations', () => {
    const wb1 = load(`
variable name: string = "hi"
variable x: number = 5 in [10, 2]
goal minimize(x)
goal maximize(x)
`);
    const codes = wb1.diagnostics.map((d) => d.code);
    expect(codes).toContain('DC6001-invalid-variable-type');
    expect(codes).toContain('DC6003-invalid-bounds');
    expect(codes).toContain('DC6002-multiple-goals');

    const wb2 = load(`
variable x: number = 5 in [0, 10]
y = 42
goal minimize(y)
`);
    const analyzed = analyzeProblem(wb2._solverContext());
    expect(analyzed.diagnostics.some((d) => d.code === 'DC6010-unlinked-goal')).toBe(true);

    const wb3 = load(`
variable a: number = 1 in [0, 10]
variable b: number = 2 { min: a, max: 10 }
goal minimize(b)
`);
    const a3 = analyzeProblem(wb3._solverContext());
    expect(a3.diagnostics.some((d) => d.code === 'DC6005-variable-bound-cycle')).toBe(true);
  });
});

describe('1D goal seek & 1D optimization (Brent)', () => {
  it('solves mortgage principal for a target monthly payment', () => {
    const wb = load(`
variable principal: money(USD) = 300000 in [50000, 2000000]
input annualRate: percent = 6.5%
input years: integer = 30
payment = PMT(annualRate / 12, years * 12, -principal)
goal target(payment, 2500)
`);
    const res = wb.solve();
    expect(res.status).toBe('optimal');
    expect(res.problemClass).toBe('1d-root');
    expect(res.solver).toBe('brent-root');
    expect(wb.get('payment')).toBeCloseTo(2500, 4);
    expect(wb.get('principal')).toBeCloseTo(395527.05, 1);
  });

  it('supports ad-hoc wb.goalSeek() without variable/goal declarations', () => {
    const wb = load(`
input principal: money(USD) = 300000 { min: 50000, max: 2000000 }
input annualRate: percent = 6.5%
input years: integer = 30
payment = PMT(annualRate / 12, years * 12, -principal)
`);
    const res = wb.goalSeek('payment', 2000, 'principal');
    expect(res.status).toBe('optimal');
    expect(wb.get('payment')).toBeCloseTo(2000, 4);
  });

  it('finds tangent root and reports infeasible target cleanly without mutating state', () => {
    const wbTan = load(`
variable x: number = 0 in [-5, 10]
y = (x - 3) ** 2
goal target(y, 0)
`);
    const rTan = wbTan.solve();
    expect(rTan.status).toBe('optimal');
    expect(wbTan.get('x')).toBeCloseTo(3, 3);

    const wbInf = load(`
variable x: number = 2 in [1, 5]
y = x * 2
goal target(y, 100)
`);
    const rInf = wbInf.solve();
    expect(rInf.status).toBe('infeasible');
    expect(wbInf.get('x')).toBe(2); // untouched on failure
  });

  it('maximizes a 1D nonlinear pricing curve via Brent minimization', () => {
    const wb = load(`
variable price: money(USD) = 20 in [10, 100]
demand = 1000 - 8 * price
profit = (price - 15) * demand
goal maximize(profit)
`);
    // Analytical optimum: d/dp [(p - 15)(1000 - 8p)] = 1120 - 16p = 0 => p = 70, profit = 55 * 440 = 24200
    const res = wb.solve();
    expect(res.status).toBe('optimal');
    expect(res.problemClass).toBe('1d-opt');
    expect(res.solver).toBe('brent-min');
    expect(wb.get('price')).toBeCloseTo(70, 3);
    expect(wb.get('profit')).toBeCloseTo(24200, 1);
  });
});

describe('LP solver (Two-Phase Simplex)', () => {
  it('solves relational Production Mix LP with exact optimum and shadow prices', () => {
    const wb = load(
      `
sheet Resources {
  key id: string
  capacity: number { min: 0 }
  used = SUM(Recipe[resource == this].totalRequired)
  constraint used <= capacity
}

sheet Products {
  key id: string
  margin: money(USD)
  maxDemand: number { min: 0 }
  variable units: number = 0 { min: 0, max: maxDemand }
  profit = units * margin
}

sheet Recipe {
  product: ref Products
  resource: ref Resources
  perUnit: number { min: 0 }
  totalRequired = product.units * perUnit
}

totalProfit = SUM(Products.profit)
goal maximize(totalProfit)
`,
      {
        rows: {
          Resources: [
            { id: 'Labor', capacity: 100 },
            { id: 'Steel', capacity: 80 },
          ],
          Products: [
            { id: 'Chairs', margin: 40, maxDemand: 60, units: 0 },
            { id: 'Tables', margin: 70, maxDemand: 40, units: 0 },
          ],
          Recipe: [
            { product: 'Chairs', resource: 'Labor', perUnit: 1 },
            { product: 'Chairs', resource: 'Steel', perUnit: 1 },
            { product: 'Tables', resource: 'Labor', perUnit: 2 },
            { product: 'Tables', resource: 'Steel', perUnit: 1 },
          ],
        },
      },
    );
    // Max 40*c + 70*t s.t. c + 2t <= 100, c + t <= 80, 0<=c<=60, 0<=t<=40
    // Optimal vertex: c = 60, t = 20 => Labor = 100, Steel = 80, Profit = 2400 + 1400 = 3800
    const res = wb.solve();
    expect(res.status).toBe('optimal');
    expect(res.problemClass).toBe('lp');
    expect(res.solver).toBe('simplex-2phase');
    expect(wb.get('Products["Chairs"].units')).toBeCloseTo(60, 5);
    expect(wb.get('Products["Tables"].units')).toBeCloseTo(20, 5);
    expect(wb.get('totalProfit')).toBeCloseTo(3800, 4);
    expect(res.sensitivity?.shadowPrices).toBeDefined();
    expect(res.constraints.every((c) => c.ok)).toBe(true);
  });

  it('detects infeasible and unbounded LPs cleanly', () => {
    const wbInf = load(`
variable x: number = 0 in [0, 10]
variable y: number = 0 in [0, 10]
constraint x + y >= 25
goal minimize(x + y)
`);
    const rInf = wbInf.solve();
    expect(rInf.status).toBe('infeasible');
    expect(wbInf.get('x')).toBe(0);

    const wbUnb = load(`
variable x: number = 0 { min: 0 }
variable y: number = 0 { min: 0 }
constraint x - y <= 10
goal maximize(x + y)
`);
    const rUnb = wbUnb.solve();
    expect(rUnb.status).toBe('unbounded');
  });

  it('handles equality constraints and ALL() expansion in LP', () => {
    const wb = load(
      `
sheet Bins {
  key id: string
  cost: number
  cap: number
  variable amount: number = 0 { min: 0 }
}
constraint ALL(Bins, amount <= cap)
constraint SUM(Bins.amount) == 10
goal minimize(SUM(Bins.map(b => b.amount * b.cost)))
`,
      {
        rows: {
          Bins: [
            { id: 'Cheap', cost: 2, cap: 6, amount: 0 },
            { id: 'Mid', cost: 5, cap: 8, amount: 0 },
            { id: 'Expensive', cost: 10, cap: 10, amount: 0 },
          ],
        },
      },
    );
    const res = wb.solve();
    expect(res.status).toBe('optimal');
    expect(res.problemClass).toBe('lp');
    expect(wb.get('Bins["Cheap"].amount')).toBeCloseTo(6, 5);
    expect(wb.get('Bins["Mid"].amount')).toBeCloseTo(4, 5);
    expect(wb.get('Bins["Expensive"].amount')).toBeCloseTo(0, 5);
    expect(res.objective?.value).toBeCloseTo(32, 4);
  });
});

describe('MILP solver (Branch-and-Bound + Simplex)', () => {
  it('solves binary knapsack with IF(boolVar, c, 0) linearization', () => {
    const wb = load(
      `
input budget: money(USD) = 500
sheet Projects {
  key id: string
  cost: money(USD)
  value: money(USD)
  variable selected: boolean = false
}
totalCost = SUM(Projects.map(p => IF(p.selected, p.cost, 0)))
totalValue = SUM(Projects.map(p => IF(p.selected, p.value, 0)))
constraint totalCost <= budget
goal maximize(totalValue)
`,
      {
        rows: {
          Projects: [
            { id: 'Alpha', cost: 200, value: 350, selected: false },
            { id: 'Beta', cost: 300, value: 480, selected: false },
            { id: 'Gamma', cost: 150, value: 240, selected: false },
            { id: 'Delta', cost: 250, value: 390, selected: false },
          ],
        },
      },
    );
    // Best subset <= 500: Alpha (200, 350) + Beta (300, 480) = cost 500, value 830
    const res = wb.solve();
    expect(res.status).toBe('optimal');
    expect(res.problemClass).toBe('milp');
    expect(res.solver).toBe('bnb-simplex');
    expect(wb.get('Projects["Alpha"].selected')).toBe(true);
    expect(wb.get('Projects["Beta"].selected')).toBe(true);
    expect(wb.get('Projects["Gamma"].selected')).toBe(false);
    expect(wb.get('Projects["Delta"].selected')).toBe(false);
    expect(wb.get('totalValue')).toBeCloseTo(830, 4);
  });

  it('solves integer LP where LP relaxation is fractional', () => {
    const wb = load(`
variable x: integer = 0 in [0, 10]
variable y: integer = 0 in [0, 10]
constraint 2 * x + 2 * y <= 7
goal maximize(3 * x + 2 * y)
`);
    // LP relaxation: x=3.5, y=0 (10.5). Integer optimum: x=3, y=0 (9)
    const res = wb.solve();
    expect(res.status).toBe('optimal');
    expect(res.problemClass).toBe('milp');
    expect(wb.get('x')).toBe(3);
    expect(wb.get('y')).toBe(0);
    expect(res.objective?.value).toBeCloseTo(9, 4);
  });
});

describe('Smooth NLP solver (Dual-Number AD + Augmented Lagrangian)', () => {
  it('solves constrained quadratic portfolio optimization', () => {
    const wb = load(
      `
input riskAversion: number = 2.0
sheet Assets {
  key ticker: string
  expectedReturn: percent
  volatility: percent
  maxWeight: percent = 60%
  variable weight: percent = 33% { min: 0%, max: maxWeight }
}
portfolioReturn = SUM(Assets.map(a => a.weight * a.expectedReturn))
portfolioVariance = SUM(Assets.map(a => (a.weight * a.volatility) ** 2))
utility = portfolioReturn - riskAversion * portfolioVariance
constraint SUM(Assets.weight) == 1
goal maximize(utility)
`,
      {
        rows: {
          Assets: [
            { ticker: 'SPY', expectedReturn: 0.09, volatility: 0.16, maxWeight: 0.6, weight: 0.34 },
            { ticker: 'BND', expectedReturn: 0.04, volatility: 0.05, maxWeight: 0.6, weight: 0.33 },
            { ticker: 'GLD', expectedReturn: 0.06, volatility: 0.12, maxWeight: 0.5, weight: 0.33 },
          ],
        },
      },
    );
    const initUtility = wb.get('utility') as number;
    const res = wb.solve();
    expect(res.status).toBe('optimal');
    expect(res.problemClass).toBe('nlp-smooth');
    expect(res.solver).toBe('lbfgs-alm');
    expect((wb.get('utility') as number) > initUtility).toBe(true);
    const wSum =
      (wb.get('Assets["SPY"].weight') as number) +
      (wb.get('Assets["BND"].weight') as number) +
      (wb.get('Assets["GLD"].weight') as number);
    expect(wSum).toBeCloseTo(1, 4);
  });
});

describe('Black-Box & Discrete CP solver (nonsmooth & mixed)', () => {
  it('optimizes nonsmooth objective with enum and integer variables deterministically', () => {
    const wb = load(`
variable plan: enum("basic", "pro", "enterprise") = "basic"
variable seats: integer = 1 in [1, 10]
cost = SWITCH(plan, "basic", 10 * seats, "pro", 8 * seats + 15, "enterprise", 5 * seats + 40, 999)
constraint seats >= 6
goal minimize(cost)
`);
    // For seats=6: basic=60, pro=63, enterprise=70 => optimal is ("basic", 6) with cost 60
    const res = wb.solve();
    expect(res.status).toBe('optimal');
    expect(res.problemClass).toBe('cp');
    expect(wb.get('seats')).toBe(6);
    expect(wb.get('plan')).toBe('basic');
    expect(wb.get('cost')).toBe(60);

    // Mixed enum + continuous routes to blackbox Pattern Search
    const wbMixed = load(`
variable mode: enum("a", "b") = "a"
variable x: number = 0 in [0, 10]
cost = SWITCH(mode, "a", abs(x - 3) + 5, "b", abs(x - 7) + 1, 999)
goal minimize(cost)
`);
    const rMixed = wbMixed.solve();
    expect(rMixed.status).toBe('optimal');
    expect(rMixed.problemClass).toBe('blackbox');
    expect(wbMixed.get('mode')).toBe('b');
    expect(wbMixed.get('x')).toBeCloseTo(7, 1);
  });
});

describe('Transactional semantics, determinism, limits, async & HiGHS adapter', () => {
  it('supports apply: false preview, fix overrides, and deterministic repeatability', () => {
    const src = `
variable x: number = 1 in [0, 10]
variable y: number = 1 in [0, 10]
constraint x + y <= 8
goal maximize(3 * x + 5 * y)
`;
    const wb1 = load(src);
    const preview = wb1.solve({ apply: false, fix: ['y'] });
    expect(preview.status).toBe('optimal');
    expect(wb1.get('x')).toBe(1); // not yet applied
    expect(preview.values.x).toBeCloseTo(7, 5);
    preview.apply();
    expect(wb1.get('x')).toBeCloseTo(7, 5);
    expect(wb1.get('y')).toBe(1);

    const wb2 = load(src);
    const r2 = wb2.solve({ fix: ['y'] });
    expect(r2.values).toEqual(preview.values);
    expect(r2.stats).toEqual(preview.stats);
  });

  it('supports solveAsync with onProgress and AbortSignal', async () => {
    const wb = load(`
variable x: number = 0 in [0, 10]
goal maximize(-(x - 4) ** 2)
`);
    const progress: SolveProgress[] = [];
    const res = await wb.solveAsync({
      onProgress: (p) => progress.push(p),
    });
    expect(res.status).toBe('optimal');
    expect(progress.length).toBeGreaterThan(0);

    const ac = new AbortController();
    ac.abort();
    const aborted = await wb.solveAsync({ signal: ac.signal });
    expect(aborted.status).toBe('limit_exceeded');
  });

  it('integrates cleanly with pluggable HiGHS backend adapter', () => {
    const wb = load(`
variable x: number = 0 in [0, 10]
variable y: number = 0 in [0, 10]
constraint x + y <= 6
goal maximize(2 * x + 3 * y)
`);
    let receivedLp = '';
    const mockHighs: HighsLike = {
      solve(lp) {
        receivedLp = lp;
        return {
          Status: 'Optimal',
          ObjectiveValue: 18,
          Columns: { x0: { Primal: 0, Dual: -1 }, x1: { Primal: 6, Dual: 0 } },
          Rows: [{ Dual: 3 }],
        };
      },
    };
    const backend = createHighsBackend(mockHighs);
    const res = wb.solve({ backend });
    expect(res.status).toBe('optimal');
    expect(res.solver).toBe('highs-wasm');
    expect(receivedLp).toContain('Maximize');
    expect(receivedLp).toContain('Subject To');
    expect(wb.get('y')).toBe(6);

    const lpText = linearIrToCplexLp({
      vars: [{ index: 0, path: 'x', kind: 'boolean', min: 0, max: 1, initial: 0 }],
      sense: 'maximize',
      objectiveOffset: 0,
      objectiveCoeffs: [5],
      constraints: [],
    });
    expect(lpText).toContain('Binaries');
  });

  it('runs datacalc solve CLI command for declared goals and ad-hoc --target', () => {
    const files: Record<string, string> = {
      'mortgage.datacalc': `
variable principal: money(USD) = 300000 in [50000, 2000000]
input annualRate: percent = 6.5%
input years: integer = 30
payment = PMT(annualRate / 12, years * 12, -principal)
goal target(payment, 2500)
`,
    };
    const run1 = makeCliIo(files);
    const code1 = runCli(['solve', 'mortgage.datacalc', '--json'], run1.io);
    expect(code1).toBe(0);
    const parsed = JSON.parse(run1.out()) as { status: string; values: { principal: number } };
    expect(parsed.status).toBe('optimal');
    expect(parsed.values.principal).toBeCloseTo(395527.05, 1);

    const run2 = makeCliIo(files);
    const code2 = runCli(
      ['solve', 'mortgage.datacalc', '--target', 'payment=2000', '--vary', 'principal', '--json'],
      run2.io,
    );
    expect(code2).toBe(0);
    const parsed2 = JSON.parse(run2.out()) as { status: string; values: { principal: number } };
    expect(parsed2.status).toBe('optimal');
    expect(parsed2.values.principal).toBeCloseTo(316421.64, 1);
  });

  it('covers unbounded 1D Brent, continuous Nelder-Mead, goal satisfy, and discrete sets', () => {
    // Unbounded 1D root
    const wbUnbRoot = load(`
variable x: number = 0
y = x ** 3 - 27
goal target(y, 0)
`);
    const rRoot = wbUnbRoot.solve();
    expect(rRoot.status).toBe('optimal');
    expect(wbUnbRoot.get('x')).toBeCloseTo(3, 3);

    // Unbounded 1D min
    const wbUnbMin = load(`
variable x: number = 0
y = (x - 4) ** 2 + 1
goal minimize(y)
`);
    const rMin = wbUnbMin.solve();
    expect(rMin.status).toBe('optimal');
    expect(wbUnbMin.get('x')).toBeCloseTo(4, 3);

    // Continuous nonsmooth (Nelder-Mead in blackbox.ts)
    const wbNm = load(`
variable x: number = 0 in [-5, 10]
variable y: number = 0 in [-5, 10]
loss = abs(x - 3) + abs(y - 2)
constraint x + y >= 4
goal minimize(loss)
`);
    const rNm = wbNm.solve();
    expect(rNm.status).toBe('optimal');
    expect(rNm.problemClass).toBe('blackbox');
    expect(wbNm.get('x')).toBeCloseTo(3, 1);
    expect(wbNm.get('y')).toBeCloseTo(2, 1);

    // Goal satisfy + discrete set `in { ... }` + free/upper-bounded LP vars
    const wbSat = load(`
variable x: number = 0 { max: 10 }
variable y: number = 0
constraint x + y == 5
constraint x >= 2
goal satisfy
`);
    const rSat = wbSat.solve();
    expect(rSat.status).toBe('optimal');
    expect((wbSat.get('x') as number) + (wbSat.get('y') as number)).toBeCloseTo(5, 4);

    const wbDisc = load(`
variable step: integer = 1 in { 1, 2, 5, 10 }
goal minimize((step - 4) ** 2)
`);
    const rDisc = wbDisc.solve();
    expect(rDisc.status).toBe('optimal');
    expect(wbDisc.get('step')).toBe(5);
    expect(load(wbDisc.toJSON()).toJSON()).toEqual(wbDisc.toJSON());
  });

  it('covers dual-number AD functions (SQRT, EXP, LN, LOG, POW, AVG, PMT), MILP edge cases, and CLI/HiGHS branches', () => {
    // Smooth NLP exercising SQRT, EXP, LN, LOG, POW, AVG, inequality constraint
    const wbNlp = load(`
variable x: number = 2 in [0.5, 10]
variable y: number = 2 in [0.5, 10]
f = sqrt(x) + ln(y) + log(x + y) + exp(0.1 * x) + pow(y, 1.5) - AVG([x, y]) * 3
constraint x + y <= 6
goal minimize(f)
`);
    const rNlp = wbNlp.solve();
    expect(rNlp.status).toBe('optimal');
    expect(rNlp.problemClass).toBe('nlp-smooth');

    // MILP node limit + integer-infeasible LP-feasible case
    const wbIntInf = load(`
variable x: integer = 0 in [0, 5]
constraint 2 * x == 3
goal minimize(x)
`);
    expect(wbIntInf.solve().status).toBe('infeasible');

    // JSON round-trip for goal satisfy and target
    const wbTgt = load(`variable x: number = 1 in [0, 10]\ngoal target(x * 2, 6)`);
    expect(load(wbTgt.toJSON()).toJSON()).toEqual(wbTgt.toJSON());
    const wbSatJson = load(`variable x: number = 1 in [0, 10]\nconstraint x >= 2\ngoal satisfy`);
    expect(load(wbSatJson.toJSON()).toJSON()).toEqual(wbSatJson.toJSON());

    // HiGHS adapter infeasible / unbounded / error / Generals branches
    const wbLp = load(`variable x: integer = 0\nconstraint x <= 5\ngoal maximize(x)`);
    const mk = (status: string): HighsLike => ({
      solve: () => ({ Status: status }),
    });
    expect(wbLp.solve({ backend: createHighsBackend(mk('Infeasible')) }).status).toBe('infeasible');
    expect(wbLp.solve({ backend: createHighsBackend(mk('Unbounded')) }).status).toBe('unbounded');
    expect(wbLp.solve({ backend: createHighsBackend(mk('Unknown')) }).status).toBe('error');

    // CLI solve text output, --goal, --write-json, --max-evals, --tol, and error cases
    const files: Record<string, string> = {
      'm.datacalc': `variable x: number = 0 in [0, 10]\nconstraint x >= 3\ngoal minimize(x)\n`,
      'inf.datacalc': `variable x: number = 0 in [0, 2]\nconstraint x >= 5\ngoal minimize(x)\n`,
    };
    const rText = makeCliIo(files);
    expect(runCli(['solve', 'm.datacalc', '--max-evals', '500', '--tol', '1e-6'], rText.io)).toBe(0);
    expect(rText.out()).toContain('OPTIMAL');

    const rGoal = makeCliIo(files);
    expect(runCli(['solve', 'm.datacalc', '--goal', 'maximize(x)', '--write-json'], rGoal.io)).toBe(0);
    expect(rGoal.out()).toContain('"datacalc"');

    const rSat = makeCliIo(files);
    expect(runCli(['solve', 'm.datacalc', '--goal', 'satisfy'], rSat.io)).toBe(0);

    const rInf = makeCliIo(files);
    expect(runCli(['solve', 'inf.datacalc'], rInf.io)).toBe(1);

    const rBad = makeCliIo(files);
    expect(runCli(['solve', 'm.datacalc', '--goal', 'bogus'], rBad.io)).toBe(2);
    expect(runCli(['solve', 'm.datacalc', '--target', 'noequals'], rBad.io)).toBe(2);
    expect(runCli(['solve', 'm.datacalc', '--max-evals', '-5'], rBad.io)).toBe(2);
    expect(runCli(['solve', 'm.datacalc', '--tol', '0'], rBad.io)).toBe(2);
  });

  it('covers gas exhaustion, B&B node cap, PMT AD, compound constraints, and async backend', async () => {
    // Gas exhaustion & no-variables diagnostic
    const wbNoVar = load('input x: number = 1\ngoal minimize(x)');
    const rNoVar = wbNoVar.solve();
    expect(rNoVar.status).toBe('error');
    expect(rNoVar.diagnostics.some((d) => d.code === 'DC6007-no-variables')).toBe(true);

    // Compound constraints (&&, AND, strict <, >) + vary on cell path
    const wbComp = load(
      `
sheet S {
  key id: string
  v: number = 1 { min: 0, max: 10 }
}
total = SUM(S.v)
constraint total > 1 && AND(total < 9, total >= 2)
goal minimize(total)
`,
      { rows: { S: [{ id: 'a', v: 5 }] } },
    );
    const rComp = wbComp.solve({ vary: ['S["a"].v'] });
    expect(rComp.status).toBe('optimal');
    expect(wbComp.get('S["a"].v')).toBeCloseTo(2, 4);

    // Smooth 2D NLP with PMT dual-number derivative
    const wbPmt = load(`
variable principal: number = 200000 in [100000, 500000]
variable rate: number = 0.05 in [0.02, 0.12]
pmt = PMT(rate / 12, 360, -principal)
goal minimize((pmt - 1500) ** 2 + (rate - 0.06) ** 2 * 1000000)
`);
    const rPmt = wbPmt.solve();
    expect(rPmt.status).toBe('optimal');
    expect(rPmt.problemClass).toBe('nlp-smooth');

    // MILP node cap with incumbent or limit_exceeded
    const wbCap = load(`
variable a: integer = 0 in [0, 10]
variable b: integer = 0 in [0, 10]
variable c: integer = 0 in [0, 10]
constraint 2 * a + 3 * b + 5 * c <= 19
goal maximize(5 * a + 7 * b + 11 * c)
`);
    const rCap = wbCap.solve({ limits: { maxBranchNodes: 1 } });
    expect(['optimal', 'feasible', 'limit_exceeded']).toContain(rCap.status);

    // Async SolverBackend path
    const wbAsync = load(`
variable x: number = 0 in [0, 10]
constraint x <= 6
goal maximize(2 * x)
`);
    const rAsync = await wbAsync.solveAsync({
      backend: {
        name: 'async-mock',
        supports: ['lp'],
        async solveLinear() {
          await Promise.resolve();
          return { status: 'optimal', x: [6], objectiveValue: 12 };
        },
      },
    });
    expect(rAsync.status).toBe('optimal');
    expect(rAsync.solver).toBe('async-mock');
    expect(wbAsync.get('x')).toBe(6);

    // Gas limit exhaustion on blackbox
    const wbGas = load(`
variable x: number = 0 in [0, 10]
variable y: number = 0 in [0, 10]
goal minimize(abs(x - 3) + abs(y - 4))
`);
    const rGas = wbGas.solve({ limits: { solveGasBudget: 5 } });
    expect(['limit_exceeded', 'infeasible', 'feasible']).toContain(rGas.status);
  });
});
