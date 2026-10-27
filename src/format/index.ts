import { isError, isRef, type Value } from '../core/types';

export interface FormatOptions {
  currency?: string;
  locale?: string;
}

/** Display formatting only. Never feeds back into values (§9.4). The only Intl user. */
export function formatValue(v: Value, fmt?: string, opts: FormatOptions = {}): string {
  if (v === null || v === undefined) return '';
  if (isError(v)) return `#${v.code}`;
  if (isRef(v)) return v.id;
  if (typeof v === 'number') {
    const locale = opts.locale;
    switch (fmt) {
      case 'currency':
        return new Intl.NumberFormat(locale, { style: 'currency', currency: opts.currency ?? 'USD' }).format(v);
      case 'percent':
        return new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 3 }).format(v);
      case '0.00':
        return v.toFixed(2);
      case '#,##0':
        return new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(v);
      default:
        return new Intl.NumberFormat(locale, { maximumFractionDigits: 10 }).format(v);
    }
  }
  if (typeof v === 'boolean' || typeof v === 'string') return String(v);
  if (Array.isArray(v)) return (v as Value[]).map((x) => formatValue(x, fmt, opts)).join(', ');
  return JSON.stringify(v);
}
