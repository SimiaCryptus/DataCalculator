import { isError, isRef, type Diagnostic, type Value } from '../core/types';
import type { Workbook } from '../engine/workbook';
import { formatValue } from '../format';
import {
  buildView,
  cellPath,
  declaredViews,
  fromDisplay,
  type ControlKind,
  type FormTree,
  type NewRowField,
  type TableTree,
  type ValueTree,
  type ViewDecl,
} from '../view';
import { setSafeAttr } from './safe';

export interface Mounted {
  readonly workbook: Workbook;
  update(): void;
  destroy(): void;
}

export interface MountOptions {
  locale?: string;
}

export interface Part {
  el: HTMLElement;
  update(): void;
  diagnostics: Diagnostic[];
}

type Ctl = HTMLInputElement | HTMLSelectElement;
interface Fmt {
  format?: string | undefined;
  currency?: string | undefined;
}

let uid = 0;

/** Write a value as text only, with error markers (§9.4, §10.4). */
export function show(el: HTMLElement, v: Value, fmt: Fmt, locale?: string): void {
  el.textContent = formatValue(v, fmt.format, {
    ...(fmt.currency ? { currency: fmt.currency } : {}),
    ...(locale ? { locale } : {}),
  });
  if (isError(v)) {
    setSafeAttr(el, 'aria-invalid', 'true');
    setSafeAttr(el, 'data-error', v.message);
  } else {
    setSafeAttr(el, 'aria-invalid', null);
    setSafeAttr(el, 'data-error', null);
  }
}

function fillOptions(doc: Document, s: HTMLSelectElement, options: string[], blank: boolean): void {
  const cur = s.value;
  s.replaceChildren();
  if (blank) {
    const o = doc.createElement('option');
    o.value = '';
    s.append(o);
  }
  for (const x of options) {
    const o = doc.createElement('option');
    o.value = x;
    o.textContent = x;
    s.append(o);
  }
  s.value = cur;
}

function makeControl(doc: Document, kind: ControlKind, options: string[]): Ctl {
  if (kind === 'select' || kind === 'ref') {
    const s = doc.createElement('select');
    fillOptions(doc, s, options, kind === 'ref');
    return s;
  }
  const i = doc.createElement('input');
  i.type = kind === 'checkbox' ? 'checkbox' : kind === 'number' ? 'number' : kind === 'date' ? 'date' : 'text';
  if (kind === 'number') i.step = 'any';
  return i;
}

const readCtl = (c: Ctl): string | boolean =>
  c instanceof HTMLInputElement && c.type === 'checkbox' ? c.checked : c.value;
function writeCtl(c: Ctl, display: string, value: Value): void {
  if (c instanceof HTMLInputElement && c.type === 'checkbox') c.checked = value === true;
  else c.value = display;
}
function refIds(wb: Workbook, sheet: string): string[] {
  const v = wb.get(sheet);
  return Array.isArray(v) ? (v as Value[]).filter(isRef).map((r) => r.id) : [];
}
function button(doc: Document, text: string): HTMLButtonElement {
  const b = doc.createElement('button');
  b.type = 'button';
  b.textContent = text;
  return b;
}

function renderForm(wb: Workbook, decl: Extract<ViewDecl, { kind: 'form' }>, doc: Document, opts: MountOptions): Part {
  const root = doc.createElement('form');
  root.className = 'dc-form';
  root.addEventListener('submit', (e) => {
    e.preventDefault();
  });
  const built = buildView(wb, decl);
  const initial = built.tree as FormTree;
  const controls = new Map<string, { ctl: Ctl; msg: HTMLElement }>();
  for (const f of initial.fields) {
    const label = doc.createElement('label');
    label.className = f.variable ? 'dc-field dc-variable' : 'dc-field';
    const text = doc.createElement('span');
    text.textContent = f.label;
    const ctl = makeControl(doc, f.control === 'ref' ? 'text' : f.control, f.options);
    ctl.name = f.name;
    if (f.variable) setSafeAttr(ctl, 'data-variable', 'true');
    if (ctl instanceof HTMLInputElement) {
      if (f.min !== undefined) setSafeAttr(ctl, 'min', String(f.min));
      if (f.max !== undefined) setSafeAttr(ctl, 'max', String(f.max));
      if (f.required) ctl.required = true;
    }
    const msg = doc.createElement('span');
    msg.className = 'dc-issue';
    msg.id = `dc-issue-${++uid}`;
    setSafeAttr(ctl, 'aria-describedby', msg.id);
    const commit = (): void => {
      wb.set(f.name, fromDisplay(f.type, readCtl(ctl)));
    };
    ctl.addEventListener(f.control === 'number' || f.control === 'text' ? 'input' : 'change', commit);
    label.append(text, ctl, msg);
    root.append(label);
    controls.set(f.name, { ctl, msg });
  }
  const outs: HTMLOutputElement[] = [];
  for (const o of initial.outputs) {
    const p = doc.createElement('p');
    p.className = 'dc-output';
    const label = doc.createElement('span');
    label.textContent = `${o.label}: `;
    const out = doc.createElement('output');
    out.setAttribute('aria-live', 'polite');
    p.append(label, out);
    root.append(p);
    outs.push(out);
  }
  if (initial.solver?.hasVariables) {
    const bar = doc.createElement('div');
    bar.className = 'dc-solver';
    const solveBtn = button(doc, 'Solve');
    solveBtn.className = 'dc-solve-btn';
    setSafeAttr(solveBtn, 'aria-label', `Solve ${initial.solver.goal}`);
    const status = doc.createElement('output');
    status.className = 'dc-solve-status';
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
    solveBtn.addEventListener('click', () => {
      const res = wb.solve();
      status.textContent =
        res.status === 'optimal' || res.status === 'feasible'
          ? `${res.status} (${res.solver}, ${res.stats.evaluations} evals)`
          : res.status;
    });
    bar.append(solveBtn, status);
    root.append(bar);
  }
  const update = (): void => {
    const t = buildView(wb, decl).tree as FormTree;
    for (const f of t.fields) {
      const c = controls.get(f.name);
      if (!c) continue;
      if (doc.activeElement !== c.ctl) writeCtl(c.ctl, f.display, f.value);
      c.msg.textContent = f.issues.join('; ');
      setSafeAttr(c.ctl, 'aria-invalid', f.issues.length ? 'true' : null);
    }
    t.outputs.forEach((o, i) => {
      const el = outs[i];
      if (el) show(el, o.value, o, opts.locale);
    });
  };
  update();
  return { el: root, update, diagnostics: built.diagnostics };
}

export interface TableOptions extends MountOptions {
  editable?: ReadonlySet<string>;
  into?: HTMLTableElement;
}

/** Editable grid (§9.3). Sorting and filtering would be view state; edits go through `wb.set`. */
export function renderTable(
  wb: Workbook,
  decl: Extract<ViewDecl, { kind: 'table' }>,
  doc: Document,
  opts: TableOptions = {},
): Part {
  const table = opts.into ?? doc.createElement('table');
  table.replaceChildren();
  table.classList.add('dc-table');
  const caption = doc.createElement('caption');
  caption.className = 'dc-status';
  caption.setAttribute('aria-live', 'polite');
  const thead = doc.createElement('thead'),
    tbody = doc.createElement('tbody'),
    tfoot = doc.createElement('tfoot');
  table.append(caption, thead, tbody, tfoot);
  const build = (): { tree: TableTree; diagnostics: Diagnostic[] } => {
    const b = buildView(wb, decl, opts.editable ? { editable: opts.editable } : {});
    return { tree: b.tree as TableTree, diagnostics: b.diagnostics };
  };
  const first = build();
  let tree = first.tree;
  const guard = (f: () => void): void => {
    caption.textContent = '';
    try {
      f();
    } catch (e) {
      caption.textContent = e instanceof Error ? e.message : String(e);
    }
  };

  const hr = doc.createElement('tr');
  for (const c of tree.columns) {
    const th = doc.createElement('th');
    th.scope = 'col';
    if (c.variable) setSafeAttr(th, 'data-variable', 'true');
    th.textContent = c.label;
    hr.append(th);
  }
  hr.append(doc.createElement('th'));
  thead.append(hr);

  const renderRows = (): void => {
    const active = doc.activeElement;
    let refocus: [string, string] | undefined;
    if (active instanceof HTMLElement && tbody.contains(active)) {
      const r = active.getAttribute('data-dc-row'),
        c = active.getAttribute('data-dc-col');
      if (r !== null && c !== null) refocus = [r, c];
    }
    tbody.replaceChildren();
    for (const row of tree.rows) {
      const tr = doc.createElement('tr');
      setSafeAttr(tr, 'data-dc-row', row.id);
      row.cells.forEach((cell, ci) => {
        const col = tree.columns[ci]!;
        const td = doc.createElement('td');
        const target = cell.target;
        if (target !== undefined) {
          const ctl = makeControl(doc, col.control, col.refTarget ? refIds(wb, col.refTarget) : col.options);
          writeCtl(ctl, cell.display, cell.value);
          setSafeAttr(ctl, 'aria-label', `${col.label}, row ${row.id}`);
          setSafeAttr(ctl, 'data-dc-row', row.id);
          setSafeAttr(ctl, 'data-dc-col', String(ci));
          setSafeAttr(ctl, 'aria-invalid', cell.issues.length ? 'true' : null);
          setSafeAttr(ctl, 'data-error', cell.issues.length ? cell.issues.join('; ') : null);
          ctl.addEventListener('change', () => {
            guard(() => {
              wb.set(target, fromDisplay(col.type, readCtl(ctl)));
            });
          });
          td.append(ctl);
        } else {
          const span = doc.createElement('span');
          show(span, cell.value, col, opts.locale);
          td.append(span);
        }
        if (cell.overridden) {
          setSafeAttr(td, 'data-overridden', 'true');
          const f = doc.createElement('small');
          f.className = 'dc-formula';
          const cur = col.currency ? { currency: col.currency } : {};
          f.textContent = ` formula: ${formatValue(cell.formulaValue ?? null, col.format, cur)} `;
          const clr = button(doc, 'Clear');
          setSafeAttr(clr, 'aria-label', `Clear override of ${col.label}, row ${row.id}`);
          clr.addEventListener('click', () => {
            guard(() => {
              wb.set(cellPath(tree.sheet, row.id, col.path), null);
            });
          });
          td.append(f, clr);
        }
        tr.append(td);
      });
      const act = doc.createElement('td');
      const del = button(doc, 'Remove');
      setSafeAttr(del, 'aria-label', `Remove row ${row.id}`);
      del.addEventListener('click', () => {
        guard(() => {
          wb.removeRow(tree.sheet, row.id);
        });
      });
      act.append(del);
      tr.append(act);
      tbody.append(tr);
    }
    if (refocus) {
      for (const e of Array.from(tbody.querySelectorAll<HTMLElement>('[data-dc-col]'))) {
        if (e.getAttribute('data-dc-row') === refocus[0] && e.getAttribute('data-dc-col') === refocus[1]) {
          e.focus();
          break;
        }
      }
    }
  };

  const newInputs: [NewRowField, Ctl][] = [];
  if (tree.newRow.length && tree.columns.length) {
    const tr = doc.createElement('tr');
    const td = doc.createElement('td');
    td.colSpan = tree.columns.length + 1;
    for (const f of tree.newRow) {
      const label = doc.createElement('label');
      label.append(doc.createTextNode(`${f.label} `));
      const ctl = makeControl(doc, f.control, f.refTarget ? refIds(wb, f.refTarget) : f.options);
      setSafeAttr(ctl, 'aria-label', `New ${f.label.toLowerCase()}`);
      label.append(ctl);
      td.append(label, doc.createTextNode(' '));
      newInputs.push([f, ctl]);
    }
    const add = button(doc, 'Add row');
    add.addEventListener('click', () => {
      guard(() => {
        const row: Record<string, unknown> = {};
        for (const [f, c] of newInputs) {
          const v = fromDisplay(f.type, readCtl(c));
          if (v !== null) row[f.name] = v;
        }
        wb.addRow(tree.sheet, row);
        for (const [, c] of newInputs) writeCtl(c, '', null);
      });
    });
    td.append(add);
    tr.append(td);
    tfoot.append(tr);
  }

  const update = (): void => {
    tree = build().tree;
    renderRows();
    for (const [f, c] of newInputs) {
      if (f.refTarget && c instanceof HTMLSelectElement && doc.activeElement !== c)
        fillOptions(doc, c, refIds(wb, f.refTarget), true);
    }
  };
  renderRows();
  return { el: table, update, diagnostics: first.diagnostics };
}

function renderValue(
  wb: Workbook,
  decl: Extract<ViewDecl, { kind: 'value' }>,
  doc: Document,
  opts: MountOptions,
): Part {
  const p = doc.createElement('p');
  p.className = 'dc-value';
  const label = doc.createElement('span');
  const out = doc.createElement('output');
  out.setAttribute('aria-live', 'polite');
  p.append(label, out);
  const built = buildView(wb, decl);
  const update = (): void => {
    const t = buildView(wb, decl).tree as ValueTree;
    label.textContent = `${t.output.label}: `;
    show(out, t.output.value, t.output, opts.locale);
  };
  update();
  return { el: p, update, diagnostics: built.diagnostics };
}

export function renderView(wb: Workbook, decl: ViewDecl, doc: Document, opts: MountOptions = {}): Part {
  switch (decl.kind) {
    case 'form':
      return renderForm(wb, decl, doc, opts);
    case 'table':
      return renderTable(wb, decl, doc, opts);
    case 'value':
      return renderValue(wb, decl, doc, opts);
  }
}

/** Render a workbook's declared views (or the defaults) into `el`, with no author markup (§9.5). */
export function mount(wb: Workbook, el: Element, opts: MountOptions = {}): Mounted {
  const doc = el.ownerDocument;
  const { decls, diagnostics } = declaredViews(wb);
  const root = doc.createElement('div');
  root.className = 'datacalc';
  const parts = decls.map((d) => renderView(wb, d, doc, opts));
  const errs = [
    ...wb.diagnostics.filter((d) => d.severity === 'error'),
    ...diagnostics,
    ...parts.flatMap((p) => p.diagnostics),
  ];
  if (errs.length) {
    const ul = doc.createElement('ul');
    ul.className = 'dc-diagnostics';
    ul.setAttribute('role', 'alert');
    for (const d of errs) {
      const li = doc.createElement('li');
      li.textContent = d.message;
      ul.append(li);
    }
    root.append(ul);
  }
  root.append(...parts.map((p) => p.el));
  el.append(root);
  const update = (): void => {
    for (const p of parts) p.update();
  };
  const unsub = wb.on('change', update);
  return {
    workbook: wb,
    update,
    destroy() {
      unsub();
      root.remove();
    },
  };
}
