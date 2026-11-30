import React, { useEffect, useRef } from 'react';
import Chart from 'chart.js/auto';

export default function ChartCanvas({ type, config, height = 290, ariaLabel = 'Chart' }) {
  const canvasRef = useRef(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !config) return undefined;

    const chart = new Chart(canvas, {
      type: type || config.type || 'line',
      data: config.data,
      options: {
        responsive: true,
        maintainAspectRatio: false,
        ...config.options,
      },
    });

    return () => {
      chart.destroy();
    };
  }, [type, config]);

  return (
    <div className="chart-box" style={{ height }}>
      <canvas ref={canvasRef} aria-label={ariaLabel} role="img" />
    </div>
  );
}
