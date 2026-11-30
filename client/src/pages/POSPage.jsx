import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { apiRequest, getToken } from '../api.js';
import { EmptyState } from '../components/States.jsx';

export default function POSPage({ user, notify, onNavigate }) {
  // Catalog state
  const [products, setProducts] = useState([]);
  const [categories, setCategories] = useState([]);
  const [selectedCategory, setSelectedCategory] = useState('All');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);

  // Cart state
  const [cart, setCart] = useState([]);
  const [customerName, setCustomerName] = useState('Walk-in Customer');
  const [discountType, setDiscountType] = useState('percent'); // 'percent' | 'fixed'
  const [discountValue, setDiscountValue] = useState(0);
  const [taxRate, setTaxRate] = useState(8); // 8% default
  const [submitting, setSubmitting] = useState(false);

  // Completed invoice modal/banner state
  const [completedInvoice, setCompletedInvoice] = useState(null);
  const [downloadingPdf, setDownloadingPdf] = useState(false);

  // Fetch product catalog & categories
  const loadCatalog = useCallback(async () => {
    try {
      setLoading(true);
      const data = await apiRequest('/api/products?limit=100&sortBy=name&sortDir=asc');
      setProducts(data.items || []);
      if (data.categories && data.categories.length) {
        setCategories(['All', ...data.categories]);
      } else {
        const uniqueCats = Array.from(new Set((data.items || []).map((p) => p.category).filter(Boolean)));
        setCategories(['All', ...uniqueCats]);
      }
    } catch (err) {
      notify(err.message || 'Failed to load products', 'error');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    loadCatalog();
  }, [loadCatalog]);

  // Cart item map for fast lookup
  const cartMap = useMemo(() => {
    const map = new Map();
    for (const item of cart) {
      map.set(item.product.id, item.qty);
    }
    return map;
  }, [cart]);

  // Filtered products (instant search by name/SKU + category pill)
  const filteredProducts = useMemo(() => {
    const term = search.trim().toLowerCase();
    return products.filter((prod) => {
      const matchCategory = selectedCategory === 'All' || prod.category === selectedCategory;
      const matchSearch =
        !term ||
        prod.name?.toLowerCase().includes(term) ||
        prod.sku?.toLowerCase().includes(term);
      return matchCategory && matchSearch;
    });
  }, [products, search, selectedCategory]);

  // Cart operations
  const addToCart = (product) => {
    const currentQty = cartMap.get(product.id) || 0;
    if (product.stock <= currentQty) {
      notify(`Only ${product.stock} items available in stock`, 'error');
      return;
    }
    setCart((prev) => {
      const existing = prev.find((item) => item.product.id === product.id);
      if (existing) {
        return prev.map((item) =>
          item.product.id === product.id ? { ...item, qty: item.qty + 1 } : item
        );
      }
      return [...prev, { product, qty: 1 }];
    });
  };

  const updateQty = (productId, delta) => {
    setCart((prev) =>
      prev
        .map((item) => {
          if (item.product.id === productId) {
            const newQty = item.qty + delta;
            const maxStock = item.product.stock;
            if (newQty > maxStock) {
              notify(`Cannot add more than ${maxStock} in stock`, 'error');
              return item;
            }
            if (newQty <= 0) return null;
            return { ...item, qty: newQty };
          }
          return item;
        })
        .filter(Boolean)
    );
  };

  const removeFromCart = (productId) => {
    setCart((prev) => prev.filter((item) => item.product.id !== productId));
  };

  const clearCart = () => {
    setCart([]);
  };

  // Calculations
  const subtotal = useMemo(() => {
    return cart.reduce((acc, item) => {
      const price = Number(item.product.price) || 0;
      return acc + price * item.qty;
    }, 0);
  }, [cart]);

  const discountAmount = useMemo(() => {
    const val = Math.max(0, Number(discountValue) || 0);
    if (discountType === 'percent') {
      const boundedPercent = Math.min(100, val);
      return (subtotal * boundedPercent) / 100;
    }
    return Math.min(subtotal, val);
  }, [subtotal, discountType, discountValue]);

  const taxableAmount = Math.max(0, subtotal - discountAmount);
  const taxAmount = (taxableAmount * (Math.max(0, Number(taxRate) || 0))) / 100;
  const grandTotal = taxableAmount + taxAmount;
  const totalItemCount = cart.reduce((sum, item) => sum + item.qty, 0);

  // Download PDF
  const handleDownloadPdf = async (invoiceId, invoiceNo) => {
    try {
      setDownloadingPdf(true);
      const token = getToken();
      const res = await fetch(`/api/invoices/${invoiceId}/pdf`, {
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
      a.download = `${invoiceNo || `invoice-${invoiceId}`}.pdf`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.URL.revokeObjectURL(url);
      notify('Invoice PDF downloaded successfully');
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setDownloadingPdf(false);
    }
  };

  // Checkout submission
  const handleCheckout = async (e) => {
    if (e) e.preventDefault();
    if (!cart.length) {
      notify('Cart is empty. Add products to generate an invoice.', 'error');
      return;
    }

    setSubmitting(true);
    try {
      const payload = {
        customer_name: (customerName || '').trim() || 'Walk-in Customer',
        items: cart.map((item) => ({
          product_id: item.product.id,
          productId: item.product.id,
          qty: item.qty,
          unit_price: Number(item.product.price),
        })),
        subtotal: Number(subtotal.toFixed(2)),
        discount: Number(discountAmount.toFixed(2)),
        tax: Number(taxAmount.toFixed(2)),
        grand_total: Number(grandTotal.toFixed(2)),
      };

      const res = await apiRequest('/api/billing/checkout', {
        method: 'POST',
        body: payload,
      });

      const invoice = res.invoice || res;
      notify(`Invoice ${invoice.invoice_no || ''} generated successfully!`, 'success');
      setCompletedInvoice(invoice);
      clearCart();
      // Refresh catalog stock
      loadCatalog();
    } catch (err) {
      notify(err.message || 'Checkout failed', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div>
      {/* Checkout Success Banner */}
      {completedInvoice && (
        <div className="invoice-success-card">
          <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
            <div
              style={{
                width: 42,
                height: 42,
                borderRadius: 10,
                background: '#10B981',
                color: '#fff',
                display: 'grid',
                placeItems: 'center',
                fontSize: 20,
                fontWeight: 700,
              }}
            >
              ✓
            </div>
            <div>
              <div style={{ fontSize: 16, fontWeight: 700, color: '#065F46' }}>
                Invoice {completedInvoice.invoice_no} Generated!
              </div>
              <div style={{ fontSize: 13, color: '#047857' }}>
                Customer: <strong>{completedInvoice.customer_name}</strong> • Grand Total:{' '}
                <strong>${Number(completedInvoice.grand_total || 0).toFixed(2)}</strong>
              </div>
            </div>
          </div>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={downloadingPdf}
              onClick={() => handleDownloadPdf(completedInvoice.id, completedInvoice.invoice_no)}
            >
              {downloadingPdf ? 'Downloading...' : '📄 Download PDF'}
            </button>
            {onNavigate && (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={() => onNavigate('invoices')}
              >
                View in Ledger
              </button>
            )}
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              style={{ minWidth: 32 }}
              onClick={() => setCompletedInvoice(null)}
              title="Close"
            >
              ✕
            </button>
          </div>
        </div>
      )}

      <div className="pos-layout">
        {/* Left Column: Product Catalog */}
        <div className="pos-catalog">
          <div className="pos-catalog-header">
            {/* Search Input */}
            <div style={{ position: 'relative' }}>
              <input
                type="text"
                className="input"
                style={{ width: '100%', paddingLeft: 36 }}
                placeholder="Instant search by product name or SKU..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <span
                style={{
                  position: 'absolute',
                  left: 12,
                  top: '50%',
                  transform: 'translateY(-50%)',
                  color: 'var(--muted)',
                  fontSize: 14,
                }}
              >
                🔍
              </span>
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  style={{
                    position: 'absolute',
                    right: 10,
                    top: '50%',
                    transform: 'translateY(-50%)',
                    background: 'none',
                    border: 'none',
                    cursor: 'pointer',
                    color: 'var(--muted)',
                    fontSize: 14,
                  }}
                >
                  ✕
                </button>
              )}
            </div>

            {/* Category Filter Pills */}
            <div className="category-pills">
              {categories.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  className={`category-pill ${selectedCategory === cat ? 'active' : ''}`}
                  onClick={() => setSelectedCategory(cat)}
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>

          {/* Products Grid */}
          {loading ? (
            <div className="pos-product-grid">
              {Array.from({ length: 8 }).map((_, i) => (
                <div key={i} className="card" style={{ height: 160 }}>
                  <div className="skeleton" style={{ width: '40%', marginBottom: 12 }} />
                  <div className="skeleton" style={{ width: '80%', marginBottom: 8 }} />
                  <div className="skeleton" style={{ width: '60%', marginBottom: 16 }} />
                  <div className="skeleton" style={{ width: '50%' }} />
                </div>
              ))}
            </div>
          ) : filteredProducts.length === 0 ? (
            <div className="card">
              <EmptyState
                title="No products found"
                description={
                  search
                    ? `No products match "${search}" in ${selectedCategory}`
                    : `No products available in ${selectedCategory}`
                }
                action={
                  search || selectedCategory !== 'All' ? (
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => {
                        setSearch('');
                        setSelectedCategory('All');
                      }}
                    >
                      Reset Filters
                    </button>
                  ) : null
                }
              />
            </div>
          ) : (
            <div className="pos-product-grid">
              {filteredProducts.map((prod) => {
                const inCartQty = cartMap.get(prod.id) || 0;
                const remainingStock = Math.max(0, prod.stock - inCartQty);
                const isOutOfStock = prod.stock <= 0;
                const isCartMaxed = remainingStock === 0 && inCartQty > 0;
                const isLowStock =
                  !isOutOfStock && prod.stock <= (prod.reorder_level || 10);

                return (
                  <div
                    key={prod.id}
                    className={`pos-product-card ${isOutOfStock ? 'out-of-stock' : ''}`}
                  >
                    <div className="pos-product-meta">
                      <div
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          gap: 6,
                        }}
                      >
                        <span className="badge badge-neutral" style={{ fontSize: 10 }}>
                          {prod.category}
                        </span>
                        {isOutOfStock ? (
                          <span className="pos-stock-pill pos-stock-out">Out of stock</span>
                        ) : isLowStock ? (
                          <span className="pos-stock-pill pos-stock-low">
                            Low: {prod.stock}
                          </span>
                        ) : (
                          <span className="pos-stock-pill pos-stock-ok">
                            Stock: {prod.stock}
                          </span>
                        )}
                      </div>
                      <div className="pos-product-name" title={prod.name}>
                        {prod.name}
                      </div>
                      <div className="pos-product-sku">{prod.sku}</div>
                    </div>

                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        marginTop: 8,
                      }}
                    >
                      <div className="pos-product-price">
                        ${Number(prod.price || 0).toFixed(2)}
                      </div>
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        disabled={isOutOfStock || isCartMaxed}
                        onClick={() => addToCart(prod)}
                        title={
                          isOutOfStock
                            ? 'Out of stock'
                            : isCartMaxed
                            ? 'Max stock reached in cart'
                            : 'Add to Cart'
                        }
                      >
                        {inCartQty > 0 ? `+ Add (${inCartQty})` : '+ Add'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Right Column: Interactive Cart Panel */}
        <aside className="pos-cart">
          <div className="pos-cart-header">
            <h2 className="pos-cart-title">
              🛒 Current Cart
              {totalItemCount > 0 && (
                <span className="badge badge-secondary" style={{ fontSize: 11 }}>
                  {totalItemCount} {totalItemCount === 1 ? 'item' : 'items'}
                </span>
              )}
            </h2>
            {cart.length > 0 && (
              <button
                type="button"
                className="btn btn-ghost btn-sm"
                onClick={clearCart}
                title="Clear all items in cart"
              >
                Clear
              </button>
            )}
          </div>

          {/* Customer Name Input */}
          <div style={{ marginTop: 14 }}>
            <label
              style={{
                fontSize: 11,
                fontWeight: 600,
                color: 'var(--muted)',
                textTransform: 'uppercase',
                letterSpacing: '0.04em',
                marginBottom: 4,
                display: 'block',
              }}
            >
              Customer Name
            </label>
            <input
              type="text"
              className="input"
              style={{ width: '100%', height: 36 }}
              placeholder="Walk-in Customer"
              value={customerName}
              onChange={(e) => setCustomerName(e.target.value)}
            />
          </div>

          {/* Line Items List */}
          <div className="pos-cart-items">
            {cart.length === 0 ? (
              <div
                style={{
                  textAlign: 'center',
                  padding: '36px 12px',
                  color: 'var(--muted)',
                }}
              >
                <div style={{ fontSize: 32, marginBottom: 8 }}>🛒</div>
                <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text)' }}>
                  Cart is empty
                </div>
                <div style={{ fontSize: 12, marginTop: 4 }}>
                  Select products from the catalog to build an invoice
                </div>
              </div>
            ) : (
              cart.map((item) => {
                const itemTotal = (Number(item.product.price) || 0) * item.qty;
                const isMax = item.qty >= item.product.stock;

                return (
                  <div key={item.product.id} className="pos-cart-item">
                    <div className="pos-cart-item-info">
                      <div className="pos-cart-item-title" title={item.product.name}>
                        {item.product.name}
                      </div>
                      <div className="pos-cart-item-price">
                        ${Number(item.product.price).toFixed(2)} × {item.qty} ={' '}
                        <strong>${itemTotal.toFixed(2)}</strong>
                      </div>
                    </div>

                    <div className="pos-qty-stepper">
                      <button
                        type="button"
                        className="pos-qty-btn"
                        onClick={() => updateQty(item.product.id, -1)}
                        title="Decrease quantity"
                      >
                        −
                      </button>
                      <span className="pos-qty-num">{item.qty}</span>
                      <button
                        type="button"
                        className="pos-qty-btn"
                        disabled={isMax}
                        onClick={() => updateQty(item.product.id, 1)}
                        title={isMax ? 'Max available stock reached' : 'Increase quantity'}
                      >
                        +
                      </button>
                    </div>

                    <button
                      type="button"
                      className="pos-remove-btn"
                      onClick={() => removeFromCart(item.product.id)}
                      title="Remove item"
                    >
                      ✕
                    </button>
                  </div>
                );
              })
            )}
          </div>

          {/* Cart Pricing Summary */}
          <div className="pos-cart-summary">
            {/* Subtotal */}
            <div className="pos-summary-row">
              <span>Subtotal</span>
              <span className="mono">${subtotal.toFixed(2)}</span>
            </div>

            {/* Discount Row */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span style={{ fontSize: 13, color: 'var(--muted)' }}>Discount</span>
                <select
                  className="select"
                  style={{ height: 26, padding: '0 6px', fontSize: 11 }}
                  value={discountType}
                  onChange={(e) => setDiscountType(e.target.value)}
                >
                  <option value="percent">% Off</option>
                  <option value="fixed">$ Fixed</option>
                </select>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <input
                  type="number"
                  min="0"
                  max={discountType === 'percent' ? 100 : subtotal}
                  step={discountType === 'percent' ? 1 : '0.01'}
                  className="input mono"
                  style={{ width: 68, height: 26, padding: '0 6px', textAlign: 'right', fontSize: 12 }}
                  value={discountValue}
                  onChange={(e) => setDiscountValue(e.target.value)}
                />
                <span className="mono" style={{ fontSize: 12, color: '#C2410C', minWidth: 50, textAlign: 'right' }}>
                  -${discountAmount.toFixed(2)}
                </span>
              </div>
            </div>

            {/* Tax Row */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 8,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span style={{ fontSize: 13, color: 'var(--muted)' }}>Tax Rate</span>
                <select
                  className="select"
                  style={{ height: 26, padding: '0 6px', fontSize: 11 }}
                  value={taxRate}
                  onChange={(e) => setTaxRate(Number(e.target.value))}
                >
                  <option value={0}>0%</option>
                  <option value={5}>5%</option>
                  <option value={8}>8% (Std)</option>
                  <option value={10}>10%</option>
                </select>
              </div>
              <span className="mono" style={{ fontSize: 13 }}>
                +${taxAmount.toFixed(2)}
              </span>
            </div>

            {/* Grand Total */}
            <div className="pos-summary-row total">
              <span>Grand Total</span>
              <span className="mono" style={{ color: 'var(--primary)', fontSize: 22 }}>
                ${grandTotal.toFixed(2)}
              </span>
            </div>

            {/* Accent CTA Button: Generate Invoice */}
            <button
              type="button"
              className="btn btn-accent pos-checkout-btn"
              disabled={cart.length === 0 || submitting}
              onClick={handleCheckout}
            >
              {submitting ? 'Processing Transaction...' : '⚡ Generate Invoice'}
            </button>
          </div>
        </aside>
      </div>
    </div>
  );
}
