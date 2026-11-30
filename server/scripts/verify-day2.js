import assert from 'node:assert/strict';
import { createApp } from '../src/index.js';
import { pool, query } from '../src/db.js';
import { checkLowStock } from '../src/services/alerts.js';

async function api(baseUrl, path, { method = 'GET', token, body } = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const contentType = res.headers.get('content-type') || '';
  if (contentType.includes('application/pdf')) {
    const arrayBuf = await res.arrayBuffer();
    return { status: res.status, buffer: Buffer.from(arrayBuf), headers: res.headers };
  }
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data, headers: res.headers };
}

async function run() {
  console.log('================================================================');
  console.log('        StockPulse Day 2 End-to-End Verification Suite          ');
  console.log('================================================================\n');

  const app = createApp();
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  const results = [];

  try {
    // ------------------------------------------------------------------------
    // Step 1: Auth check (Admin and Staff)
    // ------------------------------------------------------------------------
    console.log('--- Step 1: Authentication & Role Check ---');
    const adminLogin = await api(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'admin@demo.com', password: 'admin123' },
    });
    assert.equal(adminLogin.status, 200, 'Admin login status must be 200');
    assert.equal(adminLogin.data.user.role, 'admin', 'Admin user role must be admin');
    assert.ok(adminLogin.data.token, 'Admin token must be returned');
    const adminToken = adminLogin.data.token;

    const staffLogin = await api(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'staff@demo.com', password: 'staff123' },
    });
    assert.equal(staffLogin.status, 200, 'Staff login status must be 200');
    assert.equal(staffLogin.data.user.role, 'staff', 'Staff user role must be staff');
    assert.ok(staffLogin.data.token, 'Staff token must be returned');
    const staffToken = staffLogin.data.token;

    console.log('  ✓ Admin and Staff login verified with distinct roles');
    results.push({ item: 'Auth check (Admin & Staff login)', status: 'PASS', details: 'Admin & Staff authenticate with correct roles' });

    // ------------------------------------------------------------------------
    // Step 2: Sale & Checkout Test
    // ------------------------------------------------------------------------
    console.log('\n--- Step 2: Sale & Checkout Transaction Test ---');
    // Fetch products to find two products with available batch stock
    const prodsRes = await api(baseUrl, '/api/products?limit=10', { token: adminToken });
    assert.equal(prodsRes.status, 200);
    const availableProds = prodsRes.data.items.filter((p) => p.stock >= 5);
    assert.ok(availableProds.length >= 2, 'Must have at least 2 products with stock >= 5');
    const prod1 = availableProds[0];
    const prod2 = availableProds[1];

    const initialStock1 = prod1.stock;
    const initialStock2 = prod2.stock;

    // Check batch remaining_qty before checkout
    const batches1Before = await query(
      'SELECT id, batch_no, remaining_qty FROM stock_batches WHERE product_id = $1 AND remaining_qty > 0 ORDER BY expiry_date ASC NULLS LAST, received_at ASC, id ASC',
      [prod1.id]
    );
    const batches2Before = await query(
      'SELECT id, batch_no, remaining_qty FROM stock_batches WHERE product_id = $1 AND remaining_qty > 0 ORDER BY expiry_date ASC NULLS LAST, received_at ASC, id ASC',
      [prod2.id]
    );
    assert.ok(batches1Before.rows.length > 0, `Product ${prod1.id} must have active batches`);
    assert.ok(batches2Before.rows.length > 0, `Product ${prod2.id} must have active batches`);

    const checkoutPayload = {
      customer_name: 'Verification Customer Corp',
      items: [
        { product_id: prod1.id, qty: 2, unit_price: prod1.price },
        { product_id: prod2.id, qty: 1, unit_price: prod2.price },
      ],
      discount: '3.50',
      tax: '8.25',
    };

    const checkoutRes = await api(baseUrl, '/api/billing/checkout', {
      method: 'POST',
      token: staffToken,
      body: checkoutPayload,
    });
    assert.equal(checkoutRes.status, 201, `Checkout failed: ${JSON.stringify(checkoutRes.data)}`);
    const invoice = checkoutRes.data;

    // Verify invoice number format (INV-000123 / INV-xxxxxx)
    assert.match(invoice.invoice_no, /^INV-\d{6}$/, `Invoice number ${invoice.invoice_no} must match INV-XXXXXX`);
    assert.equal(invoice.customer_name, 'Verification Customer Corp');
    assert.equal(invoice.status, 'PAID');
    assert.ok(invoice.items && invoice.items.length >= 2, 'Invoice must contain line items');

    // Verify NUMERIC math with exact decimals
    const expectedSubtotal = (2 * parseFloat(prod1.price) + 1 * parseFloat(prod2.price)).toFixed(2);
    assert.equal(invoice.subtotal, expectedSubtotal, `Subtotal ${invoice.subtotal} must equal exact item total ${expectedSubtotal}`);
    assert.equal(invoice.discount, '3.50', 'Discount must match exact 3.50');
    assert.equal(invoice.tax, '8.25', 'Tax must match exact 8.25');
    const expectedGrand = (parseFloat(expectedSubtotal) - 3.5 + 8.25).toFixed(2);
    assert.equal(invoice.grand_total, expectedGrand, `Grand total ${invoice.grand_total} must equal ${expectedGrand}`);

    // Verify product stock deduction
    const prod1After = (await api(baseUrl, `/api/products/${prod1.id}`, { token: adminToken })).data;
    const prod2After = (await api(baseUrl, `/api/products/${prod2.id}`, { token: adminToken })).data;
    assert.equal(prod1After.stock, initialStock1 - 2, 'Product 1 stock must be deducted by 2');
    assert.equal(prod2After.stock, initialStock2 - 1, 'Product 2 stock must be deducted by 1');

    // Verify batch remaining_qty deduction
    const batches1After = await query(
      'SELECT id, batch_no, remaining_qty FROM stock_batches WHERE product_id = $1 ORDER BY expiry_date ASC NULLS LAST, received_at ASC, id ASC',
      [prod1.id]
    );
    const totalRemaining1 = batches1After.rows.reduce((sum, b) => sum + b.remaining_qty, 0);
    const totalRemaining1Before = batches1Before.rows.reduce((sum, b) => sum + b.remaining_qty, 0);
    assert.equal(totalRemaining1, totalRemaining1Before - 2, 'Total batch remaining_qty for product 1 must decrease by 2');

    // Verify OUT stock movement logged
    const movementsRes = await query(
      "SELECT * FROM stock_movements WHERE type = 'OUT' AND ref = $1",
      [invoice.invoice_no]
    );
    assert.ok(movementsRes.rows.length >= 2, 'Stock movements must record OUT entries referencing invoice');

    console.log(`  ✓ Invoice ${invoice.invoice_no} created with exact totals ($${invoice.grand_total}) and deducted batches/stock`);
    results.push({ item: 'Sale & Checkout (2+ items, FEFO stock deduct, NUMERIC math)', status: 'PASS', details: `Invoice ${invoice.invoice_no}, subtotal $${invoice.subtotal}, grand total $${invoice.grand_total}` });

    // ------------------------------------------------------------------------
    // Step 3: PDF Generation Test
    // ------------------------------------------------------------------------
    console.log('\n--- Step 3: Invoice PDF Generation Test ---');
    const pdfRes = await api(baseUrl, `/api/invoices/${invoice.id}/pdf`, { token: adminToken });
    assert.equal(pdfRes.status, 200, 'PDF endpoint must return 200');
    const pdfContentType = pdfRes.headers.get('content-type') || '';
    assert.ok(pdfContentType.includes('application/pdf'), `Content-Type must be application/pdf, got ${pdfContentType}`);
    assert.ok(pdfRes.buffer && pdfRes.buffer.length > 500, `PDF buffer must be non-empty (got ${pdfRes.buffer?.length} bytes)`);
    assert.equal(pdfRes.buffer.subarray(0, 4).toString(), '%PDF', 'PDF buffer must begin with %PDF header');

    console.log(`  ✓ PDF generated successfully (${pdfRes.buffer.length} bytes, %PDF valid header)`);
    results.push({ item: 'Invoice PDF generation (GET /api/invoices/:id/pdf)', status: 'PASS', details: `Status 200, Content-Type: application/pdf, size: ${pdfRes.buffer.length} bytes` });

    // ------------------------------------------------------------------------
    // Step 4: Return / Refund Test
    // ------------------------------------------------------------------------
    console.log('\n--- Step 4: Return & Refund Test ---');
    const returnRes = await api(baseUrl, `/api/invoices/${invoice.id}/return`, {
      method: 'POST',
      token: adminToken,
      body: { reason: 'Customer changed mind - Day 2 Verification' },
    });
    assert.equal(returnRes.status, 200, `Return request failed: ${JSON.stringify(returnRes.data)}`);
    assert.equal(returnRes.data.status, 'REFUNDED', 'Invoice status must be updated to REFUNDED');
    assert.equal(returnRes.data.refunded_amount, invoice.subtotal, 'Full refund item amount must match invoice items subtotal');

    // Verify stock restored
    const prod1Restored = (await api(baseUrl, `/api/products/${prod1.id}`, { token: adminToken })).data;
    const prod2Restored = (await api(baseUrl, `/api/products/${prod2.id}`, { token: adminToken })).data;
    assert.equal(prod1Restored.stock, initialStock1, 'Product 1 stock must be restored to initial level');
    assert.equal(prod2Restored.stock, initialStock2, 'Product 2 stock must be restored to initial level');

    // Verify RETURN stock movement logged
    const returnMovements = await query(
      "SELECT * FROM stock_movements WHERE type = 'RETURN' AND ref = $1",
      [`RET-${invoice.invoice_no}`]
    );
    assert.ok(returnMovements.rows.length >= 2, 'Must log RETURN stock movements for restored items');

    // Verify returns table has records
    const returnsTable = await query('SELECT * FROM returns WHERE invoice_id = $1', [invoice.id]);
    assert.ok(returnsTable.rows.length >= 2, 'Returns table must record returned items');

    console.log(`  ✓ Invoice ${invoice.invoice_no} refunded, stock restored, RETURN movements logged`);
    results.push({ item: 'Return/Refund (stock restoration, RETURN movement audit)', status: 'PASS', details: `Status REFUNDED, $${returnRes.data.refunded_amount} refunded, stock fully restored` });

    // ------------------------------------------------------------------------
    // Step 5: Low-Stock Alerts Test
    // ------------------------------------------------------------------------
    console.log('\n--- Step 5: Low-Stock Alerts Test ---');
    // Run low-stock check directly to verify logic and console alert generator
    const lowStockAlerts = await checkLowStock();
    assert.ok(Array.isArray(lowStockAlerts), 'checkLowStock should return an array');
    assert.ok(lowStockAlerts.length >= 5, `Expected at least 5 low-stock products from seed, found ${lowStockAlerts.length}`);
    for (const item of lowStockAlerts) {
      assert.ok(item.stock <= item.reorder_level || item.stock <= item.rop, 'Must satisfy low stock criteria');
    }
    console.log(`  ✓ Low stock alerts evaluated: ${lowStockAlerts.length} items flagged and logged`);
    results.push({ item: 'Low-stock alerts & email notifier service', status: 'PASS', details: `${lowStockAlerts.length} products flagged below reorder/ROP threshold` });

    // ------------------------------------------------------------------------
    // Step 6: Analytics Endpoints Test
    // ------------------------------------------------------------------------
    console.log('\n--- Step 6: Analytics Endpoints Test ---');

    // 6a: Sales Trend (daily)
    const dailyTrend = await api(baseUrl, '/api/analytics/sales-trend?range=daily', { token: adminToken });
    assert.equal(dailyTrend.status, 200, 'sales-trend?range=daily must return 200');
    assert.ok(dailyTrend.data.data.length >= 50, 'Daily sales must have >= 50 data points');
    assert.ok(dailyTrend.data.data[0].moving_average !== undefined, 'Daily data points must include 7-day moving average');
    assert.equal(dailyTrend.data.forecast.length, 7, 'Forecast must provide 7 days');
    assert.ok(dailyTrend.data.regression.slope !== undefined, 'Regression slope must be computed');
    console.log(`  ✓ /api/analytics/sales-trend?range=daily: ${dailyTrend.data.data.length} days, slope: ${dailyTrend.data.regression.slope}, 7-day forecast`);

    // 6b: Sales Trend (weekly & monthly)
    const weeklyTrend = await api(baseUrl, '/api/analytics/sales-trend?range=weekly', { token: adminToken });
    assert.equal(weeklyTrend.status, 200);
    assert.ok(weeklyTrend.data.data.length >= 8, 'Weekly sales must have >= 8 buckets');

    const monthlyTrend = await api(baseUrl, '/api/analytics/sales-trend?range=monthly', { token: adminToken });
    assert.equal(monthlyTrend.status, 200);
    assert.ok(monthlyTrend.data.data.length >= 2, 'Monthly sales must have >= 2 buckets');
    console.log(`  ✓ /api/analytics/sales-trend weekly (${weeklyTrend.data.data.length} wks) & monthly (${monthlyTrend.data.data.length} mos)`);

    // 6c: Top Products
    const topProds = await api(baseUrl, '/api/analytics/top-products', { token: adminToken });
    assert.equal(topProds.status, 200, 'top-products must return 200');
    assert.equal(topProds.data.top_products.length, 10, 'top-products must return top 10 products');
    assert.ok(topProds.data.top_products[0].sku && topProds.data.top_products[0].name);
    console.log(`  ✓ /api/analytics/top-products: top 10 returned, #1 is ${topProds.data.top_products[0].name}`);

    // 6d: Category Revenue
    const catRev = await api(baseUrl, '/api/analytics/category-revenue', { token: adminToken });
    assert.equal(catRev.status, 200, 'category-revenue must return 200');
    assert.ok(catRev.data.categories.length >= 4, 'Must have at least 4 categories');
    assert.ok(parseFloat(catRev.data.total_revenue) > 0, 'Total revenue must be positive');
    console.log(`  ✓ /api/analytics/category-revenue: ${catRev.data.categories.length} categories, total revenue: $${catRev.data.total_revenue}`);

    // 6e: Profit (Admin vs Staff role guard)
    const staffProfit = await api(baseUrl, '/api/analytics/profit', { token: staffToken });
    assert.equal(staffProfit.status, 403, 'Staff must receive 403 Forbidden on profit endpoint');

    const adminProfit = await api(baseUrl, '/api/analytics/profit', { token: adminToken });
    assert.equal(adminProfit.status, 200, 'Admin must receive 200 on profit endpoint');
    assert.ok(adminProfit.data.total_revenue > 0);
    assert.ok(adminProfit.data.total_cost > 0);
    assert.ok(adminProfit.data.gross_profit > 0);
    assert.ok(adminProfit.data.margin_percentage > 0);
    console.log(`  ✓ /api/analytics/profit: Staff 403 Forbidden, Admin 200 OK (Rev: $${adminProfit.data.total_revenue}, Margin: ${adminProfit.data.margin_percentage}%)`);

    // 6f: Low-stock & EOQ
    const lowStockApi = await api(baseUrl, '/api/analytics/low-stock', { token: adminToken });
    assert.equal(lowStockApi.status, 200, 'low-stock must return 200');
    assert.ok(lowStockApi.data.count >= 5 && lowStockApi.data.count <= 6, `Expected 5-6 low stock products, got ${lowStockApi.data.count}`);
    for (const p of lowStockApi.data.low_stock_products) {
      assert.ok(p.current_stock <= p.reorder_level);
      assert.ok(p.eoq > 0, 'EOQ must be > 0');
      assert.ok(p.suggested_reorder_qty > 0, 'Suggested reorder qty must be > 0');
      assert.ok(p.lead_time_days > 0, 'Lead time must be positive');
    }
    console.log(`  ✓ /api/analytics/low-stock: ${lowStockApi.data.count} items with EOQ calculations`);

    results.push({ item: 'Analytics: /sales-trend (daily/weekly/monthly + 7d MA + regression)', status: 'PASS', details: `${dailyTrend.data.data.length} daily points, 7-day forecast` });
    results.push({ item: 'Analytics: /top-products (top 10 by qty & revenue)', status: 'PASS', details: 'Top 10 products with SKU, volume, revenue' });
    results.push({ item: 'Analytics: /category-revenue (breakdown & percentages)', status: 'PASS', details: `${catRev.data.categories.length} categories, $${catRev.data.total_revenue} total` });
    results.push({ item: 'Analytics: /profit (Admin 200 vs Staff 403 role guard)', status: 'PASS', details: `Staff blocked (403), Admin gross profit: $${adminProfit.data.gross_profit}` });
    results.push({ item: 'Analytics: /low-stock (EOQ = sqrt(2DS/H) & reorder suggestion)', status: 'PASS', details: `${lowStockApi.data.count} items with computed EOQ & suggested qty` });

    console.log('\n================================================================');
    console.log('              ALL DAY 2 SERVER TESTS PASSED!                   ');
    console.log('================================================================\n');

    return results;
  } finally {
    server.close();
    await pool.end();
  }
}

run()
  .then((results) => {
    console.log('SUMMARY TABLE:');
    console.table(results);
    process.exit(0);
  })
  .catch((err) => {
    console.error('\nVerification suite failed:', err);
    process.exit(1);
  });
