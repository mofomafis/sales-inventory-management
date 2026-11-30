import assert from 'node:assert/strict';
import { createApp } from '../src/index.js';

async function api(baseUrl, path, { method = 'GET', token, body } = {}) {
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

async function run() {
  const app = createApp();
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Authenticate Admin and Staff
    const adminLogin = await api(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'admin@demo.com', password: 'admin123' },
    });
    assert.equal(adminLogin.status, 200, 'Admin login should succeed');
    const adminToken = adminLogin.data.token;

    const staffLogin = await api(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'staff@demo.com', password: 'staff123' },
    });
    assert.equal(staffLogin.status, 200, 'Staff login should succeed');
    const staffToken = staffLogin.data.token;

    console.log('✓ Auth verified: Admin and Staff logged in');

    // 2. Test GET /api/analytics/sales-trend (daily, weekly, monthly)
    console.log('\nTesting /api/analytics/sales-trend...');
    const dailyRes = await api(baseUrl, '/api/analytics/sales-trend?range=daily', { token: adminToken });
    assert.equal(dailyRes.status, 200);
    assert.ok(dailyRes.data.data.length >= 50, 'Daily sales should cover ~60 days');
    assert.ok(dailyRes.data.data[0].moving_average !== undefined, 'Moving average should be present');
    assert.equal(dailyRes.data.forecast.length, 7, 'Forecast should have 7 days');
    assert.ok(dailyRes.data.regression.slope !== undefined, 'Regression slope should be calculated');
    console.log(`✓ Daily sales trend verified: ${dailyRes.data.data.length} data points, slope: ${dailyRes.data.regression.slope}, 7-day forecast ready`);
    console.log(`  Sample day:`, JSON.stringify(dailyRes.data.data[dailyRes.data.data.length - 1]));
    console.log(`  Sample forecast day 1:`, JSON.stringify(dailyRes.data.forecast[0]));

    const weeklyRes = await api(baseUrl, '/api/analytics/sales-trend?range=weekly', { token: adminToken });
    assert.equal(weeklyRes.status, 200);
    assert.ok(weeklyRes.data.data.length >= 8, 'Weekly sales should have >= 8 weeks');
    console.log(`✓ Weekly sales trend verified: ${weeklyRes.data.data.length} weekly buckets`);

    const monthlyRes = await api(baseUrl, '/api/analytics/sales-trend?range=monthly', { token: adminToken });
    assert.equal(monthlyRes.status, 200);
    assert.ok(monthlyRes.data.data.length >= 2, 'Monthly sales should have >= 2 months');
    console.log(`✓ Monthly sales trend verified: ${monthlyRes.data.data.length} monthly buckets`);

    // 3. Test GET /api/analytics/top-products
    console.log('\nTesting /api/analytics/top-products...');
    const topRes = await api(baseUrl, '/api/analytics/top-products', { token: adminToken });
    assert.equal(topRes.status, 200);
    assert.equal(topRes.data.top_products.length, 10, 'Should return top 10 products');
    assert.ok(topRes.data.top_products[0].total_quantity >= topRes.data.top_products[9].total_quantity);
    console.log(`✓ Top 10 products verified. #1 best seller: ${topRes.data.top_products[0].name} (${topRes.data.top_products[0].total_quantity} sold, $${topRes.data.top_products[0].total_revenue})`);

    // 4. Test GET /api/analytics/category-revenue
    console.log('\nTesting /api/analytics/category-revenue...');
    const catRes = await api(baseUrl, '/api/analytics/category-revenue', { token: adminToken });
    assert.equal(catRes.status, 200);
    assert.ok(catRes.data.categories.length >= 4, 'Should have category breakdown');
    assert.ok(catRes.data.total_revenue > 0, 'Total revenue should be > 0');
    console.log(`✓ Category revenue verified: total $${catRes.data.total_revenue} across ${catRes.data.categories.length} categories`);
    for (const c of catRes.data.categories) {
      console.log(`   - ${c.category}: $${c.total_revenue} (${c.revenue_percentage}%, ${c.total_volume} units)`);
    }

    // 5. Test GET /api/analytics/profit (Admin vs Staff)
    console.log('\nTesting /api/analytics/profit...');
    const profitStaff = await api(baseUrl, '/api/analytics/profit', { token: staffToken });
    assert.equal(profitStaff.status, 403, 'Staff must be forbidden from profit endpoint');
    console.log('✓ Staff blocked from profit with 403 Forbidden');

    const profitAdmin = await api(baseUrl, '/api/analytics/profit', { token: adminToken });
    assert.equal(profitAdmin.status, 200, 'Admin can access profit');
    assert.ok(profitAdmin.data.total_revenue > 0);
    assert.ok(profitAdmin.data.total_cost > 0);
    assert.ok(profitAdmin.data.gross_profit > 0);
    assert.ok(profitAdmin.data.margin_percentage > 0);
    console.log(`✓ Admin profit verified: Revenue $${profitAdmin.data.total_revenue}, Cost $${profitAdmin.data.total_cost}, Profit $${profitAdmin.data.gross_profit}, Margin ${profitAdmin.data.margin_percentage}%`);

    // 6. Test GET /api/analytics/low-stock (EOQ)
    console.log('\nTesting /api/analytics/low-stock...');
    const lowStockRes = await api(baseUrl, '/api/analytics/low-stock', { token: adminToken });
    assert.equal(lowStockRes.status, 200);
    assert.ok(lowStockRes.data.count >= 5 && lowStockRes.data.count <= 6, `Should have 5-6 low-stock items, found ${lowStockRes.data.count}`);
    for (const item of lowStockRes.data.low_stock_products) {
      assert.ok(item.current_stock <= item.reorder_level);
      assert.ok(item.eoq > 0, 'EOQ should be > 0');
      assert.ok(item.suggested_reorder_qty > 0, 'Suggested reorder qty should be > 0');
      console.log(`   * ${item.sku}: ${item.name} | Stock: ${item.current_stock} <= ${item.reorder_level} | Daily Demand (D): ${item.avg_daily_demand} | Lead: ${item.lead_time_days}d | EOQ: ${item.eoq} | Suggested Reorder: ${item.suggested_reorder_qty}`);
    }
    console.log(`✓ Low stock analytics & EOQ calculation verified for all ${lowStockRes.data.count} items`);

    console.log('\n=== ALL ANALYTICS ENDPOINT TESTS PASSED CLEANLY! ===\n');
  } finally {
    server.close();
  }
}

run().catch((err) => {
  console.error('Test failed:', err);
  process.exit(1);
});
