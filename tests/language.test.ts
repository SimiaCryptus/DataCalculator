import { describe, expect, it } from 'vitest';
import { DcError, formatExpr, lex, parseExpr } from '../src';

const code = (f: () => unknown): string | undefined => {
  try {
    f();
  } catch (e) {
    if (e instanceof DcError) return e.diagnostic.code;
    throw e;
  }
  return undefined;
};

describe('lexer', () => {
  it('rejects prototype-related names before parsing', () => {
    expect(code(() => lex('a.__proto__'))).toBe('DC1001-forbidden-name');
    expect(code(() => lex('x.constructor'))).toBe('DC1001-forbidden-name');
    expect(code(() => lex('prototype'))).toBe('DC1001-forbidden-name');
  });
  it('rejects JavaScript-only constructs', () => {
    expect(code(() => lex('new Foo'))).toBe('DC1002-reserved-word');
    expect(code(() => lex('window'))).toBe('DC1002-reserved-word');
    expect(code(() => lex('a & b'))).toBe('DC1005-bitwise');
    expect(code(() => lex('a === b'))).toBe('DC1003-strict-eq');
  });
  it('distinguishes percent literals from modulo', () => {
    expect(parseExpr('7.5%')).toMatchObject({ t: 'num', v: 0.075 });
    expect(parseExpr('10 % 3')).toMatchObject({ t: 'bin', op: '%' });
    expect(parseExpr('10%3')).toMatchObject({ t: 'bin', op: '%' });
    expect(parseExpr('7.5% * 2')).toMatchObject({ t: 'bin', op: '*', l: { t: 'num', v: 0.075 } });
  });
});

describe('aliases and formatter', () => {
  it('rewrites aliases to canonical spelling', () => {
    expect(formatExpr(parseExpr('a ^ 2 <> Math.round(b)'))).toBe('a ** 2 != round(b)');
    expect(formatExpr(parseExpr('sum(items.total)'))).toBe('SUM(items.total)');
    expect(formatExpr(parseExpr('xs.filter(x => x.p > 1)'))).toBe('xs.where(x => x.p > 1)');
  });
  it('rejects Math members outside the alias set', () => {
    expect(code(() => parseExpr('Math.random()'))).toBe('DC1102-math');
  });
  it('is idempotent', () => {
    for (const s of [
      'principal * monthlyRate / (1 - (1 + monthlyRate) ** -n)',
      'a ? b : c ? d : e',
      '(a + b) * c - -d',
      'TOP(Products, 5, by: marginPct)',
      'OrderLines[order == this].total',
      '2 ** 3 ** 2',
      '(2 ** 3) ** 2',
    ]) {
      const once = formatExpr(parseExpr(s));
      expect(formatExpr(parseExpr(once))).toBe(once);
    }
  });
  it('keeps right associativity of **', () => {
    expect(formatExpr(parseExpr('(2 ** 3) ** 2'))).toBe('(2 ** 3) ** 2');
  });
});
