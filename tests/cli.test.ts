import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildSystemPrompt, CLI_VERSION, encodeShareUrl, runCli, type CliIo } from '../src/node/cli';

const MORTGAGE = `input principal: money(USD) = 300000 { min: 0 }
input annualRate: percent = 6.5% { min: 0, max: 30% }
input years: integer = 30 { min: 1, max: 50 }

monthlyRate = annualRate / 12
n = years * 12
payment = PMT(monthlyRate, n, -principal)

constraint payment > 0
`;

const RELATIONAL = `input taxRate: percent = 8%

sheet Products {
  key id: string
  name: string { required }
  price: money(USD) { min: 0 }
}

sheet Orders {
  product: ref Products
  qty: integer = 1 { min: 1 }
  lineTotal = qty * product.price
}

subtotal = SUM(Orders.lineTotal)
total = subtotal * (1 + taxRate)
constraint total >= subtotal
`;

const RELATIONAL_ROWS = JSON.stringify({
  Products: [
    { id: 'p1', name: 'Widget', price: 25 },
    { id: 'p2', name: 'Gadget', price: 40 },
  ],
  Orders: [
    { product: 'p1', qty: 2 },
    { product: 'p2', qty: 1 },
  ],
});

function makeMemIo(
  files: Record<string, string>,
  stdin = '',
): {
  io: CliIo;
  stdout: () => string;
  stderr: () => string;
  written: Record<string, string>;
} {
  let out = '';
  let errOut = '';
  const written: Record<string, string> = {};
  const io: CliIo = {
    readFile(p) {
      if (p in written) return written[p]!;
      if (p in files) return files[p]!;
      throw new Error(`ENOENT: ${p}`);
    },
    writeFile(p, content) {
      written[p] = content;
    },
    readStdin: () => stdin,
    stdout: (t) => {
      out += t;
    },
    stderr: (t) => {
      errOut += t;
    },
  };
  return { io, stdout: () => out, stderr: () => errOut, written };
}

describe('datacalc CLI (in-process)', () => {
  it('prints help and version', () => {
    const h = makeMemIo({});
    expect(runCli(['--help'], h.io)).toBe(0);
    expect(h.stdout()).toContain('Usage:');
    expect(h.stdout()).toContain('check <file|->');

    const v = makeMemIo({});
    expect(runCli(['--version'], v.io)).toBe(0);
    expect(v.stdout().trim()).toBe(CLI_VERSION);
  });

  it('emits registry-generated system prompt', () => {
    const p = makeMemIo({});
    expect(runCli(['prompt'], p.io)).toBe(0);
    expect(p.stdout()).toBe(buildSystemPrompt());
    expect(p.stdout()).toContain('PMT');
    expect(p.stdout()).toContain('LOOKUP');
  });

  it('checks valid workbooks with rows, checks, and inline assertions', () => {
    const mem = makeMemIo({
      'model.datacalc': RELATIONAL,
      'rows.json': RELATIONAL_ROWS,
      'checks.txt': '// verify totals\nsubtotal == 90\nROUND(total, 2) == 97.2\n',
    });
    const code = runCli(
      ['check', 'model.datacalc', '--rows', 'rows.json', '--checks', 'checks.txt', '--assert', 'total > 90', '--json'],
      mem.io,
    );
    expect(code).toBe(0);
    const report = JSON.parse(mem.stdout()) as {
      ok: boolean;
      summary: {
        errors: number;
        runtimeErrors: number;
        constraints: { passed: number };
        assertions: { passed: number };
      };
    };
    expect(report.ok).toBe(true);
    expect(report.summary.errors).toBe(0);
    expect(report.summary.runtimeErrors).toBe(0);
    expect(report.summary.constraints.passed).toBe(1);
    expect(report.summary.assertions.passed).toBe(3);
  });

  it('fails check on syntax error, runtime error, failed constraint, or failed assertion', () => {
    // Runtime DivideByZero
    const div0 = makeMemIo({ 'bad.datacalc': 'x = 1 / 0\n' });
    expect(runCli(['check', 'bad.datacalc', '--json'], div0.io)).toBe(1);
    const div0Json = JSON.parse(div0.stdout()) as { ok: boolean; runtimeErrors: { code: string }[] };
    expect(div0Json.ok).toBe(false);
    expect(div0Json.runtimeErrors[0]?.code).toBe('DivideByZero');

    // --allow-errors permits runtime errors if no diagnostics/constraints failed
    const div0Allow = makeMemIo({ 'bad.datacalc': 'x = 1 / 0\n' });
    expect(runCli(['check', 'bad.datacalc', '--allow-errors'], div0Allow.io)).toBe(0);

    // Failed assertion
    const failAssert = makeMemIo({ 'm.datacalc': MORTGAGE });
    expect(runCli(['check', 'm.datacalc', '--assert', 'payment < 0'], failAssert.io)).toBe(1);
    expect(failAssert.stdout()).toContain('[check FAIL]');
  });

  it('evaluates expressions with --set overrides, --raw, --at, and stdin (-)', () => {
    const ev = makeMemIo({ 'm.datacalc': MORTGAGE });
    const code = runCli(
      ['eval', 'm.datacalc', 'ROUND(payment, 2)', '--set', 'principal=400000', '--set', 'annualRate=6%', '--raw'],
      ev.io,
    );
    expect(code).toBe(0);
    expect(Number(ev.stdout().trim())).toBeCloseTo(2398.2, 2);

    // Row-scoped evaluation with --at and stdin
    const scoped = makeMemIo({ 'rows.json': RELATIONAL_ROWS }, RELATIONAL);
    const c2 = runCli(['eval', '-', 'lineTotal', '--rows', 'rows.json', '--at', 'Orders[#1]', '--raw'], scoped.io);
    expect(c2).toBe(0);
    expect(scoped.stdout().trim()).toBe('50');
  });

  it('inspects full workbook and individual sections', () => {
    const mem = makeMemIo({ 'm.datacalc': MORTGAGE });
    expect(runCli(['inspect', 'm.datacalc', '--only', 'order'], mem.io)).toBe(0);
    const order = JSON.parse(mem.stdout()) as string[];
    expect(order).toContain('payment');

    const bad = makeMemIo({ 'm.datacalc': MORTGAGE });
    expect(runCli(['inspect', 'm.datacalc', '--only', 'bogus'], bad.io)).toBe(2);
    expect(bad.stderr()).toContain('Unknown --only section');
  });

  it('formats and checks canonical form, and supports --write', () => {
    const ugly = 'a = 2 ^ 3\nb = Math.round(1.6)\n';
    const checkFail = makeMemIo({ 'u.datacalc': ugly });
    expect(runCli(['format', 'u.datacalc', '--check'], checkFail.io)).toBe(1);

    const fmtWrite = makeMemIo({ 'u.datacalc': ugly });
    expect(runCli(['format', 'u.datacalc', '--write'], fmtWrite.io)).toBe(0);
    expect(fmtWrite.written['u.datacalc']).toContain('2 ** 3');
    expect(fmtWrite.written['u.datacalc']).toContain('round(1.6)');

    // Re-checking written file passes
    const recheck = makeMemIo({ 'u.datacalc': fmtWrite.written['u.datacalc']! });
    expect(runCli(['format', 'u.datacalc', '--check'], recheck.io)).toBe(0);
  });

  it('round-trips between .datacalc and Canonical JSON via convert', () => {
    const toJson = makeMemIo({ 'rel.datacalc': RELATIONAL, 'rows.json': RELATIONAL_ROWS });
    expect(runCli(['convert', 'rel.datacalc', '--rows', 'rows.json'], toJson.io)).toBe(0);
    const canonical = toJson.stdout();
    expect(JSON.parse(canonical)).toHaveProperty('datacalc', '1.0');

    // Now check the Canonical JSON directly!
    const checkJson = makeMemIo({ 'rel.dc.json': canonical });
    expect(runCli(['check', 'rel.dc.json', '--assert', 'subtotal == 90'], checkJson.io)).toBe(0);

    // Convert back to source
    const toSrc = makeMemIo({ 'rel.dc.json': canonical });
    expect(runCli(['convert', 'rel.dc.json'], toSrc.io)).toBe(0);
    expect(toSrc.stdout()).toContain('sheet Products');
  });

  it('generates valid #w= share URLs matching workbench decoder', () => {
    const mem = makeMemIo({ 'm.datacalc': MORTGAGE, 'checks.txt': 'payment > 0\n' });
    expect(runCli(['share', 'm.datacalc', '--checks', 'checks.txt'], mem.io)).toBe(0);
    const url = mem.stdout().trim();
    expect(url.startsWith('https://calc.cognotik.com/#w=')).toBe(true);

    const b64 = url.slice('https://calc.cognotik.com/#w='.length).replace(/-/g, '+').replace(/_/g, '/');
    const decoded = JSON.parse(Buffer.from(b64, 'base64').toString('utf8')) as {
      source: string;
      rows: string;
      checks: string;
    };
    expect(decoded.source).toContain('payment');
    expect(decoded.checks).toContain('payment > 0');

    expect(encodeShareUrl({ source: 'x = 1', rows: '', checks: '' }, 'https://example.test')).toMatch(
      /^https:\/\/example\.test\/#w=/,
    );
  });

  it('returns exit code 2 on invalid arguments or unknown commands', () => {
    const mem = makeMemIo({});
    expect(runCli(['unknown-cmd'], mem.io)).toBe(2);
    expect(mem.stderr()).toContain('Unknown command');

    const missing = makeMemIo({});
    expect(runCli(['check'], missing.io)).toBe(2);
    expect(missing.stderr()).toContain('requires a <file|-> argument');
  });
});

describe('bundled dist/datacalc.mjs (when built)', () => {
  const bundlePath = path.resolve(import.meta.dirname, '..', 'dist', 'datacalc.mjs');

  it('runs as a standalone CLI subprocess and imports cleanly as an ES module', async () => {
    if (!existsSync(bundlePath)) return;

    const dir = mkdtempSync(path.join(tmpdir(), 'datacalc-cli-'));
    try {
      const modelPath = path.join(dir, 'mortgage.datacalc');
      writeFileSync(modelPath, MORTGAGE, 'utf8');

      const out = execFileSync(process.execPath, [bundlePath, 'eval', modelPath, 'ROUND(payment, 2)', '--raw'], {
        encoding: 'utf8',
      });
      expect(Number(out.trim())).toBeCloseTo(1896.2, 2);

      // Verify dual-use ES module import
      const mod = (await import(pathToFileURL(bundlePath).href)) as {
        load: (src: string) => { get: (p: string) => unknown; dispose: () => void };
      };
      const wb = mod.load('a = 6 * 7');
      expect(wb.get('a')).toBe(42);
      wb.dispose();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
