import assert from 'node:assert/strict';

const BASE_URL = 'http://localhost:4000';

async function testSecurity() {
  console.log('=== TEST 1: Concurrency Race Condition (20 simultaneous sales on stock=5) ===');
  // 1. Login as admin FIRST before rate limiter test
  const loginRes = await fetch(`${BASE_URL}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'admin@demo.com', password: 'admin123' }),
  });
  assert.equal(loginRes.status, 200, 'Admin login must succeed before rate limiting');
  const { token } = await loginRes.json();

  // 2. Create a test product with stock 0
  const prodRes = await fetch(`${BASE_URL}/api/products`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      sku: `CONCUR-${Date.now()}`,
      name: 'Concurrency Stress Test Item',
      category: 'Electronics',
      price: '50.00',
      cost: '25.00',
      reorder_level: 2,
    }),
  });
  const product = await prodRes.json();
  console.log(`Created test product ${product.sku} (ID: ${product.id})`);

  // 3. Stock-in exactly 5 units
  const inRes = await fetch(`${BASE_URL}/api/stock/in`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      product_id: product.id,
      batch_no: `${product.sku}-B1`,
      qty: 5,
      cost: '25.00',
    }),
  });
  const inData = await inRes.json();
  console.log(`Stocked in 5 units. Starting stock: ${inData.new_stock}`);

  // 4. Fire 20 simultaneous stock-out requests of 1 unit each
  console.log('Firing 20 simultaneous stock-out requests (1 unit each)...');
  const promises = Array.from({ length: 20 }).map((_, idx) =>
    fetch(`${BASE_URL}/api/stock/out`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        product_id: product.id,
        qty: 1,
        ref: `RACE-${idx}`,
      }),
    }).then(async (r) => ({
      status: r.status,
      body: await r.json(),
    }))
  );

  const results = await Promise.all(promises);
  const successes = results.filter((r) => r.status === 201);
  const conflicts = results.filter((r) => r.status === 409);
  console.log(`Results: ${successes.length} successes (201), ${conflicts.length} conflicts (409)`);

  // 5. Verify final product stock
  const finalProdRes = await fetch(`${BASE_URL}/api/products/${product.id}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const finalProduct = await finalProdRes.json();
  console.log(`Final product stock in database: ${finalProduct.stock}`);

  assert.equal(successes.length, 5, 'Exactly 5 requests must succeed');
  assert.equal(conflicts.length, 15, 'Exactly 15 requests must be rejected with 409');
  assert.equal(finalProduct.stock, 0, 'Final stock must be exactly 0, never negative');
  console.log('✓ CONCURRENCY INTEGRITY VERIFIED: Stock never went negative under parallel load!');

  // Cleanup test product
  await fetch(`${BASE_URL}/api/products/${product.id}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${token}` },
  });

  console.log('\n=== TEST 2: Security Headers (Checking Helmet / HSTS / etc.) ===');
  const healthRes = await fetch(`${BASE_URL}/api/health`);
  console.log('Server response headers:');
  for (const [k, v] of healthRes.headers.entries()) {
    console.log(`  ${k}: ${v}`);
  }
  const hasSecurityHeaders =
    healthRes.headers.has('x-content-type-options') ||
    healthRes.headers.has('content-security-policy') ||
    healthRes.headers.has('x-frame-options');
  console.log('Has security headers (helmet):', hasSecurityHeaders);

  console.log('\n=== TEST 3: Rate Limiter (Rapid bad attempts) ===');
  let got429 = false;
  for (let i = 0; i < 28; i++) {
    const res = await fetch(`${BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: `baduser${i}@demo.com`, password: 'wrongpassword' }),
    });
    if (res.status === 429) {
      got429 = true;
      console.log(`Received 429 Too Many Requests on attempt #${i + 1}`);
      break;
    }
  }
  console.log('Rate limiter triggered 429:', got429);
}

testSecurity().catch((e) => {
  console.error('Test failed:', e);
  process.exit(1);
});
