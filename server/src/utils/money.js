/**
 * Financial arithmetic utilities to prevent floating-point rounding errors.
 * All intermediate calculations are executed using integer cents.
 */

export function toCents(val) {
  if (val === null || val === undefined) return 0;
  if (typeof val === 'number') return Math.round(val * 100);
  const s = String(val).replace(/[^0-9.-]/g, '').trim();
  if (!s) return 0;
  const num = parseFloat(s);
  if (Number.isNaN(num)) return 0;
  return Math.round(num * 100);
}

export function fromCents(cents) {
  const safeCents = Number.isFinite(cents) ? cents : 0;
  return (safeCents / 100).toFixed(2);
}

export function multiplyCents(unitCents, qty) {
  return Math.round(unitCents * qty);
}
