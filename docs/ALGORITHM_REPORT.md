# StockPulse — Algorithm & Engineering Audit Report

## 1. Project Summary

StockPulse is a full-stack retail inventory, point-of-sale (POS), and demand-analytics application built with a React 18 + Vite + Chart.js frontend and a Bun + Express + PostgreSQL (embedded PGlite 0.6.1 / PostgreSQL 19.0) backend. It manages role-based access (Admin vs. Staff), indexed product catalogs, batch-tracked inventory with FEFO/FIFO deduction, ACID-compliant concurrent POS checkouts using integer-cent arithmetic and PDF invoice generation, item returns with batch restoration, automated low-stock reorder alerts, 7-day moving-average smoothing, ordinary least-squares linear regression forecasting, and Economic Order Quantity (EOQ) reorder sizing.

---

## 2. Master Algorithm & Feature Table

| # | Feature | Algorithm / Technique | Problem It Solves | Complexity | File & Function (Lines) | Endpoint | UI Page | Status | Proof |
|---|---|---|---|---|---|---|---|---|---|
| 1 | Auth & RBAC | bcrypt (`$2b$10$`), HS256 JWT (12h), role middleware, field sanitization | Authenticates users, enforces Admin-only profit/delete gates, hides wholesale cost from Staff | `O(1)` per request (`2^10` bcrypt rounds on login) | `server/src/middleware/auth.js`: `signToken`, `requireAuth`, `requireRole` (L13–49); `server/src/routes/auth.js` (L9–29); `products.js`: `sanitizeProduct` (L27–31) | `POST /api/auth/login`, `GET /api/auth/me` | `LoginPage.jsx`, `Layout.jsx` | **WORKING** (minor cost leak in billing/invoices) | Staff `403` on `/api/analytics/profit` & `DELETE /api/products/1`; `cost` omitted on `/api/products` |
| 2 | Indexed Lookup | B-tree unique & secondary indexes (`idx_products_sku`, `idx_products_category`) | Fast SKU and category filtering without full-table scans at scale | `O(log N)` index lookup | `server/migrations/001_init.sql` (L36–37) | `GET /api/products` | `ProductsPage.jsx`, `POSPage.jsx` | **WORKING** | `EXPLAIN ANALYZE`: `Index Scan using idx_products_sku` (`0.214 ms`); `Bitmap Index Scan on idx_products_category` (`0.426 ms`) |
| 3 | Search, Sort & Pagination | Parameterized `ILIKE`, `SORT_COLUMNS` allow-list, `LIMIT`/`OFFSET` | Safe case-insensitive search, SQL-injection-proof sorting, bounded page payloads | `O(N)` scan on `ILIKE` + `O(K log K)` sort | `server/src/routes/products.js` (L17–25, 43–72, 95) | `GET /api/products` | `ProductsPage.jsx` | **WORKING** | `?search=usb` -> 4 matches; `?sortBy=price&sortDir=desc` ordered; `?sortBy=password_hash` -> `400` |
| 4 | FIFO / FEFO Batch Deduction | Composite B-tree index + `ORDER BY expiry_date ASC NULLS LAST, received_at ASC, id ASC` | Prevents spoilage by consuming earliest-expiring batches first, then oldest received | `O(B)` over active batches of SKU (`B` small) | `server/src/routes/stock.js`: `deductStockTx` (L23–87); `001_init.sql`: `idx_batches_fefo` (L51–53) | `POST /api/stock/out`, `POST /api/billing/checkout` | `StockPage.jsx`, `POSPage.jsx` | **WORKING** | 3-batch test (`B-SOON`, `B-LATE`, `B-NOEXP`, 5 each): `OUT 8` took `5` from `B-SOON`, `3` from `B-LATE`, `0` from `B-NOEXP` |
| 5 | ACID & Concurrency | `SELECT ... FOR UPDATE` row locks + `PgliteAdapter._lock` Promise mutex | Eliminates race conditions and negative stock under parallel checkouts | `O(1)` lock acquisition (serialized per tx) | `server/src/db.js`: `PgliteAdapter._lock`, `withTransaction` (L30, 54–73, 107–120); `stock.js` (L25, 42) | `POST /api/billing/checkout` | `POSPage.jsx` | **WORKING** | 20 parallel checkouts (`qty=1`) on `ELC-1003` (`stock=5`): `5 x 201`, `15 x 409`, final `stock=0` |
| 6 | Billing, Cents Math, Seq & PDF | Integer-cent arithmetic (`NUMERIC(12,2)`), PG `nextval('invoice_no_seq')`, PDFKit | Eliminates IEEE-754 float drift, guarantees unique sequential invoice numbers, renders PDFs | `O(I)` over `I` line items | `server/src/utils/money.js` (L6–23); `billing.js` (L55–58); `server/src/utils/pdf.js`; `invoices.js` (L169–214) | `POST /api/billing/checkout`, `GET /api/invoices/:id/pdf` | `POSPage.jsx`, `InvoicesPage.jsx` | **WORKING** | `2 x $349.00 - $10.00 + 10% tax` = `$756.80` exact; PDF `2525` bytes (`%PDF-1.3`) |
| 7 | Returns & Refunds | Transactional stock + original batch restoration, `RETURN` movement, status update | Restores returned units to original batches and updates invoice refund state | `O(R)` over `R` returned items | `server/src/routes/invoices.js` (L225–393) | `POST /api/invoices/:id/return` | `InvoicesPage.jsx` | **PARTIAL** | Stock/batch restored (`20 -> 22`), but refund ignored discount/tax (`698.00` vs `756.80`) |
| 8 | Stock Movement Log | Append-only audit ledger (`IN`, `OUT`, `RETURN`) with batch, ref, and user FK | Full inventory traceability from supplier PO to sale and return | `O(1)` insert; `O(log N + K)` paginated query | `server/migrations/001_init.sql` (L55–67); `server/src/routes/stock.js` (L191–259) | `GET /api/stock/movements` | `StockPage.jsx` | **WORKING** | `114 IN`, `1853 OUT`, `26 RETURN` linked rows verified in DB |
| 9 | Reorder Point & Alerts | `ROP = ceil(D * L) + safetyStock`, post-sale hook, hourly `node-cron`, stubbed email | Detects low-stock items immediately after sale and hourly | `O(P)` over products (`P=40`) | `server/src/services/alerts.js` (L8–125); `billing.js` (L164–166); `analytics.js` (L191–254) | `GET /api/analytics/low-stock` | `DashboardPage.jsx` | **WORKING** (email **STUBBED**; formula discrepancy) | `PAN-5002`: `D=1.95, L=3, SS=6 -> ROP=12` matches API; email logs to console |
| 10 | SQL Aggregation | `DATE_TRUNC` (`day`/`week`/`month`), `SUM`/`COUNT`, `GROUP BY` | Summarizes daily/weekly/monthly revenue, top sellers, categories, and profit | `O(N)` over non-refunded invoices/items | `server/src/routes/analytics.js` (L53–176, 299–310) | `GET /api/analytics/summary`, `sales-trend`, `top-products`, `category-revenue`, `profit` | `DashboardPage.jsx`, `AnalyticsPage.jsx` | **WORKING** | Independent sum of 982 non-refunded invoices = `$288,615.68` == 60-day trend sum |
| 11 | 7-Day Moving Average | Sliding window average (`slice(max(0, i-6), i+1)`) | Smooths weekday/weekend volatility in daily revenue | `O(N)` (`N=60` days) | `server/src/routes/analytics.js` (L343–355) | `GET /api/analytics/sales-trend` | `AnalyticsPage.jsx` | **WORKING** | Hand-checked 3 consecutive days (`2026-10-08`..`10-10`): `2723.98`, `2805.54`, `2804.25` exact |
| 12 | Linear Regression Forecast | Ordinary least squares (`y = mx + b`) in JS, 7-day projection | Forecasts next 7 days of revenue without external ML libraries | `O(N)` (`N=60` days) | `server/src/routes/analytics.js` (L358–416) | `GET /api/analytics/sales-trend` | `DashboardPage.jsx`, `AnalyticsPage.jsx` | **WORKING** | `m = 70.0756`, `b = 2743.03` exact match; 7 forecast points `$6,947.57`–`$7,368.02` |
| 13 | EOQ Reorder Sizing | `EOQ = round(sqrt(2DS / H))`, `H = max(0.5, 0.20 * cost)` | Balances ordering cost vs. holding cost to suggest optimal reorder quantities | `O(L)` over `L` low-stock items | `server/src/routes/analytics.js` (L222–252) | `GET /api/analytics/low-stock` | `DashboardPage.jsx` | **WORKING** | `PAN-5002`: `D=1.95, S=50, H=3.50 -> EOQ=7`, `suggested=14` == API |
| 14 | Dashboard & Exports | Chart.js configs + CSV streaming + PDFKit executive summary | Visualizes KPIs/charts and exports offline CSV/PDF reports | `O(N)` over report rows | `DashboardPage.jsx`, `AnalyticsPage.jsx`, `analyticsCharts.js` (L21–144); `analytics.js` (L496–620) | `GET /api/analytics/export/csv`, `GET /api/analytics/export/pdf` | `DashboardPage.jsx`, `AnalyticsPage.jsx` | **WORKING** | CSV: `200`, 41 lines; PDF: `200`, `3921` bytes (`%PDF-1.3`) |
| 15 | Validation, Rate Limit & Mutex | `validate.js` parsers, `Map` sliding-window limiter, `helmet`, `PgliteAdapter._lock` | Prevents malformed inputs, brute-force logins, header leaks, and PGlite write races | `O(1)` per check | `validate.js` (L1–70); `auth.js` (L52–67); `index.js` (L25–26); `db.js` (L27–73) | All `/api/*` routes | All pages | **WORKING** | `GET /api/invoices?page=1&limit=100` (`total=1003`); `helmet` headers verified |

---

## 3. Complete Backend Route Inventory

Global router mounts in `server/src/index.js`: `GET /api/health` (`index.js:36`), `/api/auth` (`index.js:45`), `/api/suppliers` (`index.js:46`), `/api/products` (`index.js:47`), `/api/stock` (`index.js:48`), `/api/billing` (`index.js:49`), `/api/invoices` (`index.js:50`), `/api/analytics` (`index.js:51`).

| Method | Path | Role Required | File:Line |
|---|---|---|---|
| `GET` | `/api/health` | Public | `server/src/index.js:36` |
| `POST` | `/api/auth/login` | Public (`loginRateLimiter`) | `server/src/routes/auth.js:9-29` |
| `GET` | `/api/auth/me` | `requireAuth` (admin, staff) | `server/src/routes/auth.js:31-33` |
| `GET` | `/api/suppliers` | `requireAuth` (admin, staff) | `server/src/routes/suppliers.js:16-29` |
| `POST` | `/api/suppliers` | `requireAuth` (admin, staff) | `server/src/routes/suppliers.js:31-51` |
| `PUT` | `/api/suppliers/:id` | `requireAuth` (admin, staff) | `server/src/routes/suppliers.js:53-76` |
| `DELETE` | `/api/suppliers/:id` | `requireAuth` + `requireRole('admin')` | `server/src/routes/suppliers.js:78-87` |
| `GET` | `/api/products` | `requireAuth` (`cost` omitted for staff) | `server/src/routes/products.js:33-110` |
| `GET` | `/api/products/:id` | `requireAuth` (`cost` omitted for staff) | `server/src/routes/products.js:112-126` |
| `POST` | `/api/products` | `requireAuth` (staff `cost` forced `'0.00'`) | `server/src/routes/products.js:128-157` |
| `PUT` | `/api/products/:id` | `requireAuth` (staff preserves existing `cost`) | `server/src/routes/products.js:159-194` |
| `DELETE` | `/api/products/:id` | `requireAuth` + `requireRole('admin')` | `server/src/routes/products.js:196-205` |
| `POST` | `/api/stock/in` | `requireAuth` (`batch.cost` omitted for staff) | `server/src/routes/stock.js:89-135` |
| `POST` | `/api/stock/out` | `requireAuth` (`unit_cost` omitted for staff) | `server/src/routes/stock.js:137-153` |
| `GET` | `/api/stock/batches` | `requireAuth` (`cost` omitted for staff) | `server/src/routes/stock.js:155-189` |
| `GET` | `/api/stock/movements` | `requireAuth` (admin, staff) | `server/src/routes/stock.js:191-259` |
| `POST` | `/api/billing/checkout` | `requireAuth` (admin, staff) | `server/src/routes/billing.js:30-172` |
| `GET` | `/api/invoices` | `requireAuth` (admin, staff) | `server/src/routes/invoices.js:23-102` |
| `GET` | `/api/invoices/:id` | `requireAuth` (admin, staff) | `server/src/routes/invoices.js:108-163` |
| `GET` | `/api/invoices/:id/pdf` | `requireAuth` (admin, staff) | `server/src/routes/invoices.js:169-214` |
| `POST` | `/api/invoices/:id/return` | `requireAuth` (admin, staff) | `server/src/routes/invoices.js:225-393` |
| `GET` | `/api/analytics/summary` | `requireAuth` (profit fields admin-only) | `server/src/routes/analytics.js:261-268` |
| `GET` | `/api/analytics/sales-trend` | `requireAuth` (admin, staff) | `server/src/routes/analytics.js:276-419` |
| `GET` | `/api/analytics/top-products` | `requireAuth` (admin, staff) | `server/src/routes/analytics.js:425-437` |
| `GET` | `/api/analytics/category-revenue` | `requireAuth` (admin, staff) | `server/src/routes/analytics.js:443-450` |
| `GET` | `/api/analytics/profit` | `requireAuth` + `requireRole('admin')` | `server/src/routes/analytics.js:456-464` |
| `GET` | `/api/analytics/low-stock` | `requireAuth` (admin, staff) | `server/src/routes/analytics.js:471-489` |
| `GET` | `/api/analytics/export/csv` | `requireAuth` (profit rows admin-only) | `server/src/routes/analytics.js:496-586` |
| `GET` | `/api/analytics/export/pdf` | `requireAuth` (profit fields admin-only) | `server/src/routes/analytics.js:593-620` |

---

## 4. Detailed Audit of Items 1–15

### Item 1 — Authentication & Role-Based Access Control (RBAC)
- **Status**: **WORKING** *(minor Staff `unit_cost` leak on billing/invoice endpoints noted in Bugs Found)*
- **Plain-English Explanation**: Users sign in with email and password, verified against salted bcrypt hashes. The server issues a signed HS256 JWT valid for 12 hours. Every protected route verifies the token, and sensitive operations (deleting products/suppliers, viewing wholesale cost or profit margins) are restricted to the `admin` role.
- **How It Works**:
  1. `POST /api/auth/login` (`server/src/routes/auth.js:9-29`) runs `loginRateLimiter`, queries `users` by email, and compares the password using `bcrypt.compare`.
  2. `signToken` (`server/src/middleware/auth.js:13-16`) signs `{ id, email, name, role }` with `HS256` and `expiresIn: '12h'` (`43200` seconds).
  3. `requireAuth` (`auth.js:18-38`) extracts the `Bearer` token, verifies it, and attaches `req.user`.
  4. `requireRole('admin')` (`auth.js:40-49`) returns `403` if `req.user.role` is not permitted.
  5. `sanitizeProduct` (`server/src/routes/products.js:27-31`) strips `cost` when `role !== 'admin'`, and `fetchSummaryData` (`analytics.js:77-81`) omits `gross_profit` and `profit_margin` for non-admins.
- **Worked Example**: Both seeded users (`admin@demo.com` id `1`, `staff@demo.com` id `2`) store 60-character bcrypt hashes prefixed `$2b$10$` (cost factor 10). Decoded JWT `exp - iat = 1796069377 - 1796026177 = 43200`s (`12h`).
- **Captured Request & Trimmed Response**:
  - `GET /api/analytics/profit` (Staff token): `403 Forbidden` -> `{"error":"Insufficient permissions for this action"}`
  - `DELETE /api/products/1` (Staff token): `403 Forbidden` -> `{"error":"Insufficient permissions for this action"}`
  - `GET /api/products?limit=1`: Admin receives `"cost": "44.00"`; Staff receives product object without `"cost"` (`hasCost: false`).

### Item 2 — Indexed Database Lookups
- **Status**: **WORKING**
- **Plain-English Explanation**: Instead of scanning every row in `products` when looking up a SKU barcode or filtering by category, PostgreSQL maintains B-tree indexes that jump directly to matching rows.
- **How It Works**: `server/migrations/001_init.sql:36-37` defines `idx_products_sku` (`UNIQUE` on `products(sku)`) and `idx_products_category` (on `products(category)`).
- **Worked Example (`EXPLAIN ANALYZE` on 40 seeded products, PostgreSQL 19.0 / PGlite 0.6.1)**:
  - `EXPLAIN ANALYZE SELECT * FROM products WHERE sku = 'ELC-1001'` -> `Index Scan using idx_products_sku on products (cost=0.15..8.17 rows=1) (actual time=0.088..0.097 rows=1.00)`, Execution time `0.214 ms` (`0.145 ms` with `enable_seqscan = off`).
  - `EXPLAIN ANALYZE SELECT * FROM products WHERE category = 'Electronics'` -> `Bitmap Heap Scan on products` -> `Bitmap Index Scan on idx_products_category (cost=0.00..4.16 rows=2) (actual time=0.130..0.134 rows=8.00)`, Execution time `0.426 ms` (`0.168 ms` with `enable_seqscan = off`).

### Item 3 — Search, Sorting & Pagination
- **Status**: **WORKING**
- **Plain-English Explanation**: The product catalog supports case-insensitive keyword search across name, SKU, and category, safe column sorting via an explicit allow-list, and offset pagination.
- **How It Works**:
  1. `server/src/routes/products.js:68-72` binds `$1 = '%term%'` into `(p.name ILIKE $1 OR p.sku ILIKE $1 OR p.category ILIKE $1)`.
  2. `SORT_COLUMNS` (`products.js:17-25, 43-47`) maps allowed query keys (`name`, `sku`, `category`, `price`, `stock`, `reorder_level`, `created_at`) to SQL columns, rejecting any other input with `400`.
  3. Pagination (`products.js:55-63, 95`) computes `OFFSET (page - 1) * limit` and `LIMIT $n`.
- **Captured Requests & Trimmed Responses**:
  - `GET /api/products?search=usb&limit=3` -> `200`: `{"total":4,"items":[{"sku":"ELC-1008"}, {"sku":"NET-3004"}, {"sku":"ACC-2004"}]}`
  - `GET /api/products?sortBy=price&sortDir=desc&limit=3` -> `200`: `[{"sku":"ELC-1001","price":"349.00"},{"sku":"OFF-4008","price":"299.00"},{"sku":"NET-3001","price":"279.00"}]`
  - `GET /api/products?sortBy=password_hash` -> `400`: `{"error":"sortBy must be one of: name, sku, category, price, stock, reorder_level, created_at"}`
  - `GET /api/products?page=2&limit=5` -> `200`: `{"total":40,"page":2,"limit":5,"totalPages":8}`

### Item 4 — FIFO / FEFO Batch Deduction
- **Status**: **WORKING**
- **Plain-English Explanation**: When stock leaves the warehouse (via manual stock-out or POS sale), batches with the earliest expiration date are consumed first (FEFO). Batches without an expiration date are held until last (`NULLS LAST`), and ties are broken by oldest receipt time (FIFO).
- **How It Works**:
  1. `deductStockTx` (`server/src/routes/stock.js:23-87`) locks the `products` row (`FOR UPDATE`, L25) and queries `stock_batches` (`L41-42`):
     `WHERE product_id = $1 AND remaining_qty > 0 ORDER BY expiry_date ASC NULLS LAST, received_at ASC, id ASC FOR UPDATE`
  2. Supported by composite index `idx_batches_fefo` (`001_init.sql:51-53`).
  3. Loops through batches, taking `Math.min(batch.remaining_qty, remainingNeeded)`, updating `remaining_qty`, and recording one `stock_movements` (`OUT`) row per batch.
- **Worked Example (Temporary product `id=41`, 3 batches of 5 units each)**:
  - Batches before: `B-SOON` (`remaining_qty: 5, expiry: 2027-01-15`), `B-LATE` (`remaining_qty: 5, expiry: 2027-06-01`), `B-NOEXP` (`remaining_qty: 5, expiry: null`).
  - `POST /api/stock/out` (`qty: 8`, `ref: AUDIT-FEFO-OUT`) -> `201`, `new_stock: 7`.
  - Batches after: `B-SOON: 0` (`-5`), `B-LATE: 2` (`-3`), `B-NOEXP: 5` (`-0`).

### Item 5 — ACID Transactions & Concurrency Control
- **Status**: **WORKING**
- **Plain-English Explanation**: Simultaneous checkouts for the same product cannot oversell inventory or drive stock negative because each checkout runs inside a database transaction that locks the product and batch rows until committed.
- **How It Works**:
  1. `withTransaction` (`server/src/db.js:107-120`) wraps `BEGIN` / `COMMIT` / `ROLLBACK`.
  2. `PgliteAdapter._lock` (`db.js:30, 54-73`) uses a Promise-chain mutex so embedded PGlite serializes concurrent transactions cleanly.
  3. `SELECT ... FOR UPDATE` (`stock.js:25, 42`) forces competing checkouts to read post-commit stock.
- **Worked Example (20-way parallel checkout)**:
  - `Promise.all` of 20 simultaneous `POST /api/billing/checkout` requests (`qty: 1`) against `ELC-1003` (`id=3, stock=5`) on `http://localhost:4000`:
  - Result: **`5 x 201` (succeeded), `15 x 409` (`Insufficient stock for 1080p Autofocus Webcam (ELC-1003): available 0, requested 1`), `0 x other`**, final `stock = 0`. *(Restored to `5` via returns after test.)*

### Item 6 — Billing, Integer-Cent Math, Invoice Sequence & PDF
- **Status**: **WORKING**
- **Plain-English Explanation**: Monetary calculations are converted to integer cents in JavaScript and stored as `NUMERIC(12,2)` in PostgreSQL so floating-point rounding bugs (`0.1 + 0.2`) never occur. Invoice numbers are generated atomically via a PostgreSQL sequence, and invoices render to branded PDFs via PDFKit.
- **How It Works & Formula**:
  1. `toCents` / `fromCents` / `multiplyCents` (`server/src/utils/money.js:6-23`) convert decimal strings to integer cents.
  2. `subtotalCents = sum(unitCents * qty)`; `taxableCents = max(0, subtotalCents - discountCents)`; `taxCents = Math.round(taxableCents * taxRate)`; `grandTotalCents = taxableCents + taxCents`.
  3. `nextval('invoice_no_seq')` (`server/src/routes/billing.js:55-58`) formats `'INV-000001'` atomically inside the transaction.
  4. `GET /api/invoices/:id/pdf` (`invoices.js:169-214`) streams a PDF generated by `server/src/utils/pdf.js`.
- **Worked Example (`POST /api/billing/checkout` on `ELC-1001`, `price=349.00, qty=2, discount=10.00, tax_rate=0.10`)**:
  - `unitCents = 34900`; `subtotalCents = 34900 * 2 = 69800` (`$698.00`)
  - `discountCents = 1000` (`$10.00`); `taxable = 68800`
  - `taxCents = Math.round(68800 * 0.10) = 6880` (`$68.80`)
  - `grandTotalCents = 69800 - 1000 + 6880 = 75680` (`$756.80`)
- **Captured Response**:
  - `POST /api/billing/checkout` -> `201`: `{"invoice_no":"INV-001004","subtotal":"698.00","discount":"10.00","tax":"68.80","grand_total":"756.80"}`
  - `GET /api/invoices/1004/pdf` -> `200`, `Content-Type: application/pdf`, `2525` bytes (`%PDF-1.3`).

### Item 7 — Returns & Refunds
- **Status**: **PARTIAL** *(stock and batch restoration work cleanly, but refund calculation ignores invoice discount and tax)*
- **Plain-English Explanation**: Returning items from an invoice restores both the product's total stock and the exact `stock_batches.remaining_qty` the items were originally deducted from, records a `RETURN` movement, and updates the invoice status to `PARTIAL_REFUND` or `REFUNDED`.
- **How It Works**: `POST /api/invoices/:id/return` (`server/src/routes/invoices.js:225-393`) runs inside `withTransaction`, validates returnable quantities against prior returns, restores `products.stock` and `stock_batches.remaining_qty`, inserts `returns` and `stock_movements` (`type='RETURN'`), and updates `invoices.status`.
- **Worked Example**: Returning `qty: 2` of `ELC-1001` on `INV-001004` (`grand_total: 756.80`) restored `products.stock` `20 -> 22`, restored `ELC-1001-B3` `remaining_qty` `20 -> 22`, inserted `stock_movements` `id=2000` (`RET-INV-001004`), and set `status: "REFUNDED"`. However, `refunded_amount` was `"698.00"` (`unit_price * qty` at `invoices.js:319`), ignoring the `-$10.00` discount and `+$68.80` tax.

### Item 8 — Stock Movement Audit Log
- **Status**: **WORKING**
- **Plain-English Explanation**: Every stock change (`IN`, `OUT`, `RETURN`) writes an immutable row to `stock_movements` linking the product, batch, quantity, reference number, and user.
- **How It Works**: Defined in `server/migrations/001_init.sql:55-67` and queried with filters/pagination via `GET /api/stock/movements` (`server/src/routes/stock.js:191-259`).
- **Worked Example (DB Counts & Linked Rows)**:
  - Totals: `114 IN`, `1853 OUT`, `26 RETURN`.
  - `IN`: `id=114`, `sku=PAN-5008`, `batch_no=PAN-5008-B3`, `qty=42`, `ref=SEED-PO-PAN-5008-B3`.
  - `OUT`: `id=1992`, `sku=ELC-1008`, `batch_no=ELC-1008-B3`, `qty=11`, `ref=INV-001003`.
  - `RETURN`: `id=2000`, `sku=ELC-1001`, `batch_no=ELC-1001-B3`, `qty=2`, `ref=RET-INV-001004`.

### Item 9 — Reorder Point (ROP) & Low-Stock Alerts
- **Status**: **WORKING** *(Email notifier is **STUBBED**; ROP formula differs between `alerts.js` and `analytics.js`)*
- **Plain-English Explanation**: After every sale and once every hour via `node-cron`, the system checks whether any product's stock has fallen to or below its reorder point and logs an alert. The dashboard displays the active low-stock count and table.
- **How It Works & Formula Comparison**:
  - `server/src/services/alerts.js` (`checkLowStock` L36–103, `startLowStockCron` L110–118 with `'0 * * * *'`, called from `server/src/index.js:87` and post-checkout in `billing.js:164-166`):
    - `D = 30-day stock_movements (OUT) / 30.0` (fallback `0.5`)
    - `safetyStock = 5` (hardcoded)
    - `ROP = Math.ceil(D * leadTimeDays) + 5`
    - Triggers if `stock <= reorder_level || stock <= ROP`
    - `emailNotifier.sendLowStockAlert` (L8–26) is stubbed to `console.log` (`inventory-alerts@stockpulse.local`).
  - `server/src/routes/analytics.js` (`fetchLowStockData` L191–254):
    - `D = 60-day invoice_items (status != 'REFUNDED') / 60` (fallback `0.5`)
    - `safetyStock = Math.max(2, Math.ceil(D * 3))`
    - `ROP = Math.ceil(D * leadTimeDays + safetyStock)`
    - Filters `WHERE p.stock <= p.reorder_level`.
- **Worked Example (`PAN-5002`, id=34, `Organic Matcha Green Tea Tin 250g`)**:
  - `current_stock = 4`, `reorder_level = 12`, `lead_time_days = 3`.
  - `alerts.js`: 30d `OUT` = `69` -> `D = 2.30` -> `ROP = ceil(2.30 * 3) + 5 = 12`.
  - `analytics.js`: 60d sold = `117` -> `D = 1.95` -> `SS = max(2, ceil(1.95 * 3)) = 6` -> `ROP = ceil(1.95 * 3 + 6) = 12`.
- **Captured Response (`GET /api/analytics/low-stock`, 200, 6 items)**:
  `{"id":34,"sku":"PAN-5002","current_stock":4,"reorder_level":12,"avg_daily_demand":1.95,"lead_time_days":3,"safety_stock":6,"eoq":7,"reorder_point":12,"suggested_reorder_qty":14}`

### Item 10 — SQL Aggregation (Trends, Top Products, Categories, Profit)
- **Status**: **WORKING**
- **Plain-English Explanation**: PostgreSQL aggregates sales, order counts, category shares, and gross profit directly in SQL using `DATE_TRUNC`, `SUM`, `COUNT`, and `GROUP BY`.
- **How It Works**:
  - `fetchSummaryData` (`analytics.js:53-84`): `DATE_TRUNC('day', NOW())`, `SUM(stock * cost)`, `COUNT(*) FILTER (WHERE stock <= reorder_level)`.
  - `GET /api/analytics/sales-trend` (`analytics.js:299-310`): `GROUP BY DATE_TRUNC($1, created_at)` (`'day'|'week'|'month'`) on `invoices WHERE status != 'REFUNDED'`.
  - `fetchTopProductsData` (`analytics.js:92-109`): joins `invoice_items -> products -> invoices`, `GROUP BY p.id, p.name, p.sku, p.category`, `ORDER BY total_quantity DESC`.
  - `fetchCategoryRevenueData` (`analytics.js:126-139`): `GROUP BY p.category`.
  - `fetchProfitData` (`analytics.js:167-176`, Admin-only via `requireRole('admin')` at L458): compares `SUM(ii.total)` vs `SUM(ii.qty * ii.unit_cost)`.
- **Worked Example & Independent Verification**:
  - Independent sum of all 982 non-refunded invoices from `/api/invoices`: `$288,615.68` == exact sum of all 60 daily `sales-trend` points (`$288,615.68`). Nov 2026: `610` orders, `$177,998.71` == `monthly` trend.
- **Captured Responses (200 OK)**:
  - `GET /api/analytics/summary` (Admin): `{"today_sales":4002.45,"today_orders":21,"total_stock_value":42441.6,"low_stock_count":6,"gross_profit":105841.44,"profit_margin":39.19}`
  - `GET /api/analytics/profit` (Admin): `{"total_revenue":270074.04,"total_cost":164232.6,"gross_profit":105841.44,"margin_percentage":39.19}`

### Item 11 — 7-Day Moving Average
- **Status**: **WORKING**
- **Plain-English Explanation**: To smooth out noisy day-to-day swings (such as weekend spikes), each day's moving average averages up to the trailing 7 days of daily revenue.
- **How It Works & Formula**: `server/src/routes/analytics.js:343-355` takes `slice = dailyData.slice(Math.max(0, i - 6), i + 1)` and computes `Number((sum / slice.length).toFixed(2))`.
- **Worked Example (Indices 6, 7, 8)**:
  - `2026-10-08` (idx 6): `(1700.83 + 2716.77 + 7135.44 + 2707.18 + 1086.84 + 2176.36 + 1544.45) / 7 = 2723.98` == API `2723.98`
  - `2026-10-09` (idx 7): `(2716.77 + 7135.44 + 2707.18 + 1086.84 + 2176.36 + 1544.45 + 2271.77) / 7 = 2805.54` == API `2805.54`
  - `2026-10-10` (idx 8): `(7135.44 + 2707.18 + 1086.84 + 2176.36 + 1544.45 + 2271.77 + 2707.70) / 7 = 2804.25` == API `2804.25`

### Item 12 — Linear Regression Demand Forecast
- **Status**: **WORKING**
- **Plain-English Explanation**: Using ordinary least-squares linear regression (`y = mx + b`) implemented directly in JavaScript over the 60 daily revenue points, the backend fits a best-fit trend line and projects the next 7 days.
- **How It Works & Formula** (`server/src/routes/analytics.js:358-416`):
  - Index `x = 0, 1, ..., n-1`, `y = dailyRevenue[x]`
  - `m = (n * sumXY - sumX * sumY) / (n * sumXX - sumX * sumX)`
  - `b = (sumY - m * sumX) / n`
  - Forecast for `step = 1..7`: `Math.max(0, m * (n - 1 + step) + b)`
- **Worked Example (`n = 60`, `sumX = 1770`, `sumY = 288615.68`, `sumXY = 9775173.49`, `sumXX = 70210`)**:
  - `slope (m) = 70.0756` (`+$70.08/day` upward revenue trend) == API `70.0756`
  - `intercept (b) = 2743.03` (baseline `$2,743.03/day` on `2026-10-02`) == API `2743.03`
  - 7-day forecast: `2026-12-01`: `6947.57`, `12-02`: `7017.64`, `12-03`: `7087.72`, `12-04`: `7157.79`, `12-05`: `7227.87`, `12-06`: `7297.95`, `12-07`: `7368.02`.

### Item 13 — Economic Order Quantity (EOQ)
- **Status**: **WORKING**
- **Plain-English Explanation**: EOQ calculates the optimal batch size to reorder when stock runs low, balancing fixed purchase-order costs against annual holding costs.
- **How It Works & Formula** (`server/src/routes/analytics.js:222-252`):
  - `D = units_sold_60d / 60` (fallback `0.5`)
  - `S = order_cost` (default `$50`)
  - `H = Math.max(0.5, Number((cost * holdingRate).toFixed(2)))` (default `holdingRate = 0.20`)
  - `EOQ = Math.max(1, Math.round(Math.sqrt((2 * D * S) / H)))`
  - `suggested_reorder_qty = Math.max(EOQ, (reorder_level - current_stock) + safety_stock)`
- **Worked Example (`PAN-5002`, id=34)**:
  - `D = 1.95`, `S = 50`, `cost = 17.50`, `H = 17.50 * 0.20 = 3.50`
  - `EOQ = round(sqrt((2 * 1.95 * 50) / 3.50)) = round(sqrt(55.7143)) = round(7.464) = 7` == API `7`
  - `suggested_reorder_qty = max(7, (12 - 4) + 6) = max(7, 14) = 14` == API `14`

### Item 14 — Dashboard, Analytics UI Mapping & Exports
- **Status**: **WORKING**
- **Plain-English Explanation**: Every KPI card, Chart.js visualization, and alert table in the React frontend maps directly to a dedicated analytics endpoint, and both CSV and PDF executive reports can be downloaded on demand.
- **UI Mapping**:
  - `client/src/pages/DashboardPage.jsx`:
    - KPI Cards (L146–198): `Today's Sales`, `Total Stock Value`, `Low-Stock Count`, `Gross Profit` (Admin-only) -> `GET /api/analytics/summary`
    - `Sales Trend & 7-Day Forecast` Chart.js line chart (L203–229, `client/src/utils/analyticsCharts.js:21-144`) -> `GET /api/analytics/sales-trend?range=daily`
    - `Top Sellers` horizontal bar chart (L231–248) -> `GET /api/analytics/top-products`
    - `Low-Stock Reorder Alerts (EOQ)` table + `{lowStock.length} Action Needed` badge (L252–305) -> `GET /api/analytics/low-stock`
    - `Export CSV` / `Export PDF` (L41–52, 121–138) -> `/api/analytics/export/csv` & `/api/analytics/export/pdf`
  - `client/src/pages/AnalyticsPage.jsx`:
    - `Profit & Margin Banner` (Admin-only, L273–312) -> `GET /api/analytics/profit`
    - `Sales Trend, Moving Average & 7-Day Forecast` with `daily|weekly|monthly` tabs & date filters (L315–334) -> `GET /api/analytics/sales-trend`
    - `Category Revenue Share` doughnut chart + table (L337–397) -> `GET /api/analytics/category-revenue`
    - `Top 10 Products` bar chart + table (L400–456) -> `GET /api/analytics/top-products`
- **Captured Live Exports**:
  - `GET /api/analytics/export/csv` -> `200`, `text/csv; charset=utf-8`, 41 lines (`stockpulse-report.csv`)
  - `GET /api/analytics/export/pdf` -> `200`, `application/pdf`, `3921` bytes (`%PDF-1.3`, `stockpulse-report.pdf`)

### Item 15 — Validation, Rate Limiting, Security Headers & DB Queue Lock
- **Status**: **WORKING**
- **Plain-English Explanation**: Supporting infrastructure enforces strict input types, throttles repeated login attempts, hardens HTTP headers, and serializes embedded PostgreSQL writes.
- **How It Works**:
  - **Input Validation** (`server/src/utils/validate.js:1-70`): `requireString`, `requireInt`, `requireMoney` (`/^\d{1,10}(\.\d{1,2})?$/`), `optionalDate` (calendar round-trip check), `parsePositiveId`, `parsePagination` (`defaultLimit=20, maxLimit=100`).
  - **In-Memory Login Rate Limiter** (`server/src/middleware/auth.js:52-67`): `Map` keyed by `req.ip`, 15-minute sliding window, `MAX_ATTEMPTS = 25`, returns `429` with `Retry-After`.
  - **Security Headers** (`server/src/index.js:25-26`): `app.disable('x-powered-by')` + `helmet()` (`CSP`, `HSTS`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`).
  - **PGlite Transaction Queue Lock** (`server/src/db.js:27-73`): Promise-chain mutex serializing `connect()` / `withTransaction()`.

---

## 5. How to See It Live

### UI Walkthrough Paths
1. **Login**: Open `http://localhost:5173` -> Sign in via `LoginPage.jsx` (use seeded Admin or Staff credentials).
2. **Products & Search/Sort**: Sidebar -> **Products** (`ProductsPage.jsx`) -> type `"usb"` in search, click **Price** column header to sort, or click **Add Product**.
3. **FIFO/FEFO Stock-In & Stock-Out**: Sidebar -> **Stock** (`StockPage.jsx`) -> **Stock In** (enter product, batch no, qty, expiry date) -> **Stock Out** (verify earliest-expiring batch deducts first in **Batches** and **Movements** tabs).
4. **POS Billing & PDF Invoice**: Sidebar -> **POS / Billing** (`POSPage.jsx`) -> add items, set discount/tax -> **Complete Sale** -> **Invoices** (`InvoicesPage.jsx`) -> click **PDF** to download or **Return** to process a refund.
5. **Low-Stock Alerts, Forecast & EOQ**: Sidebar -> **Dashboard** (`DashboardPage.jsx`) for **Low-Stock Reorder Alerts (EOQ)** and **Sales Trend & 7-Day Forecast**, or **Analytics** (`AnalyticsPage.jsx`) for **Daily / Weekly / Monthly** tabs, **Moving Average**, **Category Revenue**, **Profit Banner** (Admin), and **Export CSV / PDF**.

### Verification `curl` Commands
```bash
# 1. Login and store token in shell variable (replace <EMAIL> and <PASSWORD>)
TOKEN=$(curl -s -X POST http://localhost:4000/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"<EMAIL>","password":"<PASSWORD>"}' | node -e "console.log(JSON.parse(require('fs').readFileSync(0,'utf8')).token)")

# 2. Check RBAC profit endpoint (200 for Admin, 403 for Staff)
curl -i -H "Authorization: Bearer $TOKEN" http://localhost:4000/api/analytics/profit

# 3. Check 60-day trend, 7-day moving average, and linear regression forecast
curl -s -H "Authorization: Bearer $TOKEN" "http://localhost:4000/api/analytics/sales-trend?range=daily"

# 4. Check Low-Stock ROP & EOQ calculations
curl -s -H "Authorization: Bearer $TOKEN" http://localhost:4000/api/analytics/low-stock

# 5. Export CSV / PDF
curl -OJ -H "Authorization: Bearer $TOKEN" http://localhost:4000/api/analytics/export/csv
curl -OJ -H "Authorization: Bearer $TOKEN" http://localhost:4000/api/analytics/export/pdf
```

---

## 6. Honest Limitations & Bugs Found

### Honest Limitations
1. **Stubbed Email Notifier (`server/src/services/alerts.js:8-26`)**: Low-stock email alerts log formatted messages to the server console (`inventory-alerts@stockpulse.local`) rather than connecting to a real SMTP provider.
2. **External `pg_dump` Backup Scripts (`server/scripts/backup.ps1`, `backup.sh`)**: Expect a standalone PostgreSQL `DATABASE_URL` and `pg_dump` binary; they do not back up the embedded `server/.data/postgres` PGlite directory when running in default embedded mode.
3. **`localStorage` JWT Storage (`client/src/api.js:1-10`)**: Stores `stockpulse_token` in `localStorage`, which is convenient for a SPA demo but vulnerable to XSS compared to `HttpOnly` cookies.
4. **In-Memory Rate Limiter (`server/src/middleware/auth.js:52-67`)**: `loginAttempts` is a process-local `Map`; it resets on server restart and does not share state across multiple instances.
5. **Single-Process PGlite Lock (`server/src/db.js:20-25, 88-90`)**: Embedded PGlite locks `server/.data/postgres`, so running `bun run --cwd server test:concurrency` fails while the live server on `:4000` is running.
6. **CSV Formula Injection (`server/src/routes/analytics.js:41-47`)**: `csvEscape` quotes commas/newlines/quotes but does not neutralize leading `=`, `+`, `-`, `@` characters for spreadsheet clients.

### Bugs & Discrepancies Found (Code Not Modified)
1. **Refund Math Ignores Discount & Tax (`server/src/routes/invoices.js:319`)**: `POST /api/invoices/:id/return` computes `refund_amount = unit_price * returnQty` (`698.00` on `INV-001004`), ignoring the invoice's `-$10.00` discount and `+$68.80` tax (`grand_total: 756.80`).
2. **Staff `unit_cost` Leak on Billing & Invoices (`server/src/routes/billing.js:99,153`, `invoices.js:129`)**: `POST /api/billing/checkout` and `GET /api/invoices/:id` (`SELECT ii.*`) return `unit_cost` inside `items` even for `staff`, whereas `products.js` and `stock.js` strip `cost`/`unit_cost`.
3. **Partial Refunds Not Subtracted in Analytics (`server/src/routes/analytics.js:59,103,134,173,198,305,329`)**: Analytics queries filter `WHERE status != 'REFUNDED'`, so `PARTIAL_REFUND` invoices still count 100% of their original `grand_total` and `invoice_items`.
4. **ROP & Safety Stock Discrepancy (`alerts.js` vs `analytics.js`)**: `alerts.js` uses 30-day `stock_movements` + hardcoded `safetyStock = 5` + `stock <= reorder_level || stock <= rop`, whereas `analytics.js` uses 60-day `invoice_items` + dynamic `max(2, ceil(D * 3))` + `stock <= reorder_level`.
5. **Revenue Metric Difference Across Endpoints**: `sales-trend` sums `invoices.grand_total` (`$288,615.68`, post-discount/tax) while `profit` and `category-revenue` sum `invoice_items.total` (`$270,074.04`, pre-discount/tax).
6. **Zero-Demand Fallback (`alerts.js:77`, `analytics.js:229`)**: Products with 0 sales default to `avg_daily_demand = 0.5`.
