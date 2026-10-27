import { DcError } from '../core/types';
import { lex, type Token } from '../language/lexer';

/** The fixed, closed view vocabulary (§9.5). Deliberately not a layout language. */
export type ViewDecl =
  | { kind: 'form'; inputs: string[]; outputs: string[] }
  | { kind: 'table'; sheet: string; columns: string[] }
  | { kind: 'value'; path: string };

/**
 * view form(a, b) -> x, y
 * view table(Sheet: col, ref.col)
 * view value(name)
 */
export function parseViewDecl(src: string): ViewDecl {
  const toks = lex(src).filter((t) => t.type !== 'nl');
  let i = 0;
  const fail = (m: string, t: Token): never => {
    throw new DcError({
      severity: 'error',
      phase: 'parse',
      code: 'DC5001-view',
      message: `${m} in "${src}"`,
      range: { start: t.pos, end: t.end, line: t.line, col: t.col },
    });
  };
  const peek = (): Token => toks[i]!;
  const isOp = (v: string): boolean => peek().type === 'op' && peek().value === v;
  const expect = (v: string): void => {
    if (!isOp(v)) fail(`Expected "${v}"`, peek());
    i++;
  };
  const ident = (): string => {
    const t = peek();
    if (t.type !== 'ident') fail('Expected a name', t);
    i++;
    return t.value;
  };
  const path = (): string => {
    let p = ident();
    while (isOp('.')) {
      i++;
      p += `.${ident()}`;
    }
    return p;
  };
  const list = (): string[] => {
    const out: string[] = [];
    if (isOp(')') || peek().type === 'eof') return out;
    for (;;) {
      out.push(path());
      if (isOp(',')) {
        i++;
        continue;
      }
      return out;
    }
  };

  if (ident() !== 'view') fail('Expected "view"', toks[0]!);
  const kindTok = peek();
  const kind = ident();
  expect('(');
  let decl: ViewDecl;
  switch (kind) {
    case 'form': {
      const inputs = list();
      expect(')');
      let outputs: string[] = [];
      if (isOp('-')) {
        i++;
        expect('>');
        if (isOp('(')) {
          i++;
          outputs = list();
          expect(')');
        } else outputs = list();
      }
      decl = { kind: 'form', inputs, outputs };
      break;
    }
    case 'table': {
      const sheet = ident();
      let columns: string[] = [];
      if (isOp(':')) {
        i++;
        columns = list();
      }
      expect(')');
      decl = { kind: 'table', sheet, columns };
      break;
    }
    case 'value': {
      const p = path();
      expect(')');
      decl = { kind: 'value', path: p };
      break;
    }
    default:
      return fail(`Unknown view kind "${kind}" (expected form, table or value)`, kindTok);
  }
  if (peek().type !== 'eof') fail(`Unexpected "${peek().value}"`, peek());
  return decl;
}
