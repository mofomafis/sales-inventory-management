import { Router } from 'express';
import { query } from '../db.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import {
  asyncHandler,
  HttpError,
  optionalString,
  parsePositiveId,
  requireInt,
  requireMoney,
  requireString,
} from '../utils/validate.js';

const router = Router();
router.use(requireAuth);

const SORT_COLUMNS = {
  name: 'p.name',
  sku: 'p.sku',
  category: 'p.category',
  price: 'p.price',
  stock: 'p.stock',
  reorder_level: 'p.reorder_level',
  created_at: 'p.created_at',
};

function sanitizeProduct(row, role) {
  if (role === 'admin') return row;
  const { cost: _cost, ...rest } = row;
  return rest;
}

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const search = optionalString(req.query.search, 'search', { max: 120 });
    const category = optionalString(req.query.category, 'category', { max: 80 });
    if (req.query.lowStock !== undefined && req.query.lowStock !== '' && !['true', 'false'].includes(String(req.query.lowStock))) {
      throw new HttpError(400, 'lowStock must be true or false');
    }
    const lowStock = req.query.lowStock === 'true';

    const rawSortBy = req.query.sortBy !== undefined && req.query.sortBy !== '' ? String(req.query.sortBy) : 'name';
    if (!SORT_COLUMNS[rawSortBy]) {
      throw new HttpError(400, `sortBy must be one of: ${Object.keys(SORT_COLUMNS).join(', ')}`);
    }
    const sortCol = SORT_COLUMNS[rawSortBy];

    const rawSortDir = req.query.sortDir !== undefined && req.query.sortDir !== '' ? String(req.query.sortDir).toLowerCase() : 'asc';
    if (!['asc', 'desc'].includes(rawSortDir)) {
      throw new HttpError(400, 'sortDir must be asc or desc');
    }
    const sortDir = rawSortDir === 'desc' ? 'DESC' : 'ASC';

    const page =
      req.query.page !== undefined && req.query.page !== ''
        ? requireInt(req.query.page, 'page', { min: 1, max: 100_000 })
        : 1;
    const limit =
      req.query.limit !== undefined && req.query.limit !== ''
        ? requireInt(req.query.limit, 'limit', { min: 1, max: 100 })
        : 15;
    const offset = (page - 1) * limit;

    const where = [];
    const params = [];

    if (search) {
      params.push(`%${search}%`);
      const idx = params.length;
      where.push(`(p.name ILIKE $${idx} OR p.sku ILIKE $${idx} OR p.category ILIKE $${idx})`);
    }
    if (category) {
      params.push(category);
      where.push(`p.category = $${params.length}`);
    }
    if (lowStock) {
      where.push('p.stock <= p.reorder_level');
    }

    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

    const countRes = await query(`SELECT COUNT(*)::int AS total FROM products p ${whereSql}`, params);
    const total = countRes.rows[0].total;

    const listParams = [...params, limit, offset];
    const { rows } = await query(
      `SELECT p.id, p.sku, p.name, p.category, p.price, p.cost, p.stock, p.reorder_level,
              p.supplier_id, s.name AS supplier_name, p.created_at, p.updated_at,
              (p.stock <= p.reorder_level) AS is_low_stock
       FROM products p
       LEFT JOIN suppliers s ON s.id = p.supplier_id
       ${whereSql}
       ORDER BY ${sortCol} ${sortDir}, p.id ASC
       LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
      listParams
    );

    const catRes = await query('SELECT DISTINCT category FROM products ORDER BY category ASC');

    res.json({
      items: rows.map((r) => sanitizeProduct(r, req.user.role)),
      categories: catRes.rows.map((c) => c.category),
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    });
  })
);

router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const id = parsePositiveId(req.params.id);
    const { rows } = await query(
      `SELECT p.*, s.name AS supplier_name, (p.stock <= p.reorder_level) AS is_low_stock
       FROM products p
       LEFT JOIN suppliers s ON s.id = p.supplier_id
       WHERE p.id = $1`,
      [id]
    );
    if (!rows[0]) throw new HttpError(404, 'Product not found');
    res.json(sanitizeProduct(rows[0], req.user.role));
  })
);

router.post(
  '/',
  asyncHandler(async (req, res) => {
    const sku = requireString(req.body?.sku, 'sku', { max: 64 }).toUpperCase();
    const name = requireString(req.body?.name, 'name', { max: 180 });
    const category = requireString(req.body?.category, 'category', { max: 80 });
    const price = requireMoney(req.body?.price, 'price');
    // Only Admin can set initial unit cost; for Staff it defaults to 0.00
    const cost =
      req.user.role === 'admin' && req.body?.cost !== undefined && req.body?.cost !== ''
        ? requireMoney(req.body.cost, 'cost')
        : '0.00';
    const reorderLevel =
      req.body?.reorder_level === undefined || req.body?.reorder_level === ''
        ? 10
        : requireInt(req.body.reorder_level, 'reorder_level', { min: 0 });
    const supplierId =
      req.body?.supplier_id === undefined || req.body?.supplier_id === null || req.body?.supplier_id === ''
        ? null
        : parsePositiveId(req.body.supplier_id, 'supplier_id');

    const { rows } = await query(
      `INSERT INTO products (sku, name, category, price, cost, stock, reorder_level, supplier_id)
       VALUES ($1, $2, $3, $4, $5, 0, $6, $7)
       RETURNING *`,
      [sku, name, category, price, cost, reorderLevel, supplierId]
    );
    res.status(201).json(sanitizeProduct({ ...rows[0], is_low_stock: rows[0].stock <= rows[0].reorder_level }, req.user.role));
  })
);

router.put(
  '/:id',
  asyncHandler(async (req, res) => {
    const id = parsePositiveId(req.params.id);
    const existing = await query('SELECT * FROM products WHERE id = $1', [id]);
    if (!existing.rows[0]) throw new HttpError(404, 'Product not found');

    const sku = requireString(req.body?.sku, 'sku', { max: 64 }).toUpperCase();
    const name = requireString(req.body?.name, 'name', { max: 180 });
    const category = requireString(req.body?.category, 'category', { max: 80 });
    const price = requireMoney(req.body?.price, 'price');
    // Only Admin can modify unit cost; Staff preserves existing cost
    const cost =
      req.user.role === 'admin' && req.body?.cost !== undefined && req.body?.cost !== ''
        ? requireMoney(req.body.cost, 'cost')
        : existing.rows[0].cost;
    const reorderLevel =
      req.body?.reorder_level === undefined || req.body?.reorder_level === ''
        ? existing.rows[0].reorder_level
        : requireInt(req.body.reorder_level, 'reorder_level', { min: 0 });
    const supplierId =
      req.body?.supplier_id === undefined || req.body?.supplier_id === null || req.body?.supplier_id === ''
        ? null
        : parsePositiveId(req.body.supplier_id, 'supplier_id');

    const { rows } = await query(
      `UPDATE products
       SET sku = $1, name = $2, category = $3, price = $4, cost = $5,
           reorder_level = $6, supplier_id = $7, updated_at = NOW()
       WHERE id = $8
       RETURNING *`,
      [sku, name, category, price, cost, reorderLevel, supplierId, id]
    );
    res.json(sanitizeProduct({ ...rows[0], is_low_stock: rows[0].stock <= rows[0].reorder_level }, req.user.role));
  })
);

router.delete(
  '/:id',
  requireRole('admin'),
  asyncHandler(async (req, res) => {
    const id = parsePositiveId(req.params.id);
    const { rowCount } = await query('DELETE FROM products WHERE id = $1', [id]);
    if (!rowCount) throw new HttpError(404, 'Product not found');
    res.json({ deleted: true, id });
  })
);

export default router;
