// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { mountDocument } from '../src';

describe('examples/embed.html multi-instance embedding smoke test', () => {
  it('mounts both declarative forms independently without cross-instance leakage', () => {
    const html = readFileSync(path.resolve(import.meta.dirname, '../examples/embed.html'), 'utf8');
    document.documentElement.innerHTML = html;

    const mounted = mountDocument(document);
    expect(mounted.length).toBe(2);

    const [tip, saas] = mounted;
    expect(tip).toBeDefined();
    expect(saas).toBeDefined();

    // Verify initial evaluated values
    expect(tip!.workbook.get('total')).toBeCloseTo(99.12, 2);
    expect(tip!.workbook.get('perPerson')).toBeCloseTo(33.04, 2);
    expect(saas!.workbook.get('mrr')).toBe(725);

    // Mutate tip instance and verify saas instance is untouched
    tip!.workbook.set('people', 4);
    expect(tip!.workbook.get('perPerson')).toBeCloseTo(24.78, 2);
    expect(saas!.workbook.get('mrr')).toBe(725);

    // Zero error diagnostics across both mounted workbooks
    for (const m of mounted) {
      const errors = m.workbook.diagnostics.filter((d) => d.severity === 'error');
      expect(errors).toEqual([]);
      m.destroy();
    }
  });
});
