import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FilePlus2,
  Hash,
  Lock,
  Search,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import {
  findItemSoldConflict,
  formatCorrelativo,
  formatMoney,
  type BrandingSettings,
  type CounterConfig,
  type InvoicedMachineEntry,
  type MachineCatalogItem,
  type ProformaDocument,
  type ProformaStatus,
  type ProformaSummary,
  type UserPermissions,
} from '../shared/proforma.ts';
import { exportProformaToPdf } from '../utils/pdfExport.ts';

interface ProformaDirectoryViewProps {
  proformas: ProformaSummary[];
  counter: CounterConfig;
  branding: BrandingSettings;
  machines?: MachineCatalogItem[];
  invoicedEntries?: InvoicedMachineEntry[];
  advisorName: string;
  accountLabel: string;
  isAdmin: boolean;
  permissions: UserPermissions;
  authMethod: 'google' | 'password';
  onSignOut: () => void;
  onCreateNew: () => void;
  onOpenProforma: (id: string, readOnly?: boolean) => void;
  onFetchProforma: (id: string) => Promise<ProformaDocument | null>;
  onOpenCounterSettings: () => void;
  onOpenUsersPanel: () => void;
  onOpenChangePassword: () => void;
  onDeleteProforma: (id: string) => Promise<void> | void;
}

const STATUS_LABELS: Record<ProformaStatus, { label: string; dotClass: string }> = {
  borrador: { label: 'Borrador', dotClass: 'text-slate-600' },
  emitida: { label: 'Emitida', dotClass: 'text-blue-700' },
  aceptada: { label: 'Aceptada', dotClass: 'text-emerald-700' },
  vendida: { label: 'Vendida', dotClass: 'text-emerald-800' },
  anulada: { label: 'Anulada', dotClass: 'text-red-700' },
};

export function ProformaDirectoryView({
  proformas,
  counter,
  branding,
  machines = [],
  invoicedEntries = [],
  advisorName,
  accountLabel,
  isAdmin,
  permissions,
  authMethod,
  onSignOut,
  onCreateNew,
  onOpenProforma,
  onFetchProforma,
  onOpenCounterSettings,
  onOpenUsersPanel,
  onOpenChangePassword,
  onDeleteProforma,
}: ProformaDirectoryViewProps) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'todas' | ProformaStatus>('todas');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [exportingId, setExportingId] = useState<string | null>(null);
  const [exportBlockedMsg, setExportBlockedMsg] = useState('');
  const [pendingDeleteProforma, setPendingDeleteProforma] =
    useState<ProformaSummary | null>(null);
  const [deletingProforma, setDeletingProforma] = useState(false);

  const canViewDirectory = isAdmin || permissions.verDirectorio;
  const canCreate = isAdmin || permissions.crearProforma;
  const canEdit = isAdmin || permissions.editarProforma;
  const canDelete = isAdmin || permissions.eliminarProforma;
  const canExportPdf = isAdmin || permissions.exportarPdf;
  const canViewCounter = isAdmin || permissions.verContador;

  const nextCorrelativo = formatCorrelativo(
    counter.prefix,
    counter.nextNumber,
    counter.padding
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return proformas.filter((p) => {
      if (statusFilter !== 'todas' && p.estado !== statusFilter) return false;
      if (!q) return true;
      return [
        p.correlativo,
        p.clienteNombre,
        p.clienteRtn,
        p.asesorNombre,
        p.primerItem,
        p.fecha,
      ]
        .join(' ')
        .toLowerCase()
        .includes(q);
    });
  }, [proformas, search, statusFilter]);

  const handleCopyLink = async (id: string) => {
    const url = `${window.location.origin}/?proforma=${encodeURIComponent(id)}`;
    await navigator.clipboard.writeText(url);
    setCopiedId(id);
    window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
  };

  const handleDirectExport = async (id: string) => {
    if (!canExportPdf) return;
    setExportBlockedMsg('');
    setExportingId(id);
    try {
      const doc = await onFetchProforma(id);
      if (!doc) return;
      const hasSold = doc.items.some(
        (item) => findItemSoldConflict(doc, item, machines, invoicedEntries).isSold
      );
      if (hasSold) {
        setExportBlockedMsg(
          `La proforma ${doc.correlativo} contiene una máquina vendida en otra operación. Ábrela y utiliza "Cambiar serie" antes de exportar el PDF.`
        );
        return;
      }
      await exportProformaToPdf(doc, branding);
    } finally {
      setExportingId(null);
    }
  };

  return (
    <div className="mx-auto w-full max-w-[1280px] px-4 py-6 sm:px-6">
      {exportBlockedMsg && (
        <div className="mb-4 rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-xs font-medium text-red-800">
          {exportBlockedMsg}
        </div>
      )}
      {/* Encabezado del módulo de consulta */}
      <div className="flex flex-col gap-4 border-b border-slate-200 pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Consulta de Facturas Proforma
          </h1>
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
            {canCreate && (
              <span>
                Próximo correlativo:{' '}
                <strong className="font-mono font-semibold text-slate-900">
                  {nextCorrelativo}
                </strong>
              </span>
            )}
            {canCreate && canViewDirectory && <span aria-hidden="true">·</span>}
            {canViewDirectory && (
              <span className="font-mono">{proformas.length} registradas</span>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {isAdmin && (
            <button
              type="button"
              onClick={onOpenUsersPanel}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <ShieldCheck className="h-3.5 w-3.5 text-red-600" />
              <span>Usuarios y Accesos</span>
            </button>
          )}

          {canViewCounter && (
            <button
              type="button"
              onClick={onOpenCounterSettings}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <Hash className="h-3.5 w-3.5 text-slate-500" />
              <span>Configurar contador</span>
            </button>
          )}

          {canCreate && (
            <button
              type="button"
              onClick={onCreateNew}
              className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-red-700 whitespace-nowrap shrink-0"
            >
              <FilePlus2 className="h-4 w-4" />
              <span>Nueva Proforma ({nextCorrelativo})</span>
            </button>
          )}
        </div>
      </div>

      {!canViewDirectory ? (
        <div className="mt-8 rounded-xl border border-slate-200 bg-white px-6 py-14 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-500">
            <Lock className="h-5 w-5" />
          </div>
          <h2 className="mt-4 text-base font-bold text-slate-900">
            Consulta de directorio restringida
          </h2>
          <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-slate-500">
            Tu usuario solo tiene acceso a los módulos autorizados por el administrador.
            {canCreate
              ? ' Puedes crear una nueva factura proforma desde el botón inferior.'
              : ' Solicita al administrador permiso de consulta si necesitas revisar proformas.'}
          </p>
          {canCreate && (
            <button
              type="button"
              onClick={onCreateNew}
              className="mt-5 inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-4 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-red-700"
            >
              <FilePlus2 className="h-4 w-4" />
              <span>Nueva Proforma ({nextCorrelativo})</span>
            </button>
          )}
        </div>
      ) : (
        <>
          {/* Barra de búsqueda y filtro segmentado */}
          <div className="mt-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative w-full sm:max-w-md">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar por correlativo, cliente, RTN, asesor o equipo..."
                className="w-full rounded-lg border border-slate-300 bg-white py-2 pr-3 pl-9 text-sm text-slate-900 outline-none focus:border-red-600 focus:ring-2 focus:ring-red-600/15"
              />
            </div>

            <div className="flex items-center gap-1 overflow-x-auto rounded-lg bg-slate-200/70 p-1">
              {(['todas', 'borrador', 'emitida', 'aceptada', 'vendida', 'anulada'] as const).map(
                (estado) => (
                  <button
                    key={estado}
                    type="button"
                    onClick={() => setStatusFilter(estado)}
                    className={`rounded-md px-3 py-1.5 text-xs font-medium capitalize transition-colors whitespace-nowrap shrink-0 ${
                      statusFilter === estado
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {estado}
                  </button>
                )
              )}
            </div>
          </div>

          {/* Tabla de proformas */}
          <div className="mt-4 overflow-hidden rounded-xl border border-slate-200 bg-white">
            {proformas.length === 0 ? (
              <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
                <div className="flex h-12 w-12 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-400">
                  <FilePlus2 className="h-6 w-6" />
                </div>
                <h2 className="mt-4 text-base font-bold text-slate-900">
                  {isAdmin || permissions.verTodasProformas
                    ? 'Aún no hay facturas proforma registradas'
                    : 'Aún no tienes proformas creadas por tu cuenta'}
                </h2>
                <p className="mt-1 max-w-md text-xs leading-relaxed text-slate-500">
                  {canCreate
                    ? `Crea una nueva factura proforma para asignarle automáticamente el correlativo secuencial ${nextCorrelativo}.`
                    : 'Cuando existan proformas disponibles para tu usuario aparecerán en este listado.'}
                </p>
                {canCreate && (
                  <button
                    type="button"
                    onClick={onCreateNew}
                    className="mt-5 inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-4 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-red-700"
                  >
                    <FilePlus2 className="h-4 w-4" />
                    <span>Crear primera proforma</span>
                  </button>
                )}
              </div>
            ) : filtered.length === 0 ? (
              <div className="px-6 py-12 text-center">
                <p className="text-sm font-medium text-slate-700">
                  No se encontraron proformas con esos criterios de búsqueda.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setSearch('');
                    setStatusFilter('todas');
                  }}
                  className="mt-2 text-xs font-semibold text-red-600 hover:underline"
                >
                  Limpiar filtros
                </button>
              </div>
            ) : (
              <>
              {/* Vista de tarjetas táctiles para celular (< md) */}
              <div className="divide-y divide-slate-200 md:hidden">
                {filtered.map((item) => {
                  const statusMeta = STATUS_LABELS[item.estado];
                  return (
                    <div key={item.id} className="p-4 space-y-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <button
                            type="button"
                            onClick={() => onOpenProforma(item.id, !canEdit)}
                            className="font-mono text-sm font-bold text-slate-900 hover:text-red-600"
                          >
                            {item.correlativo}
                          </button>
                          <div className="mt-0.5 font-mono text-[11px] text-slate-500">
                            {item.fecha} · {item.asesorNombre || 'Sin asignar'}
                          </div>
                        </div>
                        <span className={`text-xs font-bold ${statusMeta.dotClass}`}>
                          {statusMeta.label}
                        </span>
                      </div>

                      <div>
                        <div className="text-xs font-semibold text-slate-900">
                          {item.clienteNombre || (
                            <span className="font-normal text-slate-400 italic">
                              Sin cliente
                            </span>
                          )}
                        </div>
                        {item.clienteRtn && (
                          <div className="font-mono text-[11px] text-slate-500">
                            RTN: {item.clienteRtn}
                          </div>
                        )}
                      </div>

                      <div className="truncate text-xs text-slate-600">
                        {item.primerItem || '—'}
                        {item.itemsCount > 1 && (
                          <span className="ml-1 text-slate-400">
                            (+{item.itemsCount - 1})
                          </span>
                        )}
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-1">
                        <span className="font-mono text-sm font-bold text-slate-900 tabular-nums">
                          {formatMoney(item.desembolso, item.moneda)}
                        </span>

                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => onOpenProforma(item.id, !canEdit)}
                            className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white"
                          >
                            {canEdit ? (
                              <ExternalLink className="h-3.5 w-3.5" />
                            ) : (
                              <Eye className="h-3.5 w-3.5" />
                            )}
                            <span>{canEdit ? 'Abrir' : 'Ver'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleCopyLink(item.id)}
                            title="Copiar enlace"
                            className="rounded-lg border border-slate-200 bg-white p-2 text-slate-600"
                          >
                            {copiedId === item.id ? (
                              <Check className="h-3.5 w-3.5 text-emerald-600" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" />
                            )}
                          </button>
                          {canExportPdf && (
                            <button
                              type="button"
                              onClick={() => void handleDirectExport(item.id)}
                              disabled={exportingId === item.id}
                              title="Descargar PDF"
                              className="rounded-lg border border-slate-200 bg-white p-2 text-slate-600 disabled:opacity-50"
                            >
                              <Download className="h-3.5 w-3.5" />
                            </button>
                          )}
                          {canDelete && (
                            <button
                              type="button"
                              onClick={() => setPendingDeleteProforma(item)}
                              title="Eliminar"
                              className="rounded-lg border border-slate-200 bg-white p-2 text-red-600"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Vista de tabla completa para tablet y escritorio (>= md) */}
              <div className="hidden overflow-x-auto md:block">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold tracking-wide text-slate-500 uppercase">
                      <th className="px-4 py-3">Correlativo</th>
                      <th className="px-4 py-3">Fecha</th>
                      <th className="px-4 py-3">Cliente / RTN</th>
                      <th className="px-4 py-3">Asesor</th>
                      <th className="px-4 py-3">Descripción</th>
                      <th className="px-4 py-3">Estado</th>
                      <th className="px-4 py-3 text-right">Desembolso</th>
                      <th className="px-4 py-3 text-right">Acciones</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filtered.map((item) => {
                      const statusMeta = STATUS_LABELS[item.estado];
                      return (
                        <tr
                          key={item.id}
                          className="transition-colors hover:bg-slate-50/80"
                        >
                          <td className="px-4 py-3 font-mono font-bold text-slate-900 whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => onOpenProforma(item.id, !canEdit)}
                              className="hover:text-red-600 hover:underline"
                            >
                              {item.correlativo}
                            </button>
                          </td>
                          <td className="px-4 py-3 font-mono text-slate-600 whitespace-nowrap">
                            {item.fecha}
                          </td>
                          <td className="px-4 py-3">
                            <div className="font-semibold text-slate-900">
                              {item.clienteNombre || (
                                <span className="font-normal text-slate-400 italic">
                                  Sin cliente
                                </span>
                              )}
                            </div>
                            {item.clienteRtn && (
                              <div className="font-mono text-[11px] text-slate-500">
                                RTN: {item.clienteRtn}
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-3 text-slate-700">
                            {item.asesorNombre || (
                              <span className="text-slate-400 italic">Sin asignar</span>
                            )}
                          </td>
                          <td className="max-w-[220px] truncate px-4 py-3 text-slate-600">
                            {item.primerItem || '—'}
                            {item.itemsCount > 1 && (
                              <span className="ml-1 text-slate-400">
                                (+{item.itemsCount - 1})
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-3 whitespace-nowrap">
                            <span className={`font-semibold ${statusMeta.dotClass}`}>
                              {statusMeta.label}
                            </span>
                          </td>
                          <td className="px-4 py-3 text-right font-mono font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                            {formatMoney(item.desembolso, item.moneda)}
                          </td>
                          <td className="px-4 py-3 text-right whitespace-nowrap">
                            <div className="inline-flex items-center justify-end gap-1">
                              <button
                                type="button"
                                onClick={() => onOpenProforma(item.id, !canEdit)}
                                title={
                                  canEdit
                                    ? 'Abrir y editar en tiempo real'
                                    : 'Ver en modo consulta'
                                }
                                className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                              >
                                {canEdit ? (
                                  <ExternalLink className="h-3 w-3" />
                                ) : (
                                  <Eye className="h-3 w-3" />
                                )}
                                <span>{canEdit ? 'Abrir' : 'Ver'}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleCopyLink(item.id)}
                                title="Copiar enlace compartible"
                                className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1.5 text-[11px] font-medium text-slate-600 hover:bg-slate-50"
                              >
                                {copiedId === item.id ? (
                                  <Check className="h-3.5 w-3.5 text-emerald-600" />
                                ) : (
                                  <Copy className="h-3.5 w-3.5" />
                                )}
                              </button>
                              {canExportPdf && (
                                <button
                                  type="button"
                                  onClick={() => void handleDirectExport(item.id)}
                                  disabled={exportingId === item.id}
                                  title="Descargar PDF"
                                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1.5 text-[11px] font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-50"
                                >
                                  <Download className="h-3.5 w-3.5" />
                                </button>
                              )}
                              {canDelete && (
                                <button
                                  type="button"
                                  onClick={() => setPendingDeleteProforma(item)}
                                  title="Eliminar proforma"
                                  className="inline-flex items-center rounded-md border border-slate-200 bg-white px-2 py-1.5 text-[11px] text-slate-400 hover:border-red-200 hover:bg-red-50 hover:text-red-600"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              </>
            )}
          </div>
        </>
      )}

      {pendingDeleteProforma && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-xl">
            <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-5 w-5 shrink-0 text-red-600" />
                <h3 className="text-sm font-bold text-slate-900">
                  Confirmar eliminación
                </h3>
              </div>
              <button
                type="button"
                disabled={deletingProforma}
                onClick={() => setPendingDeleteProforma(null)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-40"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-3 space-y-2 text-xs text-slate-700">
              <p className="text-sm font-semibold text-slate-900">
                ¿Está seguro que desea eliminar la proforma{' '}
                <span className="font-mono text-red-700">
                  "{pendingDeleteProforma.correlativo}"
                </span>
                ?
              </p>
              {(pendingDeleteProforma.clienteNombre ||
                pendingDeleteProforma.asesorNombre) && (
                <p className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-600">
                  {pendingDeleteProforma.clienteNombre
                    ? `Cliente: ${pendingDeleteProforma.clienteNombre}`
                    : 'Sin cliente'}
                  {pendingDeleteProforma.asesorNombre
                    ? ` · Asesor: ${pendingDeleteProforma.asesorNombre}`
                    : ''}
                </p>
              )}
              <p className="text-[11px] text-slate-500">
                Esta acción eliminará la proforma permanentemente y no se puede deshacer.
              </p>
            </div>

            <div className="mt-5 flex justify-end gap-2 border-t border-slate-100 pt-3">
              <button
                type="button"
                disabled={deletingProforma}
                onClick={() => setPendingDeleteProforma(null)}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={deletingProforma}
                onClick={async () => {
                  const target = pendingDeleteProforma;
                  if (!target) return;
                  setDeletingProforma(true);
                  try {
                    await onDeleteProforma(target.id);
                    setPendingDeleteProforma(null);
                  } finally {
                    setDeletingProforma(false);
                  }
                }}
                className="rounded-lg bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
              >
                {deletingProforma ? 'Eliminando...' : 'Aceptar'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
