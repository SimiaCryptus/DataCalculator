import { describe, expect, it } from 'vitest';
import { createCpSatBackend, load, type CpSatLike } from '../src';

describe('global constraint functions (directed evaluation)', () => {
  it('evaluates ALLDIFFERENT, NO_OVERLAP, and CUMULATIVE accurately', () => {
    const wb = load(
      `
sheet Tasks {
  key id: string
  start: integer
  dur: integer
  workers: integer
}
diff = ALLDIFFERENT(Tasks.start)
noOv = NO_OVERLAP(Tasks, start, dur)
cumOk = CUMULATIVE(Tasks, start, dur, workers, 4)
cumTight = CUMULATIVE(Tasks, t => t.start, t => t.dur, t => t.workers, 2)
`,
      {
        rows: {
          Tasks: [
            { id: 'T1', start: 0, dur: 3, workers: 2 },
            { id: 'T2', start: 2, dur: 2, workers: 2 },
            { id: 'T3', start: 4, dur: 2, workers: 1 },
          ],
        },
      },
    );
    expect(wb.get('diff')).toBe(true);
    expect(wb.get('noOv')).toBe(false); // T1 [0,3) overlaps T2 [2,4)
    expect(wb.get('cumOk')).toBe(true); // peak load at t=2 is 2+2=4 <= 4
    expect(wb.get('cumTight')).toBe(false); // peak load 4 > 2

    wb.set('Tasks["T2"].start', 3);
    wb.set('Tasks["T3"].start', 5);
    expect(wb.get('noOv')).toBe(true);
    expect(wb.get('cumTight')).toBe(true);
  });
});

describe('CP-FD solver (constraint satisfaction & scheduling)', () => {
  it('solves graph coloring / ALLDIFFERENT + != CSP with goal satisfy', () => {
    const wb = load(`
variable a: integer = 1 in [1, 3]
variable b: integer = 1 in [1, 3]
variable c: integer = 1 in [1, 3]
variable d: integer = 1 in [1, 3]
constraint ALLDIFFERENT([a, b, c])
constraint d != b
constraint d != c
constraint a < b
goal satisfy
`);
    const res = wb.solve();
    expect(res.status).toBe('optimal');
    expect(res.problemClass).toBe('cp');
    expect(res.solver).toBe('cp-fd');
    const a = wb.get('a') as number;
    const b = wb.get('b') as number;
    const c = wb.get('c') as number;
    const d = wb.get('d') as number;
    expect(new Set([a, b, c]).size).toBe(3);
    expect(a < b).toBe(true);
    expect(d).not.toBe(b);
    expect(d).not.toBe(c);
  });

  it('proves infeasibility via pigeonhole propagation', () => {
    const wb = load(`
variable a: integer = 1 in [1, 2]
variable b: integer = 1 in [1, 2]
variable c: integer = 1 in [1, 2]
constraint ALLDIFFERENT([a, b, c])
goal satisfy
`);
    const res = wb.solve();
    expect(res.status).toBe('infeasible');
    expect(res.problemClass).toBe('cp');
  });

  it('solves shift rostering with solvable ref variables minimizing total cost', () => {
    const wb = load(
      `
sheet Nurses {
  key id: string
  rate: money(USD)
}
sheet Shifts {
  key id: string
  hours: integer
  variable nurse: ref Nurses
  cost = nurse.rate * hours
}
totalCost = SUM(Shifts.cost)
constraint ALLDIFFERENT(Shifts.nurse)
goal minimize(totalCost)
`,
      {
        rows: {
          Nurses: [
            { id: 'Alice', rate: 60 },
            { id: 'Bob', rate: 40 },
            { id: 'Carol', rate: 50 },
          ],
          Shifts: [
            { id: 'Long', hours: 10, nurse: 'Alice' },
            { id: 'Med', hours: 6, nurse: 'Alice' },
            { id: 'Short', hours: 4, nurse: 'Alice' },
          ],
        },
      },
    );
    // Cheapest assignment: Long(10h)->Bob(40)=400, Med(6h)->Carol(50)=300, Short(4h)->Alice(60)=240 => total 940
    const res = wb.solve();
    expect(res.status).toBe('optimal');
    expect(res.problemClass).toBe('cp');
    expect(wb.get('totalCost')).toBe(940);
    expect(wb.get('Shifts["Long"].nurse')).toMatchObject({ kind: 'ref', sheet: 'Nurses', id: 'Bob' });
    expect(wb.get('Shifts["Med"].nurse')).toMatchObject({ kind: 'ref', sheet: 'Nurses', id: 'Carol' });
    expect(wb.get('Shifts["Short"].nurse')).toMatchObject({ kind: 'ref', sheet: 'Nurses', id: 'Alice' });
  });

  it('solves disjunctive job scheduling with NO_OVERLAP and precedence minimizing makespan', () => {
    const wb = load(
      `
sheet Jobs {
  key id: string
  duration: integer
  predecessor: ref Jobs?
  variable start: integer = 0 in [0, 12]
  end = start + duration
  constraint predecessor == null || start >= predecessor.end
}
makespan = MAX(Jobs.end)
constraint NO_OVERLAP(Jobs, start, duration)
goal minimize(makespan)
`,
      {
        rows: {
          Jobs: [
            { id: 'Prep', duration: 3, predecessor: null, start: 0 },
            { id: 'Build', duration: 4, predecessor: 'Prep', start: 0 },
            { id: 'Test', duration: 2, predecessor: 'Build', start: 0 },
            { id: 'Docs', duration: 2, predecessor: null, start: 0 },
          ],
        },
      },
    );
    // Sum of all durations = 3+4+2+2 = 11; non-overlapping optimal makespan == 11
    const res = wb.solve();
    expect(res.status).toBe('optimal');
    expect(res.problemClass).toBe('cp');
    expect(wb.get('makespan')).toBe(11);
    expect(wb.constraints().every((c) => c.ok)).toBe(true);
  });

  it('solves resource-constrained scheduling with CUMULATIVE', () => {
    const wb = load(
      `
sheet Tasks {
  key id: string
  dur: integer
  workers: integer
  variable start: integer = 0 in [0, 8]
  end = start + dur
}
makespan = MAX(Tasks.end)
constraint CUMULATIVE(Tasks, start, dur, workers, 3)
goal minimize(makespan)
`,
      {
        rows: {
          Tasks: [
            { id: 'A', dur: 2, workers: 2, start: 0 },
            { id: 'B', dur: 2, workers: 2, start: 0 },
            { id: 'C', dur: 2, workers: 1, start: 0 },
          ],
        },
      },
    );
    // A(2w) + C(1w) = 3w can run in parallel at [0,2), then B(2w) at [2,4) => optimal makespan = 4
    const res = wb.solve();
    expect(res.status).toBe('optimal');
    expect(res.problemClass).toBe('cp');
    expect(wb.get('makespan')).toBe(4);
    expect(wb.constraints().every((c) => c.ok)).toBe(true);
  });
});

describe('Sequencing solver (2-opt & Or-opt over ordered by + ALLDIFFERENT)', () => {
  it('optimizes delivery stop sequence using ordered by + prev leg distances', () => {
    const wb = load(
      `
sheet Stops ordered by seq {
  key id: string
  x: number
  y: number
  variable seq: integer = 1 in [1, 6]
  legDist = prev == null ? 0 : sqrt((x - prev.x) ** 2 + (y - prev.y) ** 2)
}
totalDist = SUM(Stops.legDist)
constraint ALLDIFFERENT(Stops.seq)
goal minimize(totalDist)
`,
      {
        rows: {
          Stops: [
            { id: 'A', x: 0, y: 0, seq: 1 },
            { id: 'B', x: 10, y: 0, seq: 2 },
            { id: 'C', x: 2, y: 0, seq: 3 },
            { id: 'D', x: 8, y: 0, seq: 4 },
            { id: 'E', x: 5, y: 0, seq: 5 },
            { id: 'F', x: 1, y: 0, seq: 6 },
          ],
        },
      },
    );
    // Collinear points on [0, 10]: initial scrambled order has huge zigzag distance; optimal monotonic order has distance 10!
    const initDist = wb.get('totalDist') as number;
    expect(initDist).toBeGreaterThan(25);

    const res = wb.solve();
    expect(res.status).toBe('optimal');
    expect(res.problemClass).toBe('sequencing');
    expect(res.solver).toBe('seq-2opt');
    expect(wb.get('totalDist')).toBeCloseTo(10, 5);
    expect(wb.constraints().every((c) => c.ok)).toBe(true);
  });
});

describe('Pluggable CP-SAT backend adapter', () => {
  it('routes CP problems to custom CpSatLike backend (sync & async)', async () => {
    const wb = load(`
variable a: integer = 1 in [1, 3]
variable b: integer = 1 in [1, 3]
constraint a != b
goal minimize(a + b)
`);
    const syncMock: CpSatLike = {
      solveCp: () => ({ status: 'OPTIMAL', values: [1, 2], objectiveValue: 3, branches: 2 }),
    };
    const r1 = wb.solve({ backend: createCpSatBackend(syncMock) });
    expect(r1.status).toBe('optimal');
    expect(r1.solver).toBe('cp-sat');
    expect(wb.get('a')).toBe(1);
    expect(wb.get('b')).toBe(2);

    const asyncMock: CpSatLike = {
      solveCp: async () => {
        await Promise.resolve();
        return { status: 'FEASIBLE', values: [2, 1], objectiveValue: 3 };
      },
    };
    const r2 = await wb.solveAsync({ backend: createCpSatBackend(asyncMock) });
    expect(r2.status).toBe('feasible');

    const statusOf = (status: 'INFEASIBLE' | 'MODEL_INVALID' | 'UNKNOWN') =>
      wb.solve({ backend: createCpSatBackend({ solveCp: () => ({ status }) }) }).status;
    expect(statusOf('INFEASIBLE')).toBe('infeasible');
    expect(statusOf('MODEL_INVALID')).toBe('error');
    expect(statusOf('UNKNOWN')).toBe('limit_exceeded');
  });
});
