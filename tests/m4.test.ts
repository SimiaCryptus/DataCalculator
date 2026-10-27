import { describe, expect, it } from 'vitest';
import { isError, load } from '../src';

const LEDGER = `
openingBalance = 100
sheet Ledger ordered by date {
  date: date
  amount: number
  balance = (prev?.balance ?? openingBalance) + amount
}
`;

describe('ordered sheets', () => {
  const ledger = () =>
    load(LEDGER, {
      rows: {
        Ledger: [
          { date: '2024-03-01', amount: 10 },
          { date: '2024-01-01', amount: 5 },
          { date: '2024-02-01', amount: -3 },
        ],
      },
    });

  it('computes running balances in declared order', () => {
    const wb = ledger();
    expect(wb.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expect(wb.get('Ledger.balance')).toEqual([105, 102, 112]);
    expect(wb.get('Ledger["#1"].balance')).toBe(112);
  });

  it('re-sorts when the order key changes', () => {
    const wb = ledger();
    wb.set('Ledger["#2"].date', '2024-04-01');
    expect(wb.get('Ledger["#3"].balance')).toBe(97);
    expect(wb.get('Ledger["#1"].balance')).toBe(107);
    expect(wb.get('Ledger["#2"].balance')).toBe(112);
  });

  it('places inserted rows by key', () => {
    const wb = ledger();
    wb.addRow('Ledger', { date: '2023-12-01', amount: 1 });
    expect(wb.get('Ledger.balance')).toEqual([101, 106, 103, 113]);
  });

  it('rejects prev on an unordered sheet', () => {
    const wb = load('sheet T {\n  a: number\n  b = prev?.a\n}');
    expect(wb.diagnostics.some((d) => d.code === 'DC2012-prev')).toBe(true);
  });

  it('detects prev/next loops at instance level', () => {
    const wb = load('sheet T ordered by k {\n  k: number\n  x = (prev?.x ?? 0) + (next?.x ?? 0) + 1\n}', {
      rows: { T: [{ k: 1 }, { k: 2 }] },
    });
    const v = wb.get('T["#1"].x');
    expect(isError(v) && v.code).toBe('CycleDetected');
  });

  it('still rejects a true self-cycle', () => {
    const wb = load('sheet T ordered by k {\n  k: number\n  y = this.y + 1\n}');
    expect(wb.diagnostics.some((d) => d.code === 'DC3001-cycle')).toBe(true);
  });
});

describe('self-ref hierarchies', () => {
  const SRC = `
sheet Employees {
  key id: string
  manager: ref Employees?
  depth = (manager?.depth ?? -1) + 1
  reports = COUNT(Employees[it.manager == this])
}`;
  const wb = () =>
    load(SRC, { rows: { Employees: [{ id: 'a' }, { id: 'b', manager: 'a' }, { id: 'c', manager: 'b' }] } });
  it('requires it. or this. in a predicate over its own sheet', () => {
    const w = load(SRC.replace('it.manager', 'manager'));
    const d = w.diagnostics.find((x) => x.code === 'DC2041-ambiguous-name');
    expect(d?.suggestions).toEqual(['it.manager', 'this.manager']);
  });

  it('computes depth through the data', () => {
    const w = wb();
    expect(w.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expect(w.get('Employees.depth')).toEqual([0, 1, 2]);
    expect(w.get('Employees.reports')).toEqual([1, 1, 0]);
  });

  it('turns a data loop into CycleDetected and recovers', () => {
    const w = wb();
    w.set('Employees["a"].manager', 'c');
    for (const id of ['a', 'b', 'c']) {
      const v = w.get(`Employees["${id}"].depth`);
      expect(isError(v) && v.code).toBe('CycleDetected');
    }
    w.set('Employees["a"].manager', null);
    expect(w.get('Employees.depth')).toEqual([0, 1, 2]);
  });
});

describe('relation indexes', () => {
  const SRC = `
sheet Orders {
  key id: string
  viaIndex = OrderLines[order == this].qty
  viaScan  = OrderLines.where(x => x.order == this).qty
}
sheet OrderLines {
  order: ref Orders
  qty: number
}`;
  const rows = {
    Orders: [{ id: 'A' }, { id: 'B' }],
    OrderLines: [{ order: 'A', qty: 1 }, { order: 'B', qty: 2 }, { order: 'A', qty: 3 }, { qty: 4 }],
  };

  it('agrees with a scan, including after edits and deletes', () => {
    const wb = load(SRC, { rows });
    const check = () => expect(wb.get('Orders.viaIndex')).toEqual(wb.get('Orders.viaScan'));
    expect(wb.get('Orders["A"].viaIndex')).toEqual([1, 3]);
    check();
    wb.set('OrderLines["#2"].order', 'A');
    expect(wb.get('Orders["A"].viaIndex')).toEqual([1, 2, 3]);
    check();
    wb.addRow('OrderLines', { order: 'B', qty: 9 });
    check();
    wb.removeRow('Orders', 'B');
    check();
  });
});
