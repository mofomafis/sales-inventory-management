import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { apiDownload, apiRequest } from '../api.js';
import ChartCanvas from '../components/ChartCanvas.jsx';
import { EmptyState, TableSkeleton } from '../components/States.jsx';
import { buildSalesTrendConfig, formatCurrency } from '../utils/analyticsCharts.js';

const CATEGORY_COLORS = ['#1E40AF', '#0EA5E9', '#F97316', '#334155', '#64748B', '#94A3B8'];

export default function AnalyticsPage({ user, notify }) {
  const isAdmin = user?.role === 'admin';

  const [range, setRange] = useState('daily');
  const [draftStart, setDraftStart] = useState('');
  const [draftEnd, setDraftEnd] = useState('');
  const [appliedDates, setAppliedDates] = useState({ startDate: '', endDate: '' });

  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState('');
  const [trend, setTrend] = useState({ data: [], forecast: [] });
  const [categories, setCategories] = useState({ categories: [], total_revenue: 0, total_volume: 0 });
  const [topProducts, setTopProducts] = useState([]);
  const [profit, setProfit] = useState(null);

  const buildQueryString = useCallback((extra = {}) => {
    const params = new URLSearchParams();
    if (appliedDates.startDate) params.set('startDate', appliedDates.startDate);
    if (appliedDates.endDate) params.set('endDate', appliedDates.endDate);
    Object.entries(extra).forEach(([k, v]) => {
      if (v) params.set(k, v);
    });
    const qs = params.toString();
    return qs ? `?${qs}` : '';
  }, [appliedDates]);

  const loadAnalytics = useCallback(async () => {
    setLoading(true);
    try {
      const trendQs = buildQueryString({ range });
      const dateQs = buildQueryString();

      const requests = [
        apiRequest(`/api/analytics/sales-trend${trendQs}`),
        apiRequest(`/api/analytics/category-revenue${dateQs}`),
        apiRequest(`/api/analytics/top-products${dateQs}`),
      ];
      if (isAdmin) {
        requests.push(apiRequest(`/api/analytics/profit${dateQs}`));
      }

      const [trendRes, catRes, topRes, profitRes] = await Promise.all(requests);
      setTrend({ data: trendRes.data || [], forecast: trendRes.forecast || [] });
      setCategories({
        categories: catRes.categories || [],
        total_revenue: catRes.total_revenue || 0,
        total_volume: catRes.total_volume || 0,
      });
      setTopProducts(topRes.top_products || []);
      if (isAdmin && profitRes) {
        setProfit(profitRes);
      }
    } catch (err) {
      notify(err.message || 'Failed to load analytics', 'error');
    } finally {
      setLoading(false);
    }
  }, [buildQueryString, isAdmin, notify, range]);

  useEffect(() => {
    loadAnalytics();
  }, [loadAnalytics]);

  const handleApplyDates = (e) => {
    e.preventDefault();
    if (draftStart && draftEnd && draftStart > draftEnd) {
      notify('Start date must be before end date', 'error');
      return;
    }
    setAppliedDates({ startDate: draftStart, endDate: draftEnd });
  };

  const handleResetDates = () => {
    setDraftStart('');
    setDraftEnd('');
    setAppliedDates({ startDate: '', endDate: '' });
  };

  const handleExport = async (format) => {
    setExporting(format);
    try {
      const ext = format === 'csv' ? 'csv' : 'pdf';
      const qs = buildQueryString();
      await apiDownload(`/api/analytics/export/${ext}${qs}`, `stockpulse-report.${ext}`);
      notify(`Exported ${format.toUpperCase()} report`);
    } catch (err) {
      notify(err.message || `Failed to export ${format.toUpperCase()}`, 'error');
    } finally {
      setExporting('');
    }
  };

  const salesTrendConfig = useMemo(
    () => buildSalesTrendConfig(trend.data, trend.forecast, range),
    [trend, range]
  );

  const categoryChartConfig = useMemo(() => {
    const list = categories.categories;
    return {
      data: {
        labels: list.map((c) => c.category),
        datasets: [
          {
            label: 'Revenue',
            data: list.map((c) => Number(c.total_revenue)),
            backgroundColor: list.map((_, idx) => CATEGORY_COLORS[idx % CATEGORY_COLORS.length]),
            borderWidth: 2,
            borderColor: '#FFFFFF',
          },
        ],
      },
      options: {
        cutout: '62%',
        plugins: {
          legend: {
            position: 'bottom',
            labels: {
              usePointStyle: true,
              padding: 14,
              color: '#0F172A',
              font: { family: 'Inter, system-ui, sans-serif', size: 12 },
            },
          },
          tooltip: {
            callbacks: {
              label(ctx) {
                const cat = list[ctx.dataIndex];
                return `${cat.category}: ${formatCurrency(cat.total_revenue)} (${cat.revenue_percentage}%)`;
              },
            },
          },
        },
      },
    };
  }, [categories]);

  const topProductsConfig = useMemo(() => {
    const items = topProducts.slice(0, 10);
    return {
      data: {
        labels: items.map((p) => (p.name.length > 24 ? `${p.name.slice(0, 23)}…` : p.name)),
        datasets: [
          {
            label: 'Revenue (₹)',
            data: items.map((p) => Number(p.total_revenue)),
            backgroundColor: items.map((_, i) => (i < 3 ? '#1E40AF' : '#0EA5E9')),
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
                const p = items[ctx.dataIndex];
                return `${formatCurrency(ctx.parsed.x)} • ${p?.total_quantity ?? 0} units`;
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
      {/* Filter & Export Bar */}
      <div className="card filter-card">
        <div className="filter-bar">
          <form className="date-filter-form" onSubmit={handleApplyDates}>
            <div className="field">
              <label htmlFor="analytics-start">Start Date</label>
              <input
                id="analytics-start"
                type="date"
                className="input"
                value={draftStart}
                onChange={(e) => setDraftStart(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="analytics-end">End Date</label>
              <input
                id="analytics-end"
                type="date"
                className="input"
                value={draftEnd}
                onChange={(e) => setDraftEnd(e.target.value)}
              />
            </div>
            <div className="filter-btn-group">
              <button type="submit" className="btn btn-primary">
                Apply
              </button>
              <button type="button" className="btn btn-ghost" onClick={handleResetDates}>
                Reset
              </button>
            </div>
          </form>

          <div className="filter-right-controls">
            <div className="tabs" role="tablist" aria-label="Trend granularity">
              {['daily', 'weekly', 'monthly'].map((opt) => (
                <button
                  key={opt}
                  type="button"
                  role="tab"
                  aria-selected={range === opt}
                  className={`tab ${range === opt ? 'active' : ''}`}
                  onClick={() => setRange(opt)}
                >
                  {opt.charAt(0).toUpperCase() + opt.slice(1)}
                </button>
              ))}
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
        </div>
      </div>

      {/* Admin-only Profit & Margin Banner */}
      {isAdmin ? (
        <section className="profit-banner" aria-label="Profit and margin summary">
          <div className="profit-banner-item">
            <span className="profit-banner-label">Total Revenue</span>
            {loading ? (
              <div className="skeleton profit-skeleton" />
            ) : (
              <strong className="profit-banner-value">{formatCurrency(profit?.total_revenue)}</strong>
            )}
          </div>
          <div className="profit-banner-item">
            <span className="profit-banner-label">Total Cost (COGS)</span>
            {loading ? (
              <div className="skeleton profit-skeleton" />
            ) : (
              <strong className="profit-banner-value">{formatCurrency(profit?.total_cost)}</strong>
            )}
          </div>
          <div className="profit-banner-item">
            <span className="profit-banner-label">Gross Profit</span>
            {loading ? (
              <div className="skeleton profit-skeleton" />
            ) : (
              <strong className="profit-banner-value primary-text">
                {formatCurrency(profit?.gross_profit)}
              </strong>
            )}
          </div>
          <div className="profit-banner-item">
            <span className="profit-banner-label">Profit Margin</span>
            {loading ? (
              <div className="skeleton profit-skeleton" />
            ) : (
              <strong className="profit-banner-value accent-text">
                {Number(profit?.margin_percentage ?? 0).toFixed(2)}%
              </strong>
            )}
          </div>
        </section>
      ) : null}

      {/* Sales Trend Chart */}
      <section className="card">
        <div className="card-header">
          <div>
            <h3 className="card-title">Sales Trend, Moving Average &amp; 7-Day Forecast</h3>
            <p className="card-subtitle">
              Grouped by {range} • Dashed orange line indicates linear regression forecast
            </p>
          </div>
        </div>
        {loading ? (
          <div className="skeleton chart-skeleton" />
        ) : trend.data.length === 0 ? (
          <EmptyState
            title="No sales data for selected range"
            description="Adjust your date filters or record sales to view trend analytics."
          />
        ) : (
          <ChartCanvas type="line" config={salesTrendConfig} height={320} ariaLabel="Analytics sales trend" />
        )}
      </section>

      {/* Category Revenue: Chart + Breakdown Table */}
      <section className="chart-grid">
        <div className="card">
          <div className="card-header">
            <div>
              <h3 className="card-title">Category Revenue Share</h3>
              <p className="card-subtitle">
                Total: {formatCurrency(categories.total_revenue)} across {categories.total_volume} units
              </p>
            </div>
          </div>
          {loading ? (
            <div className="skeleton chart-skeleton" />
          ) : categories.categories.length === 0 ? (
            <EmptyState
              title="No category revenue"
              description="No category sales found for the selected date range."
            />
          ) : (
            <ChartCanvas type="doughnut" config={categoryChartConfig} height={280} ariaLabel="Category revenue chart" />
          )}
        </div>

        <div className="card">
          <div className="card-header">
            <div>
              <h3 className="card-title">Category Breakdown</h3>
              <p className="card-subtitle">Volume and revenue contribution by category</p>
            </div>
          </div>
          {loading ? (
            <TableSkeleton rows={5} cols={4} />
          ) : categories.categories.length === 0 ? (
            <EmptyState title="No categories" description="No sales recorded in this period." />
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Category</th>
                    <th className="num">Units</th>
                    <th className="num">Revenue</th>
                    <th className="num">Share</th>
                  </tr>
                </thead>
                <tbody>
                  {categories.categories.map((cat) => (
                    <tr key={cat.category}>
                      <td className="cell-strong">{cat.category}</td>
                      <td className="num">{cat.total_volume}</td>
                      <td className="num">{formatCurrency(cat.total_revenue)}</td>
                      <td className="num">
                        <span className="badge badge-secondary">{cat.revenue_percentage}%</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>

      {/* Top 10 Products: Bar Chart + Table */}
      <section className="chart-grid">
        <div className="card">
          <div className="card-header">
            <div>
              <h3 className="card-title">Top 10 Products (Chart)</h3>
              <p className="card-subtitle">Best-selling products ranked by performance</p>
            </div>
          </div>
          {loading ? (
            <div className="skeleton chart-skeleton" />
          ) : topProducts.length === 0 ? (
            <EmptyState title="No product sales" description="No product sales in the selected range." />
          ) : (
            <ChartCanvas type="bar" config={topProductsConfig} height={320} ariaLabel="Top 10 products chart" />
          )}
        </div>

        <div className="card">
          <div className="card-header">
            <div>
              <h3 className="card-title">Top 10 Products (Table)</h3>
              <p className="card-subtitle">SKU, category, quantity sold, and total revenue</p>
            </div>
          </div>
          {loading ? (
            <TableSkeleton rows={6} cols={4} />
          ) : topProducts.length === 0 ? (
            <EmptyState title="No product sales" description="No product sales in the selected range." />
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>SKU</th>
                    <th>Product</th>
                    <th className="num">Qty Sold</th>
                    <th className="num">Revenue</th>
                  </tr>
                </thead>
                <tbody>
                  {topProducts.map((p) => (
                    <tr key={p.id}>
                      <td className="mono">{p.sku}</td>
                      <td>
                        <div className="cell-strong">{p.name}</div>
                        <div className="cell-sub">{p.category}</div>
                      </td>
                      <td className="num">{p.total_quantity}</td>
                      <td className="num cell-strong">{formatCurrency(p.total_revenue)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
