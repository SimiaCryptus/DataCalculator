import { describe, expect, it } from 'vitest';
import { buildView, defaultViews, load, parseViewDecl, type FormTree, type TableTree } from '../src';

const MORT = `input principal: money(USD) = 300000 { min: 0 }
input annualRate: percent = 6.5% { min: 0, max: 30% }
input years: integer = 30 { min: 1, max: 50 }
n = years * 12
payment = PMT(annualRate / 12, n, -principal)`;

describe('view declarations', () => {
  it('parses the fixed vocabulary', () => {
    expect(parseViewDecl('view form(principal, annualRate, years) -> payment')).toEqual({
      kind: 'form',
      inputs: ['principal', 'annualRate', 'years'],
      outputs: ['payment'],
    });
    expect(parseViewDecl('view table(OrderLines: product.name, quantity, total)')).toEqual({
      kind: 'table',
      sheet: 'OrderLines',
      columns: ['product.name', 'quantity', 'total'],
    });
    expect(parseViewDecl('view value(grandTotal)')).toEqual({ kind: 'value', path: 'grandTotal' });
  });
  it('is closed', () => {
    expect(() => parseViewDecl('view chart(x)')).toThrow(/Unknown view kind/);
    expect(() => parseViewDecl('view value(x) extra')).toThrow();
  });
});

describe('view trees', () => {
  it('builds a form in display scale', () => {
    const wb = load(`${MORT}\nview form(principal, annualRate, years) -> payment, n`);
    const { tree, diagnostics } = buildView(wb, parseViewDecl(wb.views[0]!));
    const t = tree as FormTree;
    expect(diagnostics).toEqual([]);
    expect(t.fields.map((f) => f.display)).toEqual(['300000', '6.5', '30']);
    expect(t.fields[1]).toMatchObject({ control: 'number', min: 0, max: 30 });
    expect(t.outputs[0]).toMatchObject({ path: 'payment' });
    expect(t.outputs[0]!.format).toBeUndefined();
    expect(t.outputs[1]!.value).toBe(360);
    expect(t.fields[0]).toMatchObject({ name: 'principal' });
  });

  it('reports constraint issues', () => {
    const wb = load(MORT);
    expect(wb.issues('years')).toEqual([]);
    wb.set('years', 60);
    expect(wb.issues('years')).toEqual(['Must be at most 50']);
    wb.set('years', 'soon');
    expect(wb.issues('years')[0]).toMatch(/not a valid/);
  });

  it('builds tables with path columns and editability', () => {
    const wb = load(
      `sheet Products {
  key id: string
  name: string
  price: number
}
sheet Lines {
  product: ref Products
  qty: integer
  total = qty * product.price
}`,
      { rows: { Products: [{ id: 'P1', name: 'Widget', price: 4 }], Lines: [{ product: 'P1', qty: 2 }] } },
    );
    const { tree, diagnostics } = buildView(
      wb,
      parseViewDecl('view table(Lines: product.name, product, qty, total, nope)'),
    );
    const t = tree as TableTree;
    expect(diagnostics).toHaveLength(1);
    expect(t.columns.map((c) => [c.path, c.editable])).toEqual([
      ['product.name', false],
      ['product', true],
      ['qty', true],
      ['total', false],
    ]);
    expect(t.columns[1]!.refTarget).toBe('Products');
    expect(t.rows[0]!.cells.map((c) => c.display)).toEqual(['Widget', 'P1', '2', '8']);
    expect(t.newRow.map((f) => f.name)).toEqual(['product', 'qty']);
  });

  it('generates default views', () => {
    const wb = load(MORT);
    expect(defaultViews(wb)).toEqual([
      { kind: 'form', inputs: ['principal', 'annualRate', 'years'], outputs: ['n', 'payment'] },
    ]);
  });

  it('evaluates ad-hoc expressions with checking', () => {
    const wb = load('sheet P {\n  key id: string\n  m: number\n}', {
      rows: {
        P: [
          { id: 'a', m: 1 },
          { id: 'b', m: 5 },
        ],
      },
    });
    expect(wb.evaluate('COUNT(P[m > 2])')).toBe(1);
    const bad = wb.evaluate('P[mm > 2]');
    expect(typeof bad === 'object' && bad !== null && 'code' in bad && bad.code).toBe('TypeMismatch');
  });
});
