import { describe, expect, it } from 'vitest';
import {
  coerce,
  deepEqual,
  err,
  formatValue,
  isError,
  jsonToSource,
  ref,
  STDLIB,
  suggest,
  textOf,
  type CanonicalJson,
  type Value,
} from '../src';

const call = (name: string, ...args: Value[]): Value => STDLIB[name]!(args);
const code = (v: unknown): string | undefined => (isError(v) ? v.code : undefined);

describe('stdlib aggregates', () => {
  it('computes over lists and skips nulls', () => {
    expect(call('AVG', [1, 2, 3])).toBe(2);
    expect(code(call('AVG', []))).toBe('DivideByZero');
    expect(call('COUNT', [1, null, 2])).toBe(2);
    expect(call('COUNTALL', [1, null, 2])).toBe(3);
    expect(call('MIN', [3, 1, 2])).toBe(1);
    expect(call('MAX', [3, 1, 2])).toBe(3);
    expect(call('MIN', [])).toBe(null);
    expect(call('MEDIAN', [3, 1, 2])).toBe(2);
    expect(call('MEDIAN', [4, 1, 2, 3])).toBe(2.5);
    expect(call('MEDIAN', [])).toBe(null);
  });

  it('propagates errors and rejects non-numbers', () => {
    expect(code(call('SUM', ['a']))).toBe('TypeMismatch');
    expect(code(call('SUM', [1, err('NotFound', 'x')]))).toBe('NotFound');
  });
});

describe('stdlib scalars', () => {
  it('implements math functions', () => {
    expect(call('ABS', -3)).toBe(3);
    expect(call('ROUND', -2.5)).toBe(-3);
    expect(call('ROUND', 1.25, 1)).toBe(1.3);
    expect(call('FLOOR', 1.7)).toBe(1);
    expect(call('CEIL', 1.2)).toBe(2);
    expect(call('SQRT', 9)).toBe(3);
    expect(call('POW', 2, 3)).toBe(8);
    expect(call('EXP', 0)).toBe(1);
    expect(call('LN', 1)).toBe(0);
    expect(call('LOG', 100)).toBeCloseTo(2);
    expect(call('LOG', 8, 2)).toBeCloseTo(3);
    expect(call('CLAMP', 5, 0, 3)).toBe(3);
    expect(call('PMT', 0, 10, 1000)).toBe(-100);
  });

  it('handles nulls, bad arguments and non-finite results', () => {
    expect(call('ABS', null)).toBe(null);
    expect(code(call('ABS'))).toBe('TypeMismatch');
    expect(code(call('ABS', 'x'))).toBe('TypeMismatch');
    expect(code(call('SQRT', -1))).toBe('TypeMismatch');
  });

  it('implements text functions', () => {
    expect(call('CONCAT', 'a', 1, true, null)).toBe('a1true');
    expect(call('UPPER', 'ab')).toBe('AB');
    expect(call('LOWER', 'AB')).toBe('ab');
    expect(call('TRIM', ' x ')).toBe('x');
    expect(call('LEN', 'héllo')).toBe(5);
    expect(call('UPPER', null)).toBe(null);
    expect(code(call('UPPER', 1))).toBe('TypeMismatch');
  });

  it('implements logic and list functions', () => {
    expect(call('NOT', true)).toBe(false);
    expect(call('NOT', null)).toBe(null);
    expect(code(call('NOT', 1))).toBe('TypeMismatch');
    expect(call('FIRST', [1, 2])).toBe(1);
    expect(call('FIRST', [])).toBe(null);
    expect(code(call('FIRST', 1))).toBe('TypeMismatch');
    expect(call('ONE', [7])).toBe(7);
    expect(code(call('ONE', [1, 2]))).toBe('NotFound');
    expect(call('UNIQUE', [1, 1, 2, [1], [1]])).toEqual([1, 2, [1]]);
  });
});

describe('coerce', () => {
  it('parses numeric input', () => {
    expect(coerce('number', '1,234')).toBe(1234);
    expect(coerce('percent', '5%')).toBe(0.05);
    expect(coerce('number', '')).toBe(null);
    expect(code(coerce('integer', '1.5'))).toBe('InvalidInput');
    expect(code(coerce('number', true))).toBe('InvalidInput');
  });

  it('handles booleans, enums, strings and refs', () => {
    expect(coerce('boolean', 'true')).toBe(true);
    expect(code(coerce('boolean', 'x'))).toBe('InvalidInput');
    expect(coerce('enum(a, b)', 'a')).toBe('a');
    expect(code(coerce('enum(a, b)', 'c'))).toBe('InvalidInput');
    expect(coerce('string', 5)).toBe('5');
    expect(coerce('ref X', ref('X', 'a'))).toBe('a');
    expect(coerce(undefined, [1, 'a'])).toEqual([1, 'a']);
    expect(code(coerce(undefined, {}))).toBe('InvalidInput');
  });
});

describe('formatValue', () => {
  it('formats display values only', () => {
    expect(formatValue(null)).toBe('');
    expect(formatValue(err('DivideByZero', 'x'))).toBe('#DivideByZero');
    expect(formatValue(ref('S', 'k'))).toBe('k');
    expect(formatValue(1234.5, '0.00')).toBe('1234.50');
    expect(formatValue(0.065, 'percent', { locale: 'en-US' })).toBe('6.5%');
    expect(formatValue(1896.2, 'currency', { locale: 'en-US', currency: 'USD' })).toBe('$1,896.20');
    expect(formatValue(1234.6, '#,##0', { locale: 'en-US' })).toBe('1,235');
    expect(formatValue(1234.5, undefined, { locale: 'en-US' })).toBe('1,234.5');
    expect(formatValue(true)).toBe('true');
    expect(formatValue([1, 2], undefined, { locale: 'en-US' })).toBe('1, 2');
    expect(formatValue({ a: 1 })).toBe('{"a":1}');
  });
});

describe('core helpers', () => {
  it('textOf never yields [object Object]', () => {
    expect(textOf({ a: 1 })).toBe('{"a":1}');
    expect(textOf(undefined)).toBe('');
    expect(textOf(5n)).toBe('5');
    expect(textOf(() => 1)).toBe('function');
    const o: Record<string, unknown> = {};
    o.self = o;
    expect(textOf(o)).toBe('object');
  });

  it('deepEqual compares structurally', () => {
    expect(deepEqual(NaN, NaN)).toBe(true);
    expect(deepEqual([1, [2]], [1, [2]])).toBe(true);
    expect(deepEqual([1], { '0': 1 })).toBe(false);
    expect(deepEqual({ a: 1 }, { a: 1, b: 2 })).toBe(false);
    expect(deepEqual({ a: 1 }, { b: 1 })).toBe(false);
  });

  it('suggests near misses', () => {
    expect(suggest('rat', ['rate', 'xyz'])).toEqual(['rate']);
  });
});

describe('canonical JSON validation', () => {
  it('reports every malformed field and keeps the rest', () => {
    const bad = {
      datacalc: '2.0',
      params: {
        a: { type: 'num;ber', formula: '1' },
        b: { formula: '1', opts: 5 },
        c: { formula: '1 +' },
      },
      sheets: { S: { columns: { x: { type: 'number' } }, rows: 5 } },
      views: ['bogus'],
    } as unknown as CanonicalJson;
    const { diagnostics, source } = jsonToSource(bad);
    const msgs = diagnostics.map((d) => d.message).join('\n');
    expect(msgs).toMatch(/Unsupported datacalc version/);
    expect(msgs).toMatch(/invalid type/);
    expect(msgs).toMatch(/opts must be an object/);
    expect(msgs).toMatch(/param c/);
    expect(msgs).toMatch(/rows must be an array/);
    expect(msgs).toMatch(/Invalid view declaration/);
    expect(source).toContain('sheet S {');
  });

  it('rejects a non-object', () => {
    const r = jsonToSource(null as unknown as CanonicalJson);
    expect(r.diagnostics[0]?.message).toMatch(/canonical JSON object/);
  });
});
