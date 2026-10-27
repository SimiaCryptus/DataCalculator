import { isError, isRef, type Value } from '../core/types';
import { formatExpr, quote } from '../language/format';
import type { Decl, Opts } from './statements';

/** A value as a source literal that `coerce` turns back into the same value (InvalidInput keeps its raw text). */
export function valueLiteral(v: Value): string {
  if (v === null) return 'null';
  if (typeof v === 'boolean') return String(v);
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : 'null';
  if (typeof v === 'string') return quote(v);
  if (isError(v)) return v.raw !== undefined ? quote(v.raw) : 'null';
  if (isRef(v)) return quote(v.id);
  return 'null';
}

export function printOpts(o: Opts): string {
  const parts = Object.entries(o).map(([k, v]) => (v === true ? k : `${k}: ${formatExpr(v)}`));
  return parts.length ? ` { ${parts.join(', ')} }` : '';
}

/** Canonical text syntax (§11.1). `inputValue` lets the workbook substitute current input values. */
export function printSource(decls: readonly Decl[], inputValue?: (name: string) => string | undefined): string {
  const blocks: { sheet: boolean; text: string }[] = [];
  for (const d of decls) {
    switch (d.k) {
      case 'param': {
        const rhs = (d.input ? inputValue?.(d.name) : undefined) ?? formatExpr(d.expr);
        blocks.push({
          sheet: false,
          text: `${d.input ? 'input ' : ''}${d.name}${d.type ? `: ${d.type}` : ''} = ${rhs}${printOpts(d.opts)}`,
        });
        break;
      }
      case 'sheet': {
        const lines = d.columns.map(
          (c) =>
            `  ${c.key ? 'key ' : ''}${c.name}${c.type ? `: ${c.type}` : ''}${c.expr ? ` = ${formatExpr(c.expr)}` : ''}${printOpts(c.opts)}`,
        );
        blocks.push({
          sheet: true,
          text: `sheet ${d.name}${d.orderedBy ? ` ordered by ${d.orderedBy}` : ''} {\n${lines.join('\n')}${lines.length ? '\n' : ''}}`,
        });
        break;
      }
      case 'constraint':
        blocks.push({ sheet: false, text: `constraint ${formatExpr(d.expr)}` });
        break;
      default:
        blocks.push({ sheet: false, text: d.src });
    }
  }
  let out = '';
  blocks.forEach((b, i) => {
    if (i > 0) out += b.sheet || blocks[i - 1]!.sheet ? '\n\n' : '\n';
    out += b.text;
  });
  return out ? `${out}\n` : '';
}
