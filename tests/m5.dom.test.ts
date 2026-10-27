// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { load, mount, mountDocument, setSafeAttr } from '../src';

const fire = (el: Element, type: string): void => {
  el.dispatchEvent(new Event(type, { bubbles: true }));
};

describe('fixed vocabulary rendering', () => {
  it('renders a form and keeps outputs live', () => {
    const wb = load('input years: integer = 30 { min: 1, max: 50 }\nn = years * 12\nview form(years) -> n');
    const host = document.createElement('div');
    document.body.replaceChildren(host);
    const m = mount(wb, host);
    const input = host.querySelector<HTMLInputElement>('input[name="years"]')!;
    const out = host.querySelector('output')!;
    expect(input.value).toBe('30');
    expect(out.textContent).toBe('360');
    input.value = '15';
    fire(input, 'input');
    expect(out.textContent).toBe('180');
    input.value = '99';
    fire(input, 'input');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    m.destroy();
    expect(host.children).toHaveLength(0);
  });

  it('renders an editable grid with add and remove', () => {
    const wb = load(
      `sheet Items {
  key id: string
  label: string
  qty: integer { min: 1 }
  price: number
  total = qty * price
}
sum = SUM(Items.total)
view table(Items)
view value(sum)`,
      { rows: { Items: [{ id: 'a', label: '<b>x</b>', qty: 2, price: 3 }] } },
    );
    const host = document.createElement('div');
    document.body.replaceChildren(host);
    mount(wb, host);
    expect(host.querySelector('b')).toBeNull();
    expect(host.querySelector<HTMLInputElement>('input[aria-label="Label, row a"]')!.value).toBe('<b>x</b>');

    const qty = host.querySelector<HTMLInputElement>('input[aria-label="Qty, row a"]')!;
    qty.value = '5';
    fire(qty, 'change');
    expect(wb.get('sum')).toBe(15);
    expect(host.querySelector('.dc-value output')!.textContent).toBe('15');

    const q2 = host.querySelector<HTMLInputElement>('input[aria-label="Qty, row a"]')!;
    q2.value = '0';
    fire(q2, 'change');
    expect(host.querySelector('input[aria-label="Qty, row a"]')!.getAttribute('aria-invalid')).toBe('true');

    const set = (label: string, v: string): void => {
      host.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!.value = v;
    };
    set('New id', 'b');
    set('New qty', '1');
    set('New price', '4');
    [...host.querySelectorAll('button')].find((b) => b.textContent === 'Add row')!.click();
    expect(wb.get('sum')).toBe(4);
    host.querySelector<HTMLButtonElement>('button[aria-label="Remove row b"]')!.click();
    expect(wb.get('sum')).toBe(0);
  });
});

describe('plain HTML grids and templates', () => {
  it('binds data-calc-sheet and data-calc-each', () => {
    document.body.innerHTML = `
      <form data-calc="g">
        <input type="number" name="rate" value="2">
        <table data-calc-sheet="P" data-columns="name, price, scaled" data-editable="price"></table>
        <template data-calc-each="P[price > 5]"><p class="card" data-bind="name"></p></template>
      </form>
      <script type="text/x-datacalc" for="g">
        sheet P {
          key id: string
          name: string
          price: number
          scaled = price * rate
        }
      </script>
      <script type="application/json" data-calc-rows for="g">{"P":[{"id":"a","name":"A","price":3},{"id":"b","name":"B","price":10}]}</script>`;
    const [m] = mountDocument();
    const cards = (): string[] => [...document.querySelectorAll('.card')].map((c) => c.textContent ?? '');
    expect(cards()).toEqual(['B']);
    expect(document.querySelector('input[aria-label="Name, row a"]')).toBeNull();

    const price = document.querySelector<HTMLInputElement>('input[aria-label="Price, row a"]')!;
    price.value = '7';
    fire(price, 'change');
    expect(cards()).toEqual(['A', 'B']);
    expect(m!.workbook.get('P["a"].scaled')).toBe(14);

    const rate = document.querySelector<HTMLInputElement>('input[name="rate"]')!;
    rate.value = '3';
    fire(rate, 'input');
    expect(m!.workbook.get('P["b"].scaled')).toBe(30);
    m!.destroy();
    expect(cards()).toEqual([]);
  });

  it('binds whitelisted attributes and rejects others', () => {
    document.body.innerHTML = `
      <form data-calc="a">
        <input type="number" name="a" value="5" min="0" max="10">
        <button type="button" data-bind-attr="disabled: off, onclick: a">Go</button>
        <pre data-calc-diagnostics></pre>
      </form>
      <script type="text/x-datacalc" for="a">off = a > 3</script>`;
    mountDocument();
    const btn = document.querySelector('button')!;
    expect(btn.hasAttribute('disabled')).toBe(true);
    expect(btn.hasAttribute('onclick')).toBe(false);
    expect(document.querySelector('pre')!.textContent).toContain('onclick');

    const a = document.querySelector<HTMLInputElement>('input[name="a"]')!;
    a.value = '2';
    fire(a, 'input');
    expect(btn.hasAttribute('disabled')).toBe(false);
    a.value = '20';
    fire(a, 'input');
    expect(a.getAttribute('aria-invalid')).toBe('true');
    expect(() => setSafeAttr(btn, 'href', 'x')).toThrow();
  });
});
