import { Router } from 'express';
import { query, withTransaction } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { generateInvoicePdf } from '../utils/pdf.js';
import { fromCents, multiplyCents, toCents } from '../utils/money.js';
import {
  asyncHandler,
  HttpError,
  optionalDate,
  optionalString,
  parsePagination,
  parsePositiveId,
  requireInt,
} from '../utils/validate.js';

const router = Router();
router.use(requireAuth);

/**
 * GET /api/invoices
 * Lists invoices with search, filters (status, date range), and pagination.
 */
router.get(
  '/',
  asyncHandler(async (req, res) => {
    const { limit, offset, page } = parsePagination(req.query, { defaultLimit: 20, maxLimit: 100 });
    const { search, invoice_no, status, start_date, end_date } = req.query;

    const conditions = [];
    const params = [];

    const searchTerm = optionalString(search || invoice_no, 'search', { max: 120 });
    if (searchTerm) {
      params.push(`%${searchTerm}%`);
      conditions.push(`(i.invoice_no ILIKE $${params.length} OR i.customer_name ILIKE $${params.length})`);
    }

    if (status !== undefined && status !== '') {
      const allowedStatuses = ['PAID', 'REFUNDED', 'PARTIAL_REFUND'];
      const st = String(status).trim().toUpperCase();
      if (!allowedStatuses.includes(st)) {
        throw new HttpError(400, 'status must be PAID, REFUNDED, or PARTIAL_REFUND');
      }
      params.push(st);
      conditions.push(`i.status = $${params.length}`);
    }

    const parsedStartDate = optionalDate(start_date, 'start_date');
    const parsedEndDate = optionalDate(end_date, 'end_date');
    if (parsedStartDate && parsedEndDate && parsedStartDate > parsedEndDate) {
      throw new HttpError(400, 'start_date must be on or before end_date');
    }

    if (parsedStartDate) {
      params.push(parsedStartDate);
      conditions.push(`i.created_at >= $${params.length}::date`);
    }

    if (parsedEndDate) {
      params.push(parsedEndDate);
      conditions.push(`i.created_at < ($${params.length}::date + INTERVAL '1 day')`);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const countSql = `SELECT COUNT(*)::int AS total FROM invoices i ${whereClause}`;
    const countRes = await query(countSql, params);
    const total = countRes.rows[0]?.total || 0;

    const listSql = `
      SELECT 
        i.id,
        i.invoice_no,
        i.customer_name,
        i.subtotal,
        i.discount,
        i.tax,
        i.grand_total,
        i.status,
        i.created_at,
        u.name AS cashier_name,
        u.email AS cashier_email,
        (SELECT COUNT(*)::int FROM invoice_items ii WHERE ii.invoice_id = i.id) AS item_count,
        (SELECT COALESCE(SUM(qty), 0)::int FROM invoice_items ii WHERE ii.invoice_id = i.id) AS total_qty
      FROM invoices i
      LEFT JOIN users u ON i.user_id = u.id
      ${whereClause}
      ORDER BY i.created_at DESC
      LIMIT $${params.length + 1} OFFSET $${params.length + 2}
    `;

    const { rows } = await query(listSql, [...params, limit, offset]);

    res.json({
      invoices: rows,
      total,
      page,
      limit,
      total_pages: Math.ceil(total / limit) || 1,
    });
  })
);

/**
 * GET /api/invoices/:id
 * Fetches single invoice details with line items and return history.
 */
router.get(
  '/:id',
  asyncHandler(async (req, res) => {
    const invoiceId = parsePositiveId(req.params.id, 'invoice_id');

    const invRes = await query(
      `SELECT 
         i.*,
         u.name AS cashier_name,
         u.email AS cashier_email
       FROM invoices i
       LEFT JOIN users u ON i.user_id = u.id
       WHERE i.id = $1`,
      [invoiceId]
    );

    const invoice = invRes.rows[0];
    if (!invoice) throw new HttpError(404, `Invoice ${invoiceId} not found`);

    const itemsRes = await query(
      `SELECT 
         ii.*,
         p.name AS product_name,
         p.sku,
         p.category,
         sb.batch_no,
         sb.expiry_date
       FROM invoice_items ii
       JOIN products p ON ii.product_id = p.id
       LEFT JOIN stock_batches sb ON ii.batch_id = sb.id
       WHERE ii.invoice_id = $1
       ORDER BY ii.id ASC`,
      [invoiceId]
    );

    const returnsRes = await query(
      `SELECT 
         r.*,
         p.name AS product_name,
         p.sku,
         u.name AS user_name
       FROM returns r
       JOIN products p ON r.product_id = p.id
       LEFT JOIN users u ON r.user_id = u.id
       WHERE r.invoice_id = $1
       ORDER BY r.created_at DESC`,
      [invoiceId]
    );

    res.json({
      ...invoice,
      items: itemsRes.rows,
      returns: returnsRes.rows,
    });
  })
);

/**
 * GET /api/invoices/:id/pdf
 * Generates and downloads the PDF invoice document using PDFKit.
 */
router.get(
  '/:id/pdf',
  asyncHandler(async (req, res) => {
    const invoiceId = parsePositiveId(req.params.id, 'invoice_id');

    const invRes = await query(
      `SELECT 
         i.*,
         u.name AS cashier_name,
         u.email AS cashier_email
       FROM invoices i
       LEFT JOIN users u ON i.user_id = u.id
       WHERE i.id = $1`,
      [invoiceId]
    );

    const invoice = invRes.rows[0];
    if (!invoice) throw new HttpError(404, `Invoice ${invoiceId} not found`);

    const itemsRes = await query(
      `SELECT 
         ii.*,
         p.name AS product_name,
         p.sku,
         sb.batch_no
       FROM invoice_items ii
       JOIN products p ON ii.product_id = p.id
       LEFT JOIN stock_batches sb ON ii.batch_id = sb.id
       WHERE ii.invoice_id = $1
       ORDER BY ii.id ASC`,
      [invoiceId]
    );

    invoice.items = itemsRes.rows;

    const pdfBuffer = await generateInvoicePdf(invoice);

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Length', pdfBuffer.length);
    res.setHeader(
      'Content-Disposition',
      `inline; filename="StockPulse-Invoice-${invoice.invoice_no}.pdf"`
    );
    res.send(pdfBuffer);
  })
);

/**
 * POST /api/invoices/:id/return
 * Processes a full or partial refund/return:
 * 1. Restores product stock in products table.
 * 2. Restores original batch remaining_qty in stock_batches table.
 * 3. Logs stock_movements ('RETURN').
 * 4. Inserts into returns audit table.
 * 5. Updates invoice status to 'REFUNDED' or 'PARTIAL_REFUND'.
 */
router.post(
  '/:id/return',
  asyncHandler(async (req, res) => {
    const invoiceId = parsePositiveId(req.params.id, 'invoice_id');
    const reason = optionalString(req.body?.reason, 'reason', { max: 255 }) || 'Customer return';
    if (req.body?.items !== undefined && !Array.isArray(req.body.items)) {
      throw new HttpError(400, 'items must be an array');
    }

    const result = await withTransaction(async (client) => {
      // 1. Lock invoice
      const invRes = await client.query(
        'SELECT * FROM invoices WHERE id = $1 FOR UPDATE',
        [invoiceId]
      );
      const invoice = invRes.rows[0];
      if (!invoice) throw new HttpError(404, `Invoice ${invoiceId} not found`);
      if (invoice.status === 'REFUNDED') {
        throw new HttpError(400, `Invoice ${invoice.invoice_no} has already been fully refunded`);
      }

      // 2. Lock invoice items
      const itemsRes = await client.query(
        'SELECT * FROM invoice_items WHERE invoice_id = $1 ORDER BY id ASC FOR UPDATE',
        [invoiceId]
      );
      const allItems = itemsRes.rows;
      if (allItems.length === 0) {
        throw new HttpError(400, 'Invoice contains no items to refund');
      }

      // 3. Query existing returns for this invoice
      const retRes = await client.query(
        `SELECT product_id, batch_id, SUM(qty)::int AS returned_qty
         FROM returns
         WHERE invoice_id = $1
         GROUP BY product_id, batch_id`,
        [invoiceId]
      );
      const returnedMap = new Map();
      retRes.rows.forEach((r) => {
        returnedMap.set(`${r.product_id}_${r.batch_id ?? 'null'}`, r.returned_qty);
      });

      // 4. Determine items to return
      const requestedItems = req.body?.items;
      const itemsToReturn = [];

      if (Array.isArray(requestedItems) && requestedItems.length > 0) {
        // Partial or specific items
        for (const reqItem of requestedItems) {
          const itemId = parsePositiveId(reqItem.item_id || reqItem.id, 'item_id');
          const targetItem = allItems.find((it) => it.id === itemId);
          if (!targetItem) {
            throw new HttpError(400, `Item ${itemId} not found on invoice ${invoice.invoice_no}`);
          }
          const key = `${targetItem.product_id}_${targetItem.batch_id ?? 'null'}`;
          const alreadyReturned = returnedMap.get(key) || 0;
          const maxReturnable = targetItem.qty - alreadyReturned;

          const returnQty = reqItem.qty != null ? requireInt(reqItem.qty, 'qty', { min: 1 }) : maxReturnable;
          if (returnQty > maxReturnable) {
            throw new HttpError(
              400,
              `Requested return qty ${returnQty} exceeds available qty ${maxReturnable} for item ${itemId}`
            );
          }
          if (returnQty > 0) {
            itemsToReturn.push({ item: targetItem, returnQty });
            returnedMap.set(key, alreadyReturned + returnQty);
          }
        }
      } else {
        // Full return of all remaining items
        for (const item of allItems) {
          const key = `${item.product_id}_${item.batch_id ?? 'null'}`;
          const alreadyReturned = returnedMap.get(key) || 0;
          const returnQty = item.qty - alreadyReturned;
          if (returnQty > 0) {
            itemsToReturn.push({ item, returnQty });
            returnedMap.set(key, alreadyReturned + returnQty);
          }
        }
      }

      if (itemsToReturn.length === 0) {
        throw new HttpError(400, 'All items on this invoice have already been returned');
      }

      let totalRefundCents = 0;
      const createdReturns = [];

      // 5. Restore stock, insert stock_movements ('RETURN'), insert returns
      for (const { item, returnQty } of itemsToReturn) {
        const refundAmountCents = multiplyCents(toCents(item.unit_price), returnQty);
        totalRefundCents += refundAmountCents;

        // Restore batch remaining_qty
        if (item.batch_id) {
          await client.query(
            `UPDATE stock_batches
             SET remaining_qty = LEAST(qty, remaining_qty + $1)
             WHERE id = $2`,
            [returnQty, item.batch_id]
          );
        }

        // Restore product stock
        await client.query(
          `UPDATE products
           SET stock = stock + $1, updated_at = NOW()
           WHERE id = $2`,
          [returnQty, item.product_id]
        );

        // Record stock movement audit log
        await client.query(
          `INSERT INTO stock_movements (product_id, batch_id, type, qty, ref, user_id)
           VALUES ($1, $2, 'RETURN', $3, $4, $5)`,
          [item.product_id, item.batch_id, returnQty, `RET-${invoice.invoice_no}`, req.user.id]
        );

        // Record return record
        const retInsert = await client.query(
          `INSERT INTO returns (
             invoice_id, product_id, batch_id, qty, refund_amount, reason, user_id
           ) VALUES ($1, $2, $3, $4, $5, $6, $7)
           RETURNING *`,
          [
            invoiceId,
            item.product_id,
            item.batch_id,
            returnQty,
            fromCents(refundAmountCents),
            reason,
            req.user.id,
          ]
        );
        createdReturns.push(retInsert.rows[0]);
      }

      // 6. Calculate whether invoice is fully or partially refunded
      const totalPurchased = allItems.reduce((acc, it) => acc + it.qty, 0);
      const totalReturnedRes = await client.query(
        'SELECT COALESCE(SUM(qty), 0)::int AS total_returned FROM returns WHERE invoice_id = $1',
        [invoiceId]
      );
      const totalReturned = totalReturnedRes.rows[0]?.total_returned || 0;

      const newStatus = totalReturned >= totalPurchased ? 'REFUNDED' : 'PARTIAL_REFUND';

      await client.query(
        'UPDATE invoices SET status = $1 WHERE id = $2',
        [newStatus, invoiceId]
      );

      return {
        invoice_id: invoiceId,
        invoice_no: invoice.invoice_no,
        status: newStatus,
        refunded_amount: fromCents(totalRefundCents),
        total_items_returned: itemsToReturn.reduce((sum, i) => sum + i.returnQty, 0),
        returns: createdReturns,
      };
    });

    res.json(result);
  })
);

export default router;
