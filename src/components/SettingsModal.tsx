import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Ban,
  Check,
  Copy,
  Download,
  Eraser,
  Eye,
  EyeOff,
  FileSpreadsheet,
  Image as ImageIcon,
  KeyRound,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  Upload,
  UserCheck,
  UserPlus,
  X,
} from 'lucide-react';
import * as XLSX from 'xlsx';
import { isSyntheticLoginEmail } from '../firebase.ts';
import type {
  CreateTeamUserInput,
  SavedClientRecord,
  TeamMemberRecord,
} from '../hooks/useProformaSync.ts';
import {
  DEFAULT_ADVISOR_PERMISSIONS,
  DEFAULT_BRANDING,
  formatMoney,
  FULL_PERMISSIONS,
  isCatalogMachineManualOrStatusSold,
  READONLY_PERMISSIONS,
  type AdvisorProfile,
  type BrandingSettings,
  type InvoicedMachineEntry,
  type MachineCatalogItem,
  type SavedAdvisor,
  type UserPermissions,
} from '../shared/proforma.ts';
import {
  drawImageContainInCanvas,
  normalizeSignatureDataUrl,
} from '../utils/signatureUtils.ts';
import { compressImageDataUrl } from '../utils/imageCompression.ts';

export type SettingsTab = 'advisor' | 'clients' | 'branding' | 'excel' | 'team';

const PERMISSION_LABELS: Array<{
  key: keyof UserPermissions;
  label: string;
  group: 'proformas' | 'ajustes';
}> = [
  { key: 'verDirectorio', label: 'Ver listado / consulta de proformas', group: 'proformas' },
  { key: 'verTodasProformas', label: 'Ver proformas de todo el equipo (si no, solo las propias)', group: 'proformas' },
  { key: 'crearProforma', label: 'Crear nuevas proformas', group: 'proformas' },
  { key: 'editarProforma', label: 'Editar proformas', group: 'proformas' },
  { key: 'eliminarProforma', label: 'Eliminar proformas', group: 'proformas' },
  { key: 'exportarPdf', label: 'Visualizar y exportar PDF', group: 'proformas' },
  { key: 'verAjustesAsesores', label: 'Gestionar perfiles y firmas de asesores', group: 'ajustes' },
  { key: 'verAjustesMarca', label: 'Editar logo, sello, barra y datos de empresa', group: 'ajustes' },
  { key: 'verCatalogoExcel', label: 'Subir y administrar catálogo Excel', group: 'ajustes' },
  { key: 'verContador', label: 'Ver módulo de contador correlativo', group: 'ajustes' },
];

function generateRandomPassword(length = 10): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789!@#$';
  let result = '';
  const randomValues = new Uint32Array(length);
  window.crypto.getRandomValues(randomValues);
  for (let i = 0; i < length; i += 1) {
    result += chars[randomValues[i] % chars.length];
  }
  return result;
}

interface SettingsModalProps {
  open: boolean;
  initialTab?: SettingsTab;
  branding: BrandingSettings;
  machines: MachineCatalogItem[];
  invoicedEntries?: InvoicedMachineEntry[];
  advisors: SavedAdvisor[];
  clients?: SavedClientRecord[];
  currentAdvisor: AdvisorProfile;
  currentUserUid: string;
  currentUsername: string;
  currentUserEmail: string;
  hasLinkedPassword: boolean;
  hasActiveProforma: boolean;
  isAdmin: boolean;
  permissions: UserPermissions;
  teamMembers: TeamMemberRecord[];
  onClose: () => void;
  onSaveBranding: (next: BrandingSettings) => Promise<void>;
  onSaveMachines: (
    next: MachineCatalogItem[],
    mode: 'replace' | 'append'
  ) => Promise<void>;
  onToggleMachineManualSale?: (
    machineId: string,
    sold: boolean,
    nota?: string
  ) => Promise<{ ok: boolean; error?: string }>;
  onClearMachines: () => Promise<void>;
  onSaveAdvisorProfile: (
    payload: Omit<SavedAdvisor, 'updatedAt'>,
    applyToCurrentProforma: boolean
  ) => Promise<void>;
  onSelectSavedAdvisor: (
    saved: SavedAdvisor,
    applyToCurrentProforma: boolean
  ) => void;
  onDeleteSavedAdvisor: (id: string) => Promise<void>;
  onSaveClient?: (input: { id?: string; nombre: string; rtn: string; direccion: string }) => Promise<{ ok: boolean; error?: string }>;
  onDeleteClient?: (id: string) => Promise<void>;
  onSaveAdminCredentials: (input: {
    username: string;
    password: string;
    currentPassword?: string;
  }) => Promise<{ ok: boolean; error?: string }>;
  onCreateTeamUser: (input: CreateTeamUserInput) => Promise<{
    ok: boolean;
    error?: string;
    uid?: string;
    username?: string;
    authEmail?: string;
  }>;
  onToggleUserEnabled: (
    uid: string,
    enabled: boolean
  ) => Promise<{ ok: boolean; error?: string }>;
  onUpdateUserAccess: (
    uid: string,
    permissions: UserPermissions
  ) => Promise<{ ok: boolean; error?: string }>;
  onResetUserPasswordEmail: (
    email: string
  ) => Promise<{ ok: boolean; error?: string }>;
}

const PRESET_COLORS = ['#dc2626', '#2563eb', '#059669', '#d97706', '#7c3aed', '#0f172a'];

function normalizeHeader(h: string): string {
  return h
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, '');
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(new Error('No se pudo leer la imagen'));
    reader.readAsDataURL(file);
  });
}

export function SettingsModal({
  open,
  initialTab = 'advisor',
  branding,
  machines,
  invoicedEntries = [],
  advisors,
  clients = [],
  currentAdvisor,
  currentUserUid,
  currentUsername,
  currentUserEmail,
  hasLinkedPassword,
  hasActiveProforma,
  isAdmin,
  permissions,
  teamMembers,
  onClose,
  onSaveBranding,
  onSaveMachines,
  onToggleMachineManualSale,
  onClearMachines,
  onSaveAdvisorProfile,
  onSelectSavedAdvisor,
  onDeleteSavedAdvisor,
  onSaveClient,
  onDeleteClient,
  onSaveAdminCredentials,
  onCreateTeamUser,
  onToggleUserEnabled,
  onUpdateUserAccess,
  onResetUserPasswordEmail,
}: SettingsModalProps) {
  const canSeeAdvisorTab = isAdmin || permissions.verAjustesAsesores;
  const canSeeBrandingTab = isAdmin || permissions.verAjustesMarca;
  const canEditExcel = isAdmin || permissions.verCatalogoExcel;
  const canSeeExcelTab =
    canEditExcel || permissions.crearProforma || permissions.editarProforma;
  const canSeeTeamTab = isAdmin;

  const [activeTab, setActiveTab] = useState<SettingsTab>(initialTab);

  // Estado de Perfil de Asesor
  const [editingAdvisorId, setEditingAdvisorId] = useState<string>('');
  const [advNombre, setAdvNombre] = useState('');
  const [advCargo, setAdvCargo] = useState('Asesor Comercial');
  const [advCorreo, setAdvCorreo] = useState('');
  const [advTelefono, setAdvTelefono] = useState('');
  const [advColor, setAdvColor] = useState('#dc2626');
  const [advFirma, setAdvFirma] = useState('');
  const [applyAdvToProforma, setApplyAdvToProforma] = useState(true);
  const [savingAdv, setSavingAdv] = useState(false);
  const [advMessage, setAdvMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null
  );

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);

  // Estado de Marca e Imágenes
  const [form, setForm] = useState<BrandingSettings>(branding);
  const [savingBranding, setSavingBranding] = useState(false);
  const [brandingSavedMsg, setBrandingSavedMsg] = useState('');

  // Estado de Catálogo Excel e Inventario
  const [importMode, setImportMode] = useState<'replace' | 'append'>('replace');
  const [importingExcel, setImportingExcel] = useState(false);
  const [excelMessage, setExcelMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null
  );
  const [machineSearch, setMachineSearch] = useState('');
  const [manualSaleTarget, setManualSaleTarget] = useState<MachineCatalogItem | null>(null);
  const [manualSaleNote, setManualSaleNote] = useState('');
  const [togglingManualSaleId, setTogglingManualSaleId] = useState<string | null>(null);

  // Estado de Clientes registrados
  const [clientSearch, setClientSearch] = useState('');
  const [editingClientId, setEditingClientId] = useState<string>('');
  const [cliNombre, setCliNombre] = useState('');
  const [cliRtn, setCliRtn] = useState('');
  const [cliDireccion, setCliDireccion] = useState('');
  const [savingClientTab, setSavingClientTab] = useState(false);
  const [clientTabMsg, setClientTabMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Estado de acceso propio del Administrador único
  const [adminUsername, setAdminUsername] = useState(currentUsername || 'aramos');
  const [adminCurrentPass, setAdminCurrentPass] = useState('');
  const [adminNewPass, setAdminNewPass] = useState('');
  const [showAdminNewPass, setShowAdminNewPass] = useState(false);
  const [savingAdminCreds, setSavingAdminCreds] = useState(false);

  // Estado de Usuarios y Accesos (solo usuarios con usuario y contraseña)
  const [newUserName, setNewUserName] = useState('');
  const [newUserIdentifier, setNewUserIdentifier] = useState('');
  const [newUserPassword, setNewUserPassword] = useState('');
  const [showNewUserPassword, setShowNewUserPassword] = useState(false);
  const [newUserMustChange, setNewUserMustChange] = useState(true);
  const [newUserPerms, setNewUserPerms] = useState<UserPermissions>(
    DEFAULT_ADVISOR_PERMISSIONS
  );
  const [creatingUser, setCreatingUser] = useState(false);
  const [userActionMsg, setUserActionMsg] = useState<{
    type: 'ok' | 'err';
    text: string;
    credentials?: { identifier: string; password: string };
  } | null>(null);
  const [copiedCredentials, setCopiedCredentials] = useState(false);

  const [editingMemberUid, setEditingMemberUid] = useState<string | null>(null);
  const [editingMemberPerms, setEditingMemberPerms] = useState<UserPermissions>(
    DEFAULT_ADVISOR_PERMISSIONS
  );
  const [savingMemberAccess, setSavingMemberAccess] = useState(false);
  const [busyMemberUid, setBusyMemberUid] = useState<string | null>(null);

  const loadAdvisorIntoForm = (adv: Partial<SavedAdvisor> & { id?: string }) => {
    setEditingAdvisorId(adv.id || '');
    setAdvNombre(adv.nombre || '');
    setAdvCargo(adv.cargo || 'Asesor Comercial');
    setAdvCorreo(adv.correo || '');
    setAdvTelefono(adv.telefono || '');
    setAdvColor(adv.color || '#dc2626');
    setAdvFirma(adv.firmaDataUrl || '');
    setAdvMessage(null);
  };

  useEffect(() => {
    if (!open) return;
    const isTabAllowed = (tab: SettingsTab) => {
      if (tab === 'advisor') return canSeeAdvisorTab;
      if (tab === 'clients') return true;
      if (tab === 'branding') return canSeeBrandingTab;
      if (tab === 'excel') return canSeeExcelTab;
      if (tab === 'team') return canSeeTeamTab;
      return false;
    };
    const firstAllowed: SettingsTab = canSeeAdvisorTab
      ? 'advisor'
      : canSeeBrandingTab
        ? 'branding'
        : canSeeExcelTab
          ? 'excel'
          : 'team';
    setActiveTab(isTabAllowed(initialTab) ? initialTab : firstAllowed);
    setForm(branding);
    setBrandingSavedMsg('');
    setExcelMessage(null);
    setUserActionMsg(null);
    setAdminUsername(currentUsername || 'aramos');
    setAdminCurrentPass('');
    setAdminNewPass('');

    const matched = isAdmin
      ? currentAdvisor.savedAdvisorId
        ? advisors.find((a) => a.id === currentAdvisor.savedAdvisorId)
        : undefined
      : advisors.find((a) => a.id === currentUserUid) || advisors[0];

    loadAdvisorIntoForm({
      id: isAdmin
        ? matched?.id || currentAdvisor.savedAdvisorId || currentUserUid || ''
        : currentUserUid || matched?.id || '',
      nombre: matched?.nombre ?? currentAdvisor.nombre,
      cargo: matched?.cargo ?? (currentAdvisor.cargo || 'Asesor Comercial'),
      correo: matched?.correo ?? currentAdvisor.correo,
      telefono: matched?.telefono ?? currentAdvisor.telefono,
      color: matched?.color ?? (currentAdvisor.color || '#dc2626'),
      firmaDataUrl: matched?.firmaDataUrl ?? currentAdvisor.firmaDataUrl,
    });
  }, [
    open,
    initialTab,
    branding,
    currentUsername,
    canSeeAdvisorTab,
    canSeeBrandingTab,
    canSeeExcelTab,
    canSeeTeamTab,
  ]);

  // Redibujar firma en el canvas cuando cambia advFirma o al abrir la pestaña
  useEffect(() => {
    if (!open || activeTab !== 'advisor') return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (advFirma) {
      const img = new Image();
      img.onload = () => {
        drawImageContainInCanvas(canvas, img, 8);
      };
      img.src = advFirma;
    }
  }, [open, activeTab, advFirma, editingAdvisorId]);

  const findInvoicedMatch = (m: MachineCatalogItem): InvoicedMachineEntry | undefined => {
    const s = (m.serie || '').trim().toLowerCase();
    const ch = (m.chassis || '').trim().toLowerCase();
    return invoicedEntries.find(
      (e) => (s && e.key === `serie:${s}`) || (ch && e.key === `chassis:${ch}`)
    );
  };

  const filteredMachines = useMemo(() => {
    const q = machineSearch.trim().toLowerCase();
    if (!q) return machines;
    return machines.filter((m) =>
      [
        m.equipo,
        m.modelo,
        m.anio,
        m.marca,
        m.ubicacion,
        m.estadoEquipo,
        m.serie,
        m.motor,
        m.chassis,
        m.color,
        m.vendidaNota,
      ]
        .join(' ')
        .toLowerCase()
        .includes(q)
    );
  }, [machines, machineSearch]);

  const filteredClients = useMemo(() => {
    const q = clientSearch.trim().toLowerCase();
    if (!q) return clients;
    return clients.filter((c) =>
      [c.nombre, c.rtn, c.direccion].join(' ').toLowerCase().includes(q)
    );
  }, [clients, clientSearch]);

  if (!open) return null;

  // Helpers de canvas de firma
  const getPointerPos = (
    e: React.MouseEvent<HTMLCanvasElement> | React.TouchEvent<HTMLCanvasElement>
  ) => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    if ('touches' in e) {
      const touch = e.touches[0];
      return {
        x: (touch.clientX - rect.left) * scaleX,
        y: (touch.clientY - rect.top) * scaleY,
      };
    }
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY,
    };
  };

  const startDraw = (
    e: React.MouseEvent<HTMLCanvasElement> | React.TouchEvent<HTMLCanvasElement>
  ) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const pos = getPointerPos(e);
    drawingRef.current = true;
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 2.2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(pos.x, pos.y);
  };

  const moveDraw = (
    e: React.MouseEvent<HTMLCanvasElement> | React.TouchEvent<HTMLCanvasElement>
  ) => {
    if (!drawingRef.current) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const pos = getPointerPos(e);
    ctx.lineTo(pos.x, pos.y);
    ctx.stroke();
  };

  const endDraw = () => {
    if (!drawingRef.current) return;
    drawingRef.current = false;
    const canvas = canvasRef.current;
    if (canvas) {
      setAdvFirma(canvas.toDataURL('image/png'));
    }
  };

  const clearAdvSignature = () => {
    const canvas = canvasRef.current;
    if (canvas) {
      const ctx = canvas.getContext('2d');
      ctx?.clearRect(0, 0, canvas.width, canvas.height);
    }
    setAdvFirma('');
  };

  const handleUploadAdvSignature = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const dataUrl = await readFileAsDataUrl(file);
    try {
      const normalized = await normalizeSignatureDataUrl(dataUrl);
      const compressed = await compressImageDataUrl(normalized.dataUrl, {
        maxWidth: 720,
        maxHeight: 260,
        maxLength: 240000,
        preserveTransparency: true,
      });
      setAdvFirma(compressed);
    } catch {
      setAdvFirma(dataUrl);
    }
  };

  const handleSaveAdvisorSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!advNombre.trim()) {
      setAdvMessage({
        type: 'err',
        text: 'Ingresa el nombre completo del asesor para guardar su perfil.',
      });
      return;
    }
    setSavingAdv(true);
    setAdvMessage(null);
    try {
      let cleanFirma = advFirma;
      if (cleanFirma) {
        try {
          const normalized = await normalizeSignatureDataUrl(cleanFirma);
          cleanFirma = await compressImageDataUrl(normalized.dataUrl, {
            maxWidth: 720,
            maxHeight: 260,
            maxLength: 240000,
            preserveTransparency: true,
          });
        } catch {
          // Keep original if normalization fails
        }
      }
      await onSaveAdvisorProfile(
        {
          id: isAdmin
            ? editingAdvisorId || currentUserUid || `adv-${Date.now()}`
            : currentUserUid || editingAdvisorId || `adv-${Date.now()}`,
          nombre: advNombre.trim(),
          cargo: advCargo.trim() || 'Asesor Comercial',
          correo: advCorreo.trim(),
          telefono: advTelefono.trim(),
          firmaDataUrl: cleanFirma,
          color: advColor,
        },
        hasActiveProforma && applyAdvToProforma
      );
      setAdvMessage({
        type: 'ok',
        text: 'Datos y firma del asesor guardados en Firebase y activados en tu sesión.',
      });
    } catch {
      setAdvMessage({
        type: 'err',
        text: 'No se pudo guardar el perfil del asesor.',
      });
    } finally {
      setSavingAdv(false);
    }
  };

  const handleImageUpload = async (
    field: 'logoDataUrl' | 'selloDataUrl' | 'bannerInferiorDataUrl',
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const raw = await readFileAsDataUrl(file);
    try {
      const compressed = await compressImageDataUrl(raw, {
        maxWidth: field === 'bannerInferiorDataUrl' ? 1400 : 720,
        maxHeight: field === 'bannerInferiorDataUrl' ? 180 : 400,
        maxLength: 380000,
        preserveTransparency: true,
      });
      setForm((prev) => ({ ...prev, [field]: compressed }));
    } catch {
      setForm((prev) => ({ ...prev, [field]: raw }));
    }
  };

  const handleSaveBrandingSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingBranding(true);
    setBrandingSavedMsg('');
    try {
      await onSaveBranding(form);
      setBrandingSavedMsg('Ajustes guardados y sincronizados para todo el equipo.');
    } finally {
      setSavingBranding(false);
    }
  };

  const handleDownloadTemplate = () => {
    const headers = [
      [
        'Equipo',
        'Modelo',
        'Año',
        'Marca',
        'Estado',
        'Ubicación',
        'Serie',
        'Motor',
        'Chassis',
        'Color',
        'Descripción',
        'Precio Lista USD ($)',
      ],
    ];
    const ws = XLSX.utils.aoa_to_sheet(headers);
    ws['!cols'] = [
      { wch: 16 },
      { wch: 16 },
      { wch: 8 },
      { wch: 12 },
      { wch: 12 },
      { wch: 18 },
      { wch: 20 },
      { wch: 16 },
      { wch: 22 },
      { wch: 18 },
      { wch: 34 },
      { wch: 18 },
    ];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Equipos');
    XLSX.writeFile(wb, 'Plantilla_Catalogo_Maquinas.xlsx');
  };

  const handleExcelUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !canEditExcel) return;

    setImportingExcel(true);
    setExcelMessage(null);
    try {
      const buffer = await file.arrayBuffer();
      const workbook = XLSX.read(buffer, { type: 'array' });
      const firstSheetName = workbook.SheetNames[0];
      if (!firstSheetName) {
        setExcelMessage({ type: 'err', text: 'El archivo Excel no contiene hojas.' });
        return;
      }

      const sheet = workbook.Sheets[firstSheetName];
      const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, {
        defval: '',
      });

      if (rows.length === 0) {
        setExcelMessage({
          type: 'err',
          text: 'No se encontraron filas de datos en la primera hoja del Excel.',
        });
        return;
      }

      const parsed: MachineCatalogItem[] = [];
      rows.forEach((row, idx) => {
        const mapped: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(row)) {
          mapped[normalizeHeader(k)] = v;
        }

        const getStr = (...keys: string[]) => {
          for (const k of keys) {
            const val = mapped[k];
            if (val !== undefined && val !== null && String(val).trim() !== '') {
              return String(val).trim();
            }
          }
          return '';
        };

        const equipo = getStr('equipo', 'tipo', 'tipodeequipo', 'maquina');
        const modelo = getStr('modelo', 'model');
        const anio = getStr('ano', 'anio', 'year');
        const marca = getStr('marca', 'brand');
        const estadoEquipo = getStr('estado', 'estadoequipo', 'condicion');
        const ubicacion = getStr(
          'ubicacion',
          'plantel',
          'sucursal',
          'bodega',
          'ubicacionplantel',
          'sede'
        );
        const serie = getStr('serie', 'noserie', 'numeroserie', 'serial');
        const motor = getStr('motor', 'engine', 'nomotor');
        const chassis = getStr('chassis', 'chasis', 'vin');
        const color = getStr('color');
        const descripcion = getStr('descripcion', 'description', 'detalle');
        const precioRaw = getStr(
          'preciolistausd',
          'preciolistadolares',
          'preciolista',
          'preciousd',
          'preciounitario',
          'precio',
          'valor',
          'price'
        );
        const precioUnitario = precioRaw
          ? Number(String(precioRaw).replace(/[^0-9.-]/g, '')) || 0
          : 0;

        if (!equipo && !modelo && !serie && !marca && !chassis) return;

        parsed.push({
          id: `mac-${Date.now()}-${idx}`,
          equipo,
          modelo,
          anio,
          marca,
          estadoEquipo,
          ubicacion,
          serie,
          motor,
          chassis,
          color,
          descripcion,
          precioUnitario,
        });
      });

      if (parsed.length === 0) {
        setExcelMessage({
          type: 'err',
          text: 'No se detectaron columnas válidas (Equipo, Modelo, Año, Marca, Estado, Ubicación, Serie, Motor, Chassis, Color, Precio Lista USD).',
        });
        return;
      }

      await onSaveMachines(parsed, importMode);
      setExcelMessage({
        type: 'ok',
        text: `Se cargaron ${parsed.length} máquinas desde "${file.name}".`,
      });
    } catch {
      setExcelMessage({
        type: 'err',
        text: 'Error al leer el archivo Excel. Verifica que sea .xlsx, .xls o .csv válido.',
      });
    } finally {
      setImportingExcel(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs">
      <div className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
        {/* Cabecera */}
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <div>
            <h2 className="text-base font-bold text-slate-900">
              Ajustes del Sistema y Asesores
            </h2>
            <p className="text-xs text-slate-500">
              Guarda los datos y firma de cada asesor, personaliza el PDF y carga el Excel.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
            aria-label="Cerrar"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Pestañas */}
        <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-slate-50 px-5 py-2.5">
          {canSeeAdvisorTab && (
            <button
              type="button"
              onClick={() => setActiveTab('advisor')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                activeTab === 'advisor'
                  ? 'bg-white text-slate-900 shadow-xs ring-1 ring-slate-200'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <UserCheck className="h-3.5 w-3.5" />
              <span>
                {isAdmin
                  ? `Asesores y Firma (${teamMembers.length > 0 ? teamMembers.length : advisors.length})`
                  : 'Mi Perfil y Firma'}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setActiveTab('clients')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
              activeTab === 'clients'
                ? 'bg-white text-slate-900 shadow-xs ring-1 ring-slate-200'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <UserCheck className="h-3.5 w-3.5 text-slate-700" />
            <span>Clientes ({clients.length})</span>
          </button>

          {canSeeBrandingTab && (
            <button
              type="button"
              onClick={() => setActiveTab('branding')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                activeTab === 'branding'
                  ? 'bg-white text-slate-900 shadow-xs ring-1 ring-slate-200'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <ImageIcon className="h-3.5 w-3.5" />
              <span>Logo, Sello y Barra Inferior</span>
            </button>
          )}

          {canSeeExcelTab && (
            <button
              type="button"
              onClick={() => setActiveTab('excel')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                activeTab === 'excel'
                  ? 'bg-white text-slate-900 shadow-xs ring-1 ring-slate-200'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <FileSpreadsheet className="h-3.5 w-3.5" />
              <span>Catálogo Excel ({machines.length})</span>
            </button>
          )}

          {canSeeTeamTab && (
            <button
              type="button"
              onClick={() => setActiveTab('team')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors ${
                activeTab === 'team'
                  ? 'bg-white text-slate-900 shadow-xs ring-1 ring-slate-200'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <ShieldCheck className="h-3.5 w-3.5 text-red-600" />
              <span>Usuarios y Accesos ({teamMembers.length})</span>
            </button>
          )}
        </div>

        {/* Contenido */}
        <div className="flex-1 overflow-y-auto p-5">
          {activeTab === 'advisor' ? (
            <div className="space-y-5">
              {/* Lista unificada de usuarios vinculados como asesores (solo administrador) */}
              {isAdmin && (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5">
                <div className="mb-2.5 flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-bold text-slate-900">
                      Usuarios vinculados como Asesor
                    </h3>
                    <p className="text-[11px] text-slate-500">
                      Cada usuario creado en el sistema es automáticamente un asesor vinculado a su cuenta. Selecciona uno para editar su cargo, teléfono o firma.
                    </p>
                  </div>
                  {isAdmin && (
                    <button
                      type="button"
                      onClick={() => setActiveTab('team')}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0"
                    >
                      <UserPlus className="h-3.5 w-3.5 text-red-600" />
                      <span>Crear usuario</span>
                    </button>
                  )}
                </div>

                {(() => {
                  const unifiedList: Array<SavedAdvisor & { username?: string }> =
                    teamMembers.length > 0
                      ? teamMembers.map((member) => {
                          const linkedAdv = advisors.find((a) => a.id === member.uid);
                          const cleanMail = isSyntheticLoginEmail(member.email)
                            ? ''
                            : member.email;
                          return {
                            id: member.uid,
                            nombre: linkedAdv?.nombre || member.displayName || member.username,
                            cargo: linkedAdv?.cargo || 'Asesor Comercial',
                            correo: linkedAdv?.correo || cleanMail,
                            telefono: linkedAdv?.telefono || '',
                            firmaDataUrl: linkedAdv?.firmaDataUrl || '',
                            color: linkedAdv?.color || '#dc2626',
                            updatedAt: linkedAdv?.updatedAt || new Date().toISOString(),
                            username: member.username,
                          };
                        })
                      : advisors;

                  if (unifiedList.length === 0) {
                    return (
                      <p className="rounded-lg border border-dashed border-slate-300 bg-white px-3 py-4 text-center text-xs text-slate-500">
                        Completa tus datos y firma abajo para vincularlos directamente a tu cuenta.
                      </p>
                    );
                  }

                  return (
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {unifiedList.map((adv) => {
                        const isActive =
                          currentAdvisor.savedAdvisorId === adv.id ||
                          currentUserUid === adv.id;
                        const isEditing = editingAdvisorId === adv.id;
                        return (
                          <div
                            key={adv.id}
                            className={`flex items-center justify-between gap-2 rounded-lg border bg-white p-2.5 ${
                              isActive
                                ? 'border-red-500 ring-1 ring-red-500/30'
                                : isEditing
                                  ? 'border-slate-400'
                                  : 'border-slate-200'
                            }`}
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <span
                                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                                  style={{ backgroundColor: adv.color || '#dc2626' }}
                                />
                                <p className="truncate text-xs font-bold text-slate-900">
                                  {adv.nombre}
                                </p>
                                {adv.username && (
                                  <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] text-slate-600">
                                    @{adv.username}
                                  </span>
                                )}
                              </div>
                              <p className="truncate text-[11px] text-slate-500">
                                {adv.cargo}
                                {adv.telefono ? ` · ${adv.telefono}` : ''}
                              </p>
                              {adv.correo && (
                                <p className="truncate text-[10px] text-slate-400">
                                  {adv.correo}
                                </p>
                              )}
                            </div>

                            <div className="flex shrink-0 items-center gap-1">
                              {adv.firmaDataUrl && (
                                <img
                                  src={adv.firmaDataUrl}
                                  alt={`Firma de ${adv.nombre}`}
                                  className="h-7 w-12 rounded border border-slate-100 bg-slate-50 object-contain p-0.5"
                                />
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  loadAdvisorIntoForm(adv);
                                  onSelectSavedAdvisor(
                                    adv,
                                    hasActiveProforma && applyAdvToProforma
                                  );
                                }}
                                title="Editar y usar este asesor vinculado"
                                className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-semibold ${
                                  isActive
                                    ? 'bg-red-600 text-white'
                                    : 'border border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                                }`}
                              >
                                {isActive && <Check className="h-3 w-3" />}
                                <span>{isActive ? 'Activo' : 'Editar'}</span>
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  );
                })()}
              </div>
              )}

              {/* Formulario de datos y firma del asesor */}
              <form onSubmit={handleSaveAdvisorSubmit} className="space-y-4">
                {advMessage && (
                  <div
                    className={`rounded-lg border px-3 py-2 text-xs font-medium ${
                      advMessage.type === 'ok'
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                        : 'border-red-200 bg-red-50 text-red-700'
                    }`}
                  >
                    {advMessage.text}
                  </div>
                )}

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-xs font-semibold text-slate-700">
                      Nombre completo del asesor *
                    </label>
                    <input
                      type="text"
                      value={advNombre}
                      onChange={(e) => setAdvNombre(e.target.value)}
                      placeholder="Nombre y Apellido"
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900 outline-none focus:border-red-600 focus:ring-2 focus:ring-red-600/15"
                    />
                  </div>

                  <div>
                    <div className="mb-1 flex items-center justify-between">
                      <label className="text-xs font-semibold text-slate-700">
                        Cargo / Firma
                      </label>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => setAdvCargo('Asesor Comercial')}
                          className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                            advCargo === 'Asesor Comercial'
                              ? 'bg-slate-900 text-white'
                              : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                          }`}
                        >
                          Asesor Comercial
                        </button>
                        <button
                          type="button"
                          onClick={() => setAdvCargo('Gerencia')}
                          className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                            advCargo === 'Gerencia'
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
                      value={advCargo}
                      onChange={(e) => setAdvCargo(e.target.value)}
                      placeholder="Asesor Comercial"
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900 outline-none focus:border-red-600 focus:ring-2 focus:ring-red-600/15"
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-semibold text-slate-700">
                      Teléfono
                    </label>
                    <input
                      type="text"
                      value={advTelefono}
                      onChange={(e) => setAdvTelefono(e.target.value)}
                      placeholder="+504 0000-0000"
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs text-slate-900 outline-none focus:border-red-600 focus:ring-2 focus:ring-red-600/15"
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-xs font-semibold text-slate-700">
                      Correo electrónico
                    </label>
                    <input
                      type="email"
                      value={advCorreo}
                      onChange={(e) => setAdvCorreo(e.target.value)}
                      placeholder="asesor@empresa.com"
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900 outline-none focus:border-red-600 focus:ring-2 focus:ring-red-600/15"
                    />
                  </div>
                </div>

                {/* Firma digital */}
                <div>
                  <div className="mb-1.5 flex items-center justify-between">
                    <label className="text-xs font-semibold text-slate-700">
                      Firma digital del asesor (se guarda en el perfil y aparece en el PDF)
                    </label>
                    <div className="flex items-center gap-2">
                      <label className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50">
                        <Upload className="h-3 w-3" />
                        <span>Subir imagen</span>
                        <input
                          type="file"
                          accept="image/*"
                          onChange={(e) => void handleUploadAdvSignature(e)}
                          className="hidden"
                        />
                      </label>
                      <button
                        type="button"
                        onClick={clearAdvSignature}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-50"
                      >
                        <Eraser className="h-3 w-3" />
                        <span>Limpiar</span>
                      </button>
                    </div>
                  </div>

                  <canvas
                    ref={canvasRef}
                    width={520}
                    height={120}
                    onMouseDown={startDraw}
                    onMouseMove={moveDraw}
                    onMouseUp={endDraw}
                    onMouseLeave={endDraw}
                    onTouchStart={startDraw}
                    onTouchMove={moveDraw}
                    onTouchEnd={endDraw}
                    className="h-28 w-full touch-none cursor-crosshair rounded-lg border border-dashed border-slate-300 bg-slate-50"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <span className="text-xs font-semibold text-slate-700">
                      Color de colaborador
                    </span>
                    <div className="flex items-center gap-2">
                      {PRESET_COLORS.map((c) => (
                        <button
                          key={c}
                          type="button"
                          onClick={() => setAdvColor(c)}
                          className={`h-5 w-5 rounded-full transition-transform ${
                            advColor === c
                              ? 'scale-110 ring-2 ring-slate-900 ring-offset-2'
                              : ''
                          }`}
                          style={{ backgroundColor: c }}
                          aria-label={`Color ${c}`}
                        />
                      ))}
                    </div>
                  </div>

                  {hasActiveProforma && (
                    <label className="flex items-center gap-2 text-xs text-slate-700">
                      <input
                        type="checkbox"
                        checked={applyAdvToProforma}
                        onChange={(e) => setApplyAdvToProforma(e.target.checked)}
                        className="h-3.5 w-3.5 rounded border-slate-300 text-red-600 focus:ring-red-600"
                      />
                      <span>Aplicar a la proforma actual</span>
                    </label>
                  )}
                </div>

                <div className="flex items-center justify-end gap-2 border-t border-slate-200 pt-3">
                  <button
                    type="submit"
                    disabled={savingAdv}
                    className="rounded-lg bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                  >
                    {savingAdv
                      ? 'Guardando...'
                      : 'Guardar datos y firma del asesor'}
                  </button>
                </div>
              </form>
            </div>
          ) : activeTab === 'clients' ? (
            <div className="space-y-4">
              {clientTabMsg && (
                <div
                  className={`rounded-lg border px-3 py-2 text-xs font-medium ${
                    clientTabMsg.type === 'ok'
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                      : 'border-red-200 bg-red-50 text-red-700'
                  }`}
                >
                  {clientTabMsg.text}
                </div>
              )}

              {/* Formulario para registrar o actualizar cliente */}
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!onSaveClient) return;
                  setSavingClientTab(true);
                  setClientTabMsg(null);
                  try {
                    const res = await onSaveClient({
                      id: editingClientId || undefined,
                      nombre: cliNombre,
                      rtn: cliRtn,
                      direccion: cliDireccion,
                    });
                    if (res.ok) {
                      setClientTabMsg({
                        type: 'ok',
                        text: editingClientId
                          ? 'Cliente actualizado correctamente.'
                          : 'Cliente registrado sin duplicados.',
                      });
                      setEditingClientId('');
                      setCliNombre('');
                      setCliRtn('');
                      setCliDireccion('');
                    } else {
                      setClientTabMsg({
                        type: 'err',
                        text: res.error || 'No se pudo guardar el cliente.',
                      });
                    }
                  } finally {
                    setSavingClientTab(false);
                  }
                }}
                className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-3"
              >
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-xs font-bold text-slate-900">
                      {editingClientId ? 'Editar cliente registrado' : 'Registrar nuevo cliente'}
                    </h3>
                    <p className="text-[11px] text-slate-500">
                      El sistema evita duplicados automáticamente validando RTN y nombre.
                    </p>
                  </div>
                  {editingClientId && (
                    <button
                      type="button"
                      onClick={() => {
                        setEditingClientId('');
                        setCliNombre('');
                        setCliRtn('');
                        setCliDireccion('');
                      }}
                      className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-100"
                    >
                      Cancelar edición
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-[11px] font-semibold text-slate-700">
                      Nombre o Razón Social *
                    </label>
                    <input
                      type="text"
                      required
                      value={cliNombre}
                      onChange={(e) => setCliNombre(e.target.value)}
                      placeholder="Nombre completo o empresa"
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs outline-none focus:border-red-600"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-700">
                      RTN
                    </label>
                    <input
                      type="text"
                      value={cliRtn}
                      onChange={(e) => setCliRtn(e.target.value)}
                      placeholder="00000000000000"
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono text-xs outline-none focus:border-red-600"
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <label className="mb-1 block text-[11px] font-semibold text-slate-700">
                      Dirección
                    </label>
                    <input
                      type="text"
                      value={cliDireccion}
                      onChange={(e) => setCliDireccion(e.target.value)}
                      placeholder="Ciudad, departamento o dirección exacta"
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs outline-none focus:border-red-600"
                    />
                  </div>
                </div>

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={savingClientTab}
                    className="rounded-lg bg-red-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                  >
                    {savingClientTab
                      ? 'Guardando...'
                      : editingClientId
                        ? 'Actualizar cliente'
                        : 'Guardar cliente'}
                  </button>
                </div>
              </form>

              {/* Buscador y listado de clientes */}
              <div className="relative w-full sm:max-w-xs">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={clientSearch}
                  onChange={(e) => setClientSearch(e.target.value)}
                  placeholder="Buscar por nombre, RTN o dirección..."
                  className="w-full rounded-lg border border-slate-300 py-1.5 pr-3 pl-8 text-xs outline-none focus:border-red-600"
                />
              </div>

              <div className="overflow-hidden rounded-xl border border-slate-200">
                {clients.length === 0 ? (
                  <div className="px-4 py-10 text-center text-xs text-slate-500">
                    Aún no hay clientes guardados. Puedes registrarlos aquí o pulsar "Guardar cliente" dentro de una proforma.
                  </div>
                ) : (
                  <div className="max-h-72 overflow-auto">
                    <table className="w-full border-collapse text-left text-[11px]">
                      <thead className="sticky top-0 bg-slate-100 text-slate-600 uppercase">
                        <tr className="border-b border-slate-200">
                          <th className="px-3 py-2">Nombre / Razón Social</th>
                          <th className="px-3 py-2">RTN</th>
                          <th className="px-3 py-2">Dirección</th>
                          <th className="px-3 py-2 text-right">Acciones</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 bg-white">
                        {filteredClients.map((c) => (
                          <tr key={c.id} className="hover:bg-slate-50">
                            <td className="px-3 py-2 font-semibold text-slate-900">
                              {c.nombre}
                            </td>
                            <td className="px-3 py-2 font-mono text-slate-700">
                              {c.rtn || '—'}
                            </td>
                            <td className="px-3 py-2 text-slate-600">
                              {c.direccion || '—'}
                            </td>
                            <td className="px-3 py-2 text-right whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingClientId(c.id);
                                  setCliNombre(c.nombre);
                                  setCliRtn(c.rtn);
                                  setCliDireccion(c.direccion);
                                  setClientTabMsg(null);
                                }}
                                className="mr-1.5 rounded border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-semibold text-slate-700 hover:bg-slate-100"
                              >
                                Editar
                              </button>
                              {isAdmin && onDeleteClient && (
                                <button
                                  type="button"
                                  onClick={() => void onDeleteClient(c.id)}
                                  className="rounded border border-red-200 bg-white px-2 py-0.5 text-[10px] font-semibold text-red-600 hover:bg-red-50"
                                >
                                  Eliminar
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          ) : activeTab === 'branding' ? (
            <form onSubmit={handleSaveBrandingSubmit} className="space-y-5">
              {brandingSavedMsg && (
                <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-700">
                  {brandingSavedMsg}
                </div>
              )}

              {/* 3 tarjetas de subida de imagen */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                {/* Logo Platino */}
                <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-slate-50 p-3.5">
                  <div>
                    <p className="text-xs font-bold text-slate-900">Logo de la Empresa</p>
                    <p className="mt-0.5 text-[11px] text-slate-500">
                      Cabecera superior izquierda del PDF.
                    </p>
                    <div className="mt-3 flex h-20 items-center justify-center overflow-hidden rounded-lg border border-dashed border-slate-300 bg-white p-2">
                      {form.logoDataUrl ? (
                        <img
                          src={form.logoDataUrl}
                          alt="Logo de la empresa"
                          className="max-h-full max-w-full object-contain"
                        />
                      ) : (
                        <span className="text-center text-[11px] text-slate-400">
                          Sin imagen cargada
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="mt-3 flex items-center gap-2">
                    <label className="inline-flex flex-1 cursor-pointer items-center justify-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-slate-800">
                      <Upload className="h-3 w-3" />
                      <span>Subir logo</span>
                      <input
                        type="file"
                        accept="image/*"
                        onChange={(e) => void handleImageUpload('logoDataUrl', e)}
                        className="hidden"
                      />
                    </label>
                    {form.logoDataUrl && (
                      <button
                        type="button"
                        onClick={() => setForm((p) => ({ ...p, logoDataUrl: '' }))}
                        title="Quitar logo"
                        className="rounded-lg border border-slate-300 bg-white p-1.5 text-slate-600 hover:bg-slate-100"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Sello de la Empresa */}
                <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-slate-50 p-3.5">
                  <div>
                    <p className="text-xs font-bold text-slate-900">Sello de la Empresa</p>
                    <p className="mt-0.5 text-[11px] text-slate-500">
                      Junto a la firma autorizada en el PDF.
                    </p>
                    <div className="mt-3 flex h-20 items-center justify-center overflow-hidden rounded-lg border border-dashed border-slate-300 bg-white p-2">
                      {form.selloDataUrl ? (
                        <img
                          src={form.selloDataUrl}
                          alt="Sello de la empresa"
                          className="max-h-full max-w-full object-contain"
                        />
                      ) : (
                        <span className="text-center text-[11px] text-slate-400">
                          Sin sello cargado
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="mt-3 flex items-center gap-2">
                    <label className="inline-flex flex-1 cursor-pointer items-center justify-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-slate-800">
                      <Upload className="h-3 w-3" />
                      <span>Subir sello</span>
                      <input
                        type="file"
                        accept="image/*"
                        onChange={(e) => void handleImageUpload('selloDataUrl', e)}
                        className="hidden"
                      />
                    </label>
                    {form.selloDataUrl && (
                      <button
                        type="button"
                        onClick={() => setForm((p) => ({ ...p, selloDataUrl: '' }))}
                        title="Quitar sello"
                        className="rounded-lg border border-slate-300 bg-white p-1.5 text-slate-600 hover:bg-slate-100"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Barra Inferior */}
                <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-slate-50 p-3.5">
                  <div>
                    <p className="text-xs font-bold text-slate-900">Barra Inferior</p>
                    <p className="mt-0.5 text-[11px] text-slate-500">
                      Pie de página inferior del documento.
                    </p>
                    <div className="mt-3 flex h-20 items-center justify-center overflow-hidden rounded-lg border border-dashed border-slate-300 bg-white p-2">
                      {form.bannerInferiorDataUrl ? (
                        <img
                          src={form.bannerInferiorDataUrl}
                          alt="Barra inferior"
                          className="max-h-full max-w-full object-contain"
                        />
                      ) : (
                        <span className="text-center text-[11px] text-slate-400">
                          Sin barra cargada
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="mt-3 flex items-center gap-2">
                    <label className="inline-flex flex-1 cursor-pointer items-center justify-center gap-1 rounded-lg bg-slate-900 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-slate-800">
                      <Upload className="h-3 w-3" />
                      <span>Subir barra</span>
                      <input
                        type="file"
                        accept="image/*"
                        onChange={(e) =>
                          void handleImageUpload('bannerInferiorDataUrl', e)
                        }
                        className="hidden"
                      />
                    </label>
                    {form.bannerInferiorDataUrl && (
                      <button
                        type="button"
                        onClick={() =>
                          setForm((p) => ({ ...p, bannerInferiorDataUrl: '' }))
                        }
                        title="Quitar barra"
                        className="rounded-lg border border-slate-300 bg-white p-1.5 text-slate-600 hover:bg-slate-100"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* Datos institucionales predeterminados */}
              <div className="grid grid-cols-1 gap-3 border-t border-slate-200 pt-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    Marca comercial
                  </label>
                  <input
                    type="text"
                    value={form.marcaComercial}
                    onChange={(e) =>
                      setForm((p) => ({ ...p, marcaComercial: e.target.value }))
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs outline-none focus:border-red-600"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    Razón social
                  </label>
                  <input
                    type="text"
                    value={form.empresaNombre}
                    onChange={(e) =>
                      setForm((p) => ({ ...p, empresaNombre: e.target.value }))
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs outline-none focus:border-red-600"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    R.T.N.
                  </label>
                  <input
                    type="text"
                    value={form.empresaRtn}
                    onChange={(e) =>
                      setForm((p) => ({ ...p, empresaRtn: e.target.value }))
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs outline-none focus:border-red-600"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    Sitio web
                  </label>
                  <input
                    type="text"
                    value={form.empresaWeb}
                    onChange={(e) =>
                      setForm((p) => ({ ...p, empresaWeb: e.target.value }))
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-xs outline-none focus:border-red-600"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    Dirección de la empresa
                  </label>
                  <input
                    type="text"
                    value={form.empresaDireccion}
                    onChange={(e) =>
                      setForm((p) => ({ ...p, empresaDireccion: e.target.value }))
                    }
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs outline-none focus:border-red-600"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    Nota legal al pie
                  </label>
                  <input
                    type="text"
                    value={form.notaPie}
                    onChange={(e) => setForm((p) => ({ ...p, notaPie: e.target.value }))}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs outline-none focus:border-red-600"
                  />
                </div>
              </div>

              <div className="flex items-center justify-between border-t border-slate-200 pt-3">
                <button
                  type="button"
                  onClick={() => setForm(DEFAULT_BRANDING)}
                  className="text-xs font-medium text-slate-500 hover:text-slate-800"
                >
                  Restaurar valores por defecto
                </button>
                <button
                  type="submit"
                  disabled={savingBranding}
                  className="rounded-lg bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                >
                  {savingBranding ? 'Guardando...' : 'Guardar ajustes'}
                </button>
              </div>
            </form>
          ) : activeTab === 'excel' ? (
            <div className="space-y-4">
              {excelMessage && (
                <div
                  className={`rounded-lg border px-3 py-2 text-xs font-medium ${
                    excelMessage.type === 'ok'
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                      : 'border-red-200 bg-red-50 text-red-700'
                  }`}
                >
                  {excelMessage.text}
                </div>
              )}

              {canEditExcel ? (
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <h3 className="text-xs font-bold text-slate-900">
                        Cargar inventario desde Excel (.xlsx, .xls, .csv)
                      </h3>
                      <p className="mt-0.5 text-[11px] text-slate-500">
                        Columnas admitidas: Equipo, Modelo, Año, Marca, Estado, Ubicación (Plantel),
                        Serie, Motor, Chassis, Color, Descripción, Precio Lista USD ($).
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={handleDownloadTemplate}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0"
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>Descargar plantilla</span>
                    </button>
                  </div>

                  <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-1 rounded-lg bg-slate-200/70 p-0.5">
                      <button
                        type="button"
                        onClick={() => setImportMode('replace')}
                        className={`rounded-md px-2.5 py-1 text-[11px] font-semibold ${
                          importMode === 'replace'
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600'
                        }`}
                      >
                        Reemplazar catálogo
                      </button>
                      <button
                        type="button"
                        onClick={() => setImportMode('append')}
                        className={`rounded-md px-2.5 py-1 text-[11px] font-semibold ${
                          importMode === 'append'
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600'
                        }`}
                      >
                        Agregar / actualizar
                      </button>
                    </div>

                    <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-red-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-red-700">
                      <Upload className="h-3.5 w-3.5" />
                      <span>{importingExcel ? 'Procesando...' : 'Subir archivo Excel'}</span>
                      <input
                        type="file"
                        accept=".xlsx,.xls,.csv"
                        onChange={(e) => void handleExcelUpload(e)}
                        disabled={importingExcel}
                        className="hidden"
                      />
                    </label>
                  </div>
                </div>
              ) : (
                <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-xs text-slate-600">
                  <strong className="text-slate-900">Control de Inventario:</strong> Consulta precios de lista en USD, ubicación de plantel y registra ventas directas manuales (sin proforma) para bloquear inmediatamente la máquina en todo el equipo.
                </div>
              )}

              {manualSaleTarget && (
                <div className="rounded-xl border border-red-200 bg-red-50/70 p-3.5 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-xs font-bold text-red-900">
                        Registrar venta directa manual — {manualSaleTarget.modelo} (Serie:{' '}
                        <span className="font-mono">{manualSaleTarget.serie || 'S/N'}</span>)
                      </p>
                      <p className="text-[11px] text-red-700">
                        Al marcarla como vendida, se bloqueará para nuevas proformas y se avisará a los asesores que ya la tengan en proformas abiertas.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setManualSaleTarget(null);
                        setManualSaleNote('');
                      }}
                      className="rounded p-1 text-red-500 hover:bg-red-100"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <input
                      type="text"
                      value={manualSaleNote}
                      onChange={(e) => setManualSaleNote(e.target.value)}
                      placeholder="Observación breve opcional (ej. Vendida contado sin proforma en plantel SPS)"
                      className="flex-1 rounded-lg border border-red-200 bg-white px-3 py-1.5 text-xs text-slate-900 outline-none focus:border-red-600"
                    />
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setManualSaleTarget(null);
                          setManualSaleNote('');
                        }}
                        className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        Cancelar
                      </button>
                      <button
                        type="button"
                        disabled={togglingManualSaleId === manualSaleTarget.id}
                        onClick={async () => {
                          if (!onToggleMachineManualSale) return;
                          const target = manualSaleTarget;
                          setTogglingManualSaleId(target.id);
                          setExcelMessage(null);
                          try {
                            const res = await onToggleMachineManualSale(
                              target.id,
                              true,
                              manualSaleNote
                            );
                            if (res.ok) {
                              setExcelMessage({
                                type: 'ok',
                                text: `Máquina ${target.modelo} (${target.serie || 'S/N'}) marcada como vendida.`,
                              });
                              setManualSaleTarget(null);
                              setManualSaleNote('');
                            } else {
                              setExcelMessage({
                                type: 'err',
                                text: res.error || 'No se pudo marcar como vendida.',
                              });
                            }
                          } finally {
                            setTogglingManualSaleId(null);
                          }
                        }}
                        className="rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                      >
                        {togglingManualSaleId === manualSaleTarget.id
                          ? 'Guardando...'
                          : 'Confirmar vendida'}
                      </button>
                    </div>
                  </div>
                </div>
              )}

              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div className="relative w-full sm:max-w-xs">
                  <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    value={machineSearch}
                    onChange={(e) => setMachineSearch(e.target.value)}
                    placeholder="Filtrar por modelo, serie, plantel, marca..."
                    className="w-full rounded-lg border border-slate-300 py-1.5 pr-3 pl-8 text-xs outline-none focus:border-red-600"
                  />
                </div>

                {canEditExcel && machines.length > 0 && (
                  <button
                    type="button"
                    onClick={() => void onClearMachines()}
                    className="inline-flex items-center gap-1 rounded-lg border border-red-200 px-2.5 py-1.5 text-[11px] font-semibold text-red-600 hover:bg-red-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Vaciar catálogo</span>
                  </button>
                )}
              </div>

              <div className="overflow-hidden rounded-xl border border-slate-200">
                {machines.length === 0 ? (
                  <div className="px-4 py-10 text-center text-xs text-slate-500">
                    No hay máquinas cargadas en el catálogo. Sube un archivo Excel para que
                    los asesores seleccionen máquinas por Modelo y Serie.
                  </div>
                ) : (
                  <div className="max-h-80 overflow-auto">
                    <table className="w-full border-collapse text-left text-[11px]">
                      <thead className="sticky top-0 bg-slate-100 text-slate-600 uppercase">
                        <tr className="border-b border-slate-200">
                          <th className="px-3 py-2">Modelo / Equipo</th>
                          <th className="px-3 py-2">Serie / Chassis</th>
                          <th className="px-3 py-2">Ubicación</th>
                          <th className="px-3 py-2 text-right">Precio Lista ($)</th>
                          <th className="px-3 py-2">Estado</th>
                          {onToggleMachineManualSale && (
                            <th className="px-3 py-2 text-right">Venta manual</th>
                          )}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 bg-white">
                        {filteredMachines.map((m) => {
                          const invoicedMatch = findInvoicedMatch(m);
                          const isManualOrStatusSold = isCatalogMachineManualOrStatusSold(m);
                          const isSold = Boolean(invoicedMatch) || isManualOrStatusSold;
                          return (
                            <tr
                              key={m.id}
                              className={
                                isSold ? 'bg-red-50/35 hover:bg-red-50/50' : 'hover:bg-slate-50'
                              }
                            >
                              <td className="px-3 py-2">
                                <div className="font-mono font-bold text-slate-900">
                                  {m.modelo || '—'}
                                </div>
                                <div className="text-[10px] text-slate-500">
                                  {[m.equipo, m.marca, m.anio, m.color]
                                    .filter(Boolean)
                                    .join(' · ') || '—'}
                                </div>
                              </td>
                              <td className="px-3 py-2 font-mono">
                                <div className="font-semibold text-slate-800">
                                  {m.serie || '—'}
                                </div>
                                {(m.chassis || m.motor) && (
                                  <div className="text-[10px] text-slate-500">
                                    {m.chassis ? `CH: ${m.chassis}` : ''}
                                    {m.chassis && m.motor ? ' · ' : ''}
                                    {m.motor ? `M: ${m.motor}` : ''}
                                  </div>
                                )}
                              </td>
                              <td className="px-3 py-2">
                                {m.ubicacion ? (
                                  <span className="inline-block rounded border border-slate-200 bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700">
                                    {m.ubicacion}
                                  </span>
                                ) : (
                                  <span className="text-slate-400">—</span>
                                )}
                              </td>
                              <td className="px-3 py-2 text-right font-mono font-semibold text-slate-900 whitespace-nowrap">
                                {m.precioUnitario && m.precioUnitario > 0
                                  ? formatMoney(m.precioUnitario, '$')
                                  : '—'}
                              </td>
                              <td className="px-3 py-2">
                                {invoicedMatch ? (
                                  <div>
                                    <span className="inline-block rounded bg-red-100 px-1.5 py-0.5 text-[10px] font-bold text-red-700">
                                      Vendida ({invoicedMatch.correlativo})
                                    </span>
                                    {invoicedMatch.asesorNombre && (
                                      <div className="mt-0.5 text-[10px] text-slate-500">
                                        {invoicedMatch.asesorNombre}
                                      </div>
                                    )}
                                  </div>
                                ) : m.vendidaManual ? (
                                  <div>
                                    <span className="inline-block rounded bg-red-100 px-1.5 py-0.5 text-[10px] font-bold text-red-700">
                                      Vendida manual
                                    </span>
                                    {(m.vendidaNota || m.vendidaPor || m.vendidaFecha) && (
                                      <div className="mt-0.5 max-w-[160px] truncate text-[10px] text-slate-600" title={m.vendidaNota}>
                                        {m.vendidaNota || `${m.vendidaPor || ''} ${m.vendidaFecha || ''}`.trim()}
                                      </div>
                                    )}
                                  </div>
                                ) : isManualOrStatusSold ? (
                                  <span className="inline-block rounded bg-red-100 px-1.5 py-0.5 text-[10px] font-bold text-red-700">
                                    {m.estadoEquipo || 'Vendida'}
                                  </span>
                                ) : (
                                  <span className="inline-block rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700">
                                    Disponible
                                  </span>
                                )}
                              </td>
                              {onToggleMachineManualSale && (
                                <td className="px-3 py-2 text-right whitespace-nowrap">
                                  {invoicedMatch ? (
                                    <span className="text-[10px] text-slate-400">
                                      Por proforma
                                    </span>
                                  ) : m.vendidaManual ? (
                                    <button
                                      type="button"
                                      disabled={togglingManualSaleId === m.id}
                                      onClick={async () => {
                                        setTogglingManualSaleId(m.id);
                                        setExcelMessage(null);
                                        try {
                                          const res = await onToggleMachineManualSale(
                                            m.id,
                                            false
                                          );
                                          if (res.ok) {
                                            setExcelMessage({
                                              type: 'ok',
                                              text: `Máquina ${m.modelo} (${m.serie || 'S/N'}) marcada como disponible nuevamente.`,
                                            });
                                          } else {
                                            setExcelMessage({
                                              type: 'err',
                                              text: res.error || 'No se pudo actualizar.',
                                            });
                                          }
                                        } finally {
                                          setTogglingManualSaleId(null);
                                        }
                                      }}
                                      className="rounded border border-slate-300 bg-white px-2 py-1 text-[10px] font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                                    >
                                      {togglingManualSaleId === m.id ? '...' : 'Desmarcar'}
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setManualSaleTarget(m);
                                        setManualSaleNote('');
                                      }}
                                      className="rounded border border-red-200 bg-white px-2 py-1 text-[10px] font-semibold text-red-700 hover:bg-red-50"
                                    >
                                      Marcar vendida
                                    </button>
                                  )}
                                </td>
                              )}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          ) : canSeeTeamTab ? (
            <div className="space-y-5">
              {userActionMsg && (
                <div
                  className={`rounded-xl border px-3.5 py-2.5 text-xs ${
                    userActionMsg.type === 'ok'
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                      : 'border-red-200 bg-red-50 text-red-700'
                  }`}
                >
                  <p className="font-semibold">{userActionMsg.text}</p>
                  {userActionMsg.credentials && (
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-200 bg-white px-3 py-2 font-mono text-[11px] text-slate-800">
                      <span>
                        Usuario: <strong>{userActionMsg.credentials.identifier}</strong> ·
                        Contraseña: <strong>{userActionMsg.credentials.password}</strong>
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          const text = `Acceso a Platino Proformas\nUsuario: ${userActionMsg.credentials!.identifier}\nContraseña: ${userActionMsg.credentials!.password}`;
                          void navigator.clipboard.writeText(text);
                          setCopiedCredentials(true);
                          window.setTimeout(() => setCopiedCredentials(false), 1800);
                        }}
                        className="inline-flex items-center gap-1 rounded bg-slate-900 px-2 py-1 font-sans text-[10px] font-semibold text-white hover:bg-slate-800"
                      >
                        {copiedCredentials ? (
                          <Check className="h-3 w-3 text-emerald-400" />
                        ) : (
                          <Copy className="h-3 w-3" />
                        )}
                        <span>{copiedCredentials ? 'Copiado' : 'Copiar acceso'}</span>
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Acceso propio del Administrador único (vinculado al mismo UID/correo) */}
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setSavingAdminCreds(true);
                  setUserActionMsg(null);
                  try {
                    const res = await onSaveAdminCredentials({
                      username: adminUsername.trim(),
                      password: adminNewPass,
                      currentPassword: adminCurrentPass || undefined,
                    });
                    if (!res.ok) {
                      setUserActionMsg({
                        type: 'err',
                        text:
                          res.error ||
                          'No se pudo configurar tu usuario y contraseña de administrador.',
                      });
                      return;
                    }
                    setUserActionMsg({
                      type: 'ok',
                      text: `Acceso de administrador vinculado correctamente a ${currentUserEmail}. Ya puedes ingresar con tu usuario o correo sin usar Google y sin duplicar el administrador.`,
                      credentials: {
                        identifier: `${adminUsername.trim().toLowerCase()} (o ${currentUserEmail})`,
                        password: adminNewPass,
                      },
                    });
                    setAdminCurrentPass('');
                    setAdminNewPass('');
                  } finally {
                    setSavingAdminCreds(false);
                  }
                }}
                className="rounded-xl border border-slate-200 bg-white p-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-1.5">
                      <ShieldCheck className="h-4 w-4 text-red-600" />
                      <h3 className="text-xs font-bold text-slate-900">
                        Mi acceso de Administrador (Usuario y Contraseña)
                      </h3>
                    </div>
                    <p className="mt-0.5 text-[11px] text-slate-500">
                      Vincula tu usuario y contraseña directamente a tu cuenta única{' '}
                      <span className="font-mono font-semibold text-slate-700">
                        {currentUserEmail}
                      </span>{' '}
                      para iniciar sesión sin Google y sin duplicar administrador ni permisos.
                    </p>
                  </div>
                  <span
                    className={`rounded-md border px-2 py-0.5 text-[10px] font-semibold ${
                      hasLinkedPassword
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                        : 'border-amber-200 bg-amber-50 text-amber-800'
                    }`}
                  >
                    {hasLinkedPassword
                      ? 'Contraseña vinculada'
                      : 'Solo Google (vincula clave aquí)'}
                  </span>
                </div>

                <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-700">
                      Usuario de administrador *
                    </label>
                    <input
                      type="text"
                      required
                      value={adminUsername}
                      onChange={(e) => setAdminUsername(e.target.value)}
                      placeholder="aramos"
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 outline-none focus:border-red-600"
                    />
                  </div>

                  {hasLinkedPassword && (
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-slate-700">
                        Contraseña actual
                      </label>
                      <input
                        type="password"
                        value={adminCurrentPass}
                        onChange={(e) => setAdminCurrentPass(e.target.value)}
                        placeholder="Si deseas cambiarla"
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 outline-none focus:border-red-600"
                      />
                    </div>
                  )}

                  <div className={hasLinkedPassword ? '' : 'sm:col-span-2'}>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-700">
                      {hasLinkedPassword ? 'Nueva contraseña *' : 'Crear contraseña *'}
                    </label>
                    <div className="relative">
                      <input
                        type={showAdminNewPass ? 'text' : 'password'}
                        required
                        minLength={6}
                        value={adminNewPass}
                        onChange={(e) => setAdminNewPass(e.target.value)}
                        placeholder="Mínimo 6 caracteres"
                        className="w-full rounded-lg border border-slate-300 bg-white py-2 pr-9 pl-3 font-mono text-xs text-slate-900 outline-none focus:border-red-600"
                      />
                      <button
                        type="button"
                        onClick={() => setShowAdminNewPass((v) => !v)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                      >
                        {showAdminNewPass ? (
                          <EyeOff className="h-3.5 w-3.5" />
                        ) : (
                          <Eye className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>
                  </div>
                </div>

                <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[10px] text-slate-500">
                    Desde cualquier navegador podrás entrar con{' '}
                    <span className="font-mono font-semibold">
                      {currentUserEmail.split('@')[0]}
                    </span>{' '}
                    o <span className="font-mono font-semibold">{currentUserEmail}</span>.
                  </p>
                  <button
                    type="submit"
                    disabled={savingAdminCreds}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                  >
                    <KeyRound className="h-3.5 w-3.5" />
                    <span>
                      {savingAdminCreds
                        ? 'Guardando...'
                        : hasLinkedPassword
                          ? 'Actualizar contraseña admin'
                          : 'Vincular usuario y contraseña'}
                    </span>
                  </button>
                </div>
              </form>

              {/* Crear usuario y contraseña (solo usuarios estándar) */}
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  setCreatingUser(true);
                  setUserActionMsg(null);
                  try {
                    const submittedIdentifier = newUserIdentifier.trim();
                    const submittedPassword = newUserPassword;
                    const res = await onCreateTeamUser({
                      displayName: newUserName.trim(),
                      identifier: submittedIdentifier,
                      password: submittedPassword,
                      mustChangePassword: newUserMustChange,
                      permissions: newUserPerms,
                    });
                    if (!res.ok) {
                      setUserActionMsg({
                        type: 'err',
                        text: res.error || 'No se pudo crear el usuario.',
                      });
                      return;
                    }
                    setUserActionMsg({
                      type: 'ok',
                      text: `Usuario "${newUserName.trim()}" creado y habilitado.`,
                      credentials: {
                        identifier: res.username || submittedIdentifier,
                        password: submittedPassword,
                      },
                    });
                    setNewUserName('');
                    setNewUserIdentifier('');
                    setNewUserPassword('');
                    setNewUserMustChange(true);
                    setNewUserPerms(DEFAULT_ADVISOR_PERMISSIONS);
                  } finally {
                    setCreatingUser(false);
                  }
                }}
                className="rounded-xl border border-slate-200 bg-slate-50 p-4"
              >
                <div>
                  <h3 className="text-xs font-bold text-slate-900">
                    Crear nuevo usuario y contraseña
                  </h3>
                  <p className="mt-0.5 text-[11px] text-slate-500">
                    Los usuarios solo pueden ingresar con el usuario y contraseña que
                    crees aquí (no se permite acceso con Google a usuarios). Si agregas
                    un correo real opcional, también podrán usar Reset por correo.
                  </p>
                </div>

                <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-700">
                      Nombre completo *
                    </label>
                    <input
                      type="text"
                      required
                      value={newUserName}
                      onChange={(e) => setNewUserName(e.target.value)}
                      placeholder="Nombre y Apellido"
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 outline-none focus:border-red-600"
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-700">
                      Usuario *
                    </label>
                    <input
                      type="text"
                      required
                      value={newUserIdentifier}
                      onChange={(e) => setNewUserIdentifier(e.target.value)}
                      placeholder="ej. lavila"
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 outline-none focus:border-red-600"
                    />
                  </div>

                  <div>
                    <div className="mb-1 flex items-center justify-between">
                      <label className="text-[11px] font-semibold text-slate-700">
                        Contraseña inicial *
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          setNewUserPassword(generateRandomPassword(10));
                          setShowNewUserPassword(true);
                        }}
                        className="inline-flex items-center gap-1 text-[10px] font-semibold text-red-600 hover:underline"
                      >
                        <RefreshCw className="h-3 w-3" />
                        <span>Generar</span>
                      </button>
                    </div>
                    <div className="relative">
                      <input
                        type={showNewUserPassword ? 'text' : 'password'}
                        required
                        minLength={6}
                        value={newUserPassword}
                        onChange={(e) => setNewUserPassword(e.target.value)}
                        placeholder="Mínimo 6 caracteres"
                        className="w-full rounded-lg border border-slate-300 bg-white py-2 pr-9 pl-3 font-mono text-xs text-slate-900 outline-none focus:border-red-600"
                      />
                      <button
                        type="button"
                        onClick={() => setShowNewUserPassword((v) => !v)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                      >
                        {showNewUserPassword ? (
                          <EyeOff className="h-3.5 w-3.5" />
                        ) : (
                          <Eye className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>
                  </div>
                </div>

                <label className="mt-3 flex items-center gap-2 text-xs text-slate-700">
                  <input
                    type="checkbox"
                    checked={newUserMustChange}
                    onChange={(e) => setNewUserMustChange(e.target.checked)}
                    className="h-3.5 w-3.5 rounded border-slate-300 text-red-600 focus:ring-red-600"
                  />
                  <span>Solicitar cambio de contraseña en el primer inicio de sesión</span>
                </label>

                <div className="mt-3 rounded-lg border border-slate-200 bg-white p-3">
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-bold text-slate-800">
                      Lo que este usuario puede ver y hacer
                    </span>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setNewUserPerms({ ...DEFAULT_ADVISOR_PERMISSIONS })}
                        className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-semibold text-slate-700 hover:bg-slate-100"
                      >
                        Asesor estándar
                      </button>
                      <button
                        type="button"
                        onClick={() => setNewUserPerms({ ...READONLY_PERMISSIONS })}
                        className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-semibold text-slate-700 hover:bg-slate-100"
                      >
                        Solo lectura (sus proformas)
                      </button>
                      <button
                        type="button"
                        onClick={() => setNewUserPerms({ ...FULL_PERMISSIONS })}
                        className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-semibold text-slate-700 hover:bg-slate-100"
                      >
                        Todo habilitado
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                    {PERMISSION_LABELS.map(({ key, label }) => (
                      <label
                        key={key}
                        className="flex items-start gap-2 rounded px-1.5 py-1 text-[11px] text-slate-700 hover:bg-slate-50"
                      >
                        <input
                          type="checkbox"
                          checked={newUserPerms[key]}
                          onChange={(e) =>
                            setNewUserPerms((prev) => ({
                              ...prev,
                              [key]: e.target.checked,
                            }))
                          }
                          className="mt-0.5 h-3.5 w-3.5 rounded border-slate-300 text-red-600 focus:ring-red-600"
                        />
                        <span>{label}</span>
                      </label>
                    ))}
                  </div>
                </div>

                <div className="mt-3 flex justify-end">
                  <button
                    type="submit"
                    disabled={creatingUser}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                  >
                    <UserPlus className="h-3.5 w-3.5" />
                    <span>{creatingUser ? 'Creando usuario...' : 'Crear usuario'}</span>
                  </button>
                </div>
              </form>

              {/* Lista de usuarios registrados */}
              <div className="rounded-xl border border-slate-200 bg-white p-4">
                <div className="mb-3 flex items-center justify-between">
                  <div>
                    <h3 className="text-xs font-bold text-slate-900">
                      Usuarios registrados ({teamMembers.length})
                    </h3>
                    <p className="text-[11px] text-slate-500">
                      Habilita, deshabilita o edita los permisos permitidos para cada
                      usuario.
                    </p>
                  </div>
                </div>

                <div className="space-y-2">
                  {teamMembers.map((m) => {
                    const isSelf = m.uid === currentUserUid;
                    const isMemberAdmin = m.role === 'admin';
                    const isEditing = editingMemberUid === m.uid;
                    const synthetic = isSyntheticLoginEmail(m.email);
                    const allowedCount = isMemberAdmin
                      ? PERMISSION_LABELS.length
                      : PERMISSION_LABELS.filter((p) => m.permissions[p.key]).length;

                    return (
                      <div
                        key={m.uid}
                        className={`rounded-xl border p-3 ${
                          m.enabled
                            ? 'border-slate-200 bg-white'
                            : 'border-red-200 bg-red-50/40'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <p className="truncate text-xs font-bold text-slate-900">
                                {m.displayName || m.username}
                              </p>
                              <span
                                className={`font-mono text-[10px] font-semibold uppercase ${
                                  isMemberAdmin ? 'text-red-700' : 'text-slate-600'
                                }`}
                              >
                                {isMemberAdmin ? 'Administrador único' : 'Usuario'}
                              </span>
                              <span className="text-[10px] text-slate-400">·</span>
                              <span className="text-[10px] text-slate-500">
                                {isMemberAdmin
                                  ? m.authMethod === 'password'
                                    ? 'Usuario/clave o Google'
                                    : 'Google (Admin)'
                                  : 'Usuario y clave'}
                              </span>
                              <span className="text-[10px] text-slate-400">·</span>
                              <span
                                className={`text-[10px] font-semibold ${
                                  m.enabled ? 'text-emerald-700' : 'text-red-600'
                                }`}
                              >
                                {m.enabled ? 'Habilitado' : 'Deshabilitado'}
                              </span>
                            </div>
                            <p className="mt-0.5 truncate font-mono text-[11px] text-slate-500">
                              {synthetic ? `Usuario: ${m.username}` : `${m.username} (${m.email})`}
                              <span className="ml-2 font-sans text-slate-400">
                                ({allowedCount}/{PERMISSION_LABELS.length} permisos)
                              </span>
                            </p>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5">
                            {m.authMethod === 'password' && (
                              <button
                                type="button"
                                disabled={busyMemberUid === m.uid}
                                onClick={async () => {
                                  setBusyMemberUid(m.uid);
                                  setUserActionMsg(null);
                                  try {
                                    const res = await onResetUserPasswordEmail(m.email);
                                    setUserActionMsg(
                                      res.ok
                                        ? {
                                            type: 'ok',
                                            text: `Enlace de restablecimiento enviado a ${m.email}.`,
                                          }
                                        : {
                                            type: 'err',
                                            text:
                                              res.error ||
                                              'No se pudo enviar el enlace de restablecimiento.',
                                          }
                                    );
                                  } finally {
                                    setBusyMemberUid(null);
                                  }
                                }}
                                title={
                                  synthetic
                                    ? 'Usuario sin correo real; requiere correo real para envío de Reset'
                                    : 'Enviar correo para restablecer contraseña'
                                }
                                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                              >
                                <KeyRound className="h-3 w-3 text-slate-500" />
                                <span>Reset</span>
                              </button>
                            )}

                            {!isSelf && !isMemberAdmin && (
                              <>
                                <button
                                  type="button"
                                  disabled={busyMemberUid === m.uid}
                                  onClick={async () => {
                                    setBusyMemberUid(m.uid);
                                    setUserActionMsg(null);
                                    try {
                                      const res = await onToggleUserEnabled(
                                        m.uid,
                                        !m.enabled
                                      );
                                      if (!res.ok) {
                                        setUserActionMsg({
                                          type: 'err',
                                          text: res.error || 'Error al actualizar estado.',
                                        });
                                      }
                                    } finally {
                                      setBusyMemberUid(null);
                                    }
                                  }}
                                  className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold disabled:opacity-50 ${
                                    m.enabled
                                      ? 'border-red-200 bg-white text-red-600 hover:bg-red-50'
                                      : 'border-emerald-200 bg-emerald-600 text-white hover:bg-emerald-700'
                                  }`}
                                >
                                  {m.enabled ? (
                                    <>
                                      <Ban className="h-3 w-3" />
                                      <span>Deshabilitar</span>
                                    </>
                                  ) : (
                                    <>
                                      <Check className="h-3 w-3" />
                                      <span>Habilitar</span>
                                    </>
                                  )}
                                </button>

                                <button
                                  type="button"
                                  onClick={() => {
                                    if (isEditing) {
                                      setEditingMemberUid(null);
                                    } else {
                                      setEditingMemberUid(m.uid);
                                      setEditingMemberPerms({ ...m.permissions });
                                    }
                                  }}
                                  className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[11px] font-semibold ${
                                    isEditing
                                      ? 'border-slate-900 bg-slate-900 text-white'
                                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                                  }`}
                                >
                                  <SlidersHorizontal className="h-3 w-3" />
                                  <span>Permisos</span>
                                </button>
                              </>
                            )}
                          </div>
                        </div>

                        {isEditing && !isMemberAdmin && (
                          <div className="mt-3 border-t border-slate-200 pt-3">
                            <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                              <span className="text-[11px] font-bold text-slate-800">
                                Módulos permitidos para este usuario
                              </span>

                              <div className="flex flex-wrap items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setEditingMemberPerms({ ...DEFAULT_ADVISOR_PERMISSIONS })
                                  }
                                  className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-semibold text-slate-700 hover:bg-slate-100"
                                >
                                  Asesor estándar
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setEditingMemberPerms({ ...READONLY_PERMISSIONS })
                                  }
                                  className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-semibold text-slate-700 hover:bg-slate-100"
                                >
                                  Solo lectura
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setEditingMemberPerms({ ...FULL_PERMISSIONS })
                                  }
                                  className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-[10px] font-semibold text-slate-700 hover:bg-slate-100"
                                >
                                  Todo
                                </button>
                              </div>
                            </div>

                            <div className="grid grid-cols-1 gap-1.5 rounded-lg border border-slate-100 bg-slate-50/70 p-2.5 sm:grid-cols-2">
                              {PERMISSION_LABELS.map(({ key, label }) => (
                                <label
                                  key={key}
                                  className="flex items-start gap-2 rounded px-1.5 py-1 text-[11px] text-slate-700 hover:bg-white"
                                >
                                  <input
                                    type="checkbox"
                                    checked={editingMemberPerms[key]}
                                    onChange={(e) =>
                                      setEditingMemberPerms((prev) => ({
                                        ...prev,
                                        [key]: e.target.checked,
                                      }))
                                    }
                                    className="mt-0.5 h-3.5 w-3.5 rounded border-slate-300 text-red-600 focus:ring-red-600"
                                  />
                                  <span>{label}</span>
                                </label>
                              ))}
                            </div>

                            <div className="mt-2.5 flex justify-end gap-2">
                              <button
                                type="button"
                                onClick={() => setEditingMemberUid(null)}
                                className="rounded-lg border border-slate-200 px-3 py-1.5 text-[11px] font-semibold text-slate-600 hover:bg-slate-50"
                              >
                                Cancelar
                              </button>
                              <button
                                type="button"
                                disabled={savingMemberAccess}
                                onClick={async () => {
                                  setSavingMemberAccess(true);
                                  setUserActionMsg(null);
                                  try {
                                    const res = await onUpdateUserAccess(
                                      m.uid,
                                      editingMemberPerms
                                    );
                                    if (res.ok) {
                                      setUserActionMsg({
                                        type: 'ok',
                                        text: `Permisos actualizados para ${m.displayName || m.username}.`,
                                      });
                                      setEditingMemberUid(null);
                                    } else {
                                      setUserActionMsg({
                                        type: 'err',
                                        text: res.error || 'No se pudieron guardar los permisos.',
                                      });
                                    }
                                  } finally {
                                    setSavingMemberAccess(false);
                                  }
                                }}
                                className="rounded-lg bg-slate-900 px-3.5 py-1.5 text-[11px] font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                              >
                                {savingMemberAccess ? 'Guardando...' : 'Guardar permisos'}
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
