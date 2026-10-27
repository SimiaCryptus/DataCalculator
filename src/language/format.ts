import { CANONICAL } from '../stdlib';
import { BIN, type Expr } from './parser';

function prec(e: Expr): number {
  switch (e.t) {
    case 'bin':
      return BIN[e.op]![0];
    case 'cond':
      return 1;
    case 'lambda':
      return 0;
    case 'un':
      return 9;
    default:
      return 11;
  }
}
/** A string literal the lexer reads back exactly (it understands \\, \", \n and \t). */
export function quote(s: string): string {
  return `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n').replace(/\t/g, '\\t')}"`;
}

/** Canonical spelling: aliases rewritten, minimal parentheses (§7.7, §11.1). */
export function formatExpr(e: Expr): string {
  const wrap = (x: Expr, min: number): string => (prec(x) < min ? `(${formatExpr(x)})` : formatExpr(x));
  switch (e.t) {
    case 'num':
      return e.text;
    case 'str':
      return quote(e.v);
    case 'bool':
      return String(e.v);
    case 'null':
      return 'null';
    case 'id':
      return e.name;
    case 'this':
      return 'this';
    case 'it':
      return 'it';
    case 'un':
      return `${e.op}${wrap(e.e, 9)}`;
    case 'bin': {
      const [p, right] = BIN[e.op]!;
      return `${wrap(e.l, right ? p + 1 : p)} ${e.op} ${wrap(e.r, right ? p : p + 1)}`;
    }
    case 'cond':
      return `${wrap(e.c, 2)} ? ${formatExpr(e.a)} : ${wrap(e.b, 1)}`;
    case 'mem':
      return `${wrap(e.o, 11)}${e.opt ? '?.' : '.'}${e.name}`;
    case 'filter':
      return `${wrap(e.o, 11)}[${formatExpr(e.pred)}]`;
    case 'call': {
      const callee =
        e.callee.t === 'id' ? (CANONICAL[e.callee.name.toUpperCase()] ?? e.callee.name) : wrap(e.callee, 11);
      const parts = [...e.args.map(formatExpr), ...Object.entries(e.named).map(([k, v]) => `${k}: ${formatExpr(v)}`)];
      return `${callee}(${parts.join(', ')})`;
    }
    case 'lambda':
      return `${e.param} => ${formatExpr(e.body)}`;
    case 'arr':
      return `[${e.items.map(formatExpr).join(', ')}]`;
    case 'obj':
      return e.entries.length === 0 ? '{}' : `{ ${e.entries.map(([k, v]) => `${k}: ${formatExpr(v)}`).join(', ')} }`;
  }
}
