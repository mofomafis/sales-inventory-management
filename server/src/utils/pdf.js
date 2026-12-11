import PDFDocument from 'pdfkit';

/**
 * Format currency to 2 decimal places with '$' prefix
 */
function formatCurrency(val) {
  const num = typeof val === 'number' ? val : parseFloat(val || '0');
  return `Rs. ${num.toFixed(2)}`;
}

/**
 * Generates a clean, professional StockPulse invoice PDF as a Buffer.
 * Brand palette:
 * - Primary Deep Blue: #1E40AF
 * - Secondary Sky Blue: #0EA5E9
 * - Dark Slate text: #0F172A
 * - Muted Slate: #64748B
 * - Light Gray: #F1F5F9 / #E2E8F0
 */
export function generateInvoicePdf(invoice) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margin: 40,
      info: {
        Title: `Invoice ${invoice.invoice_no || ''}`,
        Author: 'StockPulse Retail Management',
      },
    });

    const buffers = [];
    doc.on('data', (chunk) => buffers.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(buffers)));
    doc.on('error', (err) => reject(err));

    const left = 40;
    const right = 555;
    const pageWidth = right - left;

    // Header Background Banner
    doc.rect(left, 40, pageWidth, 60).fill('#1E40AF');

    // Header Text
    doc.fillColor('#FFFFFF').fontSize(22).font('Helvetica-Bold')
       .text('STOCKPULSE', left + 16, 52);
    doc.fontSize(10).font('Helvetica')
       .text('Sales & Inventory Management System', left + 16, 78);

    doc.fontSize(18).font('Helvetica-Bold')
       .text('INVOICE', right - 130, 52, { width: 114, align: 'right' });
    doc.fontSize(10).font('Helvetica')
       .text(invoice.invoice_no || 'INV-000000', right - 130, 78, { width: 114, align: 'right' });

    // Status Badge & Metadata section
    let currentY = 120;
    doc.fillColor('#0F172A');

    // Left block: Customer / Billed To
    doc.fontSize(10).font('Helvetica-Bold').fillColor('#64748B').text('BILLED TO', left, currentY);
    doc.fontSize(12).font('Helvetica-Bold').fillColor('#0F172A').text(invoice.customer_name || 'Walk-in Customer', left, currentY + 15);
    if (invoice.user_name || invoice.cashier_name) {
      doc.fontSize(9).font('Helvetica').fillColor('#64748B').text(`Cashier: ${invoice.user_name || invoice.cashier_name}`, left, currentY + 32);
    }

    // Right block: Invoice Metadata
    const createdDate = invoice.created_at ? new Date(invoice.created_at).toLocaleString() : new Date().toLocaleString();
    doc.fontSize(9).font('Helvetica').fillColor('#64748B')
       .text('Date:', right - 220, currentY, { width: 80, align: 'right' })
       .font('Helvetica-Bold').fillColor('#0F172A')
       .text(createdDate, right - 130, currentY, { width: 130, align: 'right' });

    doc.font('Helvetica').fillColor('#64748B')
       .text('Status:', right - 220, currentY + 16, { width: 80, align: 'right' })
       .font('Helvetica-Bold').fillColor(invoice.status === 'PAID' ? '#16A34A' : '#DC2626')
       .text(invoice.status || 'PAID', right - 130, currentY + 16, { width: 130, align: 'right' });

    currentY += 60;

    // Items Table Header
    doc.rect(left, currentY, pageWidth, 24).fill('#F1F5F9');
    doc.fillColor('#1E293B').font('Helvetica-Bold').fontSize(9);

    const colItem = left + 10;
    const colQty = left + 260;
    const colPrice = left + 340;
    const colTotal = right - 70;

    doc.text('ITEM & DESCRIPTION', colItem, currentY + 7);
    doc.text('QTY', colQty, currentY + 7, { width: 50, align: 'center' });
    doc.text('UNIT PRICE', colPrice, currentY + 7, { width: 70, align: 'right' });
    doc.text('TOTAL', colTotal, currentY + 7, { width: 60, align: 'right' });

    currentY += 24;

    // Table rows
    const items = invoice.items || [];
    doc.font('Helvetica').fontSize(9).fillColor('#0F172A');

    items.forEach((item, index) => {
      // Check if page overflow
      if (currentY > 700) {
        doc.addPage();
        currentY = 40;
      }

      // Alternating row background
      if (index % 2 === 1) {
        doc.rect(left, currentY, pageWidth, 22).fill('#FAFAFA');
      }

      doc.fillColor('#0F172A');
      const itemName = item.name || item.product_name || `Product #${item.product_id}`;
      const skuText = item.sku ? ` (${item.sku})` : '';
      doc.text(`${itemName}${skuText}`, colItem, currentY + 6, { width: 240, ellipsis: true });
      doc.text(String(item.qty || 1), colQty, currentY + 6, { width: 50, align: 'center' });
      doc.text(formatCurrency(item.unit_price), colPrice, currentY + 6, { width: 70, align: 'right' });
      doc.text(formatCurrency(item.total), colTotal, currentY + 6, { width: 60, align: 'right' });

      // Bottom border line
      doc.moveTo(left, currentY + 22).lineTo(right, currentY + 22).strokeColor('#E2E8F0').stroke();
      currentY += 22;
    });

    currentY += 15;

    // Summary Box (Subtotal, Discount, Tax, Grand Total)
    const summaryWidth = 200;
    const summaryX = right - summaryWidth;

    const subtotal = invoice.subtotal || 0;
    const discount = invoice.discount || 0;
    const tax = invoice.tax || 0;
    const grandTotal = invoice.grand_total || (parseFloat(subtotal) - parseFloat(discount) + parseFloat(tax));

    doc.font('Helvetica').fontSize(9).fillColor('#64748B');
    doc.text('Subtotal:', summaryX, currentY, { width: 90, align: 'right' });
    doc.font('Helvetica-Bold').fillColor('#0F172A');
    doc.text(formatCurrency(subtotal), right - 80, currentY, { width: 80, align: 'right' });
    currentY += 16;

    if (parseFloat(discount) > 0) {
      doc.font('Helvetica').fillColor('#64748B');
      doc.text('Discount:', summaryX, currentY, { width: 90, align: 'right' });
      doc.font('Helvetica-Bold').fillColor('#DC2626');
      doc.text(`-${formatCurrency(discount)}`, right - 80, currentY, { width: 80, align: 'right' });
      currentY += 16;
    }

    doc.font('Helvetica').fillColor('#64748B');
    doc.text('Tax (GST/VAT):', summaryX, currentY, { width: 90, align: 'right' });
    doc.font('Helvetica-Bold').fillColor('#0F172A');
    doc.text(formatCurrency(tax), right - 80, currentY, { width: 80, align: 'right' });
    currentY += 18;

    // Grand Total Highlight
    doc.rect(summaryX, currentY, summaryWidth, 26).fill('#1E40AF');
    doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(11);
    doc.text('GRAND TOTAL:', summaryX + 10, currentY + 7);
    doc.text(formatCurrency(grandTotal), right - 90, currentY + 7, { width: 80, align: 'right' });

    // Footer
    doc.fillColor('#94A3B8').fontSize(8).font('Helvetica')
       .text('Thank you for choosing StockPulse. For inquiries, contact support@stockpulse.local', left, 770, {
         width: pageWidth,
         align: 'center',
       });

    doc.end();
  });
}

/**
 * Streams a StockPulse Analytics & Inventory Report PDF directly to an HTTP response or writable stream.
 * Profit fields are omitted unless report.isAdmin is true.
 */
export function streamAnalyticsReportPdf(report, outputStream) {
  const doc = new PDFDocument({
    size: 'A4',
    margin: 40,
    info: {
      Title: 'StockPulse Analytics & Inventory Report',
      Author: 'StockPulse Retail Management',
    },
  });

  doc.pipe(outputStream);

  const left = 40;
  const right = 555;
  const pageWidth = right - left;

  // Header Banner (#1E40AF)
  doc.rect(left, 40, pageWidth, 60).fill('#1E40AF');
  doc.fillColor('#FFFFFF').fontSize(20).font('Helvetica-Bold')
    .text('STOCKPULSE', left + 16, 50);
  doc.fontSize(10).font('Helvetica')
    .text('Analytics & Inventory Report', left + 16, 75);

  const dateRangeLabel = report.startDate || report.endDate
    ? `Range: ${report.startDate || 'Start'} to ${report.endDate || 'Present'}`
    : 'All-Time Report';
  doc.fontSize(9).font('Helvetica')
    .text(`Generated: ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC`, right - 210, 52, { width: 194, align: 'right' })
    .text(dateRangeLabel, right - 210, 68, { width: 194, align: 'right' });

  let y = 118;

  // 1. KPI Summary Section
  doc.fillColor('#1E40AF').fontSize(12).font('Helvetica-Bold').text('KPI Summary', left, y);
  y += 18;

  const s = report.summary || {};
  const kpis = [
    { label: "Today's Sales", value: formatCurrency(s.today_sales || 0) },
    { label: "Today's Orders", value: String(s.today_orders ?? 0) },
    { label: 'Total Stock Value', value: formatCurrency(s.total_stock_value || 0) },
    { label: 'Low-Stock Count', value: String(s.low_stock_count ?? 0) },
  ];
  if (report.isAdmin && s.gross_profit !== undefined) {
    kpis.push({ label: 'Gross Profit', value: formatCurrency(s.gross_profit) });
    kpis.push({ label: 'Profit Margin', value: `${Number(s.profit_margin || 0).toFixed(2)}%` });
  }

  const colsPerRow = 3;
  const boxGap = 10;
  const boxW = (pageWidth - boxGap * (colsPerRow - 1)) / colsPerRow;
  const boxH = 44;

  kpis.forEach((kpi, idx) => {
    const col = idx % colsPerRow;
    const row = Math.floor(idx / colsPerRow);
    const bx = left + col * (boxW + boxGap);
    const by = y + row * (boxH + 8);

    doc.rect(bx, by, boxW, boxH).fillAndStroke('#F8FAFC', '#E2E8F0');
    doc.fillColor('#64748B').fontSize(8).font('Helvetica').text(kpi.label.toUpperCase(), bx + 10, by + 8, { width: boxW - 20 });
    doc.fillColor('#0F172A').fontSize(13).font('Helvetica-Bold').text(kpi.value, bx + 10, by + 22, { width: boxW - 20 });
  });

  const kpiRows = Math.ceil(kpis.length / colsPerRow);
  y += kpiRows * (boxH + 8) + 14;

  // 2. Top Products Table
  const ensureSpace = (needed) => {
    if (y + needed > 760) {
      doc.addPage();
      y = 40;
    }
  };

  ensureSpace(70);
  doc.fillColor('#1E40AF').fontSize(12).font('Helvetica-Bold').text('Top Selling Products', left, y);
  y += 18;

  doc.rect(left, y, pageWidth, 22).fill('#F1F5F9');
  doc.fillColor('#1E293B').font('Helvetica-Bold').fontSize(8.5);
  doc.text('SKU', left + 8, y + 6, { width: 70 });
  doc.text('PRODUCT', left + 82, y + 6, { width: 175 });
  doc.text('CATEGORY', left + 262, y + 6, { width: 90 });
  doc.text('QTY', left + 356, y + 6, { width: 55, align: 'right' });
  doc.text('REVENUE', right - 85, y + 6, { width: 77, align: 'right' });
  y += 22;

  const topProducts = report.topProducts || [];
  if (topProducts.length === 0) {
    doc.fillColor('#64748B').font('Helvetica').fontSize(9).text('No product sales recorded for this period.', left + 8, y + 8);
    y += 24;
  } else {
    topProducts.forEach((p, idx) => {
      ensureSpace(22);
      if (idx % 2 === 1) {
        doc.rect(left, y, pageWidth, 20).fill('#FAFAFA');
      }
      doc.fillColor('#0F172A').font('Helvetica').fontSize(8.5);
      doc.text(p.sku || '', left + 8, y + 6, { width: 70, ellipsis: true });
      doc.text(p.name || '', left + 82, y + 6, { width: 175, ellipsis: true });
      doc.text(p.category || '', left + 262, y + 6, { width: 90, ellipsis: true });
      doc.text(String(p.total_quantity ?? 0), left + 356, y + 6, { width: 55, align: 'right' });
      doc.text(formatCurrency(p.total_revenue || 0), right - 85, y + 6, { width: 77, align: 'right' });
      doc.moveTo(left, y + 20).lineTo(right, y + 20).strokeColor('#E2E8F0').stroke();
      y += 20;
    });
  }

  y += 18;

  // 3. Low-Stock EOQ Recommendations Table
  ensureSpace(70);
  doc.fillColor('#1E40AF').fontSize(12).font('Helvetica-Bold').text('Low-Stock & EOQ Reorder Recommendations', left, y);
  y += 18;

  doc.rect(left, y, pageWidth, 22).fill('#F1F5F9');
  doc.fillColor('#1E293B').font('Helvetica-Bold').fontSize(8.5);
  doc.text('SKU', left + 8, y + 6, { width: 65 });
  doc.text('PRODUCT', left + 76, y + 6, { width: 160 });
  doc.text('STOCK', left + 240, y + 6, { width: 45, align: 'right' });
  doc.text('REORDER', left + 290, y + 6, { width: 50, align: 'right' });
  doc.text('DEMAND/D', left + 345, y + 6, { width: 55, align: 'right' });
  doc.text('EOQ', left + 404, y + 6, { width: 42, align: 'right' });
  doc.text('SUGGESTED', right - 65, y + 6, { width: 57, align: 'right' });
  y += 22;

  const lowStock = report.lowStock || [];
  if (lowStock.length === 0) {
    doc.fillColor('#64748B').font('Helvetica').fontSize(9).text('All products are above their reorder levels.', left + 8, y + 8);
    y += 24;
  } else {
    lowStock.forEach((item, idx) => {
      ensureSpace(22);
      if (idx % 2 === 1) {
        doc.rect(left, y, pageWidth, 20).fill('#FAFAFA');
      }
      doc.fillColor('#0F172A').font('Helvetica').fontSize(8.5);
      doc.text(item.sku || '', left + 8, y + 6, { width: 65, ellipsis: true });
      doc.text(item.name || '', left + 76, y + 6, { width: 160, ellipsis: true });
      doc.text(String(item.current_stock ?? 0), left + 240, y + 6, { width: 45, align: 'right' });
      doc.text(String(item.reorder_level ?? 0), left + 290, y + 6, { width: 50, align: 'right' });
      doc.text(String(item.avg_daily_demand ?? 0), left + 345, y + 6, { width: 55, align: 'right' });
      doc.text(String(item.eoq ?? 0), left + 404, y + 6, { width: 42, align: 'right' });
      doc.fillColor('#F97316').font('Helvetica-Bold')
        .text(String(item.suggested_reorder_qty ?? 0), right - 65, y + 6, { width: 57, align: 'right' });
      doc.moveTo(left, y + 20).lineTo(right, y + 20).strokeColor('#E2E8F0').stroke();
      y += 20;
    });
  }

  doc.fillColor('#94A3B8').fontSize(8).font('Helvetica')
    .text('StockPulse Retail Management — Confidential Analytics Report', left, 770, {
      width: pageWidth,
      align: 'center',
    });

  doc.end();
}
