import { err, isError, isRef, textOf, type Value } from '../core/types';

const NUMERIC = /^(number|integer|decimal|money|percent)\b/;

export const isNumericType = (type: string | undefined): boolean => NUMERIC.test((type ?? '').trim());

/** Turn host input into a typed value. Bad input becomes InvalidInput(raw), never a silent drop (§5.8). */
export function coerce(type: string | undefined, v: unknown): Value {
  if (v === undefined || v === null) return null;
  if (isError(v)) return v;
  if (isRef(v)) return v.id;
  const base = (type ?? '').replace(/\?\s*$/, '').trim();
  if (NUMERIC.test(base)) {
    let n: number;
    if (typeof v === 'number') n = v;
    else if (typeof v === 'string') {
      const s = v.trim();
      if (s === '') return null;
      const x = Number(s.replace(/[%,_\s]/g, ''));
      if (!Number.isFinite(x)) return err('InvalidInput', `"${s}" is not a valid ${base}`, v);
      n = s.endsWith('%') ? x / 100 : x;
    } else return err('InvalidInput', `Expected ${base}`, textOf(v));
    if (base.startsWith('integer') && !Number.isInteger(n))
      return err('InvalidInput', `${n} is not an integer`, textOf(v));
    return n;
  }
  if (base === 'boolean') {
    if (typeof v === 'boolean') return v;
    if (v === 'true') return true;
    if (v === 'false') return false;
    return err('InvalidInput', 'Expected true or false', textOf(v));
  }
  const enumMatch = /^enum\((.*)\)$/.exec(base);
  if (enumMatch) {
    const allowed = enumMatch[1]!.split(',').map((s) => s.trim().replace(/^["']|["']$/g, ''));
    const s = textOf(v);
    return allowed.includes(s) ? s : err('InvalidInput', `"${s}" is not one of ${allowed.join(', ')}`, s);
  }
  if (base === 'string' || base.startsWith('ref ') || base.startsWith('date') || base === 'time') return textOf(v);
  if (typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean') return v;
  if (Array.isArray(v)) return v.map((x) => coerce(undefined, x));
  return err('InvalidInput', 'Unsupported value', textOf(v));
}
