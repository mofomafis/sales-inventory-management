import { Router } from 'express';
import { query } from '../db.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import {
  asyncHandler,
  HttpError,
  optionalString,
  parsePositiveId,
  requireInt,
  requireString,
} from '../utils/validate.js';

const router = Router();
router.use(requireAuth);

router.get(
  '/',
  asyncHandler(async (_req, res) => {
    const { rows } = await query(`
      SELECT s.id, s.name, s.contact_name, s.email, s.phone, s.lead_time_days, s.created_at,
             COUNT(p.id)::int AS product_count
      FROM suppliers s
      LEFT JOIN products p ON p.supplier_id = s.id
      GROUP BY s.id
      ORDER BY s.name ASC
    `);
    res.json({ items: rows });
  })
);

router.post(
  '/',
  asyncHandler(async (req, res) => {
    const name = requireString(req.body?.name, 'name', { max: 150 });
    const contactName = optionalString(req.body?.contact_name, 'contact_name', { max: 150 });
    const email = optionalString(req.body?.email, 'email', { max: 160 });
    const phone = optionalString(req.body?.phone, 'phone', { max: 50 });
    const leadTimeDays =
      req.body?.lead_time_days === undefined || req.body?.lead_time_days === ''
        ? 7
        : requireInt(req.body.lead_time_days, 'lead_time_days', { min: 1, max: 365 });

    const { rows } = await query(
      `INSERT INTO suppliers (name, contact_name, email, phone, lead_time_days)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING *`,
      [name, contactName, email, phone, leadTimeDays]
    );
    res.status(201).json(rows[0]);
  })
);

router.put(
  '/:id',
  asyncHandler(async (req, res) => {
    const id = parsePositiveId(req.params.id);
    const name = requireString(req.body?.name, 'name', { max: 150 });
    const contactName = optionalString(req.body?.contact_name, 'contact_name', { max: 150 });
    const email = optionalString(req.body?.email, 'email', { max: 160 });
    const phone = optionalString(req.body?.phone, 'phone', { max: 50 });
    const leadTimeDays =
      req.body?.lead_time_days === undefined || req.body?.lead_time_days === ''
        ? 7
        : requireInt(req.body.lead_time_days, 'lead_time_days', { min: 1, max: 365 });

    const { rows } = await query(
      `UPDATE suppliers
       SET name = $1, contact_name = $2, email = $3, phone = $4, lead_time_days = $5
       WHERE id = $6
       RETURNING *`,
      [name, contactName, email, phone, leadTimeDays, id]
    );
    if (!rows[0]) throw new HttpError(404, 'Supplier not found');
    res.json(rows[0]);
  })
);

router.delete(
  '/:id',
  requireRole('admin'),
  asyncHandler(async (req, res) => {
    const id = parsePositiveId(req.params.id);
    const { rowCount } = await query('DELETE FROM suppliers WHERE id = $1', [id]);
    if (!rowCount) throw new HttpError(404, 'Supplier not found');
    res.json({ deleted: true, id });
  })
);

export default router;
