/**
 * The attribute whitelist for model-derived values (§9.2, §10.4).
 * Never href, src, style or on*. Constant, library-chosen attributes may be set directly.
 */
const ALLOWED = new Set(['value', 'min', 'max', 'disabled', 'readonly']);

export function isSafeAttr(name: string): boolean {
  const n = name.toLowerCase();
  return ALLOWED.has(n) || /^aria-[a-z-]+$/.test(n) || /^data-[a-z0-9-]+$/.test(n);
}

export function setSafeAttr(el: Element, name: string, value: string | boolean | null): void {
  if (!isSafeAttr(name)) throw new Error(`Attribute "${name}" cannot be bound to model values`);
  if (value === null || value === false) el.removeAttribute(name);
  else el.setAttribute(name, value === true ? '' : value);
}
