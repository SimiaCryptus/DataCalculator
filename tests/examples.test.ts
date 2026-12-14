import { describe, expect, it } from 'vitest';
import { EXAMPLES, FEATURES, PERSONAS, type FeatureId, type PersonaId } from '../harness/examples';
import { isError, load } from '../src';

describe('Workbench example library (5 personas × 9 features + foundations)', () => {
  it('has unique IDs and covers every persona × feature cell (45 examples)', () => {
    const ids = EXAMPLES.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);

    const personas = Object.keys(PERSONAS) as PersonaId[];
    const features = Object.keys(FEATURES) as FeatureId[];
    expect(personas).toHaveLength(5);
    expect(features).toHaveLength(9);

    for (const feature of features) {
      for (const persona of personas) {
        const matches = EXAMPLES.filter((e) => e.feature === feature && e.persona === persona);
        expect(matches.length, `Missing example for ${feature} × ${persona}`).toBeGreaterThanOrEqual(1);
      }
    }
  });

  for (const ex of EXAMPLES) {
    if (ex.id === 'errors') continue; // Deliberate error showcase

    it(`loads, checks, watches, and solves "${ex.id}"`, () => {
      const parsedRows = ex.rows.trim()
        ? (JSON.parse(ex.rows) as Record<string, Record<string, unknown>[]>)
        : undefined;
      const wb = load(ex.source, parsedRows ? { rows: parsedRows } : {});

      const errDiags = wb.diagnostics.filter((d) => d.severity === 'error');
      expect(errDiags, `Diagnostics for ${ex.id}`).toEqual([]);

      // Verify initial checks
      for (const line of ex.checks.split('\n')) {
        const expr = line.trim();
        if (!expr || expr.startsWith('//')) continue;
        expect(wb.evaluate(expr), `Check "${expr}" in ${ex.id}`).toBe(true);
      }

      // Verify watches evaluate without error
      for (const w of ex.watches) {
        const val = wb.evaluate(w);
        expect(isError(val), `Watch "${w}" in ${ex.id} returned error`).toBe(false);
      }

      // Verify solver examples classify as expected and solve cleanly
      if (ex.expectedProblemClass) {
        const res = wb.solve();
        expect(res.problemClass, `ProblemClass for ${ex.id}`).toBe(ex.expectedProblemClass);
        expect(['optimal', 'feasible']).toContain(res.status);
        expect(
          res.constraints.every((c) => c.ok),
          `Constraints after solve for ${ex.id}`,
        ).toBe(true);
      }

      wb.dispose();
    });
  }
});
