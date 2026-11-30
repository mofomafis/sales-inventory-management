export class HttpError extends Error {
  constructor(status, message, details) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

export const asyncHandler = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch(next);

export function requireString(val, field, { min = 1, max = 200 } = {}) {
  if (typeof val !== 'string') throw new HttpError(400, `${field} must be a string`);
  const trimmed = val.trim();
  if (trimmed.length < min || trimmed.length > max) {
    throw new HttpError(400, `${field} must be between ${min} and ${max} characters`);
  }
  return trimmed;
}

export function optionalString(val, field, { max = 200 } = {}) {
  if (val === undefined || val === null || val === '') return '';
  if (typeof val !== 'string') throw new HttpError(400, `${field} must be a string`);
  const trimmed = val.trim();
  if (trimmed.length > max) throw new HttpError(400, `${field} must be at most ${max} characters`);
  return trimmed;
}

export function requireInt(val, field, { min = 0, max = 1_000_000 } = {}) {
  const n = Number(val);
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new HttpError(400, `${field} must be an integer between ${min} and ${max}`);
  }
  return n;
}

// Validates non-negative monetary amount as exact 2-decimal string to avoid float drift
export function requireMoney(val, field) {
  const str = typeof val === 'number' ? val.toFixed(2) : String(val ?? '').trim();
  if (!/^\d{1,10}(\.\d{1,2})?$/.test(str)) {
    throw new HttpError(400, `${field} must be a valid non-negative monetary amount (max 2 decimals)`);
  }
  const [whole, frac = ''] = str.split('.');
  return `${whole}.${frac.padEnd(2, '0')}`;
}

export function optionalDate(val, field) {
  if (val === undefined || val === null || val === '') return null;
  if (typeof val !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(val.trim())) {
    throw new HttpError(400, `${field} must be YYYY-MM-DD`);
  }
  const parsed = new Date(`${val.trim()}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== val.trim()) {
    throw new HttpError(400, `${field} is not a valid calendar date`);
  }
  return val.trim();
}

export function parsePositiveId(raw, field = 'id') {
  const n = Number(raw);
  if (!Number.isInteger(n) || n <= 0) throw new HttpError(400, `Invalid ${field}`);
  return n;
}

export function parsePagination(query, { defaultLimit = 20, maxLimit = 100 } = {}) {
  const page = Math.max(1, parseInt(query?.page, 10) || 1);
  const limit = Math.min(maxLimit, Math.max(1, parseInt(query?.limit, 10) || defaultLimit));
  const offset = (page - 1) * limit;
  return { page, limit, offset };
}
