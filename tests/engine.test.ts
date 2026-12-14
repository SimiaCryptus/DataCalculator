import { describe, expect, it } from 'vitest';
import { isError, load, type Value } from '../src';

const MORTGAGE = `
input principal: money(USD) = 300000   { min: 0 }
input annualRate: percent   = 6.5%     { min: 0, max: 30 }
input years: integer        = 30       { min: 1, max: 50 }

monthlyRate = annualRate / 12
n           = years * 12
payment     = principal * monthlyRate / (1 - (1 + monthlyRate) ** -n)
viaPmt      = PMT(monthlyRate, n, -principal)
`;

const INVOICE = `
taxRate = 7.5%

sheet Products {
  key id: string
  name: string           { required }
  price: money(USD)      { min: 0 }
}

sheet Customers {
  key id: string
  name: string
  discount: percent = 0%
}

sheet Orders {
  key id: string
  customer: ref Customers
  lines = OrderLines[order == this]

  subtotal = SUM(lines.total)
  discount = subtotal * customer.discount   { overridable }
  tax      = (subtotal - discount) * taxRate
  total    = subtotal - discount + tax
}

sheet OrderLines {
  order: ref Orders
  product: ref Products
  quantity: integer      { min: 1 }

  unitPrice = product.price
  total     = quantity * unitPrice
}

grandTotal = SUM(Orders.total)
`;

const invoice = () =>
  load(INVOICE, {
    rows: {
      Products: [{ id: 'P1', name: 'Widget', price: 10 }],
      Customers: [{ id: 'C1', name: 'Ada', discount: 0.1 }],
      Orders: [{ id: 'A-1', customer: 'C1' }],
      OrderLines: [
        { order: 'A-1', product: 'P1', quantity: 3 },
        { order: 'A-1', product: 'P1', quantity: 2 },
      ],
    },
  });

const num = (v: Value): number => {
  if (typeof v !== 'number') throw new Error(`not a number: ${JSON.stringify(v)}`);
  return v;
};

describe('params', () => {
  it('computes the mortgage example', () => {
    const wb = load(MORTGAGE);
    expect(wb.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expect(num(wb.get('payment'))).toBeCloseTo(1896.2, 1);
    expect(num(wb.get('viaPmt'))).toBeCloseTo(1896.2, 1);
  });
  it('recalculates when an input changes', () => {
    const wb = load(MORTGAGE);
    wb.set('principal', 200000);
    expect(num(wb.get('payment'))).toBeCloseTo(1264.14, 1);
    wb.set('annualRate', '5%');
    expect(num(wb.get('annualRate'))).toBeCloseTo(0.05);
  });
  it('rejects setting a formula', () => {
    expect(() => load(MORTGAGE).set('payment', 1)).toThrow();
  });
});

describe('relations', () => {
  it('follows refs, reverse relations and aggregates', () => {
    const wb = invoice();
    expect(wb.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expect(wb.get('Orders["A-1"].subtotal')).toBe(50);
    expect(num(wb.get('Orders["A-1"].discount'))).toBeCloseTo(5);
    expect(num(wb.get('Orders["A-1"].total'))).toBeCloseTo(48.375);
    expect(num(wb.get('grandTotal'))).toBeCloseTo(48.375);
  });

  it('reports exactly the changed nodes', () => {
    const wb = invoice();
    let changed: string[] = [];
    wb.on('change', (c) => {
      changed = [...c.changed].sort();
    });
    wb.set('OrderLines["#1"].quantity', 4);
    expect(changed).toEqual(
      expect.arrayContaining([
        'OrderLines.quantity',
        'OrderLines.total',
        'Orders.subtotal',
        'Orders.total',
        'grandTotal',
      ]),
    );
    expect(changed).not.toContain('OrderLines.unitPrice');
    wb.set('Products["P1"].name', 'Gadget');
    expect(changed).toEqual(['Products.name']);
  });

  it('turns a deleted reference into NotFound instead of losing data', () => {
    const wb = invoice();
    wb.removeRow('Products', 'P1');
    const v = wb.get('OrderLines["#1"].unitPrice');
    expect(isError(v) && v.code).toBe('NotFound');
    const sub = wb.get('Orders["A-1"].subtotal');
    expect(isError(sub) && sub.code).toBe('NotFound');
    expect(wb.get('OrderLines["#1"].quantity')).toBe(3);
  });

  it('supports overrides on overridable columns', () => {
    const wb = invoice();
    wb.set('Orders["A-1"].discount', 2);
    expect(wb.isOverridden('Orders["A-1"].discount')).toBe(true);
    expect(num(wb.formulaValue('Orders["A-1"].discount'))).toBeCloseTo(5);
    expect(num(wb.get('Orders["A-1"].total'))).toBeCloseTo(51.6);
    wb.set('Orders["A-1"].discount', null);
    expect(num(wb.get('Orders["A-1"].total'))).toBeCloseTo(48.375);
    expect(() => wb.set('Orders["A-1"].subtotal', 1)).toThrow();
  });

  it('preserves invalid draft input as InvalidInput', () => {
    const wb = invoice();
    wb.addRow('Products', { id: 'P2', name: 'Mystery', price: 'TBD' });
    const v = wb.get('Products["P2"].price');
    expect(isError(v) && v.code).toBe('InvalidInput');
    expect(isError(v) && v.raw).toBe('TBD');
  });

  it('adds rows and updates aggregates', () => {
    const wb = invoice();
    wb.addRow('OrderLines', { order: 'A-1', product: 'P1', quantity: 5 });
    expect(wb.get('Orders["A-1"].subtotal')).toBe(100);
  });
});

describe('scope', () => {
  const SRC = (pred: string) => `
sheet A {
  key id: string
  discount: number
  n = COUNT(B[${pred}])
}
sheet B {
  a: ref A
  discount: number
}`;
  it('makes an ambiguous bare name a compile error', () => {
    const wb = load(SRC('discount > 0'));
    const d = wb.diagnostics.find((x) => x.code === 'DC2041-ambiguous-name');
    expect(d?.suggestions).toEqual(['it.discount', 'this.discount']);
  });
  it('accepts the explicit form', () => {
    const wb = load(SRC('it.discount > 0'), {
      rows: {
        A: [{ id: 'x', discount: 1 }],
        B: [
          { a: 'x', discount: 2 },
          { a: 'x', discount: 0 },
        ],
      },
    });
    expect(wb.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expect(wb.get('A["x"].n')).toBe(1);
  });
  it('suggests near-miss names', () => {
    const wb = load('rate = 1\nx = rat * 2');
    expect(wb.diagnostics[0]?.suggestions).toContain('rate');
  });
});

describe('graph and semantics', () => {
  it('reports cycles with their path and keeps computing the rest', () => {
    const wb = load('a = b + 1\nb = a + 1\nc = 5');
    expect(wb.diagnostics.some((d) => d.code === 'DC3001-cycle' && d.message.startsWith('Cycle:'))).toBe(true);
    const a = wb.get('a');
    expect(isError(a) && a.code).toBe('CycleDetected');
    expect(wb.get('c')).toBe(5);
  });

  it('stops propagation when a value does not change (early cutoff)', () => {
    const wb = load('input a: number = 5\nx = a > 0 ? 1 : 0\ny = x * 10');
    let changed: string[] = [];
    wb.on('change', (c) => {
      changed = [...c.changed];
    });
    wb.set('a', 6);
    expect(changed).toEqual(['a']);
  });

  it('batches writes into one notification', () => {
    const wb = load('input a: number = 1\ninput b: number = 2\nc = a + b');
    let calls = 0;
    wb.on('change', () => {
      calls++;
    });
    wb.batch(() => {
      wb.set('a', 10);
      wb.set('b', 20);
    });
    expect(calls).toBe(1);
    expect(wb.get('c')).toBe(30);
  });

  it('propagates nulls and errors, and recovers with ?? and try', () => {
    const wb = load(
      'input a: number = null\nx = a + 1\ny = a ?? 7\nz = 1 / 0\nw = try(1 / 0, -1)\ns = SUM([1, null, 2])',
    );
    expect(wb.get('x')).toBe(null);
    expect(wb.get('y')).toBe(7);
    const z = wb.get('z');
    expect(isError(z) && z.code).toBe('DivideByZero');
    expect(wb.get('w')).toBe(-1);
    expect(wb.get('s')).toBe(3);
  });

  it('does not evaluate untaken branches', () => {
    const wb = load('x = IF(true, 1, 1 / 0)\ny = false && (1 / 0 > 0)');
    expect(wb.get('x')).toBe(1);
    expect(wb.get('y')).toBe(false);
  });

  it('uses strict equality', () => {
    const wb = load('a = 1 == "1"\nb = null == null');
    expect(wb.get('a')).toBe(false);
    expect(wb.get('b')).toBe(true);
  });

  it('enforces the step budget deterministically', () => {
    const wb = load('x = SUM([1,2,3,4,5,6,7,8,9,10])', { limits: { gasPerEvaluation: 5 } });
    const x = wb.get('x');
    expect(isError(x) && x.code).toBe('LimitExceeded');
  });

  it('turns lexer errors into diagnostics', () => {
    const wb = load('x = y.constructor');
    expect(wb.diagnostics[0]?.code).toBe('DC1001-forbidden-name');
  });

  it('parses and solves variable and goal declarations', () => {
    const wb = load(
      'input price: number = 10\nvariable price in [10, 100]\ngoal minimize(price)\nconstraint price >= 20',
    );
    expect(wb.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expect(wb.constraints()[0]).toMatchObject({ source: 'price >= 20', ok: false });
    const res = wb.solve();
    expect(res.status).toBe('optimal');
    expect(wb.get('price')).toBeCloseTo(20, 6);
    expect(wb.constraints()[0]).toMatchObject({ source: 'price >= 20', ok: true });
  });

  it('supports collection operations', () => {
    const wb = load(
      `
sheet P {
  key id: string
  m: number
}
top = TOP(P, 2, by: m).id
cheap = COUNT(P.where(x => x.m < 3))
`,
      {
        rows: {
          P: [
            { id: 'a', m: 1 },
            { id: 'b', m: 5 },
            { id: 'c', m: 3 },
          ],
        },
      },
    );
    expect(wb.get('top')).toEqual(['b', 'c']);
    expect(wb.get('cheap')).toBe(1);
  });
});
