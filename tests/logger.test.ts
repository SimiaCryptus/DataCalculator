// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildDiagnosticsReport,
  clearLogHistory,
  createLogger,
  detectInitialLevel,
  formatError,
  getLogHistory,
  getLogLevel,
  installGlobalErrorHandlers,
  isLogLevel,
  LOG_STORAGE_KEY,
  onLogEntry,
  redactString,
  setLogLevel,
  summarizeValue,
} from '../src/logger';

describe('logger', () => {
  beforeEach(() => {
    clearLogHistory();
    setLogLevel('info');
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('validates log levels', () => {
    expect(isLogLevel('debug')).toBe(true);
    expect(isLogLevel('silent')).toBe(true);
    expect(isLogLevel('verbose')).toBe(false);
    expect(isLogLevel(null)).toBe(false);
  });

  it('resolves initial log level by priority: option > query > storage > env', () => {
    const fakeStorage = {
      getItem: (key: string) => (key === LOG_STORAGE_KEY ? 'warn' : null),
    };
    expect(detectInitialLevel({ logLevel: 'error', search: '?log=debug', storage: fakeStorage, isDev: true })).toBe(
      'error',
    );
    expect(detectInitialLevel({ search: '?log=debug', storage: fakeStorage, isDev: false })).toBe('debug');
    expect(detectInitialLevel({ search: '?debug=1', storage: fakeStorage, isDev: false })).toBe('debug');
    expect(detectInitialLevel({ search: '', storage: fakeStorage, isDev: false })).toBe('warn');
    expect(detectInitialLevel({ search: '', storage: null, isDev: true })).toBe('debug');
    expect(detectInitialLevel({ search: '', storage: null, isDev: false })).toBe('info');
  });

  it('updates log level and ignores invalid values', () => {
    setLogLevel('debug');
    expect(getLogLevel()).toBe('debug');
    setLogLevel('invalid' as never);
    expect(getLogLevel()).toBe('debug');
  });

  it('gates console output by level while recording bounded ring buffer', () => {
    const debugSpy = vi.spyOn(console, 'debug').mockImplementation(() => undefined);
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    setLogLevel('warn');
    const log = createLogger('engine');
    log.debug('hidden debug');
    log.info('hidden info');
    log.warn('shown warn', { rows: 12 });
    log.error('shown error');

    expect(debugSpy).not.toHaveBeenCalled();
    expect(infoSpy).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalledWith('[datacalc:engine]', 'shown warn', { rows: 12 });
    expect(errorSpy).toHaveBeenCalledWith('[datacalc:engine]', 'shown error');
    expect(getLogHistory().length).toBe(4);

    // Override level per logger
    const verbose = createLogger('embed', { logLevel: 'debug' });
    verbose.debug('visible override');
    expect(debugSpy).toHaveBeenCalledWith('[datacalc:embed]', 'visible override');
  });

  it('caps history ring buffer at 250 entries and notifies listeners safely', () => {
    setLogLevel('silent');
    const seen: string[] = [];
    const off1 = onLogEntry((e) => {
      seen.push(e.message);
    });
    const off2 = onLogEntry(() => {
      throw new Error('listener failure');
    });

    const log = createLogger('ring');
    for (let i = 0; i < 270; i++) {
      log.info(`msg-${i}`);
    }
    off1();
    off2();

    const hist = getLogHistory();
    expect(hist.length).toBe(250);
    expect(hist[0]?.message).toBe('msg-20');
    expect(hist[249]?.message).toBe('msg-269');
    expect(seen.length).toBe(270);
  });

  it('redacts secrets and summarizes large strings, binary buffers, and nested structures', () => {
    expect(redactString('Authorization: Bearer supersecret123456')).toBe('Authorization: [REDACTED]');
    expect(redactString('token sk-abcdefghijklmno')).toBe('token [REDACTED]');

    const longStr = 'a'.repeat(200);
    expect(String(summarizeValue(longStr))).toContain('… (200 chars)');
    expect(summarizeValue(new Uint8Array(16))).toBe('Uint8Array(16 bytes)');
    expect(summarizeValue(new ArrayBuffer(32))).toBe('ArrayBuffer(32 bytes)');
    expect(summarizeValue([1, 2, 3, 4, 5, 6, 7, 8, 9, 10])).toEqual([1, 2, 3, 4, 5, 6, '…+4 more']);
    expect(summarizeValue({ a: { b: { c: 1 } } })).toEqual({ a: { b: '[Object]' } });
    expect(summarizeValue({ a: { b: [1, 2] } })).toEqual({ a: { b: 'Array(2)' } });
    expect(summarizeValue({ apiKey: 'secret-1', authorization: 'Bearer abcdef123456', safe: 'ok' })).toEqual({
      apiKey: '[REDACTED]',
      authorization: '[REDACTED]',
      safe: 'ok',
    });
    expect(summarizeValue(42n)).toBe('42');
    expect(summarizeValue(Symbol('x'))).toBe('Symbol(x)');
    expect(summarizeValue(() => 1)).toBe('[Function]');
    expect(summarizeValue(new Error('failed with Bearer secret999999'))).toMatchObject({
      name: 'Error',
      message: 'failed with [REDACTED]',
    });
  });

  it('formats errors and builds a sanitized diagnostics report', () => {
    expect(formatError(new TypeError('bad input'))).toMatchObject({ name: 'TypeError', message: 'bad input' });
    expect(formatError('plain error')).toEqual({ name: 'Error', message: 'plain error' });
    expect(formatError(123)).toEqual({ name: 'Error', message: 'Unknown error' });

    setLogLevel('silent');
    createLogger('harness').info('loaded', { token: 'top-secret', example: 'mortgage' });
    const raw = buildDiagnosticsReport({ apiKey: 'should-redact', example: 'mortgage' });
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    expect(parsed.app).toBe('DataCalculator');
    expect(parsed.logLevel).toBe('silent');
    expect(parsed.context).toEqual({ apiKey: '[REDACTED]', example: 'mortgage' });
    expect(Array.isArray(parsed.recentLogs)).toBe(true);
    expect(raw).not.toContain('top-secret');
    expect(raw).not.toContain('should-redact');
  });

  it('installs and removes global error handlers', () => {
    setLogLevel('silent');
    const addSpy = vi.spyOn(globalThis, 'addEventListener');
    const removeSpy = vi.spyOn(globalThis, 'removeEventListener');
    const uninstall = installGlobalErrorHandlers('test');
    expect(addSpy).toHaveBeenCalledWith('error', expect.any(Function));
    expect(addSpy).toHaveBeenCalledWith('unhandledrejection', expect.any(Function));
    uninstall();
    expect(removeSpy).toHaveBeenCalledWith('error', expect.any(Function));
    expect(removeSpy).toHaveBeenCalledWith('unhandledrejection', expect.any(Function));
  });
});
