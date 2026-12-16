import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Timestamp,
} from 'firebase/firestore';
import {
  auth,
  BOOTSTRAP_ADMIN_EMAIL,
  createAuthAccountAsAdmin,
  db,
  handleFirestoreError,
  linkOrUpdateAdminPassword,
  OperationType,
  resolveAuthEmail,
  sendUserPasswordReset,
  setSavedAdminUsernameAlias,
  WORKSPACE_ID,
} from '../firebase.ts';
import {
  createEmptyItem,
  DEFAULT_ADVISOR_PERMISSIONS,
  DEFAULT_BRANDING,
  formatCorrelativo,
  FULL_PERMISSIONS,
  getTodayFormatted,
  parseExchangeRate,
  summarizeProforma,
  type ActiveMachineQuote,
  type AdvisorProfile,
  type BrandingSettings,
  type CounterConfig,
  type InvoicedMachineEntry,
  type MachineCatalogItem,
  type PresenceUser,
  type ProformaDocument,
  type ProformaItem,
  type ProformaStatus,
  type ProformaSummary,
  type QuotedMachineRef,
  type SavedAdvisor,
  type UserPermissions,
} from '../shared/proforma.ts';
import { compressImageDataUrl } from '../utils/imageCompression.ts';

export type ConnectionState = 'connecting' | 'connected' | 'reconnecting' | 'disconnected';

export interface SavedClientRecord {
  id: string;
  nombre: string;
  nombreNormalized: string;
  rtn: string;
  rtnNormalized: string;
  direccion: string;
  updatedAt: string;
}

export interface TeamMemberRecord {
  uid: string;
  username: string;
  email: string;
  displayName: string;
  role: 'admin' | 'advisor';
  authMethod: 'google' | 'password';
  enabled: boolean;
  mustChangePassword: boolean;
  permissions: UserPermissions;
}

export interface CreateTeamUserInput {
  displayName: string;
  identifier: string;
  password: string;
  mustChangePassword: boolean;
  permissions: UserPermissions;
}

interface UseProformaSyncOptions {
  room: string;
  advisor: AdvisorProfile;
  uid: string;
  userEmail: string;
  isAdmin: boolean;
  permissions: UserPermissions;
}

const MACHINE_CHUNK_SIZE = 150;
const LAST_EXCHANGE_RATE_STORAGE_KEY = 'platino_last_exchange_rate_v1';

function readLocalLastExchangeRate(): string {
  try {
    const raw = localStorage.getItem(LAST_EXCHANGE_RATE_STORAGE_KEY) || '';
    return parseExchangeRate(raw) > 0 ? raw.trim() : '';
  } catch {
    return '';
  }
}

function writeLocalLastExchangeRate(rate: string): void {
  try {
    if (parseExchangeRate(rate) > 0) {
      localStorage.setItem(LAST_EXCHANGE_RATE_STORAGE_KEY, rate.trim());
    }
  } catch {
    // Ignore storage error
  }
}

function sanitizeProformaStatus(val: unknown): ProformaStatus {
  if (
    val === 'emitida' ||
    val === 'aceptada' ||
    val === 'vendida' ||
    val === 'anulada'
  ) {
    return val;
  }
  return 'borrador';
}

function timestampToIso(val: unknown): string {
  if (val && typeof val === 'object' && 'toDate' in val && typeof (val as Timestamp).toDate === 'function') {
    return (val as Timestamp).toDate().toISOString();
  }
  if (typeof val === 'string' && val) return val;
  return new Date().toISOString();
}

function clampStr(val: unknown, maxLen: number): string {
  return String(val ?? '').slice(0, maxLen);
}

function sanitizeId(raw: string, fallbackPrefix = 'doc'): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 120);
  return cleaned || `${fallbackPrefix}-${Date.now()}`;
}

export function normalizeClientName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 100);
}

export function normalizeClientRtn(rtn: string): string {
  return rtn.replace(/[^a-zA-Z0-9]/g, '').toUpperCase().slice(0, 40);
}

function buildDeterministicClientId(nombre: string, rtn: string): string {
  const normRtn = normalizeClientRtn(rtn);
  if (normRtn.length >= 6) {
    return `rtn_${normRtn}`;
  }
  const normName = normalizeClientName(nombre);
  return normName ? `nom_${normName}` : '';
}

function sanitizeItem(raw: Partial<ProformaItem>, idx: number): ProformaItem {
  const base = createEmptyItem(sanitizeId(String(raw.id || `item-${Date.now()}-${idx}`), 'item'));
  const qty = Number(raw.cantidad);
  const price = Number(raw.precioUnitario);
  const listUsd = Number(raw.precioListaUsd);
  const catId = clampStr(raw.catalogMachineId || '', 128).trim();
  const aplica = raw.aplicaIsv;
  const item: ProformaItem = {
    ...base,
    cantidad: Number.isFinite(qty) && qty >= 0 ? qty : 1,
    descripcion: clampStr(raw.descripcion, 2000),
    subtituloSeparador: clampStr(raw.subtituloSeparador, 400),
    equipo: clampStr(raw.equipo, 200),
    modelo: clampStr(raw.modelo, 200),
    anio: clampStr(raw.anio, 32),
    marca: clampStr(raw.marca, 120),
    estadoEquipo: clampStr(raw.estadoEquipo, 120),
    serie: clampStr(raw.serie, 160),
    motor: clampStr(raw.motor, 160),
    chassis: clampStr(raw.chassis, 160),
    color: clampStr(raw.color, 120),
    especificacionesExtra: clampStr(raw.especificacionesExtra, 1500),
    precioUnitario: Number.isFinite(price) && price >= 0 ? price : 0,
    aplicaIsv: aplica === '15' || aplica === '18' || aplica === 'exento' || aplica === 'exonerado' ? aplica : '15',
  };
  if (Number.isFinite(listUsd) && listUsd > 0) {
    item.precioListaUsd = listUsd;
  }
  if (catId) {
    item.catalogMachineId = catId;
  }
  return item;
}

function sanitizeCatalogMachine(m: Partial<MachineCatalogItem>, idx: number): MachineCatalogItem {
  return {
    id: clampStr(m.id || `mac-${Date.now()}-${idx}`, 128),
    equipo: clampStr(m.equipo || '', 200).trim(),
    modelo: clampStr(m.modelo || '', 200).trim(),
    anio: clampStr(m.anio || '', 32).trim(),
    marca: clampStr(m.marca || '', 120).trim(),
    estadoEquipo: clampStr(m.estadoEquipo || '', 120).trim(),
    serie: clampStr(m.serie || '', 160).trim(),
    motor: clampStr(m.motor || '', 160).trim(),
    chassis: clampStr(m.chassis || '', 160).trim(),
    color: clampStr(m.color || '', 120).trim(),
    ubicacion: clampStr(m.ubicacion || '', 120).trim(),
    descripcion: clampStr(m.descripcion || '', 1500).trim(),
    precioUnitario: Number(m.precioUnitario) || 0,
    vendidaManual: Boolean(m.vendidaManual),
    vendidaNota: clampStr(m.vendidaNota || '', 240).trim(),
    vendidaFecha: clampStr(m.vendidaFecha || '', 32).trim(),
    vendidaPor: clampStr(m.vendidaPor || '', 160).trim(),
  };
}

function sanitizeProformaFromDoc(data: Record<string, unknown>, id: string): ProformaDocument {
  const rawItems = Array.isArray(data.items) && data.items.length > 0
    ? (data.items as Partial<ProformaItem>[])
    : [createEmptyItem(`item-${Date.now()}`)];

  return {
    id,
    correlativo: clampStr(data.correlativo || id, 64),
    numeroSecuencia: Number(data.numeroSecuencia) || 1,
    fecha: clampStr(data.fecha || getTodayFormatted(), 32),
    estado: sanitizeProformaStatus(data.estado),
    asesorNombre: clampStr(data.asesorNombre, 160),
    asesorCargo: clampStr(data.asesorCargo || 'Asesor Comercial', 120),
    asesorCorreo: clampStr(data.asesorCorreo, 200),
    asesorTelefono: clampStr(data.asesorTelefono, 64),
    asesorFirmaDataUrl: clampStr(data.asesorFirmaDataUrl, 300000),
    mostrarSelloEmpresa: typeof data.mostrarSelloEmpresa === 'boolean' ? data.mostrarSelloEmpresa : true,
    aceptadaPor: clampStr(data.aceptadaPor, 240),
    logoDataUrl: clampStr(data.logoDataUrl, 450000),
    selloDataUrl: clampStr(data.selloDataUrl, 450000),
    bannerInferiorDataUrl: clampStr(data.bannerInferiorDataUrl, 450000),
    empresaNombre: clampStr(data.empresaNombre ?? DEFAULT_BRANDING.empresaNombre, 240),
    marcaComercial: clampStr(data.marcaComercial ?? DEFAULT_BRANDING.marcaComercial, 160),
    empresaRtn: clampStr(data.empresaRtn ?? DEFAULT_BRANDING.empresaRtn, 64),
    empresaDireccion: clampStr(data.empresaDireccion ?? DEFAULT_BRANDING.empresaDireccion, 400),
    empresaWeb: clampStr(data.empresaWeb ?? DEFAULT_BRANDING.empresaWeb, 160),
    clienteNombre: clampStr(data.clienteNombre, 240),
    clienteRtn: clampStr(data.clienteRtn, 64),
    clienteDireccion: clampStr(data.clienteDireccion, 400),
    ordenCompraExenta: clampStr(data.ordenCompraExenta, 128),
    constanciaRegistroExonerada: clampStr(data.constanciaRegistroExonerada, 128),
    registroSag: clampStr(data.registroSag, 128),
    items: rawItems.slice(0, 50).map(sanitizeItem),
    moneda: data.moneda === '$' ? '$' : 'L',
    tasaCambio: clampStr(data.tasaCambio, 64),
    descuentoRebaja: 0,
    prima: Math.max(0, Number(data.prima) || 0),
    primaModo: data.primaModo === 'porcentaje' ? 'porcentaje' : 'monto',
    primaPorcentaje: Math.min(100, Math.max(0, Number(data.primaPorcentaje) || 0)),
    observaciones: clampStr(data.observaciones, 2000),
    sonManual: clampStr(data.sonManual, 500),
    notaPie: clampStr(data.notaPie ?? DEFAULT_BRANDING.notaPie, 400),
    createdAt: timestampToIso(data.createdAt),
    updatedAt: timestampToIso(data.updatedAt),
    createdBy: clampStr(data.createdBy || 'Asesor', 160),
    lastUpdatedBy: clampStr(data.lastUpdatedBy || 'Asesor', 160),
  };
}

function buildProformaWritePayload(
  docData: ProformaDocument,
  createdByUid: string,
  includeCreatedTimestamp: boolean
) {
  const sanitizedItems = (docData.items.length > 0
    ? docData.items
    : [createEmptyItem(`item-${Date.now()}`)]
  )
    .slice(0, 50)
    .map(sanitizeItem);

  const payload: Record<string, unknown> = {
    workspaceId: WORKSPACE_ID,
    id: sanitizeId(docData.id, 'PLAM'),
    correlativo: clampStr(docData.correlativo, 64),
    numeroSecuencia: Math.max(1, Math.floor(Number(docData.numeroSecuencia) || 1)),
    fecha: clampStr(docData.fecha || getTodayFormatted(), 32),
    estado: sanitizeProformaStatus(docData.estado),
    asesorNombre: clampStr(docData.asesorNombre, 160),
    asesorCargo: clampStr(docData.asesorCargo || 'Asesor Comercial', 120),
    asesorCorreo: clampStr(docData.asesorCorreo, 200),
    asesorTelefono: clampStr(docData.asesorTelefono, 64),
    asesorFirmaDataUrl: clampStr(docData.asesorFirmaDataUrl, 300000),
    mostrarSelloEmpresa: Boolean(docData.mostrarSelloEmpresa),
    aceptadaPor: clampStr(docData.aceptadaPor, 240),
    logoDataUrl: clampStr(docData.logoDataUrl, 450000),
    selloDataUrl: clampStr(docData.selloDataUrl, 450000),
    bannerInferiorDataUrl: clampStr(docData.bannerInferiorDataUrl, 450000),
    empresaNombre: clampStr(docData.empresaNombre, 240),
    marcaComercial: clampStr(docData.marcaComercial, 160),
    empresaRtn: clampStr(docData.empresaRtn, 64),
    empresaDireccion: clampStr(docData.empresaDireccion, 400),
    empresaWeb: clampStr(docData.empresaWeb, 160),
    clienteNombre: clampStr(docData.clienteNombre, 240),
    clienteRtn: clampStr(docData.clienteRtn, 64),
    clienteDireccion: clampStr(docData.clienteDireccion, 400),
    ordenCompraExenta: clampStr(docData.ordenCompraExenta, 128),
    constanciaRegistroExonerada: clampStr(docData.constanciaRegistroExonerada, 128),
    registroSag: clampStr(docData.registroSag, 128),
    items: sanitizedItems,
    moneda: docData.moneda === '$' ? '$' : 'L',
    tasaCambio: clampStr(docData.tasaCambio, 64),
    descuentoRebaja: 0,
    prima: Math.max(0, Number(docData.prima) || 0),
    primaModo: docData.primaModo === 'porcentaje' ? 'porcentaje' : 'monto',
    primaPorcentaje: Math.min(100, Math.max(0, Number(docData.primaPorcentaje) || 0)),
    observaciones: clampStr(docData.observaciones, 2000),
    sonManual: clampStr(docData.sonManual, 500),
    notaPie: clampStr(docData.notaPie, 400),
    createdByUid: clampStr(createdByUid, 128),
    createdBy: clampStr(docData.createdBy || 'Asesor', 160),
    lastUpdatedBy: clampStr(docData.lastUpdatedBy || 'Asesor', 160),
    updatedAt: serverTimestamp(),
  };

  if (includeCreatedTimestamp) {
    payload.createdAt = serverTimestamp();
  }
  return payload;
}

export function useProformaSync({
  room,
  advisor,
  uid,
  userEmail,
  isAdmin,
  permissions,
}: UseProformaSyncOptions) {
  const [connectionState, setConnectionState] = useState<ConnectionState>('connecting');
  const [activeProforma, setActiveProforma] = useState<ProformaDocument | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [directory, setDirectory] = useState<ProformaSummary[]>([]);
  const [counter, setCounter] = useState<CounterConfig>({
    prefix: 'PLAM-',
    nextNumber: 1,
    padding: 5,
  });
  const [brandingText, setBrandingText] = useState<
    Omit<BrandingSettings, 'logoDataUrl' | 'selloDataUrl' | 'bannerInferiorDataUrl'>
  >({
    empresaNombre: DEFAULT_BRANDING.empresaNombre,
    marcaComercial: DEFAULT_BRANDING.marcaComercial,
    empresaRtn: DEFAULT_BRANDING.empresaRtn,
    empresaDireccion: DEFAULT_BRANDING.empresaDireccion,
    empresaWeb: DEFAULT_BRANDING.empresaWeb,
    notaPie: DEFAULT_BRANDING.notaPie,
  });
  const [brandingImages, setBrandingImages] = useState<{
    logoDataUrl: string;
    selloDataUrl: string;
    bannerInferiorDataUrl: string;
  }>({
    logoDataUrl: '',
    selloDataUrl: '',
    bannerInferiorDataUrl: '',
  });
  const [machines, setMachines] = useState<MachineCatalogItem[]>([]);
  const [invoicedEntries, setInvoicedEntries] = useState<InvoicedMachineEntry[]>([]);
  const invoicedMachineKeys = useMemo(
    () => Array.from(new Set(invoicedEntries.map((e) => e.key))),
    [invoicedEntries]
  );
  const [rawProformaQuotes, setRawProformaQuotes] = useState<ActiveMachineQuote[]>([]);
  const [advisors, setAdvisors] = useState<SavedAdvisor[]>([]);
  const [clients, setClients] = useState<SavedClientRecord[]>([]);
  const [teamMembers, setTeamMembers] = useState<TeamMemberRecord[]>([]);
  const [ownDisplayName, setOwnDisplayName] = useState<string>('');
  const [lastExchangeRate, setLastExchangeRate] = useState<string>(() =>
    readLocalLastExchangeRate()
  );
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState<boolean>(false);
  const [updatingProforma, setUpdatingProforma] = useState<boolean>(false);

  const branding: BrandingSettings = useMemo(
    () => ({
      ...brandingText,
      ...brandingImages,
    }),
    [brandingText, brandingImages]
  );

  const activeMachineQuotes = useMemo<ActiveMachineQuote[]>(() => {
    const map = new Map<string, ActiveMachineQuote>();
    for (const q of rawProformaQuotes) {
      map.set(q.proformaId, q);
    }
    for (const d of directory) {
      if (!map.has(d.id) && (d.estado === 'borrador' || d.estado === 'emitida') && d.quotedItems?.length) {
        map.set(d.id, {
          proformaId: d.id,
          correlativo: d.correlativo,
          asesorNombre: d.asesorNombre,
          estado: d.estado,
          items: d.quotedItems,
        });
      }
    }
    return Array.from(map.values());
  }, [rawProformaQuotes, directory]);

  const advisorRef = useRef(advisor);
  advisorRef.current = advisor;

  const activeProformaRef = useRef<ProformaDocument | null>(null);
  activeProformaRef.current = activeProforma;

  const clientsRef = useRef<SavedClientRecord[]>([]);
  clientsRef.current = clients;

  const pendingFieldsRef = useRef<Record<string, unknown>>({});
  const pendingProformaIdRef = useRef<string | null>(null);
  const debounceTimerRef = useRef<number | null>(null);
  const migrationStartedRef = useRef(false);
  const backfilledQuotesRef = useRef<Set<string>>(new Set());

  const presence: PresenceUser[] = useMemo(
    () => [
      {
        sessionId: advisor.sessionId,
        nombre: advisor.nombre || userEmail.split('@')[0] || 'Asesor',
        cargo: advisor.cargo || 'Asesor Comercial',
        correo: advisor.correo || userEmail,
        color: advisor.color || '#dc2626',
        editingField: null,
        joinedAt: new Date().toISOString(),
      },
    ],
    [advisor, userEmail]
  );

  const upsertClientRecord = useCallback(
    async (input: {
      id?: string;
      nombre: string;
      rtn: string;
      direccion: string;
    }): Promise<{ ok: boolean; error?: string; client?: SavedClientRecord }> => {
      if (!uid) {
        return { ok: false, error: 'Sesión no autenticada.' };
      }
      const cleanNombre = clampStr(input.nombre.trim(), 240);
      const cleanRtn = clampStr(input.rtn.trim(), 64);
      const cleanDireccion = clampStr(input.direccion.trim(), 400);
      if (!cleanNombre) {
        return { ok: false, error: 'Ingresa el nombre del cliente antes de guardar.' };
      }

      const normRtn = normalizeClientRtn(cleanRtn);
      const normName = normalizeClientName(cleanNombre);

      // Evitar duplicados por RTN o por nombre normalizado
      const existingMatch = clientsRef.current.find(
        (c) =>
          c.id !== input.id &&
          ((normRtn.length >= 6 && c.rtnNormalized === normRtn) ||
            (normName.length >= 3 && c.nombreNormalized === normName))
      );

      const clientId =
        input.id ||
        existingMatch?.id ||
        buildDeterministicClientId(cleanNombre, cleanRtn);
      if (!clientId) {
        return { ok: false, error: 'Nombre de cliente inválido.' };
      }

      const clientRef = doc(db, 'clients', clientId);
      try {
        const snap = await getDoc(clientRef);
        if (!snap.exists()) {
          await setDoc(clientRef, {
            workspaceId: WORKSPACE_ID,
            id: clientId,
            nombre: cleanNombre,
            nombreNormalized: normName,
            rtn: cleanRtn,
            rtnNormalized: normRtn,
            direccion: cleanDireccion,
            updatedByUid: uid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } else {
          const prev = snap.data() as Partial<SavedClientRecord>;
          await updateDoc(clientRef, {
            nombre: cleanNombre || prev.nombre || '',
            nombreNormalized: normName || prev.nombreNormalized || '',
            rtn: cleanRtn || prev.rtn || '',
            rtnNormalized: normRtn || prev.rtnNormalized || '',
            direccion: cleanDireccion || prev.direccion || '',
            updatedByUid: uid,
            updatedAt: serverTimestamp(),
          });
        }

        return {
          ok: true,
          client: {
            id: clientId,
            nombre: cleanNombre,
            nombreNormalized: normName,
            rtn: cleanRtn,
            rtnNormalized: normRtn,
            direccion: cleanDireccion,
            updatedAt: new Date().toISOString(),
          },
        };
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, `clients/${clientId}`);
        return { ok: false, error: 'No se pudo guardar el cliente en la base de datos.' };
      }
    },
    [uid]
  );

  const deleteSavedClient = useCallback(async (id: string) => {
    const cleanId = sanitizeId(id, 'cli');
    try {
      await deleteDoc(doc(db, 'clients', cleanId));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `clients/${cleanId}`);
    }
  }, []);

  const syncProformaQuoteFromDoc = useCallback(
    async (docData: ProformaDocument, ownerUid: string) => {
      if (!docData.id || docData.id === '__draft__') return;
      const quoteItems: QuotedMachineRef[] = docData.items
        .filter((i) => i.serie.trim() || i.modelo.trim() || i.chassis.trim())
        .slice(0, 50)
        .map((i) => ({
          serie: clampStr(i.serie.trim(), 160),
          modelo: clampStr(i.modelo.trim(), 200),
          chassis: clampStr(i.chassis.trim(), 160),
        }));
      const quoteRef = doc(db, 'proformaQuotes', sanitizeId(docData.id, 'PLAM'));
      try {
        const snap = await getDoc(quoteRef);
        if (snap.exists()) {
          await updateDoc(quoteRef, {
            correlativo: clampStr(docData.correlativo, 64),
            asesorNombre: clampStr(docData.asesorNombre, 160),
            estado: sanitizeProformaStatus(docData.estado),
            items: quoteItems,
            updatedAt: serverTimestamp(),
          });
        } else {
          await setDoc(quoteRef, {
            workspaceId: WORKSPACE_ID,
            proformaId: sanitizeId(docData.id, 'PLAM'),
            correlativo: clampStr(docData.correlativo, 64),
            asesorNombre: clampStr(docData.asesorNombre, 160),
            estado: sanitizeProformaStatus(docData.estado),
            items: quoteItems,
            createdByUid: clampStr(ownerUid || uid, 128),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      } catch (err) {
        console.warn('No se pudo sincronizar índice de cotizaciones:', err);
      }
    },
    [uid]
  );

  const saveLastExchangeRate = useCallback(
    async (rateStr: string) => {
      const clean = clampStr(rateStr, 64).trim();
      if (parseExchangeRate(clean) <= 0) return;
      setLastExchangeRate(clean);
      writeLocalLastExchangeRate(clean);
      if (!uid) return;
      const rateRef = doc(db, 'config', 'exchangeRate');
      try {
        const snap = await getDoc(rateRef);
        if (snap.exists()) {
          await updateDoc(rateRef, {
            tasaCambio: clean,
            updatedByUid: uid,
            updatedAt: serverTimestamp(),
          });
        } else {
          await setDoc(rateRef, {
            workspaceId: WORKSPACE_ID,
            tasaCambio: clean,
            updatedByUid: uid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      } catch {
        // Fallback local ya almacenado si las reglas restringen escritura
      }
    },
    [uid]
  );

  const flushPendingPatch = useCallback(async (): Promise<boolean> => {
    if (debounceTimerRef.current) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }

    const proformaId = pendingProformaIdRef.current;
    const rawPatch = pendingFieldsRef.current;
    if (!proformaId || Object.keys(rawPatch).length === 0) {
      setHasUnsavedChanges(false);
      return true;
    }

    const cleanPatch: Record<string, unknown> = { ...rawPatch };
    delete cleanPatch.id;
    delete cleanPatch.correlativo;
    delete cleanPatch.numeroSecuencia;
    delete cleanPatch.createdAt;
    delete cleanPatch.createdBy;
    delete cleanPatch.createdByUid;
    delete cleanPatch.workspaceId;

    if (typeof cleanPatch.clienteNombre === 'string') {
      cleanPatch.clienteNombre = clampStr(cleanPatch.clienteNombre, 240);
    }
    if (typeof cleanPatch.clienteRtn === 'string') {
      cleanPatch.clienteRtn = clampStr(cleanPatch.clienteRtn, 64);
    }
    if (typeof cleanPatch.clienteDireccion === 'string') {
      cleanPatch.clienteDireccion = clampStr(cleanPatch.clienteDireccion, 400);
    }
    if (typeof cleanPatch.observaciones === 'string') {
      cleanPatch.observaciones = clampStr(cleanPatch.observaciones, 2000);
    }
    if (typeof cleanPatch.sonManual === 'string') {
      cleanPatch.sonManual = clampStr(cleanPatch.sonManual, 500);
    }
    if (typeof cleanPatch.notaPie === 'string') {
      cleanPatch.notaPie = clampStr(cleanPatch.notaPie, 400);
    }
    if (typeof cleanPatch.aceptadaPor === 'string') {
      cleanPatch.aceptadaPor = clampStr(cleanPatch.aceptadaPor, 240);
    }
    if (typeof cleanPatch.tasaCambio === 'string') {
      cleanPatch.tasaCambio = clampStr(cleanPatch.tasaCambio, 64);
    }
    if (typeof cleanPatch.prima === 'number') {
      cleanPatch.prima = Math.max(0, Number(cleanPatch.prima) || 0);
    }
    if (typeof cleanPatch.primaPorcentaje === 'number') {
      cleanPatch.primaPorcentaje = Math.min(100, Math.max(0, Number(cleanPatch.primaPorcentaje) || 0));
    }
    if (Array.isArray(cleanPatch.items)) {
      cleanPatch.items = (cleanPatch.items as Partial<ProformaItem>[])
        .slice(0, 50)
        .map(sanitizeItem);
    }

    const updatedBy = clampStr(
      advisorRef.current.nombre || userEmail.split('@')[0] || 'Asesor',
      160
    );

    const hasEstado = 'estado' in cleanPatch;
    const nextEstado = cleanPatch.estado;
    const separatedEstado = hasEstado && Object.keys(cleanPatch).length > 1;
    if (separatedEstado) {
      delete cleanPatch.estado;
    }

    const shouldSyncQuote =
      'items' in rawPatch || 'estado' in rawPatch || 'asesorNombre' in rawPatch;

    const proformaRef = doc(db, 'proformas', proformaId);
    try {
      if (Object.keys(cleanPatch).length > 0) {
        await updateDoc(proformaRef, {
          ...cleanPatch,
          lastUpdatedBy: updatedBy,
          updatedAt: serverTimestamp(),
        });
      }
      if (separatedEstado) {
        await updateDoc(proformaRef, {
          estado: nextEstado,
          lastUpdatedBy: updatedBy,
          updatedAt: serverTimestamp(),
        });
      }
      pendingFieldsRef.current = {};
      setHasUnsavedChanges(false);
      if (
        typeof cleanPatch.tasaCambio === 'string' &&
        parseExchangeRate(cleanPatch.tasaCambio) > 0
      ) {
        void saveLastExchangeRate(cleanPatch.tasaCambio);
      }
      if (shouldSyncQuote) {
        const current = activeProformaRef.current;
        if (current && current.id === proformaId) {
          void syncProformaQuoteFromDoc(current, uid);
        } else {
          const snap = await getDoc(proformaRef);
          if (snap.exists()) {
            const raw = snap.data() as Record<string, unknown>;
            const sanitized = sanitizeProformaFromDoc(raw, snap.id);
            void syncProformaQuoteFromDoc(
              sanitized,
              String(raw.createdByUid || uid)
            );
          }
        }
      }
      return true;
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `proformas/${proformaId}`);
      return false;
    }
  }, [saveLastExchangeRate, syncProformaQuoteFromDoc, uid, userEmail]);

  const scheduleFlush = useCallback(
    (proformaId: string, fields: Record<string, unknown>, autoSave = false) => {
      if (proformaId === '__draft__') return;
      if (pendingProformaIdRef.current && pendingProformaIdRef.current !== proformaId) {
        pendingFieldsRef.current = {};
        setHasUnsavedChanges(false);
      }
      pendingProformaIdRef.current = proformaId;
      pendingFieldsRef.current = {
        ...pendingFieldsRef.current,
        ...fields,
      };
      if (debounceTimerRef.current) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      if (autoSave) {
        void flushPendingPatch();
      } else {
        setHasUnsavedChanges(true);
      }
    },
    [flushPendingPatch]
  );

  const saveActiveProformaChanges = useCallback(async (): Promise<{
    ok: boolean;
    error?: string;
  }> => {
    setUpdatingProforma(true);
    try {
      const ok = await flushPendingPatch();
      return ok
        ? { ok: true }
        : { ok: false, error: 'No se pudieron guardar los cambios en la proforma.' };
    } catch (err) {
      return {
        ok: false,
        error:
          err instanceof Error
            ? err.message
            : 'No se pudo actualizar la proforma.',
      };
    } finally {
      setUpdatingProforma(false);
    }
  }, [flushPendingPatch]);

  const discardActiveProformaChanges = useCallback(async () => {
    if (debounceTimerRef.current) {
      window.clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    const current = activeProformaRef.current;
    pendingFieldsRef.current = {};
    pendingProformaIdRef.current = null;
    setHasUnsavedChanges(false);

    if (current && current.id !== '__draft__') {
      try {
        const snap = await getDoc(doc(db, 'proformas', sanitizeId(current.id, 'PLAM')));
        if (snap.exists()) {
          const restored = sanitizeProformaFromDoc(
            snap.data() as Record<string, unknown>,
            snap.id
          );
          if (activeProformaRef.current?.id === current.id) {
            setActiveProforma(restored);
          }
        }
      } catch {
        // Ignorar error al restaurar si la proforma fue eliminada o se cerró
      }
    }
  }, []);

  useEffect(() => {
    if (!uid || !isAdmin || migrationStartedRef.current) return;
    migrationStartedRef.current = true;

    const runLegacyMigrationOnce = async () => {
      const migrationRef = doc(db, 'config', 'migration');
      let migSnap;
      try {
        migSnap = await getDoc(migrationRef);
      } catch (error) {
        handleFirestoreError(error, OperationType.GET, 'config/migration');
      }

      if (migSnap.exists() && (migSnap.data() as { migrated?: boolean }).migrated) {
        return;
      }

      type LegacyExportPayload = {
        counter?: CounterConfig;
        branding?: BrandingSettings;
        machines?: MachineCatalogItem[];
        advisors?: SavedAdvisor[];
        proformas?: ProformaDocument[];
      };

      let legacy: LegacyExportPayload = {};
      try {
        const res = await fetch('/api/legacy-export');
        if (res.ok) {
          legacy = (await res.json()) as LegacyExportPayload;
        }
      } catch {
        legacy = {};
      }

      const counterRef = doc(db, 'config', 'counter');
      const brandingRef = doc(db, 'config', 'branding');

      const [existingCounterSnap, existingBrandingSnap] = await Promise.all([
        getDoc(counterRef),
        getDoc(brandingRef),
      ]);

      const legacyProformas = Array.isArray(legacy?.proformas) ? legacy.proformas : [];
      const maxLegacySeq = legacyProformas.reduce(
        (max, p) => Math.max(max, Number(p.numeroSecuencia) || 0),
        0
      );

      const batch = writeBatch(db);

      if (!existingCounterSnap.exists()) {
        const rawCounter = legacy?.counter ?? { prefix: 'PLAM-', nextNumber: 1, padding: 5 };
        batch.set(counterRef, {
          workspaceId: WORKSPACE_ID,
          prefix: clampStr(rawCounter.prefix || 'PLAM-', 16),
          nextNumber: Math.max(Number(rawCounter.nextNumber) || 1, maxLegacySeq + 1, 1),
          padding: Math.min(8, Math.max(3, Number(rawCounter.padding) || 5)),
          updatedByUid: uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      if (!existingBrandingSnap.exists()) {
        const b = legacy?.branding ?? DEFAULT_BRANDING;
        batch.set(brandingRef, {
          workspaceId: WORKSPACE_ID,
          empresaNombre: clampStr(b.empresaNombre || DEFAULT_BRANDING.empresaNombre, 240),
          marcaComercial: clampStr(b.marcaComercial || DEFAULT_BRANDING.marcaComercial, 160),
          empresaRtn: clampStr(b.empresaRtn || DEFAULT_BRANDING.empresaRtn, 64),
          empresaDireccion: clampStr(b.empresaDireccion || DEFAULT_BRANDING.empresaDireccion, 400),
          empresaWeb: clampStr(b.empresaWeb || DEFAULT_BRANDING.empresaWeb, 160),
          notaPie: clampStr(b.notaPie ?? DEFAULT_BRANDING.notaPie, 400),
          updatedByUid: uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }

      batch.set(migrationRef, {
        workspaceId: WORKSPACE_ID,
        migrated: true,
        migratedByUid: uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      try {
        await batch.commit();
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, 'config/migration');
      }
    };

    void runLegacyMigrationOnce();
  }, [uid, isAdmin]);

  useEffect(() => {
    if (!uid) return;
    setConnectionState('connecting');

    const unsubCounter = onSnapshot(
      doc(db, 'config', 'counter'),
      (snap) => {
        setConnectionState('connected');
        if (snap.exists()) {
          const d = snap.data() as Partial<CounterConfig>;
          setCounter({
            prefix: d.prefix || 'PLAM-',
            nextNumber: Number(d.nextNumber) || 1,
            padding: Number(d.padding) || 5,
          });
        }
      },
      (err) => handleFirestoreError(err, OperationType.GET, 'config/counter')
    );

    const unsubBranding = onSnapshot(
      doc(db, 'config', 'branding'),
      (snap) => {
        if (snap.exists()) {
          const d = snap.data() as Partial<BrandingSettings>;
          setBrandingText({
            empresaNombre: d.empresaNombre ?? DEFAULT_BRANDING.empresaNombre,
            marcaComercial: d.marcaComercial ?? DEFAULT_BRANDING.marcaComercial,
            empresaRtn: d.empresaRtn ?? DEFAULT_BRANDING.empresaRtn,
            empresaDireccion: d.empresaDireccion ?? DEFAULT_BRANDING.empresaDireccion,
            empresaWeb: d.empresaWeb ?? DEFAULT_BRANDING.empresaWeb,
            notaPie: d.notaPie ?? DEFAULT_BRANDING.notaPie,
          });
        }
      },
      (err) => handleFirestoreError(err, OperationType.GET, 'config/branding')
    );

    const unsubExchangeRate = onSnapshot(
      doc(db, 'config', 'exchangeRate'),
      (snap) => {
        if (snap.exists()) {
          const d = snap.data() as { tasaCambio?: string };
          const clean = clampStr(d.tasaCambio || '', 64).trim();
          if (clean && parseExchangeRate(clean) > 0) {
            setLastExchangeRate(clean);
            writeLocalLastExchangeRate(clean);
          }
        }
      },
      () => {}
    );

    const assetsQuery = query(
      collection(db, 'brandingAssets'),
      where('workspaceId', '==', WORKSPACE_ID),
      limit(10)
    );
    const unsubAssets = onSnapshot(
      assetsQuery,
      (snap) => {
        const next = {
          logoDataUrl: '',
          selloDataUrl: '',
          bannerInferiorDataUrl: '',
        };
        for (const d of snap.docs) {
          const dataUrl = String((d.data() as { dataUrl?: string }).dataUrl || '');
          if (d.id === 'logo') next.logoDataUrl = dataUrl;
          if (d.id === 'sello') next.selloDataUrl = dataUrl;
          if (d.id === 'banner') next.bannerInferiorDataUrl = dataUrl;
        }
        setBrandingImages(next);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'brandingAssets')
    );

    const canReadMachines =
      isAdmin ||
      permissions.verCatalogoExcel ||
      permissions.crearProforma ||
      permissions.editarProforma;

    let unsubMachines: (() => void) | null = null;
    if (canReadMachines) {
      const chunksQuery = query(
        collection(db, 'machineChunks'),
        where('workspaceId', '==', WORKSPACE_ID),
        limit(30)
      );
      unsubMachines = onSnapshot(
        chunksQuery,
        (snap) => {
          const chunks = snap.docs
            .map((d) => d.data() as { chunkIndex?: number; items?: MachineCatalogItem[] })
            .sort((a, b) => (a.chunkIndex ?? 0) - (b.chunkIndex ?? 0));
          const flat: MachineCatalogItem[] = [];
          for (const c of chunks) {
            if (Array.isArray(c.items)) {
              for (const rawItem of c.items) {
                flat.push(sanitizeCatalogMachine(rawItem, flat.length));
              }
            }
          }
          setMachines(flat);
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'machineChunks')
      );
    } else {
      setMachines([]);
    }

    const unsubAdvisors = isAdmin
      ? onSnapshot(
          query(
            collection(db, 'advisors'),
            where('workspaceId', '==', WORKSPACE_ID),
            limit(100)
          ),
          (snap) => {
            const list: SavedAdvisor[] = snap.docs.map((d) => {
              const data = d.data() as Record<string, unknown>;
              return {
                id: d.id,
                nombre: String(data.nombre || ''),
                cargo: String(data.cargo || 'Asesor Comercial'),
                correo: String(data.correo || ''),
                telefono: String(data.telefono || ''),
                firmaDataUrl: String(data.firmaDataUrl || ''),
                color: String(data.color || '#dc2626'),
                updatedAt: timestampToIso(data.updatedAt),
              };
            });
            list.sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
            setAdvisors(list);
          },
          (err) => handleFirestoreError(err, OperationType.LIST, 'advisors')
        )
      : onSnapshot(
          doc(db, 'advisors', uid),
          (snap) => {
            if (!snap.exists()) {
              setAdvisors([]);
              return;
            }
            const data = snap.data() as Record<string, unknown>;
            setAdvisors([
              {
                id: snap.id,
                nombre: String(data.nombre || ''),
                cargo: String(data.cargo || 'Asesor Comercial'),
                correo: String(data.correo || ''),
                telefono: String(data.telefono || ''),
                firmaDataUrl: String(data.firmaDataUrl || ''),
                color: String(data.color || '#dc2626'),
                updatedAt: timestampToIso(data.updatedAt),
              },
            ]);
          },
          (err) => handleFirestoreError(err, OperationType.GET, `advisors/${uid}`)
        );

    const clientsQuery = query(
      collection(db, 'clients'),
      where('workspaceId', '==', WORKSPACE_ID),
      limit(300)
    );
    const unsubClients = onSnapshot(
      clientsQuery,
      (snap) => {
        const list: SavedClientRecord[] = snap.docs.map((d) => {
          const data = d.data() as Record<string, unknown>;
          return {
            id: d.id,
            nombre: String(data.nombre || ''),
            nombreNormalized: String(data.nombreNormalized || ''),
            rtn: String(data.rtn || ''),
            rtnNormalized: String(data.rtnNormalized || ''),
            direccion: String(data.direccion || ''),
            updatedAt: timestampToIso(data.updatedAt),
          };
        });
        list.sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
        setClients(list);
      },
      () => {}
    );

    const unsubSelfMember = onSnapshot(
      doc(db, 'teamMembers', uid),
      (snap) => {
        if (snap.exists()) {
          const d = snap.data() as { displayName?: string };
          if (d.displayName && d.displayName.trim()) {
            setOwnDisplayName(d.displayName.trim());
          }
        }
      },
      () => {}
    );

    return () => {
      unsubCounter();
      unsubBranding();
      unsubExchangeRate();
      unsubAssets();
      unsubMachines?.();
      unsubAdvisors();
      unsubClients();
      unsubSelfMember();
    };
  }, [
    uid,
    isAdmin,
    permissions.verCatalogoExcel,
    permissions.crearProforma,
    permissions.editarProforma,
  ]);

  useEffect(() => {
    if (!uid || !isAdmin) {
      setTeamMembers([]);
      return;
    }

    const unsubMembers = onSnapshot(
      query(collection(db, 'teamMembers'), limit(100)),
      (snap) => {
        setTeamMembers(
          snap.docs.map((d) => {
            const data = d.data() as Partial<TeamMemberRecord>;
            const memberRole: 'admin' | 'advisor' =
              data.role === 'admin' ? 'admin' : 'advisor';
            const rawPerms =
              data.permissions && typeof data.permissions === 'object'
                ? data.permissions
                : memberRole === 'admin'
                  ? FULL_PERMISSIONS
                  : DEFAULT_ADVISOR_PERMISSIONS;
            return {
              uid: d.id,
              username: String(
                data.username || String(data.email || '').split('@')[0] || d.id
              ),
              email: String(data.email || ''),
              displayName: String(data.displayName || ''),
              role: memberRole,
              authMethod: data.authMethod === 'password' ? 'password' : 'google',
              enabled: typeof data.enabled === 'boolean' ? data.enabled : true,
              mustChangePassword: Boolean(data.mustChangePassword),
              permissions: {
                ...DEFAULT_ADVISOR_PERMISSIONS,
                ...(memberRole === 'admin' ? FULL_PERMISSIONS : {}),
                ...rawPerms,
              },
            };
          })
        );
      },
      (err) => {
        console.warn('No se pudo listar teamMembers:', err.message);
        setTeamMembers([]);
      }
    );

    return () => {
      unsubMembers();
    };
  }, [uid, isAdmin]);

  useEffect(() => {
    if (!uid) return;
    setNotFound(false);

    // Suscripción ligera para detectar series/chassis ya vendidos o aceptados y bloquear su selección
    const invoicedQuery = query(
      collection(db, 'proformas'),
      where('workspaceId', '==', WORKSPACE_ID),
      where('estado', 'in', ['aceptada', 'vendida']),
      limit(200)
    );
    const unsubInvoiced = onSnapshot(
      invoicedQuery,
      (snap) => {
        const entries: InvoicedMachineEntry[] = [];
        for (const d of snap.docs) {
          const data = d.data() as {
            correlativo?: string;
            asesorNombre?: string;
            items?: Array<Partial<ProformaItem>>;
          };
          const correlativo = String(data.correlativo || d.id);
          const asesorNombre = String(data.asesorNombre || '');
          if (Array.isArray(data.items)) {
            for (const it of data.items) {
              const s = String(it.serie || '').trim().toLowerCase();
              const ch = String(it.chassis || '').trim().toLowerCase();
              if (s) {
                entries.push({
                  key: `serie:${s}`,
                  proformaId: d.id,
                  correlativo,
                  asesorNombre,
                });
              }
              if (ch) {
                entries.push({
                  key: `chassis:${ch}`,
                  proformaId: d.id,
                  correlativo,
                  asesorNombre,
                });
              }
            }
          }
        }
        setInvoicedEntries(entries);
      },
      () => {}
    );

    // Suscripción compartida (sin PII) de máquinas ya cotizadas en proformas activas de todo el equipo
    const quotesQuery = query(
      collection(db, 'proformaQuotes'),
      where('workspaceId', '==', WORKSPACE_ID),
      limit(250)
    );
    const unsubQuotes = onSnapshot(
      quotesQuery,
      (snap) => {
        const quotes: ActiveMachineQuote[] = snap.docs.map((d) => {
          const data = d.data() as Record<string, unknown>;
          const rawItems = Array.isArray(data.items)
            ? (data.items as Array<Partial<QuotedMachineRef>>)
            : [];
          return {
            proformaId: String(data.proformaId || d.id),
            correlativo: String(data.correlativo || d.id),
            asesorNombre: String(data.asesorNombre || ''),
            estado: sanitizeProformaStatus(data.estado),
            items: rawItems.map((it) => ({
              serie: String(it.serie || '').trim(),
              modelo: String(it.modelo || '').trim(),
              chassis: String(it.chassis || '').trim(),
            })),
          };
        });
        setRawProformaQuotes(quotes);
      },
      () => {}
    );

    if (room === 'directory') {
      if (!isAdmin && !permissions.verDirectorio) {
        setDirectory([]);
        setConnectionState('connected');
        return () => {
          unsubInvoiced();
          unsubQuotes();
        };
      }

      // Solo el administrador ve todas las proformas; usuarios estándar ven únicamente las suyas
      const dirQuery = isAdmin
        ? query(
            collection(db, 'proformas'),
            where('workspaceId', '==', WORKSPACE_ID),
            limit(150)
          )
        : query(
            collection(db, 'proformas'),
            where('createdByUid', '==', uid),
            limit(150)
          );

      const unsubDir = onSnapshot(
        dirQuery,
        (snap) => {
          setConnectionState('connected');
          const parsedDocs = snap.docs
            .map((d) => ({
              doc: sanitizeProformaFromDoc(d.data() as Record<string, unknown>, d.id),
              ownerUid: String((d.data() as { createdByUid?: string }).createdByUid || uid),
            }))
            .sort((a, b) => b.doc.numeroSecuencia - a.doc.numeroSecuencia);

          if (isAdmin) {
            for (const entry of parsedDocs) {
              if (
                !backfilledQuotesRef.current.has(entry.doc.id) &&
                (entry.doc.estado === 'borrador' || entry.doc.estado === 'emitida') &&
                entry.doc.items.some((i) => i.serie.trim() || i.chassis.trim())
              ) {
                backfilledQuotesRef.current.add(entry.doc.id);
                void syncProformaQuoteFromDoc(entry.doc, entry.ownerUid);
              }
            }
          }

          setDirectory(parsedDocs.map((entry) => summarizeProforma(entry.doc)));
        },
        (err) => handleFirestoreError(err, OperationType.LIST, 'proformas')
      );
      return () => {
        unsubDir();
        unsubInvoiced();
        unsubQuotes();
      };
    }

    if (room === '__draft__') {
      setNotFound(false);
      setConnectionState('connected');
      return () => {
        unsubInvoiced();
        unsubQuotes();
      };
    }

    const proformaId = sanitizeId(room, 'PLAM');
    const unsubDoc = onSnapshot(
      doc(db, 'proformas', proformaId),
      (snap) => {
        setConnectionState('connected');
        if (!snap.exists()) {
          setNotFound(true);
          setActiveProforma(null);
          return;
        }
        const rawData = snap.data() as Record<string, unknown>;
        if (!isAdmin && String(rawData.createdByUid || '') !== uid) {
          setNotFound(true);
          setActiveProforma(null);
          return;
        }
        setNotFound(false);
        const serverDoc = sanitizeProformaFromDoc(
          rawData,
          snap.id
        );
        if (
          pendingProformaIdRef.current === snap.id &&
          Object.keys(pendingFieldsRef.current).length > 0
        ) {
          setActiveProforma({
            ...serverDoc,
            ...(pendingFieldsRef.current as Partial<ProformaDocument>),
          });
        } else {
          setActiveProforma(serverDoc);
        }
      },
      (err) => handleFirestoreError(err, OperationType.GET, `proformas/${proformaId}`)
    );

    return () => {
      if (debounceTimerRef.current) {
        window.clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      pendingFieldsRef.current = {};
      pendingProformaIdRef.current = null;
      setHasUnsavedChanges(false);
      unsubDoc();
      unsubInvoiced();
      unsubQuotes();
    };
  }, [
    uid,
    room,
    isAdmin,
    permissions.verDirectorio,
    permissions.verTodasProformas,
    syncProformaQuoteFromDoc,
  ]);

  const syncAdvisorPresence = useCallback((_updated: AdvisorProfile) => {}, []);

  const patchProforma = useCallback(
    (patch: Partial<ProformaDocument>, options?: { autoSave?: boolean }) => {
      const current = activeProformaRef.current;
      if (!current) return;
      const updatedAt = new Date().toISOString();
      const updatedBy = advisorRef.current.nombre || userEmail.split('@')[0] || 'Asesor';

      setActiveProforma((prev) =>
        prev
          ? {
              ...prev,
              ...patch,
              updatedAt,
              lastUpdatedBy: updatedBy,
            }
          : prev
      );

      scheduleFlush(
        current.id,
        patch as Record<string, unknown>,
        Boolean(options?.autoSave)
      );
    },
    [scheduleFlush, userEmail]
  );

  const addItem = useCallback(
    (item: ProformaItem) => {
      const current = activeProformaRef.current;
      if (!current) return;
      if (current.items.some((i) => i.id === item.id)) return;
      const nextItems = [...current.items, item].slice(0, 50);
      const updatedAt = new Date().toISOString();
      const updatedBy = advisorRef.current.nombre || userEmail.split('@')[0] || 'Asesor';

      setActiveProforma((prev) =>
        prev ? { ...prev, items: nextItems, updatedAt, lastUpdatedBy: updatedBy } : prev
      );
      scheduleFlush(current.id, { items: nextItems }, false);
    },
    [scheduleFlush, userEmail]
  );

  const updateItem = useCallback(
    (itemId: string, patch: Partial<ProformaItem>) => {
      const current = activeProformaRef.current;
      if (!current) return;
      const nextItems = current.items.map((i) => (i.id === itemId ? { ...i, ...patch } : i));
      const updatedAt = new Date().toISOString();
      const updatedBy = advisorRef.current.nombre || userEmail.split('@')[0] || 'Asesor';

      setActiveProforma((prev) =>
        prev ? { ...prev, items: nextItems, updatedAt, lastUpdatedBy: updatedBy } : prev
      );
      scheduleFlush(current.id, { items: nextItems }, false);
    },
    [scheduleFlush, userEmail]
  );

  const deleteItem = useCallback(
    (itemId: string) => {
      const current = activeProformaRef.current;
      if (!current) return;
      const filtered = current.items.filter((i) => i.id !== itemId);
      const nextItems = filtered.length > 0 ? filtered : [createEmptyItem(`item-${Date.now()}`)];
      const updatedAt = new Date().toISOString();
      const updatedBy = advisorRef.current.nombre || userEmail.split('@')[0] || 'Asesor';

      setActiveProforma((prev) =>
        prev ? { ...prev, items: nextItems, updatedAt, lastUpdatedBy: updatedBy } : prev
      );
      scheduleFlush(current.id, { items: nextItems }, false);
    },
    [scheduleFlush, userEmail]
  );

  const setEditingField = useCallback((_field: string | null) => {}, []);

  const startNewDraftProforma = useCallback(
    (advisorData: AdvisorProfile): ProformaDocument => {
      const isGerencia = (advisorData.cargo || '').trim().toLowerCase() === 'gerencia';
      const tentativeCorrelativo = formatCorrelativo(
        counter.prefix,
        counter.nextNumber,
        counter.padding
      );
      const nowIso = new Date().toISOString();
      const draft: ProformaDocument = {
        id: '__draft__',
        correlativo: tentativeCorrelativo,
        numeroSecuencia: counter.nextNumber,
        fecha: getTodayFormatted(),
        estado: 'borrador',
        asesorNombre: clampStr(advisorData.nombre, 160),
        asesorCargo: clampStr(advisorData.cargo || 'Asesor Comercial', 120),
        asesorCorreo: clampStr(advisorData.correo, 200),
        asesorTelefono: clampStr(advisorData.telefono, 64),
        asesorFirmaDataUrl: isGerencia ? '' : advisorData.firmaDataUrl,
        mostrarSelloEmpresa: true,
        aceptadaPor: '',
        logoDataUrl: '',
        selloDataUrl: '',
        bannerInferiorDataUrl: '',
        empresaNombre: branding.empresaNombre,
        marcaComercial: branding.marcaComercial,
        empresaRtn: branding.empresaRtn,
        empresaDireccion: branding.empresaDireccion,
        empresaWeb: branding.empresaWeb,
        clienteNombre: '',
        clienteRtn: '',
        clienteDireccion: '',
        ordenCompraExenta: '',
        constanciaRegistroExonerada: '',
        registroSag: '',
        items: [createEmptyItem(`item-${Date.now()}`)],
        moneda: 'L',
        tasaCambio: lastExchangeRate || '',
        descuentoRebaja: 0,
        prima: 0,
        primaModo: 'monto',
        primaPorcentaje: 0,
        observaciones: '',
        sonManual: '',
        notaPie: branding.notaPie,
        createdAt: nowIso,
        updatedAt: nowIso,
        createdBy: clampStr(advisorData.nombre || userEmail.split('@')[0] || 'Asesor', 160),
        lastUpdatedBy: clampStr(advisorData.nombre || userEmail.split('@')[0] || 'Asesor', 160),
      };
      setNotFound(false);
      setActiveProforma(draft);
      return draft;
    },
    [branding, counter.nextNumber, counter.padding, counter.prefix, lastExchangeRate, userEmail]
  );

  const createProforma = useCallback(
    async (
      advisorData: AdvisorProfile,
      draftSource?: ProformaDocument | null
    ): Promise<ProformaDocument> => {
      const source = draftSource && draftSource.id === '__draft__' ? draftSource : null;
      const effectiveCargo = source ? source.asesorCargo : advisorData.cargo;
      const effectiveFirma = source ? source.asesorFirmaDataUrl : advisorData.firmaDataUrl;
      const isGerencia = (effectiveCargo || '').trim().toLowerCase() === 'gerencia';
      const compressedFirma =
        !isGerencia && effectiveFirma
          ? await compressImageDataUrl(effectiveFirma, {
              maxWidth: 720,
              maxHeight: 260,
              maxLength: 240000,
              preserveTransparency: true,
            }).catch(() => effectiveFirma.slice(0, 240000))
          : '';

      const counterRef = doc(db, 'config', 'counter');
      let createdDoc: ProformaDocument;

      try {
        createdDoc = await runTransaction(db, async (tx): Promise<ProformaDocument> => {
          // Lee siempre el contador actual en Firestore: si otro usuario registró una proforma
          // mientras se llenaba el formulario, automáticamente avanza al siguiente número libre.
          const counterSnap = await tx.get(counterRef);
          const counterData = counterSnap.exists()
            ? (counterSnap.data() as Partial<CounterConfig>)
            : { prefix: 'PLAM-', nextNumber: 1, padding: 5 };

          const prefix = clampStr(counterData.prefix || 'PLAM-', 16);
          const padding = Math.min(8, Math.max(3, Number(counterData.padding) || 5));
          let seq = Math.max(1, Number(counterData.nextNumber) || 1);
          let correlativo = formatCorrelativo(prefix, seq, padding);

          for (let i = 0; i < 25; i += 1) {
            const existingSnap = await tx.get(doc(db, 'proformas', correlativo));
            if (!existingSnap.exists()) break;
            seq += 1;
            correlativo = formatCorrelativo(prefix, seq, padding);
          }

          if (!counterSnap.exists()) {
            tx.set(counterRef, {
              workspaceId: WORKSPACE_ID,
              prefix,
              nextNumber: seq + 1,
              padding,
              updatedByUid: uid,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          } else {
            tx.update(counterRef, {
              nextNumber: seq + 1,
              updatedByUid: uid,
              updatedAt: serverTimestamp(),
            });
          }

          const nowIso = new Date().toISOString();
          const finalDoc: ProformaDocument = {
            id: correlativo,
            correlativo,
            numeroSecuencia: seq,
            fecha: source?.fecha || getTodayFormatted(),
            estado: source?.estado || 'borrador',
            asesorNombre: clampStr(source?.asesorNombre || advisorData.nombre, 160),
            asesorCargo: clampStr(effectiveCargo || 'Asesor Comercial', 120),
            asesorCorreo: clampStr(source?.asesorCorreo ?? advisorData.correo, 200),
            asesorTelefono: clampStr(source?.asesorTelefono ?? advisorData.telefono, 64),
            asesorFirmaDataUrl: compressedFirma,
            mostrarSelloEmpresa: source ? source.mostrarSelloEmpresa : true,
            aceptadaPor: clampStr(source?.aceptadaPor || '', 240),
            logoDataUrl: '',
            selloDataUrl: '',
            bannerInferiorDataUrl: '',
            empresaNombre: source?.empresaNombre || branding.empresaNombre,
            marcaComercial: source?.marcaComercial || branding.marcaComercial,
            empresaRtn: source?.empresaRtn || branding.empresaRtn,
            empresaDireccion: source?.empresaDireccion || branding.empresaDireccion,
            empresaWeb: source?.empresaWeb || branding.empresaWeb,
            clienteNombre: clampStr(source?.clienteNombre || '', 240),
            clienteRtn: clampStr(source?.clienteRtn || '', 64),
            clienteDireccion: clampStr(source?.clienteDireccion || '', 400),
            ordenCompraExenta: clampStr(source?.ordenCompraExenta || '', 128),
            constanciaRegistroExonerada: clampStr(source?.constanciaRegistroExonerada || '', 128),
            registroSag: clampStr(source?.registroSag || '', 128),
            items: source?.items?.length ? source.items : [createEmptyItem(`item-${Date.now()}`)],
            moneda: source?.moneda === '$' ? '$' : 'L',
            tasaCambio: clampStr(source?.tasaCambio || '', 64),
            descuentoRebaja: 0,
            prima: Math.max(0, Number(source?.prima) || 0),
            primaModo: source?.primaModo === 'porcentaje' ? 'porcentaje' : 'monto',
            primaPorcentaje: Math.min(100, Math.max(0, Number(source?.primaPorcentaje) || 0)),
            observaciones: clampStr(source?.observaciones || '', 2000),
            sonManual: clampStr(source?.sonManual || '', 500),
            notaPie: source?.notaPie ?? branding.notaPie,
            createdAt: nowIso,
            updatedAt: nowIso,
            createdBy: clampStr(
              source?.asesorNombre || advisorData.nombre || userEmail.split('@')[0] || 'Asesor',
              160
            ),
            lastUpdatedBy: clampStr(
              source?.asesorNombre || advisorData.nombre || userEmail.split('@')[0] || 'Asesor',
              160
            ),
          };

          tx.set(
            doc(db, 'proformas', correlativo),
            buildProformaWritePayload(finalDoc, uid, true)
          );
          return finalDoc;
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, 'proformas');
      }

      if (parseExchangeRate(createdDoc.tasaCambio) > 0) {
        void saveLastExchangeRate(createdDoc.tasaCambio);
      }
      void syncProformaQuoteFromDoc(createdDoc, uid);
      setActiveProforma(createdDoc);
      return createdDoc;
    },
    [branding, saveLastExchangeRate, syncProformaQuoteFromDoc, uid, userEmail]
  );

  const getProformaById = useCallback(async (id: string): Promise<ProformaDocument | null> => {
    const cleanId = sanitizeId(id, 'PLAM');
    try {
      const snap = await getDoc(doc(db, 'proformas', cleanId));
      if (!snap.exists()) return null;
      const rawData = snap.data() as Record<string, unknown>;
      if (!isAdmin && String(rawData.createdByUid || '') !== uid) {
        return null;
      }
      return sanitizeProformaFromDoc(rawData, snap.id);
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, `proformas/${cleanId}`);
    }
  }, [isAdmin, uid]);

  const deleteProforma = useCallback(async (id: string) => {
    const cleanId = sanitizeId(id, 'PLAM');
    try {
      await deleteDoc(doc(db, 'proformas', cleanId));
      try {
        await deleteDoc(doc(db, 'proformaQuotes', cleanId));
      } catch {
        // Ignore if quote index doesn't exist
      }
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `proformas/${cleanId}`);
    }
  }, []);

  const saveCounter = useCallback(
    async (next: CounterConfig): Promise<{ ok: boolean; error?: string }> => {
      if (!isAdmin) {
        return {
          ok: false,
          error: 'Solo un administrador puede reconfigurar el prefijo o reiniciar el contador.',
        };
      }
      const prefix = clampStr(next.prefix.trim().toUpperCase() || 'PLAM-', 16);
      const padding = Math.min(8, Math.max(3, Math.floor(Number(next.padding) || 5)));
      const nextNumber = Math.max(1, Math.floor(Number(next.nextNumber) || 1));
      const candidate = formatCorrelativo(prefix, nextNumber, padding);

      try {
        const existingSnap = await getDoc(doc(db, 'proformas', candidate));
        if (existingSnap.exists()) {
          return {
            ok: false,
            error: `El correlativo ${candidate} ya existe. Elige un número mayor disponible.`,
          };
        }

        const counterRef = doc(db, 'config', 'counter');
        const counterSnap = await getDoc(counterRef);
        if (!counterSnap.exists()) {
          await setDoc(counterRef, {
            workspaceId: WORKSPACE_ID,
            prefix,
            nextNumber,
            padding,
            updatedByUid: uid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } else {
          await updateDoc(counterRef, {
            prefix,
            nextNumber,
            padding,
            updatedByUid: uid,
            updatedAt: serverTimestamp(),
          });
        }
        return { ok: true };
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, 'config/counter');
      }
    },
    [isAdmin, uid]
  );

  const saveBranding = useCallback(
    async (next: BrandingSettings) => {
      const cleanLogo = next.logoDataUrl
        ? await compressImageDataUrl(next.logoDataUrl, {
            maxWidth: 720,
            maxHeight: 300,
            maxLength: 380000,
            preserveTransparency: true,
          })
        : '';
      const cleanSello = next.selloDataUrl
        ? await compressImageDataUrl(next.selloDataUrl, {
            maxWidth: 500,
            maxHeight: 500,
            maxLength: 380000,
            preserveTransparency: true,
          })
        : '';
      const cleanBanner = next.bannerInferiorDataUrl
        ? await compressImageDataUrl(next.bannerInferiorDataUrl, {
            maxWidth: 1400,
            maxHeight: 180,
            maxLength: 380000,
            preserveTransparency: true,
          })
        : '';

      const brandingRef = doc(db, 'config', 'branding');
      const [brandingSnap, logoSnap, selloSnap, bannerSnap] = await Promise.all([
        getDoc(brandingRef),
        getDoc(doc(db, 'brandingAssets', 'logo')),
        getDoc(doc(db, 'brandingAssets', 'sello')),
        getDoc(doc(db, 'brandingAssets', 'banner')),
      ]);

      const batch = writeBatch(db);
      const textFields = {
        empresaNombre: clampStr(next.empresaNombre, 240),
        marcaComercial: clampStr(next.marcaComercial, 160),
        empresaRtn: clampStr(next.empresaRtn, 64),
        empresaDireccion: clampStr(next.empresaDireccion, 400),
        empresaWeb: clampStr(next.empresaWeb, 160),
        notaPie: clampStr(next.notaPie, 400),
        updatedByUid: uid,
        updatedAt: serverTimestamp(),
      };

      if (!brandingSnap.exists()) {
        batch.set(brandingRef, {
          workspaceId: WORKSPACE_ID,
          ...textFields,
          createdAt: serverTimestamp(),
        });
      } else {
        batch.update(brandingRef, textFields);
      }

      const assetUpdates: Array<['logo' | 'sello' | 'banner', string, boolean]> = [
        ['logo', cleanLogo, logoSnap.exists()],
        ['sello', cleanSello, selloSnap.exists()],
        ['banner', cleanBanner, bannerSnap.exists()],
      ];

      for (const [assetId, dataUrl, exists] of assetUpdates) {
        const assetRef = doc(db, 'brandingAssets', assetId);
        if (!exists) {
          batch.set(assetRef, {
            workspaceId: WORKSPACE_ID,
            dataUrl,
            updatedByUid: uid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } else {
          batch.update(assetRef, {
            dataUrl,
            updatedByUid: uid,
            updatedAt: serverTimestamp(),
          });
        }
      }

      try {
        await batch.commit();
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, 'config/branding');
      }
    },
    [uid]
  );

  const saveMachines = useCallback(
    async (nextMachines: MachineCatalogItem[], mode: 'replace' | 'append') => {
      const sanitized: MachineCatalogItem[] = nextMachines.map((m, idx) =>
        sanitizeCatalogMachine(m, idx)
      );

      let merged = sanitized;
      if (mode === 'append') {
        const byKey = new Map<string, MachineCatalogItem>();
        for (const item of machines) {
          byKey.set(`${item.modelo.toLowerCase()}::${item.serie.toLowerCase()}`, item);
        }
        for (const item of sanitized) {
          const key = `${item.modelo.toLowerCase()}::${item.serie.toLowerCase()}`;
          const prev = byKey.get(key);
          byKey.set(key, {
            ...item,
            vendidaManual: item.vendidaManual || Boolean(prev?.vendidaManual),
            vendidaNota: item.vendidaManual ? item.vendidaNota : prev?.vendidaNota || '',
            vendidaFecha: item.vendidaManual ? item.vendidaFecha : prev?.vendidaFecha || '',
            vendidaPor: item.vendidaManual ? item.vendidaPor : prev?.vendidaPor || '',
          });
        }
        merged = Array.from(byKey.values());
      }

      try {
        const existingSnap = await getDocs(
          query(
            collection(db, 'machineChunks'),
            where('workspaceId', '==', WORKSPACE_ID),
            limit(50)
          )
        );
        const existingIds = new Set(existingSnap.docs.map((d) => d.id));
        const totalChunks = Math.ceil(merged.length / MACHINE_CHUNK_SIZE);

        const batch = writeBatch(db);
        for (let chunkIndex = 0; chunkIndex < totalChunks; chunkIndex += 1) {
          const chunkId = `chunk_${String(chunkIndex).padStart(3, '0')}`;
          const slice = merged.slice(
            chunkIndex * MACHINE_CHUNK_SIZE,
            (chunkIndex + 1) * MACHINE_CHUNK_SIZE
          );
          const chunkRef = doc(db, 'machineChunks', chunkId);
          if (existingIds.has(chunkId)) {
            batch.update(chunkRef, {
              chunkIndex,
              items: slice,
              updatedByUid: uid,
              updatedAt: serverTimestamp(),
            });
          } else {
            batch.set(chunkRef, {
              workspaceId: WORKSPACE_ID,
              chunkIndex,
              items: slice,
              updatedByUid: uid,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
        }

        for (const oldDoc of existingSnap.docs) {
          const idx = Number(oldDoc.id.replace('chunk_', ''));
          if (!Number.isFinite(idx) || idx >= totalChunks) {
            batch.delete(oldDoc.ref);
          }
        }

        await batch.commit();
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, 'machineChunks');
      }
    },
    [machines, uid]
  );

  const toggleMachineManualSale = useCallback(
    async (
      machineId: string,
      sold: boolean,
      nota?: string
    ): Promise<{ ok: boolean; error?: string }> => {
      if (!uid) {
        return { ok: false, error: 'Sesión no autenticada.' };
      }
      try {
        const chunksSnap = await getDocs(
          query(
            collection(db, 'machineChunks'),
            where('workspaceId', '==', WORKSPACE_ID),
            limit(50)
          )
        );

        let targetChunkRef = null;
        let targetChunkIndex = 0;
        let updatedItems: MachineCatalogItem[] | null = null;

        for (const chunkDoc of chunksSnap.docs) {
          const data = chunkDoc.data() as {
            chunkIndex?: number;
            items?: Array<Partial<MachineCatalogItem>>;
          };
          const items = Array.isArray(data.items)
            ? data.items.map((it, idx) => sanitizeCatalogMachine(it, idx))
            : [];
          const foundIdx = items.findIndex((it) => it.id === machineId);
          if (foundIdx !== -1) {
            targetChunkRef = chunkDoc.ref;
            targetChunkIndex = Number(data.chunkIndex) || 0;
            items[foundIdx] = {
              ...items[foundIdx],
              vendidaManual: sold,
              vendidaNota: sold ? clampStr((nota || '').trim(), 240) : '',
              vendidaFecha: sold ? getTodayFormatted() : '',
              vendidaPor: sold
                ? clampStr(advisorRef.current.nombre || userEmail || 'Asesor', 160)
                : '',
            };
            updatedItems = items;
            break;
          }
        }

        if (!targetChunkRef || !updatedItems) {
          return {
            ok: false,
            error: 'No se encontró la máquina seleccionada en el inventario.',
          };
        }

        await updateDoc(targetChunkRef, {
          chunkIndex: targetChunkIndex,
          items: updatedItems,
          updatedByUid: uid,
          updatedAt: serverTimestamp(),
        });
        return { ok: true };
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, 'machineChunks');
        return {
          ok: false,
          error: 'No se pudo actualizar el estado de venta en el catálogo.',
        };
      }
    },
    [uid, userEmail]
  );

  const clearMachines = useCallback(async () => {
    try {
      const snap = await getDocs(
        query(
          collection(db, 'machineChunks'),
          where('workspaceId', '==', WORKSPACE_ID),
          limit(50)
        )
      );
      const batch = writeBatch(db);
      for (const d of snap.docs) {
        batch.delete(d.ref);
      }
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, 'machineChunks');
    }
  }, []);

  const saveAdvisorProfile = useCallback(
    async (payload: Omit<SavedAdvisor, 'updatedAt'>): Promise<SavedAdvisor> => {
      const requestedId = isAdmin ? payload.id || uid || `adv-${Date.now()}` : uid;
      const id = sanitizeId(requestedId, 'adv');
      const compressedFirma = payload.firmaDataUrl
        ? await compressImageDataUrl(payload.firmaDataUrl, {
            maxWidth: 720,
            maxHeight: 260,
            maxLength: 240000,
            preserveTransparency: true,
          })
        : '';

      const advRef = doc(db, 'advisors', id);
      const cleanFields = {
        nombre: clampStr(payload.nombre.trim(), 160),
        cargo: clampStr(payload.cargo.trim() || 'Asesor Comercial', 120),
        correo: clampStr(payload.correo.trim(), 200),
        telefono: clampStr(payload.telefono.trim(), 64),
        firmaDataUrl: clampStr(compressedFirma, 300000),
        color: clampStr(payload.color || '#dc2626', 32),
        updatedAt: serverTimestamp(),
      };

      try {
        const snap = await getDoc(advRef);
        if (!snap.exists()) {
          await setDoc(advRef, {
            workspaceId: WORKSPACE_ID,
            id,
            ownerUid: id === uid ? uid : uid,
            ...cleanFields,
            createdAt: serverTimestamp(),
          });
        } else {
          await updateDoc(
            advRef,
            id === uid ? { ...cleanFields, ownerUid: uid } : cleanFields
          );
        }
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, `advisors/${id}`);
      }

      if (id === uid && cleanFields.nombre) {
        try {
          const memberSnap = await getDoc(doc(db, 'teamMembers', uid));
          if (memberSnap.exists()) {
            await updateDoc(doc(db, 'teamMembers', uid), {
              displayName: cleanFields.nombre,
              mustChangePassword: Boolean(memberSnap.data()?.mustChangePassword),
              updatedAt: serverTimestamp(),
            });
          }
        } catch {
          // Ignore
        }
      }

      return {
        id,
        nombre: cleanFields.nombre,
        cargo: cleanFields.cargo,
        correo: cleanFields.correo,
        telefono: cleanFields.telefono,
        firmaDataUrl: cleanFields.firmaDataUrl,
        color: cleanFields.color,
        updatedAt: new Date().toISOString(),
      };
    },
    [isAdmin, uid]
  );

  const deleteSavedAdvisor = useCallback(async (id: string) => {
    if (!isAdmin) return;
    const cleanId = sanitizeId(id, 'adv');
    try {
      await deleteDoc(doc(db, 'advisors', cleanId));
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `advisors/${cleanId}`);
    }
  }, [isAdmin]);

  const saveAdminCredentials = useCallback(
    async (input: {
      username: string;
      password: string;
      currentPassword?: string;
    }): Promise<{ ok: boolean; error?: string }> => {
      if (!isAdmin || !auth.currentUser) {
        return {
          ok: false,
          error: 'Solo el administrador principal puede configurar estas credenciales.',
        };
      }
      const cleanUsername = input.username
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9._-]/g, '')
        .slice(0, 80);
      if (!cleanUsername) {
        return {
          ok: false,
          error: 'Ingresa un nombre de usuario válido (letras, números, punto o guion).',
        };
      }
      if (!input.password || input.password.length < 6) {
        return {
          ok: false,
          error: 'La contraseña debe tener al menos 6 caracteres.',
        };
      }

      const linked = await linkOrUpdateAdminPassword(
        auth.currentUser,
        input.password,
        input.currentPassword
      );
      if (!linked.ok) {
        return linked;
      }

      setSavedAdminUsernameAlias(cleanUsername);

      const memberRef = doc(db, 'teamMembers', uid);
      try {
        const snap = await getDoc(memberRef);
        if (snap.exists()) {
          await updateDoc(memberRef, {
            username: cleanUsername,
            authMethod: 'password',
            updatedAt: serverTimestamp(),
          });
        } else {
          await setDoc(memberRef, {
            uid,
            username: cleanUsername,
            email: clampStr(
              (auth.currentUser.email || BOOTSTRAP_ADMIN_EMAIL).toLowerCase(),
              200
            ),
            displayName: clampStr(
              auth.currentUser.displayName || 'Administrador',
              160
            ),
            role: 'admin',
            authMethod: 'password',
            enabled: true,
            mustChangePassword: false,
            permissions: FULL_PERMISSIONS,
            createdByUid: uid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, `teamMembers/${uid}`);
      }

      try {
        const adminAdvRef = doc(db, 'advisors', uid);
        const adminAdvSnap = await getDoc(adminAdvRef);
        if (!adminAdvSnap.exists()) {
          await setDoc(adminAdvRef, {
            workspaceId: WORKSPACE_ID,
            id: uid,
            ownerUid: uid,
            nombre: clampStr(
              advisorRef.current.nombre || auth.currentUser.displayName || 'Administrador',
              160
            ),
            cargo: clampStr(advisorRef.current.cargo || 'Asesor Comercial', 120),
            correo: clampStr(
              (auth.currentUser.email || BOOTSTRAP_ADMIN_EMAIL).toLowerCase(),
              200
            ),
            telefono: clampStr(advisorRef.current.telefono || '', 64),
            firmaDataUrl: clampStr(advisorRef.current.firmaDataUrl || '', 300000),
            color: clampStr(advisorRef.current.color || '#dc2626', 32),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      } catch {
        // Ignore
      }

      return { ok: true };
    },
    [isAdmin, uid]
  );

  const createTeamUser = useCallback(
    async (
      input: CreateTeamUserInput
    ): Promise<{
      ok: boolean;
      error?: string;
      uid?: string;
      username?: string;
      authEmail?: string;
    }> => {
      if (!isAdmin) {
        return {
          ok: false,
          error: 'Solo el administrador puede crear usuarios.',
        };
      }
      const { authEmail, username } = resolveAuthEmail(input.identifier);
      if (!authEmail || !username) {
        return {
          ok: false,
          error: 'Ingresa un nombre de usuario o correo válido.',
        };
      }
      const adminPrefix = BOOTSTRAP_ADMIN_EMAIL.split('@')[0].toLowerCase();
      if (
        authEmail === BOOTSTRAP_ADMIN_EMAIL.toLowerCase() ||
        username.toLowerCase() === adminPrefix
      ) {
        return {
          ok: false,
          error:
            'Ese usuario está reservado para el administrador único. Configúralo en "Mi acceso de Administrador".',
        };
      }
      if (
        teamMembers.some(
          (m) =>
            m.username.toLowerCase() === username.toLowerCase() ||
            m.email.toLowerCase() === authEmail.toLowerCase()
        )
      ) {
        return {
          ok: false,
          error: 'Ya existe un usuario registrado con ese nombre de usuario o correo.',
        };
      }
      if (!input.password || input.password.length < 6) {
        return {
          ok: false,
          error: 'La contraseña debe tener al menos 6 caracteres.',
        };
      }
      if (!input.displayName.trim()) {
        return {
          ok: false,
          error: 'Ingresa el nombre completo del usuario.',
        };
      }

      let createdUid = '';
      try {
        const res = await createAuthAccountAsAdmin(authEmail, input.password);
        createdUid = res.uid;
      } catch (err) {
        const code =
          err && typeof err === 'object' && 'code' in err
            ? String((err as { code?: string }).code || '')
            : '';
        if (code.includes('auth/operation-not-allowed')) {
          return {
            ok: false,
            error:
              'Debes habilitar "Correo electrónico/contraseña" en Firebase Console → Authentication → Sign-in method para crear usuarios con contraseña.',
          };
        }
        if (code.includes('auth/email-already-in-use')) {
          return {
            ok: false,
            error:
              'Ya existe una cuenta registrada con ese usuario o correo en Firebase Authentication.',
          };
        }
        if (code.includes('auth/weak-password')) {
          return {
            ok: false,
            error: 'La contraseña es muy débil. Usa al menos 6 caracteres.',
          };
        }
        if (code.includes('auth/invalid-email')) {
          return {
            ok: false,
            error: 'El usuario contiene caracteres no válidos. Usa letras, números, punto o guion.',
          };
        }
        return {
          ok: false,
          error: 'No se pudo crear la cuenta en Firebase Authentication.',
        };
      }

      try {
        const cleanDisplayName = clampStr(input.displayName.trim(), 160);
        const cleanCorreo = authEmail.endsWith('@platino.local')
          ? ''
          : clampStr(authEmail, 200);
        const batch = writeBatch(db);

        batch.set(doc(db, 'teamMembers', createdUid), {
          uid: createdUid,
          username: clampStr(username, 80),
          email: clampStr(authEmail, 200),
          displayName: cleanDisplayName,
          role: 'advisor',
          authMethod: 'password',
          enabled: true,
          mustChangePassword: input.mustChangePassword,
          permissions: input.permissions,
          createdByUid: uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        batch.set(doc(db, 'advisors', createdUid), {
          workspaceId: WORKSPACE_ID,
          id: createdUid,
          ownerUid: createdUid,
          nombre: cleanDisplayName,
          cargo: 'Asesor Comercial',
          correo: cleanCorreo,
          telefono: '',
          firmaDataUrl: '',
          color: '#dc2626',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        await batch.commit();
      } catch (error) {
        handleFirestoreError(
          error,
          OperationType.CREATE,
          `teamMembers/${createdUid}`
        );
      }

      return { ok: true, uid: createdUid, username, authEmail };
    },
    [isAdmin, teamMembers, uid]
  );

  const toggleUserEnabled = useCallback(
    async (targetUid: string, nextEnabled: boolean): Promise<{ ok: boolean; error?: string }> => {
      if (!isAdmin) {
        return { ok: false, error: 'Solo el administrador puede habilitar o deshabilitar usuarios.' };
      }
      if (targetUid === uid && !nextEnabled) {
        return { ok: false, error: 'No puedes deshabilitar tu propio usuario administrador.' };
      }
      try {
        await updateDoc(doc(db, 'teamMembers', targetUid), {
          enabled: nextEnabled,
          updatedAt: serverTimestamp(),
        });
        return { ok: true };
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, `teamMembers/${targetUid}`);
      }
    },
    [isAdmin, uid]
  );

  const updateUserAccess = useCallback(
    async (
      targetUid: string,
      nextPermissions: UserPermissions
    ): Promise<{ ok: boolean; error?: string }> => {
      if (!isAdmin) {
        return { ok: false, error: 'Solo el administrador puede modificar permisos.' };
      }
      const existingMember = teamMembers.find((m) => m.uid === targetUid);
      if (targetUid === uid || existingMember?.role === 'admin') {
        return {
          ok: false,
          error: 'Los permisos del administrador único no se duplican ni se restringen.',
        };
      }

      try {
        await updateDoc(doc(db, 'teamMembers', targetUid), {
          permissions: nextPermissions,
          updatedAt: serverTimestamp(),
        });
        return { ok: true };
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, `teamMembers/${targetUid}`);
      }
    },
    [isAdmin, teamMembers, uid]
  );

  const resetUserPasswordEmail = useCallback(
    async (email: string): Promise<{ ok: boolean; error?: string }> => {
      try {
        await sendUserPasswordReset(email);
        return { ok: true };
      } catch (err) {
        const code =
          err && typeof err === 'object' && 'code' in err
            ? String((err as { code?: string }).code || '')
            : '';
        if (code.includes('auth/operation-not-allowed')) {
          return {
            ok: false,
            error:
              'Habilita "Correo electrónico/contraseña" en Firebase Console → Authentication → Sign-in method.',
          };
        }
        return {
          ok: false,
          error:
            err instanceof Error
              ? err.message
              : 'No se pudo enviar el enlace de restablecimiento.',
        };
      }
    },
    []
  );

  return {
    connectionState,
    activeProforma,
    setActiveProforma,
    notFound,
    presence,
    directory,
    counter,
    branding,
    machines,
    invoicedEntries,
    invoicedMachineKeys,
    activeMachineQuotes,
    advisors,
    clients,
    teamMembers,
    ownDisplayName,
    lastExchangeRate,
    saveLastExchangeRate,
    syncAdvisorPresence,
    patchProforma,
    addItem,
    updateItem,
    deleteItem,
    setEditingField,
    startNewDraftProforma,
    createProforma,
    getProformaById,
    deleteProforma,
    saveCounter,
    saveBranding,
    saveMachines,
    toggleMachineManualSale,
    clearMachines,
    saveAdvisorProfile,
    deleteSavedAdvisor,
    upsertClientRecord,
    deleteSavedClient,
    saveAdminCredentials,
    createTeamUser,
    toggleUserEnabled,
    updateUserAccess,
    resetUserPasswordEmail,
    flushPendingPatch,
    hasUnsavedChanges,
    updatingProforma,
    saveActiveProformaChanges,
    discardActiveProformaChanges,
  };
}
