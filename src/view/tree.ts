import { DcError, err, isError, isRef, ref, type Diagnostic, type Value } from '../core/types';
import { isNumericType } from '../engine/coerce';
import type { SchemaColumn, SchemaSheet, Workbook, WorkbookSchema } from '../engine/workbook';
import { parseViewDecl, type ViewDecl } from './decl';

/** DOM-free view trees (plan ADR-004). Plain data: any trusted renderer can draw them. */

export type ControlKind = 'number' | 'checkbox' | 'select' | 'text' | 'date' | 'ref';

export interface FieldNode {
  name: string;
  label: string;
  type?: string;
  control: ControlKind;
  variable?: boolean;
  value: Value;
  display: string;
  options: string[];
  min?: number;
  max?: number;
  required: boolean;
  issues: string[];
}
export interface OutputNode {
  path: string;
  label: string;
  value: Value;
  format?: string;
  currency?: string;
}
export interface ColumnNode {
  path: string;
  label: string;
  type?: string;
  control: ControlKind;
  editable: boolean;
  variable?: boolean;
  overridable: boolean;
  refTarget?: string;
  options: string[];
  format?: string;
  currency?: string;
}
export interface CellNode {
  value: Value;
  display: string;
  target?: string;
  overridden: boolean;
  formulaValue?: Value;
  issues: string[];
}
export interface RowNode {
  id: string;
  cells: CellNode[];
}
export interface NewRowField {
  name: string;
  label: string;
  type?: string;
  control: ControlKind;
  refTarget?: string;
  options: string[];
}

export interface FormTree {
  kind: 'form';
  fields: FieldNode[];
  outputs: OutputNode[];
  solver?: {
    goal: string;
    hasVariables: boolean;
  };
}
export interface TableTree {
  kind: 'table';
  sheet: string;
  columns: ColumnNode[];
  rows: RowNode[];
  newRow: NewRowField[];
}
export interface ValueTree {
  kind: 'value';
  output: OutputNode;
}
export type ViewTree = FormTree | TableTree | ValueTree;

export interface BuildOptions {
  editable?: ReadonlySet<string>;
}
export interface Built {
  tree: ViewTree;
  diagnostics: Diagnostic[];
}

export const cellPath = (sheet: string, id: string, col: string): string => `${sheet}[${JSON.stringify(id)}].${col}`;

export function labelFor(path: string): string {
  const s = path
    .split('.')
    .map((x) =>
      x
        .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
        .replace(/_/g, ' ')
        .toLowerCase(),
    )
    .join(' ')
    .trim();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

const baseType = (type?: string): string => (type ?? '').replace(/\?\s*$/, '').trim();
const isPercent = (type?: string): boolean => /^percent\b/.test(baseType(type));

export function controlFor(type?: string): ControlKind {
  const t = baseType(type);
  if (t === 'boolean') return 'checkbox';
  if (t.startsWith('enum(')) return 'select';
  if (/^ref\s/.test(t)) return 'ref';
  if (isNumericType(t)) return 'number';
  if (t === 'date') return 'date';
  return 'text';
}

export function enumOptions(type?: string): string[] {
  const m = /^enum\((.*)\)$/.exec(baseType(type));
  return m
    ? m[1]!
        .split(',')
        .map((s) => s.trim().replace(/^["']|["']$/g, ''))
        .filter(Boolean)
    : [];
}

const scaleOut = (type: string | undefined, n: number): number =>
  isPercent(type) ? Number((n * 100).toPrecision(12)) : n;

/** The value as it appears in an editable control (percent in display scale, §9.2). */
export function toDisplay(type: string | undefined, v: Value): string {
  if (v === null) return '';
  if (isError(v)) return v.raw ?? '';
  if (isRef(v)) return v.id;
  if (typeof v === 'number') return String(scaleOut(type, v));
  if (typeof v === 'boolean' || typeof v === 'string') return String(v);
  return '';
}

/** Control text back to host input for `wb.set`. Coercion (and InvalidInput) happens in the engine. */
export function fromDisplay(type: string | undefined, raw: string | boolean): unknown {
  if (typeof raw === 'boolean') return raw;
  if (raw.trim() === '') return null;
  if (isPercent(type)) {
    const n = Number(raw.trim());
    return Number.isFinite(n) ? n / 100 : raw;
  }
  return raw;
}

export function defaultFormat(type?: string): { format?: string; currency?: string } {
  const t = baseType(type);
  const m = /^money\(\s*([A-Z]{3})\s*\)/.exec(t);
  if (m) return { format: 'currency', currency: m[1]! };
  if (isPercent(t)) return { format: 'percent' };
  return {};
}

/** Follow a column path such as `product.name` from a row. */
export function readPath(wb: Workbook, sheet: string, id: string, path: string): Value {
  let cur: Value = ref(sheet, id);
  for (const seg of path.split('.')) {
    if (cur === null || isError(cur)) return cur;
    if (!isRef(cur)) return err('TypeMismatch', `Cannot read "${seg}"`);
    cur = wb.get(cellPath(cur.sheet, cur.id, seg));
  }
  return cur;
}

const vdiag = (message: string): Diagnostic => ({
  severity: 'error',
  phase: 'resolve',
  code: 'DC5002-view-ref',
  message,
});

function resolveColumn(
  schema: WorkbookSchema,
  sheet: string,
  path: string,
): { col: SchemaColumn; depth: number } | string {
  const segs = path.split('.');
  let sh: SchemaSheet | undefined = schema.sheets.find((s) => s.name === sheet);
  let col: SchemaColumn | undefined;
  for (let i = 0; i < segs.length; i++) {
    if (!sh) return `Unknown sheet in path "${path}"`;
    const cur: SchemaSheet = sh;
    col = cur.columns.find((c) => c.name === segs[i]);
    if (!col) return `${cur.name} has no column "${segs[i]}"`;
    if (i < segs.length - 1) {
      const target = col.refTarget;
      if (!target) return `${cur.name}.${col.name} is not a reference, so "${path}" cannot follow it`;
      sh = schema.sheets.find((s) => s.name === target);
    }
  }
  return { col: col!, depth: segs.length };
}

function outputNode(wb: Workbook, path: string, type: string | undefined): OutputNode {
  let value: Value;
  try {
    value = wb.get(path);
  } catch (e) {
    value = err('NotFound', (e as Error).message);
  }
  return { path, label: labelFor(path), value, ...defaultFormat(type) };
}

function buildForm(
  wb: Workbook,
  schema: WorkbookSchema,
  decl: Extract<ViewDecl, { kind: 'form' }>,
  diags: Diagnostic[],
): FormTree {
  const params = new Map(schema.params.map((p) => [p.name, p]));
  const fields: FieldNode[] = [];
  for (const n of decl.inputs) {
    const p = params.get(n);
    if (!p) {
      diags.push(vdiag(`form: unknown input "${n}"`));
      continue;
    }
    if (!p.input) {
      diags.push(vdiag(`form: "${n}" is a formula, not an input`));
      continue;
    }
    const value = wb.get(n);
    fields.push({
      name: n,
      label: labelFor(n),
      ...(p.type !== undefined ? { type: p.type } : {}),
      control: controlFor(p.type),
      ...(p.variable ? { variable: true } : {}),
      value,
      display: toDisplay(p.type, value),
      options: enumOptions(p.type),
      ...(p.min !== undefined ? { min: scaleOut(p.type, p.min) } : {}),
      ...(p.max !== undefined ? { max: scaleOut(p.type, p.max) } : {}),
      required: p.required,
      issues: wb.issues(n),
    });
  }
  const outputs: OutputNode[] = [];
  for (const n of decl.outputs) {
    const p = params.get(n);
    if (!p) {
      diags.push(vdiag(`form: unknown output "${n}"`));
      continue;
    }
    outputs.push(outputNode(wb, n, p.type));
  }
  const hasVariables =
    schema.params.some((p) => p.variable === true) ||
    schema.sheets.some((sh) => sh.columns.some((c) => c.variable === true));
  const goalText = schema.goal
    ? schema.goal.kind === 'satisfy'
      ? 'satisfy'
      : schema.goal.kind === 'target'
        ? `target(${schema.goal.expr ?? ''}, ${schema.goal.target ?? ''})`
        : `${schema.goal.kind}(${schema.goal.expr ?? ''})`
    : undefined;
  return {
    kind: 'form',
    fields,
    outputs,
    ...(goalText !== undefined ? { solver: { goal: goalText, hasVariables } } : {}),
  };
}

function buildTable(
  wb: Workbook,
  schema: WorkbookSchema,
  decl: Extract<ViewDecl, { kind: 'table' }>,
  opts: BuildOptions,
  diags: Diagnostic[],
): TableTree {
  const sh = schema.sheets.find((s) => s.name === decl.sheet);
  if (!sh) {
    diags.push(vdiag(`table: unknown sheet "${decl.sheet}"`));
    return { kind: 'table', sheet: decl.sheet, columns: [], rows: [], newRow: [] };
  }
  const paths = decl.columns.length ? decl.columns : sh.columns.map((c) => c.name);
  const columns: ColumnNode[] = [];
  for (const path of paths) {
    const r = resolveColumn(schema, sh.name, path);
    if (typeof r === 'string') {
      diags.push(vdiag(`table ${sh.name}: ${r}`));
      continue;
    }
    const top = r.depth === 1;
    const editable =
      top && !r.col.key && (r.col.stored || r.col.overridable) && (opts.editable ? opts.editable.has(path) : true);
    columns.push({
      path,
      label: labelFor(path),
      ...(r.col.type !== undefined ? { type: r.col.type } : {}),
      control: controlFor(r.col.type),
      editable,
      ...(top && r.col.variable ? { variable: true } : {}),
      overridable: top && r.col.overridable,
      ...(top && r.col.refTarget ? { refTarget: r.col.refTarget } : {}),
      options: enumOptions(r.col.type),
      ...defaultFormat(r.col.type),
    });
  }
  const all = wb.get(sh.name);
  const ids = Array.isArray(all) ? (all as Value[]).filter(isRef).map((x) => x.id) : [];
  const rows: RowNode[] = ids.map((id) => ({
    id,
    cells: columns.map((c) => {
      const top = !c.path.includes('.');
      const p = cellPath(sh.name, id, c.path);
      const value = readPath(wb, sh.name, id, c.path);
      const overridden = c.overridable && wb.isOverridden(p);
      return {
        value,
        display: toDisplay(c.type, value),
        ...(c.editable ? { target: p } : {}),
        overridden,
        ...(overridden ? { formulaValue: wb.formulaValue(p) } : {}),
        issues: top ? wb.issues(p) : [],
      };
    }),
  }));
  const newRow: NewRowField[] = sh.columns
    .filter((c) => c.stored)
    .map((c) => ({
      name: c.name,
      label: labelFor(c.name),
      ...(c.type !== undefined ? { type: c.type } : {}),
      control: controlFor(c.type),
      ...(c.refTarget ? { refTarget: c.refTarget } : {}),
      options: enumOptions(c.type),
    }));
  return { kind: 'table', sheet: sh.name, columns, rows, newRow };
}

export function buildView(wb: Workbook, decl: ViewDecl, opts: BuildOptions = {}): Built {
  const schema = wb.schema();
  const diagnostics: Diagnostic[] = [];
  switch (decl.kind) {
    case 'form':
      return { tree: buildForm(wb, schema, decl, diagnostics), diagnostics };
    case 'table':
      return { tree: buildTable(wb, schema, decl, opts, diagnostics), diagnostics };
    case 'value': {
      const p = schema.params.find((x) => x.name === decl.path);
      if (!p) diagnostics.push(vdiag(`value: unknown name "${decl.path}"`));
      return { tree: { kind: 'value', output: outputNode(wb, decl.path, p?.type) }, diagnostics };
    }
  }
}

/** Default presentation when a workbook declares no views (§10.3). */
export function defaultViews(wb: Workbook): ViewDecl[] {
  const s = wb.schema();
  const visible = s.params.filter((p) => !p.name.startsWith('__'));
  const inputs = visible.filter((p) => p.input).map((p) => p.name);
  const outputs = visible.filter((p) => !p.input).map((p) => p.name);
  const out: ViewDecl[] = [];
  if (inputs.length || outputs.length) out.push({ kind: 'form', inputs, outputs });
  for (const sh of s.sheets) out.push({ kind: 'table', sheet: sh.name, columns: [] });
  return out;
}

/** Declared views, or the defaults when there are none. Bad declarations become diagnostics. */
export function declaredViews(wb: Workbook): { decls: ViewDecl[]; diagnostics: Diagnostic[] } {
  if (!wb.views.length) return { decls: defaultViews(wb), diagnostics: [] };
  const decls: ViewDecl[] = [],
    diagnostics: Diagnostic[] = [];
  for (const src of wb.views) {
    try {
      decls.push(parseViewDecl(src));
    } catch (e) {
      if (e instanceof DcError) diagnostics.push(e.diagnostic);
      else throw e;
    }
  }
  return { decls, diagnostics };
}
