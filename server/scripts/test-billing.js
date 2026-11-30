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
  const contentType = res.headers.get('content-type') || '';
  if (contentType.includes('application/pdf')) {
    const arrayBuf = await res.arrayBuffer();
    return { status: res.status, buffer: Buffer.from(arrayBuf), headers: res.headers };
  }
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data, headers: res.headers };
}

async function run() {
  const app = createApp();
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    console.log('--- Testing Day 2 Billing & Invoices Endpoints ---');

    // 1. Login
    const loginRes = await api(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: { email: 'admin@demo.com', password: 'admin123' },
    });
    assert.equal(loginRes.status, 200, 'Admin login should succeed');
    const token = loginRes.data.token;
    console.log('✓ 1. Admin login succeeded');

    // 2. Fetch products to get test items
    const prodsRes = await api(baseUrl, '/api/products?limit=5', { token });
    assert.equal(prodsRes.status, 200);
    const prod1 = prodsRes.data.items[0];
    const prod2 = prodsRes.data.items[1];
    assert.ok(prod1 && prod2, 'Products should exist');
    const initialStock1 = prod1.stock;
    const initialStock2 = prod2.stock;

    // 3. Test Checkout: POST /api/billing/checkout
    const checkoutPayload = {
      customer_name: 'Acme Corp Customer',
      items: [
        { product_id: prod1.id, qty: 2, unit_price: prod1.price },
        { product_id: prod2.id, qty: 1, unit_price: prod2.price },
      ],
      discount: '5.00',
      tax: '10.00',
    };

    const checkoutRes = await api(baseUrl, '/api/billing/checkout', {
      method: 'POST',
      token,
      body: checkoutPayload,
    });

    assert.equal(checkoutRes.status, 201, `Checkout failed: ${JSON.stringify(checkoutRes.data)}`);
    const invoice = checkoutRes.data;
    assert.match(invoice.invoice_no, /^INV-\d{6}$/, 'Invoice number format must be INV-000001');
    assert.equal(invoice.customer_name, 'Acme Corp Customer');
    assert.equal(invoice.status, 'PAID');
    assert.ok(invoice.items.length >= 2, 'Should have invoice items');

    // Verify exact decimal arithmetic
    const expectedSubtotal = (2 * parseFloat(prod1.price) + 1 * parseFloat(prod2.price)).toFixed(2);
    assert.equal(invoice.subtotal, expectedSubtotal, 'Subtotal should match sum of line items');
    assert.equal(invoice.discount, '5.00', 'Discount should match');
    assert.equal(invoice.tax, '10.00', 'Tax should match');
    const expectedGrand = (parseFloat(expectedSubtotal) - 5.0 + 10.0).toFixed(2);
    assert.equal(invoice.grand_total, expectedGrand, 'Grand total should match subtotal - discount + tax');
    console.log(`✓ 2. Checkout created invoice ${invoice.invoice_no} with total $${invoice.grand_total}`);

    // Verify stock deduction
    const prod1After = (await api(baseUrl, `/api/products/${prod1.id}`, { token })).data;
    const prod2After = (await api(baseUrl, `/api/products/${prod2.id}`, { token })).data;
    assert.equal(prod1After.stock, initialStock1 - 2, 'Prod1 stock deducted by 2');
    assert.equal(prod2After.stock, initialStock2 - 1, 'Prod2 stock deducted by 1');
    console.log('✓ 3. Product stock correctly deducted in DB');

    // 4. Test List Invoices: GET /api/invoices
    const listRes = await api(baseUrl, `/api/invoices?search=${invoice.invoice_no}`, { token });
    assert.equal(listRes.status, 200);
    assert.equal(listRes.data.invoices.length, 1);
    assert.equal(listRes.data.invoices[0].invoice_no, invoice.invoice_no);
    console.log('✓ 4. Invoices list and search verified');

    // 5. Test Invoice Details: GET /api/invoices/:id
    const detailRes = await api(baseUrl, `/api/invoices/${invoice.id}`, { token });
    assert.equal(detailRes.status, 200);
    assert.equal(detailRes.data.invoice_no, invoice.invoice_no);
    assert.ok(detailRes.data.items.length >= 2);
    console.log('✓ 5. Invoice details with items verified');

    // 6. Test PDF Download: GET /api/invoices/:id/pdf
    const pdfRes = await api(baseUrl, `/api/invoices/${invoice.id}/pdf`, { token });
    assert.equal(pdfRes.status, 200);
    assert.ok(pdfRes.headers.get('content-type').includes('application/pdf'), 'Content-type must be application/pdf');
    assert.ok(pdfRes.buffer.length > 500, 'PDF buffer should be non-empty');
    assert.equal(pdfRes.buffer.subarray(0, 4).toString(), '%PDF', 'PDF buffer must start with %PDF magic bytes');
    console.log(`✓ 6. PDF generation verified (%PDF header, size: ${pdfRes.buffer.length} bytes)`);

    // 7. Test Partial and Full Return: POST /api/invoices/:id/return
    const returnRes = await api(baseUrl, `/api/invoices/${invoice.id}/return`, {
      method: 'POST',
      token,
      body: { reason: 'Customer requested refund' },
    });
    assert.equal(returnRes.status, 200, `Return failed: ${JSON.stringify(returnRes.data)}`);
    assert.equal(returnRes.data.status, 'REFUNDED');
    assert.ok(parseFloat(returnRes.data.refunded_amount) > 0);
    console.log(`✓ 7. Return processed: status ${returnRes.data.status}, refunded $${returnRes.data.refunded_amount}`);

    // Verify stock restored
    const prod1Restored = (await api(baseUrl, `/api/products/${prod1.id}`, { token })).data;
    const prod2Restored = (await api(baseUrl, `/api/products/${prod2.id}`, { token })).data;
    assert.equal(prod1Restored.stock, initialStock1, 'Prod1 stock fully restored');
    assert.equal(prod2Restored.stock, initialStock2, 'Prod2 stock fully restored');
    console.log('✓ 8. Product stock verified fully restored after return');

    console.log('\n--- ALL BILLING & INVOICE TESTS PASSED CLEANLY! ---');
  } finally {
    server.close();
    await pool.end();
  }
}

run().catch((err) => {
  console.error('Test failed:', err);
  process.exit(1);
});
