// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { mountDocument } from '../src';

describe('plain HTML binding', () => {
  it('binds controls and outputs, scaling percent inputs', () => {
    document.body.innerHTML = `
      <form data-calc="m">
         <input type="text" inputmode="decimal" name="principal" value="300000" data-type="money(USD)">
        <input type="range" name="annualRate" value="6.5" min="0" max="15" step="0.125" data-type="percent">
        <select name="years"><option>15</option><option selected>30</option></select>
        <output name="payment" data-format="0.00"></output>
        <output data-formula="years * 12"></output>
      </form>
      <script type="text/x-datacalc" for="m">
        monthlyRate = annualRate / 12
        n           = years * 12
        payment     = principal * monthlyRate / (1 - (1 + monthlyRate) ** -n)
      </script>`;
    const [m] = mountDocument();
    const out = document.querySelector('output[name="payment"]')!;
    expect(out.textContent).toBe('1896.20');
    expect(document.querySelector('output[data-formula]')!.textContent).toBe('360');

    const p = document.querySelector<HTMLInputElement>('input[name="principal"]')!;
    p.value = '200000';
    p.dispatchEvent(new Event('input', { bubbles: true }));
    expect(out.textContent).toBe('1264.14');

    p.value = 'lots';
    p.dispatchEvent(new Event('input', { bubbles: true }));
    expect(out.textContent).toBe('#InvalidInput');
    expect(out.getAttribute('aria-invalid')).toBe('true');
    m!.destroy();
  });

  it('never interprets model values as markup', () => {
    document.body.innerHTML = `
      <form data-calc="x"><input name="t" value="<img src=x onerror=alert(1)>"><output name="t"></output></form>`;
    mountDocument();
    const out = document.querySelector('output')!;
    expect(out.children).toHaveLength(0);
    expect(out.textContent).toBe('<img src=x onerror=alert(1)>');
  });
});
