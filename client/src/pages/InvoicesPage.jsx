import React, { useCallback, useEffect, useState } from 'react';
import { apiRequest, getToken } from '../api.js';
import { EmptyState, TableSkeleton } from '../components/States.jsx';

export default function InvoicesPage({ user, notify, onNavigate }) {
  const [invoices, setInvoices] = useState([]);
  const [loading, setLoading] = useState(true);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [totalCount, setTotalCount] = useState(0);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');

  // Actions state
  const [downloadingId, setDownloadingId] = useState(null);
  const [refundModal, setRefundModal] = useState(null); // invoice object
  const [refundReason, setRefundReason] = useState('Customer Return');
  const [processingRefund, setProcessingRefund] = useState(false);

  // Invoice Details Modal state
  const [detailsModal, setDetailsModal] = useState(null); // { invoice, items, loading }

  // Load Invoices
  const loadInvoices = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({
        page: String(page),
        limit: '15',
      });
      if (search.trim()) params.set('search', search.trim());
      if (statusFilter) params.set('status', statusFilter);

      const res = await apiRequest(`/api/invoices?${params.toString()}`);
      setInvoices(res.items || res.invoices || []);
      setTotalCount(res.total || (res.items || []).length);
      setTotalPages(res.totalPages || Math.ceil((res.total || 1) / 15) || 1);
    } catch (err) {
      notify(err.message || 'Failed to load invoices', 'error');
    } finally {
      setLoading(false);
    }
  }, [page, search, statusFilter, notify]);

  useEffect(() => {
    const t = setTimeout(loadInvoices, search ? 250 : 0);
    return () => clearTimeout(t);
  }, [loadInvoices, search]);

  // Download PDF
  const handleDownloadPdf = async (invoice) => {
    try {
      setDownloadingId(invoice.id);
      const token = getToken();
      const res = await fetch(`/api/invoices/${invoice.id}/pdf`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) {
        const text = await res.text();
        throw new Error(text || `Failed to download PDF (${res.status})`);
      }
      const blob = await res.blob();
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${invoice.invoice_no || `invoice-${invoice.id}`}.pdf`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.URL.revokeObjectURL(url);
      notify(`PDF downloaded: ${invoice.invoice_no || invoice.id}`);
    } catch (err) {
      notify(err.message || 'Error downloading PDF', 'error');
    } finally {
      setDownloadingId(null);
    }
  };

  // Open Details Modal
  const handleOpenDetails = async (invoice) => {
    setDetailsModal({ invoice, items: [], loading: true });
    try {
      const res = await apiRequest(`/api/invoices/${invoice.id}`);
      setDetailsModal({
        invoice: res.invoice || invoice,
        items: res.items || (res.invoice && res.invoice.items) || [],
        loading: false,
      });
    } catch (err) {
      notify(err.message || 'Failed to load invoice details', 'error');
      setDetailsModal(null);
    }
  };

  // Process Refund
  const handleConfirmRefund = async (e) => {
    if (e) e.preventDefault();
    if (!refundModal) return;

    setProcessingRefund(true);
    try {
      await apiRequest(`/api/invoices/${refundModal.id}/return`, {
        method: 'POST',
        body: {
          reason: refundReason.trim() || 'Customer Return',
        },
      });

      notify(`Invoice ${refundModal.invoice_no} refunded successfully!`, 'success');
      setRefundModal(null);
      setRefundReason('Customer Return');
      // Refresh ledger
      loadInvoices();
    } catch (err) {
      notify(err.message || 'Refund failed', 'error');
    } finally {
      setProcessingRefund(false);
    }
  };

  // Status Badge Helper
  const renderStatusBadge = (status) => {
    switch (status) {
      case 'PAID':
        return <span className="badge badge-primary">PAID</span>;
      case 'REFUNDED':
        return <span className="badge badge-accent">REFUNDED</span>;
      case 'PARTIAL_REFUND':
        return <span className="badge badge-secondary">PARTIAL</span>;
      default:
        return <span className="badge badge-neutral">{status || 'UNKNOWN'}</span>;
    }
  };

  return (
    <div>
      {/* Header and Toolbar */}
      <div className="card" style={{ marginBottom: 20 }}>
        <div className="card-header" style={{ marginBottom: 16 }}>
          <div>
            <h2 className="card-title">Invoices & Sales Ledger</h2>
            <p className="card-subtitle">
              Audit log of completed sales transactions, receipt PDF generation, and batch-restoring returns.
            </p>
          </div>
          {onNavigate && (
            <button
              type="button"
              className="btn btn-accent"
              onClick={() => onNavigate('billing')}
            >
              + New Sale
            </button>
          )}
        </div>

        {/* Toolbar: Search & Filters */}
        <div className="toolbar" style={{ marginBottom: 0 }}>
          <div style={{ position: 'relative', flex: '1 1 240px', maxWidth: 360 }}>
            <input
              type="text"
              className="input"
              style={{ width: '100%', paddingLeft: 34 }}
              placeholder="Search by invoice # or customer..."
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
            />
            <span
              style={{
                position: 'absolute',
                left: 11,
                top: '50%',
                transform: 'translateY(-50%)',
                color: 'var(--muted)',
                fontSize: 13,
              }}
            >
              🔍
            </span>
            {search && (
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  setPage(1);
                }}
                style={{
                  position: 'absolute',
                  right: 10,
                  top: '50%',
                  transform: 'translateY(-50%)',
                  background: 'none',
                  border: 'none',
                  cursor: 'pointer',
                  color: 'var(--muted)',
                  fontSize: 13,
                }}
              >
                ✕
              </button>
            )}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <label style={{ fontSize: 12, fontWeight: 600, color: 'var(--muted)' }}>Status:</label>
            <select
              className="select"
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setPage(1);
              }}
            >
              <option value="">All Statuses</option>
              <option value="PAID">Paid Only</option>
              <option value="REFUNDED">Refunded</option>
              <option value="PARTIAL_REFUND">Partial Refund</option>
            </select>
          </div>

          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={loadInvoices}
            title="Refresh list"
          >
            ↻ Refresh
          </button>
        </div>
      </div>

      {/* Table Card */}
      <div className="card">
        {loading ? (
          <TableSkeleton rows={8} cols={9} />
        ) : invoices.length === 0 ? (
          <EmptyState
            title="No invoices found"
            description={
              search || statusFilter
                ? 'No invoices match your current search or status filter.'
                : 'No sales recorded yet. Head to Billing / POS to create your first invoice.'
            }
            action={
              search || statusFilter ? (
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => {
                    setSearch('');
                    setStatusFilter('');
                    setPage(1);
                  }}
                >
                  Reset Filters
                </button>
              ) : onNavigate ? (
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  onClick={() => onNavigate('billing')}
                >
                  Open Billing / POS
                </button>
              ) : null
            }
          />
        ) : (
          <>
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Invoice #</th>
                    <th>Date / Time</th>
                    <th>Customer</th>
                    <th className="num">Items</th>
                    <th className="num">Subtotal</th>
                    <th className="num">Tax</th>
                    <th className="num">Grand Total</th>
                    <th>Status</th>
                    <th>Cashier</th>
                    <th style={{ textAlign: 'center' }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {invoices.map((inv) => {
                    const isRefunded = inv.status === 'REFUNDED';
                    const itemsCount =
                      inv.items_count !== undefined
                        ? inv.items_count
                        : inv.total_items !== undefined
                        ? inv.total_items
                        : Array.isArray(inv.items)
                        ? inv.items.reduce((sum, it) => sum + (it.qty || 1), 0)
                        : '—';

                    return (
                      <tr key={inv.id}>
                        {/* Invoice Number */}
                        <td>
                          <button
                            type="button"
                            onClick={() => handleOpenDetails(inv)}
                            style={{
                              background: 'none',
                              border: 'none',
                              padding: 0,
                              fontFamily: 'ui-monospace, SFMono-Regular, monospace',
                              fontWeight: 600,
                              color: 'var(--primary)',
                              cursor: 'pointer',
                              textDecoration: 'underline',
                              fontSize: 13,
                            }}
                            title="Click to view line items"
                          >
                            {inv.invoice_no}
                          </button>
                        </td>

                        {/* Date/Time */}
                        <td style={{ color: 'var(--muted)', whiteSpace: 'nowrap' }}>
                          {inv.created_at
                            ? new Date(inv.created_at).toLocaleString([], {
                                year: 'numeric',
                                month: 'short',
                                day: 'numeric',
                                hour: '2-digit',
                                minute: '2-digit',
                              })
                            : '—'}
                        </td>

                        {/* Customer */}
                        <td style={{ fontWeight: 500 }}>
                          {inv.customer_name || 'Walk-in Customer'}
                        </td>

                        {/* Total Items */}
                        <td className="num">{itemsCount}</td>

                        {/* Subtotal */}
                        <td className="num mono">
                          ₹{Number(inv.subtotal || 0).toFixed(2)}
                        </td>

                        {/* Tax */}
                        <td className="num mono">
                          ₹{Number(inv.tax || 0).toFixed(2)}
                        </td>

                        {/* Grand Total */}
                        <td className="num mono" style={{ fontWeight: 700, color: 'var(--text)' }}>
                          ₹{Number(inv.grand_total || 0).toFixed(2)}
                        </td>

                        {/* Status */}
                        <td>{renderStatusBadge(inv.status)}</td>

                        {/* Cashier / User */}
                        <td style={{ color: 'var(--muted)', fontSize: 12 }}>
                          {inv.cashier_name || inv.user_name || (inv.user_id ? `User #${inv.user_id}` : 'Staff')}
                        </td>

                        {/* Action Buttons */}
                        <td>
                          <div style={{ display: 'flex', gap: 6, justifyContent: 'center' }}>
                            {/* Download PDF */}
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              style={{ padding: '4px 8px', fontSize: 12 }}
                              disabled={downloadingId === inv.id}
                              onClick={() => handleDownloadPdf(inv)}
                              title="Download official PDF receipt"
                            >
                              {downloadingId === inv.id ? '...' : '📄 PDF'}
                            </button>

                            {/* Return / Refund */}
                            <button
                              type="button"
                              className={isRefunded ? 'btn btn-ghost btn-sm' : 'btn btn-danger-ghost btn-sm'}
                              style={{ padding: '4px 8px', fontSize: 12 }}
                              disabled={isRefunded}
                              onClick={() => {
                                setRefundModal(inv);
                                setRefundReason('Customer Return');
                              }}
                              title={isRefunded ? 'Invoice already refunded' : 'Process full/partial return'}
                            >
                              {isRefunded ? 'Refunded' : '↩ Return'}
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Pagination */}
            <div className="pagination">
              <span>
                Page {page} of {totalPages} ({totalCount} total invoices)
              </span>
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  Previous
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                >
                  Next
                </button>
              </div>
            </div>
          </>
        )}
      </div>

      {/* Return / Refund Modal */}
      {refundModal && (
        <div className="modal-backdrop" onClick={() => setRefundModal(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <div className="card-header">
              <h3 className="card-title" style={{ color: '#DC2626' }}>
                Process Return / Refund
              </h3>
              <button
                type="button"
                className="pos-remove-btn"
                onClick={() => setRefundModal(null)}
              >
                ✕
              </button>
            </div>

            <p style={{ fontSize: 13, color: 'var(--muted)', marginTop: 0 }}>
              Refunding an invoice will automatically restore batch stock via FEFO/FIFO tracking and
              log a <strong>RETURN</strong> stock movement.
            </p>

            <div
              style={{
                background: 'var(--bg)',
                borderRadius: 8,
                padding: 14,
                marginBottom: 16,
                fontSize: 13,
                display: 'grid',
                gridTemplateColumns: '1fr 1fr',
                gap: 8,
              }}
            >
              <div>
                <span style={{ color: 'var(--muted)' }}>Invoice No:</span>{' '}
                <strong className="mono">{refundModal.invoice_no}</strong>
              </div>
              <div>
                <span style={{ color: 'var(--muted)' }}>Customer:</span>{' '}
                <strong>{refundModal.customer_name}</strong>
              </div>
              <div>
                <span style={{ color: 'var(--muted)' }}>Subtotal:</span>{' '}
                <span className="mono">₹{Number(refundModal.subtotal || 0).toFixed(2)}</span>
              </div>
              <div>
                <span style={{ color: 'var(--muted)' }}>Refund Amount:</span>{' '}
                <strong className="mono" style={{ color: '#DC2626' }}>
                  ₹{Number(refundModal.grand_total || 0).toFixed(2)}
                </strong>
              </div>
            </div>

            <form onSubmit={handleConfirmRefund}>
              <div className="field" style={{ marginBottom: 16 }}>
                <label>Return Reason *</label>
                <input
                  type="text"
                  className="input"
                  required
                  placeholder="e.g. Customer return, defective product, exchange"
                  value={refundReason}
                  onChange={(e) => setRefundReason(e.target.value)}
                />
              </div>

              <div className="modal-actions">
                <button
                  type="button"
                  className="btn btn-ghost"
                  disabled={processingRefund}
                  onClick={() => setRefundModal(null)}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="btn btn-accent"
                  style={{ background: '#DC2626', borderColor: '#DC2626' }}
                  disabled={processingRefund}
                >
                  {processingRefund ? 'Restoring Stock & Refunding...' : 'Confirm Return & Refund'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Invoice Details Modal */}
      {detailsModal && (
        <div className="modal-backdrop" onClick={() => setDetailsModal(null)}>
          <div className="modal" style={{ maxWidth: 640 }} onClick={(e) => e.stopPropagation()}>
            <div className="card-header">
              <div>
                <h3 className="card-title">
                  Invoice <span className="mono">{detailsModal.invoice.invoice_no}</span>
                </h3>
                <span className="card-subtitle">
                  {detailsModal.invoice.customer_name} •{' '}
                  {new Date(detailsModal.invoice.created_at).toLocaleString()}
                </span>
              </div>
              <button
                type="button"
                className="pos-remove-btn"
                onClick={() => setDetailsModal(null)}
              >
                ✕
              </button>
            </div>

            {detailsModal.loading ? (
              <TableSkeleton rows={3} cols={4} />
            ) : (
              <>
                <div className="table-wrap" style={{ marginTop: 12, marginBottom: 16 }}>
                  <table>
                    <thead>
                      <tr>
                        <th>Item</th>
                        <th className="num">Qty</th>
                        <th className="num">Unit Price</th>
                        <th className="num">Total</th>
                      </tr>
                    </thead>
                    <tbody>
                      {(detailsModal.items || []).map((it, idx) => (
                        <tr key={it.id || idx}>
                          <td>
                            <div style={{ fontWeight: 600 }}>{it.product_name || `Product #${it.product_id}`}</div>
                            {it.sku && <div className="pos-product-sku">{it.sku}</div>}
                          </td>
                          <td className="num">{it.qty}</td>
                          <td className="num mono">₹{Number(it.unit_price).toFixed(2)}</td>
                          <td className="num mono">₹{Number(it.total).toFixed(2)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div
                  style={{
                    background: 'var(--bg)',
                    borderRadius: 10,
                    padding: 14,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 6,
                    fontSize: 13,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span style={{ color: 'var(--muted)' }}>Subtotal:</span>
                    <span className="mono">₹{Number(detailsModal.invoice.subtotal || 0).toFixed(2)}</span>
                  </div>
                  {Number(detailsModal.invoice.discount || 0) > 0 && (
                    <div style={{ display: 'flex', justifyContent: 'space-between', color: '#C2410C' }}>
                      <span>Discount:</span>
                      <span className="mono">-₹{Number(detailsModal.invoice.discount).toFixed(2)}</span>
                    </div>
                  )}
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span style={{ color: 'var(--muted)' }}>Tax:</span>
                    <span className="mono">+₹{Number(detailsModal.invoice.tax || 0).toFixed(2)}</span>
                  </div>
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      fontWeight: 700,
                      fontSize: 16,
                      paddingTop: 8,
                      borderTop: '1px solid var(--border)',
                      marginTop: 4,
                    }}
                  >
                    <span>Grand Total:</span>
                    <span className="mono" style={{ color: 'var(--primary)' }}>
                      ₹{Number(detailsModal.invoice.grand_total || 0).toFixed(2)}
                    </span>
                  </div>
                </div>

                <div className="modal-actions">
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={() => handleDownloadPdf(detailsModal.invoice)}
                  >
                    📄 Download PDF Receipt
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => setDetailsModal(null)}
                  >
                    Close
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
