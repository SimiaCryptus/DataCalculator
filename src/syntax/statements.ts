import { DcError, type Diagnostic } from '../core/types';
import { lex, type Token } from '../language/lexer';
import { ExprParser, parseErr, type Expr } from '../language/parser';

export type Opts = Record<string, Expr | true>;

export interface ParamDecl {
  k: 'param';
  name: string;
  input: boolean;
  type?: string;
  expr: Expr;
  src: string;
  opts: Opts;
}
export interface ColumnDecl {
  name: string;
  key: boolean;
  stored: boolean;
  type?: string;
  expr?: Expr;
  src?: string;
  opts: Opts;
}
export interface SheetDecl {
  k: 'sheet';
  name: string;
  orderedBy?: string;
  columns: ColumnDecl[];
}
export interface ConstraintDecl {
  k: 'constraint';
  expr: Expr;
  src: string;
}
export interface RawDecl {
  k: 'view' | 'goal' | 'variable';
  src: string;
}
export type Decl = ParamDecl | SheetDecl | ConstraintDecl | RawDecl;

const isLiteral = (e: Expr): boolean =>
  e.t === 'num' ||
  e.t === 'str' ||
  e.t === 'bool' ||
  e.t === 'null' ||
  (e.t === 'un' && e.op === '-' && e.e.t === 'num');

class StmtParser {
  readonly p: ExprParser;
  constructor(
    readonly src: string,
    toks: Token[],
  ) {
    this.p = new ExprParser(toks);
  }

  get t(): Token {
    return this.p.toks[this.p.i]!;
  }
  get lastEnd(): number {
    return this.p.toks[this.p.i - 1]?.end ?? 0;
  }
  isOpAt(o: number, v: string): boolean {
    const t = this.p.toks[this.p.i + o];
    return t?.type === 'op' && t.value === v;
  }

  ident(): string {
    const t = this.p.next();
    if (t.type !== 'ident') throw parseErr(`Expected a name but found "${t.value || t.type}"`, t);
    return t.value;
  }

  endLine(): void {
    const t = this.t;
    if (t.type === 'nl') {
      this.p.i++;
      return;
    }
    if (t.type === 'eof' || (t.type === 'op' && t.value === '}')) return;
    throw parseErr(`Unexpected "${t.value}"; expected end of line`, t);
  }

  skipLine(): void {
    this.p.depth = 0;
    while (this.t.type !== 'nl' && this.t.type !== 'eof') this.p.i++;
  }

  rawLine(): string {
    const start = this.t.pos;
    while (this.t.type !== 'nl' && this.t.type !== 'eof') this.p.i++;
    return this.src.slice(start, this.lastEnd).trim();
  }

  readType(): string {
    const start = this.t.pos;
    let d = 0;
    for (;;) {
      const t = this.t;
      if (t.type === 'eof' || t.type === 'nl') break;
      if (t.type === 'op') {
        if (d === 0 && (t.value === '=' || t.value === '{' || t.value === '}')) break;
        if (t.value === '(') d++;
        if (t.value === ')') d--;
      }
      this.p.i++;
    }
    const type = this.src.slice(start, this.lastEnd).trim();
    if (!type) throw parseErr('Expected a type', this.t);
    return type;
  }

  opts(): Opts {
    const o: Opts = Object.create(null) as Opts;
    if (!(this.t.type === 'op' && this.t.value === '{')) return o;
    this.p.i++;
    this.p.depth++;
    while (!this.p.isOp('}')) {
      const key = this.ident();
      if (this.p.isOp(':')) {
        this.p.i++;
        o[key] = this.p.expr(0);
      } else o[key] = true;
      if (this.p.isOp(',')) this.p.i++;
      else break;
    }
    this.p.expect('}');
    this.p.depth--;
    return o;
  }

  expression(): { expr: Expr; src: string } {
    const start = this.t.pos;
    const expr = this.p.expr(0);
    return { expr, src: this.src.slice(start, this.lastEnd).trim() };
  }

  isKeyword(): boolean {
    return this.p.toks[this.p.i + 1]?.type === 'ident' && !this.isOpAt(1, ':') && !this.isOpAt(1, '=');
  }

  statement(): Decl {
    const t = this.t;
    if (t.type !== 'ident') throw parseErr(`Unexpected "${t.value}"`, t);
    if (this.isKeyword()) {
      switch (t.value) {
        case 'input':
          this.p.i++;
          return this.param(true);
        case 'sheet':
          return this.sheet();
        case 'constraint': {
          this.p.i++;
          const { expr, src } = this.expression();
          this.endLine();
          return { k: 'constraint', expr, src };
        }
        case 'view':
        case 'goal':
        case 'variable': {
          const src = this.rawLine();
          this.endLine();
          return { k: t.value, src };
        }
      }
    }
    return this.param(false);
  }

  param(input: boolean): ParamDecl {
    const name = this.ident();
    let type: string | undefined;
    if (this.p.isOp(':')) {
      this.p.i++;
      type = this.readType();
    }
    this.p.expect('=');
    const { expr, src } = this.expression();
    const opts = this.opts();
    this.endLine();
    return { k: 'param', name, input, ...(type ? { type } : {}), expr, src, opts };
  }

  sheet(): SheetDecl {
    this.p.i++;
    const name = this.ident();
    let orderedBy: string | undefined;
    if (this.t.type === 'ident' && this.t.value === 'ordered') {
      this.p.i++;
      if (this.ident() !== 'by') throw parseErr('Expected "by"', this.t);
      orderedBy = this.ident();
    }
    this.p.skipNl();
    this.p.expect('{');
    const columns: ColumnDecl[] = [];
    const errors: DcError[] = [];
    for (;;) {
      this.p.skipNl();
      if (this.p.isOp('}')) {
        this.p.i++;
        break;
      }
      if (this.t.type === 'eof') throw parseErr(`Missing "}" for sheet ${name}`, this.t);
      try {
        columns.push(this.member());
      } catch (e) {
        if (!(e instanceof DcError)) throw e;
        errors.push(e);
        this.skipLine();
      }
    }
    this.endLine();
    const decl: SheetDecl = { k: 'sheet', name, ...(orderedBy ? { orderedBy } : {}), columns };
    if (errors.length) throw Object.assign(errors[0]!, { partial: decl, rest: errors.slice(1) });
    return decl;
  }

  member(): ColumnDecl {
    let key = false;
    if (this.t.type === 'ident' && this.t.value === 'key' && this.isKeyword()) {
      key = true;
      this.p.i++;
    }
    const name = this.ident();
    let type: string | undefined;
    if (this.p.isOp(':')) {
      this.p.i++;
      type = this.readType();
    }
    let expr: Expr | undefined, src: string | undefined;
    if (this.p.isOp('=')) {
      this.p.i++;
      ({ expr, src } = this.expression());
    }
    const opts = this.opts();
    this.endLine();
    // design-issues: `name: type = literal` is a stored column with a default (§5.4 Customers.discount);
    // `name: type = formula` is a computed column with a result annotation (§5.3).
    const stored = expr === undefined || (type !== undefined && isLiteral(expr));
    return { name, key, stored, ...(type ? { type } : {}), ...(expr ? { expr } : {}), ...(src ? { src } : {}), opts };
  }
}

export function parseSource(src: string): { decls: Decl[]; diagnostics: Diagnostic[] } {
  const diagnostics: Diagnostic[] = [];
  const decls: Decl[] = [];
  let toks: Token[];
  try {
    toks = lex(src);
  } catch (e) {
    if (e instanceof DcError) return { decls, diagnostics: [e.diagnostic] };
    throw e;
  }
  const sp = new StmtParser(src, toks);
  for (;;) {
    sp.p.skipNl();
    if (sp.t.type === 'eof') break;
    try {
      decls.push(sp.statement());
    } catch (e) {
      if (!(e instanceof DcError)) throw e;
      diagnostics.push(e.diagnostic);
      const x = e as DcError & { partial?: SheetDecl; rest?: DcError[] };
      if (x.partial) {
        decls.push(x.partial);
        for (const r of x.rest ?? []) diagnostics.push(r.diagnostic);
      } else sp.skipLine();
    }
  }
  return { decls, diagnostics };
}
