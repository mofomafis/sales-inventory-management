import assert from 'node:assert/strict';

const BASE_URL = process.env.API_URL || 'http://localhost:4000';
const ADMIN_EMAIL = process.env.ADMIN_EMAIL || 'admin@demo.com';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123';
const STAFF_EMAIL = process.env.STAFF_EMAIL || 'staff@demo.com';
const STAFF_PASSWORD = process.env.STAFF_PASSWORD || 'staff123';

async function api(path, { method = 'GET', token, body } = {}) {
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

const results = [];

async function runCheck(name, fn) {
  try {
    const detail = await fn();
    console.log(`PASS | ${name}${detail ? ` — ${detail}` : ''}`);
    results.push({ name, ok: true });
  } catch (err) {
    console.error(`FAIL | ${name} — ${err.message}`);
    results.push({ name, ok: false });
  }
}

async function main() {
  // Login Admin & Staff (never log tokens or passwords)
  const adminLogin = await api('/api/auth/login', {
    method: 'POST',
    body: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD },
  });
  assert.equal(adminLogin.status, 200, `Admin login failed (${adminLogin.status})`);
  const adminToken = adminLogin.data.token;

  const staffLogin = await api('/api/auth/login', {
    method: 'POST',
    body: { email: STAFF_EMAIL, password: STAFF_PASSWORD },
  });
  assert.equal(staffLogin.status, 200, `Staff login failed (${staffLogin.status})`);
  const staffToken = staffLogin.data.token;

  // 1. Auth & Role Guard
  await runCheck('Auth & Role Guard', async () => {
    const staffProfit = await api('/api/analytics/profit', { token: staffToken });
    assert.equal(staffProfit.status, 403, `Expected 403 for staff profit, got ${staffProfit.status}`);

    const staffDelete = await api('/api/products/1', { method: 'DELETE', token: staffToken });
    assert.equal(staffDelete.status, 403, `Expected 403 for staff delete, got ${staffDelete.status}`);

    const staffProd = await api('/api/products?limit=1', { token: staffToken });
    assert.equal(staffProd.status, 200);
    assert.equal('cost' in staffProd.data.items[0], false, 'Staff product response must omit cost');

    const adminProfit = await api('/api/analytics/profit', { token: adminToken });
    assert.equal(adminProfit.status, 200, `Expected 200 for admin profit, got ${adminProfit.status}`);

    return 'Staff blocked (403) on profit/delete & cost omitted; Admin allowed (200)';
  });

  // 2. FIFO / FEFO Batch Deduction Order
  await runCheck('FIFO/FEFO Batch Order', async () => {
    const sku = `VERIFY-FEFO-${Date.now()}`;
    const created = await api('/api/products', {
      method: 'POST',
      token: adminToken,
      body: {
        name: 'Verify FEFO Temp Product',
        sku,
        category: 'Electronics',
        price: '10.00',
        cost: '5.00',
        reorder_level: 2,
      },
    });
    assert.equal(created.status, 201, `Create temp product failed: ${JSON.stringify(created.data)}`);
    const productId = created.data.id;

    try {
      const batchesToAdd = [
        { batch_no: `${sku}-NOEXP`, qty: 5, expiry_date: null },
        { batch_no: `${sku}-LATE`, qty: 5, expiry_date: '2027-06-01' },
        { batch_no: `${sku}-SOON`, qty: 5, expiry_date: '2027-01-15' },
      ];
      for (const b of batchesToAdd) {
        const res = await api('/api/stock/in', {
          method: 'POST',
          token: adminToken,
          body: { product_id: productId, ...b, cost: '5.00', ref: 'VERIFY-FEFO-IN' },
        });
        assert.equal(res.status, 201, `Stock in failed: ${JSON.stringify(res.data)}`);
      }

      const outRes = await api('/api/stock/out', {
        method: 'POST',
        token: adminToken,
        body: { product_id: productId, qty: 8, ref: 'VERIFY-FEFO-OUT' },
      });
      assert.equal(outRes.status, 201, `Stock out failed: ${JSON.stringify(outRes.data)}`);
      assert.equal(outRes.data.new_stock, 7);

      const afterBatches = await api(`/api/stock/batches?product_id=${productId}&onlyActive=false`, {
        token: adminToken,
      });
      assert.equal(afterBatches.status, 200);
      const byBatch = Object.fromEntries(
        afterBatches.data.items.map((b) => [b.batch_no, b.remaining_qty])
      );
      assert.equal(byBatch[`${sku}-SOON`], 0, 'Earliest expiry batch should be depleted first');
      assert.equal(byBatch[`${sku}-LATE`], 2, 'Second expiry batch should have 2 remaining');
      assert.equal(byBatch[`${sku}-NOEXP`], 5, 'Null-expiry batch should be untouched (NULLS LAST)');

      return 'B-SOON: 5->0, B-LATE: 5->2, B-NOEXP: 5->5';
    } finally {
      await api(`/api/products/${productId}`, { method: 'DELETE', token: adminToken });
    }
  });

  // 3. 20-Way Concurrency Test
  await runCheck('20-Way Concurrency Test', async () => {
    const prodList = await api('/api/products?limit=40&sortBy=stock&sortDir=asc', { token: adminToken });
    assert.equal(prodList.status, 200);
    const target = prodList.data.items.find((p) => p.stock >= 1 && p.stock <= 10);
    assert.ok(target, 'Need a seeded product with 1..10 stock for concurrency test');

    const initialStock = target.stock;
    const expectedWins = Math.min(20, initialStock);
    const expectedConflicts = 20 - expectedWins;

    const attempts = Array.from({ length: 20 }, (_, idx) =>
      api('/api/billing/checkout', {
        method: 'POST',
        token: adminToken,
        body: {
          customer_name: `Concurrency Test ${idx + 1}`,
          items: [{ product_id: target.id, qty: 1 }],
          discount: '0.00',
          tax_rate: 0,
        },
      })
    );

    const outcomes = await Promise.all(attempts);
    const wins = outcomes.filter((r) => r.status === 201);
    const conflicts = outcomes.filter((r) => r.status === 409);
    const others = outcomes.filter((r) => r.status !== 201 && r.status !== 409);

    try {
      assert.equal(others.length, 0, `Unexpected status codes: ${others.map((o) => o.status).join(',')}`);
      assert.equal(wins.length, expectedWins, `Expected ${expectedWins} wins, got ${wins.length}`);
      assert.equal(conflicts.length, expectedConflicts, `Expected ${expectedConflicts} conflicts, got ${conflicts.length}`);

      const afterProd = await api(`/api/products/${target.id}`, { token: adminToken });
      assert.equal(afterProd.status, 200);
      assert.equal(afterProd.data.stock, 0, `Expected stock 0 after depletion, got ${afterProd.data.stock}`);
    } finally {
      // Restore stock via returns
      for (const w of wins) {
        const invItems = w.data.items || [];
        if (invItems.length > 0) {
          await api(`/api/invoices/${w.data.id}/return`, {
            method: 'POST',
            token: adminToken,
            body: {
              items: invItems.map((it) => ({
                product_id: it.product_id,
                batch_id: it.batch_id,
                qty: it.qty,
              })),
              reason: 'Verify-all concurrency cleanup',
            },
          });
        }
      }
    }

    return `${target.sku} (stock=${initialStock}): ${wins.length} x 201, ${conflicts.length} x 409, stock restored`;
  });

  // 4. Invoice NUMERIC Math (Integer Cents)
  await runCheck('Invoice NUMERIC Math', async () => {
    const prodRes = await api('/api/products?limit=40&sortBy=stock&sortDir=desc', { token: adminToken });
    assert.equal(prodRes.status, 200);
    const prod = prodRes.data.items.find((p) => p.stock >= 2);
    assert.ok(prod, 'Need a product with stock >= 2');

    const qty = 2;
    const discountStr = '10.00';
    const taxRate = 0.1;

    const unitCents = Math.round(Number(prod.price) * 100);
    const subtotalCents = unitCents * qty;
    const discountCents = 1000;
    const taxableCents = Math.max(0, subtotalCents - discountCents);
    const taxCents = Math.round(taxableCents * taxRate);
    const grandTotalCents = taxableCents + taxCents;
    const fmt = (c) => (c / 100).toFixed(2);

    const checkout = await api('/api/billing/checkout', {
      method: 'POST',
      token: adminToken,
      body: {
        customer_name: 'Verify Math Customer',
        items: [{ product_id: prod.id, qty }],
        discount: discountStr,
        tax_rate: taxRate,
      },
    });
    assert.equal(checkout.status, 201, `Checkout failed: ${JSON.stringify(checkout.data)}`);

    try {
      assert.equal(checkout.data.subtotal, fmt(subtotalCents));
      assert.equal(checkout.data.discount, fmt(discountCents));
      assert.equal(checkout.data.tax, fmt(taxCents));
      assert.equal(checkout.data.grand_total, fmt(grandTotalCents));
      return `${checkout.data.invoice_no}: subtotal=${checkout.data.subtotal}, tax=${checkout.data.tax}, grand_total=${checkout.data.grand_total}`;
    } finally {
      const invItems = checkout.data.items || [];
      if (invItems.length > 0) {
        await api(`/api/invoices/${checkout.data.id}/return`, {
          method: 'POST',
          token: adminToken,
          body: {
            items: invItems.map((it) => ({
              product_id: it.product_id,
              batch_id: it.batch_id,
              qty: it.qty,
            })),
            reason: 'Verify-all math cleanup',
          },
        });
      }
    }
  });

  // 5. Linear Regression Slope & Intercept Match
  await runCheck('Linear Regression Slope/Intercept Match', async () => {
    const res = await api('/api/analytics/sales-trend?range=daily', { token: adminToken });
    assert.equal(res.status, 200);
    const daily = res.data.data;
    assert.ok(Array.isArray(daily) && daily.length >= 2, 'Need >= 2 daily points');

    const n = daily.length;
    let sumX = 0;
    let sumY = 0;
    let sumXY = 0;
    let sumXX = 0;

    for (let x = 0; x < n; x++) {
      const y = Number(daily[x].revenue);
      sumX += x;
      sumY += y;
      sumXY += x * y;
      sumXX += x * x;
    }

    const m = (n * sumXY - sumX * sumY) / (n * sumXX - sumX * sumX);
    const b = (sumY - m * sumX) / n;

    assert.ok(
      Math.abs(Number(m.toFixed(4)) - res.data.regression.slope) <= 0.0002,
      `Slope mismatch: computed ${m.toFixed(4)} vs API ${res.data.regression.slope}`
    );
    assert.ok(
      Math.abs(Number(b.toFixed(2)) - res.data.regression.intercept) <= 0.02,
      `Intercept mismatch: computed ${b.toFixed(2)} vs API ${res.data.regression.intercept}`
    );

    const forecast = res.data.forecast;
    assert.equal(forecast.length, 7, 'Expected 7 forecast days');
    for (let step = 1; step <= 7; step++) {
      const expectedY = Number(Math.max(0, m * (n - 1 + step) + b).toFixed(2));
      assert.ok(
        Math.abs(expectedY - forecast[step - 1].forecast_revenue) <= 0.05,
        `Forecast step ${step} mismatch: ${expectedY} vs ${forecast[step - 1].forecast_revenue}`
      );
    }

    return `n=${n}, slope=${res.data.regression.slope}, intercept=${res.data.regression.intercept}`;
  });

  // 6. EOQ Formula Match
  await runCheck('EOQ Formula Match', async () => {
    const lowRes = await api('/api/analytics/low-stock', { token: adminToken });
    assert.equal(lowRes.status, 200);
    const lowItems = lowRes.data.low_stock_products || [];
    assert.ok(lowItems.length > 0, 'Expected at least 1 low-stock item');

    const item = lowItems[0];
    const prodRes = await api(`/api/products/${item.id}`, { token: adminToken });
    assert.equal(prodRes.status, 200);

    const cost = Number(prodRes.data.cost);
    const D = Number(item.avg_daily_demand);
    const S = 50;
    const H = Math.max(0.5, Number((cost * 0.2).toFixed(2)));
    const expectedEoq = Math.max(1, Math.round(Math.sqrt((2 * D * S) / H)));
    const expectedSuggested = Math.max(
      expectedEoq,
      item.reorder_level - item.current_stock + item.safety_stock
    );

    assert.equal(item.eoq, expectedEoq, `EOQ mismatch for ${item.sku}: ${expectedEoq} vs ${item.eoq}`);
    assert.equal(
      item.suggested_reorder_qty,
      expectedSuggested,
      `Suggested qty mismatch for ${item.sku}: ${expectedSuggested} vs ${item.suggested_reorder_qty}`
    );

    return `${item.sku}: D=${D}, S=${S}, H=${H}, EOQ=${item.eoq}, suggested=${item.suggested_reorder_qty}`;
  });

  const failed = results.filter((r) => !r.ok).length;
  console.log(`\nSummary: ${results.length - failed}/${results.length} checks passed.`);
  if (failed > 0) process.exit(1);
}

main().catch((err) => {
  console.error('FAIL | Fatal error:', err.message);
  process.exit(1);
});
