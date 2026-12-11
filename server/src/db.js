import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import pg from 'pg';
import { PGlite } from '@electric-sql/pglite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../.env') });
dotenv.config({ path: path.resolve(__dirname, '../.env') });

const { Pool } = pg;

const dataDir = path.resolve(__dirname, '../.data/postgres');

let pgliteInstance = null;
function getPGlite() {
  if (!pgliteInstance) {
    if (!fs.existsSync(path.dirname(dataDir))) {
      fs.mkdirSync(path.dirname(dataDir), { recursive: true });
    }
    pgliteInstance = new PGlite(dataDir);
  }
  return pgliteInstance;
}

class PgliteAdapter {
  constructor() {
    this.pglite = getPGlite();
    this._lock = Promise.resolve();
  }

  async query(text, params) {
    const trimmed = text.trim();
    // If multi-statement without params, execute via exec()
    const isMulti =
      (!params || params.length === 0) &&
      trimmed.includes(';') &&
      trimmed.split(';').filter((s) => s.trim().length > 0).length > 1;

    if (isMulti) {
      await this.pglite.exec(text);
      return { rows: [], rowCount: 0, fields: [] };
    }

    const res = await this.pglite.query(text, params || []);
    return {
      rows: res.rows || [],
      rowCount: res.rowCount ?? (res.rows ? res.rows.length : 0),
      fields: res.fields || [],
    };
  }

  async connect() {
    let releaseLock;
    const nextLock = new Promise((resolve) => {
      releaseLock = resolve;
    });
    const prevLock = this._lock;
    this._lock = nextLock;
    await prevLock;

    let released = false;
    return {
      query: (t, p) => this.query(t, p),
      release: () => {
        if (!released) {
          released = true;
          releaseLock();
        }
      },
    };
  }

  async end() {
    if (this.pglite && typeof this.pglite.close === 'function') {
      try {
        await this.pglite.close();
      } catch {}
      pgliteInstance = null;
    }
  }
}

const usePgLite = process.env.USE_PGLITE === 'true' || !process.env.DATABASE_URL;

let poolInstance;
if (usePgLite) {
  poolInstance = new PgliteAdapter();
} else {
  const isLocal = /@(localhost|127\.0\.0\.1)(:|\/)/i.test(process.env.DATABASE_URL);
  const useSsl = process.env.DATABASE_SSL === 'true' || (!isLocal && process.env.DATABASE_SSL !== 'false');

  poolInstance = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: useSsl ? { rejectUnauthorized: false } : false,
    max: parseInt(process.env.PG_POOL_MAX, 10) || 5,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000,
  });
}

export const pool = poolInstance;
export const query = (text, params) => pool.query(text, params);

export async function withTransaction(fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
