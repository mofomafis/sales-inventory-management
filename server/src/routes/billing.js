import { Router } from 'express';
import { withTransaction } from '../db.js';
import { requireAuth } from '../middleware/auth.js';
import { deductStockTx } from './stock.js';
import { checkLowStock } from '../services/alerts.js';
import { fromCents, multiplyCents, toCents } from '../utils/money.js';
import {
  asyncHandler,
  HttpError,
  optionalString,
  parsePositiveId,
  requireInt,
  requireMoney,
} from '../utils/validate.js';

const router = Router();
router.use(requireAuth);

/**
 * POST /api/billing/checkout
 * Executes transactional sale & checkout:
 * 1. Validates cart items and calculates exact integer-cents totals.
 * 2. Locks product and batch rows via SELECT ... FOR UPDATE.
 * 3. Deducts stock using FEFO/FIFO batches via deductStockTx.
 * 4. Generates sequential invoice_no ('INV-000001').
 * 5. Writes invoice and itemized invoice_items records.
 * 6. Logs stock_movements ('OUT') with invoice reference.
 * 7. Calls low-stock check after transaction commits.
 */
router.post(
  '/checkout',
  asyncHandler(async (req, res) => {
    const rawItems = req.body?.items;
    if (!Array.isArray(rawItems) || rawItems.length === 0) {
      throw new HttpError(400, 'Checkout requires a non-empty items array');
    }

    const customerName = optionalString(req.body?.customer_name, 'customer_name', { max: 255 }) || 'Walk-in Customer';

    if (req.body?.discount !== undefined && req.body?.discount !== null && req.body?.discount !== '') {
      requireMoney(req.body.discount, 'discount');
    }
    if (req.body?.tax !== undefined && req.body?.tax !== null && req.body?.tax !== '') {
      requireMoney(req.body.tax, 'tax');
    }
    if (req.body?.tax_rate !== undefined && req.body?.tax_rate !== null && req.body?.tax_rate !== '') {
      const rate = Number(req.body.tax_rate);
      if (!Number.isFinite(rate) || rate < 0 || rate > 1) {
        throw new HttpError(400, 'tax_rate must be a number between 0 and 1');
      }
    }

    const result = await withTransaction(async (client) => {
      // 1. Generate sequential unique invoice_no
      const seqRes = await client.query(
        "SELECT 'INV-' || LPAD(nextval('invoice_no_seq')::TEXT, 6, '0') AS invoice_no"
      );
      const invoiceNo = seqRes.rows[0].invoice_no;

      let subtotalCents = 0;
      const processedItems = [];
      const affectedProductIds = [];

      // 2. Deduct stock for each item in cart
      for (const item of rawItems) {
        const productId = parsePositiveId(item.product_id || item.productId, 'product_id');
        const qty = requireInt(item.qty, 'qty', { min: 1 });
        affectedProductIds.push(productId);

        // Fetch product base price if not provided
        const rawUnitPrice = item.unit_price ?? item.price;
        let unitCents = 0;
        if (rawUnitPrice !== undefined && rawUnitPrice !== null && rawUnitPrice !== '') {
          unitCents = toCents(requireMoney(rawUnitPrice, 'unit_price'));
        }
        if (unitCents <= 0) {
          const prodRes = await client.query('SELECT price FROM products WHERE id = $1', [productId]);
          if (!prodRes.rows[0]) throw new HttpError(404, `Product ${productId} not found`);
          unitCents = toCents(prodRes.rows[0].price);
        }

        // Deduct from stock batches using FEFO/FIFO inside transaction
        const deductionResult = await deductStockTx(client, {
          productId,
          qty,
          ref: invoiceNo,
          userId: req.user.id,
        });

        // Map deductions to invoice items
        for (const d of deductionResult.deductions) {
          const lineTotalCents = multiplyCents(unitCents, d.qty);
          subtotalCents += lineTotalCents;
          processedItems.push({
            product_id: productId,
            batch_id: d.batch_id,
            qty: d.qty,
            unit_price: fromCents(unitCents),
            unit_cost: d.unit_cost,
            total: fromCents(lineTotalCents),
          });
        }
      }

      // 3. Compute discount, tax, and grand total in integer cents
      const discountCents = Math.max(0, toCents(req.body?.discount));
      let taxCents = 0;
      if (req.body?.tax != null) {
        taxCents = Math.max(0, toCents(req.body.tax));
      } else if (req.body?.tax_rate != null) {
        const taxable = Math.max(0, subtotalCents - discountCents);
        taxCents = Math.round(taxable * parseFloat(req.body.tax_rate));
      }

      const grandTotalCents = Math.max(0, subtotalCents - discountCents + taxCents);

      // 4. Insert invoice
      const invRes = await client.query(
        `INSERT INTO invoices (
           invoice_no, customer_name, subtotal, discount, tax, grand_total, status, user_id
         ) VALUES ($1, $2, $3, $4, $5, $6, 'PAID', $7)
         RETURNING *`,
        [
          invoiceNo,
          customerName,
          fromCents(subtotalCents),
          fromCents(discountCents),
          fromCents(taxCents),
          fromCents(grandTotalCents),
          req.user.id,
        ]
      );
      const invoice = invRes.rows[0];

      // 5. Insert invoice items
      const insertedItems = [];
      for (const itm of processedItems) {
        const itemRes = await client.query(
          `INSERT INTO invoice_items (
             invoice_id, product_id, batch_id, qty, unit_price, unit_cost, total
           ) VALUES ($1, $2, $3, $4, $5, $6, $7)
           RETURNING *`,
          [
            invoice.id,
            itm.product_id,
            itm.batch_id,
            itm.qty,
            itm.unit_price,
            itm.unit_cost,
            itm.total,
          ]
        );
        insertedItems.push(itemRes.rows[0]);
      }

      return {
        ...invoice,
        items: insertedItems,
        affectedProductIds,
      };
    });

    // 6. Trigger low-stock evaluation after transaction commits
    checkLowStock({ productIds: result.affectedProductIds }).catch((err) => {
      console.error('[Billing Checkout] Low-stock alert check error:', err.message);
    });

    // Remove internal tracking fields before sending response
    const { affectedProductIds: _unused, ...responsePayload } = result;
    res.status(201).json(responsePayload);
  })
);

export default router;
