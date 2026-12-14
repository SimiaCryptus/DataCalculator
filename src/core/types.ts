export type ErrorCode =
  | 'DivideByZero'
  | 'TypeMismatch'
  | 'NotFound'
  | 'InvalidInput'
  | 'ConstraintViolation'
  | 'CycleDetected'
  | 'LimitExceeded'
  | 'NoConvergence';

export interface ErrorValue {
  readonly kind: 'error';
  readonly code: ErrorCode;
  readonly message: string;
  readonly raw?: string;
}

export interface RefValue {
  readonly kind: 'ref';
  readonly sheet: string;
  readonly id: string;
}

export interface ValueRecord {
  readonly [key: string]: Value;
}

export type Value = null | boolean | number | string | RefValue | ErrorValue | readonly Value[] | ValueRecord;

export interface SourceRange {
  readonly start: number;
  readonly end: number;
  readonly line: number;
  readonly col: number;
}

export type Phase =
  'lex' | 'parse' | 'resolve' | 'type' | 'graph' | 'limit' | 'perf' | 'unsupported' | 'data' | 'solver';

export interface Diagnostic {
  readonly severity: 'error' | 'warning' | 'info';
  readonly phase: Phase;
  readonly code: string;
  readonly message: string;
  readonly range?: SourceRange;
  readonly node?: string;
  readonly suggestions?: readonly string[];
  readonly cycle?: readonly string[];
}

export class DcError extends Error {
  constructor(readonly diagnostic: Diagnostic) {
    super(diagnostic.message);
  }
}

export function err(code: ErrorCode, message: string, raw?: string): ErrorValue {
  return Object.freeze(raw === undefined ? { kind: 'error', code, message } : { kind: 'error', code, message, raw });
}

export function ref(sheet: string, id: string): RefValue {
  return Object.freeze({ kind: 'ref', sheet, id });
}

function kindOf(v: unknown): unknown {
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as { kind?: unknown }).kind : undefined;
}
export const isError = (v: unknown): v is ErrorValue => kindOf(v) === 'error';
export const isRef = (v: unknown): v is RefValue => kindOf(v) === 'ref';
/** Plain text for a host or model value; never "[object Object]". */
export function textOf(v: unknown): string {
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean' || typeof v === 'bigint') return String(v);
  if (v === null || v === undefined) return '';
  if (isRef(v)) return v.id;
  if (isError(v)) return v.raw ?? `#${v.code}`;
  try {
    // JSON.stringify is typed as returning string, but yields undefined for functions and symbols.
    const s: unknown = JSON.stringify(v);
    return typeof s === 'string' ? s : typeof v;
  } catch {
    return typeof v;
  }
}

export function deepEqual(a: Value, b: Value): boolean {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) {
    return typeof a === 'number' && typeof b === 'number' && Number.isNaN(a) && Number.isNaN(b);
  }
  const aa = Array.isArray(a),
    ba = Array.isArray(b);
  if (aa || ba) {
    if (!aa || !ba) return false;
    const x = a as readonly Value[],
      y = b as readonly Value[];
    return x.length === y.length && x.every((v, i) => deepEqual(v, y[i] as Value));
  }
  const ra = a as ValueRecord,
    rb = b as ValueRecord;
  const ka = Object.keys(ra),
    kb = Object.keys(rb);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => Object.prototype.hasOwnProperty.call(rb, k) && deepEqual(ra[k] as Value, rb[k] as Value));
}

export function levenshtein(a: string, b: string): number {
  const d: number[] = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = d[0]!;
    d[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = d[j]!;
      d[j] = Math.min(d[j]! + 1, d[j - 1]! + 1, prev + (a[i - 1]!.toLowerCase() === b[j - 1]!.toLowerCase() ? 0 : 1));
      prev = tmp;
    }
  }
  return d[b.length]!;
}

export function suggest(name: string, candidates: Iterable<string>): string[] {
  const out: [number, string][] = [];
  for (const c of candidates) {
    const dist = levenshtein(name, c);
    if (dist <= Math.max(1, Math.floor(name.length / 3))) out.push([dist, c]);
  }
  return out
    .sort((x, y) => x[0] - y[0])
    .slice(0, 3)
    .map((x) => x[1]);
}
