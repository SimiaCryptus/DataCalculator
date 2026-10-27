import { DcError } from '../core/types';

export type TokType = 'num' | 'str' | 'ident' | 'op' | 'nl' | 'eof';

export interface Token {
  type: TokType;
  value: string;
  num?: number;
  pos: number;
  end: number;
  line: number;
  col: number;
}

/** Rejected by the lexer so they never reach the parser (§7.1, §10.4). */
export const FORBIDDEN_NAMES = new Set(['__proto__', 'prototype', 'constructor']);

/** JavaScript constructs and globals with no meaning in the formula language. */
export const RESERVED = new Set([
  'new',
  'class',
  'for',
  'while',
  'do',
  'function',
  'var',
  'let',
  'const',
  'async',
  'await',
  'return',
  'delete',
  'typeof',
  'instanceof',
  'void',
  'yield',
  'import',
  'export',
  'eval',
  'window',
  'document',
  'globalThis',
  'self',
  'Function',
  'Date',
  'JSON',
  'Object',
  'Reflect',
]);

const OPS2 = ['**', '==', '!=', '<=', '>=', '<>', '&&', '||', '??', '?.', '=>'];
const OPS1 = '+-*/%^<>!?:,.()[]{}=';

const isDigit = (c: string | undefined): boolean => c !== undefined && c >= '0' && c <= '9';
const isIdStart = (c: string | undefined): boolean => c !== undefined && /[A-Za-z_]/.test(c);
const isIdPart = (c: string | undefined): boolean => c !== undefined && /[A-Za-z0-9_]/.test(c);

export function lex(src: string): Token[] {
  const toks: Token[] = [];
  let i = 0,
    line = 1,
    lineStart = 0;

  const fail = (message: string, at: number, code: string, suggestions?: string[]): never => {
    throw new DcError({
      severity: 'error',
      phase: 'lex',
      code,
      message,
      range: { start: at, end: at + 1, line, col: at - lineStart + 1 },
      ...(suggestions ? { suggestions } : {}),
    });
  };
  const push = (type: TokType, value: string, start: number, num?: number): void => {
    const t: Token = { type, value, pos: start, end: i, line, col: start - lineStart + 1 };
    if (num !== undefined) t.num = num;
    toks.push(t);
  };

  while (i < src.length) {
    const c = src[i]!;
    if (c === '\n' || c === ';') {
      i++;
      push('nl', '\n', i - 1);
      if (c === '\n') {
        line++;
        lineStart = i;
      }
      continue;
    }
    if (c === ' ' || c === '\t' || c === '\r') {
      i++;
      continue;
    }
    if (c === '/' && src[i + 1] === '/') {
      while (i < src.length && src[i] !== '\n') i++;
      continue;
    }

    if (isDigit(c) || (c === '.' && isDigit(src[i + 1]))) {
      const start = i;
      while (isDigit(src[i]) || src[i] === '_') i++;
      if (src[i] === '.' && isDigit(src[i + 1])) {
        i++;
        while (isDigit(src[i]) || src[i] === '_') i++;
      }
      if (
        (src[i] === 'e' || src[i] === 'E') &&
        (isDigit(src[i + 1]) || ((src[i + 1] === '+' || src[i + 1] === '-') && isDigit(src[i + 2])))
      ) {
        i += 2;
        while (isDigit(src[i])) i++;
      }
      let n = Number(src.slice(start, i).replace(/_/g, ''));
      // Percent literal (design-issues Q2): '%' glued to a number, not followed by an operand.
      if (src[i] === '%') {
        let j = i + 1;
        while (src[j] === ' ' || src[j] === '\t') j++;
        const nx = src[j];
        if (nx === undefined || !/[A-Za-z0-9_("'.]/.test(nx)) {
          i++;
          n = n / 100;
        }
      }
      push('num', src.slice(start, i), start, n);
      continue;
    }

    if (c === '"' || c === "'") {
      const start = i++;
      let out = '';
      for (;;) {
        const ch = src[i];
        if (ch === undefined || ch === '\n') return fail('Unterminated string', start, 'DC1004-unterminated-string');
        if (ch === c) {
          i++;
          break;
        }
        if (ch === '\\') {
          const e = src[i + 1];
          out += e === 'n' ? '\n' : e === 't' ? '\t' : (e ?? '');
          i += 2;
        } else {
          out += ch;
          i++;
        }
      }
      push('str', out, start);
      continue;
    }

    if (isIdStart(c)) {
      const start = i;
      while (isIdPart(src[i])) i++;
      const word = src.slice(start, i);
      if (FORBIDDEN_NAMES.has(word)) fail(`"${word}" is not allowed`, start, 'DC1001-forbidden-name');
      if (RESERVED.has(word)) fail(`"${word}" is not part of the formula language`, start, 'DC1002-reserved-word');
      push('ident', word, start);
      continue;
    }

    const three = src.slice(i, i + 3);
    if (three === '===' || three === '!==') {
      fail(`"${three}" is not needed: equality is always strict`, i, 'DC1003-strict-eq', [
        three === '===' ? '==' : '!=',
      ]);
    }
    const two = src.slice(i, i + 2);
    if (two === '<<' || two === '>>') fail('Bitwise operators are not supported', i, 'DC1005-bitwise');
    if (OPS2.includes(two)) {
      const s = i;
      i += 2;
      push('op', two, s);
      continue;
    }
    if (c === '&' || c === '|' || c === '~') {
      fail('Bitwise operators are not supported', i, 'DC1005-bitwise', c === '&' ? ['&&'] : c === '|' ? ['||'] : []);
    }
    if (OPS1.includes(c)) {
      const s = i++;
      push('op', c, s);
      continue;
    }
    fail(`Unexpected character "${c}"`, i, 'DC1006-unexpected-char');
  }
  push('eof', '', i);
  return toks;
}
