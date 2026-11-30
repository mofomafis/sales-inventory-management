import bcrypt from 'bcrypt';
import { pool, withTransaction } from '../src/db.js';

const SUPPLIERS = [
  { name: 'Apex Tech Distributors', contact_name: 'Marcus Vance', email: 'orders@apextech.demo', phone: '+1-555-0141', lead_time_days: 5 },
  { name: 'Nordic Office & Supply Co.', contact_name: 'Freja Lindqvist', email: 'sales@nordicoffice.demo', phone: '+1-555-0192', lead_time_days: 7 },
  { name: 'FreshLine Pantry Logistics', contact_name: 'Elena Morales', email: 'dispatch@freshline.demo', phone: '+1-555-0238', lead_time_days: 3 },
  { name: 'CoreNet Hardware Wholesale', contact_name: 'Devon Brooks', email: 'supply@corenet.demo', phone: '+1-555-0274', lead_time_days: 10 },
];

// 40 products across 5 categories
// 6 intentionally designed to finish below reorder_level at the end of the 60-day period
const PRODUCTS = [
  // Electronics (8) — supplier 0
  { sku: 'ELC-1001', name: '27" 4K IPS Monitor', category: 'Electronics', price: '349.00', cost: '245.00', reorder: 8, targetFinalStock: 22, sup: 0 },
  { sku: 'ELC-1002', name: 'USB-C 100W GaN Charger', category: 'Electronics', price: '59.99', cost: '31.50', reorder: 15, targetFinalStock: 42, sup: 0 },
  { sku: 'ELC-1003', name: '1080p Autofocus Webcam', category: 'Electronics', price: '79.00', cost: '44.00', reorder: 12, targetFinalStock: 5, sup: 0, lowStockTarget: true }, // LOW STOCK #1
  { sku: 'ELC-1004', name: 'Portable 1TB NVMe SSD', category: 'Electronics', price: '119.00', cost: '78.00', reorder: 10, targetFinalStock: 28, sup: 0 },
  { sku: 'ELC-1005', name: 'Noise-Canceling Headset', category: 'Electronics', price: '189.00', cost: '112.00', reorder: 10, targetFinalStock: 19, sup: 0 },
  { sku: 'ELC-1006', name: 'Bluetooth Label Printer', category: 'Electronics', price: '149.50', cost: '92.00', reorder: 8, targetFinalStock: 3, sup: 0, lowStockTarget: true }, // LOW STOCK #2
  { sku: 'ELC-1007', name: 'Smart LED Desk Lamp', category: 'Electronics', price: '49.00', cost: '26.00', reorder: 12, targetFinalStock: 34, sup: 0 },
  { sku: 'ELC-1008', name: '14" Portable USB-C Display', category: 'Electronics', price: '219.00', cost: '148.00', reorder: 6, targetFinalStock: 14, sup: 0 },

  // Accessories (8) — supplier 0
  { sku: 'ACC-2001', name: 'Mechanical Wireless Keyboard', category: 'Accessories', price: '129.00', cost: '74.00', reorder: 12, targetFinalStock: 30, sup: 0 },
  { sku: 'ACC-2002', name: 'Ergonomic Vertical Mouse', category: 'Accessories', price: '64.00', cost: '35.00', reorder: 15, targetFinalStock: 45, sup: 0 },
  { sku: 'ACC-2003', name: 'Aluminum Laptop Stand', category: 'Accessories', price: '44.99', cost: '21.00', reorder: 15, targetFinalStock: 38, sup: 0 },
  { sku: 'ACC-2004', name: '7-in-1 USB-C Hub', category: 'Accessories', price: '54.00', cost: '28.50', reorder: 14, targetFinalStock: 6, sup: 0, lowStockTarget: true }, // LOW STOCK #3
  { sku: 'ACC-2005', name: 'Braided Thunderbolt 4 Cable 2m', category: 'Accessories', price: '34.00', cost: '15.00', reorder: 20, targetFinalStock: 60, sup: 0 },
  { sku: 'ACC-2006', name: 'Wool Felt Desk Mat (XL)', category: 'Accessories', price: '29.50', cost: '12.00', reorder: 15, targetFinalStock: 41, sup: 0 },
  { sku: 'ACC-2007', name: '15" Water-Resistant Laptop Sleeve', category: 'Accessories', price: '32.00', cost: '14.50', reorder: 12, targetFinalStock: 29, sup: 0 },
  { sku: 'ACC-2008', name: 'Dual Monitor VESA Arm', category: 'Accessories', price: '95.00', cost: '52.00', reorder: 8, targetFinalStock: 18, sup: 0 },

  // Networking (8) — supplier 3
  { sku: 'NET-3001', name: 'Wi-Fi 6E Mesh Router (2-Pack)', category: 'Networking', price: '279.00', cost: '188.00', reorder: 6, targetFinalStock: 15, sup: 3 },
  { sku: 'NET-3002', name: '8-Port Gigabit PoE Switch', category: 'Networking', price: '109.00', cost: '68.00', reorder: 10, targetFinalStock: 24, sup: 3 },
  { sku: 'NET-3003', name: 'Cat6A Patch Cable 3m (10-Pack)', category: 'Networking', price: '39.00', cost: '19.50', reorder: 15, targetFinalStock: 50, sup: 3 },
  { sku: 'NET-3004', name: '2.5GbE USB-C Ethernet Adapter', category: 'Networking', price: '36.00', cost: '18.00', reorder: 15, targetFinalStock: 4, sup: 3, lowStockTarget: true }, // LOW STOCK #4
  { sku: 'NET-3005', name: 'Outdoor Weatherproof Access Point', category: 'Networking', price: '165.00', cost: '108.00', reorder: 6, targetFinalStock: 13, sup: 3 },
  { sku: 'NET-3006', name: 'SFP+ 10G Fiber Transceiver', category: 'Networking', price: '48.00', cost: '24.00', reorder: 12, targetFinalStock: 32, sup: 3 },
  { sku: 'NET-3007', name: 'Compact 4G LTE Failover Modem', category: 'Networking', price: '139.00', cost: '89.00', reorder: 6, targetFinalStock: 11, sup: 3 },
  { sku: 'NET-3008', name: 'Rackmount Surge Protector 8-Outlet', category: 'Networking', price: '62.00', cost: '33.00', reorder: 10, targetFinalStock: 22, sup: 3 },

  // Office Supplies (8) — supplier 1
  { sku: 'OFF-4001', name: 'A4 Premium Copy Paper (5-Ream Box)', category: 'Office Supplies', price: '38.00', cost: '22.00', reorder: 20, targetFinalStock: 55, sup: 1 },
  { sku: 'OFF-4002', name: 'Thermal Receipt Rolls 80mm (24-Pack)', category: 'Office Supplies', price: '42.00', cost: '23.50', reorder: 18, targetFinalStock: 7, sup: 1, lowStockTarget: true }, // LOW STOCK #5
  { sku: 'OFF-4003', name: 'Gel Ink Pens 0.5mm Black (12-Pack)', category: 'Office Supplies', price: '14.50', cost: '6.20', reorder: 25, targetFinalStock: 80, sup: 1 },
  { sku: 'OFF-4004', name: 'Magnetic Glass Whiteboard 48x36', category: 'Office Supplies', price: '159.00', cost: '95.00', reorder: 5, targetFinalStock: 12, sup: 1 },
  { sku: 'OFF-4005', name: 'Heavy-Duty Barcode Shipping Labels', category: 'Office Supplies', price: '26.00', cost: '12.50', reorder: 20, targetFinalStock: 48, sup: 1 },
  { sku: 'OFF-4006', name: 'A5 Hardcover Dotted Notebook', category: 'Office Supplies', price: '18.00', cost: '7.80', reorder: 20, targetFinalStock: 64, sup: 1 },
  { sku: 'OFF-4007', name: 'Desktop Paper Shredder Cross-Cut', category: 'Office Supplies', price: '89.00', cost: '51.00', reorder: 6, targetFinalStock: 14, sup: 1 },
  { sku: 'OFF-4008', name: 'Ergonomic Mesh Task Chair', category: 'Office Supplies', price: '299.00', cost: '185.00', reorder: 5, targetFinalStock: 10, sup: 1 },

  // Pantry & Consumables (8, perishable with expiry_date for FEFO) — supplier 2
  { sku: 'PAN-5001', name: 'Single-Origin Espresso Beans 1kg', category: 'Pantry & Consumables', price: '28.50', cost: '15.00', reorder: 15, targetFinalStock: 36, sup: 2, perishable: true },
  { sku: 'PAN-5002', name: 'Organic Matcha Green Tea Tin 250g', category: 'Pantry & Consumables', price: '32.00', cost: '17.50', reorder: 12, targetFinalStock: 4, sup: 2, perishable: true, lowStockTarget: true }, // LOW STOCK #6
  { sku: 'PAN-5003', name: 'Oat Barista Milk 1L (Case of 6)', category: 'Pantry & Consumables', price: '24.00', cost: '13.20', reorder: 15, targetFinalStock: 32, sup: 2, perishable: true },
  { sku: 'PAN-5004', name: 'Sparkling Mineral Water (24-Can Case)', category: 'Pantry & Consumables', price: '19.50', cost: '10.00', reorder: 20, targetFinalStock: 44, sup: 2, perishable: true },
  { sku: 'PAN-5005', name: 'Roasted Almond Trail Mix 500g', category: 'Pantry & Consumables', price: '16.00', cost: '8.40', reorder: 15, targetFinalStock: 38, sup: 2, perishable: true },
  { sku: 'PAN-5006', name: 'Cold Brew Coffee Concentrate 1L', category: 'Pantry & Consumables', price: '22.00', cost: '11.50', reorder: 12, targetFinalStock: 26, sup: 2, perishable: true },
  { sku: 'PAN-5007', name: 'Artisan Herbal Tea Assortment (60 Bags)', category: 'Pantry & Consumables', price: '21.00', cost: '10.80', reorder: 12, targetFinalStock: 30, sup: 2, perishable: true },
  { sku: 'PAN-5008', name: '70% Dark Chocolate Bites (Box of 20)', category: 'Pantry & Consumables', price: '25.00', cost: '13.00', reorder: 10, targetFinalStock: 24, sup: 2, perishable: true },
];

const CUSTOMERS = [
  'Walk-in Customer',
  'Acme Global Corp',
  'Nexus Technologies',
  'Summit Media Group',
  'David Miller',
  'Apex Logistics Partner',
  'Freja Lindqvist',
  'Blue Horizon Creative',
  'Quantum Dynamics LLC',
  'Emma Watson',
  'Horizon Research Labs',
  'TechFlow Solutions',
  'Silverline Consulting',
  'Liam Davis',
  'Pinnacle Systems',
  'Vanguard Retailers',
];

function pseudoRandom(seed) {
  const x = Math.sin(seed) * 10000;
  return x - Math.floor(x);
}

function dateDaysAgo(daysAgo, hour = 12, minute = 0) {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - daysAgo);
  d.setUTCHours(hour, minute, 0, 0);
  return d;
}

function addDaysIso(daysFromNow) {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + daysFromNow);
  return d.toISOString().slice(0, 10);
}

async function seed() {
  const reset = process.argv.includes('--reset');

  await withTransaction(async (client) => {
    if (reset) {
      await client.query(`
        TRUNCATE returns, invoice_items, invoices, stock_movements, stock_batches, products, suppliers, users
        RESTART IDENTITY CASCADE
      `);
      await client.query('ALTER SEQUENCE IF EXISTS invoice_no_seq RESTART WITH 1');
    }

    // 1. Seed Admin & Staff users (idempotent)
    const adminHash = await bcrypt.hash('admin123', 10);
    const staffHash = await bcrypt.hash('staff123', 10);

    const adminRes = await client.query(
      `INSERT INTO users (email, name, password_hash, role)
       VALUES ('admin@demo.com', 'Alex Rivera', $1, 'admin')
       ON CONFLICT (email) DO UPDATE SET name = EXCLUDED.name
       RETURNING id`,
      [adminHash]
    );
    const adminId = adminRes.rows[0].id;

    const staffRes = await client.query(
      `INSERT INTO users (email, name, password_hash, role)
       VALUES ('staff@demo.com', 'Samira Patel', $1, 'staff')
       ON CONFLICT (email) DO UPDATE SET name = EXCLUDED.name
       RETURNING id`,
      [staffHash]
    );
    const staffId = staffRes.rows[0].id;

    const existingCount = await client.query('SELECT COUNT(*)::int AS total FROM products');
    if (existingCount.rows[0].total > 0 && !reset) {
      console.log(`Database already has ${existingCount.rows[0].total} products. Pass --reset to re-seed from scratch.`);
      return;
    }

    // 2. Seed 4 suppliers
    const supplierIds = [];
    for (const sup of SUPPLIERS) {
      const res = await client.query(
        `INSERT INTO suppliers (name, contact_name, email, phone, lead_time_days)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (name) DO UPDATE SET contact_name = EXCLUDED.contact_name
         RETURNING id`,
        [sup.name, sup.contact_name, sup.email, sup.phone, sup.lead_time_days]
      );
      supplierIds.push(res.rows[0].id);
    }

    // 3. Pre-plan 60 days of sales demand to configure realistic batches & initial stock
    // Days 59 down to 0:
    // We compute daily order volume with:
    // - Upward trend from ~8 orders/day (day 59) to ~26 orders/day (day 0)
    // - Weekend boost (Sat/Sun 1.45x, Fri 1.25x)
    const simulatedOrders = [];
    let invoiceCounter = 1;

    for (let daysAgo = 59; daysAgo >= 0; daysAgo--) {
      const dayDate = dateDaysAgo(daysAgo);
      const dayOfWeek = dayDate.getUTCDay(); // 0 = Sun, 6 = Sat
      const isWeekend = dayOfWeek === 0 || dayOfWeek === 6;
      const progress = (59 - daysAgo) / 59; // 0.0 to 1.0

      // Upward trend: baseline rises from 8 to 22
      const baseline = 8 + 14 * progress;
      const dayMultiplier = isWeekend ? 1.45 : dayOfWeek === 5 ? 1.22 : 0.92;
      const noise = (pseudoRandom(daysAgo * 13 + 7) - 0.5) * 3;
      const numOrders = Math.max(4, Math.round(baseline * dayMultiplier + noise));

      for (let orderIdx = 0; orderIdx < numOrders; orderIdx++) {
        const hour = 9 + Math.floor((orderIdx / numOrders) * 11);
        const minute = Math.floor(pseudoRandom(daysAgo * 100 + orderIdx * 7) * 60);
        const second = Math.floor(pseudoRandom(daysAgo * 50 + orderIdx * 19) * 60);
        const orderTime = dateDaysAgo(daysAgo, hour, minute);
        orderTime.setUTCSeconds(second);

        // Pick 1 to 4 items
        const rItemCount = pseudoRandom(daysAgo * 77 + orderIdx * 31);
        const itemCount = rItemCount < 0.45 ? 1 : rItemCount < 0.8 ? 2 : rItemCount < 0.93 ? 3 : 4;

        const customer = CUSTOMERS[Math.floor(pseudoRandom(daysAgo * 19 + orderIdx) * CUSTOMERS.length)];
        const cashierId = (orderIdx % 3 === 0) ? adminId : staffId;

        const items = [];
        const chosenProds = new Set();

        for (let it = 0; it < itemCount; it++) {
          // Weighted product selection: consumables and accessories sell more frequently
          let prodIndex;
          let attempts = 0;
          do {
            const rPick = pseudoRandom(daysAgo * 43 + orderIdx * 17 + it * 29 + attempts);
            if (rPick < 0.3) {
              // Pantry
              prodIndex = 32 + Math.floor(rPick * 8 / 0.3);
            } else if (rPick < 0.6) {
              // Accessories & Office
              prodIndex = 8 + Math.floor((rPick - 0.3) * 16 / 0.3);
            } else if (rPick < 0.82) {
              // Networking
              prodIndex = 16 + Math.floor((rPick - 0.6) * 8 / 0.22);
            } else {
              // Electronics
              prodIndex = Math.floor((rPick - 0.82) * 8 / 0.18);
            }
            prodIndex = Math.max(0, Math.min(39, prodIndex));
            attempts++;
          } while (chosenProds.has(prodIndex) && attempts < 10);

          chosenProds.add(prodIndex);
          const p = PRODUCTS[prodIndex];
          const qty = p.lowStockTarget
            ? Math.floor(pseudoRandom(daysAgo * 3 + it) * 2) + 1 // 1-2 units
            : Math.floor(pseudoRandom(daysAgo * 5 + it) * 3) + 1; // 1-3 units

          items.push({
            productIndex: prodIndex,
            qty,
            unitPrice: p.price,
            unitCost: p.cost,
          });
        }

        simulatedOrders.push({
          invoiceNo: `INV-${String(invoiceCounter++).padStart(6, '0')}`,
          customer,
          cashierId,
          orderTime,
          daysAgo,
          items,
        });
      }
    }

    // Tally total units sold per product over the 60 days
    const totalSoldPerProduct = new Array(PRODUCTS.length).fill(0);
    for (const order of simulatedOrders) {
      for (const item of order.items) {
        totalSoldPerProduct[item.productIndex] += item.qty;
      }
    }

    // 4. Create products and their stock batches
    // Ensure initial + replenishment batches cover total sold + desired final stock
    const dbProductIds = [];
    // Memory tracker for batches per product: [{ id, batchNo, remainingQty, cost, expiryDate, receivedAt }]
    const productBatchesMap = new Map();

    for (let i = 0; i < PRODUCTS.length; i++) {
      const p = PRODUCTS[i];
      const endingStock = p.targetFinalStock;
      const soldUnits = totalSoldPerProduct[i];
      const totalUnitsNeeded = endingStock + soldUnits;

      // Insert product with initial 0 stock (will be set to endingStock)
      const prodRes = await client.query(
        `INSERT INTO products (sku, name, category, price, cost, stock, reorder_level, supplier_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         RETURNING id`,
        [p.sku, p.name, p.category, p.price, p.cost, endingStock, p.reorder, supplierIds[p.sup]]
      );
      const productId = prodRes.rows[0].id;
      dbProductIds.push(productId);

      // Distribute totalUnitsNeeded across 2 to 3 chronological batches
      const batchesDef = [];
      if (p.lowStockTarget) {
        // Low stock items: received 65 days ago and 38 days ago; NO recent restock so stock depletes below reorder level
        const b1Qty = Math.floor(totalUnitsNeeded * 0.65);
        const b2Qty = totalUnitsNeeded - b1Qty;
        batchesDef.push(
          { batchNo: `${p.sku}-B1`, qty: b1Qty, daysAgo: 65, expiry: p.perishable ? addDaysIso(45) : null },
          { batchNo: `${p.sku}-B2`, qty: b2Qty, daysAgo: 38, expiry: p.perishable ? addDaysIso(90) : null }
        );
      } else {
        // Regular items: received 65 days ago, 35 days ago, and 12 days ago
        const b1Qty = Math.floor(totalUnitsNeeded * 0.40);
        const b2Qty = Math.floor(totalUnitsNeeded * 0.35);
        const b3Qty = totalUnitsNeeded - b1Qty - b2Qty;
        batchesDef.push(
          { batchNo: `${p.sku}-B1`, qty: b1Qty, daysAgo: 65, expiry: p.perishable ? addDaysIso(50 + (i % 4) * 10) : null },
          { batchNo: `${p.sku}-B2`, qty: b2Qty, daysAgo: 35, expiry: p.perishable ? addDaysIso(110 + (i % 4) * 12) : null },
          { batchNo: `${p.sku}-B3`, qty: b3Qty, daysAgo: 12, expiry: p.perishable ? addDaysIso(180 + (i % 4) * 15) : null }
        );
      }

      const activeBatches = [];
      for (const b of batchesDef) {
        const receivedAt = dateDaysAgo(b.daysAgo, 8, 0);
        const bRes = await client.query(
          `INSERT INTO stock_batches (product_id, batch_no, qty, remaining_qty, cost, expiry_date, received_at)
           VALUES ($1, $2, $3, $3, $4, $5, $6)
           RETURNING id`,
          [productId, b.batchNo, b.qty, p.cost, b.expiry, receivedAt]
        );
        const batchId = bRes.rows[0].id;

        // Stock IN movement
        await client.query(
          `INSERT INTO stock_movements (product_id, batch_id, type, qty, ref, user_id, created_at)
           VALUES ($1, $2, 'IN', $3, $4, $5, $6)`,
          [productId, batchId, b.qty, `SEED-PO-${b.batchNo}`, adminId, receivedAt]
        );

        activeBatches.push({
          id: batchId,
          batchNo: b.batchNo,
          qty: b.qty,
          remainingQty: b.qty,
          cost: p.cost,
          expiryDate: b.expiry ? new Date(b.expiry) : null,
          receivedAt,
        });
      }

      productBatchesMap.set(i, activeBatches);
    }

    // 5. Insert Invoices, Invoice Items, and Stock Movements for the 60-day history
    console.log(`Generating 60-day sales history (${simulatedOrders.length} realistic orders)...`);

    let totalInvoiceItemsCount = 0;
    let totalReturnsCount = 0;

    for (let oIdx = 0; oIdx < simulatedOrders.length; oIdx++) {
      const ord = simulatedOrders[oIdx];
      let subtotalCents = 0;
      const resolvedItems = [];

      for (const it of ord.items) {
        const productId = dbProductIds[it.productIndex];
        const batches = productBatchesMap.get(it.productIndex);

        // FEFO/FIFO selection
        const available = batches
          .filter((b) => b.remainingQty > 0)
          .sort((a, b) => {
            if (a.expiryDate && b.expiryDate) return a.expiryDate - b.expiryDate;
            if (a.expiryDate) return -1;
            if (b.expiryDate) return 1;
            return a.receivedAt - b.receivedAt;
          });

        let needed = it.qty;
        for (const batch of available) {
          if (needed <= 0) break;
          const take = Math.min(needed, batch.remainingQty);
          batch.remainingQty -= take;
          needed -= take;

          const unitPriceCents = Math.round(Number(it.unitPrice) * 100);
          const unitCostCents = Math.round(Number(it.unitCost) * 100);
          const lineTotalCents = unitPriceCents * take;
          subtotalCents += lineTotalCents;

          resolvedItems.push({
            productId,
            batchId: batch.id,
            qty: take,
            unitPrice: it.unitPrice,
            unitCost: it.unitCost,
            total: (lineTotalCents / 100).toFixed(2),
          });
        }
      }

      if (resolvedItems.length === 0) continue;

      // Pricing math
      const subtotal = subtotalCents / 100;
      // 15% of orders have 5% or 10% discount
      const discountRate = (oIdx % 7 === 0) ? 0.05 : (oIdx % 19 === 0) ? 0.10 : 0.0;
      const discountCents = Math.round(subtotalCents * discountRate);
      const discount = discountCents / 100;
      const taxableCents = subtotalCents - discountCents;
      const taxCents = Math.round(taxableCents * 0.08); // 8% tax
      const tax = taxCents / 100;
      const grandTotal = (taxableCents + taxCents) / 100;

      // Status: ~98% PAID, ~2% REFUNDED
      const isRefunded = (oIdx > 0 && oIdx % 47 === 0 && ord.daysAgo > 2);
      const status = isRefunded ? 'REFUNDED' : 'PAID';

      const invRes = await client.query(
        `INSERT INTO invoices (invoice_no, customer_name, subtotal, discount, tax, grand_total, status, user_id, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         RETURNING id`,
        [ord.invoiceNo, ord.customer, subtotal, discount, tax, grandTotal, status, ord.cashierId, ord.orderTime]
      );
      const invoiceId = invRes.rows[0].id;

      for (const item of resolvedItems) {
        await client.query(
          `INSERT INTO invoice_items (invoice_id, product_id, batch_id, qty, unit_price, unit_cost, total)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [invoiceId, item.productId, item.batchId, item.qty, item.unitPrice, item.unitCost, item.total]
        );
        totalInvoiceItemsCount++;

        // Stock OUT movement
        await client.query(
          `INSERT INTO stock_movements (product_id, batch_id, type, qty, ref, user_id, created_at)
           VALUES ($1, $2, 'OUT', $3, $4, $5, $6)`,
          [item.productId, item.batchId, item.qty, ord.invoiceNo, ord.cashierId, ord.orderTime]
        );

        // If refunded, log return record and RETURN stock movement
        if (isRefunded) {
          const returnTime = new Date(ord.orderTime);
          returnTime.setUTCHours(returnTime.getUTCHours() + 2);
          await client.query(
            `INSERT INTO returns (invoice_id, product_id, batch_id, qty, refund_amount, reason, user_id, created_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
            [invoiceId, item.productId, item.batchId, item.qty, item.total, 'Customer changed mind', ord.cashierId, returnTime]
          );
          await client.query(
            `INSERT INTO stock_movements (product_id, batch_id, type, qty, ref, user_id, created_at)
             VALUES ($1, $2, 'RETURN', $3, $4, $5, $6)`,
            [item.productId, item.batchId, item.qty, `RET-${ord.invoiceNo}`, ord.cashierId, returnTime]
          );
          totalReturnsCount++;

          // Restore batch remaining_qty in memory
          const batches = productBatchesMap.get(
            dbProductIds.indexOf(item.productId)
          );
          const b = batches?.find((x) => x.id === item.batchId);
          if (b) b.remainingQty += item.qty;
        }
      }
    }

    // 6. Sync stock_batches remaining_qty and products.stock with final batch counts
    for (let i = 0; i < PRODUCTS.length; i++) {
      const productId = dbProductIds[i];
      const batches = productBatchesMap.get(i);
      let totalRemaining = 0;

      for (const b of batches) {
        await client.query(
          `UPDATE stock_batches SET remaining_qty = $1 WHERE id = $2`,
          [b.remainingQty, b.id]
        );
        totalRemaining += b.remainingQty;
      }

      await client.query(
        `UPDATE products SET stock = $1, updated_at = NOW() WHERE id = $2`,
        [totalRemaining, productId]
      );
    }

    // Set invoice sequence to next available number
    await client.query(`SELECT setval('invoice_no_seq', (SELECT COALESCE(MAX(id), 1) FROM invoices))`);

    // Verify low-stock count
    const lowStockCheck = await client.query(
      `SELECT sku, name, stock, reorder_level FROM products WHERE stock <= reorder_level ORDER BY stock ASC`
    );

    console.log(`=== SEED COMPLETED SUCCESSFULLY ===`);
    console.log(`Seeded:`);
    console.log(`- 2 Users (Admin & Staff)`);
    console.log(`- ${SUPPLIERS.length} Suppliers`);
    console.log(`- ${PRODUCTS.length} Products`);
    console.log(`- ${simulatedOrders.length} Invoices over 60 days`);
    console.log(`- ${totalInvoiceItemsCount} Invoice line items`);
    console.log(`- ${totalReturnsCount} Returns`);
    console.log(`- ${lowStockCheck.rows.length} Low-Stock Products:`);
    for (const r of lowStockCheck.rows) {
      console.log(`   * ${r.sku}: ${r.name} (stock: ${r.stock}, reorder_level: ${r.reorder_level})`);
    }
  });
}

seed()
  .catch((err) => {
    console.error('Seed failed:', err);
    process.exit(1);
  })
  .finally(() => pool.end());
