import cron from 'node-cron';
import { query } from '../db.js';

/**
 * Stubbed email notifier service interface.
 * Logs clean, structured alerts to console simulating transactional email dispatch.
 */
export const emailNotifier = {
  async sendLowStockAlert(items) {
    if (!items || items.length === 0) return;

    console.log('\n================== [STOCKPULSE ALERT SERVICE] ==================');
    console.log(`[ALERT] Low-Stock Notification Triggered for ${items.length} product(s) at ${new Date().toISOString()}`);
    console.log('Recipient: inventory-alerts@stockpulse.local (Stubbed SMTP)');
    console.log('----------------------------------------------------------------');
    items.forEach((item, index) => {
      const ropText = item.rop ? ` | Calculated ROP: ${item.rop}` : '';
      console.log(
        `  ${index + 1}. [${item.sku}] ${item.name}` +
        `\n     Current Stock: ${item.stock} | Reorder Level: ${item.reorder_level}${ropText}` +
        `\n     Supplier: ${item.supplier_name || 'N/A'} (Lead time: ${item.lead_time_days || 7} days)`
      );
    });
    console.log('================================================================\n');
  },
};

/**
 * Evaluates low stock for specific products or all products across the catalog.
 * Triggered automatically after checkout / stock deductions and periodically by cron.
 *
 * Checks:
 * 1. stock <= reorder_level
 * 2. stock <= ROP = (avg_daily_demand * lead_time) + safety_stock
 */
export async function checkLowStock({ productIds = null } = {}) {
  try {
    let whereClause = '';
    const params = [];

    if (productIds && productIds.length > 0) {
      whereClause = 'WHERE p.id = ANY($1)';
      params.push(productIds);
    }

    const sql = `
      WITH recent_sales AS (
        SELECT 
          product_id,
          COALESCE(ROUND(SUM(qty)::numeric / 30.0, 2), 0) AS avg_daily_demand
        FROM stock_movements
        WHERE type = 'OUT' AND created_at >= NOW() - INTERVAL '30 days'
        GROUP BY product_id
      )
      SELECT 
        p.id,
        p.sku,
        p.name,
        p.stock,
        p.reorder_level,
        COALESCE(s.name, 'Unassigned') AS supplier_name,
        COALESCE(s.lead_time_days, 7) AS lead_time_days,
        COALESCE(rs.avg_daily_demand, 0.5) AS avg_daily_demand
      FROM products p
      LEFT JOIN suppliers s ON p.supplier_id = s.id
      LEFT JOIN recent_sales rs ON rs.product_id = p.id
      ${whereClause}
      ORDER BY p.stock ASC
    `;

    const { rows } = await query(sql, params);

    const lowStockItems = [];
    const safetyStock = 5;

    for (const row of rows) {
      const dailyDemand = parseFloat(row.avg_daily_demand) || 0.5;
      const leadTime = parseInt(row.lead_time_days, 10) || 7;
      const rop = Math.ceil(dailyDemand * leadTime) + safetyStock;
      const isLowByReorderLevel = row.stock <= row.reorder_level;
      const isLowByROP = row.stock <= rop;

      if (isLowByReorderLevel || isLowByROP) {
        lowStockItems.push({
          ...row,
          rop,
          safety_stock: safetyStock,
          is_low_reorder: isLowByReorderLevel,
          is_low_rop: isLowByROP,
        });
      }
    }

    if (lowStockItems.length > 0) {
      await emailNotifier.sendLowStockAlert(lowStockItems);
    }

    return lowStockItems;
  } catch (err) {
    console.error('[Alert Service] Low stock check failed:', err.message);
    return [];
  }
}

let cronTask = null;

/**
 * Initializes hourly node-cron low-stock monitor
 */
export function startLowStockCron() {
  if (cronTask) return;
  // Run once an hour at minute 0
  cronTask = cron.schedule('0 * * * *', async () => {
    console.log('[CRON] Running hourly low-stock audit...');
    await checkLowStock();
  });
  console.log('[Alert Service] Hourly low-stock cron monitor scheduled (0 * * * *)');
}

export function stopLowStockCron() {
  if (cronTask) {
    cronTask.stop();
    cronTask = null;
  }
}
