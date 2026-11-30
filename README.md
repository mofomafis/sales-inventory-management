# StockPulse — Sales & Inventory Management

Clean, modern sales & inventory web app built with **React (Vite)**, **Node.js + Express**, **PostgreSQL** (with embedded PGlite fallback), **JWT**, **bcrypt**, **PDFKit**, **Chart.js**, and **node-cron** powered by **Bun**.

- **Live Demo (Vercel):** https://sales-inventory-management-weld.vercel.app
- **All 7 Screen Designs (Canva):** https://canva.link/sr2kilsh134puhf
- **Algorithms & Audit Report:** [docs/ALGORITHM_REPORT.md](docs/ALGORITHM_REPORT.md) | [docs/JUDGE_TALK_TRACK.md](docs/JUDGE_TALK_TRACK.md)
- **Design Palette:** Primary `#1E40AF`, Secondary `#0EA5E9`, Accent `#F97316`, Neutrals `#F8FAFC` / `#FFFFFF` / `#0F172A` / `#64748B`, Inter font.

## 3-Command Setup

First copy `.env.example` to `.env` and set your PostgreSQL `DATABASE_URL` (local Postgres or Supabase PostgreSQL URI; if unset, PGlite embedded Postgres is used automatically).

```bash
# 1. Install dependencies (using Bun)
bun install --cwd server && bun install --cwd client

# 2. Migrate schema & seed realistic demo data (2 users, 4 suppliers, 40 products, 60 days of sales history, batches)
bun run --cwd server setup

# 3. Run API + React app (in two terminals)
bun run --cwd server dev
# and in a second terminal:
bun run --cwd client dev
```

Open `http://localhost:5173`.

### Demo Credentials
- **Admin (Full access):** `admin@demo.com` / `admin123`
- **Staff (No product deletion, no unit cost/profit):** `staff@demo.com` / `staff123`

## Verification & Operations

### Verification & Concurrency Suites
```bash
# Day 1 verification (Auth, Product CRUD, Stock-In, FEFO/FIFO stock-out, 409 negative-stock guard)
bun run --cwd server verify:day1

# Day 2 verification (Checkout -> Invoice PDF -> Return/Refund -> Stock Restored -> Low-Stock Alert -> Analytics endpoints)
bun run --cwd server verify:day2

# Concurrency stress test (20 parallel checkouts on 5 units -> 5 succeed with 201, 15 fail with 409, stock === 0)
bun run --cwd server test:concurrency
```

### Database Backup (`pg_dump`)
Reads `DATABASE_URL` from the environment or `.env` and writes a timestamped `.sql` dump to `server/backups/`:

```bash
# Linux / macOS / Git Bash
./server/scripts/backup.sh
```

```powershell
# Windows PowerShell
.\server\scripts\backup.ps1
```

## Status — Real vs Stubbed

| Step / Area | Status | Notes |
|---|---|---|
| 7 UI Screen Mockups | **REAL (Canva)** | Created via Canva MCP (`DAHbRdS0c-M`), matching strict palette & layout |
| Step 1: Auth & Role Guards | **REAL** | `bcrypt` hashing, JWT sessions, `requireAuth`, `requireRole('admin')`, login rate limit, Helmet security headers |
| Step 2: Products & Suppliers | **REAL** | Full CRUD, `UNIQUE` SKU index, B-tree `category` index, `ILIKE` search, `ORDER BY` sort, pagination |
| Step 3: Stock-In, FEFO/FIFO & Movements | **REAL** | Batches (`expiry_date` optional), `SELECT ... FOR UPDATE` FEFO/FIFO deduction, `stock_movements` audit log |
| Step 4: Transactional Billing & POS | **REAL** | Auto `INV-000001` sequence, NUMERIC integer-cents math, PDFKit invoice streaming, transactional refund restoring stock |
| Step 5: Low-Stock Alerts | **REAL / STUBBED** | **REAL:** Post-sale low-stock check, ROP calculation, hourly `node-cron` job. **STUBBED:** console-logged email notifier |
| Step 6: Analytics Backend & Seed | **REAL** | 60-day seeded history (6 low-stock items), Daily/Weekly/Monthly trends, 7-day moving average, least-squares linear regression forecast, Top 10, Category revenue, Admin-only profit (403 for Staff), EOQ reorder |
| Step 7: Dashboard, Analytics UI & Exports | **REAL** | Chart.js (`chart.js/auto`) Dashboard & Analytics pages, KPI cards, date/granularity filters, Admin-only profit visibility, JWT-authenticated CSV & PDF report downloads |
| Step 8: Concurrency, Backups & Polish | **REAL** | 20-way parallel checkout test (`test:concurrency`), strict query/body validation, `pg_dump` backup scripts (`backup.sh` / `backup.ps1`), production client build |
