import { Router } from 'express';
import { query, withTransaction } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import {
  asyncHandler,
  HttpError,
  optionalDate,
  optionalString,
  parsePositiveId,
  requireInt,
  requireMoney,
  requireString,
} from '../utils/validate.js';

const router = Router();
router.use(requireAuth);

/**
 * Deducts stock inside an existing DB transaction using FEFO (when expiry_date exists)
 * and FIFO otherwise. Locks product + batches via SELECT ... FOR UPDATE so concurrent
 * transactions never produce negative stock. Reused by Day 2 Billing.
 */
export async function deductStockTx(client, { productId, qty, ref, userId }) {
  const prodRes = await client.query(
    'SELECT id, sku, name, stock FROM products WHERE id = $1 FOR UPDATE',
    [productId]
  );
  const product = prodRes.rows[0];
  if (!product) throw new HttpError(404, `Product ${productId} not found`);
  if (product.stock < qty) {
    throw new HttpError(
      409,
      `Insufficient stock for ${product.name} (${product.sku}): available ${product.stock}, requested ${qty}`
    );
  }

  const batchRes = await client.query(
    `SELECT id, batch_no, remaining_qty, cost, expiry_date
     FROM stock_batches
     WHERE product_id = $1 AND remaining_qty > 0
     ORDER BY expiry_date ASC NULLS LAST, received_at ASC, id ASC
     FOR UPDATE`,
    [productId]
  );

  let remaining = qty;
  const deductions = [];

  for (const batch of batchRes.rows) {
    if (remaining <= 0) break;
    const take = Math.min(remaining, batch.remaining_qty);
    await client.query(
      'UPDATE stock_batches SET remaining_qty = remaining_qty - $1 WHERE id = $2',
      [take, batch.id]
    );
    await client.query(
      `INSERT INTO stock_movements (product_id, batch_id, type, qty, ref, user_id)
       VALUES ($1, $2, 'OUT', $3, $4, $5)`,
      [productId, batch.id, take, ref, userId]
    );
    deductions.push({
      batch_id: batch.id,
      batch_no: batch.batch_no,
      qty: take,
      unit_cost: batch.cost,
      expiry_date: batch.expiry_date,
    });
    remaining -= take;
  }

  if (remaining > 0) {
    throw new HttpError(409, `Insufficient active batch stock for ${product.sku}`);
  }

  const updated = await client.query(
    'UPDATE products SET stock = stock - $1, updated_at = NOW() WHERE id = $2 RETURNING stock',
    [qty, productId]
  );

  return {
    product_id: productId,
    sku: product.sku,
    deducted: qty,
    new_stock: updated.rows[0].stock,
    deductions,
  };
}

router.post(
  '/in',
  asyncHandler(async (req, res) => {
    const productId = parsePositiveId(req.body?.product_id, 'product_id');
    const batchNo = requireString(req.body?.batch_no, 'batch_no', { max: 64 }).toUpperCase();
    const qty = requireInt(req.body?.qty, 'qty', { min: 1 });
    const cost = requireMoney(req.body?.cost, 'cost');
    const expiryDate = optionalDate(req.body?.expiry_date, 'expiry_date');
    const ref = optionalString(req.body?.ref, 'ref', { max: 100 }) || `PO-${batchNo}`;

    const result = await withTransaction(async (client) => {
      const prodRes = await client.query(
        'SELECT id, sku, name, stock FROM products WHERE id = $1 FOR UPDATE',
        [productId]
      );
      if (!prodRes.rows[0]) throw new HttpError(404, 'Product not found');

      const batchRes = await client.query(
        `INSERT INTO stock_batches (product_id, batch_no, qty, remaining_qty, cost, expiry_date)
         VALUES ($1, $2, $3, $3, $4, $5)
         RETURNING *`,
        [productId, batchNo, qty, cost, expiryDate]
      );
      const batch = batchRes.rows[0];

      const prodUpd = await client.query(
        'UPDATE products SET stock = stock + $1, updated_at = NOW() WHERE id = $2 RETURNING stock',
        [qty, productId]
      );

      const moveRes = await client.query(
        `INSERT INTO stock_movements (product_id, batch_id, type, qty, ref, user_id)
         VALUES ($1, $2, 'IN', $3, $4, $5)
         RETURNING *`,
        [productId, batch.id, qty, ref, req.user.id]
      );

      return { batch, movement: moveRes.rows[0], new_stock: prodUpd.rows[0].stock };
    });

    if (req.user.role !== 'admin') {
      const { cost: _c, ...safeBatch } = result.batch;
      result.batch = safeBatch;
    }
    res.status(201).json(result);
  })
);

router.post(
  '/out',
  asyncHandler(async (req, res) => {
    const productId = parsePositiveId(req.body?.product_id, 'product_id');
    const qty = requireInt(req.body?.qty, 'qty', { min: 1 });
    const ref = optionalString(req.body?.ref, 'ref', { max: 100 }) || 'MANUAL-OUT';

    const result = await withTransaction((client) =>
      deductStockTx(client, { productId, qty, ref, userId: req.user.id })
    );

    if (req.user.role !== 'admin') {
      result.deductions = result.deductions.map(({ unit_cost: _c, ...d }) => d);
    }
    res.status(201).json(result);
  })
);

router.get(
  '/batches',
  asyncHandler(async (req, res) => {
    if (req.query.onlyActive !== undefined && req.query.onlyActive !== '' && !['true', 'false'].includes(String(req.query.onlyActive))) {
      throw new HttpError(400, 'onlyActive must be true or false');
    }
    const onlyActive = req.query.onlyActive !== 'false';
    const where = [];
    const params = [];

    if (req.query.product_id) {
      params.push(parsePositiveId(req.query.product_id, 'product_id'));
      where.push(`b.product_id = $${params.length}`);
    }
    if (onlyActive) {
      where.push('b.remaining_qty > 0');
    }

    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const { rows } = await query(
      `SELECT b.id, b.product_id, p.sku, p.name AS product_name, b.batch_no,
              b.qty, b.remaining_qty, b.cost, b.expiry_date, b.received_at
       FROM stock_batches b
       JOIN products p ON p.id = b.product_id
       ${whereSql}
       ORDER BY b.expiry_date ASC NULLS LAST, b.received_at ASC, b.id ASC
       LIMIT 200`,
      params
    );

    const items =
      req.user.role === 'admin' ? rows : rows.map(({ cost: _c, ...rest }) => rest);
    res.json({ items });
  })
);

router.get(
  '/movements',
  asyncHandler(async (req, res) => {
    const type = optionalString(req.query.type, 'type', { max: 20 }).toUpperCase();
    const search = optionalString(req.query.search, 'search', { max: 120 });
    const page =
      req.query.page !== undefined && req.query.page !== ''
        ? requireInt(req.query.page, 'page', { min: 1, max: 100_000 })
        : 1;
    const limit =
      req.query.limit !== undefined && req.query.limit !== ''
        ? requireInt(req.query.limit, 'limit', { min: 1, max: 100 })
        : 25;
    const offset = (page - 1) * limit;

    const where = [];
    const params = [];

    if (type) {
      if (!['IN', 'OUT', 'RETURN'].includes(type)) {
        throw new HttpError(400, 'type must be IN, OUT, or RETURN');
      }
      params.push(type);
      where.push(`m.type = $${params.length}`);
    }
    if (req.query.product_id) {
      params.push(parsePositiveId(req.query.product_id, 'product_id'));
      where.push(`m.product_id = $${params.length}`);
    }
    if (search) {
      params.push(`%${search}%`);
      const idx = params.length;
      where.push(`(p.name ILIKE $${idx} OR p.sku ILIKE $${idx} OR m.ref ILIKE $${idx})`);
    }

    const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const countRes = await query(
      `SELECT COUNT(*)::int AS total
       FROM stock_movements m
       JOIN products p ON p.id = m.product_id
       ${whereSql}`,
      params
    );

    const listParams = [...params, limit, offset];
    const { rows } = await query(
      `SELECT m.id, m.product_id, p.sku, p.name AS product_name,
              m.batch_id, b.batch_no, m.type, m.qty, m.ref,
              m.user_id, u.name AS user_name, u.role AS user_role, m.created_at
       FROM stock_movements m
       JOIN products p ON p.id = m.product_id
       LEFT JOIN stock_batches b ON b.id = m.batch_id
       LEFT JOIN users u ON u.id = m.user_id
       ${whereSql}
       ORDER BY m.created_at DESC, m.id DESC
       LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
      listParams
    );

    const total = countRes.rows[0].total;
    res.json({
      items: rows,
      total,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(total / limit)),
    });
  })
);

export default router;
