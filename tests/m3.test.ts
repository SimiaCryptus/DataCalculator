import { describe, expect, it } from 'vitest';
import { isError, load, type CanonicalJson } from '../src';

const INVOICE = `
taxRate = 7.5%
sheet Products {
  key id: string
  name: string { required }
  price: money(USD) { min: 0 }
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
  subtotal = sum(lines.total)
  discount = subtotal * customer.discount { overridable }
  total = subtotal - discount
}
sheet OrderLines {
  order: ref Orders
  product: ref Products
  quantity: integer { min: 1 }
  total = quantity * product.price
}
grandTotal = SUM(Orders.total)
constraint grandTotal >= 0
view value(grandTotal)
`;

const rows = {
  Products: [{ id: 'P1', name: 'Widget', price: 10 }],
  Customers: [{ id: 'C1', name: 'Ada', discount: 0.1 }],
  Orders: [{ id: 'A-1', customer: 'C1' }],
  OrderLines: [
    { order: 'A-1', product: 'P1', quantity: 3 },
    { order: 'A-1', product: 'P1', quantity: 2 },
  ],
};

describe('text syntax', () => {
  it('prints canonical text with current inputs', () => {
    const wb = load('input a: number = 5   { min: 0 }\nb = a^2');
    wb.set('a', 7);
    expect(wb.toSource()).toBe('input a: number = 7 { min: 0 }\nb = a ** 2\n');
  });

  it('reaches a fixed point after one pass', () => {
    for (const src of [
      INVOICE,
      'sheet L ordered by d {\n  d: date\n  x: number\n  b = (prev?.b ?? 0) + x\n}',
      'x = "a\\"b\\nc"\nvariable p in [1, 2]\ngoal minimize(x)',
    ]) {
      const once = load(src).toSource();
      expect(load(once).diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
      expect(load(once).toSource()).toBe(once);
    }
  });
});

describe('canonical JSON', () => {
  const edited = () => {
    const wb = load(INVOICE, { rows });
    wb.set('Orders["A-1"].discount', 2);
    wb.addRow('Products', { id: 'P2', name: 'Mystery', price: 'TBD' });
    return wb;
  };

  it('round-trips losslessly, including overrides, drafts and opaque ids', () => {
    const j = edited().toJSON();
    expect(j.sheets!['OrderLines']!.rows![0]).toMatchObject({ _id: '#1', order: 'A-1' });
    expect(j.sheets!['Orders']!.overrides).toEqual({ 'A-1': { discount: 2 } });
    const wb2 = load(j);
    expect(wb2.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expect(wb2.toJSON()).toEqual(j);
    expect(wb2.get('Orders["A-1"].total')).toBe(48);
    expect(wb2.isOverridden('Orders["A-1"].discount')).toBe(true);
    const v = wb2.get('Products["P2"].price');
    expect(isError(v) && v.raw).toBe('TBD');
    expect(wb2.addRow('OrderLines', { order: 'A-1', product: 'P1', quantity: 1 })).toBe('#3');
  });

  it('keeps formulas as canonical source text', () => {
    const j = load(INVOICE).toJSON();
    expect(j.sheets!['Orders']!.columns['subtotal']).toEqual({ formula: 'SUM(lines.total)' });
    expect(j.sheets!['Customers']!.columns['discount']).toEqual({ type: 'percent', default: '0%' });
    expect(j.constraints).toEqual(['grandTotal >= 0']);
    expect(j.views).toEqual(['view value(grandTotal)']);
  });

  it('rejects names and formulas that try to inject statements', () => {
    const j: CanonicalJson = {
      datacalc: '1.0',
      params: { a: { formula: '1\ninput evil: number = 1' }, 'b = 2\nc': { formula: '3' }, ok: { formula: '4' } },
    };
    const wb = load(j);
    expect(wb.diagnostics.filter((d) => d.code === 'DC4003-bad-json')).toHaveLength(2);
    expect(() => wb.get('evil')).toThrow();
    expect(wb.get('ok')).toBe(4);
  });
});
