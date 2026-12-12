export type LogLevel = 'debug' | 'info' | 'warn' | 'error' | 'silent';

export interface LogEntry {
  readonly ts: string;
  readonly level: Exclude<LogLevel, 'silent'>;
  readonly scope: string;
  readonly message: string;
  readonly data?: unknown;
}

export interface Logger {
  debug(message: string, data?: unknown): void;
  info(message: string, data?: unknown): void;
  warn(message: string, data?: unknown): void;
  error(message: string, data?: unknown): void;
}

export interface CreateLoggerOptions {
  logLevel?: LogLevel;
}

const LEVEL_RANK: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
  silent: 100,
};

export const LOG_STORAGE_KEY = 'datacalc-log-level';
const MAX_HISTORY = 250;

const SECRET_KEY_RE =
  /(?:api[-_]?key|access[-_]?token|refresh[-_]?token|id[-_]?token|auth[-_]?token|token|secret|password|passwd|authorization|bearer|credential|private[-_]?key|cookie)/i;
const SECRET_VALUE_RE = /\b(?:Bearer\s+[A-Za-z0-9._~+/=-]{8,}|(?:sk|pk|ghp|gho|glpat|xoxb|xoxp)-[A-Za-z0-9_-]{10,})\b/g;

const history: LogEntry[] = [];
const listeners = new Set<(entry: LogEntry) => void>();

export function isLogLevel(value: unknown): value is LogLevel {
  return typeof value === 'string' && value in LEVEL_RANK;
}

export function detectInitialLevel(options?: {
  logLevel?: LogLevel;
  search?: string;
  storage?: Pick<Storage, 'getItem'> | null;
  isDev?: boolean;
}): LogLevel {
  if (options?.logLevel && isLogLevel(options.logLevel)) {
    return options.logLevel;
  }

  try {
    const search =
      options?.search ?? (typeof globalThis.location !== 'undefined' ? globalThis.location.search : undefined);
    if (search) {
      const params = new URLSearchParams(search);
      const qLevel = params.get('log') ?? (params.has('debug') ? 'debug' : null);
      if (isLogLevel(qLevel)) return qLevel;
    }
  } catch {
    // Ignore URL parsing errors in non-standard environments.
  }

  try {
    const storage =
      options?.storage !== undefined
        ? options.storage
        : typeof globalThis.localStorage !== 'undefined'
          ? globalThis.localStorage
          : null;
    const saved = storage?.getItem(LOG_STORAGE_KEY);
    if (isLogLevel(saved)) return saved;
  } catch {
    // Ignore storage access errors in restricted contexts.
  }

  const devFlag = options?.isDev ?? Boolean((import.meta as { env?: { DEV?: boolean } }).env?.DEV);
  return devFlag ? 'debug' : 'info';
}

let currentLevel: LogLevel = detectInitialLevel();

export function getLogLevel(): LogLevel {
  return currentLevel;
}

export function setLogLevel(level: LogLevel): void {
  if (!isLogLevel(level)) return;
  currentLevel = level;
  try {
    if (typeof globalThis.localStorage !== 'undefined') {
      globalThis.localStorage.setItem(LOG_STORAGE_KEY, level);
    }
  } catch {
    // Ignore storage errors (private mode / worker).
  }
}

export function onLogEntry(listener: (entry: LogEntry) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getLogHistory(): readonly LogEntry[] {
  return history;
}

export function clearLogHistory(): void {
  history.length = 0;
}

export function redactString(text: string): string {
  return text.replace(SECRET_VALUE_RE, '[REDACTED]');
}

export function summarizeValue(val: unknown, depth = 0): unknown {
  if (val === null || val === undefined) return val;
  if (typeof val === 'boolean' || typeof val === 'number') return val;
  if (typeof val === 'string') {
    const safe = redactString(val);
    return safe.length > 160 ? `${safe.slice(0, 120)}… (${safe.length} chars)` : safe;
  }
  if (val instanceof Uint8Array) {
    return `Uint8Array(${val.byteLength} bytes)`;
  }
  if (val instanceof ArrayBuffer) {
    return `ArrayBuffer(${val.byteLength} bytes)`;
  }
  if (val instanceof Error) {
    return {
      name: val.name,
      message: redactString(val.message),
      ...(val.stack ? { stack: redactString(val.stack) } : {}),
    };
  }
  if (typeof val === 'object') {
    if (depth >= 2) {
      return Array.isArray(val) ? `Array(${val.length})` : '[Object]';
    }
    if (Array.isArray(val)) {
      if (val.length > 8) {
        return [...val.slice(0, 6).map((v) => summarizeValue(v, depth + 1)), `…+${val.length - 6} more`];
      }
      return val.map((v) => summarizeValue(v, depth + 1));
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      out[k] = SECRET_KEY_RE.test(k) ? '[REDACTED]' : summarizeValue(v, depth + 1);
    }
    return out;
  }
  if (typeof val === 'bigint') return val.toString();
  if (typeof val === 'symbol') return val.toString();
  return '[Function]';
}

export function formatError(err: unknown): {
  name: string;
  message: string;
  stack?: string;
} {
  if (err instanceof Error) {
    return {
      name: err.name || 'Error',
      message: redactString(err.message || 'Error'),
      ...(err.stack ? { stack: redactString(err.stack) } : {}),
    };
  }
  return {
    name: 'Error',
    message: typeof err === 'string' ? redactString(err) : 'Unknown error',
  };
}

function emit(
  level: Exclude<LogLevel, 'silent'>,
  scope: string,
  message: string,
  data: unknown,
  overrideLevel?: LogLevel,
): void {
  const safeMessage = redactString(message);
  const entry: LogEntry = {
    ts: new Date().toISOString(),
    level,
    scope,
    message: safeMessage,
    ...(data !== undefined ? { data: summarizeValue(data) } : {}),
  };

  history.push(entry);
  if (history.length > MAX_HISTORY) {
    history.splice(0, history.length - MAX_HISTORY);
  }

  for (const listener of listeners) {
    try {
      listener(entry);
    } catch {
      // Never allow a log listener to break application execution.
    }
  }

  const threshold = overrideLevel ?? currentLevel;
  if (LEVEL_RANK[level] < LEVEL_RANK[threshold]) return;

  const prefix = `[datacalc:${scope}]`;
  /* eslint-disable no-console -- structured logger console sink */
  const fn =
    level === 'error'
      ? console.error
      : level === 'warn'
        ? console.warn
        : level === 'info'
          ? console.info
          : console.debug;
  /* eslint-enable no-console */

  if (entry.data !== undefined) {
    fn(prefix, safeMessage, entry.data);
  } else {
    fn(prefix, safeMessage);
  }
}

export function createLogger(scope: string, options?: CreateLoggerOptions): Logger {
  const override = options?.logLevel;
  return {
    debug: (message, data) => {
      emit('debug', scope, message, data, override);
    },
    info: (message, data) => {
      emit('info', scope, message, data, override);
    },
    warn: (message, data) => {
      emit('warn', scope, message, data, override);
    },
    error: (message, data) => {
      emit('error', scope, message, data, override);
    },
  };
}

export function buildDiagnosticsReport(context: Record<string, unknown> = {}): string {
  const theme = typeof document !== 'undefined' ? document.documentElement.dataset.theme : undefined;
  const standalone =
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(display-mode: standalone)').matches
      : undefined;
  const report = {
    app: 'DataCalculator',
    generatedAt: new Date().toISOString(),
    url: typeof window !== 'undefined' ? redactString(window.location.href) : undefined,
    userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : undefined,
    online: typeof navigator !== 'undefined' ? navigator.onLine : undefined,
    theme,
    pwaStandalone: standalone,
    logLevel: currentLevel,
    context: summarizeValue(context),
    recentLogs: history.slice(-100),
  };
  return JSON.stringify(report, null, 2);
}

export function installGlobalErrorHandlers(scope = 'global'): () => void {
  if (typeof globalThis.addEventListener !== 'function') {
    return () => undefined;
  }
  const log = createLogger(scope);
  const onError = (event: ErrorEvent): void => {
    log.error('Uncaught error', {
      message: event.message,
      filename: event.filename,
      lineno: event.lineno,
      colno: event.colno,
      error: event.error ? formatError(event.error) : undefined,
    });
  };
  const onRejection = (event: PromiseRejectionEvent): void => {
    log.error('Unhandled promise rejection', formatError(event.reason));
  };
  globalThis.addEventListener('error', onError);
  globalThis.addEventListener('unhandledrejection', onRejection);
  return () => {
    globalThis.removeEventListener('error', onError);
    globalThis.removeEventListener('unhandledrejection', onRejection);
  };
}
