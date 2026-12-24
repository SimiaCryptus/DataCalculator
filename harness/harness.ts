import {
  analyzeProblem,
  buildDiagnosticsReport,
  cellPath,
  createLogger,
  defaultFormat,
  err,
  formatValue,
  getLogHistory,
  getLogLevel,
  installGlobalErrorHandlers,
  isError,
  isLogLevel,
  isRef,
  load,
  mount,
  setLogLevel,
  textOf,
  type Diagnostic,
  type Mounted,
  type SolveResult,
  type Value,
  type Workbook,
} from '../src';
import { EXAMPLES, FEATURES, PERSONAS, type Doc, type Example } from './examples';
import { initLayout } from './layout';

const log = createLogger('harness');
installGlobalErrorHandlers('harness');

/* ------------------------------------------------------------------ DOM helpers */

type Child = Node | string | null | undefined | false;
type Attrs = Record<string, string | boolean | undefined>;

function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Attrs = {},
  ...kids: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === false) continue;
    el.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids) if (k !== null && k !== undefined && k !== false) el.append(k);
  return el;
}

function byId(id: string): HTMLElement;
function byId<T extends HTMLElement>(id: string, type: abstract new () => T): T;
function byId(id: string, type?: abstract new () => HTMLElement): HTMLElement {
  const el = document.getElementById(id);
  if (!el) throw new Error(`#${id} is missing from the harness page`);
  // Read the tag first: after a failed `instanceof`, TypeScript narrows `el` to `never`.
  const tag = el.tagName.toLowerCase();
  if (type && !(el instanceof type)) {
    throw new Error(`#${id} is a <${tag}>, expected ${type.name}`);
  }
  return el;
}

const pill = (text: string, cls = ''): HTMLSpanElement => h('span', { class: `pill ${cls}`.trim() }, text);
const empty = (text: string): HTMLDivElement => h('div', { class: 'empty' }, text);
const hint = (...kids: Child[]): HTMLParagraphElement => h('p', { class: 'hint' }, ...kids);
const lineOf = (text: string, pos: number): number => text.slice(0, pos).split('\n').length;

function tableWrap(headers: string[], body: HTMLTableSectionElement): HTMLDivElement {
  const head = h('tr', {}, ...headers.map((x) => h('th', { scope: 'col' }, x)));
  return h('div', { class: 'table-wrap' }, h('table', { class: 'grid' }, h('thead', {}, head), body));
}

let toastTimer = 0;
function toast(msg: string): void {
  const el = byId('toast');
  el.textContent = msg;
  el.classList.add('show');
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    el.classList.remove('show');
  }, 1800);
}

function copy(text: string, what: string): void {
  try {
    navigator.clipboard.writeText(text).then(
      () => {
        toast(`${what} copied to clipboard`);
      },
      () => {
        toast('Clipboard unavailable');
      },
    );
  } catch {
    toast('Clipboard unavailable');
  }
}

function store(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* storage unavailable (private mode) */
  }
}
function recall(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

/* ------------------------------------------------------------------ value display */

interface Shown {
  text: string;
  cls: string;
  title?: string;
}

function shown(v: Value, type?: string, verbose = false): Shown {
  if (isError(v)) {
    const raw = v.raw !== undefined ? ` "${v.raw}"` : '';
    return {
      text: verbose ? `#${v.code}${raw} — ${v.message}` : `#${v.code}${raw}`,
      cls: 'is-error',
      title: v.message,
    };
  }
  if (v === null) return { text: 'null', cls: 'is-null' };
  if (isRef(v)) return { text: `→ ${v.id}`, cls: 'is-ref', title: `${v.sheet} row ${v.id}` };
  const f = defaultFormat(type);
  const text = formatValue(v, f.format, f.currency !== undefined ? { currency: f.currency } : {});
  const cls = typeof v === 'number' ? 'is-num' : typeof v === 'boolean' ? `is-bool is-${String(v)}` : 'is-text';
  return text.length > 90 ? { text: `${text.slice(0, 89)}…`, cls, title: text } : { text, cls };
}

function valueEl<K extends 'td' | 'span'>(tag: K, v: Value, type?: string, verbose = false): HTMLElementTagNameMap[K] {
  const s = shown(v, type, verbose);
  return h(tag, { class: `val ${s.cls}`, title: s.title }, s.text);
}

function safeGet(w: Workbook, path: string): Value {
  try {
    return w.get(path);
  } catch (e) {
    return err('NotFound', textOf(e instanceof Error ? e.message : e));
  }
}

function evalSafe(w: Workbook, src: string): Value {
  try {
    return w.evaluate(src);
  } catch (e) {
    return err('TypeMismatch', textOf(e instanceof Error ? e.message : e));
  }
}

const nodeLabel = (n: string): string =>
  n.startsWith('#constraint:')
    ? `constraint ${Number(n.slice(12)) + 1}`
    : n.endsWith('#rows')
      ? `rows(${n.slice(0, -5)})`
      : n;

/* ------------------------------------------------------------------ editor */

class Editor {
  readonly root: HTMLDivElement;
  readonly ta: HTMLTextAreaElement;
  private readonly gutter: HTMLPreElement;
  private errLines = new Set<number>();
  private escaped = false;

  constructor(id: EditorId, label: string, onChange: () => void) {
    this.gutter = h('pre', { class: 'gutter', 'aria-hidden': 'true' });
    this.ta = h('textarea', {
      spellcheck: 'false',
      autocomplete: 'off',
      autocapitalize: 'off',
      wrap: 'off',
      'aria-label': label,
    });
    this.root = h(
      'div',
      {
        class: 'editor',
        role: 'tabpanel',
        id: `editor-${id}`,
        'aria-labelledby': `tab-editor-${id}`,
      },
      this.gutter,
      this.ta,
    );
    this.ta.addEventListener('input', () => {
      this.paint();
      onChange();
    });
    this.ta.addEventListener('scroll', () => {
      this.gutter.scrollTop = this.ta.scrollTop;
    });
    this.ta.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        this.escaped = true;
        return;
      }
      const leave = this.escaped;
      this.escaped = false;
      if (e.key === 'Tab' && !leave && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        this.ta.setRangeText('  ', this.ta.selectionStart, this.ta.selectionEnd, 'end');
        this.paint();
        onChange();
      }
    });
  }

  get value(): string {
    return this.ta.value;
  }
  set value(v: string) {
    this.ta.value = v;
    this.ta.scrollTop = 0;
    this.paint();
  }

  mark(lines: Set<number>): void {
    this.errLines = lines;
    this.paint();
  }

  select(start: number, end: number): void {
    this.ta.focus();
    this.ta.setSelectionRange(start, Math.max(end, start + 1));
    this.ta.scrollTop = Math.max(0, (lineOf(this.ta.value, start) - 4) * 20);
  }

  selectLine(line: number): void {
    const lines = this.ta.value.split('\n');
    let pos = 0;
    for (let i = 0; i < line - 1 && i < lines.length; i++) pos += lines[i]!.length + 1;
    this.select(pos, pos + (lines[line - 1]?.length ?? 0));
  }

  private paint(): void {
    const n = this.ta.value.split('\n').length;
    const frag = document.createDocumentFragment();
    for (let i = 1; i <= n + 1; i++) {
      frag.append(h('span', { class: this.errLines.has(i) ? 'err' : undefined }, i <= n ? String(i) : ' '));
    }
    this.gutter.replaceChildren(frag);
  }
}

function tabs(list: HTMLElement, onSelect: (id: string) => void): (id: string) => void {
  const buttons = Array.from(list.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
  const select = (id: string): void => {
    for (const b of buttons) {
      const on = b.dataset.tab === id;
      b.setAttribute('aria-selected', String(on));
      b.tabIndex = on ? 0 : -1;
    }
    onSelect(id);
  };
  buttons.forEach((b, i) => {
    b.type = 'button';
    b.addEventListener('click', () => {
      select(b.dataset.tab ?? '');
    });
    b.addEventListener('keydown', (e) => {
      let nextIdx = -1;
      if (e.key === 'ArrowRight') nextIdx = (i + 1) % buttons.length;
      else if (e.key === 'ArrowLeft') nextIdx = (i + buttons.length - 1) % buttons.length;
      else if (e.key === 'Home') nextIdx = 0;
      else if (e.key === 'End') nextIdx = buttons.length - 1;
      else return;
      e.preventDefault();
      const next = buttons[nextIdx]!;
      next.focus();
      next.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      select(next.dataset.tab ?? '');
    });
  });
  return select;
}

/* ------------------------------------------------------------------ share links */

function isDoc(x: unknown): x is Doc {
  if (typeof x !== 'object' || x === null) return false;
  const d = x as Record<string, unknown>;
  return typeof d.source === 'string' && typeof d.rows === 'string' && typeof d.checks === 'string';
}

function encode(d: Doc): string {
  let s = '';
  for (const b of new TextEncoder().encode(JSON.stringify(d))) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decode(x: string): Doc | undefined {
  try {
    const s = atob(x.replace(/-/g, '+').replace(/_/g, '/'));
    const j = JSON.parse(new TextDecoder().decode(Uint8Array.from(s, (c) => c.charCodeAt(0)))) as unknown;
    return isDoc(j) ? j : undefined;
  } catch {
    return undefined;
  }
}

/* ------------------------------------------------------------------ state */

type EditorId = 'source' | 'rows' | 'checks';
type PanelId = 'preview' | 'values' | 'solver' | 'checks' | 'console' | 'graph' | 'changes' | 'canonical';
const PANELS: readonly PanelId[] = [
  'preview',
  'values',
  'solver',
  'checks',
  'console',
  'graph',
  'changes',
  'canonical',
];
const isPanel = (id: string): id is PanelId => (PANELS as readonly string[]).includes(id);
const SAVE_KEY = 'datacalc-harness:v1';
const THEME_KEY = 'datacalc-harness:theme';

interface CheckResult {
  line: number;
  src: string;
  value: Value;
  ok: boolean;
}

let wb: Workbook | undefined;
let mounted: Mounted | undefined;
let unsubscribe: (() => void) | undefined;
let fatal: string | undefined;
let rowsError: string | undefined;
let loadMs = 0;
let loadedAt = 0;
let changeLog: { at: number; nodes: string[] }[] = [];
let timer = 0;
let checkTimer = 0;
let activePanel: PanelId = 'preview';
let exampleId = EXAMPLES[0]!.id;
let watches: string[] = [];

const editors: Record<EditorId, Editor> = {
  source: new Editor('source', 'Workbook source', () => {
    schedule();
  }),
  rows: new Editor('rows', 'Rows as JSON', () => {
    schedule();
  }),
  checks: new Editor('checks', 'Checks, one boolean formula per line', () => {
    window.clearTimeout(checkTimer);
    checkTimer = window.setTimeout(() => {
      save();
      refresh();
    }, 150);
  }),
};
byId('editors').append(...Object.values(editors).map((e) => e.root));

const panels = {} as Record<PanelId, HTMLDivElement>;
for (const id of PANELS) {
  const p = h('div', {
    class: `panel panel-${id}`,
    role: 'tabpanel',
    id: `panel-${id}`,
    'aria-labelledby': `tab-panel-${id}`,
  });
  p.hidden = true;
  panels[id] = p;
}
byId('panels').append(...PANELS.map((id) => panels[id]));

const previewHost = h('div', { class: 'preview' });
panels.preview.append(
  hint(
    'Rendered by ',
    h('code', {}, 'mount()'),
    ' from the declared views (or the defaults), with no author markup. Edits flow through ',
    h('code', {}, 'wb.set'),
    ' and update every other tab.',
  ),
  previewHost,
);

const consoleInput = h('input', {
  type: 'text',
  class: 'console-input',
  placeholder: 'Type a formula, e.g. SUM(Orders.total), and press Enter',
  'aria-label': 'Formula to watch',
  spellcheck: 'false',
  autocomplete: 'off',
});
const consoleList = h('ul', { class: 'watches' });

const exampleSelect = byId('example', HTMLSelectElement);
const groups = new Map<string, HTMLOptGroupElement>();
const groupFor = (label: string): HTMLOptGroupElement => {
  let g = groups.get(label);
  if (!g) {
    g = h('optgroup', { label });
    groups.set(label, g);
    exampleSelect.append(g);
  }
  return g;
};
for (const ex of EXAMPLES) {
  const grpLabel = ex.feature ? FEATURES[ex.feature].label : 'Foundations';
  const personaPrefix = ex.persona ? `[${PERSONAS[ex.persona].label.split(' ')[0]}] ` : '';
  groupFor(grpLabel).append(h('option', { value: ex.id }, `${personaPrefix}${ex.title}`));
}
exampleSelect.append(h('option', { value: 'custom', disabled: true }, 'Custom workbook'));

/* ------------------------------------------------------------------ lifecycle */

function schedule(): void {
  window.clearTimeout(timer);
  timer = window.setTimeout(rebuild, 250);
}

function parseRows(text: string): { rows: Record<string, Record<string, unknown>[]>; error?: string } {
  if (text.trim() === '') return { rows: {} };
  try {
    const j = JSON.parse(text) as unknown;
    if (typeof j !== 'object' || j === null || Array.isArray(j))
      return { rows: {}, error: 'expected an object of sheet name → array of rows' };
    const out: Record<string, Record<string, unknown>[]> = {};
    for (const [k, v] of Object.entries(j as Record<string, unknown>)) {
      if (!Array.isArray(v)) return { rows: {}, error: `"${k}" must be an array of rows` };
      out[k] = (v as unknown[]).filter(
        (r): r is Record<string, unknown> => typeof r === 'object' && r !== null && !Array.isArray(r),
      );
    }
    return { rows: out };
  } catch (e) {
    return { rows: {}, error: e instanceof Error ? e.message : textOf(e) };
  }
}

function teardown(): void {
  unsubscribe?.();
  unsubscribe = undefined;
  mounted?.destroy();
  mounted = undefined;
  wb?.dispose();
  wb = undefined;
  previewHost.replaceChildren();
}

function rebuild(): void {
  window.clearTimeout(timer);
  teardown();
  const parsed = parseRows(editors.rows.value);
  rowsError = parsed.error;
  fatal = undefined;
  changeLog = [];
  const t0 = performance.now();
  try {
    const w = load(editors.source.value, { rows: parsed.rows });
    loadMs = performance.now() - t0;
    wb = w;
    loadedAt = performance.now();
    mounted = mount(w, previewHost);
    log.debug('Workbook loaded', {
      example: exampleId,
      loadMs: Number(loadMs.toFixed(1)),
      diagnostics: w.diagnostics.length,
    });
    unsubscribe = w.on('change', (c) => {
      changeLog.unshift({ at: performance.now() - loadedAt, nodes: [...c.changed].sort() });
      changeLog.length = Math.min(changeLog.length, 100);
      refresh();
    });
  } catch (e) {
    fatal = e instanceof Error ? e.message : textOf(e);
    log.error('Workbook load failed', { example: exampleId, error: fatal });
    teardown();
  }
  renderDiagnostics();
  renderStatus();
  refresh();
  save();
}

function currentDoc(): Doc {
  return { source: editors.source.value, rows: editors.rows.value, checks: editors.checks.value };
}

function save(): void {
  store(SAVE_KEY, JSON.stringify({ example: exampleId, doc: currentDoc(), watches }));
}

function readSaved(): { example: string; doc: Doc; watches: string[] } | undefined {
  const raw = recall(SAVE_KEY);
  if (raw === null) return undefined;
  try {
    const j = JSON.parse(raw) as unknown;
    if (typeof j !== 'object' || j === null) return undefined;
    const r = j as Record<string, unknown>;
    if (typeof r.example !== 'string' || !isDoc(r.doc)) return undefined;
    const w = Array.isArray(r.watches)
      ? (r.watches as unknown[]).filter((x): x is string => typeof x === 'string')
      : [];
    return { example: r.example, doc: r.doc, watches: w };
  } catch {
    return undefined;
  }
}

function loadDoc(d: Doc, id: string, blurb: string, w: string[]): void {
  exampleId = id;
  exampleSelect.value = EXAMPLES.some((e) => e.id === id) ? id : 'custom';
  byId('blurb').textContent = blurb;
  editors.source.value = d.source;
  editors.rows.value = d.rows;
  editors.checks.value = d.checks;
  watches = [...w];
  rebuild();
  renderConsole();
}

function loadExample(ex: Example): void {
  loadDoc(ex, ex.id, ex.blurb, ex.watches);
}

/* ------------------------------------------------------------------ editor side */

const ICON = { error: '✕', warning: '!', info: 'i' } as const;
const RANK = { error: 0, warning: 1, info: 2 } as const;

function locate(d: Diagnostic): { start: number; end: number } | undefined {
  if (d.range) return { start: d.range.start, end: d.range.end };
  const node = d.node;
  if (node === undefined || node.startsWith('#')) return undefined;
  const name = node.slice(node.lastIndexOf('.') + 1);
  if (!/^[A-Za-z_]\w*$/.test(name)) return undefined;
  const m = new RegExp(`^[ \\t]*(?:input[ \\t]+|key[ \\t]+)?${name}\\b`, 'm').exec(editors.source.value);
  if (!m) return undefined;
  const start = m.index + m[0].length - name.length;
  return { start, end: start + name.length };
}

function renderDiagnostics(): void {
  const host = byId('diagnostics');
  const items: Diagnostic[] = [];
  if (fatal !== undefined)
    items.push({ severity: 'error', phase: 'data', code: 'harness', message: `Load failed: ${fatal}` });
  if (rowsError !== undefined)
    items.push({ severity: 'error', phase: 'data', code: 'rows-json', message: `Rows JSON: ${rowsError}` });
  if (wb) items.push(...wb.diagnostics);
  items.sort((a, b) => RANK[a.severity] - RANK[b.severity]);

  const errLines = new Set<number>();
  const list = h('ul', { class: 'diag-list' });
  for (const d of items) {
    const at = locate(d);
    const line = at ? lineOf(editors.source.value, at.start) : undefined;
    if (line !== undefined && d.severity === 'error') errLines.add(line);
    const where = d.range ? `L${d.range.line}:${d.range.col}` : line !== undefined ? `L${line}` : (d.node ?? '');
    const kids: Child[] = [
      h('span', { class: 'diag-icon', 'aria-hidden': 'true' }, ICON[d.severity]),
      h(
        'span',
        { class: 'diag-msg' },
        d.message,
        d.suggestions?.length ? h('span', { class: 'diag-sugg' }, ` Did you mean ${d.suggestions.join(', ')}?`) : null,
      ),
      h('span', { class: 'diag-meta' }, where, ' ', h('code', {}, d.code)),
    ];
    const cls = `diag diag-${d.severity}`;
    const item: HTMLElement = at
      ? h('button', { type: 'button', class: cls, title: 'Jump to source' }, ...kids)
      : h('div', { class: cls }, ...kids);
    if (at)
      item.addEventListener('click', () => {
        selectEditor('source');
        editors.source.select(at.start, at.end);
      });
    list.append(h('li', {}, item));
  }
  editors.source.mark(errLines);
  host.replaceChildren(
    items.length ? list : h('p', { class: 'diag-ok' }, '✓ No diagnostics. The workbook resolves and has no cycles.'),
  );
}

function renderStatus(): void {
  const ds = wb?.diagnostics ?? [];
  const errors =
    ds.filter((d) => d.severity === 'error').length + (rowsError === undefined ? 0 : 1) + (fatal === undefined ? 0 : 1);
  const warnings = ds.filter((d) => d.severity === 'warning').length;
  const notes = ds.filter((d) => d.severity === 'info').length;
  const parts: Node[] = [
    errors ? pill(`${errors} ${errors === 1 ? 'error' : 'errors'}`, 'bad') : pill('✓ valid', 'good'),
  ];
  if (warnings) parts.push(pill(`${warnings} ${warnings === 1 ? 'warning' : 'warnings'}`, 'warn'));
  if (notes) parts.push(pill(`${notes} ${notes === 1 ? 'note' : 'notes'}`, 'info'));
  if (wb) {
    const s = wb.schema();
    const params = s.params.filter((p) => !p.name.startsWith('__')).length;
    parts.push(pill(`${params} params`), pill(`${s.sheets.length} sheets`), pill(`${loadMs.toFixed(1)} ms`));
  }
  byId('status').replaceChildren(
    h('div', { class: 'status-pills' }, ...parts),
    h(
      'span',
      { class: 'kbd-hint' },
      h('kbd', {}, 'Ctrl'),
      '+',
      h('kbd', {}, 'Enter'),
      ' recalc · ',
      h('kbd', {}, 'Esc'),
      ' ',
      h('kbd', {}, 'Tab'),
      ' leave editor',
    ),
  );
}

/* ------------------------------------------------------------------ output side */

function runChecks(): CheckResult[] {
  const w = wb;
  if (!w) return [];
  const out: CheckResult[] = [];
  editors.checks.value.split('\n').forEach((raw, i) => {
    const src = raw.trim();
    if (src === '' || src.startsWith('//')) return;
    const value = evalSafe(w, src);
    out.push({ line: i + 1, src, value, ok: value === true });
  });
  return out;
}

function refresh(): void {
  const results = runChecks();
  const cons = wb?.constraints() ?? [];
  const all = [...results.map((r) => r.ok), ...cons.map((c) => c.ok)];
  const pass = all.filter(Boolean).length;
  const bc = byId('badge-checks');
  bc.textContent = all.length ? `${pass}/${all.length}` : '';
  bc.className = `badge ${all.length === 0 ? '' : pass === all.length ? 'good' : 'bad'}`.trim();
  byId('badge-changes').textContent = changeLog.length ? String(changeLog.length) : '';

  switch (activePanel) {
    case 'values':
      renderValues();
      break;
    case 'solver':
      renderSolver();
      break;
    case 'checks':
      renderChecks(results);
      break;
    case 'console':
      renderConsole();
      break;
    case 'graph':
      renderGraph();
      break;
    case 'changes':
      renderChanges();
      break;
    case 'canonical':
      renderCanonical();
      break;
    case 'preview':
      break;
  }
}

let lastSolve: { wb: Workbook; result: SolveResult } | undefined;

function renderSolver(): void {
  const el = panels.solver;
  const w = wb;
  if (!w) {
    el.replaceChildren(empty('Fix the source to inspect or run the solver.'));
    return;
  }
  const analyzed = analyzeProblem(w._solverContext());
  const out: Node[] = [];

  const solveBtn = h('button', { type: 'button', class: 'btn primary' }, 'Solve & Apply');
  solveBtn.addEventListener('click', () => {
    lastSolve = { wb: w, result: w.solve({ apply: true }) };
    refresh();
  });
  const previewBtn = h('button', { type: 'button', class: 'btn' }, 'Preview (No Apply)');
  previewBtn.addEventListener('click', () => {
    lastSolve = { wb: w, result: w.solve({ apply: false }) };
    renderSolver();
  });
  const bar = h(
    'div',
    { class: 'solver-bar' },
    solveBtn,
    previewBtn,
    pill(analyzed.problemClass, 'kind'),
    pill(`${analyzed.vars.length} var(s)`),
    pill(`${analyzed.constraints.length} constraint(s)`),
  );
  if (lastSolve?.wb === w && Object.keys(lastSolve.result.initialValues).length > 0) {
    const revertBtn = h('button', { type: 'button', class: 'btn' }, 'Revert');
    const prevVals = lastSolve.result.initialValues;
    revertBtn.addEventListener('click', () => {
      w.batch(() => {
        for (const [path, val] of Object.entries(prevVals)) w.set(path, val);
      });
      refresh();
    });
    bar.append(revertBtn);
  }
  out.push(bar);

  if (analyzed.vars.length === 0) {
    out.push(empty('Declare at least one `variable` (scalar or sheet column) and a `goal` to optimize.'));
    el.replaceChildren(...out);
    return;
  }

  if (lastSolve?.wb === w) {
    const res = lastSolve.result;
    const statusCls = res.status === 'optimal' || res.status === 'feasible' ? 'good' : 'bad';
    out.push(
      h(
        'p',
        { class: 'hint' },
        pill(res.status, statusCls),
        ` via ${res.solver} · ${res.stats.evaluations} evals · ${res.stats.iterations} iters · ${res.stats.gasUsed} gas`,
        res.stats.branchNodes !== undefined ? ` · ${res.stats.branchNodes} B&B nodes` : '',
      ),
    );
    if (res.objective) {
      out.push(
        h(
          'p',
          { class: 'hint' },
          `Objective (${res.objective.kind}${res.objective.expr ? ` ${res.objective.expr}` : ''}): `,
          h('strong', {}, `${res.objective.initialValue ?? 'null'} → ${res.objective.value ?? 'null'}`),
        ),
      );
    }

    const vBody = h('tbody');
    for (const v of analyzed.vars) {
      const before = res.initialValues[v.path] ?? null;
      const after = res.values[v.path] ?? before;
      const rc = res.sensitivity?.reducedCosts?.[v.path];
      vBody.append(
        h(
          'tr',
          {},
          h('td', {}, h('code', {}, v.path)),
          h('td', {}, v.kind),
          h('td', {}, textOf(before)),
          h('td', {}, h('strong', {}, textOf(after))),
          h('td', {}, rc !== undefined ? rc.toFixed(4) : '—'),
        ),
      );
    }
    out.push(
      h('h3', {}, 'Decision Variables'),
      tableWrap(['Variable', 'Kind', 'Before', 'After', 'Reduced Cost'], vBody),
    );

    if (res.constraints.length > 0) {
      const cBody = h('tbody');
      for (const c of res.constraints) {
        cBody.append(
          h(
            'tr',
            {},
            h('td', {}, h('code', {}, c.source)),
            h('td', {}, pill(c.ok ? 'OK' : 'VIOLATED', c.ok ? 'good' : 'bad')),
            h('td', {}, c.slack !== undefined ? c.slack.toFixed(4) : '—'),
            h('td', {}, c.dual !== undefined ? c.dual.toFixed(4) : '—'),
          ),
        );
      }
      out.push(h('h3', {}, 'Constraints'), tableWrap(['Constraint', 'Status', 'Slack', 'Shadow Price'], cBody));
    }
  } else {
    out.push(hint('Click ', h('strong', {}, 'Solve & Apply'), ' to run the optimizer.'));
  }

  el.replaceChildren(...out);
}

function renderValues(): void {
  const el = panels.values;
  const w = wb;
  if (!w) {
    el.replaceChildren(empty('Fix the source to see values.'));
    return;
  }
  const schema = w.schema();
  const out: Node[] = [];
  const params = schema.params.filter((p) => !p.name.startsWith('__'));
  if (params.length) {
    const body = h('tbody');
    for (const p of params) {
      const issues = w.issues(p.name);
      body.append(
        h(
          'tr',
          {},
          h('th', { scope: 'row' }, h('code', {}, p.name)),
          h('td', {}, pill(p.input ? 'input' : 'formula', p.input ? 'accent' : '')),
          h('td', { class: 'muted' }, p.type ?? ''),
          valueEl('td', safeGet(w, p.name), p.type),
          h('td', { class: 'issues' }, issues.join('; ')),
        ),
      );
    }
    out.push(h('h3', {}, 'Params'), tableWrap(['Name', 'Kind', 'Type', 'Value', 'Issues'], body));
  }
  for (const sh of schema.sheets) {
    const all = safeGet(w, sh.name);
    const ids = Array.isArray(all) ? (all as Value[]).filter(isRef).map((r) => r.id) : [];
    out.push(
      h(
        'h3',
        {},
        sh.name,
        ' ',
        pill(`${ids.length} ${ids.length === 1 ? 'row' : 'rows'}`),
        ' ',
        sh.orderedBy !== undefined ? pill(`ordered by ${sh.orderedBy}`, 'accent') : null,
      ),
    );
    const head = h(
      'tr',
      {},
      h('th', { scope: 'col' }, 'row'),
      ...sh.columns.map((c) =>
        h(
          'th',
          { scope: 'col', title: c.type },
          c.name,
          c.key ? h('sup', {}, 'key') : c.stored ? null : h('sup', { class: 'fx' }, c.overridable ? 'ƒ✎' : 'ƒ'),
        ),
      ),
    );
    const body = h('tbody');
    for (const id of ids.slice(0, 500)) {
      const tr = h('tr', {}, h('th', { scope: 'row', class: 'muted' }, h('code', {}, id)));
      for (const c of sh.columns) {
        const path = cellPath(sh.name, id, c.name);
        const td = valueEl('td', safeGet(w, path), c.type);
        if (c.overridable && w.isOverridden(path)) {
          td.classList.add('is-override');
          td.title = `Overridden; formula gives ${shown(w.formulaValue(path), c.type).text}`;
        }
        tr.append(td);
      }
      body.append(tr);
    }
    out.push(h('div', { class: 'table-wrap' }, h('table', { class: 'grid' }, h('thead', {}, head), body)));
    if (ids.length > 500) out.push(hint(`Showing the first 500 of ${ids.length} rows.`));
    if (!ids.length) out.push(empty('No rows yet. Add some in the Rows tab or from the Preview grid.'));
  }
  if (!out.length) out.push(empty('This workbook has no params or sheets.'));
  el.replaceChildren(...out);
}

function renderChecks(results: CheckResult[]): void {
  const el = panels.checks;
  const w = wb;
  if (!w) {
    el.replaceChildren(empty('Fix the source to run checks.'));
    return;
  }
  const cons = w.constraints();
  const total = results.length + cons.length;
  const passed = results.filter((r) => r.ok).length + cons.filter((c) => c.ok).length;
  const kids: Node[] = [
    h(
      'div',
      { class: `summary ${total === 0 ? '' : passed === total ? 'good' : 'bad'}`.trim() },
      h(
        'strong',
        {},
        total === 0 ? 'No checks yet' : passed === total ? 'All checks pass' : `${total - passed} of ${total} failing`,
      ),
      h('span', { class: 'score' }, `${passed}/${total}`),
    ),
  ];
  if (results.length) {
    const list = h('ul', { class: 'checks' });
    for (const r of results) {
      const jump = h('button', { type: 'button', class: 'link', title: 'Edit this check' }, `L${r.line}`);
      jump.addEventListener('click', () => {
        selectEditor('checks');
        editors.checks.selectLine(r.line);
      });
      list.append(
        h(
          'li',
          { class: r.ok ? 'ok' : 'fail' },
          h('span', { class: 'mark', 'aria-label': r.ok ? 'pass' : 'fail' }, r.ok ? '✓' : '✕'),
          h('code', { class: 'expr' }, r.src),
          r.ok ? null : h('span', { class: 'got' }, 'got ', valueEl('span', r.value, undefined, true)),
          jump,
        ),
      );
    }
    kids.push(h('h3', {}, 'Checks'), list);
  }
  if (cons.length) {
    const list = h('ul', { class: 'checks' });
    for (const c of cons) {
      list.append(
        h(
          'li',
          { class: c.ok ? 'ok' : 'fail' },
          h('span', { class: 'mark', 'aria-label': c.ok ? 'pass' : 'fail' }, c.ok ? '✓' : '✕'),
          h('code', { class: 'expr' }, c.source),
          c.ok ? null : h('span', { class: 'got' }, 'got ', valueEl('span', c.value, undefined, true)),
        ),
      );
    }
    kids.push(h('h3', {}, 'Constraints'), list);
  }
  kids.push(
    hint(
      'Each non-empty line of the Checks editor is a boolean formula evaluated against the live workbook. ',
      'Lines starting with // are comments. Constraints come from the source (§12.2).',
    ),
  );
  el.replaceChildren(...kids);
}

function buildConsole(): void {
  const form = h(
    'form',
    { class: 'console-bar' },
    h('span', { class: 'prompt', 'aria-hidden': 'true' }, 'ƒ'),
    consoleInput,
    h('button', { type: 'submit', class: 'btn primary' }, 'Watch'),
  );
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const src = consoleInput.value.trim();
    if (src === '') return;
    watches = [src, ...watches.filter((x) => x !== src)];
    consoleInput.value = '';
    renderConsole();
    save();
  });
  consoleInput.addEventListener('keydown', (e) => {
    const last = watches[0];
    if (e.key === 'ArrowUp' && consoleInput.value === '' && last !== undefined) {
      e.preventDefault();
      consoleInput.value = last;
    }
  });
  panels.console.append(
    form,
    consoleList,
    hint(
      'Watches are checked like formulas and re-evaluate on every change. Press ↑ in the box to recall the last one.',
    ),
  );
}

function renderConsole(): void {
  const w = wb;
  if (!watches.length) {
    consoleList.replaceChildren(h('li', { class: 'empty' }, 'No watches. Add a formula above.'));
    return;
  }
  consoleList.replaceChildren(
    ...watches.map((src) => {
      const v: Value = w ? evalSafe(w, src) : null;
      const rm = h(
        'button',
        { type: 'button', class: 'icon-btn', 'aria-label': `Remove ${src}`, title: 'Remove' },
        '×',
      );
      rm.addEventListener('click', () => {
        watches = watches.filter((x) => x !== src);
        renderConsole();
        save();
      });
      return h(
        'li',
        {},
        h('code', { class: 'expr' }, src),
        h('span', { class: 'eq' }, '='),
        valueEl('span', v, undefined, true),
        rm,
      );
    }),
  );
}

function renderGraph(): void {
  const el = panels.graph;
  const w = wb;
  if (!w) {
    el.replaceChildren(empty('Fix the source to see the dependency graph.'));
    return;
  }
  const ins = w.inspect();
  const graph = ins.graph as Record<string, string[]>;
  const order = ins.order as string[];
  if (!order.length) {
    el.replaceChildren(empty('No formulas yet, so there is nothing to order.'));
    return;
  }
  const orderList = h('ol', { class: 'flow' }, ...order.map((n) => h('li', {}, h('code', {}, nodeLabel(n)))));
  const body = h('tbody');
  for (const n of order) {
    const deps = graph[n] ?? [];
    body.append(
      h(
        'tr',
        {},
        h('th', { scope: 'row' }, h('code', {}, nodeLabel(n))),
        h(
          'td',
          {},
          h(
            'div',
            { class: 'chips' },
            ...deps.map((d) => h('span', { class: d.endsWith('#rows') ? 'chip muted' : 'chip' }, nodeLabel(d))),
          ),
        ),
      ),
    );
  }
  const mid = (n: string): string => `n_${n.replace(/[^A-Za-z0-9_]/g, '_')}`;
  const mlabel = (n: string): string => nodeLabel(n).replace(/"/g, '#quot;');
  const lines = ['graph LR'];
  const declared = new Set(order);
  for (const n of order) lines.push(`  ${mid(n)}["${mlabel(n)}"]`);
  for (const n of order) {
    for (const d of graph[n] ?? []) {
      if (d.endsWith('#rows')) continue;
      if (!declared.has(d)) {
        declared.add(d);
        lines.push(`  ${mid(d)}(["${mlabel(d)}"])`);
      }
      lines.push(`  ${mid(d)} --> ${mid(n)}`);
    }
  }
  const mermaid = lines.join('\n');
  const btn = h('button', { type: 'button', class: 'btn small' }, 'Copy');
  btn.addEventListener('click', () => {
    copy(mermaid, 'Mermaid diagram');
  });
  el.replaceChildren(
    h('h3', {}, 'Evaluation order'),
    orderList,
    h('h3', {}, 'Dependencies'),
    tableWrap(['Node', 'Reads'], body),
    h('section', { class: 'code-block' }, h('header', {}, h('h3', {}, 'Mermaid'), btn), h('pre', {}, mermaid)),
  );
}

function renderChanges(): void {
  const el = panels.changes;
  const clear = h('button', { type: 'button', class: 'btn small' }, 'Clear');
  clear.addEventListener('click', () => {
    changeLog = [];
    refresh();
  });
  const head = h(
    'div',
    { class: 'panel-head' },
    hint('Each host event produces exactly one batched change set (§8.4). Early cutoff keeps unchanged nodes out.'),
    clear,
  );
  if (!changeLog.length) {
    el.replaceChildren(head, empty('No changes yet. Edit an input or a grid cell in the Preview tab.'));
    return;
  }
  el.replaceChildren(
    head,
    h(
      'ol',
      { class: 'changes' },
      ...changeLog.map((c) =>
        h(
          'li',
          {},
          h('span', { class: 'time' }, `+${(c.at / 1000).toFixed(2)} s`),
          h('div', { class: 'chips' }, ...c.nodes.map((n) => h('code', { class: 'chip' }, nodeLabel(n)))),
        ),
      ),
    ),
  );
}

function renderCanonical(): void {
  const el = panels.canonical;
  const w = wb;
  if (!w) {
    el.replaceChildren(empty('Fix the source to see the canonical forms.'));
    return;
  }
  const src = w.toSource();
  const json = w.toJSON();
  const jsonText = JSON.stringify(json, null, 2);
  let lossless = false;
  try {
    const w2 = load(json);
    lossless = JSON.stringify(w2.toJSON()) === JSON.stringify(json);
    w2.dispose();
  } catch {
    lossless = false;
  }
  const use = h('button', { type: 'button', class: 'btn primary small' }, 'Use as editor source');
  use.addEventListener('click', () => {
    const rows: Record<string, unknown[]> = {};
    for (const [name, sh] of Object.entries(json.sheets ?? {})) if (sh.rows?.length) rows[name] = sh.rows;
    editors.source.value = src;
    editors.rows.value = Object.keys(rows).length ? `${JSON.stringify(rows, null, 2)}\n` : '';
    rebuild();
    toast('Canonical source loaded into the editor');
  });
  const block = (title: string, text: string, what: string): HTMLElement => {
    const btn = h('button', { type: 'button', class: 'btn small' }, 'Copy');
    btn.addEventListener('click', () => {
      copy(text, what);
    });
    return h('section', { class: 'code-block' }, h('header', {}, h('h3', {}, title), btn), h('pre', {}, text));
  };
  el.replaceChildren(
    h(
      'div',
      { class: 'panel-head' },
      pill(lossless ? '✓ JSON round-trip is lossless' : '✕ JSON round-trip differs', lossless ? 'good' : 'bad'),
      use,
    ),
    block('Canonical text · toSource()', src, 'Source'),
    block('Canonical JSON · toJSON()', jsonText, 'JSON'),
  );
}

/* ------------------------------------------------------------------ wiring */

const selectEditor = tabs(byId('editor-tabs'), (id) => {
  for (const [k, ed] of Object.entries(editors)) ed.root.hidden = k !== id;
});

const selectPanel = tabs(byId('panel-tabs'), (id) => {
  activePanel = isPanel(id) ? id : 'preview';
  for (const p of PANELS) panels[p].hidden = p !== activePanel;
  refresh();
});

exampleSelect.addEventListener('change', () => {
  const ex = EXAMPLES.find((x) => x.id === exampleSelect.value);
  if (ex) loadExample(ex);
});

byId('reset').addEventListener('click', () => {
  const ex = EXAMPLES.find((x) => x.id === exampleId);
  if (ex) {
    loadExample(ex);
    toast(`Reset “${ex.title}”`);
  } else toast('This workbook did not come from an example');
});

byId('share').addEventListener('click', () => {
  const url = `${location.origin}${location.pathname}#w=${encode(currentDoc())}`;
  history.replaceState(null, '', url);
  copy(url, 'Share link');
});

byId('theme').addEventListener('click', () => {
  const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = next;
  store(THEME_KEY, next);
  log.debug('Theme changed', { theme: next });
});

/* ------------------------------------------------------------------ about & diagnostics */

const aboutBtn = byId('about-btn', HTMLButtonElement);
const aboutDialog = byId('about-dialog', HTMLDialogElement);
const aboutClose = byId('about-close', HTMLButtonElement);
const aboutLogLevel = byId('about-log-level', HTMLSelectElement);
const aboutCopyDiag = byId('about-copy-diag', HTMLButtonElement);

function syncAboutDiagnostics(): void {
  aboutLogLevel.value = getLogLevel();
  const count = getLogHistory().length;
  aboutCopyDiag.textContent = `Copy diagnostics (${count} logs)`;
}

aboutBtn.addEventListener('click', () => {
  syncAboutDiagnostics();
  aboutDialog.showModal();
});

aboutClose.addEventListener('click', () => {
  aboutDialog.close();
});

aboutDialog.addEventListener('click', (e) => {
  if (e.target === aboutDialog) aboutDialog.close();
});

aboutDialog.addEventListener('close', () => {
  aboutBtn.focus();
});

aboutLogLevel.addEventListener('change', () => {
  const next = aboutLogLevel.value;
  if (isLogLevel(next)) {
    setLogLevel(next);
    log.info('Log level updated', { level: next });
    syncAboutDiagnostics();
  }
});

aboutCopyDiag.addEventListener('click', () => {
  const report = buildDiagnosticsReport({
    example: exampleId,
    activePanel,
    loadMs: Number(loadMs.toFixed(1)),
    diagnosticsCount: wb?.diagnostics.length ?? 0,
    hasFatalError: fatal !== undefined,
    hasRowsError: rowsError !== undefined,
  });
  copy(report, 'Diagnostics');
  syncAboutDiagnostics();
});

/* ------------------------------------------------------------------ PWA install & SW */

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const installBtn = byId('install-app', HTMLButtonElement);
let deferredInstall: BeforeInstallPromptEvent | undefined;

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredInstall = e as BeforeInstallPromptEvent;
  installBtn.hidden = false;
});

installBtn.addEventListener('click', () => {
  const promptEvent = deferredInstall;
  if (!promptEvent) return;
  deferredInstall = undefined;
  installBtn.hidden = true;
  void promptEvent.prompt().then(() => promptEvent.userChoice);
});

window.addEventListener('appinstalled', () => {
  deferredInstall = undefined;
  installBtn.hidden = true;
  log.info('PWA installed');
});

function registerServiceWorker(): void {
  if (!('serviceWorker' in navigator)) return;
  if (window.self !== window.top) return;
  const { protocol, hostname } = window.location;
  const eligible = protocol === 'https:' || hostname === 'localhost' || hostname === '127.0.0.1';
  if (!eligible) return;
  navigator.serviceWorker
    .register('./sw.js')
    .then((reg) => {
      log.debug('Service worker registered', { scope: reg.scope });
    })
    .catch((err: unknown) => {
      log.warn('Service worker registration failed', { error: err instanceof Error ? err.message : textOf(err) });
    });
}

document.addEventListener('keydown', (e) => {
  if (!(e.ctrlKey || e.metaKey)) return;
  if (e.key === 'Enter') {
    e.preventDefault();
    rebuild();
    toast('Recalculated from scratch');
  } else if (e.key === 's') {
    e.preventDefault();
    save();
    toast('Saved in this browser');
  }
});

function start(): void {
  registerServiceWorker();
  initLayout({
    layout: byId('workspace'),
    editorPane: byId('editor-pane'),
    outputPane: byId('output-pane'),
    splitter: byId('pane-splitter'),
    editorCollapseBtn: byId('editor-collapse', HTMLButtonElement),
    editorMaximizeBtn: byId('editor-maximize', HTMLButtonElement),
    outputCollapseBtn: byId('output-collapse', HTMLButtonElement),
    outputMaximizeBtn: byId('output-maximize', HTMLButtonElement),
    resetButton: byId('reset-layout', HTMLButtonElement),
    onReset: () => {
      toast('Layout reset');
    },
  });
  buildConsole();
  selectEditor('source');
  selectPanel('preview');
  const fromHash = location.hash.startsWith('#w=') ? decode(location.hash.slice(3)) : undefined;
  const saved = readSaved();
  if (fromHash) {
    loadDoc(fromHash, 'custom', 'Loaded from a shared link.', []);
    return;
  }
  if (saved) {
    const ex = EXAMPLES.find((x) => x.id === saved.example);
    loadDoc(saved.doc, saved.example, ex ? ex.blurb : 'Restored from your last session.', saved.watches);
    return;
  }
  loadExample(EXAMPLES[0]!);
}

start();
