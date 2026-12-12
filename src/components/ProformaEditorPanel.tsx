import React, { useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  FileSpreadsheet,
  Image as ImageIcon,
  Plus,
  Search,
  Trash2,
  UserCheck,
} from 'lucide-react';
import type { SavedClientRecord } from '../hooks/useProformaSync.ts';
import {
  calculateProformaTotals,
  createEmptyItem,
  formatMoney,
  type AdvisorProfile,
  type CurrencyCode,
  type MachineCatalogItem,
  type PresenceUser,
  type PrimaMode,
  type ProformaDocument,
  type ProformaItem,
  type ProformaStatus,
  type SavedAdvisor,
  type TaxCategory,
} from '../shared/proforma.ts';

interface ProformaEditorPanelProps {
  doc: ProformaDocument;
  advisor: AdvisorProfile;
  presence: PresenceUser[];
  machines: MachineCatalogItem[];
  advisors: SavedAdvisor[];
  clients?: SavedClientRecord[];
  isAdmin?: boolean;
  invoicedMachineKeys?: string[];
  registeringDraft?: boolean;
  onRegisterDraft?: () => void;
  canEditExcel?: boolean;
  canEditBranding?: boolean;
  onPatch: (patch: Partial<ProformaDocument>) => void;
  onAddItem: (item: ProformaItem) => void;
  onUpdateItem: (itemId: string, patch: Partial<ProformaItem>) => void;
  onDeleteItem: (itemId: string) => void;
  onFocusField: (field: string | null) => void;
  onOpenAdvisorModal: () => void;
  onOpenSettings: (tab: 'advisor' | 'branding' | 'excel' | 'clients') => void;
  onSaveClient?: (input: { nombre: string; rtn: string; direccion: string }) => Promise<{ ok: boolean; error?: string }>;
}

export function ProformaEditorPanel({
  doc,
  advisor,
  presence,
  machines,
  advisors,
  clients = [],
  isAdmin = false,
  invoicedMachineKeys = [],
  registeringDraft = false,
  onRegisterDraft,
  canEditExcel = true,
  canEditBranding = true,
  onPatch,
  onAddItem,
  onUpdateItem,
  onDeleteItem,
  onFocusField,
  onOpenAdvisorModal,
  onOpenSettings,
  onSaveClient,
}: ProformaEditorPanelProps) {
  const [expandedSpecs, setExpandedSpecs] = useState<Record<string, boolean>>({});
  const [showCompanyConfig, setShowCompanyConfig] = useState(false);
  const [machineFilters, setMachineFilters] = useState<Record<string, string>>({});
  const [openMachineDropdown, setOpenMachineDropdown] = useState<string | null>(null);
  const [clientDropdownOpen, setClientDropdownOpen] = useState(false);
  const [savingClient, setSavingClient] = useState(false);
  const [clientSaveFeedback, setClientSaveFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const totals = useMemo(() => calculateProformaTotals(doc), [doc]);

  const invoicedSet = useMemo(() => new Set(invoicedMachineKeys), [invoicedMachineKeys]);
  const isMachineInvoiced = (m: MachineCatalogItem): boolean => {
    const statusLower = (m.estadoEquipo || '').trim().toLowerCase();
    if (
      statusLower === 'facturado' ||
      statusLower === 'facturada' ||
      statusLower === 'vendido' ||
      statusLower === 'vendida'
    ) {
      return true;
    }
    const s = (m.serie || '').trim().toLowerCase();
    const ch = (m.chassis || '').trim().toLowerCase();
    if (s && invoicedSet.has(`serie:${s}`)) return true;
    if (ch && invoicedSet.has(`chassis:${ch}`)) return true;
    return false;
  };

  // Lista unificada de asesores (incluyendo al usuario actual si aún no figura)
  const availableAdvisors = useMemo(() => {
    const map = new Map<string, SavedAdvisor>();
    for (const a of advisors) {
      map.set(a.id, a);
    }
    if (advisor.nombre.trim()) {
      const selfId = advisor.savedAdvisorId || 'current-advisor';
      if (!map.has(selfId)) {
        map.set(selfId, {
          id: selfId,
          nombre: advisor.nombre,
          cargo: advisor.cargo || 'Asesor Comercial',
          correo: advisor.correo,
          telefono: advisor.telefono,
          firmaDataUrl: advisor.firmaDataUrl,
          color: advisor.color,
          updatedAt: new Date().toISOString(),
        });
      }
    }
    return Array.from(map.values());
  }, [advisors, advisor]);

  const selectedAdvisorId = useMemo(() => {
    const byName = availableAdvisors.find(
      (a) =>
        a.nombre.trim().toLowerCase() ===
        (doc.asesorNombre || '').trim().toLowerCase()
    );
    return byName?.id || '';
  }, [availableAdvisors, doc.asesorNombre]);

  const matchedClients = useMemo(() => {
    const q = (doc.clienteNombre || '').trim().toLowerCase();
    const qRtn = (doc.clienteRtn || '').trim().toLowerCase();
    if (!q && !qRtn) return clients.slice(0, 25);
    return clients
      .filter(
        (c) =>
          (q && c.nombre.toLowerCase().includes(q)) ||
          (q && c.rtn.toLowerCase().includes(q)) ||
          (qRtn && c.rtn.toLowerCase().includes(qRtn))
      )
      .slice(0, 25);
  }, [clients, doc.clienteNombre, doc.clienteRtn]);

  const remoteEditors = (fieldName: string) =>
    presence.filter(
      (u) => u.sessionId !== advisor.sessionId && u.editingField === fieldName
    );

  const handleSelectAdvisorById = (id: string) => {
    const chosen = availableAdvisors.find((a) => a.id === id);
    if (!chosen) return;
    const isGerencia = (chosen.cargo || '').trim().toLowerCase() === 'gerencia';
    onPatch({
      asesorNombre: chosen.nombre,
      asesorCargo: chosen.cargo || 'Asesor Comercial',
      asesorCorreo: chosen.correo,
      asesorTelefono: chosen.telefono,
      asesorFirmaDataUrl: isGerencia ? '' : chosen.firmaDataUrl,
    });
  };

  const handleAssignSelfAsAdvisor = () => {
    if (!advisor.nombre.trim()) {
      onOpenAdvisorModal();
      return;
    }
    const isGerencia = (advisor.cargo || '').trim().toLowerCase() === 'gerencia';
    onPatch({
      asesorNombre: advisor.nombre,
      asesorCargo: advisor.cargo || 'Asesor Comercial',
      asesorCorreo: advisor.correo,
      asesorTelefono: advisor.telefono,
      asesorFirmaDataUrl: isGerencia ? '' : advisor.firmaDataUrl,
    });
  };

  const handleSelectClient = (client: SavedClientRecord) => {
    onPatch({
      clienteNombre: client.nombre,
      clienteRtn: client.rtn,
      clienteDireccion: client.direccion,
    });
    setClientDropdownOpen(false);
  };

  const toggleSpec = (itemId: string) => {
    setExpandedSpecs((prev) => ({ ...prev, [itemId]: !prev[itemId] }));
  };

  const applyMachineToItem = (item: ProformaItem, machine: MachineCatalogItem) => {
    const autoDesc =
      machine.descripcion?.trim() ||
      [machine.equipo, machine.marca, machine.modelo].filter(Boolean).join(' ');

    onUpdateItem(item.id, {
      descripcion: autoDesc || item.descripcion,
      equipo: machine.equipo,
      modelo: machine.modelo,
      anio: machine.anio,
      marca: machine.marca,
      estadoEquipo: machine.estadoEquipo,
      serie: machine.serie,
      motor: machine.motor,
      chassis: machine.chassis,
      color: machine.color,
      ...(machine.precioUnitario && machine.precioUnitario > 0
        ? { precioUnitario: machine.precioUnitario }
        : {}),
    });
    setExpandedSpecs((prev) => ({ ...prev, [item.id]: true }));
    setOpenMachineDropdown(null);
    setMachineFilters((prev) => ({ ...prev, [item.id]: '' }));
  };

  const fieldRing = (field: string) => {
    const editors = remoteEditors(field);
    if (editors.length > 0) {
      return 'ring-2 ring-blue-500/40 border-blue-500';
    }
    return 'border-slate-300 focus:border-red-600 focus:ring-2 focus:ring-red-600/15';
  };

  const renderFieldPresence = (field: string) => {
    const editors = remoteEditors(field);
    if (editors.length === 0) return null;
    return (
      <span className="ml-2 text-[10px] font-medium text-blue-600">
        {editors.map((e) => e.nombre).join(', ')} editando
      </span>
    );
  };

  return (
    <div className="flex flex-col gap-4">
      {doc.id === '__draft__' && onRegisterDraft && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3">
          <div>
            <p className="text-xs font-bold text-amber-950">
              Borrador sin registrar en base de datos (Correlativo estimado: {doc.correlativo})
            </p>
            <p className="text-[11px] text-amber-800">
              Completa los datos y haz clic en <strong>Registrar Proforma</strong> para guardarla y asignar el correlativo oficial. Si otro usuario crea una antes, el contador avanzará automáticamente.
            </p>
          </div>
          <button
            type="button"
            onClick={onRegisterDraft}
            disabled={registeringDraft}
            className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-red-700 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <UserCheck className="h-3.5 w-3.5" />
            <span>{registeringDraft ? 'Registrando...' : 'Registrar Proforma'}</span>
          </button>
        </div>
      )}
      {/* Sección 1: Correlativo, Fecha, Estado, Asesor / Gerencia y Firma Aceptada */}
      <section className="rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex items-center justify-between border-b border-slate-100 pb-2.5">
          <div>
            <h2 className="text-sm font-bold text-slate-900">
              Datos del Documento y Firmas
            </h2>
            <p className="text-[11px] text-slate-500">
              Correlativo fijo #{doc.numeroSecuencia} asignado por el contador del sistema
            </p>
          </div>
          <span className="font-mono text-xs font-bold text-slate-900">
            {doc.correlativo}
          </span>
        </div>

        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-[11px] font-semibold text-slate-700">
              Fecha (DD/MM/AAAA)
              {renderFieldPresence('fecha')}
            </label>
            <input
              type="text"
              value={doc.fecha}
              onFocus={() => onFocusField('fecha')}
              onBlur={() => onFocusField(null)}
              onChange={(e) => onPatch({ fecha: e.target.value })}
              className={`w-full rounded-lg border px-2.5 py-1.5 font-mono text-xs text-slate-900 outline-none ${fieldRing(
                'fecha'
              )}`}
            />
          </div>

          <div>
            <label className="mb-1 block text-[11px] font-semibold text-slate-700">
              Estado
            </label>
            <select
              value={doc.estado}
              onChange={(e) => onPatch({ estado: e.target.value as ProformaStatus })}
              className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900 outline-none focus:border-red-600"
            >
              <option value="borrador">Borrador</option>
              <option value="emitida">Emitida</option>
              <option value="aceptada">Aceptada</option>
              <option value="anulada">Anulada</option>
            </select>
          </div>

          <div>
            <label className="mb-1 block text-[11px] font-semibold text-slate-700">
              {isAdmin ? 'Asesor asignado (seleccionar)' : 'Asesor asignado'}
              {renderFieldPresence('asesorNombre')}
            </label>
            {isAdmin ? (
              <select
                value={selectedAdvisorId}
                onChange={(e) => handleSelectAdvisorById(e.target.value)}
                className={`w-full rounded-lg border bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900 outline-none ${fieldRing(
                  'asesorNombre'
                )}`}
              >
                {!selectedAdvisorId && doc.asesorNombre && (
                  <option value="">{doc.asesorNombre}</option>
                )}
                {availableAdvisors.length === 0 && !doc.asesorNombre && (
                  <option value="">Sin asesores registrados</option>
                )}
                {availableAdvisors.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.nombre} ({a.cargo})
                  </option>
                ))}
              </select>
            ) : (
              <input
                type="text"
                readOnly
                value={doc.asesorNombre || advisor.nombre}
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-800 outline-none"
              />
            )}
          </div>

          <div>
            <div className="mb-1 flex items-center justify-between">
              <label className="text-[11px] font-semibold text-slate-700">
                Firma izquierda
              </label>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    let restoredFirma = doc.asesorFirmaDataUrl;
                    if (!restoredFirma) {
                      const matched =
                        availableAdvisors.find(
                          (a) =>
                            a.nombre.trim().toLowerCase() ===
                            (doc.asesorNombre || '').trim().toLowerCase()
                        ) ||
                        (advisor.nombre.trim().toLowerCase() ===
                        (doc.asesorNombre || '').trim().toLowerCase()
                          ? advisor
                          : undefined);
                      restoredFirma = matched?.firmaDataUrl || '';
                    }
                    onPatch({
                      asesorCargo: 'Asesor Comercial',
                      asesorFirmaDataUrl: restoredFirma,
                    });
                  }}
                  className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                    doc.asesorCargo === 'Asesor Comercial'
                      ? 'bg-slate-900 text-white'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  Asesor Comercial
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onPatch({
                      asesorCargo: 'Gerencia',
                      asesorFirmaDataUrl: '',
                    })
                  }
                  className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                    doc.asesorCargo === 'Gerencia'
                      ? 'bg-slate-900 text-white'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  Gerencia
                </button>
              </div>
            </div>
            <input
              type="text"
              value={doc.asesorCargo}
              onChange={(e) => {
                const nextCargo = e.target.value;
                if (nextCargo.trim().toLowerCase() === 'gerencia') {
                  onPatch({ asesorCargo: nextCargo, asesorFirmaDataUrl: '' });
                } else {
                  onPatch({ asesorCargo: nextCargo });
                }
              }}
              placeholder="Asesor Comercial o Gerencia"
              className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900 outline-none focus:border-red-600"
            />
          </div>

          <div>
            <label className="mb-1 block text-[11px] font-semibold text-slate-700">
              Correo del asesor
            </label>
            <input
              type="email"
              value={doc.asesorCorreo}
              onChange={(e) => onPatch({ asesorCorreo: e.target.value })}
              placeholder="correo@empresa.com"
              className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900 outline-none focus:border-red-600"
            />
          </div>

          <div>
            <label className="mb-1 block text-[11px] font-semibold text-slate-700">
              Teléfono del asesor
            </label>
            <input
              type="text"
              value={doc.asesorTelefono}
              onChange={(e) => onPatch({ asesorTelefono: e.target.value })}
              placeholder="+504 0000-0000"
              className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono text-xs text-slate-900 outline-none focus:border-red-600"
            />
          </div>

          <div className="sm:col-span-2">
            <label className="mb-1 block text-[11px] font-semibold text-slate-700">
              Nombre / Empresa en firma Aceptada (opcional)
              {renderFieldPresence('aceptadaPor')}
            </label>
            <input
              type="text"
              value={doc.aceptadaPor}
              onFocus={() => onFocusField('aceptadaPor')}
              onBlur={() => onFocusField(null)}
              onChange={(e) => onPatch({ aceptadaPor: e.target.value })}
              placeholder="Dejar en blanco si no desea mostrar texto adicional"
              className={`w-full rounded-lg border px-2.5 py-1.5 text-xs text-slate-900 outline-none ${fieldRing(
                'aceptadaPor'
              )}`}
            />
          </div>
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
          <label className="flex items-center gap-2 text-xs text-slate-700">
            <input
              type="checkbox"
              checked={doc.mostrarSelloEmpresa}
              onChange={(e) => onPatch({ mostrarSelloEmpresa: e.target.checked })}
              className="h-3.5 w-3.5 rounded border-slate-300 text-red-600 focus:ring-red-600"
            />
            <span>Mostrar sello de empresa en firma</span>
          </label>

          <button
            type="button"
            onClick={handleAssignSelfAsAdvisor}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
          >
            <UserCheck className="h-3.5 w-3.5 text-red-600" />
            <span>Usar mis datos y firma ({advisor.nombre || 'Asesor'})</span>
          </button>
        </div>
      </section>

      {/* Sección 2: Cliente (búsqueda y guardado manual sin duplicados) y Exoneraciones */}
      <section className="rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2">
          <div>
            <h2 className="text-sm font-bold text-slate-900">
              Datos del Cliente y Exoneraciones
            </h2>
            <p className="text-[11px] text-slate-500">
              Si no presionas "Guardar cliente", los datos solo quedan en esta proforma.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onOpenSettings('clients')}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
            >
              <span>Clientes ({clients.length})</span>
            </button>
            {onSaveClient && (
              <button
                type="button"
                disabled={savingClient || !doc.clienteNombre.trim()}
                onClick={async () => {
                  setSavingClient(true);
                  setClientSaveFeedback(null);
                  try {
                    const res = await onSaveClient({
                      nombre: doc.clienteNombre,
                      rtn: doc.clienteRtn,
                      direccion: doc.clienteDireccion,
                    });
                    if (res.ok) {
                      setClientSaveFeedback({
                        type: 'ok',
                        text: 'Cliente guardado en la base de datos.',
                      });
                    } else {
                      setClientSaveFeedback({
                        type: 'err',
                        text: res.error || 'No se pudo guardar el cliente.',
                      });
                    }
                  } finally {
                    setSavingClient(false);
                    window.setTimeout(() => setClientSaveFeedback(null), 2600);
                  }
                }}
                className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-slate-800 disabled:opacity-40"
              >
                <UserCheck className="h-3 w-3" />
                <span>{savingClient ? 'Guardando...' : 'Guardar cliente'}</span>
              </button>
            )}
          </div>
        </div>

        {clientSaveFeedback && (
          <div
            className={`mt-2.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium ${
              clientSaveFeedback.type === 'ok'
                ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                : 'border-red-200 bg-red-50 text-red-700'
            }`}
          >
            {clientSaveFeedback.text}
          </div>
        )}

        <div className="mt-3 space-y-3">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div className="relative sm:col-span-2">
              <label className="mb-1 block text-[11px] font-semibold text-slate-700">
                Nombre del Cliente (buscar guardado o escribir nuevo)
                {renderFieldPresence('clienteNombre')}
              </label>
              <input
                type="text"
                value={doc.clienteNombre}
                onFocus={() => {
                  onFocusField('clienteNombre');
                  setClientDropdownOpen(true);
                }}
                onBlur={() => {
                  onFocusField(null);
                  window.setTimeout(() => setClientDropdownOpen(false), 180);
                }}
                onChange={(e) => {
                  onPatch({ clienteNombre: e.target.value });
                  setClientDropdownOpen(true);
                }}
                placeholder="Escribe para buscar cliente o registrar uno nuevo..."
                className={`w-full rounded-lg border px-2.5 py-1.5 text-xs text-slate-900 outline-none ${fieldRing(
                  'clienteNombre'
                )}`}
              />

              {clientDropdownOpen && matchedClients.length > 0 && (
                <div className="absolute right-0 left-0 z-30 mt-1 max-h-48 overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-lg">
                  <div className="border-b border-slate-100 bg-slate-50 px-2.5 py-1 text-[10px] font-semibold text-slate-500">
                    Clientes registrados (clic para autocompletar)
                  </div>
                  {matchedClients.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        handleSelectClient(c);
                      }}
                      className="flex w-full flex-col border-b border-slate-100 px-3 py-1.5 text-left text-xs hover:bg-red-50/70"
                    >
                      <span className="font-semibold text-slate-900">{c.nombre}</span>
                      <span className="font-mono text-[10px] text-slate-500">
                        {c.rtn ? `RTN: ${c.rtn}` : 'Sin RTN'}
                        {c.direccion ? ` · ${c.direccion}` : ''}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-semibold text-slate-700">
                RTN
                {renderFieldPresence('clienteRtn')}
              </label>
              <input
                type="text"
                value={doc.clienteRtn}
                onFocus={() => onFocusField('clienteRtn')}
                onBlur={() => {
                  onFocusField(null);
                  const cleanRtn = doc.clienteRtn.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
                  if (cleanRtn.length >= 6) {
                    const match = clients.find((c) => c.rtnNormalized === cleanRtn);
                    if (match) {
                      onPatch({
                        clienteNombre: doc.clienteNombre.trim() || match.nombre,
                        clienteRtn: match.rtn,
                        clienteDireccion: doc.clienteDireccion.trim() || match.direccion,
                      });
                    }
                  }
                }}
                onChange={(e) => onPatch({ clienteRtn: e.target.value })}
                placeholder="00000000000000"
                className={`w-full rounded-lg border px-2.5 py-1.5 font-mono text-xs text-slate-900 outline-none ${fieldRing(
                  'clienteRtn'
                )}`}
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-[11px] font-semibold text-slate-700">
              Dirección
              {renderFieldPresence('clienteDireccion')}
            </label>
            <input
              type="text"
              value={doc.clienteDireccion}
              onFocus={() => onFocusField('clienteDireccion')}
              onBlur={() => onFocusField(null)}
              onChange={(e) => onPatch({ clienteDireccion: e.target.value })}
              placeholder="Ciudad, departamento o dirección exacta"
              className={`w-full rounded-lg border px-2.5 py-1.5 text-xs text-slate-900 outline-none ${fieldRing(
                'clienteDireccion'
              )}`}
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-slate-700">
                N° Orden Compra Exenta
              </label>
              <input
                type="text"
                value={doc.ordenCompraExenta}
                onChange={(e) => onPatch({ ordenCompraExenta: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono text-xs text-slate-900 outline-none focus:border-red-600"
              />
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-semibold text-slate-700">
                N° Constancia Exonerada
              </label>
              <input
                type="text"
                value={doc.constanciaRegistroExonerada}
                onChange={(e) =>
                  onPatch({ constanciaRegistroExonerada: e.target.value })
                }
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono text-xs text-slate-900 outline-none focus:border-red-600"
              />
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-semibold text-slate-700">
                N° Registro SAG
              </label>
              <input
                type="text"
                value={doc.registroSag}
                onChange={(e) => onPatch({ registroSag: e.target.value })}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono text-xs text-slate-900 outline-none focus:border-red-600"
              />
            </div>
          </div>
        </div>
      </section>

      {/* Sección 3: Ítems, Selector Excel y Especificaciones */}
      <section className="rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
          <h2 className="text-sm font-bold text-slate-900">
            Detalle de Productos / Equipos
          </h2>
          <div className="flex items-center gap-2">
            {canEditExcel && (
              <button
                type="button"
                onClick={() => onOpenSettings('excel')}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
              >
                <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-600" />
                <span>Excel ({machines.length})</span>
              </button>
            )}
            <button
              type="button"
              onClick={() =>
                onAddItem(
                  createEmptyItem(
                    `item-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
                  )
                )
              }
              className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-slate-800"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Agregar línea</span>
            </button>
          </div>
        </div>

        <div className="mt-3 space-y-3">
          {doc.items.map((item, idx) => {
            const isSpecOpen =
              expandedSpecs[item.id] ??
              Boolean(
                item.equipo ||
                  item.modelo ||
                  item.marca ||
                  item.serie ||
                  item.motor ||
                  item.chassis ||
                  item.color
              );

            const q = (machineFilters[item.id] || '').trim().toLowerCase();
            const matchedMachines = q
              ? machines.filter((m) =>
                  `${m.modelo} ${m.serie} ${m.equipo} ${m.marca} ${m.chassis}`
                    .toLowerCase()
                    .includes(q)
                )
              : machines;

            return (
              <div
                key={item.id}
                className="rounded-lg border border-slate-200 bg-slate-50/60 p-3"
              >
                <div className="mb-2 flex items-center justify-between">
                  <span className="font-mono text-[11px] font-semibold text-slate-500">
                    Ítem #{idx + 1}
                  </span>
                  {doc.items.length > 1 && (
                    <button
                      type="button"
                      onClick={() => onDeleteItem(item.id)}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-400 hover:text-red-600"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>Quitar</span>
                    </button>
                  )}
                </div>

                <div className="relative mb-2.5">
                  <label className="mb-1 block text-[11px] font-semibold text-slate-700">
                    Seleccionar máquina por Modelo y Serie (Catálogo Excel)
                  </label>
                  {machines.length === 0 ? (
                    canEditExcel ? (
                      <button
                        type="button"
                        onClick={() => onOpenSettings('excel')}
                        className="flex w-full items-center justify-between rounded-lg border border-dashed border-slate-300 bg-white px-2.5 py-1.5 text-left text-[11px] text-slate-500 hover:border-slate-400 hover:text-slate-700"
                      >
                        <span>Sin catálogo cargado. Clic aquí para subir Excel de máquinas...</span>
                        <FileSpreadsheet className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                      </button>
                    ) : (
                      <div className="rounded-lg border border-dashed border-slate-200 bg-white px-2.5 py-1.5 text-[11px] text-slate-400">
                        Sin catálogo de máquinas disponible.
                      </div>
                    )
                  ) : (
                    <>
                      <div className="relative">
                        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                        <input
                          type="text"
                          value={machineFilters[item.id] ?? ''}
                          onFocus={() => setOpenMachineDropdown(item.id)}
                          onChange={(e) => {
                            setMachineFilters((prev) => ({
                              ...prev,
                              [item.id]: e.target.value,
                            }));
                            setOpenMachineDropdown(item.id);
                          }}
                          placeholder="Buscar por modelo o serie para autocompletar..."
                          className="w-full rounded-lg border border-slate-300 bg-white py-1.5 pr-2.5 pl-8 text-xs text-slate-900 outline-none focus:border-red-600"
                        />
                      </div>

                      {openMachineDropdown === item.id && (
                        <div className="absolute right-0 left-0 z-30 mt-1 max-h-52 overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-lg">
                          <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50 px-2.5 py-1 text-[10px] font-semibold text-slate-500">
                            <span>
                              {matchedMachines.length} máquinas disponibles (clic para llenar)
                            </span>
                            <button
                              type="button"
                              onClick={() => setOpenMachineDropdown(null)}
                              className="text-slate-600 hover:text-slate-900"
                            >
                              Cerrar
                            </button>
                          </div>
                          {matchedMachines.length === 0 ? (
                            <div className="px-3 py-3 text-center text-[11px] text-slate-500">
                              No hay coincidencias con "{machineFilters[item.id]}"
                            </div>
                          ) : (
                            matchedMachines.slice(0, 40).map((m) => {
                              const invoiced = isMachineInvoiced(m);
                              return (
                                <button
                                  key={m.id}
                                  type="button"
                                  disabled={invoiced}
                                  onClick={() => {
                                    if (!invoiced) applyMachineToItem(item, m);
                                  }}
                                  className={`flex w-full items-start justify-between gap-2 border-b border-slate-100 px-3 py-2 text-left text-[11px] ${
                                    invoiced
                                      ? 'cursor-not-allowed bg-slate-100/80 opacity-60'
                                      : 'hover:bg-red-50/60'
                                  }`}
                                >
                                  <div>
                                    <div className="flex flex-wrap items-center gap-2 font-semibold text-slate-900">
                                      <span className="font-mono">{m.modelo || 'Sin modelo'}</span>
                                      {m.serie && (
                                        <span className="font-mono text-red-700">
                                          Serie: {m.serie}
                                        </span>
                                      )}
                                      {invoiced && (
                                        <span className="rounded bg-red-100 px-1.5 py-0.5 text-[9px] font-bold uppercase text-red-700">
                                          Facturada · No disponible
                                        </span>
                                      )}
                                    </div>
                                    <div className="text-[10px] text-slate-500">
                                      {[m.equipo, m.marca, m.anio, m.color]
                                        .filter(Boolean)
                                        .join(' · ')}
                                    </div>
                                  </div>
                                  {m.precioUnitario ? (
                                    <span className="font-mono text-[10px] font-semibold text-slate-700">
                                      {formatMoney(m.precioUnitario, doc.moneda)}
                                    </span>
                                  ) : null}
                                </button>
                              );
                            })
                          )}
                        </div>
                      )}
                    </>
                  )}
                </div>

                <div className="grid grid-cols-12 gap-2">
                  <div className="col-span-12 sm:col-span-3">
                    <label className="mb-1 block text-[11px] font-semibold text-slate-700">
                      Cantidad
                    </label>
                    <input
                      type="number"
                      min={0}
                      step="any"
                      value={item.cantidad}
                      onChange={(e) =>
                        onUpdateItem(item.id, {
                          cantidad: Math.max(0, Number(e.target.value)),
                        })
                      }
                      className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 font-mono text-xs text-slate-900 outline-none focus:border-red-600"
                    />
                  </div>

                  <div className="col-span-12 sm:col-span-9">
                    <label className="mb-1 block text-[11px] font-semibold text-slate-700">
                      Descripción principal
                    </label>
                    <textarea
                      rows={2}
                      value={item.descripcion}
                      onChange={(e) =>
                        onUpdateItem(item.id, { descripcion: e.target.value })
                      }
                      placeholder="Nombre del equipo, vehículo o servicio (permite varias líneas)"
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 outline-none focus:border-red-600"
                    />
                  </div>

                  <div className="col-span-12 sm:col-span-6">
                    <label className="mb-1 block text-[11px] font-semibold text-slate-700">
                      Precio Unitario ({doc.moneda})
                    </label>
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      value={item.precioUnitario || ''}
                      placeholder="0.00"
                      onChange={(e) =>
                        onUpdateItem(item.id, {
                          precioUnitario: Math.max(0, Number(e.target.value) || 0),
                        })
                      }
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 outline-none focus:border-red-600"
                    />
                  </div>

                  <div className="col-span-12 sm:col-span-6">
                    <label className="mb-1 block text-[11px] font-semibold text-slate-700">
                      Impuesto (ISV)
                    </label>
                    <select
                      value={item.aplicaIsv}
                      onChange={(e) =>
                        onUpdateItem(item.id, {
                          aplicaIsv: e.target.value as TaxCategory,
                        })
                      }
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 outline-none focus:border-red-600"
                    >
                      <option value="15">Gravado ISV 15%</option>
                      <option value="18">Gravado ISV 18%</option>
                      <option value="exento">Exento</option>
                      <option value="exonerado">Exonerado</option>
                    </select>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => toggleSpec(item.id)}
                  className="mt-2.5 inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600 hover:text-slate-900"
                >
                  {isSpecOpen ? (
                    <ChevronDown className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5" />
                  )}
                  <span>
                    Especificaciones técnicas (Equipo, Modelo, Año, Serie, Motor, Chassis,
                    Color)
                  </span>
                </button>

                {isSpecOpen && (
                  <div className="mt-2.5 grid grid-cols-1 gap-2 border-t border-slate-200 pt-2.5 sm:grid-cols-2">
                    <input
                      type="text"
                      value={item.equipo}
                      onChange={(e) => onUpdateItem(item.id, { equipo: e.target.value })}
                      placeholder="Equipo (ej. Volqueta)"
                      className="rounded-md border border-slate-300 bg-white px-2 py-1 text-xs outline-none focus:border-red-600"
                    />
                    <input
                      type="text"
                      value={item.modelo}
                      onChange={(e) => onUpdateItem(item.id, { modelo: e.target.value })}
                      placeholder="Modelo"
                      className="rounded-md border border-slate-300 bg-white px-2 py-1 text-xs outline-none focus:border-red-600"
                    />
                    <input
                      type="text"
                      value={item.anio}
                      onChange={(e) => onUpdateItem(item.id, { anio: e.target.value })}
                      placeholder="Año"
                      className="rounded-md border border-slate-300 bg-white px-2 py-1 font-mono text-xs outline-none focus:border-red-600"
                    />
                    <input
                      type="text"
                      value={item.marca}
                      onChange={(e) => onUpdateItem(item.id, { marca: e.target.value })}
                      placeholder="Marca"
                      className="rounded-md border border-slate-300 bg-white px-2 py-1 text-xs outline-none focus:border-red-600"
                    />
                    <input
                      type="text"
                      value={item.estadoEquipo}
                      onChange={(e) =>
                        onUpdateItem(item.id, { estadoEquipo: e.target.value })
                      }
                      placeholder="Estado (ej. Nuevo)"
                      className="rounded-md border border-slate-300 bg-white px-2 py-1 text-xs outline-none focus:border-red-600"
                    />
                    <input
                      type="text"
                      value={item.color}
                      onChange={(e) => onUpdateItem(item.id, { color: e.target.value })}
                      placeholder="Color (ej. Blanco y gris)"
                      className="rounded-md border border-slate-300 bg-white px-2 py-1 text-xs outline-none focus:border-red-600"
                    />
                    <input
                      type="text"
                      value={item.serie}
                      onChange={(e) => onUpdateItem(item.id, { serie: e.target.value })}
                      placeholder="Serie"
                      className="sm:col-span-2 rounded-md border border-slate-300 bg-white px-2 py-1 font-mono text-xs outline-none focus:border-red-600"
                    />
                    <input
                      type="text"
                      value={item.motor}
                      onChange={(e) => onUpdateItem(item.id, { motor: e.target.value })}
                      placeholder="Motor"
                      className="rounded-md border border-slate-300 bg-white px-2 py-1 font-mono text-xs outline-none focus:border-red-600"
                    />
                    <input
                      type="text"
                      value={item.chassis}
                      onChange={(e) => onUpdateItem(item.id, { chassis: e.target.value })}
                      placeholder="Chassis"
                      className="rounded-md border border-slate-300 bg-white px-2 py-1 font-mono text-xs outline-none focus:border-red-600"
                    />
                    <input
                      type="text"
                      value={item.subtituloSeparador}
                      onChange={(e) =>
                        onUpdateItem(item.id, { subtituloSeparador: e.target.value })
                      }
                      placeholder="Separador (opcional, ej. UL)"
                      className="sm:col-span-2 rounded-md border border-slate-300 bg-white px-2 py-1 text-xs outline-none focus:border-red-600"
                    />
                    <textarea
                      rows={2}
                      value={item.especificacionesExtra}
                      onChange={(e) =>
                        onUpdateItem(item.id, { especificacionesExtra: e.target.value })
                      }
                      placeholder="Líneas adicionales de especificación..."
                      className="sm:col-span-2 rounded-md border border-slate-300 bg-white px-2 py-1 text-xs outline-none focus:border-red-600"
                    />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* Sección 4: Moneda, Prima (Manual o %) y Observaciones */}
      <section className="rounded-xl border border-slate-200 bg-white p-4">
        <h2 className="border-b border-slate-100 pb-2 text-sm font-bold text-slate-900">
          Condiciones Financieras y Observaciones
        </h2>

        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-[11px] font-semibold text-slate-700">
              Moneda
            </label>
            <select
              value={doc.moneda}
              onChange={(e) => onPatch({ moneda: e.target.value as CurrencyCode })}
              className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900 outline-none focus:border-red-600"
            >
              <option value="L">Lempiras (L)</option>
              <option value="$">Dólares ($)</option>
            </select>
          </div>

          <div>
            <label className="mb-1 block text-[11px] font-semibold text-slate-700">
              Tasa de Cambio
            </label>
            <input
              type="text"
              value={doc.tasaCambio}
              onChange={(e) => onPatch({ tasaCambio: e.target.value })}
              placeholder="Ej. L 25.40"
              className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono text-xs text-slate-900 outline-none focus:border-red-600"
            />
          </div>

          <div className="sm:col-span-2 rounded-lg border border-slate-200 bg-slate-50 p-2.5">
            <div className="mb-2 flex items-center justify-between gap-2">
              <label className="text-[11px] font-semibold text-slate-700">
                Prima ({doc.primaModo === 'porcentaje' ? '%' : doc.moneda})
              </label>
              <div className="flex items-center gap-1 rounded-md bg-slate-200/70 p-0.5">
                <button
                  type="button"
                  onClick={() =>
                    onPatch({
                      primaModo: 'monto' as PrimaMode,
                      prima: totals.prima,
                    })
                  }
                  className={`rounded px-2 py-0.5 text-[10px] font-semibold ${
                    doc.primaModo !== 'porcentaje'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600'
                  }`}
                >
                  Manual ({doc.moneda})
                </button>
                <button
                  type="button"
                  onClick={() => onPatch({ primaModo: 'porcentaje' as PrimaMode })}
                  className={`rounded px-2 py-0.5 text-[10px] font-semibold ${
                    doc.primaModo === 'porcentaje'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600'
                  }`}
                >
                  Porcentaje (%)
                </button>
              </div>
            </div>

            {doc.primaModo === 'porcentaje' ? (
              <div className="flex items-center gap-3">
                <div className="relative w-32">
                  <input
                    type="number"
                    min={0}
                    max={100}
                    step="0.01"
                    value={doc.primaPorcentaje || ''}
                    placeholder="0"
                    onChange={(e) =>
                      onPatch({
                        primaPorcentaje: Math.max(
                          0,
                          Math.min(100, Number(e.target.value) || 0)
                        ),
                      })
                    }
                    className="w-full rounded-lg border border-slate-300 bg-white py-1.5 pr-7 pl-2.5 font-mono text-xs text-slate-900 outline-none focus:border-red-600"
                  />
                  <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 font-mono text-xs text-slate-400">
                    %
                  </span>
                </div>
                <div className="text-xs text-slate-600">
                  Calculado:{' '}
                  <strong className="font-mono text-slate-900">
                    {formatMoney(totals.prima, doc.moneda)}
                  </strong>
                </div>
              </div>
            ) : (
              <input
                type="number"
                min={0}
                step="0.01"
                value={doc.prima || ''}
                placeholder="0.00"
                onChange={(e) =>
                  onPatch({ prima: Math.max(0, Number(e.target.value) || 0) })
                }
                className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 outline-none focus:border-red-600"
              />
            )}
          </div>

          <div className="sm:col-span-2">
            <label className="mb-1 block text-[11px] font-semibold text-slate-700">
              Observaciones
              {renderFieldPresence('observaciones')}
            </label>
            <textarea
              rows={3}
              value={doc.observaciones}
              onFocus={() => onFocusField('observaciones')}
              onBlur={() => onFocusField(null)}
              onChange={(e) => onPatch({ observaciones: e.target.value })}
              placeholder="Condiciones de entrega, validez de oferta o notas adicionales..."
              className={`w-full rounded-lg border px-2.5 py-1.5 text-xs text-slate-900 outline-none ${fieldRing(
                'observaciones'
              )}`}
            />
          </div>

          <div className="sm:col-span-2">
            <label className="mb-1 block text-[11px] font-semibold text-slate-700">
              Monto en letras (dejar vacío para cálculo automático)
            </label>
            <input
              type="text"
              value={doc.sonManual}
              onChange={(e) => onPatch({ sonManual: e.target.value })}
              placeholder="Se genera automáticamente desde el Desembolso"
              className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900 outline-none focus:border-red-600"
            />
          </div>

          <div className="sm:col-span-2 grid grid-cols-1 gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs sm:grid-cols-3">
            <div>
              <div className="text-[10px] font-semibold text-slate-500">ISV</div>
              <div className="font-mono font-semibold text-slate-800">
                {formatMoney(totals.impuestoTotal, doc.moneda) || `${doc.moneda} 0.00`}
              </div>
            </div>
            <div>
              <div className="text-[10px] font-semibold text-slate-500">Total</div>
              <div className="font-mono font-bold text-slate-900">
                {formatMoney(totals.totalFacturado, doc.moneda) || `${doc.moneda} 0.00`}
              </div>
            </div>
            <div>
              <div className="text-[10px] font-semibold text-slate-500">Desembolso</div>
              <div className="font-mono font-bold text-red-700">
                {formatMoney(totals.desembolso, doc.moneda) || `${doc.moneda} 0.00`}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Sección 5: Datos Institucionales e Imágenes (colapsable) */}
      <section className="rounded-xl border border-slate-200 bg-white p-4">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setShowCompanyConfig((v) => !v)}
            className="flex flex-1 items-center justify-between text-left text-xs font-bold text-slate-700"
          >
            <span>Datos de Cabecera y Nota Legal</span>
            {showCompanyConfig ? (
              <ChevronDown className="h-4 w-4 text-slate-400" />
            ) : (
              <ChevronRight className="h-4 w-4 text-slate-400" />
            )}
          </button>
          {canEditBranding && (
            <button
              type="button"
              onClick={() => onOpenSettings('branding')}
              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
            >
              <ImageIcon className="h-3 w-3" />
              <span>Logo / Sello / Barra</span>
            </button>
          )}
        </div>

        {showCompanyConfig && (
          <div className="mt-3 space-y-2.5 border-t border-slate-100 pt-3">
            <input
              type="text"
              value={doc.marcaComercial}
              onChange={(e) => onPatch({ marcaComercial: e.target.value })}
              placeholder="Marca comercial"
              className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs outline-none focus:border-red-600"
            />
            <input
              type="text"
              value={doc.empresaNombre}
              onChange={(e) => onPatch({ empresaNombre: e.target.value })}
              placeholder="Razón social"
              className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs outline-none focus:border-red-600"
            />
            <input
              type="text"
              value={doc.empresaRtn}
              onChange={(e) => onPatch({ empresaRtn: e.target.value })}
              placeholder="RTN de la empresa"
              className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono text-xs outline-none focus:border-red-600"
            />
            <input
              type="text"
              value={doc.empresaDireccion}
              onChange={(e) => onPatch({ empresaDireccion: e.target.value })}
              placeholder="Dirección de la empresa"
              className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs outline-none focus:border-red-600"
            />
            <input
              type="text"
              value={doc.empresaWeb}
              onChange={(e) => onPatch({ empresaWeb: e.target.value })}
              placeholder="Sitio web"
              className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono text-xs outline-none focus:border-red-600"
            />
            <input
              type="text"
              value={doc.notaPie}
              onChange={(e) => onPatch({ notaPie: e.target.value })}
              placeholder="Nota legal al pie"
              className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-xs outline-none focus:border-red-600"
            />
          </div>
        )}
      </section>

      {doc.id === '__draft__' && onRegisterDraft && (
        <div className="flex items-center justify-end gap-3 rounded-xl border border-slate-200 bg-white p-4">
          <span className="text-xs text-slate-500">
            Al registrar, se asignará el correlativo disponible en el contador del sistema.
          </span>
          <button
            type="button"
            onClick={onRegisterDraft}
            disabled={registeringDraft}
            className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-5 py-2.5 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
          >
            <UserCheck className="h-4 w-4" />
            <span>{registeringDraft ? 'Registrando...' : 'Registrar Proforma'}</span>
          </button>
        </div>
      )}
    </div>
  );
}
