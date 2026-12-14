// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { load, mount, mountForm } from '../src';

describe('optimization DOM & view integration', () => {
  it('renders Solve button in mount() for workbooks with variables and a goal', () => {
    const wb = load(`
variable principal: money(USD) = 300000 in [50000, 2000000]
input annualRate: percent = 6.5%
input years: integer = 30
payment = PMT(annualRate / 12, years * 12, -principal)
goal target(payment, 2500)
view form(principal, annualRate, years) -> payment
`);
    const host = document.createElement('div');
    const mounted = mount(wb, host);
    const varInput = host.querySelector<HTMLInputElement>('input[name="principal"]');
    expect(varInput?.getAttribute('data-variable')).toBe('true');

    const btn = host.querySelector<HTMLButtonElement>('.dc-solve-btn');
    const status = host.querySelector<HTMLElement>('.dc-solve-status');
    expect(btn).not.toBeNull();
    btn!.click();

    expect(status?.textContent).toContain('optimal');
    expect(wb.get('payment')).toBeCloseTo(2500, 3);
    mounted.destroy();
  });

  it('wires data-variable and data-calc-solve in plain HTML mountForm()', () => {
    const form = document.createElement('form');
    form.innerHTML = `
      <input type="number" name="price" value="20" min="10" max="100" data-variable />
      <output name="profit"></output>
      <button type="button" data-calc-solve>Optimize</button>
      <output data-calc-solve-status></output>
    `;
    const mounted = mountForm(
      form,
      `
demand = 1000 - 8 * price
profit = (price - 15) * demand
goal maximize(profit)
`,
    );
    const btn = form.querySelector<HTMLButtonElement>('[data-calc-solve]')!;
    const status = form.querySelector<HTMLElement>('[data-calc-solve-status]')!;
    const input = form.querySelector<HTMLInputElement>('input[name="price"]')!;
    btn.click();

    expect(status.textContent).toContain('optimal');
    expect(Number(input.value)).toBeCloseTo(70, 2);
    expect(mounted.workbook.get('profit')).toBeCloseTo(24200, 1);
    mounted.destroy();
  });
});
