# StockPulse — Judge Talk Track & Q&A

## 1. 3-Minute Spoken Walkthrough Script

> **Goal:** Walk a judge smoothly from login through warehouse batching, POS checkout, returns, and predictive analytics in ~3 minutes.

### [0:00–0:25] Login & Role-Based Access
"Welcome to **StockPulse**, a retail inventory and POS system built on React, Express, Bun, and PostgreSQL. Let's sign in as an **Admin** on the login page. Behind the scenes, passwords are verified with salted **bcrypt** (`$2b$10$`), and the server issues a 12-hour **HS256 JWT**. Notice that Admins see wholesale cost and profit margins across the app, while Staff accounts are blocked at the API level (`403 Forbidden`) from profit analytics and product deletions."

### [0:25–1:00] Add Stock & FIFO/FEFO Batching
"Let's open **Stock** and receive a new shipment using **Stock In**. Every incoming shipment creates a tracked batch in `stock_batches` with its own unit cost, receipt timestamp, and optional expiry date. When inventory leaves the warehouse, StockPulse uses **FEFO — First Expired, First Out — with FIFO tie-breaking**: PostgreSQL sorts active batches by `expiry_date ASC NULLS LAST, received_at ASC, id ASC` using a composite B-tree index (`idx_batches_fefo`). Expiring goods always ship first, and non-expiring batches stay last."

### [1:00–1:40] POS Sale, Concurrency & Invoice PDF
"Now let's switch to **POS / Billing** and ring up a sale. All money math is converted to **integer cents** in `money.js` and stored as `NUMERIC(12,2)` in PostgreSQL so there is zero floating-point drift. When I click **Complete Sale**, the backend opens an **ACID transaction** with `SELECT ... FOR UPDATE` row locks on the product and batches, plus an atomic PostgreSQL sequence (`nextval('invoice_no_seq')`) for the `INV-` number. Even if 20 cashiers check out the last 5 units at the exact same millisecond, exactly 5 succeed and 15 get a clean `409 Conflict`—stock never goes negative. From **Invoices**, we can immediately download a **PDFKit** receipt."

### [1:40–2:10] Returns & Batch Restoration
"If a customer brings an item back, we click **Return** on the invoice. Inside a transaction, StockPulse restores both the product's total stock and the **exact original batch** it came from, writes a `RETURN` entry to our immutable `stock_movements` audit log, and updates the invoice status to `PARTIAL_REFUND` or `REFUNDED`."

### [2:10–3:00] Low-Stock Alerts, 7-Day Forecast & EOQ
"Finally, let's look at the **Dashboard** and **Analytics** pages. After every sale—and once an hour via `node-cron`—StockPulse checks **Reorder Points (ROP)** so low-stock items surface immediately in the **Action Needed** badge and table. On the chart, we smooth daily revenue noise with a **7-day moving average**, and project the next 7 days using a **hand-written ordinary least-squares linear regression (`y = mx + b`)** over 60 days of seeded history—showing a steady `+$70.08/day` growth trend. And for every low-stock item, we compute **Economic Order Quantity (`EOQ = sqrt(2DS / H)`)** so the store manager knows not just *when* to reorder, but *how much* to order. You can also export the full report as CSV or PDF with one click."

---

## 2. 10 Likely Judge Questions & Grounded Answers

### 1. Why did you use integer cents in JavaScript instead of standard floating-point numbers?
In JavaScript, IEEE-754 floats produce rounding errors like `0.1 + 0.2 = 0.30000000000000004`. In `server/src/utils/money.js`, `toCents` parses decimal strings into integer cents (`$349.00 -> 34900`), performs all additions, discounts, and tax rounding in integers, and `fromCents` formats back to 2-decimal strings stored in PostgreSQL `NUMERIC(12,2)`.

### 2. How do you guarantee two cashiers can't oversell the last item at the same time?
Every checkout runs inside `withTransaction` (`server/src/db.js`) and executes `SELECT ... FOR UPDATE` on both `products` and `stock_batches` (`server/src/routes/stock.js`). In embedded PGlite mode, `PgliteAdapter._lock` also serializes concurrent transactions with a Promise-chain mutex. Our live 20-way parallel checkout test against a 5-unit product produces `5 x 201` and `15 x 409 Conflict`, with final stock at `0`.

### 3. How does your FEFO/FIFO logic handle products that don't have an expiration date?
The batch query in `deductStockTx` (`server/src/routes/stock.js:41-42`) orders by `expiry_date ASC NULLS LAST, received_at ASC, id ASC`. Because of `NULLS LAST`, batches with an expiration date are always consumed earliest-first (FEFO), while non-expiring (`NULL`) batches are consumed last in oldest-received order (FIFO).

### 4. Did you use an external ML library for the 7-day sales forecast?
No. In `server/src/routes/analytics.js` (L358–416), we implemented ordinary least-squares linear regression (`y = mx + b`) directly in JavaScript over the 60-day daily revenue series (`n = 60`, slope `m = 70.0756`, intercept `b = 2743.03`) and projected `step = 1..7` forward, clamped at `0`.

### 5. What is the difference between the 7-day moving average and the linear regression line?
The **7-day moving average** (`analytics.js:343-355`) averages the trailing 7 days at each point to smooth out weekday-vs-weekend spikes so humans can read the recent curve. The **linear regression** fits one straight trend line across all 60 days to project the next 7 days.

### 6. How does StockPulse decide *when* to reorder vs. *how much* to reorder?
- **When to reorder (ROP):** `Reorder Point = ceil(D * lead_time_days + safety_stock)`, where `D` is average daily demand.
- **How much to reorder (EOQ):** `EOQ = round(sqrt(2DS / H))` (`analytics.js:222-252`), balancing fixed order cost (`S = $50`) against annual holding cost (`H = 20% of unit cost`, floored at `$0.50`). The final `suggested_reorder_qty` is `max(EOQ, (reorder_level - current_stock) + safety_stock)`.

### 7. What happens to batch tracking when a customer returns an item?
`POST /api/invoices/:id/return` (`server/src/routes/invoices.js:225-393`) looks up the original `invoice_items.batch_id`, restores `stock_batches.remaining_qty` on that exact batch, increments `products.stock`, inserts a `RETURN` row in `stock_movements`, and updates the invoice status to `PARTIAL_REFUND` or `REFUNDED`.

### 8. How do you enforce role-based security between Admin and Staff?
`requireAuth` verifies the HS256 JWT (`server/src/middleware/auth.js`), `requireRole('admin')` blocks Staff with `403 Forbidden` on `DELETE /api/products/:id`, `DELETE /api/suppliers/:id`, and `GET /api/analytics/profit`, and `sanitizeProduct` strips wholesale `cost` from product/stock responses for Staff. *(Honest note: we also identified and documented a minor gap where `unit_cost` is still returned on `POST /api/billing/checkout` and `GET /api/invoices/:id` for Staff.)*

### 9. Are low-stock email alerts actually sending real emails right now?
No—we are transparent about that. `emailNotifier.sendLowStockAlert` (`server/src/services/alerts.js:8-26`) is currently a stubbed mail interface that logs formatted alerts to the server console (`inventory-alerts@stockpulse.local`). It is wired to both post-checkout hooks and an hourly `node-cron` (`0 * * * *`) schedule so swapping in SMTP/Nodemailer requires changing only that single function.

### 10. What real bugs or limitations did your own audit uncover?
We documented all findings honestly in `docs/ALGORITHM_REPORT.md`:
1. `POST /api/invoices/:id/return` calculates `refund_amount = unit_price * qty`, ignoring invoice-level discounts and taxes.
2. `analytics.js` filters `status != 'REFUNDED'`, so `PARTIAL_REFUND` invoices still count 100% of their original revenue.
3. `alerts.js` and `analytics.js` use slightly different ROP/safety-stock formulas (30-day `stock_movements` + fixed safety stock `5` vs. 60-day `invoice_items` + dynamic `max(2, ceil(D * 3))`).
4. `unit_cost` appears in `billing/checkout` and `invoices/:id` responses for Staff.
