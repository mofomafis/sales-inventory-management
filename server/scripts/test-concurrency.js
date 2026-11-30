import assert from 'node:assert/strict';
import { createApp } from '../src/index.js';
import { pool, query } from '../src/db.js';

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

  let tempProductId = null;
  const createdInvoiceIds = [];

  try {
    console.log('=== StockPulse Billing Checkout Concurrency Test ===');

    // 1. Login as Admin
    const loginRes = await api(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'admin@demo.com', password: 'admin123' },
    });
    assert.equal(loginRes.status, 200, 'Admin login must succeed');
    const token = loginRes.data.token;

    // 2. Create temporary product
    const sku = `CONCUR-BILL-${Date.now()}`;
    const prodRes = await api(baseUrl, '/api/products', {
      method: 'POST',
      token,
      body: {
        sku,
        name: 'Concurrency Checkout Test Product',
        category: 'Electronics',
        price: '25.00',
        cost: '10.00',
        reorder_level: 2,
      },
    });
    assert.equal(prodRes.status, 201, 'Temp product creation must succeed');
    tempProductId = prodRes.data.id;
    console.log(`Created temp product ${sku} (id=${tempProductId})`);

    // 3. Stock in exactly 5 units in a batch
    const stockInRes = await api(baseUrl, '/api/stock/in', {
      method: 'POST',
      token,
      body: {
        product_id: tempProductId,
        batch_no: `${sku}-B1`,
        qty: 5,
        cost: '10.00',
      },
    });
    assert.equal(stockInRes.status, 201, 'Stock-in must succeed');
    assert.equal(stockInRes.data.new_stock, 5, 'Initial stock must be 5');
    console.log('Stocked in 5 units in batch');

    // 4. Fire 20 simultaneous POST /api/billing/checkout (qty: 1) via Promise.all
    console.log('Firing 20 simultaneous POST /api/billing/checkout requests (qty: 1)...');
    const requests = Array.from({ length: 20 }, (_, idx) =>
      api(baseUrl, '/api/billing/checkout', {
        method: 'POST',
        token,
        body: {
          customer_name: `Concurrent Buyer ${idx + 1}`,
          items: [{ product_id: tempProductId, qty: 1 }],
        },
      })
    );

    const results = await Promise.all(requests);
    const successes = results.filter((r) => r.status === 201);
    const conflicts = results.filter((r) => r.status === 409);
    const unexpected = results.filter((r) => r.status !== 201 && r.status !== 409);

    for (const s of successes) {
      if (s.data?.id) createdInvoiceIds.push(s.data.id);
    }

    console.log(`Results: ${successes.length} succeeded (201), ${conflicts.length} failed (409), ${unexpected.length} unexpected`);
    assert.equal(unexpected.length, 0, `Unexpected status codes: ${JSON.stringify(unexpected)}`);
    assert.equal(successes.length, 5, 'Exactly 5 checkout requests must succeed (201)');
    assert.equal(conflicts.length, 15, 'Exactly 15 checkout requests must fail (409)');

    // 5. Assert final stock is 0 (never negative)
    const finalProd = await api(baseUrl, `/api/products/${tempProductId}`, { token });
    assert.equal(finalProd.status, 200);
    assert.equal(finalProd.data.stock, 0, 'Final stock must be 0 and never negative');
    console.log(`✓ Final stock verified: ${finalProd.data.stock}`);
    console.log('✓ CONCURRENCY TEST PASSED: 5 x 201, 15 x 409, stock = 0');
  } finally {
    // Clean up created invoices, movements, batches, and temp product
    if (createdInvoiceIds.length > 0) {
      await query('DELETE FROM invoice_items WHERE invoice_id = ANY($1::int[])', [createdInvoiceIds]).catch(() => {});
      await query('DELETE FROM invoices WHERE id = ANY($1::int[])', [createdInvoiceIds]).catch(() => {});
    }
    if (tempProductId !== null) {
      await query('DELETE FROM stock_movements WHERE product_id = $1', [tempProductId]).catch(() => {});
      await query('DELETE FROM stock_batches WHERE product_id = $1', [tempProductId]).catch(() => {});
      await query('DELETE FROM products WHERE id = $1', [tempProductId]).catch(() => {});
    }
    await new Promise((resolve) => server.close(resolve));
    await pool.end();
  }
}

run().catch((err) => {
  console.error('Concurrency test failed:', err);
  process.exit(1);
});
