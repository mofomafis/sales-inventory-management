import React, { useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../api.js';
import { EmptyState, TableSkeleton } from '../components/States.jsx';

const EMPTY_PRODUCT = {
  sku: '',
  name: '',
  category: 'Electronics',
  price: '',
  cost: '',
  reorder_level: '10',
  supplier_id: '',
};

const EMPTY_SUPPLIER = {
  name: '',
  contact_name: '',
  email: '',
  phone: '',
  lead_time_days: '7',
};

export default function ProductsPage({ user, notify }) {
  const isAdmin = user.role === 'admin';
  const [tab, setTab] = useState('products');

  // Products state
  const [products, setProducts] = useState([]);
  const [categories, setCategories] = useState([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const [lowStockOnly, setLowStockOnly] = useState(false);
  const [sortBy, setSortBy] = useState('name');
  const [sortDir, setSortDir] = useState('asc');
  const [loadingProducts, setLoadingProducts] = useState(true);

  // Suppliers state
  const [suppliers, setSuppliers] = useState([]);
  const [loadingSuppliers, setLoadingSuppliers] = useState(true);

  // Modals
  const [productModal, setProductModal] = useState(null); // null | { mode: 'add'|'edit', id?, form }
  const [supplierModal, setSupplierModal] = useState(null);
  const [saving, setSaving] = useState(false);

  const loadSuppliers = useCallback(async () => {
    setLoadingSuppliers(true);
    try {
      const data = await apiRequest('/api/suppliers');
      setSuppliers(data.items || []);
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setLoadingSuppliers(false);
    }
  }, [notify]);

  const loadProducts = useCallback(async () => {
    setLoadingProducts(true);
    try {
      const params = new URLSearchParams({
        page: String(page),
        limit: '12',
        sortBy,
        sortDir,
      });
      if (search.trim()) params.set('search', search.trim());
      if (category) params.set('category', category);
      if (lowStockOnly) params.set('lowStock', 'true');

      const data = await apiRequest(`/api/products?${params.toString()}`);
      setProducts(data.items || []);
      setCategories(data.categories || []);
      setTotal(data.total || 0);
      setTotalPages(data.totalPages || 1);
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setLoadingProducts(false);
    }
  }, [page, sortBy, sortDir, search, category, lowStockOnly, notify]);

  useEffect(() => {
    loadSuppliers();
  }, [loadSuppliers]);

  useEffect(() => {
    const timer = setTimeout(loadProducts, search ? 200 : 0);
    return () => clearTimeout(timer);
  }, [loadProducts, search]);

  const openAddProduct = () =>
    setProductModal({ mode: 'add', form: { ...EMPTY_PRODUCT, supplier_id: suppliers[0]?.id ? String(suppliers[0].id) : '' } });

  const openEditProduct = (p) =>
    setProductModal({
      mode: 'edit',
      id: p.id,
      form: {
        sku: p.sku,
        name: p.name,
        category: p.category,
        price: String(p.price),
        cost: p.cost !== undefined ? String(p.cost) : '',
        reorder_level: String(p.reorder_level),
        supplier_id: p.supplier_id ? String(p.supplier_id) : '',
      },
    });

  const saveProduct = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      const payload = {
        sku: productModal.form.sku,
        name: productModal.form.name,
        category: productModal.form.category,
        price: productModal.form.price,
        reorder_level: Number(productModal.form.reorder_level),
        supplier_id: productModal.form.supplier_id ? Number(productModal.form.supplier_id) : null,
      };
      if (isAdmin && productModal.form.cost !== '') {
        payload.cost = productModal.form.cost;
      }

      if (productModal.mode === 'add') {
        await apiRequest('/api/products', { method: 'POST', body: payload });
        notify('Product added — record Stock-In to add initial inventory');
      } else {
        await apiRequest(`/api/products/${productModal.id}`, { method: 'PUT', body: payload });
        notify('Product updated');
      }
      setProductModal(null);
      loadProducts();
      loadSuppliers();
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const deleteProduct = async (p) => {
    if (!window.confirm(`Delete "${p.name}" (${p.sku})? This also removes its batches and movements.`)) return;
    try {
      await apiRequest(`/api/products/${p.id}`, { method: 'DELETE' });
      notify(`Deleted ${p.sku}`);
      loadProducts();
      loadSuppliers();
    } catch (err) {
      notify(err.message, 'error');
    }
  };

  const saveSupplier = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      const payload = {
        ...supplierModal.form,
        lead_time_days: Number(supplierModal.form.lead_time_days),
      };
      if (supplierModal.mode === 'add') {
        await apiRequest('/api/suppliers', { method: 'POST', body: payload });
        notify('Supplier created');
      } else {
        await apiRequest(`/api/suppliers/${supplierModal.id}`, { method: 'PUT', body: payload });
        notify('Supplier updated');
      }
      setSupplierModal(null);
      loadSuppliers();
      loadProducts();
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const deleteSupplier = async (s) => {
    if (!window.confirm(`Delete supplier "${s.name}"?`)) return;
    try {
      await apiRequest(`/api/suppliers/${s.id}`, { method: 'DELETE' });
      notify(`Deleted supplier ${s.name}`);
      loadSuppliers();
      loadProducts();
    } catch (err) {
      notify(err.message, 'error');
    }
  };

  const lowStockOnPage = products.filter((p) => p.is_low_stock).length;

  return (
    <div>
      <div className="stat-row">
        <div className="stat-card">
          <div className="stat-label">Matching Products</div>
          <div className="stat-value">{total}</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Active Suppliers</div>
          <div className="stat-value">{suppliers.length}</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Low Stock (Current View)</div>
          <div className={`stat-value ${lowStockOnPage > 0 ? 'accent' : ''}`}>{lowStockOnPage}</div>
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <div className="tabs" role="tablist">
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'products'}
              className={`tab ${tab === 'products' ? 'active' : ''}`}
              onClick={() => setTab('products')}
            >
              Products ({total})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'suppliers'}
              className={`tab ${tab === 'suppliers' ? 'active' : ''}`}
              onClick={() => setTab('suppliers')}
            >
              Suppliers ({suppliers.length})
            </button>
          </div>

          {tab === 'products' ? (
            <button type="button" className="btn btn-primary" onClick={openAddProduct}>
              + Add Product
            </button>
          ) : (
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => setSupplierModal({ mode: 'add', form: { ...EMPTY_SUPPLIER } })}
            >
              + Add Supplier
            </button>
          )}
        </div>

        {tab === 'products' ? (
          <>
            <div className="toolbar">
              <input
                className="input"
                style={{ flex: '1 1 220px' }}
                placeholder="Search by SKU, product name, or category..."
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
              />
              <select
                className="select"
                value={category}
                onChange={(e) => {
                  setCategory(e.target.value);
                  setPage(1);
                }}
              >
                <option value="">All Categories</option>
                {categories.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
              <select
                className="select"
                value={`${sortBy}:${sortDir}`}
                onChange={(e) => {
                  const [col, dir] = e.target.value.split(':');
                  setSortBy(col);
                  setSortDir(dir);
                  setPage(1);
                }}
              >
                <option value="name:asc">Sort: Name (A–Z)</option>
                <option value="name:desc">Sort: Name (Z–A)</option>
                <option value="sku:asc">Sort: SKU (A–Z)</option>
                <option value="price:desc">Sort: Price (High–Low)</option>
                <option value="price:asc">Sort: Price (Low–High)</option>
                <option value="stock:asc">Sort: Stock (Lowest First)</option>
                <option value="stock:desc">Sort: Stock (Highest First)</option>
              </select>
              <button
                type="button"
                className={`btn btn-sm ${lowStockOnly ? 'btn-accent' : 'btn-ghost'}`}
                onClick={() => {
                  setLowStockOnly((v) => !v);
                  setPage(1);
                }}
              >
                {lowStockOnly ? 'Showing Low Stock' : 'Low Stock Only'}
              </button>
            </div>

            {loadingProducts ? (
              <TableSkeleton rows={6} cols={isAdmin ? 8 : 7} />
            ) : products.length === 0 ? (
              <EmptyState
                title="No products found"
                description="Try clearing your search or category filter, or add a new product."
                action={
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => {
                      setSearch('');
                      setCategory('');
                      setLowStockOnly(false);
                      setPage(1);
                    }}
                  >
                    Reset Filters
                  </button>
                }
              />
            ) : (
              <>
                <div className="table-wrap">
                  <table>
                    <thead>
                      <tr>
                        <th>SKU</th>
                        <th>Product</th>
                        <th>Category</th>
                        <th>Supplier</th>
                        <th className="num">Price</th>
                        {isAdmin && <th className="num">Cost</th>}
                        <th className="num">Stock</th>
                        <th>Status</th>
                        <th className="num">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {products.map((p) => (
                        <tr key={p.id}>
                          <td className="mono">{p.sku}</td>
                          <td style={{ fontWeight: 600 }}>{p.name}</td>
                          <td>
                            <span className="badge badge-neutral">{p.category}</span>
                          </td>
                          <td style={{ color: 'var(--muted)' }}>{p.supplier_name || '—'}</td>
                          <td className="num">₹{Number(p.price).toFixed(2)}</td>
                          {isAdmin && <td className="num" style={{ color: 'var(--muted)' }}>₹{Number(p.cost).toFixed(2)}</td>}
                          <td className="num" style={{ fontWeight: 600 }}>
                            {p.stock}{' '}
                            <span style={{ fontWeight: 400, color: 'var(--muted)', fontSize: 11 }}>
                              / {p.reorder_level}
                            </span>
                          </td>
                          <td>
                            {p.is_low_stock ? (
                              <span className="badge badge-accent">Low Stock</span>
                            ) : (
                              <span className="badge badge-secondary">In Stock</span>
                            )}
                          </td>
                          <td className="num" style={{ whiteSpace: 'nowrap' }}>
                            <button
                              type="button"
                              className="btn btn-ghost btn-sm"
                              onClick={() => openEditProduct(p)}
                              style={{ marginRight: isAdmin ? 6 : 0 }}
                            >
                              Edit
                            </button>
                            {isAdmin && (
                              <button
                                type="button"
                                className="btn btn-danger-ghost btn-sm"
                                onClick={() => deleteProduct(p)}
                              >
                                Delete
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="pagination">
                  <span>
                    Page {page} of {totalPages} ({total} total products)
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
          </>
        ) : loadingSuppliers ? (
          <TableSkeleton rows={4} cols={6} />
        ) : suppliers.length === 0 ? (
          <EmptyState title="No suppliers yet" description="Add your first supplier to link products." />
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Supplier</th>
                  <th>Contact</th>
                  <th>Email</th>
                  <th>Phone</th>
                  <th className="num">Lead Time</th>
                  <th className="num">Products</th>
                  <th className="num">Actions</th>
                </tr>
              </thead>
              <tbody>
                {suppliers.map((s) => (
                  <tr key={s.id}>
                    <td style={{ fontWeight: 600 }}>{s.name}</td>
                    <td>{s.contact_name || '—'}</td>
                    <td style={{ color: 'var(--muted)' }}>{s.email || '—'}</td>
                    <td style={{ color: 'var(--muted)' }}>{s.phone || '—'}</td>
                    <td className="num">{s.lead_time_days} days</td>
                    <td className="num">
                      <span className="badge badge-primary">{s.product_count}</span>
                    </td>
                    <td className="num" style={{ whiteSpace: 'nowrap' }}>
                      <button
                        type="button"
                        className="btn btn-ghost btn-sm"
                        style={{ marginRight: isAdmin ? 6 : 0 }}
                        onClick={() =>
                          setSupplierModal({
                            mode: 'edit',
                            id: s.id,
                            form: {
                              name: s.name,
                              contact_name: s.contact_name || '',
                              email: s.email || '',
                              phone: s.phone || '',
                              lead_time_days: String(s.lead_time_days),
                            },
                          })
                        }
                      >
                        Edit
                      </button>
                      {isAdmin && (
                        <button
                          type="button"
                          className="btn btn-danger-ghost btn-sm"
                          onClick={() => deleteSupplier(s)}
                        >
                          Delete
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Add/Edit Product Modal */}
      {productModal && (
        <div className="modal-backdrop" onClick={() => !saving && setProductModal(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h3 style={{ margin: '0 0 16px' }}>
              {productModal.mode === 'add' ? 'Add New Product' : 'Edit Product'}
            </h3>
            <form onSubmit={saveProduct} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div className="grid-2">
                <div className="field">
                  <label>SKU / Barcode *</label>
                  <input
                    className="input"
                    required
                    value={productModal.form.sku}
                    onChange={(e) =>
                      setProductModal((m) => ({ ...m, form: { ...m.form, sku: e.target.value } }))
                    }
                    placeholder="ELC-1099"
                  />
                </div>
                <div className="field">
                  <label>Category *</label>
                  <input
                    className="input"
                    required
                    list="category-suggestions"
                    value={productModal.form.category}
                    onChange={(e) =>
                      setProductModal((m) => ({ ...m, form: { ...m.form, category: e.target.value } }))
                    }
                  />
                  <datalist id="category-suggestions">
                    {categories.map((c) => (
                      <option key={c} value={c} />
                    ))}
                  </datalist>
                </div>
              </div>

              <div className="field">
                <label>Product Name *</label>
                <input
                  className="input"
                  required
                  value={productModal.form.name}
                  onChange={(e) =>
                    setProductModal((m) => ({ ...m, form: { ...m.form, name: e.target.value } }))
                  }
                  placeholder="Wireless Barcode Scanner"
                />
              </div>

              <div className="grid-2">
                <div className="field">
                  <label>Selling Price (₹) *</label>
                  <input
                    className="input"
                    type="number"
                    step="0.01"
                    min="0"
                    required
                    value={productModal.form.price}
                    onChange={(e) =>
                      setProductModal((m) => ({ ...m, form: { ...m.form, price: e.target.value } }))
                    }
                  />
                </div>
                {isAdmin && (
                  <div className="field">
                    <label>Unit Cost (₹) *</label>
                    <input
                      className="input"
                      type="number"
                      step="0.01"
                      min="0"
                      required
                      value={productModal.form.cost}
                      onChange={(e) =>
                        setProductModal((m) => ({ ...m, form: { ...m.form, cost: e.target.value } }))
                      }
                    />
                  </div>
                )}
              </div>

              <div className="grid-2">
                <div className="field">
                  <label>Reorder Level *</label>
                  <input
                    className="input"
                    type="number"
                    min="0"
                    required
                    value={productModal.form.reorder_level}
                    onChange={(e) =>
                      setProductModal((m) => ({ ...m, form: { ...m.form, reorder_level: e.target.value } }))
                    }
                  />
                </div>
                <div className="field">
                  <label>Supplier</label>
                  <select
                    className="select"
                    value={productModal.form.supplier_id}
                    onChange={(e) =>
                      setProductModal((m) => ({ ...m, form: { ...m.form, supplier_id: e.target.value } }))
                    }
                  >
                    <option value="">Unassigned</option>
                    {suppliers.map((s) => (
                      <option key={s.id} value={s.id}>{s.name}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="modal-actions">
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => setProductModal(null)}
                  disabled={saving}
                >
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary" disabled={saving}>
                  {saving ? 'Saving...' : productModal.mode === 'add' ? 'Create Product' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add/Edit Supplier Modal */}
      {supplierModal && (
        <div className="modal-backdrop" onClick={() => !saving && setSupplierModal(null)}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h3 style={{ margin: '0 0 16px' }}>
              {supplierModal.mode === 'add' ? 'Add Supplier' : 'Edit Supplier'}
            </h3>
            <form onSubmit={saveSupplier} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div className="field">
                <label>Supplier Name *</label>
                <input
                  className="input"
                  required
                  value={supplierModal.form.name}
                  onChange={(e) =>
                    setSupplierModal((m) => ({ ...m, form: { ...m.form, name: e.target.value } }))
                  }
                />
              </div>
              <div className="grid-2">
                <div className="field">
                  <label>Contact Person</label>
                  <input
                    className="input"
                    value={supplierModal.form.contact_name}
                    onChange={(e) =>
                      setSupplierModal((m) => ({ ...m, form: { ...m.form, contact_name: e.target.value } }))
                    }
                  />
                </div>
                <div className="field">
                  <label>Lead Time (days) *</label>
                  <input
                    className="input"
                    type="number"
                    min="1"
                    required
                    value={supplierModal.form.lead_time_days}
                    onChange={(e) =>
                      setSupplierModal((m) => ({ ...m, form: { ...m.form, lead_time_days: e.target.value } }))
                    }
                  />
                </div>
              </div>
              <div className="grid-2">
                <div className="field">
                  <label>Email</label>
                  <input
                    className="input"
                    type="email"
                    value={supplierModal.form.email}
                    onChange={(e) =>
                      setSupplierModal((m) => ({ ...m, form: { ...m.form, email: e.target.value } }))
                    }
                  />
                </div>
                <div className="field">
                  <label>Phone</label>
                  <input
                    className="input"
                    value={supplierModal.form.phone}
                    onChange={(e) =>
                      setSupplierModal((m) => ({ ...m, form: { ...m.form, phone: e.target.value } }))
                    }
                  />
                </div>
              </div>
              <div className="modal-actions">
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={() => setSupplierModal(null)}
                  disabled={saving}
                >
                  Cancel
                </button>
                <button type="submit" className="btn btn-primary" disabled={saving}>
                  {saving ? 'Saving...' : 'Save Supplier'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
