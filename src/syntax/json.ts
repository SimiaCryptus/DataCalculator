import { DcError, textOf, type Diagnostic } from '../core/types';
import { formatExpr } from '../language/format';
import { parseExpr } from '../language/parser';

export type CanonicalOpts = Record<string, string | true>;
export interface CanonicalParam {
  input?: true;
  variable?: true;
  type?: string;
  formula?: string;
  discrete?: string[];
  opts?: CanonicalOpts;
}
export interface CanonicalColumn {
  type?: string;
  key?: true;
  variable?: true;
  formula?: string;
  default?: string;
  discrete?: string[];
  opts?: CanonicalOpts;
}
export interface CanonicalSheet {
  orderedBy?: string;
  columns: Record<string, CanonicalColumn>;
  constraints?: string[];
  rows?: Record<string, unknown>[];
  overrides?: Record<string, Record<string, unknown>>;
}
export interface CanonicalGoal {
  kind: 'minimize' | 'maximize' | 'target' | 'satisfy';
  expr?: string;
  target?: string;
}
export interface CanonicalJson {
  datacalc: string;
  params?: Record<string, CanonicalParam>;
  sheets?: Record<string, CanonicalSheet>;
  constraints?: string[];
  views?: string[];
  goal?: CanonicalGoal;
  variables?: string[];
  goals?: string[];
}

export interface FromJson {
  source: string;
  rows: Record<string, Record<string, unknown>[]>;
  overrides: { sheet: string; id: string; col: string; value: unknown }[];
  diagnostics: Diagnostic[];
}

const IDENT = /^[A-Za-z_]\w*$/;
const TYPE = /^[^\n;{}=]+$/;
const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);

/**
 * Canonical JSON → canonical text plus row data. Every formula is parsed and re-formatted on its own,
 * so no JSON field can inject extra statements (§10.4).
 */
export function jsonToSource(json: CanonicalJson): FromJson {
  const diagnostics: Diagnostic[] = [];
  const bad = (message: string): void => {
    diagnostics.push({ severity: 'error', phase: 'data', code: 'DC4003-bad-json', message });
  };
  const name = (n: string, what: string): boolean => IDENT.test(n) || (bad(`Invalid name "${n}" in ${what}`), false);
  const fx = (src: unknown, what: string): string | undefined => {
    if (typeof src !== 'string') {
      bad(`${what}: expected formula text`);
      return undefined;
    }
    try {
      return formatExpr(parseExpr(src));
    } catch (e) {
      if (e instanceof DcError) {
        bad(`${what}: ${e.diagnostic.message}`);
        return undefined;
      }
      throw e;
    }
  };
  const type = (t: unknown, what: string): string | null => {
    if (t === undefined) return '';
    if (typeof t === 'string' && TYPE.test(t)) return `: ${t.trim()}`;
    bad(`${what}: invalid type`);
    return null;
  };
  const opts = (o: unknown, what: string): string | null => {
    if (o === undefined) return '';
    if (!isObj(o)) {
      bad(`${what}: opts must be an object`);
      return null;
    }
    const parts: string[] = [];
    for (const [k, v] of Object.entries(o)) {
      if (!name(k, what)) return null;
      if (v === true) {
        parts.push(k);
        continue;
      }
      const f = fx(v, `${what} option ${k}`);
      if (f === undefined) return null;
      parts.push(`${k}: ${f}`);
    }
    return parts.length ? ` { ${parts.join(', ')} }` : '';
  };

  if (!isObj(json)) {
    bad('Expected a canonical JSON object');
    return { source: '', rows: {}, overrides: [], diagnostics };
  }
  if (typeof json.datacalc !== 'string' || !json.datacalc.startsWith('1.'))
    bad(`Unsupported datacalc version "${textOf(json.datacalc)}"`);

  const lines: string[] = [];
  const rows: FromJson['rows'] = {};
  const overrides: FromJson['overrides'] = [];

  for (const [pn, p] of Object.entries(isObj(json.params) ? json.params : {})) {
    const what = `param ${pn}`;
    if (!name(pn, 'params') || !isObj(p)) continue;
    const t = type(p.type, what),
      o = opts(p.opts, what);
    if (t === null || o === null) continue;
    let f: string | undefined;
    if (p.formula !== undefined) {
      f = fx(p.formula, what);
      if (f === undefined) continue;
    } else if (p.variable !== true) {
      bad(`${what}: expected formula text`);
      continue;
    }
    let disc = '';
    if (Array.isArray(p.discrete) && p.discrete.length) {
      const items: string[] = [];
      let ok = true;
      for (const item of p.discrete) {
        const d = fx(item, `${what} discrete`);
        if (d === undefined) {
          ok = false;
          break;
        }
        items.push(d);
      }
      if (!ok) continue;
      disc = ` in { ${items.join(', ')} }`;
    }
    const prefix = p.variable === true ? 'variable ' : p.input === true ? 'input ' : '';
    lines.push(`${prefix}${pn}${t}${f !== undefined ? ` = ${f}` : ''}${disc}${o}`);
  }

  for (const [sn, sh] of Object.entries(isObj(json.sheets) ? json.sheets : {})) {
    if (!name(sn, 'sheets') || !isObj(sh)) continue;
    const ord = sh.orderedBy;
    if (ord !== undefined && (typeof ord !== 'string' || !name(ord, `sheet ${sn}`))) continue;
    const members: string[] = [];
    for (const [cn, c] of Object.entries(isObj(sh.columns) ? sh.columns : {})) {
      const what = `column ${sn}.${cn}`;
      if (!name(cn, `sheet ${sn}`) || !isObj(c)) continue;
      const t = type(c.type, what),
        o = opts(c.opts, what);
      if (t === null || o === null) continue;
      let rhs = '';
      const f = c.formula ?? c.default;
      if (f !== undefined) {
        const x = fx(f, what);
        if (x === undefined) continue;
        rhs = ` = ${x}`;
      }
      let disc = '';
      if (Array.isArray(c.discrete) && c.discrete.length) {
        const items: string[] = [];
        let ok = true;
        for (const item of c.discrete) {
          const d = fx(item, `${what} discrete`);
          if (d === undefined) {
            ok = false;
            break;
          }
          items.push(d);
        }
        if (!ok) continue;
        disc = ` in { ${items.join(', ')} }`;
      }
      const prefix = c.key === true ? 'key ' : c.variable === true ? 'variable ' : '';
      members.push(`  ${prefix}${cn}${t}${rhs}${disc}${o}`);
    }
    for (const sc of Array.isArray(sh.constraints) ? sh.constraints : []) {
      const f = fx(sc, `sheet ${sn} constraint`);
      if (f !== undefined) members.push(`  constraint ${f}`);
    }
    lines.push(`sheet ${sn}${ord ? ` ordered by ${ord}` : ''} {\n${members.join('\n')}\n}`);
    // Untrusted input: the declared type says array-or-undefined, but anything may arrive.
    const r: unknown = sh.rows;
    if (Array.isArray(r)) rows[sn] = r.filter(isObj);
    else if (r !== undefined) bad(`sheet ${sn}: rows must be an array`);
    const ov = sh.overrides;
    if (isObj(ov)) {
      for (const [id, cols] of Object.entries(ov)) {
        if (!isObj(cols)) continue;
        for (const [col, value] of Object.entries(cols))
          if (name(col, `overrides of ${sn}`)) overrides.push({ sheet: sn, id, col, value });
      }
    }
  }

  for (const c of Array.isArray(json.constraints) ? json.constraints : []) {
    const f = fx(c, 'constraint');
    if (f !== undefined) lines.push(`constraint ${f}`);
  }
  if (json.goal !== undefined) {
    if (!isObj(json.goal)) {
      bad('goal must be an object');
    } else {
      const gk: unknown = json.goal.kind;
      if (gk === 'satisfy') {
        lines.push('goal satisfy');
      } else if (gk === 'minimize' || gk === 'maximize') {
        const f = fx(json.goal.expr, 'goal');
        if (f !== undefined) lines.push(`goal ${gk}(${f})`);
      } else if (gk === 'target') {
        const f = fx(json.goal.expr, 'goal expr');
        const tgt = fx(json.goal.target, 'goal target');
        if (f !== undefined && tgt !== undefined) lines.push(`goal target(${f}, ${tgt})`);
      } else {
        bad(`Invalid goal kind "${textOf(gk)}"`);
      }
    }
  }
  const raw = (list: unknown, kw: string): void => {
    for (const s of Array.isArray(list) ? list : []) {
      if (typeof s === 'string' && !/[\n;]/.test(s) && new RegExp(`^${kw}\\b`).test(s)) lines.push(s);
      else bad(`Invalid ${kw} declaration`);
    }
  };
  raw(json.views, 'view');
  raw(json.variables, 'variable');
  raw(json.goals, 'goal');

  return { source: lines.length ? `${lines.join('\n')}\n` : '', rows, overrides, diagnostics };
}
