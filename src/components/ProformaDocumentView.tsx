import React, { useEffect, useRef, useState } from 'react';
import {
  calculateProformaTotals,
  formatMoney,
  type BrandingSettings,
  type ProformaDocument,
} from '../shared/proforma.ts';
import { montoALetras } from '../utils/numberToWords.ts';
import { normalizeSignatureDataUrl } from '../utils/signatureUtils.ts';

interface ProformaDocumentViewProps {
  doc: ProformaDocument;
  branding?: BrandingSettings;
}

export function ProformaDocumentView({ doc, branding }: ProformaDocumentViewProps) {
  const totals = calculateProformaTotals(doc);
  const sonTexto =
    doc.sonManual.trim() || montoALetras(totals.desembolso, doc.moneda);

  const logoSrc = doc.logoDataUrl || branding?.logoDataUrl || '';
  const selloSrc = doc.selloDataUrl || branding?.selloDataUrl || '';
  const bannerSrc = doc.bannerInferiorDataUrl || branding?.bannerInferiorDataUrl || '';

  const isGerencia = (doc.asesorCargo || '').trim().toLowerCase() === 'gerencia';
  const rawFirmaSrc = isGerencia ? '' : doc.asesorFirmaDataUrl || '';
  const [normalizedFirmaSrc, setNormalizedFirmaSrc] = useState(rawFirmaSrc);

  // Escalado proporcional automático para pantallas de celular y tablet
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const sheetRef = useRef<HTMLDivElement | null>(null);
  const [scale, setScale] = useState(1);
  const [scaledHeight, setScaledHeight] = useState<number | null>(null);

  useEffect(() => {
    const updateScale = () => {
      const wrapper = wrapperRef.current;
      const sheet = sheetRef.current;
      if (!wrapper || !sheet) return;
      const availableWidth = wrapper.clientWidth;
      const sheetWidth = 816;
      const nextScale = availableWidth > 0 && availableWidth < sheetWidth
        ? availableWidth / sheetWidth
        : 1;
      setScale(nextScale);
      if (nextScale < 1) {
        setScaledHeight(Math.ceil(sheet.offsetHeight * nextScale));
      } else {
        setScaledHeight(null);
      }
    };

    updateScale();

    const ro = new ResizeObserver(() => {
      updateScale();
    });
    if (wrapperRef.current) ro.observe(wrapperRef.current);
    if (sheetRef.current) ro.observe(sheetRef.current);
    window.addEventListener('resize', updateScale);

    return () => {
      ro.disconnect();
      window.removeEventListener('resize', updateScale);
    };
  }, [doc, normalizedFirmaSrc, bannerSrc, logoSrc, selloSrc]);

  useEffect(() => {
    let active = true;
    if (!rawFirmaSrc) {
      setNormalizedFirmaSrc('');
      return;
    }
    setNormalizedFirmaSrc(rawFirmaSrc);
    normalizeSignatureDataUrl(rawFirmaSrc, 900)
      .then((res) => {
        if (active) setNormalizedFirmaSrc(res.dataUrl);
      })
      .catch(() => {
        // Keep raw signature if normalization fails
      });
    return () => {
      active = false;
    };
  }, [rawFirmaSrc]);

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

  return (
    <div
      ref={wrapperRef}
      className="mx-auto w-full max-w-[816px] overflow-x-hidden"
      style={scaledHeight ? { height: `${scaledHeight}px` } : undefined}
    >
      <div
        ref={sheetRef}
        style={
          scale < 1
            ? {
                width: '816px',
                transform: `scale(${scale})`,
                transformOrigin: 'top left',
              }
            : undefined
        }
        className="print-only-sheet mx-auto flex min-h-[1056px] w-[816px] flex-col bg-white p-7 text-neutral-900 shadow-sm ring-1 ring-neutral-200"
      >
      {/* Marco principal del documento Carta */}
      <div className="flex flex-1 flex-col border border-neutral-900 bg-white">
        {/* Cabecera superior */}
        <div className="px-4 pt-3.5 pb-2.5">
          <div className="flex items-start justify-between gap-6">
            {/* Bloque empresa */}
            <div className="flex flex-1 flex-col items-center pt-1 text-center">
              {logoSrc && (
                <img
                  src={logoSrc}
                  alt={doc.marcaComercial || 'Logo de la empresa'}
                  className="mb-1.5 h-12 max-w-[240px] object-contain"
                />
              )}
              <p className="text-[11.5px] font-bold tracking-tight text-neutral-900">
                {doc.empresaNombre}
              </p>
              {doc.empresaRtn && (
                <p className="text-[10px] text-neutral-700">R.T.N. {doc.empresaRtn}</p>
              )}
              {doc.empresaDireccion && (
                <p className="max-w-md text-[10px] leading-snug text-neutral-700">
                  {doc.empresaDireccion}
                </p>
              )}
            </div>

            {/* Bloque derecho: Redes sociales + Fecha + Asesor */}
            <div className="w-[235px] shrink-0">
              <div className="bg-neutral-100 px-3 py-1.5 text-center text-neutral-500">
                <p className="text-right text-[9px]">Síguenos en:</p>
                <div className="my-0.5 flex items-center justify-center gap-3 text-[10px] font-medium text-neutral-500">
                  <span>WhatsApp</span>
                  <span aria-hidden="true">|</span>
                  <span>Facebook</span>
                  <span aria-hidden="true">|</span>
                  <span>Instagram</span>
                </div>
                <p className="font-mono text-[11px] tracking-widest text-neutral-500">
                  {doc.empresaWeb}
                </p>
              </div>

              <div className="mt-2.5 space-y-1 text-[10.5px]">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="shrink-0 font-bold text-neutral-900">FECHA:</span>
                  <span className="font-mono font-semibold text-neutral-900">
                    {doc.fecha || '-'}
                  </span>
                </div>
                <div className="flex items-baseline justify-between gap-2">
                  <span className="shrink-0 font-bold text-neutral-900">ASESOR:</span>
                  <span className="text-right font-semibold text-neutral-900">
                    {doc.asesorNombre || ''}
                  </span>
                </div>
              </div>
            </div>
          </div>

          <div className="mt-3 text-right">
            <h2 className="text-[15px] font-extrabold tracking-tight text-neutral-950">
              FACTURA PROFORMA- <span className="font-mono">{doc.correlativo}</span>
            </h2>
          </div>
        </div>

        {/* Línea divisoria gruesa */}
        <div className="h-[3px] w-full bg-neutral-950" />

        {/* Tabla datos del cliente y exoneraciones */}
        <div className="mt-2 px-[1px] text-[10px]">
          <div className="grid grid-cols-12 border-t border-neutral-900">
            <div className="col-span-4 border-b border-r border-neutral-900 px-2 py-1 font-bold">
              NOMBRE DEL CLIENTE:
            </div>
            <div className="col-span-5 border-b border-r border-neutral-900 px-2 py-1 font-medium break-words">
              {doc.clienteNombre}
            </div>
            <div className="col-span-3 border-b border-neutral-900 px-2 py-1 break-words">
              <span className="font-bold">RTN:</span>{' '}
              <span className="font-mono font-semibold">{doc.clienteRtn}</span>
            </div>

            <div className="col-span-4 border-b border-r border-neutral-900 px-2 py-1 font-bold">
              DIRECCIÓN:
            </div>
            <div className="col-span-8 border-b border-neutral-900 px-2 py-1 break-words">
              {doc.clienteDireccion}
            </div>

            <div className="col-span-4 border-b border-r border-neutral-900 px-2 py-1 font-bold">
              N° DE ORDEN DE COMPRA EXENTA :
            </div>
            <div className="col-span-8 border-b border-neutral-900 px-2 py-1 font-mono break-words">
              {doc.ordenCompraExenta}
            </div>

            <div className="col-span-4 border-b border-r border-neutral-900 px-2 py-1 font-bold">
              N° DE CONSTANCIA DE REGISTRO EXONERADA:
            </div>
            <div className="col-span-5 border-b border-r border-neutral-900 px-2 py-1 font-mono break-words">
              {doc.constanciaRegistroExonerada}
            </div>
            <div className="col-span-3 border-b border-neutral-900 px-2 py-1 break-words">
              <span className="font-bold">N° Registro SAG:</span>{' '}
              <span className="font-mono">{doc.registroSag}</span>
            </div>
          </div>
        </div>

        {/* Tabla principal de ítems (flex-1 para ocupar todo el alto de página Carta) */}
        <div className="mt-2.5 flex flex-1 flex-col">
          {/* Encabezado oscuro */}
          <div className="grid grid-cols-[72px_1fr_128px_128px] bg-[#12161e] text-[10px] font-bold text-white uppercase">
            <div className="py-1.5 text-center">CANTIDAD</div>
            <div className="py-1.5 text-center">DESCRIPCIÓN</div>
            <div className="py-1.5 text-center">PRECIO UNITARIO</div>
            <div className="py-1.5 text-center">TOTAL</div>
          </div>

          {/* Cuerpo con columnas continuas y marca de agua PROFORMA centrada dentro del cuadro */}
          <div className="relative flex flex-1 min-h-[340px] flex-col overflow-hidden border-b border-neutral-900 text-[10.5px]">
            {/* Divisores verticales de columna */}
            <div className="pointer-events-none absolute inset-0 grid grid-cols-[72px_1fr_128px_128px]">
              <div className="border-r border-neutral-900" />
              <div className="border-r border-neutral-900" />
              <div className="border-r border-neutral-900" />
              <div />
            </div>

            {/* Marca de agua diagonal PROFORMA contenida dentro del cuadro DESCRIPCIÓN */}
            <div className="pointer-events-none absolute inset-0 grid grid-cols-[72px_1fr_128px_128px]">
              <div />
              <div className="flex items-center justify-center overflow-hidden">
                <span className="-rotate-35 select-none text-[38px] font-bold tracking-[0.18em] text-[#8fa8c8]/40">
                  PROFORMA
                </span>
              </div>
              <div />
              <div />
            </div>

            {/* Filas de ítems */}
            <div className="relative z-10 divide-y divide-neutral-200/70">
              {doc.items.map((item) => {
                const lineTotal =
                  (Number(item.cantidad) || 0) * (Number(item.precioUnitario) || 0);
                const specs = [
                  item.equipo ? `Equipo: ${item.equipo}` : '',
                  item.modelo ? `Modelo: ${item.modelo}` : '',
                  item.anio ? `Año: ${item.anio}` : '',
                  item.marca ? `Marca: ${item.marca}` : '',
                  item.estadoEquipo ? `Estado: ${item.estadoEquipo}` : '',
                  item.serie ? `Serie: ${item.serie}` : '',
                  item.motor ? `Motor: ${item.motor}` : '',
                  item.chassis ? `Chassis: ${item.chassis}` : '',
                  item.color ? `Color: ${item.color}` : '',
                  ...(item.especificacionesExtra
                    ? item.especificacionesExtra.split('\n').filter(Boolean)
                    : []),
                ].filter(Boolean);

                return (
                  <div
                    key={item.id}
                    className="grid grid-cols-[72px_1fr_128px_128px] py-2.5"
                  >
                    <div className="px-1 text-center font-mono tabular-nums">
                      {item.cantidad}
                    </div>
                    <div className="px-3">
                      <p className="min-h-[16px] whitespace-pre-line break-words font-medium text-neutral-900">
                        {item.descripcion || (
                          <span className="text-neutral-300 italic">Sin descripción</span>
                        )}
                      </p>

                      {(item.descripcion.trim() || item.subtituloSeparador || specs.length > 0) && (
                        <div className="mt-1.5 flex items-center gap-1.5 text-[9.5px] text-neutral-600">
                          <span className="h-px flex-1 bg-neutral-400" />
                          {item.subtituloSeparador && (
                            <>
                              <span className="shrink-0">{item.subtituloSeparador}</span>
                              <span className="h-px flex-1 bg-neutral-400" />
                            </>
                          )}
                        </div>
                      )}

                      {specs.length > 0 && (
                        <div className="mx-auto mt-2 w-fit max-w-[92%] text-justify text-[10px] leading-relaxed text-neutral-800">
                          {specs.map((line, i) => (
                            <p key={i} className="break-words">
                              {line}
                            </p>
                          ))}
                        </div>
                      )}
                    </div>
                    <div className="px-2 text-right font-mono tabular-nums">
                      <p className="min-h-[16px]">
                        {formatMoney(item.precioUnitario, doc.moneda)}
                      </p>
                      <div className="mt-1.5 h-px w-full bg-neutral-400" />
                    </div>
                    <div className="px-2 text-right font-mono font-medium tabular-nums">
                      <p className="min-h-[16px]">{formatMoney(lineTotal, doc.moneda)}</p>
                      <div className="mt-1.5 h-px w-full bg-neutral-400" />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Bloque inferior de totales, Son: y observaciones */}
          <div className="grid grid-cols-[1fr_256px] border-b border-neutral-900 text-[10px]">
            {/* Izquierda: Son + Observaciones */}
            <div className="flex flex-col border-r border-neutral-900">
              <div className="flex min-h-[26px] items-start gap-2 border-b border-neutral-900 px-2 py-1">
                <span className="shrink-0 font-bold">Son:</span>
                <span className="text-[9.5px] leading-snug font-medium text-neutral-800">
                  {sonTexto}
                </span>
              </div>
              <div className="flex-1 px-2 py-1.5">
                <div className="flex flex-wrap items-baseline justify-between gap-4">
                  <span className="font-bold">OBSERVACIONES:</span>
                  <span>
                    <span className="font-bold">Tasa de Cambio:</span>{' '}
                    <span className="font-mono">{doc.tasaCambio}</span>
                  </span>
                </div>
                {doc.observaciones && (
                  <p className="mt-1.5 whitespace-pre-line text-[9.5px] leading-snug text-neutral-800">
                    {doc.observaciones}
                  </p>
                )}
              </div>
            </div>

            {/* Derecha: 8 filas de impuestos, Total, Prima y Desembolso */}
            <div className="divide-y divide-neutral-900">
              {taxRows.map((row) => {
                const numeric = row.value ? row.value.replace(/^(\$|L)/, '') : '';
                return (
                  <div
                    key={row.label}
                    className={`grid grid-cols-2 ${row.bold ? 'bg-neutral-50 font-bold' : ''}`}
                  >
                    <div className="border-r border-neutral-900 px-1.5 py-0.5 text-center text-[9.5px]">
                      {row.label}
                    </div>
                    <div className="flex items-center justify-between px-2 py-0.5 font-mono text-[10px] tabular-nums">
                      <span>{row.value ? doc.moneda : ''}</span>
                      <span>{numeric}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Bloque de firmas y sello */}
        <div className="relative px-8 pt-4 pb-3">
          <div className="flex items-start justify-between gap-6">
            {/* Firma Asesor Comercial o Gerencia + Sello subido en ajustes */}
            <div className="relative flex items-end gap-3">
              <div className="relative w-56 text-center">
                <div className="relative z-20 -mx-4 flex h-[84px] items-end justify-center overflow-visible">
                  {!isGerencia && normalizedFirmaSrc && (
                    <img
                      src={normalizedFirmaSrc}
                      alt="Firma autorizada"
                      className="pointer-events-none relative z-20 block h-auto w-auto max-h-[115px] max-w-[310px] translate-y-[48px] object-contain"
                    />
                  )}
                </div>
                <div className="relative z-10 border-t border-neutral-900 pt-1 text-[10.5px] font-medium">
                  {doc.asesorCargo || 'Asesor Comercial'}
                </div>
              </div>

              {doc.mostrarSelloEmpresa && selloSrc && (
                <div className="relative z-20 self-end">
                  <img
                    src={selloSrc}
                    alt="Sello de la empresa"
                    className="pointer-events-none h-16 max-w-[150px] translate-y-[9px] object-contain"
                  />
                </div>
              )}
            </div>

            {/* Firma Aceptada */}
            <div className="w-56 text-center">
              <div className="h-[84px]" />
              <div className="border-t border-neutral-900 pt-1 text-[10.5px] font-medium">
                Aceptada
              </div>
              {doc.aceptadaPor && doc.aceptadaPor.trim() && (
                <p className="mt-0.5 text-[10px] font-semibold text-neutral-900">
                  {doc.aceptadaPor.trim()}
                </p>
              )}
            </div>
          </div>

          {doc.notaPie && (
            <p className="mt-3 text-center text-[8.5px] text-neutral-500">
              {doc.notaPie}
            </p>
          )}
        </div>
      </div>

      {/* Barra inferior (solo si fue subida en Ajustes) */}
      {bannerSrc && (
        <div className="mt-1.5">
          <img
            src={bannerSrc}
            alt="Barra inferior"
            className="h-10 w-full object-cover"
          />
        </div>
      )}
      </div>
    </div>
  );
}
