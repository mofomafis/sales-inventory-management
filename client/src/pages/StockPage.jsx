import React, { useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../api.js';
import { EmptyState, TableSkeleton } from '../components/States.jsx';

export default function StockPage({ user, notify }) {
  const isAdmin = user.role === 'admin';
  const [products, setProducts] = useState([]);
  const [batches, setBatches] = useState([]);
  const [movements, setMovements] = useState([]);
  const [moveTotal, setMoveTotal] = useState(0);
  const [movePage, setMovePage] = useState(1);
  const [movePages, setMovePages] = useState(1);
  const [moveType, setMoveType] = useState('');
  const [moveSearch, setMoveSearch] = useState('');
  const [activeLogTab, setActiveLogTab] = useState('movements');
  const [loading, setLoading] = useState(true);

  // Stock-In Form
  const [inForm, setInForm] = useState({
    product_id: '',
    batch_no: '',
    qty: '10',
    cost: '',
    expiry_date: '',
    ref: '',
  });
  const [submittingIn, setSubmittingIn] = useState(false);

  // Quick FEFO/FIFO Stock-Out Form (for Day 1 testing before POS lands on Day 2)
  const [outForm, setOutForm] = useState({ product_id: '', qty: '1', ref: 'MANUAL-DISPATCH' });
  const [submittingOut, setSubmittingOut] = useState(false);

  const loadProducts = useCallback(async () => {
    try {
      const data = await apiRequest('/api/products?limit=100&sortBy=name&sortDir=asc');
      const items = data.items || [];
      setProducts(items);
      if (items.length) {
        setInForm((f) => (f.product_id ? f : { ...f, product_id: String(items[0].id) }));
        setOutForm((f) => (f.product_id ? f : { ...f, product_id: String(items[0].id) }));
      }
    } catch (err) {
      notify(err.message, 'error');
    }
  }, [notify]);

  const loadLedger = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ page: String(movePage), limit: '15' });
      if (moveType) params.set('type', moveType);
      if (moveSearch.trim()) params.set('search', moveSearch.trim());

      const [movData, batchData] = await Promise.all([
        apiRequest(`/api/stock/movements?${params.toString()}`),
        apiRequest('/api/stock/batches?onlyActive=true'),
      ]);
      setMovements(movData.items || []);
      setMoveTotal(movData.total || 0);
      setMovePages(movData.totalPages || 1);
      setBatches(batchData.items || []);
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setLoading(false);
    }
  }, [movePage, moveType, moveSearch, notify]);

  useEffect(() => {
    loadProducts();
  }, [loadProducts]);

  useEffect(() => {
    const t = setTimeout(loadLedger, moveSearch ? 200 : 0);
    return () => clearTimeout(t);
  }, [loadLedger, moveSearch]);

  const handleStockIn = async (e) => {
    e.preventDefault();
    setSubmittingIn(true);
    try {
      const res = await apiRequest('/api/stock/in', {
        method: 'POST',
        body: {
          product_id: Number(inForm.product_id),
          batch_no: inForm.batch_no,
          qty: Number(inForm.qty),
          cost: inForm.cost,
          expiry_date: inForm.expiry_date || null,
          ref: inForm.ref || undefined,
        },
      });
      notify(`Stock-In recorded (${res.batch.batch_no}). New stock: ${res.new_stock}`);
      setInForm((f) => ({ ...f, batch_no: '', qty: '10', expiry_date: '', ref: '' }));
      loadProducts();
      loadLedger();
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setSubmittingIn(false);
    }
  };

  const handleStockOut = async (e) => {
    e.preventDefault();
    setSubmittingOut(true);
    try {
      const res = await apiRequest('/api/stock/out', {
        method: 'POST',
        body: {
          product_id: Number(outForm.product_id),
          qty: Number(outForm.qty),
          ref: outForm.ref || 'MANUAL-OUT',
        },
      });
      const summary = res.deductions.map((d) => `${d.batch_no} (-${d.qty})`).join(', ');
      notify(`FEFO/FIFO Stock-Out complete: ${summary}. Remaining: ${res.new_stock}`);
      loadProducts();
      loadLedger();
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setSubmittingOut(false);
    }
  };

  const badgeForType = (type) => {
    if (type === 'IN') return 'badge badge-secondary';
    if (type === 'OUT') return 'badge badge-primary';
    return 'badge badge-accent';
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <div className="grid-2">
        {/* Stock-In Card */}
        <div className="card">
          <div className="card-header" style={{ marginBottom: 12 }}>
            <div>
              <h2 className="card-title">Stock-In (Purchase Entry)</h2>
              <p className="card-subtitle">Creates a tracked batch and appends an IN movement log entry.</p>
            </div>
          </div>

          <form onSubmit={handleStockIn} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div className="field">
              <label>Product *</label>
              <select
                className="select"
                required
                value={inForm.product_id}
                onChange={(e) => setInForm((f) => ({ ...f, product_id: e.target.value }))}
              >
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.sku} — {p.name} (Stock: {p.stock})
                  </option>
                ))}
              </select>
            </div>

            <div className="grid-2">
              <div className="field">
                <label>Batch No *</label>
                <input
                  className="input"
                  required
                  placeholder="BATCH-2026-01"
                  value={inForm.batch_no}
                  onChange={(e) => setInForm((f) => ({ ...f, batch_no: e.target.value }))}
                />
              </div>
              <div className="field">
                <label>Quantity *</label>
                <input
                  className="input"
                  type="number"
                  min="1"
                  required
                  value={inForm.qty}
                  onChange={(e) => setInForm((f) => ({ ...f, qty: e.target.value }))}
                />
              </div>
            </div>

            <div className="grid-2">
              <div className="field">
                <label>Unit Purchase Cost ($) *</label>
                <input
                  className="input"
                  type="number"
                  step="0.01"
                  min="0"
                  required
                  placeholder="15.00"
                  value={inForm.cost}
                  onChange={(e) => setInForm((f) => ({ ...f, cost: e.target.value }))}
                />
              </div>
              <div className="field">
                <label>Expiry Date (optional — enables FEFO)</label>
                <input
                  className="input"
                  type="date"
                  value={inForm.expiry_date}
                  onChange={(e) => setInForm((f) => ({ ...f, expiry_date: e.target.value }))}
                />
              </div>
            </div>

            <div className="field">
              <label>Purchase Order / Ref (optional)</label>
              <input
                className="input"
                placeholder="PO-2026-884"
                value={inForm.ref}
                onChange={(e) => setInForm((f) => ({ ...f, ref: e.target.value }))}
              />
            </div>

            <button type="submit" className="btn btn-primary" disabled={submittingIn || !products.length}>
              {submittingIn ? 'Recording Stock-In...' : 'Record Stock-In Batch'}
            </button>
          </form>
        </div>

        {/* Stock-Out Card */}
        <div className="card">
          <div className="card-header" style={{ marginBottom: 12 }}>
            <div>
              <h2 className="card-title">Stock-Out (FEFO / FIFO Deduction)</h2>
              <p className="card-subtitle">
                Deducts earliest-expiring batches first (FEFO), then oldest received (FIFO), inside a locked transaction.
              </p>
            </div>
          </div>

          <form onSubmit={handleStockOut} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div className="field">
              <label>Product *</label>
              <select
                className="select"
                required
                value={outForm.product_id}
                onChange={(e) => setOutForm((f) => ({ ...f, product_id: e.target.value }))}
              >
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.sku} — {p.name} (Available: {p.stock})
                  </option>
                ))}
              </select>
            </div>

            <div className="grid-2">
              <div className="field">
                <label>Quantity to Deduct *</label>
                <input
                  className="input"
                  type="number"
                  min="1"
                  required
                  value={outForm.qty}
                  onChange={(e) => setOutForm((f) => ({ ...f, qty: e.target.value }))}
                />
              </div>
              <div className="field">
                <label>Reference</label>
                <input
                  className="input"
                  value={outForm.ref}
                  onChange={(e) => setOutForm((f) => ({ ...f, ref: e.target.value }))}
                  placeholder="MANUAL-DISPATCH"
                />
              </div>
            </div>

            <div
              style={{
                padding: 12,
                borderRadius: 10,
                background: 'var(--primary-soft)',
                color: 'var(--primary)',
                fontSize: 12,
                lineHeight: 1.5,
              }}
            >
              Uses PostgreSQL <code>SELECT ... FOR UPDATE</code> row locking across product &amp; batches so concurrent requests can never drive stock below zero.
            </div>

            <button type="submit" className="btn btn-secondary" disabled={submittingOut || !products.length}>
              {submittingOut ? 'Deducting...' : 'Run FEFO / FIFO Stock-Out'}
            </button>
          </form>
        </div>
      </div>

      {/* Movement Log & Active Batches Card */}
      <div className="card">
        <div className="card-header">
          <div className="tabs">
            <button
              type="button"
              className={`tab ${activeLogTab === 'movements' ? 'active' : ''}`}
              onClick={() => setActiveLogTab('movements')}
            >
              Stock Movement Log ({moveTotal})
            </button>
            <button
              type="button"
              className={`tab ${activeLogTab === 'batches' ? 'active' : ''}`}
              onClick={() => setActiveLogTab('batches')}
            >
              Active Batches — FEFO/FIFO Queue ({batches.length})
            </button>
          </div>
        </div>

        {activeLogTab === 'movements' ? (
          <>
            <div className="toolbar">
              <input
                className="input"
                style={{ flex: '1 1 220px' }}
                placeholder="Search SKU, product name, or reference..."
                value={moveSearch}
                onChange={(e) => {
                  setMoveSearch(e.target.value);
                  setMovePage(1);
                }}
              />
              <select
                className="select"
                value={moveType}
                onChange={(e) => {
                  setMoveType(e.target.value);
                  setMovePage(1);
                }}
              >
                <option value="">All Types</option>
                <option value="IN">IN (Purchase)</option>
                <option value="OUT">OUT (Sale / Dispatch)</option>
                <option value="RETURN">RETURN (Refund)</option>
              </select>
            </div>

            {loading ? (
              <TableSkeleton rows={6} cols={7} />
            ) : movements.length === 0 ? (
              <EmptyState title="No movements match" description="Record a Stock-In or Stock-Out to see audit entries." />
            ) : (
              <>
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>Type</th>
                        <th>SKU</th>
                        <th>Product</th>
                        <th>Batch</th>
                        <th className="num">Qty</th>
                        <th>Reference</th>
                        <th>Recorded By</th>
                        <th>Timestamp</th>
                      </tr>
                    </thead>
                    <tbody>
                      {movements.map((m) => (
                        <tr key={m.id}>
                          <td>
                            <span className={badgeForType(m.type)}>{m.type}</span>
                          </td>
                          <td className="mono">{m.sku}</td>
                          <td style={{ fontWeight: 500 }}>{m.product_name}</td>
                          <td className="mono" style={{ color: 'var(--muted)' }}>{m.batch_no || '—'}</td>
                          <td className="num" style={{ fontWeight: 600 }}>
                            {m.type === 'OUT' ? `-${m.qty}` : `+${m.qty}`}
                          </td>
                          <td className="mono">{m.ref}</td>
                          <td>{m.user_name || 'System'}</td>
                          <td style={{ color: 'var(--muted)', whiteSpace: 'nowrap' }}>
                            {new Date(m.created_at).toLocaleString()}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="pagination">
                  <span>
                    Page {movePage} of {movePages} ({moveTotal} movements)
                  </span>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      disabled={movePage <= 1}
                      onClick={() => setMovePage((p) => Math.max(1, p - 1))}
                    >
                      Previous
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      disabled={movePage >= movePages}
                      onClick={() => setMovePage((p) => Math.min(movePages, p + 1))}
                    >
                      Next
                    </button>
                  </div>
                </div>
              </>
            )}
          </>
        ) : loading ? (
          <TableSkeleton rows={6} cols={isAdmin ? 7 : 6} />
        ) : batches.length === 0 ? (
          <EmptyState title="No active batches" description="Record a Stock-In entry to create an inventory batch." />
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>SKU</th>
                  <th>Product</th>
                  <th>Batch No</th>
                  <th className="num">Remaining / Initial</th>
                  {isAdmin && <th className="num">Batch Cost</th>}
                  <th>Expiry Date (FEFO)</th>
                  <th>Received At</th>
                </tr>
              </thead>
              <tbody>
                {batches.map((b) => (
                  <tr key={b.id}>
                    <td className="mono">{b.sku}</td>
                    <td style={{ fontWeight: 500 }}>{b.product_name}</td>
                    <td className="mono">{b.batch_no}</td>
                    <td className="num" style={{ fontWeight: 600 }}>
                      {b.remaining_qty} / {b.qty}
                    </td>
                    {isAdmin && <td className="num">${Number(b.cost).toFixed(2)}</td>}
                    <td>
                      {b.expiry_date ? (
                        <span className="badge badge-accent">{String(b.expiry_date).slice(0, 10)}</span>
                      ) : (
                        <span style={{ color: 'var(--muted)' }}>No expiry (FIFO)</span>
                      )}
                    </td>
                    <td style={{ color: 'var(--muted)', whiteSpace: 'nowrap' }}>
                      {new Date(b.received_at).toLocaleDateString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
