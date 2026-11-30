import React, { useCallback, useEffect, useState } from 'react';
import { apiRequest, getToken, setToken } from './api.js';
import Layout from './components/Layout.jsx';
import { ToastStack } from './components/States.jsx';
import LoginPage from './pages/LoginPage.jsx';
import ProductsPage from './pages/ProductsPage.jsx';
import StockPage from './pages/StockPage.jsx';
import ComingSoonPage from './pages/ComingSoonPage.jsx';
import POSPage from './pages/POSPage.jsx';
import InvoicesPage from './pages/InvoicesPage.jsx';
import DashboardPage from './pages/DashboardPage.jsx';
import AnalyticsPage from './pages/AnalyticsPage.jsx';

export default function App() {
  const [user, setUser] = useState(null);
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [activePage, setActivePage] = useState('dashboard');
  const [toasts, setToasts] = useState([]);

  const notify = useCallback((message, type = 'success') => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev, { id, message, type }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3800);
  }, []);

  useEffect(() => {
    const token = getToken();
    if (!token) {
      setCheckingAuth(false);
      return;
    }
    apiRequest('/api/auth/me')
      .then((res) => setUser(res.user))
      .catch(() => setToken(''))
      .finally(() => setCheckingAuth(false));
  }, []);

  const handleLogin = (token, loggedInUser) => {
    setToken(token);
    setUser(loggedInUser);
    setActivePage('dashboard');
  };

  const handleLogout = () => {
    setToken('');
    setUser(null);
    notify('Signed out');
  };

  if (checkingAuth) {
    return (
      <div className="login-page">
        <div className="card" style={{ width: 320, textAlign: 'center' }}>
          <div className="skeleton" style={{ height: 22, marginBottom: 12 }} />
          <div className="skeleton" style={{ width: '70%', margin: '0 auto' }} />
        </div>
      </div>
    );
  }

  return (
    <>
      {!user ? (
        <LoginPage onLogin={handleLogin} notify={notify} />
      ) : (
        <Layout
          activePage={activePage}
          onNavigate={setActivePage}
          user={user}
          onLogout={handleLogout}
        >
          {activePage === 'dashboard' && (
            <DashboardPage user={user} notify={notify} onNavigate={setActivePage} />
          )}
          {activePage === 'products' && <ProductsPage user={user} notify={notify} />}
          {activePage === 'stock' && <StockPage user={user} notify={notify} />}
          {activePage === 'billing' && (
            <POSPage user={user} notify={notify} onNavigate={setActivePage} />
          )}
          {activePage === 'invoices' && (
            <InvoicesPage user={user} notify={notify} onNavigate={setActivePage} />
          )}
          {activePage === 'analytics' && <AnalyticsPage user={user} notify={notify} />}
          {activePage !== 'dashboard' &&
            activePage !== 'products' &&
            activePage !== 'stock' &&
            activePage !== 'billing' &&
            activePage !== 'invoices' &&
            activePage !== 'analytics' && (
              <ComingSoonPage page={activePage} onNavigate={setActivePage} />
            )}
        </Layout>
      )}
      <ToastStack toasts={toasts} />
    </>
  );
}
