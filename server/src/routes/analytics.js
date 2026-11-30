import { Router } from 'express';
import { query } from '../db.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { streamAnalyticsReportPdf } from '../utils/pdf.js';
import { asyncHandler, HttpError, optionalDate, requireInt } from '../utils/validate.js';

const router = Router();
router.use(requireAuth);

function parseDateRange(reqQuery) {
  const startDate = optionalDate(reqQuery?.startDate, 'startDate');
  const endDate = optionalDate(reqQuery?.endDate, 'endDate');
  if (startDate && endDate && startDate > endDate) {
    throw new HttpError(400, 'startDate must be on or before endDate');
  }
  return { startDate, endDate };
}

function buildDateConditions(alias, startDate, endDate, params) {
  const col = alias ? `${alias}.created_at` : 'created_at';
  const conditions = [];
  if (startDate) {
    params.push(startDate);
    conditions.push(`${col} >= $${params.length}::date`);
  }
  if (endDate) {
    params.push(endDate);
    conditions.push(`${col} < ($${params.length}::date + INTERVAL '1 day')`);
  }
  return conditions;
}

function parsePositiveNumber(raw, field, { min = 0.0001, max = 1_000_000 } = {}) {
  const n = Number(raw);
  if (!Number.isFinite(n) || n < min || n > max) {
    throw new HttpError(400, `${field} must be a number between ${min} and ${max}`);
  }
  return n;
}

function csvEscape(val) {
  const str = val === null || val === undefined ? '' : String(val);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function csvRow(cells) {
  return cells.map(csvEscape).join(',');
}

async function fetchSummaryData(isAdmin) {
  const todayRes = await query(
    `SELECT
       COALESCE(SUM(grand_total), 0)::numeric(12,2) AS today_sales,
       COUNT(*)::int AS today_orders
     FROM invoices
     WHERE status != 'REFUNDED'
       AND created_at >= DATE_TRUNC('day', NOW())`
  );

  const invRes = await query(
    `SELECT
       COALESCE(SUM(stock * cost), 0)::numeric(12,2) AS total_stock_value,
       COUNT(*) FILTER (WHERE stock <= reorder_level)::int AS low_stock_count
     FROM products`
  );

  const summary = {
    today_sales: Number(todayRes.rows[0]?.today_sales || 0),
    today_orders: Number(todayRes.rows[0]?.today_orders || 0),
    total_stock_value: Number(invRes.rows[0]?.total_stock_value || 0),
    low_stock_count: Number(invRes.rows[0]?.low_stock_count || 0),
  };

  if (isAdmin) {
    const profit = await fetchProfitData({});
    summary.gross_profit = profit.gross_profit;
    summary.profit_margin = profit.margin_percentage;
  }

  return summary;
}

async function fetchTopProductsData({ startDate, endDate, limit = 10 }) {
  const params = [];
  const dateConds = buildDateConditions('i', startDate, endDate, params);
  const extraWhere = dateConds.length ? `AND ${dateConds.join(' AND ')}` : '';
  params.push(limit);

  const { rows } = await query(
    `SELECT 
       p.id,
       p.name,
       p.sku,
       p.category,
       COALESCE(SUM(ii.qty), 0)::int AS total_quantity,
       COALESCE(SUM(ii.total), 0)::numeric(12,2) AS total_revenue
     FROM invoice_items ii
     JOIN products p ON p.id = ii.product_id
     JOIN invoices i ON i.id = ii.invoice_id
     WHERE i.status != 'REFUNDED'
       ${extraWhere}
     GROUP BY p.id, p.name, p.sku, p.category
     ORDER BY total_quantity DESC, total_revenue DESC
     LIMIT $${params.length}`,
    params
  );

  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    sku: r.sku,
    category: r.category,
    total_quantity: Number(r.total_quantity),
    total_revenue: Number(r.total_revenue),
  }));
}

async function fetchCategoryRevenueData({ startDate, endDate }) {
  const params = [];
  const dateConds = buildDateConditions('i', startDate, endDate, params);
  const extraWhere = dateConds.length ? `AND ${dateConds.join(' AND ')}` : '';

  const { rows } = await query(
    `SELECT 
       p.category,
       COALESCE(SUM(ii.qty), 0)::int AS total_volume,
       COALESCE(SUM(ii.total), 0)::numeric(12,2) AS total_revenue
     FROM invoice_items ii
     JOIN products p ON p.id = ii.product_id
     JOIN invoices i ON i.id = ii.invoice_id
     WHERE i.status != 'REFUNDED'
       ${extraWhere}
     GROUP BY p.category
     ORDER BY total_revenue DESC`,
    params
  );

  const totalRevenueSum = rows.reduce((sum, r) => sum + Number(r.total_revenue), 0);
  const totalVolumeSum = rows.reduce((sum, r) => sum + Number(r.total_volume), 0);

  const categories = rows.map((r) => {
    const revenue = Number(r.total_revenue);
    const volume = Number(r.total_volume);
    return {
      category: r.category,
      total_volume: volume,
      total_revenue: revenue,
      revenue_percentage: totalRevenueSum > 0 ? Number(((revenue / totalRevenueSum) * 100).toFixed(2)) : 0,
    };
  });

  return {
    total_revenue: Number(totalRevenueSum.toFixed(2)),
    total_volume: totalVolumeSum,
    categories,
  };
}

async function fetchProfitData({ startDate, endDate }) {
  const params = [];
  const dateConds = buildDateConditions('i', startDate, endDate, params);
  const extraWhere = dateConds.length ? `AND ${dateConds.join(' AND ')}` : '';

  const { rows } = await query(
    `SELECT 
       COALESCE(SUM(ii.total), 0)::numeric(12,2) AS total_revenue,
       COALESCE(SUM(ii.qty * ii.unit_cost), 0)::numeric(12,2) AS total_cost
     FROM invoice_items ii
     JOIN invoices i ON i.id = ii.invoice_id
     WHERE i.status != 'REFUNDED'
       ${extraWhere}`,
    params
  );

  const revenue = Number(rows[0]?.total_revenue || 0);
  const cost = Number(rows[0]?.total_cost || 0);
  const grossProfit = Number((revenue - cost).toFixed(2));
  const marginPercentage = revenue > 0 ? Number(((grossProfit / revenue) * 100).toFixed(2)) : 0;

  return {
    total_revenue: revenue,
    total_cost: cost,
    gross_profit: grossProfit,
    margin_percentage: marginPercentage,
  };
}

async function fetchLowStockData({ orderCostS = 50, holdingRate = 0.20 } = {}) {
  const salesRes = await query(
    `SELECT 
       ii.product_id,
       COALESCE(SUM(ii.qty), 0)::int AS units_sold
     FROM invoice_items ii
     JOIN invoices i ON i.id = ii.invoice_id
     WHERE i.status != 'REFUNDED'
       AND i.created_at >= NOW() - INTERVAL '60 days'
     GROUP BY ii.product_id`
  );
  const demandMap = new Map(salesRes.rows.map((r) => [r.product_id, Number(r.units_sold) / 60]));

  const { rows } = await query(
    `SELECT 
       p.id,
       p.sku,
       p.name,
       p.category,
       p.price,
       p.cost,
       p.stock,
       p.reorder_level,
       COALESCE(s.lead_time_days, 7) AS lead_time_days,
       s.name AS supplier_name
     FROM products p
     LEFT JOIN suppliers s ON s.id = p.supplier_id
     WHERE p.stock <= p.reorder_level
     ORDER BY (p.stock::float / NULLIF(p.reorder_level, 0)) ASC, p.stock ASC`
  );

  return rows.map((p) => {
    const currentStock = Number(p.stock);
    const reorderLevel = Number(p.reorder_level);
    const leadTimeDays = Number(p.lead_time_days);
    const unitCost = Number(p.cost);

    const rawD = demandMap.get(p.id) || 0;
    const D = rawD > 0 ? Number(rawD.toFixed(2)) : 0.5;
    const H = Math.max(0.5, Number((unitCost * holdingRate).toFixed(2)));
    const eoq = Math.max(1, Math.round(Math.sqrt((2 * D * orderCostS) / H)));
    const safetyStock = Math.max(2, Math.ceil(D * 3));
    const reorderPoint = Math.ceil(D * leadTimeDays + safetyStock);
    const suggestedReorderQty = Math.max(eoq, (reorderLevel - currentStock) + safetyStock);

    return {
      id: p.id,
      sku: p.sku,
      name: p.name,
      category: p.category,
      current_stock: currentStock,
      reorder_level: reorderLevel,
      avg_daily_demand: D,
      lead_time_days: leadTimeDays,
      safety_stock: safetyStock,
      order_cost_s: orderCostS,
      holding_cost_h: H,
      eoq,
      reorder_point: reorderPoint,
      suggested_reorder_qty: suggestedReorderQty,
      supplier_name: p.supplier_name,
    };
  });
}

/**
 * GET /api/analytics/summary
 * Returns today_sales, today_orders, total_stock_value (SUM(stock * cost)), low_stock_count.
 * Profit fields (gross_profit, profit_margin) are included ONLY for admin role.
 */
router.get(
  '/summary',
  asyncHandler(async (req, res) => {
    const isAdmin = req.user.role === 'admin';
    const summary = await fetchSummaryData(isAdmin);
    res.json(summary);
  })
);

/**
 * GET /api/analytics/sales-trend?range=daily|weekly|monthly&startDate=YYYY-MM-DD&endDate=YYYY-MM-DD
 * Truncates created_at to day/week/month, returns date, revenue, and total orders.
 * Computes 7-day moving average on daily revenue for trend smoothing.
 * Linear regression (least squares formula: y = mx + b) on daily sales to forecast next 7 days.
 */
router.get(
  '/sales-trend',
  asyncHandler(async (req, res) => {
    const rawRange = req.query.range !== undefined && req.query.range !== ''
      ? String(req.query.range).trim().toLowerCase()
      : 'daily';
    const truncMap = {
      daily: 'day',
      weekly: 'week',
      monthly: 'month',
    };
    const trunc = truncMap[rawRange];
    if (!trunc) {
      throw new HttpError(400, 'range must be daily, weekly, or monthly');
    }

    const { startDate, endDate } = parseDateRange(req.query);

    // 1. Fetch grouped trend according to requested range
    const trendParams = [trunc];
    const trendDateConds = buildDateConditions('', startDate, endDate, trendParams);
    const trendExtraWhere = trendDateConds.length ? `AND ${trendDateConds.join(' AND ')}` : '';

    const trendRes = await query(
      `SELECT 
         TO_CHAR(DATE_TRUNC($1, created_at), 'YYYY-MM-DD') AS date,
         COUNT(*)::int AS total_orders,
         COALESCE(SUM(grand_total), 0)::numeric(12,2) AS revenue
       FROM invoices
       WHERE status != 'REFUNDED'
         ${trendExtraWhere}
       GROUP BY DATE_TRUNC($1, created_at)
       ORDER BY DATE_TRUNC($1, created_at) ASC`,
      trendParams
    );

    const trendData = trendRes.rows.map((row) => ({
      date: row.date,
      total_orders: Number(row.total_orders),
      revenue: Number(row.revenue),
    }));

    // 2. Fetch daily series for 7-day moving average and 7-day linear regression forecast
    const dailyParams = [];
    const dailyDateConds = buildDateConditions('', startDate, endDate, dailyParams);
    const dailyExtraWhere = dailyDateConds.length ? `AND ${dailyDateConds.join(' AND ')}` : '';

    const dailyRes = await query(
      `SELECT 
         TO_CHAR(DATE_TRUNC('day', created_at), 'YYYY-MM-DD') AS date,
         COUNT(*)::int AS total_orders,
         COALESCE(SUM(grand_total), 0)::numeric(12,2) AS revenue
       FROM invoices
       WHERE status != 'REFUNDED'
         ${dailyExtraWhere}
       GROUP BY DATE_TRUNC('day', created_at)
       ORDER BY DATE_TRUNC('day', created_at) ASC`,
      dailyParams
    );

    const dailyData = dailyRes.rows.map((row) => ({
      date: row.date,
      total_orders: Number(row.total_orders),
      revenue: Number(row.revenue),
    }));

    // 3. Compute 7-day moving average on daily data
    for (let i = 0; i < dailyData.length; i++) {
      const start = Math.max(0, i - 6);
      const slice = dailyData.slice(start, i + 1);
      const sum = slice.reduce((acc, curr) => acc + curr.revenue, 0);
      dailyData[i].moving_average = Number((sum / slice.length).toFixed(2));
    }

    if (trunc === 'day') {
      const maMap = new Map(dailyData.map((d) => [d.date, d.moving_average]));
      for (const item of trendData) {
        item.moving_average = maMap.get(item.date) ?? item.revenue;
      }
    }

    // 4. Hand-written linear regression (least squares formula: y = mx + b) on daily sales
    const n = dailyData.length;
    let m = 0;
    let b = 0;

    if (n > 1) {
      let sumX = 0;
      let sumY = 0;
      let sumXY = 0;
      let sumXX = 0;

      for (let i = 0; i < n; i++) {
        const x = i;
        const y = dailyData[i].revenue;
        sumX += x;
        sumY += y;
        sumXY += x * y;
        sumXX += x * x;
      }

      const denom = n * sumXX - sumX * sumX;
      if (denom !== 0) {
        m = (n * sumXY - sumX * sumY) / denom;
        b = (sumY - m * sumX) / n;
      } else {
        b = sumY / n;
      }
    } else if (n === 1) {
      b = dailyData[0].revenue;
    }

    // 5. Forecast next 7 days using the linear regression model
    const forecast = [];
    const lastDate = dailyData.length > 0 ? new Date(dailyData[dailyData.length - 1].date) : new Date();

    for (let step = 1; step <= 7; step++) {
      const forecastX = n - 1 + step;
      const forecastVal = Math.max(0, m * forecastX + b);

      const nextDay = new Date(lastDate);
      nextDay.setUTCDate(nextDay.getUTCDate() + step);
      const nextDateStr = nextDay.toISOString().slice(0, 10);

      forecast.push({
        date: nextDateStr,
        forecast_revenue: Number(forecastVal.toFixed(2)),
      });
    }

    res.json({
      range: rawRange,
      startDate: startDate || null,
      endDate: endDate || null,
      data: trendData,
      forecast,
      regression: {
        slope: Number(m.toFixed(4)),
        intercept: Number(b.toFixed(2)),
        sample_size: n,
      },
    });
  })
);

/**
 * GET /api/analytics/top-products?startDate=YYYY-MM-DD&endDate=YYYY-MM-DD&limit=10
 * Top best-selling products by quantity and revenue with product name, SKU, category.
 */
router.get(
  '/top-products',
  asyncHandler(async (req, res) => {
    const { startDate, endDate } = parseDateRange(req.query);
    const limit =
      req.query.limit !== undefined && req.query.limit !== ''
        ? requireInt(req.query.limit, 'limit', { min: 1, max: 100 })
        : 10;

    const topProducts = await fetchTopProductsData({ startDate, endDate, limit });
    res.json({ top_products: topProducts });
  })
);

/**
 * GET /api/analytics/category-revenue?startDate=YYYY-MM-DD&endDate=YYYY-MM-DD
 * Revenue and volume breakdown grouped by category.
 */
router.get(
  '/category-revenue',
  asyncHandler(async (req, res) => {
    const { startDate, endDate } = parseDateRange(req.query);
    const result = await fetchCategoryRevenueData({ startDate, endDate });
    res.json(result);
  })
);

/**
 * GET /api/analytics/profit?startDate=YYYY-MM-DD&endDate=YYYY-MM-DD
 * Admin only (requireRole('admin')).
 */
router.get(
  '/profit',
  requireRole('admin'),
  asyncHandler(async (req, res) => {
    const { startDate, endDate } = parseDateRange(req.query);
    const profit = await fetchProfitData({ startDate, endDate });
    res.json(profit);
  })
);

/**
 * GET /api/analytics/low-stock
 * Low-stock products with current stock, reorder level, average daily demand (D),
 * supplier lead time, fixed safety stock, and EOQ = sqrt(2DS/H).
 */
router.get(
  '/low-stock',
  asyncHandler(async (req, res) => {
    const orderCostS =
      req.query.order_cost !== undefined && req.query.order_cost !== ''
        ? parsePositiveNumber(req.query.order_cost, 'order_cost', { min: 1, max: 100_000 })
        : 50;
    const holdingRate =
      req.query.holding_rate !== undefined && req.query.holding_rate !== ''
        ? parsePositiveNumber(req.query.holding_rate, 'holding_rate', { min: 0.01, max: 10 })
        : 0.20;

    const lowStockProducts = await fetchLowStockData({ orderCostS, holdingRate });
    res.json({
      count: lowStockProducts.length,
      low_stock_products: lowStockProducts,
    });
  })
);

/**
 * GET /api/analytics/export/csv
 * Generates a real CSV report containing Summary KPIs (excluding profit for Staff),
 * Top Products, Category Revenue, and Low-Stock EOQ Recommendations.
 */
router.get(
  '/export/csv',
  asyncHandler(async (req, res) => {
    const isAdmin = req.user.role === 'admin';
    const { startDate, endDate } = parseDateRange(req.query);

    const [summary, topProducts, categoryData, lowStock] = await Promise.all([
      fetchSummaryData(isAdmin),
      fetchTopProductsData({ startDate, endDate, limit: 10 }),
      fetchCategoryRevenueData({ startDate, endDate }),
      fetchLowStockData(),
    ]);

    const lines = [];
    lines.push(csvRow(['StockPulse Analytics & Inventory Report']));
    lines.push(csvRow(['Generated At', new Date().toISOString()]));
    if (startDate || endDate) {
      lines.push(csvRow(['Date Range', `${startDate || 'Start'} to ${endDate || 'Present'}`]));
    }
    lines.push('');

    // Summary KPIs
    lines.push(csvRow(['SUMMARY KPIs']));
    lines.push(csvRow(['Metric', 'Value']));
    lines.push(csvRow(["Today's Sales", summary.today_sales.toFixed(2)]));
    lines.push(csvRow(["Today's Orders", summary.today_orders]));
    lines.push(csvRow(['Total Stock Value', summary.total_stock_value.toFixed(2)]));
    lines.push(csvRow(['Low-Stock Count', summary.low_stock_count]));
    if (isAdmin && summary.gross_profit !== undefined) {
      lines.push(csvRow(['Gross Profit', summary.gross_profit.toFixed(2)]));
      lines.push(csvRow(['Profit Margin (%)', summary.profit_margin.toFixed(2)]));
    }
    lines.push('');

    // Top Products
    lines.push(csvRow(['TOP PRODUCTS']));
    lines.push(csvRow(['Rank', 'SKU', 'Name', 'Category', 'Units Sold', 'Revenue']));
    topProducts.forEach((p, idx) => {
      lines.push(csvRow([idx + 1, p.sku, p.name, p.category, p.total_quantity, p.total_revenue.toFixed(2)]));
    });
    lines.push('');

    // Category Revenue
    lines.push(csvRow(['CATEGORY REVENUE']));
    lines.push(csvRow(['Category', 'Units Sold', 'Revenue', 'Revenue Share (%)']));
    categoryData.categories.forEach((c) => {
      lines.push(csvRow([c.category, c.total_volume, c.total_revenue.toFixed(2), c.revenue_percentage.toFixed(2)]));
    });
    lines.push('');

    // Low-Stock EOQ Recommendations
    lines.push(csvRow(['LOW-STOCK EOQ RECOMMENDATIONS']));
    lines.push(
      csvRow([
        'SKU',
        'Name',
        'Category',
        'Current Stock',
        'Reorder Level',
        'Avg Daily Demand',
        'Lead Time (Days)',
        'Safety Stock',
        'EOQ',
        'Suggested Reorder Qty',
        'Supplier',
      ])
    );
    lowStock.forEach((item) => {
      lines.push(
        csvRow([
          item.sku,
          item.name,
          item.category,
          item.current_stock,
          item.reorder_level,
          item.avg_daily_demand,
          item.lead_time_days,
          item.safety_stock,
          item.eoq,
          item.suggested_reorder_qty,
          item.supplier_name || '',
        ])
      );
    });

    const csvContent = lines.join('\r\n') + '\r\n';
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="stockpulse-report.csv"');
    res.send(csvContent);
  })
);

/**
 * GET /api/analytics/export/pdf
 * Streams a clean StockPulse Analytics & Inventory Report PDF using PDFKit.
 * Profit fields are omitted for Staff.
 */
router.get(
  '/export/pdf',
  asyncHandler(async (req, res) => {
    const isAdmin = req.user.role === 'admin';
    const { startDate, endDate } = parseDateRange(req.query);

    const [summary, topProducts, lowStock] = await Promise.all([
      fetchSummaryData(isAdmin),
      fetchTopProductsData({ startDate, endDate, limit: 10 }),
      fetchLowStockData(),
    ]);

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'attachment; filename="stockpulse-report.pdf"');

    streamAnalyticsReportPdf(
      {
        isAdmin,
        startDate,
        endDate,
        summary,
        topProducts,
        lowStock,
      },
      res
    );
  })
);

export default router;
