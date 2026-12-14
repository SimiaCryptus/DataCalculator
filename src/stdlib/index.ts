import { deepEqual, err, isError, textOf, type ErrorValue, type Value } from '../core/types';

export type Fn = (args: Value[]) => Value;

const NAMES = [
  'SUM',
  'AVG',
  'COUNT',
  'COUNTALL',
  'MIN',
  'MAX',
  'MEDIAN',
  'abs',
  'round',
  'floor',
  'ceil',
  'sqrt',
  'pow',
  'exp',
  'ln',
  'log',
  'clamp',
  'concat',
  'upper',
  'lower',
  'trim',
  'len',
  'PMT',
  'FIRST',
  'ONE',
  'UNIQUE',
  'ALLDIFFERENT',
  'NOT',
];
/** Functions with lazy or row-binding arguments, implemented by the evaluator. */
export const SPECIAL = [
  'IF',
  'IFS',
  'SWITCH',
  'AND',
  'OR',
  'try',
  'SORT',
  'TOP',
  'LOOKUP',
  'ALL',
  'ANY',
  'NO_OVERLAP',
  'CUMULATIVE',
];

export const CANONICAL: Record<string, string> = Object.fromEntries(
  [...NAMES, ...SPECIAL].map((n) => [n.toUpperCase(), n]),
);
export const FUNCTIONS = new Set(Object.keys(CANONICAL));

const tm = (m: string): ErrorValue => err('TypeMismatch', m);
const firstErr = (xs: readonly Value[]): ErrorValue | undefined => xs.find(isError);

function flat(args: readonly Value[]): Value[] {
  const out: Value[] = [];
  for (const a of args)
    if (Array.isArray(a)) out.push(...(a as Value[]));
    else out.push(a);
  return out;
}

function nums(args: readonly Value[]): number[] | ErrorValue {
  const xs = flat(args);
  const e = firstErr(xs);
  if (e) return e;
  const out: number[] = [];
  for (const x of xs) {
    if (x === null) continue;
    if (typeof x !== 'number') return tm(`Expected numbers, got ${typeof x}`);
    out.push(x);
  }
  return out;
}

const agg =
  (f: (n: number[]) => Value): Fn =>
  (a) => {
    const n = nums(a);
    return Array.isArray(n) ? f(n) : n;
  };

const scalar =
  (min: number, f: (...n: number[]) => number): Fn =>
  (a) => {
    const e = firstErr(a);
    if (e) return e;
    if (a.length < min) return tm(`Expected at least ${min} arguments`);
    if (a.some((x) => x === null)) return null;
    if (a.some((x) => typeof x !== 'number')) return tm('Expected numbers');
    const r = f(...(a as number[]));
    return Number.isFinite(r) ? r : err('TypeMismatch', 'Result is not a finite number');
  };

const text =
  (f: (s: string) => Value): Fn =>
  (a) => {
    const v = a[0];
    if (isError(v)) return v;
    if (v === null || v === undefined) return null;
    return typeof v === 'string' ? f(v) : tm('Expected text');
  };

export const STDLIB: Record<string, Fn> = {
  SUM: agg((n) => n.reduce((s, x) => s + x, 0)),
  AVG: agg((n) => (n.length ? n.reduce((s, x) => s + x, 0) / n.length : err('DivideByZero', 'AVG of no values'))),
  COUNT: (a) => flat(a).filter((x) => x !== null).length,
  COUNTALL: (a) => flat(a).length,
  MIN: agg((n) => (n.length ? Math.min(...n) : null)),
  MAX: agg((n) => (n.length ? Math.max(...n) : null)),
  MEDIAN: agg((n) => {
    if (!n.length) return null;
    const s = [...n].sort((x, y) => x - y),
      m = s.length >> 1;
    return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
  }),
  ABS: scalar(1, Math.abs),
  ROUND: scalar(1, (x, d = 0) => {
    const f = 10 ** d;
    return (Math.sign(x) * Math.round(Math.abs(x) * f)) / f;
  }),
  FLOOR: scalar(1, Math.floor),
  CEIL: scalar(1, Math.ceil),
  SQRT: scalar(1, Math.sqrt),
  POW: scalar(2, (x, y) => x ** y),
  EXP: scalar(1, Math.exp),
  LN: scalar(1, Math.log),
  LOG: scalar(1, (x, b = 10) => Math.log(x) / Math.log(b)),
  CLAMP: scalar(3, (x, lo, hi) => Math.min(hi, Math.max(lo, x))),
  PMT: scalar(3, (rate, nper, pv, fv = 0, type = 0) => {
    if (rate === 0) return -(pv + fv) / nper;
    const f = (1 + rate) ** nper;
    return -(rate * (fv + pv * f)) / ((1 + rate * type) * (f - 1));
  }),
  CONCAT: (a) => {
    const xs = flat(a);
    const e = firstErr(xs);
    return e ?? xs.map((x) => textOf(x)).join('');
  },
  UPPER: text((s) => s.toUpperCase()),
  LOWER: text((s) => s.toLowerCase()),
  TRIM: text((s) => s.trim()),
  LEN: text((s) => Array.from(s).length),
  NOT: (a) => {
    const v = a[0];
    if (isError(v)) return v;
    if (v === null || v === undefined) return null;
    return typeof v === 'boolean' ? !v : tm('Expected boolean');
  },
  FIRST: (a) => {
    const v = a[0];
    if (isError(v)) return v;
    return Array.isArray(v) ? ((v as Value[])[0] ?? null) : tm('Expected a list');
  },
  ONE: (a) => {
    const v = a[0];
    if (isError(v)) return v;
    if (!Array.isArray(v)) return tm('Expected a list');
    return v.length === 1 ? (v as Value[])[0]! : err('NotFound', `Expected exactly one element, found ${v.length}`);
  },
  UNIQUE: (a) => {
    const v = a[0];
    if (isError(v)) return v;
    if (!Array.isArray(v)) return tm('Expected a list');
    const out: Value[] = [];
    for (const x of v as Value[]) if (!out.some((y) => deepEqual(x, y))) out.push(x);
    return out;
  },
  ALLDIFFERENT: (a) => {
    const xs = flat(a);
    const e = firstErr(xs);
    if (e) return e;
    const seen: Value[] = [];
    for (const x of xs) {
      if (x === null) continue;
      if (seen.some((y) => deepEqual(x, y))) return false;
      seen.push(x);
    }
    return true;
  },
};
