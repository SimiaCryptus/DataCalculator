// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { load, mount, mountDocument } from '../src';

const fire = (el: Element, type: string): void => {
  el.dispatchEvent(new Event(type, { bubbles: true }));
};

describe('data-calc-mount blocks', () => {
  it('renders default views, reports bad rows and cleans up', () => {
    document.body.innerHTML = `
      <div data-calc-mount="b"></div>
      <script type="text/x-datacalc" for="b">
        input x: number = 2
        y = x * 3
      </script>
      <script type="application/json" data-calc-rows for="b">[1]</script>`;
    const [m] = mountDocument();
    const host = document.querySelector('[data-calc-mount]')!;
    expect(host.querySelector('.dc-diagnostics')!.textContent).toContain('must hold an object');
    expect(host.querySelector('output')!.textContent).toBe('6');

    const x = host.querySelector<HTMLInputElement>('input[name="x"]')!;
    x.value = '5';
    fire(x, 'input');
    expect(host.querySelector('output')!.textContent).toBe('15');

    m!.destroy();
    expect(host.children).toHaveLength(0);
  });

  it('lists view diagnostics for unknown names', () => {
    const wb = load('input a: number = 1\nview form(nope) -> a');
    const host = document.createElement('div');
    document.body.replaceChildren(host);
    mount(wb, host);
    expect(host.querySelector('.dc-diagnostics')!.textContent).toContain('unknown input "nope"');
  });
});

describe('grid overrides and errors', () => {
  const make = (): HTMLElement => {
    const wb = load(
      `sheet O {
  key id: string
  base: number
  d: number = base * 2 { overridable }
}
view table(O)`,
      { rows: { O: [{ id: 'a', base: 3 }] } },
    );
    const host = document.createElement('div');
    document.body.replaceChildren(host);
    mount(wb, host);
    return host;
  };

  it('marks overridden cells, shows the formula value and clears', () => {
    const host = make();
    const d = host.querySelector<HTMLInputElement>('input[aria-label="D, row a"]')!;
    expect(d.value).toBe('6');
    d.value = '10';
    fire(d, 'change');
    expect(host.querySelector('td[data-overridden]')).not.toBeNull();
    expect(host.querySelector('.dc-formula')!.textContent).toContain('6');
    expect(host.querySelector<HTMLInputElement>('input[aria-label="D, row a"]')!.value).toBe('10');

    host.querySelector<HTMLButtonElement>('button[aria-label="Clear override of D, row a"]')!.click();
    expect(host.querySelector('td[data-overridden]')).toBeNull();
    expect(host.querySelector<HTMLInputElement>('input[aria-label="D, row a"]')!.value).toBe('6');
  });

  it('shows engine errors in the table caption', () => {
    const host = make();
    host.querySelector<HTMLInputElement>('input[aria-label="New id"]')!.value = 'a';
    [...host.querySelectorAll('button')].find((b) => b.textContent === 'Add row')!.click();
    expect(host.querySelector('caption')!.textContent).toContain('Duplicate');
  });
});
