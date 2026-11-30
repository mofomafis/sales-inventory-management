import React, { useState } from 'react';
import { apiRequest } from '../api.js';

export default function LoginPage({ onLogin, notify }) {
  const [email, setEmail] = useState('admin@demo.com');
  const [password, setPassword] = useState('admin123');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setLoading(true);
    try {
      const data = await apiRequest('/api/auth/login', {
        method: 'POST',
        body: { email, password },
        token: '',
      });
      onLogin(data.token, data.user);
      notify(`Welcome back, ${data.user.name} (${data.user.role})`);
    } catch (err) {
      notify(err.message, 'error');
    } finally {
      setLoading(false);
    }
  };

  const fillDemo = (demoEmail, demoPass) => {
    setEmail(demoEmail);
    setPassword(demoPass);
  };

  return (
    <div className="login-page">
      <div className="login-card">
        <div className="brand" style={{ borderBottom: 'none', padding: 0, marginBottom: 20 }}>
          <div className="brand-mark">SP</div>
          <div>
            <div className="brand-title" style={{ fontSize: 19 }}>StockPulse</div>
            <div className="brand-sub">Sales & Inventory Management</div>
          </div>
        </div>

        <h2 style={{ margin: '0 0 6px', fontSize: 20 }}>Sign in to your account</h2>
        <p style={{ margin: '0 0 22px', fontSize: 13, color: 'var(--muted)' }}>
          Role-based access for inventory, batches, and store operations.
        </p>

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="field">
            <label htmlFor="email">Email Address</label>
            <input
              id="email"
              className="input"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="admin@demo.com"
            />
          </div>

          <div className="field">
            <label htmlFor="password">Password</label>
            <input
              id="password"
              className="input"
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
            />
          </div>

          <button type="submit" className="btn btn-primary" disabled={loading} style={{ height: 42, marginTop: 4 }}>
            {loading ? 'Signing in...' : 'Sign In'}
          </button>
        </form>

        <div className="demo-box">
          <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 10, color: 'var(--muted)' }}>
            DEMO CREDENTIALS (CLICK TO FILL)
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              style={{ flex: 1 }}
              onClick={() => fillDemo('admin@demo.com', 'admin123')}
            >
              Admin (Full)
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              style={{ flex: 1 }}
              onClick={() => fillDemo('staff@demo.com', 'staff123')}
            >
              Staff (No Delete/Cost)
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
