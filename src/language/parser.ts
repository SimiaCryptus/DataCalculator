import { DcError } from '../core/types';
import { lex, type Token } from './lexer';

export interface CallExpr {
  t: 'call';
  callee: Expr;
  args: Expr[];
  named: Record<string, Expr>;
}

export type Expr =
  | { t: 'num'; v: number; text: string }
  | { t: 'str'; v: string }
  | { t: 'bool'; v: boolean }
  | { t: 'null' }
  | { t: 'id'; name: string; pos: number }
  | { t: 'this' }
  | { t: 'it' }
  | { t: 'un'; op: '-' | '!'; e: Expr }
  | { t: 'bin'; op: string; l: Expr; r: Expr }
  | { t: 'cond'; c: Expr; a: Expr; b: Expr }
  | { t: 'mem'; o: Expr; name: string; opt: boolean }
  | { t: 'filter'; o: Expr; pred: Expr }
  | CallExpr
  | { t: 'lambda'; param: string; body: Expr }
  | { t: 'arr'; items: Expr[] }
  | { t: 'obj'; entries: [string, Expr][] };

/** Binary precedence and right-associativity. The ternary has precedence 1. */
export const BIN: Record<string, [number, boolean]> = {
  '??': [2, false],
  '||': [3, false],
  '&&': [4, false],
  '==': [5, false],
  '!=': [5, false],
  '<': [6, false],
  '<=': [6, false],
  '>': [6, false],
  '>=': [6, false],
  '+': [7, false],
  '-': [7, false],
  '*': [8, false],
  '/': [8, false],
  '%': [8, false],
  '**': [10, true],
};

/** `Math.x` spellings accepted as aliases (§7.7). Not access to a global. */
export const MATH_ALIASES = new Set(['round', 'abs', 'min', 'max', 'pow']);

export function parseErr(message: string, t: Token, code = 'DC1101-syntax', suggestions?: string[]): DcError {
  return new DcError({
    severity: 'error',
    phase: 'parse',
    code,
    message,
    range: { start: t.pos, end: t.end, line: t.line, col: t.col },
    ...(suggestions ? { suggestions } : {}),
  });
}

export class ExprParser {
  i = 0;
  depth = 0;
  constructor(readonly toks: Token[]) {}

  cur(): Token {
    if (this.depth > 0) while (this.toks[this.i]!.type === 'nl') this.i++;
    return this.toks[this.i]!;
  }
  next(): Token {
    const t = this.cur();
    this.i++;
    return t;
  }
  skipNl(): void {
    while (this.toks[this.i]!.type === 'nl') this.i++;
  }
  isOp(v: string): boolean {
    const t = this.cur();
    return t.type === 'op' && t.value === v;
  }
  expect(v: string): Token {
    const t = this.cur();
    if (!(t.type === 'op' && t.value === v)) throw parseErr(`Expected "${v}" but found "${t.value || t.type}"`, t);
    this.i++;
    return t;
  }

  parse(): Expr {
    return this.expr(0);
  }

  expr(min: number): Expr {
    let left = this.prefix();
    for (;;) {
      const t = this.cur();
      if (t.type !== 'op') break;
      let op = t.value;
      if (op === '^') op = '**';
      else if (op === '<>') op = '!=';
      if (op === '?') {
        if (min > 1) break;
        this.i++;
        this.depth++;
        const a = this.expr(0);
        this.expect(':');
        this.depth--;
        this.skipNl();
        const b = this.expr(1);
        left = { t: 'cond', c: left, a, b };
        continue;
      }
      const info = BIN[op];
      if (!info) break;
      const [p, right] = info;
      if (p < min) break;
      this.i++;
      this.skipNl();
      const r = this.expr(right ? p : p + 1);
      left = { t: 'bin', op, l: left, r };
    }
    return left;
  }

  private prefix(): Expr {
    const t = this.cur();
    if (t.type === 'op' && (t.value === '-' || t.value === '!' || t.value === '+')) {
      this.i++;
      const e = this.expr(9);
      return t.value === '+' ? e : { t: 'un', op: t.value, e };
    }
    return this.postfix(this.primary());
  }

  private primary(): Expr {
    const t = this.next();
    if (t.type === 'num') return { t: 'num', v: t.num!, text: t.value };
    if (t.type === 'str') return { t: 'str', v: t.value };
    if (t.type === 'ident') {
      switch (t.value) {
        case 'true':
          return { t: 'bool', v: true };
        case 'false':
          return { t: 'bool', v: false };
        case 'null':
          return { t: 'null' };
        case 'this':
          return { t: 'this' };
        case 'it':
          return { t: 'it' };
        case 'Math': {
          const dot = this.cur();
          if (dot.type === 'op' && dot.value === '.') {
            this.i++;
            const name = this.next();
            if (name.type === 'ident' && MATH_ALIASES.has(name.value))
              return { t: 'id', name: name.value, pos: name.pos };
            throw parseErr(`Math.${name.value} is not available`, name, 'DC1102-math');
          }
          throw parseErr('"Math" is not available; call functions such as round() directly', t, 'DC1102-math');
        }
      }
      const nx = this.toks[this.i]!;
      if (nx.type === 'op' && nx.value === '=>') {
        this.i++;
        this.skipNl();
        return { t: 'lambda', param: t.value, body: this.expr(0) };
      }
      return { t: 'id', name: t.value, pos: t.pos };
    }
    if (t.type === 'op' && t.value === '(') {
      this.depth++;
      const e = this.expr(0);
      this.expect(')');
      this.depth--;
      return e;
    }
    if (t.type === 'op' && t.value === '[') {
      this.depth++;
      const items: Expr[] = [];
      while (!this.isOp(']')) {
        items.push(this.expr(0));
        if (this.isOp(',')) this.i++;
        else break;
      }
      this.expect(']');
      this.depth--;
      return { t: 'arr', items };
    }
    if (t.type === 'op' && t.value === '{') {
      this.depth++;
      const entries: [string, Expr][] = [];
      while (!this.isOp('}')) {
        const k = this.next();
        if (k.type !== 'ident' && k.type !== 'str') throw parseErr('Expected a property name', k);
        this.expect(':');
        entries.push([k.value, this.expr(0)]);
        if (this.isOp(',')) this.i++;
        else break;
      }
      this.expect('}');
      this.depth--;
      return { t: 'obj', entries };
    }
    throw parseErr(t.type === 'eof' ? 'Unexpected end of input' : `Unexpected "${t.value || t.type}"`, t);
  }

  private postfix(e: Expr): Expr {
    for (;;) {
      const t = this.cur();
      if (t.type !== 'op') return e;
      if (t.value === '.' || t.value === '?.') {
        this.i++;
        const n = this.next();
        if (n.type !== 'ident') throw parseErr('Expected a name after "."', n);
        let name = n.value;
        const after = this.cur();
        if (name === 'filter' && after.type === 'op' && after.value === '(') name = 'where';
        e = { t: 'mem', o: e, name, opt: t.value === '?.' };
      } else if (t.value === '[') {
        this.i++;
        this.depth++;
        const pred = this.expr(0);
        this.expect(']');
        this.depth--;
        e = { t: 'filter', o: e, pred };
      } else if (t.value === '(') {
        this.i++;
        this.depth++;
        const args: Expr[] = [];
        const named: Record<string, Expr> = Object.create(null) as Record<string, Expr>;
        while (!this.isOp(')')) {
          const a = this.cur();
          const nx = this.toks[this.i + 1]!;
          if (a.type === 'ident' && nx.type === 'op' && nx.value === ':') {
            this.i += 2;
            named[a.value] = this.expr(0);
          } else {
            args.push(this.expr(0));
          }
          if (this.isOp(',')) this.i++;
          else break;
        }
        this.expect(')');
        this.depth--;
        e = { t: 'call', callee: e, args, named };
      } else {
        return e;
      }
    }
  }
}

export function parseExpr(src: string): Expr {
  const p = new ExprParser(lex(src));
  const e = p.parse();
  p.skipNl();
  const t = p.cur();
  if (t.type !== 'eof') throw parseErr(`Unexpected "${t.value}"`, t);
  return e;
}
