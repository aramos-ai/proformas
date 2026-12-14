import { jsPDF } from 'jspdf';
import {
  calculateProformaTotals,
  formatMoney,
  type BrandingSettings,
  type ProformaDocument,
} from '../shared/proforma.ts';
import { montoALetras } from './numberToWords.ts';
import { normalizeSignatureDataUrl } from './signatureUtils.ts';

function normalizeImageToPng(
  src: string,
  maxWidth: number,
  maxHeight: number
): Promise<{ dataUrl: string; width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const natW = img.naturalWidth || maxWidth;
      const natH = img.naturalHeight || maxHeight;
      const scale = Math.min(maxWidth / natW, maxHeight / natH, 1);
      const w = Math.max(1, Math.round(natW * scale));
      const h = Math.max(1, Math.round(natH * scale));
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        reject(new Error('Canvas context unavailable'));
        return;
      }
      ctx.drawImage(img, 0, 0, w, h);
      resolve({
        dataUrl: canvas.toDataURL('image/png'),
        width: natW,
        height: natH,
      });
    };
    img.onerror = (err) => reject(err);
    img.src = src;
  });
}

function renderProformaWatermarkPng(): string {
  const canvas = document.createElement('canvas');
  canvas.width = 900;
  canvas.height = 700;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.save();
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate((-35 * Math.PI) / 180);
  ctx.font = 'bold 104px Helvetica, Arial, sans-serif';
  ctx.fillStyle = 'rgba(143, 168, 200, 0.38)';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('PROFORMA', 0, 0);
  ctx.restore();
  return canvas.toDataURL('image/png');
}

function fitInBox(
  naturalW: number,
  naturalH: number,
  boxW: number,
  boxH: number
): { w: number; h: number } {
  const ratio = Math.min(boxW / naturalW, boxH / naturalH);
  return {
    w: naturalW * ratio,
    h: naturalH * ratio,
  };
}

export async function exportProformaToPdf(
  doc: ProformaDocument,
  branding?: BrandingSettings
): Promise<void> {
  const pdf = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'letter', // 215.9 x 279.4 mm
  });

  const pageW = 215.9;
  const pageH = 279.4;
  const margin = 10;
  const contentW = pageW - margin * 2; // 195.9 mm
  const topY = 10;

  const logoSrc = doc.logoDataUrl || branding?.logoDataUrl || '';
  const selloSrc = doc.selloDataUrl || branding?.selloDataUrl || '';
  const bannerSrc = doc.bannerInferiorDataUrl || branding?.bannerInferiorDataUrl || '';

  const bannerH = 11;
  const bottomBannerY = pageH - margin - bannerH;
  const frameBottomY = bannerSrc ? bottomBannerY - 2 : pageH - margin;

  const totals = calculateProformaTotals(doc);
  const sonTexto =
    doc.sonManual.trim() || montoALetras(totals.desembolso, doc.moneda);

  // =========================================================
  // 1. CABECERA SUPERIOR (cálculo dinámico para cero traslapes)
  // =========================================================
  const leftAreaW = 124;
  const leftCenterX = margin + 4 + leftAreaW / 2;
  let leftY = topY + 3;

  if (logoSrc) {
    try {
      const normalized = await normalizeImageToPng(logoSrc, 900, 280);
      const { w, h } = fitInBox(normalized.width, normalized.height, 66, 14);
      pdf.addImage(normalized.dataUrl, 'PNG', leftCenterX - w / 2, leftY, w, h);
      leftY += h + 3;
    } catch {
      leftY += 2;
    }
  } else {
    leftY += 4;
  }

  pdf.setTextColor(20, 24, 33);
  if (doc.empresaNombre) {
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(8.5);
    const nameLines = pdf.splitTextToSize(doc.empresaNombre, leftAreaW - 4) as string[];
    pdf.text(nameLines, leftCenterX, leftY, { align: 'center' });
    leftY += nameLines.length * 3.8;
  }

  if (doc.empresaRtn) {
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(7.6);
    pdf.text(`R.T.N. ${doc.empresaRtn}`, leftCenterX, leftY, { align: 'center' });
    leftY += 3.6;
  }

  if (doc.empresaDireccion) {
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(7.5);
    const dirLines = pdf.splitTextToSize(doc.empresaDireccion, leftAreaW - 8) as string[];
    pdf.text(dirLines, leftCenterX, leftY, { align: 'center' });
    leftY += dirLines.length * 3.5;
  }

  // Bloque derecho: Redes + Fecha + Asesor
  const rightBoxW = 60;
  const rightBoxX = margin + contentW - rightBoxW - 3;
  const socialBoxY = topY + 3;
  const socialBoxH = 13.5;

  pdf.setFillColor(244, 244, 246);
  pdf.rect(rightBoxX, socialBoxY, rightBoxW, socialBoxH, 'F');
  pdf.setTextColor(115, 120, 130);
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(6.5);
  pdf.text('Síguenos en:', rightBoxX + rightBoxW - 2.5, socialBoxY + 3.4, { align: 'right' });
  pdf.setFontSize(7.2);
  pdf.text('WhatsApp  |  Facebook  |  Instagram', rightBoxX + rightBoxW / 2, socialBoxY + 7.4, {
    align: 'center',
  });
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(7.8);
  pdf.text(doc.empresaWeb || '', rightBoxX + rightBoxW / 2, socialBoxY + 11.6, {
    align: 'center',
  });

  let rightY = socialBoxY + socialBoxH + 4.5;
  const metaValX = rightBoxX + rightBoxW;
  pdf.setTextColor(15, 23, 42);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(8);
  pdf.text('FECHA:', rightBoxX, rightY);
  pdf.setFont('helvetica', 'bold');
  pdf.text(doc.fecha || '', metaValX, rightY, { align: 'right' });

  rightY += 4.5;
  pdf.setFont('helvetica', 'bold');
  pdf.text('ASESOR:', rightBoxX, rightY);
  pdf.setFont('helvetica', 'normal');
  const asesorLines = pdf.splitTextToSize(
    doc.asesorNombre || '-',
    rightBoxW - 16
  ) as string[];
  pdf.text(asesorLines, metaValX, rightY, { align: 'right' });
  rightY += Math.max(1, asesorLines.length) * 3.8;

  const headerContentBottom = Math.max(leftY, rightY) + 2.5;

  // Título correlativo
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(11.5);
  pdf.setTextColor(10, 10, 10);
  pdf.text(
    `FACTURA PROFORMA- ${doc.correlativo}`,
    margin + contentW - 3,
    headerContentBottom + 3,
    { align: 'right' }
  );

  // Separador grueso
  const dividerY = headerContentBottom + 6;
  pdf.setDrawColor(10, 10, 10);
  pdf.setLineWidth(0.85);
  pdf.line(margin, dividerY, margin + contentW, dividerY);

  // =========================================================
  // 2. TABLA DE DATOS DEL CLIENTE (alturas dinámicas)
  // =========================================================
  let gridCursorY = dividerY + 2.5;
  const labelColW = 68;
  const rightColW = 54;
  const midColW = contentW - labelColW - rightColW; // 73.9 mm
  const cellLineH = 3.5;

  pdf.setLineWidth(0.25);
  pdf.setDrawColor(25, 25, 25);

  const drawClientSplitRow = (
    label: string,
    midVal: string,
    rightPrefix: string,
    rightVal: string,
    isMonoMid = false
  ) => {
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(7.3);
    const lLines = pdf.splitTextToSize(label, labelColW - 3) as string[];

    pdf.setFont('helvetica', 'normal');
    const mLines = pdf.splitTextToSize(midVal || '', midColW - 3) as string[];

    pdf.setFont('helvetica', 'bold');
    const prefixW = pdf.getTextWidth(`${rightPrefix} `);
    pdf.setFont('helvetica', 'normal');
    const rValLines = pdf.splitTextToSize(
      rightVal || '',
      Math.max(12, rightColW - 3 - prefixW)
    ) as string[];

    const maxLines = Math.max(1, lLines.length, mLines.length, rValLines.length);
    const h = Math.max(5.5, maxLines * cellLineH + 2.2);

    pdf.rect(margin, gridCursorY, labelColW, h);
    pdf.rect(margin + labelColW, gridCursorY, midColW, h);
    pdf.rect(margin + labelColW + midColW, gridCursorY, rightColW, h);

    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(7.1);
    pdf.text(lLines, margin + 1.5, gridCursorY + 3.8);

    pdf.setFont('helvetica', 'normal');
    pdf.text(mLines, margin + labelColW + 1.5, gridCursorY + 3.8);

    pdf.setFont('helvetica', 'bold');
    pdf.text(rightPrefix, margin + labelColW + midColW + 1.5, gridCursorY + 3.8);
    pdf.setFont('helvetica', 'normal');
    pdf.text(rValLines, margin + labelColW + midColW + 1.5 + prefixW, gridCursorY + 3.8);

    gridCursorY += h;
  };

  const drawClientFullRow = (label: string, val: string, isMono = false) => {
    const valColW = contentW - labelColW;
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(7.1);
    const lLines = pdf.splitTextToSize(label, labelColW - 3) as string[];

    pdf.setFont('helvetica', 'normal');
    const vLines = pdf.splitTextToSize(val || '', valColW - 3) as string[];

    const maxLines = Math.max(1, lLines.length, vLines.length);
    const h = Math.max(5.5, maxLines * cellLineH + 2.2);

    pdf.rect(margin, gridCursorY, labelColW, h);
    pdf.rect(margin + labelColW, gridCursorY, valColW, h);

    pdf.setFont('helvetica', 'bold');
    pdf.text(lLines, margin + 1.5, gridCursorY + 3.8);

    pdf.setFont('helvetica', 'normal');
    pdf.text(vLines, margin + labelColW + 1.5, gridCursorY + 3.8);

    gridCursorY += h;
  };

  drawClientSplitRow('NOMBRE DEL CLIENTE:', doc.clienteNombre, 'RTN:', doc.clienteRtn);
  drawClientFullRow('DIRECCIÓN:', doc.clienteDireccion);
  drawClientFullRow('N° DE ORDEN DE COMPRA EXENTA :', doc.ordenCompraExenta, true);
  drawClientSplitRow(
    'N° DE CONSTANCIA DE REGISTRO EXONERADA:',
    doc.constanciaRegistroExonerada,
    'N° Registro SAG:',
    doc.registroSag,
    true
  );

  // =========================================================
  // 3. TABLA DE ÍTEMS Y TOTALES (proporciones Carta limpias)
  // =========================================================
  const colQtyW = 18;
  const colDescW = 111.9;
  const colUnitW = 33;
  const colTotalW = 33;
  const headerH = 6.5;

  const drawItemsHeader = (yPos: number) => {
    pdf.setFillColor(18, 22, 30);
    pdf.rect(margin, yPos, contentW, headerH, 'F');
    pdf.setTextColor(255, 255, 255);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(7.6);
    pdf.text('CANTIDAD', margin + colQtyW / 2, yPos + 4.4, { align: 'center' });
    pdf.text('DESCRIPCIÓN', margin + colQtyW + colDescW / 2, yPos + 4.4, {
      align: 'center',
    });
    pdf.text('PRECIO UNITARIO', margin + colQtyW + colDescW + colUnitW / 2, yPos + 4.4, {
      align: 'center',
    });
    pdf.text(
      'TOTAL',
      margin + colQtyW + colDescW + colUnitW + colTotalW / 2,
      yPos + 4.4,
      { align: 'center' }
    );
  };

  // Pre-calcular altura del bloque inferior de totales y firmas
  const leftSummaryW = colQtyW + colDescW; // 129.9 mm
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(7.2);
  const sonLines = pdf.splitTextToSize(sonTexto, leftSummaryW - 12) as string[];
  const sonH = Math.max(7, sonLines.length * 3.5 + 3);
  const taxRowH = 5.1;
  const taxBlockH = taxRowH * 7; // 35.7 mm
  const footerSummaryH = Math.max(taxBlockH, sonH + 22);
  const sigAreaH = 34;

  const watermarkPng = renderProformaWatermarkPng();

  const drawItemsBoxAndWatermark = (bodyY: number, bodyH: number) => {
    if (watermarkPng && bodyH > 20) {
      const wmSize = fitInBox(900, 700, colDescW - 14, bodyH - 12);
      pdf.addImage(
        watermarkPng,
        'PNG',
        margin + colQtyW + (colDescW - wmSize.w) / 2,
        bodyY + (bodyH - wmSize.h) / 2,
        wmSize.w,
        wmSize.h
      );
    }

    pdf.setDrawColor(25, 25, 25);
    pdf.setLineWidth(0.25);
    pdf.rect(margin, bodyY, colQtyW, bodyH);
    pdf.rect(margin + colQtyW, bodyY, colDescW, bodyH);
    pdf.rect(margin + colQtyW + colDescW, bodyY, colUnitW, bodyH);
    pdf.rect(margin + colQtyW + colDescW + colUnitW, bodyY, colTotalW, bodyH);
  };

  // Dibujar marco exterior de la primera página
  pdf.setDrawColor(20, 20, 20);
  pdf.setLineWidth(0.35);
  pdf.rect(margin, topY, contentW, frameBottomY - topY);

  let tableTopY = gridCursorY + 3;
  drawItemsHeader(tableTopY);

  let itemsBodyY = tableTopY + headerH;
  let summaryTopY = frameBottomY - sigAreaH - footerSummaryH;
  let itemsBodyH = summaryTopY - itemsBodyY;

  // Preparar bloques de cada ítem con su altura exacta para evitar desbordes
  const itemBlocks = doc.items.map((item) => {
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(8.2);
    const titleLines = pdf.splitTextToSize(item.descripcion || '', colDescW - 6) as string[];

    const specLines: string[] = [];
    if (item.equipo) specLines.push(`EQUIPO: ${item.equipo}`);
    if (item.modelo) specLines.push(`MODELO: ${item.modelo}`);
    if (item.anio) specLines.push(`AÑO: ${item.anio}`);
    if (item.marca) specLines.push(`MARCA: ${item.marca}`);
    if (item.estadoEquipo) specLines.push(`Estado: ${item.estadoEquipo}`);
    if (item.serie) specLines.push(`SERIE: ${item.serie}`);
    if (item.motor) specLines.push(`MOTOR: ${item.motor}`);
    if (item.chassis) specLines.push(`CHASSIS: ${item.chassis}`);
    if (item.color) specLines.push(`COLOR: ${item.color}`);
    if (item.especificacionesExtra) {
      specLines.push(...item.especificacionesExtra.split('\n').filter(Boolean));
    }

    pdf.setFontSize(7.6);
    const wrappedSpecs: string[] = [];
    for (const s of specLines) {
      const parts = pdf.splitTextToSize(s, colDescW - 14) as string[];
      wrappedSpecs.push(...parts);
    }

    const hasDivider = Boolean(
      (item.descripcion || '').trim() ||
        (item.subtituloSeparador || '').trim() ||
        wrappedSpecs.length > 0
    );

    let h = Math.max(1, titleLines.length) * 4.1;
    if (hasDivider) h += 3.8;
    h += wrappedSpecs.length * 3.8 + 4;

    return { item, titleLines, wrappedSpecs, hasDivider, height: h };
  });

  // Dibujar fondo de tabla de página 1
  drawItemsBoxAndWatermark(itemsBodyY, itemsBodyH);

  let cursorY = itemsBodyY + 5;
  const maxItemYOnPage = () => summaryTopY - 3;

  for (const block of itemBlocks) {
    if (cursorY + block.height > maxItemYOnPage() && cursorY > itemsBodyY + 6) {
      // Cerrar página actual y abrir nueva página Carta limpia
      pdf.addPage('letter', 'portrait');
      pdf.setDrawColor(20, 20, 20);
      pdf.setLineWidth(0.35);
      pdf.rect(margin, topY, contentW, frameBottomY - topY);

      tableTopY = topY + 4;
      drawItemsHeader(tableTopY);
      itemsBodyY = tableTopY + headerH;
      summaryTopY = frameBottomY - sigAreaH - footerSummaryH;
      itemsBodyH = summaryTopY - itemsBodyY;
      drawItemsBoxAndWatermark(itemsBodyY, itemsBodyH);
      cursorY = itemsBodyY + 5;
    }

    const { item, titleLines, wrappedSpecs, hasDivider } = block;
    const lineTotal = (Number(item.cantidad) || 0) * (Number(item.precioUnitario) || 0);

    pdf.setTextColor(15, 23, 42);
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(8.2);
    pdf.text(String(item.cantidad || 0), margin + colQtyW / 2, cursorY, { align: 'center' });

    const descX = margin + colQtyW + 3;
    const descCenterX = margin + colQtyW + colDescW / 2;
    const rowStartY = cursorY;

    pdf.setTextColor(10, 14, 23);
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(8.3);
    pdf.text(
      formatMoney(item.precioUnitario, doc.moneda),
      margin + colQtyW + colDescW + colUnitW - 2.5,
      rowStartY,
      { align: 'right' }
    );
    pdf.setTextColor(10, 14, 23);
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(8.3);
    pdf.text(
      formatMoney(lineTotal, doc.moneda),
      margin + contentW - 2.5,
      rowStartY,
      { align: 'right' }
    );

    const priceLineY = rowStartY + 2.7;
    pdf.setDrawColor(145, 150, 160);
    pdf.setLineWidth(0.22);
    pdf.line(
      margin + colQtyW + colDescW + 2,
      priceLineY,
      margin + colQtyW + colDescW + colUnitW - 2,
      priceLineY
    );
    pdf.line(
      margin + colQtyW + colDescW + colUnitW + 2,
      priceLineY,
      margin + contentW - 2,
      priceLineY
    );
    pdf.setDrawColor(25, 25, 25);
    pdf.setLineWidth(0.25);

    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(8.2);
    for (const tLine of titleLines) {
      if (tLine) {
        pdf.text(tLine, descX, cursorY);
      }
      cursorY += 4.1;
    }

    if (hasDivider) {
      const sepLabel = (item.subtituloSeparador || '').trim();
      const lineY = cursorY - 1.4;
      pdf.setDrawColor(145, 150, 160);
      pdf.setLineWidth(0.22);
      if (sepLabel) {
        pdf.setFont('helvetica', 'normal');
        pdf.setFontSize(7.2);
        const sepTextW = pdf.getTextWidth(sepLabel);
        const leftLineStart = margin + colQtyW + 3;
        const rightLineEnd = margin + colQtyW + colDescW - 3;
        const leftLineEnd = Math.max(leftLineStart + 4, descCenterX - sepTextW / 2 - 2);
        const rightLineStart = Math.min(rightLineEnd - 4, descCenterX + sepTextW / 2 + 2);
        pdf.line(leftLineStart, lineY, leftLineEnd, lineY);
        pdf.text(sepLabel, descCenterX, lineY + 0.8, { align: 'center' });
        pdf.line(rightLineStart, lineY, rightLineEnd, lineY);
      } else {
        pdf.line(margin + colQtyW + 3, lineY, margin + colQtyW + colDescW - 3, lineY);
      }
      pdf.setDrawColor(25, 25, 25);
      pdf.setLineWidth(0.25);
      cursorY += 3.8;
    }

    if (wrappedSpecs.length > 0) {
      pdf.setFont('helvetica', 'normal');
      pdf.setFontSize(7.6);
      const maxSpecW = wrappedSpecs.reduce(
        (max, line) => Math.max(max, pdf.getTextWidth(line)),
        0
      );
      const specBlockX = Math.max(
        margin + colQtyW + 6,
        descCenterX - maxSpecW / 2
      );
      for (const spec of wrappedSpecs) {
        pdf.text(spec, specBlockX, cursorY);
        cursorY += 3.8;
      }
    }

    cursorY += 4;
  }

  // =========================================================
  // 4. BLOQUE INFERIOR: SON, OBSERVACIONES Y TOTALES
  // =========================================================
  pdf.setDrawColor(25, 25, 25);
  pdf.setLineWidth(0.25);
  pdf.setTextColor(15, 23, 42);

  // Son:
  pdf.rect(margin, summaryTopY, leftSummaryW, sonH);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(7.5);
  pdf.text('Son:', margin + 2, summaryTopY + 4.3);
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(7.1);
  pdf.text(sonLines, margin + 10, summaryTopY + 4.3);

  // Observaciones y Tasa de Cambio:
  const obsH = footerSummaryH - sonH;
  pdf.rect(margin, summaryTopY + sonH, leftSummaryW, obsH);
  pdf.setFont('helvetica', 'bold');
  pdf.setFontSize(7.3);
  pdf.text('OBSERVACIONES:', margin + 2, summaryTopY + sonH + 4.3);

  const tasaVal = doc.tasaCambio || '';
  const tasaLabel = 'Tasa de Cambio:';
  const tasaRightX = margin + leftSummaryW - 2.5;
  if (tasaVal) {
    pdf.setFont('helvetica', 'normal');
    const valW = pdf.getTextWidth(tasaVal);
    pdf.text(tasaVal, tasaRightX, summaryTopY + sonH + 4.3, { align: 'right' });
    pdf.setFont('helvetica', 'bold');
    pdf.text(tasaLabel, tasaRightX - valW - 2, summaryTopY + sonH + 4.3, { align: 'right' });
  } else {
    pdf.setFont('helvetica', 'bold');
    pdf.text(tasaLabel, tasaRightX - 14, summaryTopY + sonH + 4.3, { align: 'right' });
  }

  if (doc.observaciones) {
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(7.2);
    const obsLines = pdf.splitTextToSize(doc.observaciones, leftSummaryW - 5) as string[];
    const maxObsLines = Math.max(1, Math.floor((obsH - 8) / 3.5));
    pdf.text(obsLines.slice(0, maxObsLines), margin + 2, summaryTopY + sonH + 9);
  }

  // 7 filas derechas (sin Descuento y Reb)
  const taxRows: Array<{ label: string; value: string; bold?: boolean }> = [
    { label: 'Importe Gravado', value: formatMoney(totals.importeGravado, doc.moneda) },
    {
      label: 'Importe Exonerado',
      value: formatMoney(totals.importeExonerado, doc.moneda, true),
    },
    { label: 'Importe Exento', value: formatMoney(totals.importeExento, doc.moneda, true) },
    { label: 'Gravados ISV 15%', value: formatMoney(totals.impuestoTotal, doc.moneda) },
    { label: 'Total', value: formatMoney(totals.totalFacturado, doc.moneda), bold: true },
    { label: 'Prima', value: formatMoney(totals.prima, doc.moneda, true) },
    { label: 'Desembolso', value: formatMoney(totals.desembolso, doc.moneda), bold: true },
  ];

  const actualTaxRowH = footerSummaryH / taxRows.length;
  const taxLabelX = margin + leftSummaryW;
  const taxValX = taxLabelX + colUnitW;

  taxRows.forEach((row, idx) => {
    const y = summaryTopY + idx * actualTaxRowH;
    if (row.bold) {
      pdf.setFillColor(248, 250, 252);
      pdf.rect(taxLabelX, y, colUnitW, actualTaxRowH, 'FD');
      pdf.rect(taxValX, y, colTotalW, actualTaxRowH, 'FD');
    } else {
      pdf.rect(taxLabelX, y, colUnitW, actualTaxRowH);
      pdf.rect(taxValX, y, colTotalW, actualTaxRowH);
    }

    pdf.setTextColor(15, 23, 42);
    pdf.setFont('helvetica', row.bold ? 'bold' : 'normal');
    pdf.setFontSize(7.3);
    const textY = y + actualTaxRowH / 2 + 1.1;
    pdf.text(row.label, taxLabelX + colUnitW / 2, textY, { align: 'center' });

    if (row.value) {
      pdf.setTextColor(10, 14, 23);
      pdf.setFont('helvetica', row.bold ? 'bold' : 'normal');
      pdf.setFontSize(8);
      pdf.text(doc.moneda, taxValX + 2, textY);
      const numericOnly = row.value.replace(/^(\$|L)/, '');
      pdf.text(numericOnly, taxValX + colTotalW - 2, textY, { align: 'right' });
    }
  });

  // =========================================================
  // 5. FIRMAS, SELLO SUBIDO Y NOTA LEGAL
  // =========================================================
  const sigLineY = frameBottomY - 10;
  const leftSigX1 = margin + 14;
  const leftSigX2 = margin + 68;
  const rightSigX1 = margin + contentW - 68;
  const rightSigX2 = margin + contentW - 14;

  const isGerencia = (doc.asesorCargo || '').trim().toLowerCase() === 'gerencia';
  if (!isGerencia && doc.asesorFirmaDataUrl) {
    try {
      const sigNorm = await normalizeSignatureDataUrl(doc.asesorFirmaDataUrl, 900);
      const { w, h } = fitInBox(sigNorm.width, sigNorm.height, 82, 30.4);
      // Proporción idéntica a la previsualización (max-w-310px, max-h-115px, translate-y-48px)
      pdf.addImage(
        sigNorm.dataUrl,
        'PNG',
        (leftSigX1 + leftSigX2) / 2 - w / 2,
        sigLineY - h + 12.7,
        w,
        h
      );
    } catch {
      // Ignore invalid signature
    }
  }

  if (doc.mostrarSelloEmpresa && selloSrc) {
    try {
      const selloNorm = await normalizeImageToPng(selloSrc, 480, 240);
      const { w, h } = fitInBox(selloNorm.width, selloNorm.height, 36, 18);
      pdf.addImage(selloNorm.dataUrl, 'PNG', leftSigX2 + 4, sigLineY - h + 4.8, w, h);
    } catch {
      // Ignore invalid stamp
    }
  }

  pdf.setDrawColor(20, 20, 20);
  pdf.setLineWidth(0.3);
  pdf.line(leftSigX1, sigLineY, leftSigX2, sigLineY);
  pdf.line(rightSigX1, sigLineY, rightSigX2, sigLineY);

  pdf.setTextColor(15, 23, 42);
  pdf.setFont('helvetica', 'normal');
  pdf.setFontSize(8);
  pdf.text(doc.asesorCargo || 'Asesor Comercial', (leftSigX1 + leftSigX2) / 2, sigLineY + 3.8, {
    align: 'center',
  });
  pdf.text('Aceptada', (rightSigX1 + rightSigX2) / 2, sigLineY + 3.8, {
    align: 'center',
  });

  if (doc.aceptadaPor && doc.aceptadaPor.trim()) {
    pdf.setFont('helvetica', 'bold');
    pdf.setFontSize(7.6);
    pdf.text(doc.aceptadaPor.trim(), (rightSigX1 + rightSigX2) / 2, sigLineY + 7.2, {
      align: 'center',
      maxWidth: 52,
    });
  }

  if (doc.notaPie) {
    pdf.setFont('helvetica', 'normal');
    pdf.setFontSize(6);
    pdf.setTextColor(90, 95, 105);
    pdf.text(doc.notaPie, margin + contentW / 2, frameBottomY - 1.2, {
      align: 'center',
      maxWidth: contentW - 8,
    });
  }

  // Barra inferior (solo si fue subida en Ajustes)
  if (bannerSrc) {
    try {
      const bannerNorm = await normalizeImageToPng(bannerSrc, 1400, 120);
      pdf.addImage(bannerNorm.dataUrl, 'PNG', margin, bottomBannerY, contentW, bannerH);
    } catch {
      // Ignore invalid banner
    }
  }

  const safeClient = (doc.clienteNombre || 'PROFORMA')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .slice(0, 32);
  pdf.save(`FACTURA_PROFORMA_${doc.correlativo}${safeClient ? `_${safeClient}` : ''}.pdf`);
}
