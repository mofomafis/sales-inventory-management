import React from 'react';

const COPY = {
  dashboard: {
    title: 'Executive Dashboard (Scheduled for Day 2)',
    summary:
      'KPI cards (Today’s Sales, Stock Value, Low-Stock Count, Admin-only Profit), Chart.js sales trends with moving average & dashed forecast, plus CSV/PDF report exports.',
  },
  billing: {
    title: 'Billing / POS Terminal (Scheduled for Day 2)',
    summary:
      'Transactional checkout cart using NUMERIC(12,2) math, auto-increment INV-000123 numbering, and the Day 1 FEFO/FIFO SELECT ... FOR UPDATE stock deduction engine.',
  },
  invoices: {
    title: 'Invoices & Refunds (Scheduled for Day 2)',
    summary:
      'Invoice ledger with PDFKit receipt download and transactional returns that restore stock back to the original batch and append a RETURN movement.',
  },
  analytics: {
    title: 'Sales Analytics & Forecasting (Scheduled for Day 2)',
    summary:
      'Daily/Weekly/Monthly SQL GROUP BY trends, 7-day moving average, least-squares linear regression 7-day forecast, Top 10 sellers, and EOQ reorder calculator.',
  },
};

export default function ComingSoonPage({ page, onNavigate }) {
  const info = COPY[page] || COPY.dashboard;

  return (
    <div className="card" style={{ maxWidth: 680 }}>
      <span className="badge badge-secondary" style={{ marginBottom: 12 }}>
        Day 1 Scope Guard — Stubbed for Day 2
      </span>
      <h2 style={{ margin: '0 0 8px', fontSize: 20 }}>{info.title}</h2>
      <p style={{ margin: '0 0 20px', fontSize: 14, color: 'var(--muted)', lineHeight: 1.6 }}>
        {info.summary}
      </p>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
        <button type="button" className="btn btn-primary" onClick={() => onNavigate('products')}>
          Open Products & Inventory
        </button>
        <button type="button" className="btn btn-ghost" onClick={() => onNavigate('stock')}>
          Open Stock-In & Movements
        </button>
      </div>
    </div>
  );
}
