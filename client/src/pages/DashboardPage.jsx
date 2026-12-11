import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { apiDownload, apiRequest } from '../api.js';
import ChartCanvas from '../components/ChartCanvas.jsx';
import { EmptyState, TableSkeleton } from '../components/States.jsx';
import { buildSalesTrendConfig, formatCurrency } from '../utils/analyticsCharts.js';

export default function DashboardPage({ user, notify, onNavigate }) {
  const isAdmin = user?.role === 'admin';

  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState('');
  const [summary, setSummary] = useState(null);
  const [trend, setTrend] = useState({ data: [], forecast: [] });
  const [topProducts, setTopProducts] = useState([]);
  const [lowStock, setLowStock] = useState([]);

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    try {
      const [sumRes, trendRes, topRes, lowRes] = await Promise.all([
        apiRequest('/api/analytics/summary'),
        apiRequest('/api/analytics/sales-trend?range=daily'),
        apiRequest('/api/analytics/top-products'),
        apiRequest('/api/analytics/low-stock'),
      ]);
      setSummary(sumRes);
      setTrend({ data: trendRes.data || [], forecast: trendRes.forecast || [] });
      setTopProducts(topRes.top_products || []);
      setLowStock(lowRes.low_stock_products || []);
    } catch (err) {
      notify(err.message || 'Failed to load dashboard metrics', 'error');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  const handleExport = async (format) => {
    setExporting(format);
    try {
      const ext = format === 'csv' ? 'csv' : 'pdf';
      await apiDownload(`/api/analytics/export/${ext}`, `stockpulse-report.${ext}`);
      notify(`Exported ${format.toUpperCase()} report`);
    } catch (err) {
      notify(err.message || `Failed to export ${format.toUpperCase()}`, 'error');
    } finally {
      setExporting('');
    }
  };

  const salesTrendConfig = useMemo(
    () => buildSalesTrendConfig(trend.data, trend.forecast, 'daily'),
    [trend]
  );

  const topSellersConfig = useMemo(() => {
    const items = topProducts.slice(0, 7);
    return {
      data: {
        labels: items.map((p) => (p.name.length > 22 ? `${p.name.slice(0, 21)}…` : p.name)),
        datasets: [
          {
            label: 'Revenue (₹)',
            data: items.map((p) => Number(p.total_revenue)),
            backgroundColor: items.map((_, i) => (i === 0 ? '#1E40AF' : '#0EA5E9')),
            borderRadius: 6,
            barThickness: 18,
          },
        ],
      },
      options: {
        indexAxis: 'y',
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              label(ctx) {
                const item = items[ctx.dataIndex];
                return `${formatCurrency(ctx.parsed.x)} (${item?.total_quantity ?? 0} units)`;
              },
            },
          },
        },
        scales: {
          x: {
            beginAtZero: true,
            grid: { color: '#F1F5F9' },
            ticks: {
              color: '#64748B',
              font: { family: 'Inter, system-ui, sans-serif', size: 11 },
              callback(value) {
                return `₹${Number(value).toLocaleString('en-IN')}`;
              },
            },
          },
          y: {
            grid: { display: false },
            ticks: {
              color: '#0F172A',
              font: { family: 'Inter, system-ui, sans-serif', size: 11, weight: '500' },
            },
          },
        },
      },
    };
  }, [topProducts]);

  return (
    <div className="page-stack">
      {/* Header Toolbar */}
      <div className="page-header-bar">
        <div>
          <h2 className="section-heading">Operations Overview</h2>
          <p className="card-subtitle">
            Real-time sales performance, 7-day demand forecast, and EOQ reorder alerts.
          </p>
        </div>
        <div className="export-actions">
          <button
            type="button"
            className="btn btn-ghost"
            disabled={!!exporting}
            onClick={() => handleExport('csv')}
          >
            {exporting === 'csv' ? 'Exporting…' : 'Export CSV'}
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={!!exporting}
            onClick={() => handleExport('pdf')}
          >
            {exporting === 'pdf' ? 'Exporting…' : 'Export PDF'}
          </button>
        </div>
      </div>

      {/* KPI Cards */}
      <section
        className={`kpi-grid ${isAdmin ? 'kpi-grid-4' : 'kpi-grid-3'}`}
        aria-label="Key performance indicators"
      >
        <div className="stat-card">
          <div className="stat-label">Today&apos;s Sales</div>
          {loading ? (
            <div className="skeleton kpi-skeleton" />
          ) : (
            <>
              <div className="stat-value">{formatCurrency(summary?.today_sales)}</div>
              <div className="stat-meta">{summary?.today_orders ?? 0} orders today</div>
            </>
          )}
        </div>

        <div className="stat-card">
          <div className="stat-label">Total Stock Value</div>
          {loading ? (
            <div className="skeleton kpi-skeleton" />
          ) : (
            <>
              <div className="stat-value">{formatCurrency(summary?.total_stock_value)}</div>
              <div className="stat-meta">Inventory valuation at cost</div>
            </>
          )}
        </div>

        <div className="stat-card accent-card">
          <div className="stat-label">Low-Stock Count</div>
          {loading ? (
            <div className="skeleton kpi-skeleton" />
          ) : (
            <>
              <div className="stat-value accent">{summary?.low_stock_count ?? lowStock.length}</div>
              <div className="stat-meta">Items at or below reorder level</div>
            </>
          )}
        </div>

        {isAdmin ? (
          <div className="stat-card">
            <div className="stat-label">Gross Profit</div>
            {loading ? (
              <div className="skeleton kpi-skeleton" />
            ) : (
              <>
                <div className="stat-value primary-text">
                  {formatCurrency(summary?.gross_profit)}
                </div>
                <div className="stat-meta">
                  {Number(summary?.profit_margin ?? 0).toFixed(1)}% overall margin
                </div>
              </>
            )}
          </div>
        ) : null}
      </section>

      {/* Charts Grid */}
      <section className="chart-grid">
        <div className="card">
          <div className="card-header">
            <div>
              <h3 className="card-title">Sales Trend &amp; 7-Day Forecast</h3>
              <p className="card-subtitle">
                Daily revenue with 7-day moving average and linear regression forecast
              </p>
            </div>
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => onNavigate?.('analytics')}
            >
              Full Analytics →
            </button>
          </div>
          {loading ? (
            <div className="skeleton chart-skeleton" />
          ) : trend.data.length === 0 ? (
            <EmptyState
              title="No sales history yet"
              description="Complete a sale in Billing / POS to populate revenue trends."
            />
          ) : (
            <ChartCanvas type="line" config={salesTrendConfig} height={290} ariaLabel="Sales trend chart" />
          )}
        </div>

        <div className="card">
          <div className="card-header">
            <div>
              <h3 className="card-title">Top Sellers</h3>
              <p className="card-subtitle">Highest revenue products across all orders</p>
            </div>
          </div>
          {loading ? (
            <div className="skeleton chart-skeleton" />
          ) : topProducts.length === 0 ? (
            <EmptyState
              title="No product sales yet"
              description="Top-selling products will appear here once orders are recorded."
            />
          ) : (
            <ChartCanvas type="bar" config={topSellersConfig} height={290} ariaLabel="Top sellers bar chart" />
          )}
        </div>
      </section>

      {/* Low-Stock EOQ Reorder Table */}
      <section className="card">
        <div className="card-header">
          <div>
            <h3 className="card-title">Low-Stock Reorder Alerts (EOQ)</h3>
            <p className="card-subtitle">
              Products at or below reorder level with Economic Order Quantity recommendations
            </p>
          </div>
          <span className="badge badge-accent">{lowStock.length} Action Needed</span>
        </div>

        {loading ? (
          <TableSkeleton rows={5} cols={6} />
        ) : lowStock.length === 0 ? (
          <EmptyState
            title="All stock levels healthy"
            description="No products are currently at or below their reorder level."
          />
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>SKU</th>
                  <th>Product</th>
                  <th className="num">Current Stock</th>
                  <th className="num">Reorder Level</th>
                  <th className="num">Daily Demand</th>
                  <th className="num">EOQ Suggested Qty</th>
                </tr>
              </thead>
              <tbody>
                {lowStock.map((item) => (
                  <tr key={item.id}>
                    <td className="mono">{item.sku}</td>
                    <td>
                      <div className="cell-strong">{item.name}</div>
                      <div className="cell-sub">{item.category}</div>
                    </td>
                    <td className="num">
                      <span className="badge badge-accent">{item.current_stock}</span>
                    </td>
                    <td className="num">{item.reorder_level}</td>
                    <td className="num">{Number(item.avg_daily_demand).toFixed(2)} / day</td>
                    <td className="num">
                      <span className="badge badge-primary">+{item.suggested_reorder_qty} units</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
