import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  FileSpreadsheet,
  Image as ImageIcon,
  MapPin,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import type { SavedClientRecord } from '../hooks/useProformaSync.ts';
import {
  calculateProformaTotals,
  createEmptyItem,
  findItemSoldConflict,
  formatMoney,
  isCatalogMachineManualOrStatusSold,
  parseExchangeRate,
  round2,
  type ActiveMachineQuote,
  type AdvisorProfile,
  type CurrencyCode,
  type InvoicedMachineEntry,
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
  invoicedEntries?: InvoicedMachineEntry[];
  activeMachineQuotes?: ActiveMachineQuote[];
  registeringDraft?: boolean;
  onRegisterDraft?: () => void;
  hasUnsavedChanges?: boolean;
  updatingProforma?: boolean;
  onUpdateProforma?: () => void;
  onDiscardChanges?: () => void;
  lastExchangeRate?: string;
  onSaveLastExchangeRate?: (rate: string) => void;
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
  invoicedEntries = [],
  activeMachineQuotes = [],
  registeringDraft = false,
  onRegisterDraft,
  hasUnsavedChanges = false,
  updatingProforma = false,
  onUpdateProforma,
  onDiscardChanges,
  lastExchangeRate = '',
  onSaveLastExchangeRate,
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
  const [usdDrafts, setUsdDrafts] = useState<Record<string, string>>({});
  const [lempirasDrafts, setLempirasDrafts] = useState<Record<string, string>>({});
  const [pendingRatePrompt, setPendingRatePrompt] = useState<{
    itemId: string;
    sourceCurrency: CurrencyCode;
    amount: number;
    rateInput: string;
  } | null>(null);

  const [pendingQuoteConfirm, setPendingQuoteConfirm] = useState<{
    item: ProformaItem;
    machine: MachineCatalogItem;
    matches: ActiveMachineQuote[];
    isSwap?: boolean;
  } | null>(null);
  const [swapModalItemId, setSwapModalItemId] = useState<string | null>(null);
  const [swapSearch, setSwapSearch] = useState('');
  const [recalcOffer, setRecalcOffer] = useState<{
    reason: 'currency' | 'rate';
    targetCurrency: CurrencyCode;
    targetRate: number;
  } | null>(null);

  const totals = useMemo(() => calculateProformaTotals(doc), [doc]);
  const exchangeRate = useMemo(() => parseExchangeRate(doc.tasaCambio), [doc.tasaCambio]);

  const effectiveInvoicedEntries = useMemo<InvoicedMachineEntry[]>(() => {
    if (invoicedEntries.length > 0) return invoicedEntries;
    return invoicedMachineKeys.map((key) => ({
      key,
      proformaId: '__external__',
      correlativo: 'Aceptada',
      asesorNombre: '',
    }));
  }, [invoicedEntries, invoicedMachineKeys]);

  const itemConflicts = useMemo(() => {
    const map = new Map<string, { isSold: boolean; reason: string }>();
    for (const item of doc.items) {
      map.set(
        item.id,
        findItemSoldConflict(doc, item, machines, effectiveInvoicedEntries)
      );
    }
    return map;
  }, [doc, machines, effectiveInvoicedEntries]);

  const hasAnySoldConflict = useMemo(
    () => Array.from(itemConflicts.values()).some((c) => c.isSold),
    [itemConflicts]
  );

  const getCatalogMachineSoldInfo = (
    m: MachineCatalogItem
  ): { isSold: boolean; label: string } => {
    if (m.vendidaManual) {
      return { isSold: true, label: 'Vendida manual · No disponible' };
    }
    if (isCatalogMachineManualOrStatusSold(m)) {
      return { isSold: true, label: `${m.estadoEquipo || 'Vendida'} · No disponible` };
    }
    const s = (m.serie || '').trim().toLowerCase();
    const ch = (m.chassis || '').trim().toLowerCase();
    const inv = effectiveInvoicedEntries.find(
      (e) =>
        ((s && e.key === `serie:${s}`) || (ch && e.key === `chassis:${ch}`)) &&
        e.proformaId !== doc.id
    );
    if (inv) {
      return {
        isSold: true,
        label: `Vendida (${inv.correlativo}) · No disponible`,
      };
    }
    return { isSold: false, label: '' };
  };

  const findOpenQuotesForMachine = (machine: MachineCatalogItem): ActiveMachineQuote[] => {
    const ms = (machine.serie || '').trim().toLowerCase();
    const mc = (machine.chassis || '').trim().toLowerCase();
    if (!ms && !mc) return [];

    return activeMachineQuotes.filter((q) => {
      if (q.proformaId === doc.id || q.correlativo === doc.correlativo) return false;
      if (q.estado !== 'borrador' && q.estado !== 'emitida') return false;
      return q.items.some((qi) => {
        const qs = (qi.serie || '').trim().toLowerCase();
        const qc = (qi.chassis || '').trim().toLowerCase();
        return Boolean((ms && qs === ms) || (mc && qc === mc));
      });
    });
  };

  const findCatalogMatchForItem = (item: ProformaItem): MachineCatalogItem | undefined => {
    const itemSerie = (item.serie || '').trim().toLowerCase();
    const itemChassis = (item.chassis || '').trim().toLowerCase();
    return machines.find((m) => {
      if (item.catalogMachineId && m.id === item.catalogMachineId) return true;
      const ms = (m.serie || '').trim().toLowerCase();
      const mc = (m.chassis || '').trim().toLowerCase();
      return Boolean((itemSerie && ms === itemSerie) || (itemChassis && mc === itemChassis));
    });
  };

  const resolveItemListUsd = (item: ProformaItem): number => {
    if (item.precioListaUsd && item.precioListaUsd > 0) {
      return item.precioListaUsd;
    }
    const matched = findCatalogMatchForItem(item);
    return matched?.precioUnitario && matched.precioUnitario > 0
      ? matched.precioUnitario
      : 0;
  };

  const computeSuggestedPrice = (
    listUsd: number,
    moneda: CurrencyCode,
    rate: number
  ): number | null => {
    if (!listUsd || listUsd <= 0) return null;
    if (moneda === '$') return round2(listUsd);
    if (moneda === 'L' && rate > 0) return round2(listUsd * rate);
    return null;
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

  const applyMachineToItem = (
    item: ProformaItem,
    machine: MachineCatalogItem,
    isSwap = false
  ) => {
    const autoDesc =
      machine.descripcion?.trim() ||
      [machine.equipo, machine.marca, machine.modelo].filter(Boolean).join(' ');

    const currentRate = parseExchangeRate(doc.tasaCambio);
    const fallbackRate = parseExchangeRate(lastExchangeRate);
    const effectiveRateStr =
      currentRate > 0 ? doc.tasaCambio : fallbackRate > 0 ? lastExchangeRate : '';
    const effectiveRate = parseExchangeRate(effectiveRateStr);

    if (currentRate <= 0 && fallbackRate > 0 && effectiveRateStr) {
      onPatch({ tasaCambio: effectiveRateStr });
    }

    const listUsd = Number(machine.precioUnitario) || 0;
    const suggested = computeSuggestedPrice(listUsd, doc.moneda, effectiveRate);
    const sameModelSwap =
      isSwap &&
      item.modelo.trim().toLowerCase() === (machine.modelo || '').trim().toLowerCase() &&
      Number(item.precioUnitario) > 0;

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
      catalogMachineId: machine.id,
      ...(listUsd > 0 ? { precioListaUsd: listUsd } : {}),
      ...(!sameModelSwap && suggested !== null ? { precioUnitario: suggested } : {}),
    });

    setUsdDrafts((prev) => {
      const next = { ...prev };
      delete next[item.id];
      return next;
    });
    setLempirasDrafts((prev) => {
      const next = { ...prev };
      delete next[item.id];
      return next;
    });
    setExpandedSpecs((prev) => ({ ...prev, [item.id]: true }));
    setOpenMachineDropdown(null);
    setMachineFilters((prev) => ({ ...prev, [item.id]: '' }));
    if (isSwap) {
      setSwapModalItemId(null);
      setSwapSearch('');
    }
    if (!sameModelSwap && doc.moneda === 'L' && listUsd > 0 && effectiveRate <= 0) {
      setPendingRatePrompt({
        itemId: item.id,
        sourceCurrency: '$',
        amount: listUsd,
        rateInput: lastExchangeRate || '',
      });
    }
  };

  const requestApplyMachine = (
    item: ProformaItem,
    machine: MachineCatalogItem,
    isSwap = false
  ) => {
    const matches = findOpenQuotesForMachine(machine);
    if (matches.length > 0) {
      setOpenMachineDropdown(null);
      setPendingQuoteConfirm({ item, machine, matches, isSwap });
      return;
    }
    applyMachineToItem(item, machine, isSwap);
  };

  const hasRecalculableCatalogItems = (targetCurrency: CurrencyCode, targetRate: number) =>
    doc.items.some((it) => {
      const listUsd = resolveItemListUsd(it);
      if (listUsd <= 0) return false;
      const suggested = computeSuggestedPrice(listUsd, targetCurrency, targetRate);
      return suggested !== null && Math.abs(suggested - (Number(it.precioUnitario) || 0)) > 0.01;
    });

  const handleApplyRecalculation = () => {
    if (!recalcOffer) return;
    if (recalcOffer.targetRate > 0 && doc.tasaCambio.trim()) {
      onSaveLastExchangeRate?.(doc.tasaCambio);
    }
    const nextItems = doc.items.map((it) => {
      const listUsd = resolveItemListUsd(it);
      if (listUsd <= 0) return it;
      const suggested = computeSuggestedPrice(
        listUsd,
        recalcOffer.targetCurrency,
        recalcOffer.targetRate
      );
      if (suggested === null) return it;
      return {
        ...it,
        precioListaUsd: listUsd,
        precioUnitario: suggested,
      };
    });
    setUsdDrafts({});
    setLempirasDrafts({});
    onPatch({ items: nextItems });
    setRecalcOffer(null);
  };

  const handleConfirmRatePrompt = () => {
    if (!pendingRatePrompt) return;
    const rawRateStr = pendingRatePrompt.rateInput.trim();
    const numericRate = parseExchangeRate(rawRateStr);
    if (numericRate <= 0) return;

    onPatch({ tasaCambio: rawRateStr });
    onSaveLastExchangeRate?.(rawRateStr);

    if (pendingRatePrompt.sourceCurrency === '$') {
      const nextPrice =
        doc.moneda === 'L'
          ? round2(pendingRatePrompt.amount * numericRate)
          : round2(pendingRatePrompt.amount);
      onUpdateItem(pendingRatePrompt.itemId, { precioUnitario: nextPrice });
      setUsdDrafts((prev) => ({
        ...prev,
        [pendingRatePrompt.itemId]: String(pendingRatePrompt.amount),
      }));
    } else {
      const nextPrice =
        doc.moneda === '$'
          ? round2(pendingRatePrompt.amount / numericRate)
          : round2(pendingRatePrompt.amount);
      onUpdateItem(pendingRatePrompt.itemId, { precioUnitario: nextPrice });
      setLempirasDrafts((prev) => ({
        ...prev,
        [pendingRatePrompt.itemId]: String(pendingRatePrompt.amount),
      }));
    }
    setPendingRatePrompt(null);
  };

  const swapModalItem = useMemo(
    () => (swapModalItemId ? doc.items.find((i) => i.id === swapModalItemId) || null : null),
    [doc.items, swapModalItemId]
  );

  const availableSwapMachines = useMemo(() => {
    if (!swapModalItem) return [];
    const targetModel = (swapModalItem.modelo || '').trim().toLowerCase();
    const q = swapSearch.trim().toLowerCase();
    return machines
      .filter((m) => !getCatalogMachineSoldInfo(m).isSold)
      .filter((m) =>
        !q
          ? true
          : `${m.modelo} ${m.serie} ${m.equipo} ${m.marca} ${m.chassis} ${m.ubicacion || ''}`
              .toLowerCase()
              .includes(q)
      )
      .sort((a, b) => {
        const aMatch = targetModel && a.modelo.trim().toLowerCase() === targetModel ? 1 : 0;
        const bMatch = targetModel && b.modelo.trim().toLowerCase() === targetModel ? 1 : 0;
        if (aMatch !== bMatch) return bMatch - aMatch;
        return a.modelo.localeCompare(b.modelo, 'es');
      });
  }, [swapModalItem, machines, swapSearch, effectiveInvoicedEntries, doc.id]);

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
      {hasAnySoldConflict && (
        <div className="flex flex-wrap items-start gap-3 rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-red-900 shadow-2xs">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
          <div className="min-w-0 flex-1">
            <p className="text-xs font-bold">
              Proforma bloqueada por máquina vendida en otra operación
            </p>
            <p className="mt-0.5 text-[11px] text-red-800">
              Una o más máquinas de esta proforma ya fueron vendidas. Utiliza el botón{' '}
              <strong>"Cambiar serie"</strong> en la línea marcada en rojo para asignar otra unidad disponible y volver a habilitar PDF, previsualización, registro o aceptación.
            </p>
          </div>
        </div>
      )}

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
            disabled={registeringDraft || hasAnySoldConflict}
            title={
              hasAnySoldConflict
                ? 'Cambia la serie de la máquina vendida antes de registrar'
                : undefined
            }
            className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-red-700 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <UserCheck className="h-3.5 w-3.5" />
            <span>{registeringDraft ? 'Registrando...' : 'Registrar Proforma'}</span>
          </button>
        </div>
      )}

      {doc.id !== '__draft__' && hasUnsavedChanges && onUpdateProforma && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3">
          <div className="min-w-0 flex-1">
            <p className="text-xs font-bold text-amber-950">
              Cambios pendientes sin actualizar ({doc.correlativo})
            </p>
            <p className="text-[11px] text-amber-800">
              Las modificaciones realizadas (cambio de máquina, precios o datos) no se guardarán hasta que presiones{' '}
              <strong>Actualizar Proforma</strong>.
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {onDiscardChanges && (
              <button
                type="button"
                onClick={onDiscardChanges}
                disabled={updatingProforma}
                className="rounded-lg border border-amber-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                Descartar
              </button>
            )}
            <button
              type="button"
              onClick={onUpdateProforma}
              disabled={updatingProforma || hasAnySoldConflict}
              title={
                hasAnySoldConflict
                  ? 'Cambia primero la serie de la máquina vendida antes de actualizar'
                  : undefined
              }
              className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-red-700 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${updatingProforma ? 'animate-spin' : ''}`} />
              <span>{updatingProforma ? 'Actualizando...' : 'Actualizar Proforma'}</span>
            </button>
          </div>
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
              onChange={(e) => {
                const nextStatus = e.target.value as ProformaStatus;
                if ((nextStatus === 'aceptada' || nextStatus === 'vendida') && hasAnySoldConflict) {
                  return;
                }
                onPatch({ estado: nextStatus });
              }}
              className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900 outline-none focus:border-red-600"
            >
              <option value="borrador">Borrador</option>
              <option value="emitida">Emitida</option>
              <option value="aceptada" disabled={hasAnySoldConflict}>
                {hasAnySoldConflict
                  ? 'Aceptada (bloqueada: cambia serie vendida)'
                  : 'Aceptada'}
              </option>
              <option value="vendida" disabled={hasAnySoldConflict}>
                {hasAnySoldConflict
                  ? 'Vendida (bloqueada: cambia serie vendida)'
                  : 'Vendida (bloquea máquina)'}
              </option>
              <option value="anulada">Anulada</option>
            </select>
            {(doc.estado === 'vendida' || doc.estado === 'aceptada') && (
              <p className="mt-1 text-[10px] font-semibold text-emerald-700">
                Estado activo de venta: las máquinas de esta proforma quedan bloqueadas en el inventario.
              </p>
            )}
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
            <button
              type="button"
              onClick={() => onOpenSettings('excel')}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
            >
              <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-600" />
              <span>
                {canEditExcel ? `Excel (${machines.length})` : `Inventario (${machines.length})`}
              </span>
            </button>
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
                  `${m.modelo} ${m.serie} ${m.equipo} ${m.marca} ${m.chassis} ${m.ubicacion || ''}`
                    .toLowerCase()
                    .includes(q)
                )
              : machines;

            const soldConflict = itemConflicts.get(item.id) || {
              isSold: false,
              reason: '',
            };
            const matchedCatalog = findCatalogMatchForItem(item);
            const listUsd = resolveItemListUsd(item);
            const suggestedPrice = computeSuggestedPrice(
              listUsd,
              doc.moneda,
              exchangeRate
            );

            return (
              <div
                key={item.id}
                className={`rounded-lg border p-3 ${
                  soldConflict.isSold
                    ? 'border-red-400 bg-red-50/40'
                    : 'border-slate-200 bg-slate-50/60'
                }`}
              >
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-[11px] font-semibold text-slate-500">
                      Ítem #{idx + 1}
                    </span>
                    {matchedCatalog?.ubicacion && (
                      <span className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-semibold text-slate-600">
                        <MapPin className="h-2.5 w-2.5 text-slate-400" />
                        <span>Plantel: {matchedCatalog.ubicacion}</span>
                      </span>
                    )}
                  </div>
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

                {soldConflict.isSold && (
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2.5 rounded-lg border border-red-300 bg-red-100/90 px-3 py-2.5 text-red-950">
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-extrabold text-red-900">
                        ⚠️ MÁQUINA VENDIDA — Debes cambiar la serie de esta máquina para continuar
                      </p>
                      {soldConflict.reason && (
                        <p className="mt-0.5 text-[11px] font-medium text-red-800">
                          {soldConflict.reason}
                        </p>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setSwapSearch('');
                        setSwapModalItemId(item.id);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-red-700 px-3 py-1.5 text-xs font-bold text-white shadow-2xs hover:bg-red-800 whitespace-nowrap shrink-0"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      <span>Cambiar serie</span>
                    </button>
                  </div>
                )}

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
                          placeholder="Buscar por modelo, serie o plantel para autocompletar..."
                          className="w-full rounded-lg border border-slate-300 bg-white py-1.5 pr-2.5 pl-8 text-xs text-slate-900 outline-none focus:border-red-600"
                        />
                      </div>

                      {openMachineDropdown === item.id && (
                        <div className="absolute right-0 left-0 z-30 mt-1 max-h-60 overflow-y-auto rounded-lg border border-slate-200 bg-white shadow-lg">
                          <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50 px-2.5 py-1 text-[10px] font-semibold text-slate-500">
                            <span>
                              {matchedMachines.length} máquinas en inventario (clic para llenar)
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
                              const soldInfo = getCatalogMachineSoldInfo(m);
                              const openQuotes = soldInfo.isSold
                                ? []
                                : findOpenQuotesForMachine(m);
                              const listPrice = Number(m.precioUnitario) || 0;
                              const equivL =
                                doc.moneda === 'L' && exchangeRate > 0 && listPrice > 0
                                  ? round2(listPrice * exchangeRate)
                                  : 0;

                              return (
                                <button
                                  key={m.id}
                                  type="button"
                                  disabled={soldInfo.isSold}
                                  onClick={() => {
                                    if (!soldInfo.isSold) {
                                      requestApplyMachine(item, m, false);
                                    }
                                  }}
                                  className={`flex w-full items-start justify-between gap-2 border-b border-slate-100 px-3 py-2 text-left text-[11px] ${
                                    soldInfo.isSold
                                      ? 'cursor-not-allowed bg-slate-100/80 opacity-60'
                                      : 'hover:bg-red-50/60'
                                  }`}
                                >
                                  <div>
                                    <div className="flex flex-wrap items-center gap-1.5 font-semibold text-slate-900">
                                      <span className="font-mono">{m.modelo || 'Sin modelo'}</span>
                                      {m.serie && (
                                        <span className="font-mono text-red-700">
                                          Serie: {m.serie}
                                        </span>
                                      )}
                                      {m.ubicacion && (
                                        <span className="inline-flex items-center gap-0.5 rounded border border-slate-200 bg-slate-100 px-1.5 py-0.5 text-[9px] font-semibold text-slate-700">
                                          <MapPin className="h-2.5 w-2.5 text-slate-500" />
                                          {m.ubicacion}
                                        </span>
                                      )}
                                      {soldInfo.isSold && (
                                        <span className="rounded bg-red-100 px-1.5 py-0.5 text-[9px] font-bold uppercase text-red-700">
                                          {soldInfo.label}
                                        </span>
                                      )}
                                      {!soldInfo.isSold && openQuotes.length > 0 && (
                                        <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[9px] font-bold text-amber-800">
                                          Cotizada en {openQuotes.length}{' '}
                                          {openQuotes.length === 1 ? 'proforma' : 'proformas'}
                                        </span>
                                      )}
                                    </div>
                                    <div className="text-[10px] text-slate-500">
                                      {[m.equipo, m.marca, m.anio, m.color]
                                        .filter(Boolean)
                                        .join(' · ')}
                                    </div>
                                  </div>
                                  {listPrice > 0 ? (
                                    <div className="shrink-0 text-right font-mono">
                                      <div className="text-[10px] font-bold text-slate-800">
                                        {formatMoney(listPrice, '$')} USD
                                      </div>
                                      {equivL > 0 && (
                                        <div className="text-[9px] text-slate-500">
                                          ≈ {formatMoney(equivL, 'L')}
                                        </div>
                                      )}
                                    </div>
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

                  <div className="col-span-12 sm:col-span-4">
                    <label className="mb-1 flex items-center justify-between text-[11px] font-semibold text-slate-700">
                      <span>Precio en Lempiras (L)</span>
                      {doc.moneda === 'L' && (
                        <span className="rounded bg-red-50 px-1 py-0.2 text-[9px] font-bold text-red-700">
                          Activa
                        </span>
                      )}
                    </label>
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      value={
                        doc.moneda === 'L'
                          ? item.precioUnitario || ''
                          : lempirasDrafts[item.id] !== undefined
                            ? lempirasDrafts[item.id]
                            : exchangeRate > 0 && item.precioUnitario > 0
                              ? round2(item.precioUnitario * exchangeRate)
                              : ''
                      }
                      placeholder="0.00"
                      onChange={(e) => {
                        const rawVal = e.target.value;
                        const numVal = Math.max(0, Number(rawVal) || 0);
                        if (doc.moneda === 'L') {
                          setUsdDrafts((prev) => {
                            const next = { ...prev };
                            delete next[item.id];
                            return next;
                          });
                          onUpdateItem(item.id, { precioUnitario: numVal });
                        } else {
                          setLempirasDrafts((prev) => ({ ...prev, [item.id]: rawVal }));
                          if (exchangeRate > 0) {
                            onUpdateItem(item.id, {
                              precioUnitario: round2(numVal / exchangeRate),
                            });
                          }
                        }
                      }}
                      onBlur={() => {
                        if (doc.moneda === '$' && exchangeRate <= 0) {
                          const typedL = Number(lempirasDrafts[item.id] || 0);
                          if (typedL > 0) {
                            setPendingRatePrompt({
                              itemId: item.id,
                              sourceCurrency: 'L',
                              amount: typedL,
                              rateInput: doc.tasaCambio || lastExchangeRate || '',
                            });
                          }
                        }
                      }}
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 outline-none focus:border-red-600"
                    />
                  </div>

                  <div className="col-span-12 sm:col-span-4">
                    <label className="mb-1 flex items-center justify-between text-[11px] font-semibold text-slate-700">
                      <span>Precio en Dólares ($)</span>
                      {doc.moneda === '$' ? (
                        <span className="rounded bg-red-50 px-1 py-0.2 text-[9px] font-bold text-red-700">
                          Activa
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            const currentUsd =
                              usdDrafts[item.id] !== undefined
                                ? Number(usdDrafts[item.id]) || 0
                                : exchangeRate > 0 && item.precioUnitario > 0
                                  ? round2(item.precioUnitario / exchangeRate)
                                  : listUsd;
                            setPendingRatePrompt({
                              itemId: item.id,
                              sourceCurrency: '$',
                              amount: currentUsd,
                              rateInput: doc.tasaCambio || lastExchangeRate || '',
                            });
                          }}
                          className="text-[10px] font-semibold text-red-600 hover:underline"
                        >
                          {exchangeRate > 0 ? `Tasa: ${exchangeRate}` : 'Definir tasa'}
                        </button>
                      )}
                    </label>
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      value={
                        doc.moneda === '$'
                          ? item.precioUnitario || ''
                          : usdDrafts[item.id] !== undefined
                            ? usdDrafts[item.id]
                            : exchangeRate > 0 && item.precioUnitario > 0
                              ? round2(item.precioUnitario / exchangeRate)
                              : listUsd > 0
                                ? listUsd
                                : ''
                      }
                      placeholder="0.00"
                      onChange={(e) => {
                        const rawVal = e.target.value;
                        const numUsd = Math.max(0, Number(rawVal) || 0);
                        if (doc.moneda === '$') {
                          setLempirasDrafts((prev) => {
                            const next = { ...prev };
                            delete next[item.id];
                            return next;
                          });
                          onUpdateItem(item.id, { precioUnitario: numUsd });
                        } else {
                          setUsdDrafts((prev) => ({ ...prev, [item.id]: rawVal }));
                          if (exchangeRate > 0) {
                            onUpdateItem(item.id, {
                              precioUnitario: round2(numUsd * exchangeRate),
                            });
                          }
                        }
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && doc.moneda === 'L') {
                          e.preventDefault();
                          const rawVal = usdDrafts[item.id];
                          const numUsd =
                            rawVal !== undefined
                              ? Math.max(0, Number(rawVal) || 0)
                              : exchangeRate > 0 && item.precioUnitario > 0
                                ? round2(item.precioUnitario / exchangeRate)
                                : listUsd;
                          if (numUsd > 0) {
                            setPendingRatePrompt({
                              itemId: item.id,
                              sourceCurrency: '$',
                              amount: numUsd,
                              rateInput: doc.tasaCambio || lastExchangeRate || '',
                            });
                          }
                        }
                      }}
                      onBlur={() => {
                        if (doc.moneda === 'L') {
                          const rawVal = usdDrafts[item.id];
                          if (rawVal !== undefined) {
                            const numUsd = Math.max(0, Number(rawVal) || 0);
                            if (numUsd > 0 && exchangeRate <= 0) {
                              setPendingRatePrompt({
                                itemId: item.id,
                                sourceCurrency: '$',
                                amount: numUsd,
                                rateInput: doc.tasaCambio || lastExchangeRate || '',
                              });
                            }
                          }
                        }
                      }}
                      className="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 outline-none focus:border-red-600"
                    />
                  </div>

                  <div className="col-span-12 sm:col-span-4">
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

                  {(listUsd > 0 || (doc.moneda === 'L' && usdDrafts[item.id] !== undefined) || exchangeRate > 0) && (
                    <div className="col-span-12 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200/80 bg-white px-2.5 py-1.5 text-[10px] text-slate-600">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono">
                        {listUsd > 0 && (
                          <span>
                            Lista catálogo: <strong>{formatMoney(listUsd, '$')}</strong>
                            {exchangeRate > 0 && (
                              <>
                                {' '}
                                · <strong>{formatMoney(round2(listUsd * exchangeRate), 'L')}</strong>
                              </>
                            )}
                          </span>
                        )}
                        {exchangeRate > 0 ? (
                          <span className="font-sans text-slate-500">
                            Tasa utilizada: <strong className="font-mono text-slate-800">{doc.tasaCambio}</strong>
                          </span>
                        ) : (
                          <span className="font-sans font-semibold text-amber-700">
                            Sin tasa de cambio configurada para conversión automática
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        {doc.moneda === 'L' && (
                          <button
                            type="button"
                            onClick={() => {
                              const currentUsd =
                                usdDrafts[item.id] !== undefined
                                  ? Number(usdDrafts[item.id]) || 0
                                  : exchangeRate > 0 && item.precioUnitario > 0
                                    ? round2(item.precioUnitario / exchangeRate)
                                    : listUsd;
                              setPendingRatePrompt({
                                itemId: item.id,
                                sourceCurrency: '$',
                                amount: currentUsd,
                                rateInput: doc.tasaCambio || lastExchangeRate || '',
                              });
                            }}
                            className="font-semibold text-slate-700 hover:text-red-600 hover:underline"
                          >
                            {exchangeRate > 0 ? 'Cambiar tasa' : 'Ingresar tasa de cambio'}
                          </button>
                        )}
                        {suggestedPrice !== null &&
                          Math.abs(suggestedPrice - (Number(item.precioUnitario) || 0)) > 0.01 && (
                            <button
                              type="button"
                              onClick={() => {
                                setUsdDrafts((prev) => {
                                  const next = { ...prev };
                                  delete next[item.id];
                                  return next;
                                });
                                setLempirasDrafts((prev) => {
                                  const next = { ...prev };
                                  delete next[item.id];
                                  return next;
                                });
                                onUpdateItem(item.id, {
                                  precioListaUsd: listUsd,
                                  precioUnitario: suggestedPrice,
                                });
                              }}
                              className="font-semibold text-red-600 hover:underline"
                            >
                              Usar lista ({formatMoney(suggestedPrice, doc.moneda)})
                            </button>
                          )}
                      </div>
                    </div>
                  )}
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
              onChange={(e) => {
                const nextMoneda = e.target.value as CurrencyCode;
                onPatch({ moneda: nextMoneda });
                if (hasRecalculableCatalogItems(nextMoneda, exchangeRate)) {
                  setRecalcOffer({
                    reason: 'currency',
                    targetCurrency: nextMoneda,
                    targetRate: exchangeRate,
                  });
                } else {
                  setRecalcOffer(null);
                }
              }}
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
              onChange={(e) => {
                const rawVal = e.target.value;
                onPatch({ tasaCambio: rawVal });
                const nextRate = parseExchangeRate(rawVal);
                if (
                  doc.moneda === 'L' &&
                  nextRate > 0 &&
                  hasRecalculableCatalogItems('L', nextRate)
                ) {
                  setRecalcOffer({
                    reason: 'rate',
                    targetCurrency: 'L',
                    targetRate: nextRate,
                  });
                } else if (nextRate <= 0) {
                  setRecalcOffer(null);
                }
              }}
              onBlur={() => {
                if (parseExchangeRate(doc.tasaCambio) > 0) {
                  onSaveLastExchangeRate?.(doc.tasaCambio);
                }
              }}
              placeholder="Ej. L 25.40"
              className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 font-mono text-xs text-slate-900 outline-none focus:border-red-600"
            />
          </div>

          {recalcOffer && (
            <div className="sm:col-span-2 flex flex-wrap items-center justify-between gap-2.5 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2.5 text-xs text-amber-950">
              <div className="min-w-0 flex-1">
                <p className="font-bold">
                  {recalcOffer.reason === 'currency'
                    ? `Cambiaste la moneda a ${
                        recalcOffer.targetCurrency === 'L' ? 'Lempiras (L)' : 'Dólares ($)'
                      }.`
                    : `Actualizaste la tasa de cambio a ${recalcOffer.targetRate}.`}
                </p>
                <p className="text-[11px] text-amber-800">
                  ¿Deseas recalcular automáticamente los precios de los ítems vinculados al catálogo usando su Precio Lista USD?
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setRecalcOffer(null)}
                  className="rounded-lg border border-amber-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Mantener actuales
                </button>
                <button
                  type="button"
                  onClick={handleApplyRecalculation}
                  className="rounded-lg bg-slate-900 px-3 py-1 text-[11px] font-semibold text-white hover:bg-slate-800"
                >
                  Recalcular precios del catálogo
                </button>
              </div>
            </div>
          )}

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
            {hasAnySoldConflict
              ? 'Cambia la serie de la máquina vendida para habilitar el registro.'
              : 'Al registrar, se asignará el correlativo disponible en el contador del sistema.'}
          </span>
          <button
            type="button"
            onClick={onRegisterDraft}
            disabled={registeringDraft || hasAnySoldConflict}
            className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-5 py-2.5 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
          >
            <UserCheck className="h-4 w-4" />
            <span>{registeringDraft ? 'Registrando...' : 'Registrar Proforma'}</span>
          </button>
        </div>
      )}

      {doc.id !== '__draft__' && hasUnsavedChanges && onUpdateProforma && (
        <div className="flex flex-wrap items-center justify-end gap-3 rounded-xl border border-amber-300 bg-amber-50 p-4">
          <span className="mr-auto text-xs text-amber-900">
            {hasAnySoldConflict
              ? 'Cambia la serie de la máquina vendida para poder actualizar esta proforma.'
              : 'Tienes cambios pendientes. Haz clic en Actualizar Proforma para guardarlos.'}
          </span>
          {onDiscardChanges && (
            <button
              type="button"
              onClick={onDiscardChanges}
              disabled={updatingProforma}
              className="rounded-lg border border-amber-300 bg-white px-4 py-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              Descartar cambios
            </button>
          )}
          <button
            type="button"
            onClick={onUpdateProforma}
            disabled={updatingProforma || hasAnySoldConflict}
            className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-5 py-2.5 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
          >
            <RefreshCw className={`h-4 w-4 ${updatingProforma ? 'animate-spin' : ''}`} />
            <span>{updatingProforma ? 'Actualizando...' : 'Actualizar Proforma'}</span>
          </button>
        </div>
      )}

      {/* Modal de confirmación cuando la máquina ya figura cotizada en otra(s) proforma(s) abierta(s) */}
      {pendingQuoteConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-xl">
            <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-5 w-5 shrink-0 text-amber-600" />
                <h3 className="text-sm font-bold text-slate-900">
                  Máquina ya cotizada en otra proforma
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setPendingQuoteConfirm(null)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-3 space-y-3 text-xs text-slate-700">
              <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2">
                <div className="font-mono font-bold text-slate-900">
                  {pendingQuoteConfirm.machine.modelo || 'Sin modelo'} · Serie:{' '}
                  {pendingQuoteConfirm.machine.serie || 'S/N'}
                </div>
                {pendingQuoteConfirm.machine.ubicacion && (
                  <div className="mt-0.5 text-[11px] text-slate-500">
                    Plantel: {pendingQuoteConfirm.machine.ubicacion}
                  </div>
                )}
              </div>

              <p className="text-[11px] text-slate-600">
                Esta unidad ya figura cotizada en las siguientes proformas activas:
              </p>

              <div className="max-h-40 space-y-1.5 overflow-y-auto">
                {pendingQuoteConfirm.matches.map((q) => (
                  <div
                    key={q.proformaId}
                    className="flex items-center justify-between rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2 text-[11px]"
                  >
                    <div>
                      <span className="font-mono font-bold text-slate-900">
                        {q.correlativo}
                      </span>
                      <span className="mx-1.5 text-slate-400">·</span>
                      <span className="font-semibold text-slate-800">
                        {q.asesorNombre || 'Asesor sin asignar'}
                      </span>
                    </div>
                    <span className="rounded bg-white px-1.5 py-0.5 text-[10px] font-semibold capitalize text-amber-800 border border-amber-200">
                      {q.estado}
                    </span>
                  </div>
                ))}
              </div>

              <p className="font-bold text-slate-900">
                ¿Deseas agregar esta máquina de todas formas?
              </p>
            </div>

            <div className="mt-4 flex justify-end gap-2 border-t border-slate-100 pt-3">
              <button
                type="button"
                onClick={() => setPendingQuoteConfirm(null)}
                className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => {
                  const pending = pendingQuoteConfirm;
                  setPendingQuoteConfirm(null);
                  applyMachineToItem(
                    pending.item,
                    pending.machine,
                    Boolean(pending.isSwap)
                  );
                }}
                className="rounded-lg bg-red-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-red-700"
              >
                Sí, agregar de todas formas
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal directo para cambiar la serie de una máquina vendida */}
      {swapModalItem && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-xs">
          <div className="flex max-h-[85vh] w-full max-w-xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
            <div className="flex items-start justify-between gap-2 border-b border-slate-200 px-5 py-4">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Cambiar serie por unidad disponible
                </h3>
                <p className="mt-0.5 text-[11px] text-slate-500">
                  Reemplazando:{' '}
                  <strong className="font-mono text-slate-800">
                    {swapModalItem.modelo || 'Máquina'}
                  </strong>{' '}
                  · Serie anterior:{' '}
                  <span className="font-mono text-red-700">
                    {swapModalItem.serie || 'S/N'}
                  </span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSwapModalItemId(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="border-b border-slate-100 bg-slate-50 px-5 py-3">
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={swapSearch}
                  onChange={(e) => setSwapSearch(e.target.value)}
                  placeholder="Buscar unidad disponible por modelo, serie o plantel..."
                  className="w-full rounded-lg border border-slate-300 bg-white py-1.5 pr-3 pl-8 text-xs text-slate-900 outline-none focus:border-red-600"
                />
              </div>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
              {availableSwapMachines.length === 0 ? (
                <div className="px-5 py-10 text-center text-xs text-slate-500">
                  No hay unidades disponibles en el catálogo que coincidan con la búsqueda.
                </div>
              ) : (
                availableSwapMachines.map((m) => {
                  const isSameModel =
                    swapModalItem.modelo.trim() &&
                    m.modelo.trim().toLowerCase() ===
                      swapModalItem.modelo.trim().toLowerCase();
                  const openQuotes = findOpenQuotesForMachine(m);
                  const listPrice = Number(m.precioUnitario) || 0;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => requestApplyMachine(swapModalItem, m, true)}
                      className="flex w-full items-start justify-between gap-3 px-5 py-3 text-left text-xs hover:bg-red-50/50"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5 font-semibold text-slate-900">
                          <span className="font-mono">{m.modelo || 'Sin modelo'}</span>
                          {m.serie && (
                            <span className="font-mono text-red-700">Serie: {m.serie}</span>
                          )}
                          {isSameModel && (
                            <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[9px] font-bold text-emerald-800">
                              Mismo modelo
                            </span>
                          )}
                          {m.ubicacion && (
                            <span className="inline-flex items-center gap-0.5 rounded border border-slate-200 bg-slate-100 px-1.5 py-0.5 text-[9px] font-semibold text-slate-700">
                              <MapPin className="h-2.5 w-2.5 text-slate-500" />
                              {m.ubicacion}
                            </span>
                          )}
                          {openQuotes.length > 0 && (
                            <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[9px] font-bold text-amber-800">
                              Cotizada en {openQuotes.length}{' '}
                              {openQuotes.length === 1 ? 'proforma' : 'proformas'}
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 text-[11px] text-slate-500">
                          {[m.equipo, m.marca, m.anio, m.color].filter(Boolean).join(' · ')}
                          {m.chassis ? ` · CH: ${m.chassis}` : ''}
                        </div>
                      </div>
                      {listPrice > 0 && (
                        <div className="shrink-0 text-right font-mono">
                          <div className="text-[11px] font-bold text-slate-900">
                            {formatMoney(listPrice, '$')} USD
                          </div>
                          {doc.moneda === 'L' && exchangeRate > 0 && (
                            <div className="text-[10px] text-slate-500">
                              ≈ {formatMoney(round2(listPrice * exchangeRate), 'L')}
                            </div>
                          )}
                        </div>
                      )}
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modal para ingresar o ajustar la tasa de cambio al digitar precio en dólares/lempiras */}
      {pendingRatePrompt && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-xs">
          <div className="w-full max-w-sm rounded-xl border border-slate-200 bg-white p-5 shadow-xl">
            <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900">
                  Tasa de cambio a utilizar
                </h3>
                <p className="mt-0.5 text-[11px] text-slate-500">
                  {pendingRatePrompt.sourceCurrency === '$'
                    ? `Convertir ${formatMoney(pendingRatePrompt.amount, '$')} USD a Lempiras`
                    : `Convertir ${formatMoney(pendingRatePrompt.amount, 'L')} a Dólares ($)`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPendingRatePrompt(null)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleConfirmRatePrompt();
              }}
              className="mt-3 space-y-3"
            >
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Tasa de Cambio (Lempiras por $1 USD)
                </label>
                <input
                  type="text"
                  autoFocus
                  required
                  value={pendingRatePrompt.rateInput}
                  onChange={(e) =>
                    setPendingRatePrompt((prev) =>
                      prev ? { ...prev, rateInput: e.target.value } : null
                    )
                  }
                  placeholder="Ej. 25.40"
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900 outline-none focus:border-red-600"
                />
                {lastExchangeRate && (
                  <button
                    type="button"
                    onClick={() =>
                      setPendingRatePrompt((prev) =>
                        prev ? { ...prev, rateInput: lastExchangeRate } : null
                      )
                    }
                    className="mt-1 text-[11px] font-semibold text-red-600 hover:underline"
                  >
                    Usar última tasa: {lastExchangeRate}
                  </button>
                )}
              </div>

              {parseExchangeRate(pendingRatePrompt.rateInput) > 0 && (
                <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
                  Resultado calculado:{' '}
                  <strong className="font-mono text-slate-900">
                    {pendingRatePrompt.sourceCurrency === '$'
                      ? formatMoney(
                          round2(
                            pendingRatePrompt.amount *
                              parseExchangeRate(pendingRatePrompt.rateInput)
                          ),
                          'L'
                        )
                      : formatMoney(
                          round2(
                            pendingRatePrompt.amount /
                              parseExchangeRate(pendingRatePrompt.rateInput)
                          ),
                          '$'
                        )}
                  </strong>
                </div>
              )}

              <div className="flex justify-end gap-2 border-t border-slate-100 pt-3">
                <button
                  type="button"
                  onClick={() => setPendingRatePrompt(null)}
                  className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={parseExchangeRate(pendingRatePrompt.rateInput) <= 0}
                  className="rounded-lg bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                >
                  Aplicar tasa
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
