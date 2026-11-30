import React, { useState } from 'react';

const NAV_ITEMS = [
  { id: 'dashboard', label: 'Dashboard' },
  { id: 'products', label: 'Products & Inventory' },
  { id: 'stock', label: 'Stock-In & Movements' },
  { id: 'billing', label: 'Billing / POS' },
  { id: 'invoices', label: 'Invoices' },
  { id: 'analytics', label: 'Analytics' },
];

export default function Layout({ activePage, onNavigate, user, onLogout, children }) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const activeMeta = NAV_ITEMS.find((item) => item.id === activePage) || NAV_ITEMS[0];

  const handleNav = (id) => {
    onNavigate(id);
    setDrawerOpen(false);
  };

  const initials = (user?.name || user?.email || 'U')
    .split(' ')
    .map((p) => p[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();

  return (
    <div className="shell">
      <div
        className={`drawer-backdrop ${drawerOpen ? 'open' : ''}`}
        onClick={() => setDrawerOpen(false)}
      />
      <aside className={`sidebar ${drawerOpen ? 'open' : ''}`}>
        <div className="brand">
          <div className="brand-mark">SP</div>
          <div>
            <div className="brand-title">StockPulse</div>
            <div className="brand-sub">Sales & Inventory</div>
          </div>
        </div>

        <nav className="nav-list" aria-label="Main navigation">
          {NAV_ITEMS.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`nav-item ${activePage === item.id ? 'active' : ''}`}
              onClick={() => handleNav(item.id)}
            >
              <span>{item.label}</span>
              {item.stub ? <span className="nav-pill">Day 2</span> : null}
            </button>
          ))}
        </nav>

        <div className="sidebar-footer">
          <div className="user-chip">
            <div className="user-avatar">{initials}</div>
            <div className="user-meta">
              <div className="user-name">{user.name}</div>
              <div className="user-role">{user.role}</div>
            </div>
          </div>
          <button type="button" className="btn btn-ghost btn-sm" onClick={onLogout}>
            Sign Out
          </button>
        </div>
      </aside>

      <div className="main-area">
        <header className="topbar">
          <div className="topbar-left">
            <button
              type="button"
              className="menu-btn"
              onClick={() => setDrawerOpen((v) => !v)}
              aria-label="Toggle menu"
            >
              ☰
            </button>
            <h1 className="page-title">{activeMeta.label}</h1>
          </div>

          <div className="topbar-actions">
            <span className={`badge ${user.role === 'admin' ? 'badge-primary' : 'badge-secondary'}`}>
              {user.role === 'admin' ? 'Admin Access' : 'Staff Access'}
            </span>
            <button
              type="button"
              className="btn btn-accent"
              onClick={() => handleNav('billing')}
            >
              + New Sale
            </button>
          </div>
        </header>

        <main className="content">{children}</main>
      </div>
    </div>
  );
}
