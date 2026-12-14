import { err, isError, isRef, type Value } from '../core/types';
import { isNumericType } from '../engine/coerce';
import { load, type LoadOptions } from '../engine/workbook';
import { readPath, toDisplay } from '../view/tree';
import { isSafeAttr, setSafeAttr } from './safe';
import { mount, renderTable, show, type Mounted, type Part } from './views';

export type { Mounted } from './views';

type Control = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

const IDENT = /^[A-Za-z_]\w*$/;
/** data-type is spliced into generated source, so it must look like a type and nothing more. */
const SAFE_TYPE = /^[A-Za-z_][\w ,()?]*$/;

const splitList = (s: string | null): string[] =>
  (s ?? '')
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);

function controlType(el: Control): string {
  const dt = el.dataset.type;
  if (dt && SAFE_TYPE.test(dt)) return dt;
  if (el instanceof HTMLInputElement) {
    if (el.type === 'checkbox') return 'boolean';
    if (el.type === 'number' || el.type === 'range') return 'number';
    return 'string';
  }
  if (el instanceof HTMLSelectElement) {
    return [...el.options].every((o) => o.value.trim() !== '' && !Number.isNaN(Number(o.value))) ? 'number' : 'string';
  }
  return 'string';
}

/** HTML validation attributes become schema constraints, read in the control's display scale (§9.2). */
function constraintOpts(el: Control, type: string): string {
  const parts: string[] = [];
  if (isNumericType(type)) {
    const pct = /^percent\b/.test(type.trim());
    for (const k of ['min', 'max'] as const) {
      const raw = el.getAttribute(k);
      if (raw === null || raw.trim() === '') continue;
      const n = Number(raw);
      if (!Number.isFinite(n)) continue;
      parts.push(`${k}: ${pct ? n / 100 : n}`);
    }
  }
  if (el.hasAttribute('required')) parts.push('required');
  return parts.length ? ` { ${parts.join(', ')} }` : '';
}

function readControls(els: Control[], type: string): unknown {
  const radios = els.filter((e): e is HTMLInputElement => e instanceof HTMLInputElement && e.type === 'radio');
  const el = radios.length ? radios.find((r) => r.checked) : els[0];
  if (!el) return null;
  if (el instanceof HTMLInputElement && el.type === 'checkbox') return el.checked;
  // Browsers sanitize unparseable number input to "", flagging it only through validity.badInput.
  // Surface that as InvalidInput instead of silently treating it as blank (§5.8).
  if (el instanceof HTMLInputElement && el.validity.badInput) return err('InvalidInput', 'Not a valid number');
  const raw = el.value;
  if (isNumericType(type)) {
    if (raw.trim() === '') return null;
    const n = Number(raw);
    if (Number.isNaN(n)) return raw; // becomes InvalidInput(raw)
    return type.trim().startsWith('percent') ? n / 100 : n; // display scale → fraction (§9.2)
  }
  return raw;
}

/** `<template data-calc-each="collection">`: one clone per row, `data-bind` resolved against the row. */
function bindTemplate(wb: ReturnType<typeof load>, tpl: HTMLTemplateElement): { update(): void; destroy(): void } {
  let nodes: Node[] = [];
  const expr = tpl.getAttribute('data-calc-each') ?? '';
  const clear = (): void => {
    for (const n of nodes) n.parentNode?.removeChild(n);
    nodes = [];
  };
  const update = (): void => {
    clear();
    const doc = tpl.ownerDocument;
    const frag = doc.createDocumentFragment();
    const coll = wb.evaluate(expr);
    if (!Array.isArray(coll)) {
      const span = doc.createElement('span');
      show(span, isError(coll) ? coll : err('TypeMismatch', 'data-calc-each needs a collection of rows'), {});
      nodes.push(span);
      frag.append(span);
    } else {
      for (const r of coll as Value[]) {
        if (!isRef(r)) continue;
        const clone = tpl.content.cloneNode(true) as DocumentFragment;
        clone.querySelectorAll<HTMLElement>('[data-bind]').forEach((el) => {
          const path = el.getAttribute('data-bind') ?? '';
          let v: Value;
          try {
            v = readPath(wb, r.sheet, r.id, path);
          } catch (e) {
            v = err('NotFound', (e as Error).message);
          }
          show(el, v, { format: el.dataset.format, currency: el.dataset.currency });
        });
        nodes.push(...Array.from(clone.childNodes));
        frag.append(clone);
      }
    }
    tpl.after(frag);
  };
  return { update, destroy: clear };
}

/** Bind a <form data-calc> to a formula block (§9.2). Controls are sources, outputs are sinks. */
export function mountForm(form: HTMLFormElement, formulas: string, opts: LoadOptions = {}): Mounted {
  const controls = new Map<string, { els: Control[]; type: string }>();
  for (const el of Array.from(form.elements)) {
    if (!(el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement))
      continue;
    if (!IDENT.test(el.name)) continue;
    if (el instanceof HTMLInputElement && ['submit', 'button', 'reset', 'image'].includes(el.type)) continue;
    const entry = controls.get(el.name);
    if (entry) entry.els.push(el);
    else controls.set(el.name, { els: [el], type: controlType(el) });
  }

  let src = '';
  for (const [name, { type, els }] of controls) {
    const isVar = els.some((el) => el.hasAttribute('data-variable'));
    src += `${isVar ? 'variable' : 'input'} ${name}: ${type} = null${constraintOpts(els[0]!, type)}\n`;
  }
  const inline: [Element, string][] = [];
  form.querySelectorAll('[data-formula]').forEach((el, i) => {
    const name = `__inline${i}`;
    src += `${name} = ${el.getAttribute('data-formula') ?? 'null'}\n`;
    inline.push([el, name]);
  });
  src += formulas;

  const wb = load(src, opts);
  wb.batch(() => {
    for (const [name, { els, type }] of controls) wb.set(name, readControls(els, type));
  });

  const sinks: [HTMLElement, string][] = [];
  form.querySelectorAll<HTMLElement>('output[name], [data-bind]').forEach((el) => {
    const name = el.getAttribute('data-bind') ?? el.getAttribute('name');
    if (name) sinks.push([el, name]);
  });
  for (const [el, name] of inline) if (el instanceof HTMLElement) sinks.push([el, name]);

  const bindErrors: string[] = [];
  const attrSinks: [HTMLElement, string, string][] = [];
  form.querySelectorAll<HTMLElement>('[data-bind-attr]').forEach((el) => {
    for (const part of splitList(el.getAttribute('data-bind-attr'))) {
      const [a, n] = part.split(':').map((s) => s.trim());
      if (!a || !n) {
        bindErrors.push(`data-bind-attr: malformed entry "${part}"`);
        continue;
      }
      if (!isSafeAttr(a)) {
        bindErrors.push(`data-bind-attr: "${a}" cannot be bound to model values`);
        continue;
      }
      attrSinks.push([el, a, n]);
    }
  });

  const parts: { update(): void; destroy?(): void; diagnostics?: Part['diagnostics'] }[] = [];
  form.querySelectorAll<HTMLTableElement>('table[data-calc-sheet]').forEach((t) => {
    const ed = t.getAttribute('data-editable');
    parts.push(
      renderTable(
        wb,
        {
          kind: 'table',
          sheet: t.getAttribute('data-calc-sheet') ?? '',
          columns: splitList(t.getAttribute('data-columns')),
        },
        form.ownerDocument,
        { into: t, ...(ed !== null ? { editable: new Set(splitList(ed)) } : {}) },
      ),
    );
  });
  form
    .querySelectorAll<HTMLTemplateElement>('template[data-calc-each]')
    .forEach((t) => parts.push(bindTemplate(wb, t)));

  const diagEl = form.querySelector<HTMLElement>('[data-calc-diagnostics]');

  const render = (): void => {
    for (const [el, name] of sinks) {
      let v: Value;
      try {
        v = wb.get(name);
      } catch {
        el.textContent = '#NotFound';
        setSafeAttr(el, 'aria-invalid', 'true');
        continue;
      }
      show(el, v, { format: el.dataset.format, currency: el.dataset.currency });
    }
    for (const [el, a, n] of attrSinks) {
      let v: Value;
      try {
        v = wb.get(n);
      } catch {
        v = null;
      }
      if (a === 'disabled' || a === 'readonly') setSafeAttr(el, a, v === true);
      else setSafeAttr(el, a, v === null || isError(v) || typeof v === 'object' ? null : String(v));
    }
    for (const [name, { els }] of controls) {
      const issues = wb.issues(name);
      for (const el of els) {
        el.setCustomValidity(issues.join('; '));
        setSafeAttr(el, 'aria-invalid', issues.length ? 'true' : null);
      }
    }
    for (const p of parts) p.update();
    if (diagEl) {
      diagEl.textContent = [
        ...wb.diagnostics.filter((d) => d.severity === 'error').map((d) => d.message),
        ...parts.flatMap((p) => p.diagnostics ?? []).map((d) => d.message),
        ...bindErrors,
      ].join('\n');
    }
  };

  const solveBtns = Array.from(form.querySelectorAll<HTMLElement>('[data-calc-solve]'));
  const solveStatusEl = form.querySelector<HTMLElement>('[data-calc-solve-status]');
  const onSolveClick = (): void => {
    const res = wb.solve();
    if (res.status === 'optimal' || res.status === 'feasible') {
      for (const [name, { els, type }] of controls) {
        if (!(name in res.values)) continue;
        const val = wb.get(name);
        const disp = toDisplay(type, val);
        for (const el of els) {
          if (el instanceof HTMLInputElement && el.type === 'checkbox') el.checked = val === true;
          else el.value = disp;
        }
      }
    }
    if (solveStatusEl) {
      solveStatusEl.textContent =
        res.status === 'optimal' || res.status === 'feasible'
          ? `${res.status} (${res.solver}, ${res.stats.evaluations} evals)`
          : res.status;
    }
  };
  for (const btn of solveBtns) btn.addEventListener('click', onSolveClick);

  const onInput = (ev: Event): void => {
    const t = ev.target;
    if (!(t instanceof HTMLInputElement || t instanceof HTMLSelectElement || t instanceof HTMLTextAreaElement)) return;
    const entry = controls.get(t.name);
    if (entry) wb.set(t.name, readControls(entry.els, entry.type));
  };
  const onSubmit = (ev: Event): void => {
    ev.preventDefault();
  };
  form.addEventListener('input', onInput);
  form.addEventListener('change', onInput);
  form.addEventListener('submit', onSubmit);
  const unsub = wb.on('change', render);
  render();

  return {
    workbook: wb,
    update: render,
    destroy() {
      form.removeEventListener('input', onInput);
      form.removeEventListener('change', onInput);
      form.removeEventListener('submit', onSubmit);
      for (const btn of solveBtns) btn.removeEventListener('click', onSolveClick);
      for (const p of parts) p.destroy?.();
      unsub();
      wb.dispose();
    },
  };
}

/** Rows from `<script type="application/json" data-calc-rows for="name">` (data, never executed). */
function rowsFor(root: ParentNode, name: string | null): { opts: LoadOptions; errors: string[] } {
  const rows: Record<string, Record<string, unknown>[]> = {};
  const errors: string[] = [];
  for (const s of Array.from(root.querySelectorAll('script[type="application/json"][data-calc-rows]'))) {
    if (s.getAttribute('for') !== name) continue;
    try {
      const j = JSON.parse(s.textContent) as unknown;
      if (typeof j !== 'object' || j === null || Array.isArray(j)) {
        errors.push('data-calc-rows must hold an object of sheet → rows');
        continue;
      }
      for (const [k, v] of Object.entries(j)) {
        if (!Array.isArray(v)) {
          errors.push(`data-calc-rows: "${k}" must be an array`);
          continue;
        }
        rows[k] = [
          ...(rows[k] ?? []),
          ...v.filter((r): r is Record<string, unknown> => typeof r === 'object' && r !== null && !Array.isArray(r)),
        ];
      }
    } catch (e) {
      errors.push(`data-calc-rows: ${(e as Error).message}`);
    }
  }
  return { opts: { rows }, errors };
}

/**
 * Find every <form data-calc="name"> and every [data-calc-mount="name"] with its
 * <script type="text/x-datacalc" for="name"> (read as data, never executed).
 */
export function mountDocument(root: ParentNode = document): Mounted[] {
  const scripts = Array.from(root.querySelectorAll('script[type="text/x-datacalc"]'));
  const formulasFor = (name: string | null): string =>
    scripts
      .filter((s) => s.getAttribute('for') === name)
      .map((s) => s.textContent)
      .join('\n');
  const report = (m: Mounted, errors: string[]): Mounted => {
    if (errors.length) {
      for (const message of errors)
        m.workbook.diagnostics.push({ severity: 'error', phase: 'data', code: 'DC4004-bad-rows', message });
      m.update();
    }
    return m;
  };
  const forms = Array.from(root.querySelectorAll<HTMLFormElement>('form[data-calc]')).map((form) => {
    const name = form.getAttribute('data-calc');
    const { opts, errors } = rowsFor(root, name);
    return report(mountForm(form, formulasFor(name), opts), errors);
  });
  const blocks = Array.from(root.querySelectorAll<HTMLElement>('[data-calc-mount]')).map((el) => {
    const name = el.getAttribute('data-calc-mount');
    const { opts, errors } = rowsFor(root, name);
    const wb = load(formulasFor(name), opts);
    for (const message of errors)
      wb.diagnostics.push({ severity: 'error', phase: 'data', code: 'DC4004-bad-rows', message });
    const m = mount(wb, el);
    return {
      workbook: wb,
      update() {
        m.update();
      },
      destroy() {
        m.destroy();
        wb.dispose();
      },
    };
  });
  return [...forms, ...blocks];
}
