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
        const rhs = (d.input ? inputValue?.(d.name) : undefined) ?? (d.expr ? formatExpr(d.expr) : undefined);
        const prefix = d.variable ? 'variable ' : d.input ? 'input ' : '';
        const disc = d.discrete?.length ? ` in { ${d.discrete.map(formatExpr).join(', ')} }` : '';
        blocks.push({
          sheet: false,
          text: `${prefix}${d.name}${d.type ? `: ${d.type}` : ''}${rhs !== undefined ? ` = ${rhs}` : ''}${disc}${printOpts(d.opts)}`,
        });
        break;
      }
      case 'sheet': {
        const lines = d.columns.map((c) => {
          const prefix = c.key ? 'key ' : c.variable ? 'variable ' : '';
          const disc = c.discrete?.length ? ` in { ${c.discrete.map(formatExpr).join(', ')} }` : '';
          return `  ${prefix}${c.name}${c.type ? `: ${c.type}` : ''}${c.expr ? ` = ${formatExpr(c.expr)}` : ''}${disc}${printOpts(c.opts)}`;
        });
        for (const sc of d.constraints ?? []) {
          lines.push(`  constraint ${formatExpr(sc.expr)}`);
        }
        blocks.push({
          sheet: true,
          text: `sheet ${d.name}${d.orderedBy ? ` ordered by ${d.orderedBy}` : ''} {\n${lines.join('\n')}${lines.length ? '\n' : ''}}`,
        });
        break;
      }
      case 'constraint':
        blocks.push({ sheet: false, text: `constraint ${formatExpr(d.expr)}` });
        break;
      case 'goal': {
        let text: string;
        if (d.kind === 'satisfy') text = 'goal satisfy';
        else if (d.kind === 'target') text = `goal target(${formatExpr(d.expr!)}, ${formatExpr(d.target!)})`;
        else text = `goal ${d.kind}(${formatExpr(d.expr!)})`;
        blocks.push({ sheet: false, text });
        break;
      }
      case 'view':
        blocks.push({ sheet: false, text: d.src });
        break;
    }
  }
  let out = '';
  blocks.forEach((b, i) => {
    if (i > 0) out += b.sheet || blocks[i - 1]!.sheet ? '\n\n' : '\n';
    out += b.text;
  });
  return out ? `${out}\n` : '';
}
