import assert from 'node:assert/strict';
import { createApp } from '../src/index.js';
import { pool } from '../src/db.js';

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
  let createdProductId = null;
  let adminToken = '';

  try {
    // 1. Login as both Admin and Staff
    const adminLogin = await api(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'admin@demo.com', password: 'admin123' },
    });
    assert.equal(adminLogin.status, 200, 'Admin login must succeed');
    assert.equal(adminLogin.data.user.role, 'admin');
    adminToken = adminLogin.data.token;

    const staffLogin = await api(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'staff@demo.com', password: 'staff123' },
    });
    assert.equal(staffLogin.status, 200, 'Staff login must succeed');
    assert.equal(staffLogin.data.user.role, 'staff');
    const staffToken = staffLogin.data.token;
    console.log('✓ Step 1: Admin & Staff login verified');

    // 2. Verify seeded catalog & Staff cannot see cost
    const staffList = await api(baseUrl, '/api/products?limit=5', { token: staffToken });
    assert.equal(staffList.status, 200);
    assert.ok(staffList.data.total >= 40, 'Seed should contain at least 40 products');
    assert.equal('cost' in staffList.data.items[0], false, 'Staff must not see product cost');

    const adminList = await api(baseUrl, '/api/products?limit=5', { token: adminToken });
    assert.equal('cost' in adminList.data.items[0], true, 'Admin must see product cost');

    // 3. Add a new product
    const sku = `VERIFY-${Date.now()}`;
    const created = await api(baseUrl, '/api/products', {
      method: 'POST',
      token: adminToken,
      body: {
        sku,
        name: 'Day 1 Verification Item',
        category: 'Pantry & Consumables',
        price: '25.00',
        cost: '12.50',
        reorder_level: 5,
      },
    });
    assert.equal(created.status, 201, `Add product failed: ${JSON.stringify(created.data)}`);
    createdProductId = created.data.id;

    // Staff must be blocked from deleting products
    const staffDel = await api(baseUrl, `/api/products/${createdProductId}`, {
      method: 'DELETE',
      token: staffToken,
    });
    assert.equal(staffDel.status, 403, 'Staff must be forbidden from deleting products');
    console.log('✓ Step 2: Add product, search/list, and role guards verified');

    // 4. Stock-in two batches (later expiry first, earlier expiry second) to prove FEFO
    const batchLater = await api(baseUrl, '/api/stock/in', {
      method: 'POST',
      token: adminToken,
      body: {
        product_id: createdProductId,
        batch_no: `${sku}-LATER`,
        qty: 5,
        cost: '12.50',
        expiry_date: '2028-12-31',
        ref: 'PO-VERIFY-1',
      },
    });
    assert.equal(batchLater.status, 201);

    const batchSooner = await api(baseUrl, '/api/stock/in', {
      method: 'POST',
      token: staffToken,
      body: {
        product_id: createdProductId,
        batch_no: `${sku}-SOONER`,
        qty: 4,
        cost: '12.00',
        expiry_date: '2027-03-01',
        ref: 'PO-VERIFY-2',
      },
    });
    assert.equal(batchSooner.status, 201);
    assert.equal(batchSooner.data.new_stock, 9);

    // 5. Stock-out 6 units -> must take all 4 from SOONER batch, then 2 from LATER batch (FEFO)
    const stockOut = await api(baseUrl, '/api/stock/out', {
      method: 'POST',
      token: adminToken,
      body: { product_id: createdProductId, qty: 6, ref: 'OUT-VERIFY-FEFO' },
    });
    assert.equal(stockOut.status, 201);
    assert.equal(stockOut.data.new_stock, 3);
    assert.equal(stockOut.data.deductions[0].batch_no, `${sku}-SOONER`);
    assert.equal(stockOut.data.deductions[0].qty, 4);
    assert.equal(stockOut.data.deductions[1].batch_no, `${sku}-LATER`);
    assert.equal(stockOut.data.deductions[1].qty, 2);

    // 6. Over-deducting must fail with 409 and never make stock negative
    const overOut = await api(baseUrl, '/api/stock/out', {
      method: 'POST',
      token: adminToken,
      body: { product_id: createdProductId, qty: 10, ref: 'OUT-TOO-MUCH' },
    });
    assert.equal(overOut.status, 409, 'Over-deduction must return 409');

    // 7. Movement log must contain both IN entries and both OUT entries
    const movements = await api(baseUrl, `/api/stock/movements?product_id=${createdProductId}`, {
      token: adminToken,
    });
    assert.equal(movements.status, 200);
    assert.equal(movements.data.total, 4, 'Expected 2 IN + 2 OUT movement rows');
    console.log('✓ Step 3: Stock-in, FEFO stock-out, negative-stock guard, and movement log verified');
  } finally {
    if (createdProductId && adminToken) {
      await api(baseUrl, `/api/products/${createdProductId}`, {
        method: 'DELETE',
        token: adminToken,
      });
    }
    server.close();
    await pool.end();
  }
}

run()
  .then(() => console.log('\nALL DAY 1 VERIFICATION CHECKS PASSED!'))
  .catch((err) => {
    console.error('\nVerification failed:', err);
    process.exit(1);
  });
