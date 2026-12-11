export function formatCurrency(value) {
  const num = Number(value || 0);
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(num);
}

export function formatShortDate(dateStr) {
  if (!dateStr) return '';
  const d = new Date(`${dateStr}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return dateStr;
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

/**
 * Builds Chart.js config for Sales Trend + 7-Day Moving Average (#0EA5E9) + 7-Day Forecast (#F97316 dashed).
 */
export function buildSalesTrendConfig(trendData = [], forecastData = [], range = 'daily') {
  const actualLabels = trendData.map((d) => formatShortDate(d.date));
  const forecastLabels = forecastData.map((f) => formatShortDate(f.date));
  const labels = [...actualLabels, ...forecastLabels];

  const actualCount = trendData.length;
  const totalCount = labels.length;

  const revenueSeries = [
    ...trendData.map((d) => Number(d.revenue)),
    ...new Array(forecastData.length).fill(null),
  ];

  const hasMovingAvg = trendData.some((d) => d.moving_average !== undefined && d.moving_average !== null);
  const movingAvgSeries = hasMovingAvg
    ? [
        ...trendData.map((d) => Number(d.moving_average ?? d.revenue)),
        ...new Array(forecastData.length).fill(null),
      ]
    : null;

  const forecastSeries = new Array(totalCount).fill(null);
  if (forecastData.length > 0) {
    if (actualCount > 0) {
      // Anchor dashed forecast line to the last actual revenue point
      forecastSeries[actualCount - 1] = Number(trendData[actualCount - 1].revenue);
    }
    forecastData.forEach((f, idx) => {
      forecastSeries[actualCount + idx] = Number(f.forecast_revenue);
    });
  }

  const datasets = [
    {
      label: range === 'weekly' ? 'Weekly Revenue' : range === 'monthly' ? 'Monthly Revenue' : 'Daily Revenue',
      data: revenueSeries,
      borderColor: '#1E40AF',
      backgroundColor: 'rgba(30, 64, 175, 0.08)',
      borderWidth: 2.25,
      fill: true,
      tension: 0.25,
      pointRadius: actualCount > 35 ? 1.5 : 3,
      pointHoverRadius: 5,
    },
  ];

  if (movingAvgSeries) {
    datasets.push({
      label: '7-Day Moving Avg',
      data: movingAvgSeries,
      borderColor: '#0EA5E9',
      backgroundColor: 'transparent',
      borderWidth: 2,
      fill: false,
      tension: 0.3,
      pointRadius: 0,
      pointHoverRadius: 4,
    });
  }

  if (forecastData.length > 0) {
    datasets.push({
      label: '7-Day Forecast',
      data: forecastSeries,
      borderColor: '#F97316',
      backgroundColor: 'rgba(249, 115, 22, 0.08)',
      borderWidth: 2.25,
      borderDash: [6, 4],
      fill: false,
      tension: 0.15,
      pointRadius: 3,
      pointBackgroundColor: '#F97316',
      pointHoverRadius: 5,
    });
  }

  return {
    data: { labels, datasets },
    options: {
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: {
          position: 'top',
          align: 'end',
          labels: {
            usePointStyle: true,
            boxWidth: 8,
            color: '#0F172A',
            font: { family: 'Inter, system-ui, sans-serif', size: 12, weight: '500' },
          },
        },
        tooltip: {
          callbacks: {
            label(ctx) {
              if (ctx.parsed.y === null || ctx.parsed.y === undefined) return null;
              return `${ctx.dataset.label}: ${formatCurrency(ctx.parsed.y)}`;
            },
          },
        },
      },
      scales: {
        x: {
          grid: { display: false },
          ticks: {
            maxTicksLimit: 10,
            color: '#64748B',
            font: { family: 'Inter, system-ui, sans-serif', size: 11 },
          },
        },
        y: {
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
      },
    },
  };
}
