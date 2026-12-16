import React, { useEffect, useMemo, useState } from 'react';
import {
  EmailAuthProvider,
  reauthenticateWithCredential,
  updatePassword,
} from 'firebase/auth';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  ChevronDown,
  Copy,
  Download,
  Eye,
  KeyRound,
  LogOut,
  FilePlus2,
  FileSearch,
  Pencil,
  RefreshCw,
  Settings,
  Share2,
  ShieldCheck,
  Smartphone,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { AdvisorModal } from './components/AdvisorModal.tsx';
import { CounterModal } from './components/CounterModal.tsx';
import type { VerifiedMemberContext } from './components/FirebaseGate.tsx';
import { ProformaDirectoryView } from './components/ProformaDirectoryView.tsx';
import { ProformaDocumentView } from './components/ProformaDocumentView.tsx';
import { ProformaEditorPanel } from './components/ProformaEditorPanel.tsx';
import { SettingsModal, type SettingsTab } from './components/SettingsModal.tsx';
import { isSyntheticLoginEmail } from './firebase.ts';
import { useProformaSync } from './hooks/useProformaSync.ts';
import {
  findItemSoldConflict,
  type AdvisorProfile,
  type BrandingSettings,
  type CounterConfig,
  type MachineCatalogItem,
  type SavedAdvisor,
} from './shared/proforma.ts';
import { exportProformaToPdf } from './utils/pdfExport.ts';

const ADVISOR_STORAGE_KEY = 'platino_advisor_profile_v1';

function loadInitialAdvisor(defaultName: string, defaultEmail: string): AdvisorProfile {
  const cleanEmail = isSyntheticLoginEmail(defaultEmail) ? '' : defaultEmail;
  try {
    const raw = localStorage.getItem(ADVISOR_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<AdvisorProfile>;
      if (parsed.sessionId) {
        return {
          sessionId: parsed.sessionId,
          savedAdvisorId: parsed.savedAdvisorId,
          nombre: parsed.nombre || defaultName,
          cargo: parsed.cargo || 'Asesor Comercial',
          correo: parsed.correo || cleanEmail,
          telefono: parsed.telefono || '',
          firmaDataUrl: parsed.firmaDataUrl || '',
          color: parsed.color || '#dc2626',
        };
      }
    }
  } catch {
    // Ignore storage error
  }
  const fresh: AdvisorProfile = {
    sessionId: `usr-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    nombre: defaultName,
    cargo: 'Asesor Comercial',
    correo: cleanEmail,
    telefono: '',
    firmaDataUrl: '',
    color: '#dc2626',
  };
  try {
    localStorage.setItem(ADVISOR_STORAGE_KEY, JSON.stringify(fresh));
  } catch {
    // Ignore storage error
  }
  return fresh;
}

function readUrlState(): { proformaId: string | null; readOnly: boolean } {
  const params = new URLSearchParams(window.location.search);
  const proformaId = params.get('proforma');
  const modo = params.get('modo');
  return {
    proformaId: proformaId ? proformaId.trim() : null,
    readOnly: modo === 'consulta',
  };
}

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export default function App({ authContext }: { authContext: VerifiedMemberContext }) {
  const currentUser = authContext?.user ?? null;
  const userEmail = currentUser?.email || '';
  const hasLinkedPassword = Boolean(
    currentUser?.providerData?.some((p) => p.providerId === 'password')
  );
  const accountLabel = isSyntheticLoginEmail(userEmail)
    ? authContext.username
    : userEmail || authContext.username;
  const defaultDisplayName = currentUser?.displayName || authContext.username || '';

  const perms = authContext.permissions;
  const isAdmin = authContext.isAdmin;
  const canViewDirectory = isAdmin || perms.verDirectorio;
  const canCreate = isAdmin || perms.crearProforma;
  const canEdit = isAdmin || perms.editarProforma;
  const canDelete = isAdmin || perms.eliminarProforma;
  const canExportPdf = isAdmin || perms.exportarPdf;
  const canViewAdvisorsSettings = isAdmin || perms.verAjustesAsesores;
  const canViewBrandingSettings = isAdmin || perms.verAjustesMarca;
  const canViewExcelSettings = isAdmin || perms.verCatalogoExcel;
  const canViewCounter = isAdmin || perms.verContador;
  const canOpenCatalogInventory = canViewExcelSettings || canCreate || canEdit;
  const canOpenAnySettings =
    isAdmin ||
    canViewAdvisorsSettings ||
    canViewBrandingSettings ||
    canOpenCatalogInventory;

  const [advisor, setAdvisor] = useState<AdvisorProfile>(() =>
    loadInitialAdvisor(defaultDisplayName, userEmail)
  );
  const [routeState, setRouteState] = useState(readUrlState);
  const [isDraftMode, setIsDraftMode] = useState(false);
  const [advisorModalOpen, setAdvisorModalOpen] = useState(false);
  const [pendingCreateAfterAdvisor, setPendingCreateAfterAdvisor] = useState(false);
  const [counterModalOpen, setCounterModalOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('advisor');
  const [shareMenuOpen, setShareMenuOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [copiedType, setCopiedType] = useState<'edit' | 'view' | null>(null);
  const [exporting, setExporting] = useState(false);
  const [creating, setCreating] = useState(false);
  const [actionError, setActionError] = useState('');
  const [updateSuccessMsg, setUpdateSuccessMsg] = useState('');
  const [pendingNavigation, setPendingNavigation] = useState<{
    proformaId: string | null;
    readOnly: boolean;
    openNewDraft?: boolean;
  } | null>(null);
  const [showPreview, setShowPreview] = useState(false);
  const [deferredInstallPrompt, setDeferredInstallPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [isStandalonePwa, setIsStandalonePwa] = useState(false);
  const [iosInstallGuideOpen, setIosInstallGuideOpen] = useState(false);

  // Modal de cambio de contraseña personal (para usuarios con contraseña)
  const [changePassOpen, setChangePassOpen] = useState(false);
  const [currentPass, setCurrentPass] = useState('');
  const [nextPass, setNextPass] = useState('');
  const [confirmNextPass, setConfirmNextPass] = useState('');
  const [changingPass, setChangingPass] = useState(false);
  const [passMsg, setPassMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null
  );

  const currentRoom = isDraftMode ? '__draft__' : routeState.proformaId || 'directory';
  const effectiveReadOnly = routeState.readOnly || !canEdit;

  const {
    connectionState,
    activeProforma,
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
    hasUnsavedChanges,
    updatingProforma,
    saveActiveProformaChanges,
    discardActiveProformaChanges,
    lastExchangeRate,
    saveLastExchangeRate,
  } = useProformaSync({
    room: currentRoom,
    advisor,
    uid: currentUser?.uid || '',
    userEmail: accountLabel,
    isAdmin,
    permissions: perms,
  });

  // Vincular automáticamente el usuario autenticado con su perfil de asesor (mismo UID) y usar su nombre completo registrado
  const autoLinkedUidRef = React.useRef<string>('');
  const upgradedNameUidRef = React.useRef<string>('');
  useEffect(() => {
    const uid = currentUser?.uid || '';
    if (!uid) return;

    const cleanAccountEmail = isSyntheticLoginEmail(userEmail) ? '' : userEmail.trim();
    const resolvedFullName = (
      ownDisplayName ||
      currentUser?.displayName ||
      authContext.username ||
      ''
    ).trim();

    const matchedByUid = advisors.find((a) => a.id === uid);
    const matchedByEmail =
      !matchedByUid && cleanAccountEmail
        ? advisors.find(
            (a) => a.correo.trim().toLowerCase() === cleanAccountEmail.toLowerCase()
          )
        : undefined;
    const matched = matchedByUid || matchedByEmail;

    if (matched) {
      const isStoredNameJustUsername =
        matched.nombre.trim().toLowerCase() === authContext.username.trim().toLowerCase() &&
        resolvedFullName &&
        resolvedFullName.toLowerCase() !== authContext.username.trim().toLowerCase();

      const effectiveName = isStoredNameJustUsername
        ? resolvedFullName
        : matched.nombre || resolvedFullName;

      if (isStoredNameJustUsername && upgradedNameUidRef.current !== uid) {
        upgradedNameUidRef.current = uid;
        void saveAdvisorProfile({
          id: matched.id,
          nombre: effectiveName,
          cargo: matched.cargo || 'Asesor Comercial',
          correo: matched.correo || cleanAccountEmail,
          telefono: matched.telefono || '',
          firmaDataUrl: matched.firmaDataUrl || '',
          color: matched.color || '#dc2626',
        });
      }

      if (
        matched.id !== advisor.savedAdvisorId ||
        effectiveName !== advisor.nombre ||
        matched.cargo !== advisor.cargo ||
        matched.telefono !== advisor.telefono ||
        matched.firmaDataUrl !== advisor.firmaDataUrl
      ) {
        const next: AdvisorProfile = {
          sessionId: advisor.sessionId,
          savedAdvisorId: matched.id,
          nombre: effectiveName,
          cargo: matched.cargo || 'Asesor Comercial',
          correo: matched.correo || cleanAccountEmail,
          telefono: matched.telefono || '',
          firmaDataUrl: matched.firmaDataUrl || '',
          color: matched.color || '#dc2626',
        };
        setAdvisor(next);
        try {
          localStorage.setItem(ADVISOR_STORAGE_KEY, JSON.stringify(next));
        } catch {
          // Ignore storage error
        }
      }
      return;
    }

    if (connectionState === 'connected' && autoLinkedUidRef.current !== uid) {
      if (!ownDisplayName && !currentUser?.displayName) return;
      autoLinkedUidRef.current = uid;
      const initialName = (resolvedFullName || advisor.nombre || authContext.username || 'Asesor').trim();
      void saveAdvisorProfile({
        id: uid,
        nombre: initialName,
        cargo: advisor.cargo || 'Asesor Comercial',
        correo: advisor.correo || cleanAccountEmail,
        telefono: advisor.telefono || '',
        firmaDataUrl: advisor.firmaDataUrl || '',
        color: advisor.color || '#dc2626',
      })
        .then((saved) => {
          const next: AdvisorProfile = {
            sessionId: advisor.sessionId,
            savedAdvisorId: saved.id,
            nombre: saved.nombre,
            cargo: saved.cargo,
            correo: saved.correo,
            telefono: saved.telefono,
            firmaDataUrl: saved.firmaDataUrl,
            color: saved.color,
          };
          setAdvisor(next);
          try {
            localStorage.setItem(ADVISOR_STORAGE_KEY, JSON.stringify(next));
          } catch {
            // Ignore storage error
          }
        })
        .catch(() => {
          const fallback: AdvisorProfile = {
            ...advisor,
            savedAdvisorId: uid,
            nombre: initialName,
            correo: advisor.correo || cleanAccountEmail,
          };
          setAdvisor(fallback);
        });
    }
  }, [
    currentUser?.uid,
    currentUser?.displayName,
    advisors,
    connectionState,
    userEmail,
    ownDisplayName,
    authContext.username,
    advisor,
    saveAdvisorProfile,
  ]);

  // Si la proforma abierta tiene guardado el usuario (ej. "lavila") en lugar de su nombre real ("Luis Avila"), actualizarla
  useEffect(() => {
    if (!activeProforma || effectiveReadOnly) return;
    const realName = (ownDisplayName || advisor.nombre || '').trim();
    if (
      realName &&
      realName.toLowerCase() !== authContext.username.trim().toLowerCase() &&
      activeProforma.asesorNombre.trim().toLowerCase() === authContext.username.trim().toLowerCase()
    ) {
      patchProforma({ asesorNombre: realName }, { autoSave: true });
    }
  }, [activeProforma, effectiveReadOnly, ownDisplayName, advisor.nombre, authContext.username, patchProforma]);

  useEffect(() => {
    const onPopState = () => {
      setRouteState(readUrlState());
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // Detectar disponibilidad de instalación PWA en celular, tablet o escritorio
  useEffect(() => {
    const checkStandalone = () => {
      const standaloneMatch = window.matchMedia('(display-mode: standalone)').matches;
      const iosStandalone = Boolean(
        (window.navigator as Navigator & { standalone?: boolean }).standalone
      );
      setIsStandalonePwa(standaloneMatch || iosStandalone);
    };
    checkStandalone();

    const handleBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredInstallPrompt(e as BeforeInstallPromptEvent);
    };
    const handleAppInstalled = () => {
      setDeferredInstallPrompt(null);
      setIsStandalonePwa(true);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstall);
    window.addEventListener('appinstalled', handleAppInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  const isIosDevice = useMemo(() => {
    if (typeof navigator === 'undefined') return false;
    return /iphone|ipad|ipod/i.test(navigator.userAgent);
  }, []);

  const canPromptInstall = !isStandalonePwa && (Boolean(deferredInstallPrompt) || isIosDevice);

  const handleInstallAppClick = async () => {
    if (deferredInstallPrompt) {
      await deferredInstallPrompt.prompt();
      const choice = await deferredInstallPrompt.userChoice;
      if (choice.outcome === 'accepted') {
        setDeferredInstallPrompt(null);
      }
      return;
    }
    if (isIosDevice) {
      setIosInstallGuideOpen(true);
    }
  };

  useEffect(() => {
    if (routeState.proformaId && !effectiveReadOnly && !advisor.nombre.trim()) {
      setAdvisorModalOpen(true);
    }
  }, [routeState.proformaId, effectiveReadOnly, advisor.nombre]);

  const navigateTo = async (
    proformaId: string | null,
    readOnly = false,
    skipUnsavedCheck = false
  ) => {
    if (
      !skipUnsavedCheck &&
      activeProforma &&
      activeProforma.id !== '__draft__' &&
      hasUnsavedChanges &&
      !effectiveReadOnly
    ) {
      setPendingNavigation({ proformaId, readOnly });
      return;
    }
    await discardActiveProformaChanges();
    const url = new URL(window.location.href);
    if (proformaId) {
      url.searchParams.set('proforma', proformaId);
      if (readOnly || !canEdit) {
        url.searchParams.set('modo', 'consulta');
      } else {
        url.searchParams.delete('modo');
      }
    } else {
      url.searchParams.delete('proforma');
      url.searchParams.delete('modo');
    }
    window.history.pushState({}, '', url.toString());
    setIsDraftMode(false);
    setRouteState({ proformaId, readOnly: readOnly || !canEdit });
    setShareMenuOpen(false);
    setShowPreview(false);
    setActionError('');
    setUpdateSuccessMsg('');
  };

  const activeProformaHasSoldConflict = useMemo(() => {
    if (!activeProforma) return false;
    return activeProforma.items.some(
      (item) =>
        findItemSoldConflict(activeProforma, item, machines, invoicedEntries).isSold
    );
  }, [activeProforma, machines, invoicedEntries]);

  useEffect(() => {
    if (activeProformaHasSoldConflict && showPreview) {
      setShowPreview(false);
      setActionError(
        'Esta proforma contiene una máquina vendida en otra operación. Cambia la serie vendida para habilitar la previsualización y el PDF.'
      );
    }
  }, [activeProformaHasSoldConflict, showPreview]);

  const openSettings = (preferredTab: SettingsTab = 'advisor') => {
    const isAllowed = (tab: SettingsTab) => {
      if (tab === 'advisor') return canViewAdvisorsSettings;
      if (tab === 'clients') return true;
      if (tab === 'branding') return canViewBrandingSettings;
      if (tab === 'excel') return canOpenCatalogInventory;
      if (tab === 'team') return isAdmin;
      return false;
    };
    const fallback: SettingsTab = canViewAdvisorsSettings
      ? 'advisor'
      : canViewBrandingSettings
        ? 'branding'
        : canOpenCatalogInventory
          ? 'excel'
          : 'team';
    setSettingsTab(isAllowed(preferredTab) ? preferredTab : fallback);
    setSettingsOpen(true);
  };

  const openNewDraftRequest = (advisorData: AdvisorProfile) => {
    if (!canCreate) {
      setActionError('Tu usuario no tiene permiso para crear nuevas proformas.');
      return;
    }
    setActionError('');
    startNewDraftProforma(advisorData);
    setIsDraftMode(true);
    setShowPreview(false);
    setShareMenuOpen(false);
  };

  const handleRegisterDraft = async () => {
    if (!canCreate || !activeProforma || activeProforma.id !== '__draft__') return;
    if (activeProformaHasSoldConflict) {
      setActionError(
        'Esta proforma incluye una máquina vendida. Cambia la serie de la máquina vendida antes de registrarla.'
      );
      return;
    }
    setCreating(true);
    setActionError('');
    try {
      const created = await createProforma(advisor, activeProforma);
      await navigateTo(created.correlativo, false, true);
    } catch (err) {
      setActionError(
        err instanceof Error
          ? err.message
          : 'No se pudo registrar la proforma. Verifica las reglas de Firestore.'
      );
    } finally {
      setCreating(false);
    }
  };

  const handleUpdateProforma = async () => {
    if (!activeProforma || activeProforma.id === '__draft__') return;
    if (activeProformaHasSoldConflict) {
      setActionError(
        'Esta proforma incluye una máquina vendida. Cambia la serie de la máquina vendida antes de actualizar.'
      );
      return;
    }
    setActionError('');
    const res = await saveActiveProformaChanges();
    if (res.ok) {
      setUpdateSuccessMsg(`Proforma ${activeProforma.correlativo} actualizada correctamente.`);
      window.setTimeout(() => setUpdateSuccessMsg(''), 3200);
    } else {
      setActionError(res.error || 'No se pudo actualizar la proforma.');
    }
  };

  const handleCreateNew = () => {
    if (!canCreate) {
      setActionError('Tu usuario no tiene permiso para crear nuevas proformas.');
      return;
    }
    if (
      activeProforma &&
      activeProforma.id !== '__draft__' &&
      hasUnsavedChanges &&
      !effectiveReadOnly
    ) {
      setPendingNavigation({ proformaId: null, readOnly: false, openNewDraft: true });
      return;
    }
    if (!advisor.nombre.trim()) {
      setPendingCreateAfterAdvisor(true);
      setAdvisorModalOpen(true);
      return;
    }
    openNewDraftRequest(advisor);
  };

  const persistLocalAdvisor = (next: AdvisorProfile) => {
    setAdvisor(next);
    try {
      localStorage.setItem(ADVISOR_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage error
    }
    syncAdvisorPresence(next);
  };

  const applyAdvisorToCurrentProforma = (profile: AdvisorProfile) => {
    if (activeProforma && !effectiveReadOnly) {
      const isGerencia = (profile.cargo || '').trim().toLowerCase() === 'gerencia';
      patchProforma({
        asesorNombre: profile.nombre,
        asesorCargo: profile.cargo,
        asesorCorreo: profile.correo,
        asesorTelefono: profile.telefono,
        asesorFirmaDataUrl: isGerencia ? '' : profile.firmaDataUrl,
      });
    }
  };

  const handleSaveAdvisor = async (
    updated: AdvisorProfile,
    applyToCurrent: boolean
  ) => {
    const linkedId = currentUser?.uid || updated.savedAdvisorId || `adv-${Date.now()}`;
    try {
      const saved = await saveAdvisorProfile({
        id: linkedId,
        nombre: updated.nombre,
        cargo: updated.cargo,
        correo: updated.correo,
        telefono: updated.telefono,
        firmaDataUrl: updated.firmaDataUrl,
        color: updated.color,
      });

      const finalProfile: AdvisorProfile = {
        ...updated,
        savedAdvisorId: saved.id,
        firmaDataUrl: saved.firmaDataUrl,
      };
      persistLocalAdvisor(finalProfile);
      setAdvisorModalOpen(false);

      if (pendingCreateAfterAdvisor) {
        setPendingCreateAfterAdvisor(false);
        openNewDraftRequest(finalProfile);
        return;
      }

      if (applyToCurrent) {
        applyAdvisorToCurrentProforma(finalProfile);
      }
      return;
    } catch {
      // Fallback local si el rol no tiene escritura directa en advisors
    }

    const localLinked = { ...updated, savedAdvisorId: linkedId };
    persistLocalAdvisor(localLinked);
    setAdvisorModalOpen(false);
    if (pendingCreateAfterAdvisor) {
      setPendingCreateAfterAdvisor(false);
      openNewDraftRequest(localLinked);
      return;
    }
    if (applyToCurrent) {
      applyAdvisorToCurrentProforma(localLinked);
    }
  };

  const handleSaveAdvisorProfile = async (
    payload: Omit<SavedAdvisor, 'updatedAt'>,
    applyToCurrent: boolean
  ) => {
    const safePayload = isAdmin
      ? payload
      : { ...payload, id: currentUser?.uid || payload.id };
    const saved = await saveAdvisorProfile(safePayload);

    const finalProfile: AdvisorProfile = {
      sessionId: advisor.sessionId,
      savedAdvisorId: saved.id,
      nombre: saved.nombre,
      cargo: saved.cargo,
      correo: saved.correo,
      telefono: saved.telefono,
      firmaDataUrl: saved.firmaDataUrl,
      color: saved.color,
    };
    persistLocalAdvisor(finalProfile);
    if (applyToCurrent) {
      applyAdvisorToCurrentProforma(finalProfile);
    }
  };

  const handleSelectSavedAdvisor = (
    saved: SavedAdvisor,
    applyToCurrent: boolean
  ) => {
    if (!isAdmin && saved.id !== currentUser?.uid) return;
    const nextProfile: AdvisorProfile = {
      sessionId: advisor.sessionId,
      savedAdvisorId: saved.id,
      nombre: saved.nombre,
      cargo: saved.cargo,
      correo: saved.correo,
      telefono: saved.telefono,
      firmaDataUrl: saved.firmaDataUrl,
      color: saved.color,
    };
    persistLocalAdvisor(nextProfile);
    if (applyToCurrent) {
      applyAdvisorToCurrentProforma(nextProfile);
    }
  };

  const handleDeleteSavedAdvisor = async (id: string) => {
    await deleteSavedAdvisor(id);
  };

  const handleSaveCounter = async (next: CounterConfig) => {
    return saveCounter(next);
  };

  const handleSaveBranding = async (next: BrandingSettings) => {
    await saveBranding(next);
    if (activeProforma && !effectiveReadOnly) {
      patchProforma(
        {
          empresaNombre: next.empresaNombre,
          marcaComercial: next.marcaComercial,
          empresaRtn: next.empresaRtn,
          empresaDireccion: next.empresaDireccion,
          empresaWeb: next.empresaWeb,
          notaPie: next.notaPie,
        },
        { autoSave: true }
      );
    }
  };

  const handleSaveMachines = async (
    nextMachines: MachineCatalogItem[],
    mode: 'replace' | 'append'
  ) => {
    await saveMachines(nextMachines, mode);
  };

  const handleClearMachines = async () => {
    await clearMachines();
  };

  const handleDeleteProforma = async (id: string) => {
    if (!canDelete) return;
    await deleteProforma(id);
    if (routeState.proformaId === id) {
      void navigateTo(null, false, true);
    }
  };

  const handleExportPdf = async () => {
    if (!activeProforma || !canExportPdf) return;
    if (activeProformaHasSoldConflict) {
      setActionError(
        'No se puede exportar el PDF porque una máquina de esta proforma ya fue vendida. Cambia primero la serie vendida.'
      );
      return;
    }
    if (activeProforma.id !== '__draft__' && hasUnsavedChanges && !effectiveReadOnly) {
      setActionError(
        'Tienes cambios pendientes sin guardar. Haz clic en "Actualizar Proforma" antes de exportar el PDF.'
      );
      return;
    }
    setExporting(true);
    try {
      await exportProformaToPdf(activeProforma, branding);
    } finally {
      setExporting(false);
    }
  };

  const handleCopyShareLink = async (type: 'edit' | 'view') => {
    if (!activeProforma) return;
    const base = `${window.location.origin}/?proforma=${encodeURIComponent(
      activeProforma.correlativo
    )}`;
    const link = type === 'view' ? `${base}&modo=consulta` : base;
    await navigator.clipboard.writeText(link);
    setCopiedType(type);
    window.setTimeout(() => setCopiedType(null), 1800);
  };

  const handleOwnPasswordUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser?.email) return;
    if (nextPass.length < 6) {
      setPassMsg({
        type: 'err',
        text: 'La nueva contraseña debe tener al menos 6 caracteres.',
      });
      return;
    }
    if (nextPass !== confirmNextPass) {
      setPassMsg({ type: 'err', text: 'Las nuevas contraseñas no coinciden.' });
      return;
    }
    setChangingPass(true);
    setPassMsg(null);
    try {
      const cred = EmailAuthProvider.credential(currentUser.email, currentPass);
      await reauthenticateWithCredential(currentUser, cred);
      await updatePassword(currentUser, nextPass);
      setPassMsg({
        type: 'ok',
        text: 'Tu contraseña se actualizó correctamente.',
      });
      setCurrentPass('');
      setNextPass('');
      setConfirmNextPass('');
    } catch (err) {
      const code =
        err && typeof err === 'object' && 'code' in err
          ? String((err as { code?: string }).code || '')
          : '';
      if (
        code.includes('invalid-credential') ||
        code.includes('wrong-password')
      ) {
        setPassMsg({ type: 'err', text: 'La contraseña actual es incorrecta.' });
      } else {
        setPassMsg({
          type: 'err',
          text: 'No se pudo cambiar la contraseña. Intenta nuevamente.',
        });
      }
    } finally {
      setChangingPass(false);
    }
  };

  const userInitials = useMemo(() => {
    const raw = (advisor.nombre || accountLabel || 'U').trim();
    const parts = raw.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) {
      return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
    }
    return raw.slice(0, 2).toUpperCase();
  }, [advisor.nombre, accountLabel]);

  const connectionLabel = useMemo(() => {
    if (connectionState === 'connected') return 'Sincronizado en linea';
    if (connectionState === 'reconnecting') return 'Reconectando...';
    if (connectionState === 'connecting') return 'Conectando...';
    return 'Sin conexión';
  }, [connectionState]);

  const connectionDotClass =
    connectionState === 'connected'
      ? 'bg-emerald-500'
      : connectionState === 'reconnecting' || connectionState === 'connecting'
        ? 'bg-amber-500 animate-pulse'
        : 'bg-red-500';

  return (
    <div className="flex min-h-screen flex-col bg-[#f4f5f7] pt-14 pb-20 text-slate-900 md:pb-0">
      {/* Barra superior siempre fija al hacer scroll */}
      <header className="no-print fixed top-0 right-0 left-0 z-40 w-full max-w-[100vw] border-b border-slate-200/90 bg-white/95 shadow-2xs backdrop-blur-md pt-safe">
        <div className="mx-auto flex h-14 max-w-[1440px] min-w-0 items-center justify-between gap-1.5 px-2.5 sm:gap-6 sm:px-6">
          {/* Zona 1: Identidad corporativa profesional Platino Proformas */}
          <button
            type="button"
            onClick={() => void navigateTo(null)}
            className="group flex min-w-0 shrink items-center gap-2 text-left sm:shrink-0 sm:gap-2.5"
          >
            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-red-600 to-red-700 text-[11px] font-black tracking-tighter text-white shadow-xs ring-1 ring-red-700/20 transition-transform group-hover:scale-[1.03] sm:h-8 sm:w-8 sm:text-xs">
              AR
            </div>
            <div className="min-w-0 leading-none">
              <div className="flex items-center gap-1 sm:gap-1.5">
                <span className="truncate text-[13px] font-extrabold tracking-tight text-slate-950 sm:text-[15px]">
                  SOFTWARE
                </span>
                <span className="hidden xs:inline-block rounded bg-red-50 px-1 py-0.5 text-[9px] font-bold tracking-wider text-red-700 uppercase ring-1 ring-inset ring-red-600/20 sm:inline-block sm:px-1.5 sm:text-[10px]">
                  PROFORMAS
                </span>
              </div>
              <p className="mt-0.5 hidden text-[10px] font-medium tracking-wide text-slate-400 sm:block">
                ADRA · Gestión Comercial
              </p>
            </div>
          </button>

          {/* Zona 2: Enlaces de navegación según permisos del usuario */}
          <nav className="hidden items-center gap-6 text-xs font-semibold text-slate-600 md:flex">
            {canViewDirectory && (
              <button
                type="button"
                onClick={() => void navigateTo(null)}
                className={`transition-colors hover:text-slate-900 whitespace-nowrap shrink-0 ${
                  !routeState.proformaId ? 'text-slate-900 underline underline-offset-4' : ''
                }`}
              >
                Consultar
              </button>
            )}
            {canCreate && (
              <button
                type="button"
                onClick={handleCreateNew}
                disabled={creating}
                className="transition-colors hover:text-slate-900 whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                Nueva Proforma
              </button>
            )}
            <button
              type="button"
              onClick={() => openSettings('clients')}
              className="transition-colors hover:text-slate-900 whitespace-nowrap shrink-0"
            >
              Clientes
            </button>
            {canOpenAnySettings && (
              <button
                type="button"
                onClick={() => openSettings('advisor')}
                className="transition-colors hover:text-slate-900 whitespace-nowrap shrink-0"
              >
                Ajustes
              </button>
            )}
            {isAdmin && (
              <button
                type="button"
                onClick={() => openSettings('team')}
                className="transition-colors hover:text-slate-900 whitespace-nowrap shrink-0"
              >
                Usuarios
              </button>
            )}
            {canViewCounter && (
              <button
                type="button"
                onClick={() => setCounterModalOpen(true)}
                className="transition-colors hover:text-slate-900 whitespace-nowrap shrink-0"
              >
                Contador
              </button>
            )}
          </nav>

          {/* Zona 3: Instalar App + Acción primaria + Menú profesional de usuario */}
          <div className="flex items-center gap-1.5 sm:gap-3 shrink-0">
            {canPromptInstall && (
              <button
                type="button"
                onClick={() => void handleInstallAppClick()}
                title="Instalar acceso directo en celular o tablet"
                className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2 py-1.5 text-[11px] font-semibold text-red-700 transition-colors hover:bg-red-100 whitespace-nowrap shrink-0 sm:gap-1.5 sm:px-2.5 sm:py-2 sm:text-xs"
              >
                <Smartphone className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Instalar App</span>
                <span className="sm:hidden">App</span>
              </button>
            )}
            {activeProforma && isDraftMode ? (
              <button
                type="button"
                onClick={() => void handleRegisterDraft()}
                disabled={creating || activeProformaHasSoldConflict}
                title={
                  activeProformaHasSoldConflict
                    ? 'Cambia primero la serie de la máquina vendida'
                    : undefined
                }
                className="rounded-lg bg-red-600 px-2.5 py-1.5 text-[11px] font-semibold text-white transition-colors hover:bg-red-700 disabled:opacity-50 whitespace-nowrap shrink-0 sm:px-4 sm:py-2 sm:text-xs"
              >
                <span className="sm:hidden">{creating ? 'Guardando...' : 'Registrar'}</span>
                <span className="hidden sm:inline">
                  {creating ? 'Registrando...' : 'Registrar Proforma'}
                </span>
              </button>
            ) : activeProforma ? (
              <div className="flex items-center gap-1.5 sm:gap-2">
                {!effectiveReadOnly && hasUnsavedChanges && (
                  <button
                    type="button"
                    onClick={() => void handleUpdateProforma()}
                    disabled={updatingProforma || activeProformaHasSoldConflict}
                    title={
                      activeProformaHasSoldConflict
                        ? 'Cambia primero la serie de la máquina vendida'
                        : 'Guardar cambios realizados en la proforma'
                    }
                    className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 text-[11px] font-semibold text-white transition-colors hover:bg-emerald-700 disabled:opacity-50 whitespace-nowrap shrink-0 sm:gap-1.5 sm:px-3.5 sm:py-2 sm:text-xs"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${updatingProforma ? 'animate-spin' : ''}`}
                    />
                    <span className="sm:hidden">
                      {updatingProforma ? '...' : 'Actualizar'}
                    </span>
                    <span className="hidden sm:inline">
                      {updatingProforma ? 'Actualizando...' : 'Actualizar'}
                    </span>
                  </button>
                )}
                {canExportPdf ? (
                  <button
                    type="button"
                    onClick={() => void handleExportPdf()}
                    disabled={exporting || activeProformaHasSoldConflict}
                    title={
                      activeProformaHasSoldConflict
                        ? 'Cambia primero la serie de la máquina vendida'
                        : undefined
                    }
                    className="inline-flex items-center gap-1 rounded-lg bg-red-600 px-2.5 py-1.5 text-[11px] font-semibold text-white transition-colors hover:bg-red-700 disabled:opacity-50 whitespace-nowrap shrink-0 sm:gap-1.5 sm:px-4 sm:py-2 sm:text-xs"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span className="sm:hidden">{exporting ? 'PDF...' : 'PDF'}</span>
                    <span className="hidden sm:inline">
                      {exporting ? 'Generando PDF...' : 'Exportar PDF'}
                    </span>
                  </button>
                ) : null}
              </div>
            ) : canCreate ? (
              <button
                type="button"
                onClick={handleCreateNew}
                disabled={creating}
                className="rounded-lg bg-red-600 px-2.5 py-1.5 text-[11px] font-semibold text-white transition-colors hover:bg-red-700 disabled:opacity-50 whitespace-nowrap shrink-0 sm:px-4 sm:py-2 sm:text-xs"
              >
                <span className="sm:hidden">{creating ? '...' : '+ Nueva'}</span>
                <span className="hidden sm:inline">
                  {creating ? 'Creando...' : 'Nueva Proforma'}
                </span>
              </button>
            ) : null}

            <div className="h-6 w-px bg-slate-200 hidden sm:block" aria-hidden="true" />

            {/* Perfil de usuario y menú de sesión */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setUserMenuOpen((v) => !v)}
                className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50/80 py-1 pr-2 pl-1 text-left transition-colors hover:border-slate-300 hover:bg-slate-100 sm:gap-2.5 sm:pr-2.5 sm:pl-1.5"
              >
                <div
                  className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[11px] font-bold text-white shadow-2xs"
                  style={{ backgroundColor: advisor.color || '#dc2626' }}
                >
                  {userInitials}
                </div>
                <div className="hidden sm:block leading-tight">
                  <div className="max-w-[140px] truncate text-xs font-bold text-slate-900">
                    {advisor.nombre || accountLabel}
                  </div>
                  <div className="flex items-center gap-1 font-mono text-[10px] text-slate-500">
                    <span>@{accountLabel}</span>
                    {isAdmin && (
                      <span className="rounded bg-red-100 px-1 font-sans text-[9px] font-bold text-red-700">
                        Admin
                      </span>
                    )}
                  </div>
                </div>
                <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
              </button>

              {userMenuOpen && (
                <>
                  <div
                    className="fixed inset-0 z-30"
                    onClick={() => setUserMenuOpen(false)}
                    aria-hidden="true"
                  />
                  <div className="absolute right-0 z-40 mt-2 w-64 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-lg">
                    <div className="border-b border-slate-100 bg-slate-50/80 px-4 py-3">
                      <div className="flex items-center justify-between gap-2">
                        <p className="truncate text-xs font-bold text-slate-900">
                          {advisor.nombre || accountLabel}
                        </p>
                        {isAdmin && (
                          <span className="inline-flex items-center gap-0.5 rounded bg-red-100 px-1.5 py-0.5 text-[9px] font-bold uppercase text-red-700">
                            <ShieldCheck className="h-2.5 w-2.5" />
                            Admin
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 truncate font-mono text-[11px] text-slate-500">
                        Cuenta: {accountLabel}
                      </p>
                      <p className="mt-0.5 truncate text-[10px] text-slate-400">
                        {advisor.cargo || 'Asesor Comercial'}
                      </p>
                    </div>

                    <div className="p-1.5 space-y-0.5">
                      {(canCreate || canEdit || canViewAdvisorsSettings) && (
                        <button
                          type="button"
                          onClick={() => {
                            setUserMenuOpen(false);
                            setPendingCreateAfterAdvisor(false);
                            setAdvisorModalOpen(true);
                          }}
                          className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-100"
                        >
                          <UserCheck className="h-3.5 w-3.5 text-slate-500" />
                          <span>Datos y firma de asesor</span>
                        </button>
                      )}

                      {(hasLinkedPassword || authContext.authMethod === 'password') && (
                        <button
                          type="button"
                          onClick={() => {
                            setUserMenuOpen(false);
                            setPassMsg(null);
                            setCurrentPass('');
                            setNextPass('');
                            setConfirmNextPass('');
                            setChangePassOpen(true);
                          }}
                          className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-100"
                        >
                          <KeyRound className="h-3.5 w-3.5 text-slate-500" />
                          <span>Cambiar contraseña</span>
                        </button>
                      )}

                      {canPromptInstall && (
                        <button
                          type="button"
                          onClick={() => {
                            setUserMenuOpen(false);
                            void handleInstallAppClick();
                          }}
                          className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-medium text-red-700 hover:bg-red-50"
                        >
                          <Smartphone className="h-3.5 w-3.5 text-red-600" />
                          <span>Instalar en pantalla de inicio</span>
                        </button>
                      )}
                    </div>

                    <div className="border-t border-slate-100 p-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setUserMenuOpen(false);
                          void authContext.signOutUser();
                        }}
                        className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-semibold text-red-600 hover:bg-red-50"
                      >
                        <LogOut className="h-3.5 w-3.5" />
                        <span>Cerrar sesión</span>
                      </button>
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      </header>

      <div className="flex-1">
      {actionError && (
        <div className="no-print mx-auto mt-3 max-w-[1280px] px-4 sm:px-6">
          <div className="flex items-center justify-between rounded-lg border border-red-200 bg-red-50 px-4 py-2.5 text-xs font-medium text-red-700">
            <span>{actionError}</span>
            <button
              type="button"
              onClick={() => setActionError('')}
              className="ml-3 rounded p-0.5 text-red-500 hover:bg-red-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {updateSuccessMsg && (
        <div className="no-print mx-auto mt-3 max-w-[1280px] px-4 sm:px-6">
          <div className="flex items-center justify-between rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-medium text-emerald-800">
            <span>{updateSuccessMsg}</span>
            <button
              type="button"
              onClick={() => setUpdateSuccessMsg('')}
              className="ml-3 rounded p-0.5 text-emerald-600 hover:bg-emerald-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Vista principal: Directorio de Consulta o Workspace de Proforma */}
      {!routeState.proformaId && !isDraftMode ? (
        <ProformaDirectoryView
          proformas={directory}
          counter={counter}
          branding={branding}
          machines={machines}
          invoicedEntries={invoicedEntries}
          advisorName={advisor.nombre}
          accountLabel={accountLabel}
          isAdmin={isAdmin}
          permissions={perms}
          authMethod={hasLinkedPassword ? 'password' : authContext.authMethod}
          onSignOut={() => void authContext.signOutUser()}
          onCreateNew={handleCreateNew}
          onOpenProforma={(id, readOnly) => void navigateTo(id, Boolean(readOnly))}
          onFetchProforma={getProformaById}
          onOpenCounterSettings={() => setCounterModalOpen(true)}
          onOpenUsersPanel={() => openSettings('team')}
          onOpenChangePassword={() => {
            setPassMsg(null);
            setCurrentPass('');
            setNextPass('');
            setConfirmNextPass('');
            setChangePassOpen(true);
          }}
          onDeleteProforma={(id) => handleDeleteProforma(id)}
        />
      ) : notFound ? (
        <div className="mx-auto mt-16 max-w-md rounded-xl border border-slate-200 bg-white p-8 text-center">
          <h1 className="text-lg font-bold text-slate-900">Proforma no encontrada</h1>
          <p className="mt-1 text-xs text-slate-500">
            El correlativo <span className="font-mono font-semibold">{routeState.proformaId}</span>{' '}
            no existe, fue eliminado o no tienes permiso para verlo.
          </p>
          <button
            type="button"
            onClick={() => void navigateTo(null)}
            className="mt-5 inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Volver al inicio</span>
          </button>
        </div>
      ) : !activeProforma ? (
        <div className="mx-auto max-w-[1280px] px-6 py-10">
          <div className="h-[540px] animate-pulse rounded-xl border border-slate-200 bg-white" />
        </div>
      ) : (
        <>
          {/* Barra de herramientas colaborativa del workspace */}
          <div className="no-print border-b border-slate-200 bg-slate-50">
            <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-3 px-4 py-2.5 sm:px-6">
              <div className="flex flex-wrap items-center gap-3 text-xs">
                <button
                  type="button"
                  onClick={() => void navigateTo(null)}
                  className="inline-flex items-center gap-1 font-semibold text-slate-600 hover:text-slate-900"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  <span>{canViewDirectory ? 'Consultar' : 'Inicio'}</span>
                </button>
                <span className="text-slate-300" aria-hidden="true">
                  /
                </span>
                <span className="font-mono font-bold text-slate-900">
                  {activeProforma.correlativo}
                </span>
                <span className="text-slate-300" aria-hidden="true">
                  ·
                </span>
                <span className="font-mono text-slate-500">
                  Contador #{activeProforma.numeroSecuencia}
                </span>
                <span className="text-slate-300" aria-hidden="true">
                  ·
                </span>
                <span className="inline-flex items-center gap-1.5 text-slate-600">
                  <span className={`h-2 w-2 rounded-full ${connectionDotClass}`} />
                  <span>{connectionLabel}</span>
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                {/* Asesor conectado */}
                <div className="flex items-center gap-1.5 text-xs text-slate-600">
                  <Users className="h-3.5 w-3.5 text-slate-400" />
                  <span className="hidden sm:inline">
                    {presence[0]?.nombre || accountLabel}
                  </span>
                </div>

                {/* Botón Mostrar / Salir de previsualización */}
                {!effectiveReadOnly && canExportPdf && (
                  showPreview ? (
                    <button
                      type="button"
                      onClick={() => setShowPreview(false)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-slate-800 whitespace-nowrap shrink-0"
                    >
                      <ArrowLeft className="h-3.5 w-3.5" />
                      <span>Salir</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={activeProformaHasSoldConflict}
                      title={
                        activeProformaHasSoldConflict
                          ? 'Cambia primero la serie de la máquina vendida para previsualizar'
                          : undefined
                      }
                      onClick={() => {
                        if (activeProformaHasSoldConflict) {
                          setActionError(
                            'Cambia primero la serie de la máquina vendida para poder previsualizar esta proforma.'
                          );
                          return;
                        }
                        setShowPreview(true);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-100 disabled:opacity-50 whitespace-nowrap shrink-0"
                    >
                      <Eye className="h-3.5 w-3.5 text-red-600" />
                      <span>Mostrar</span>
                    </button>
                  )
                )}

                {/* Cambio entre Editar y Modo Consulta */}
                {canEdit && (
                  <div className="flex items-center gap-1 rounded-lg bg-slate-200/70 p-0.5">
                    <button
                      type="button"
                      onClick={() => void navigateTo(activeProforma.correlativo, false)}
                      className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                        !effectiveReadOnly
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <Pencil className="h-3 w-3" />
                      <span>Editar</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void navigateTo(activeProforma.correlativo, true)}
                      className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                        effectiveReadOnly
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <Eye className="h-3 w-3" />
                      <span>Modo Consulta</span>
                    </button>
                  </div>
                )}

                {/* Enlace compartible multi-usuario */}
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setShareMenuOpen((v) => !v)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <Share2 className="h-3.5 w-3.5" />
                    <span>Compartir enlace</span>
                  </button>

                  {shareMenuOpen && (
                    <div className="absolute right-0 z-40 mt-2 w-72 rounded-xl border border-slate-200 bg-white p-3 shadow-lg">
                      <p className="text-xs font-bold text-slate-900">
                        Conectar múltiples usuarios
                      </p>
                      <p className="mt-0.5 text-[11px] text-slate-500">
                        Los cambios se sincronizan al instante en Firebase para todos los usuarios
                        autorizados del equipo.
                      </p>

                      <div className="mt-3 space-y-2">
                        <button
                          type="button"
                          onClick={() => void handleCopyShareLink('edit')}
                          className="flex w-full items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-left text-xs hover:bg-slate-100"
                        >
                          <div>
                            <div className="font-semibold text-slate-900">
                              Enlace colaborativo (Edición)
                            </div>
                            <div className="text-[10px] text-slate-500">
                              Para asesores con permiso de edición
                            </div>
                          </div>
                          {copiedType === 'edit' ? (
                            <Check className="h-4 w-4 text-emerald-600" />
                          ) : (
                            <Copy className="h-4 w-4 text-slate-400" />
                          )}
                        </button>

                        <button
                          type="button"
                          onClick={() => void handleCopyShareLink('view')}
                          className="flex w-full items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-left text-xs hover:bg-slate-100"
                        >
                          <div>
                            <div className="font-semibold text-slate-900">
                              Enlace de consulta (Solo lectura)
                            </div>
                            <div className="text-[10px] text-slate-500">
                              Para revisión o descarga de PDF
                            </div>
                          </div>
                          {copiedType === 'view' ? (
                            <Check className="h-4 w-4 text-emerald-600" />
                          ) : (
                            <Copy className="h-4 w-4 text-slate-400" />
                          )}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Contenedor principal: Editor de ancho completo o Previsualización bajo demanda */}
          <main className="mx-auto max-w-[1440px] px-4 py-6 sm:px-6">
            {effectiveReadOnly ? (
              <div className="space-y-4">
                <ProformaDocumentView doc={activeProforma} branding={branding} />
              </div>
            ) : showPreview && canExportPdf ? (
              <div className="mx-auto max-w-[816px] space-y-4">
                <div className="no-print flex items-center justify-between rounded-xl border border-slate-200 bg-white px-4 py-3">
                  <div>
                    <h2 className="text-sm font-bold text-slate-900">
                      Previsualización Tamaño Carta
                    </h2>
                    <p className="text-[11px] text-slate-500">
                      Verifica la distribución del documento antes de exportar o haz clic en
                      Salir para continuar editando.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setShowPreview(false)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50"
                    >
                      <ArrowLeft className="h-3.5 w-3.5" />
                      <span>Salir</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleExportPdf()}
                      disabled={exporting || activeProformaHasSoldConflict}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-red-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>{exporting ? 'Generando PDF...' : 'Exportar PDF'}</span>
                    </button>
                  </div>
                </div>

                <ProformaDocumentView doc={activeProforma} branding={branding} />
              </div>
            ) : (
              <div className="no-print mx-auto max-w-5xl">
                <ProformaEditorPanel
                  doc={activeProforma}
                  advisor={advisor}
                  presence={presence}
                  machines={machines}
                  advisors={advisors}
                  clients={clients}
                  isAdmin={isAdmin}
                  invoicedMachineKeys={invoicedMachineKeys}
                  invoicedEntries={invoicedEntries}
                  activeMachineQuotes={activeMachineQuotes}
                  registeringDraft={creating}
                  onRegisterDraft={() => void handleRegisterDraft()}
                  hasUnsavedChanges={hasUnsavedChanges}
                  updatingProforma={updatingProforma}
                  onUpdateProforma={() => void handleUpdateProforma()}
                  onDiscardChanges={() => void discardActiveProformaChanges()}
                  onSaveClient={upsertClientRecord}
                  canEditExcel={canViewExcelSettings}
                  canEditBranding={canViewBrandingSettings}
                  lastExchangeRate={lastExchangeRate}
                  onSaveLastExchangeRate={(rate) => void saveLastExchangeRate(rate)}
                  onPatch={patchProforma}
                  onAddItem={addItem}
                  onUpdateItem={updateItem}
                  onDeleteItem={deleteItem}
                  onFocusField={setEditingField}
                  onOpenAdvisorModal={() => {
                    setPendingCreateAfterAdvisor(false);
                    setAdvisorModalOpen(true);
                  }}
                  onOpenSettings={openSettings}
                />
              </div>
            )}
          </main>
        </>
      )}

      {/* Modal de captura de datos del Asesor */}
      <AdvisorModal
        open={advisorModalOpen}
        initialProfile={advisor}
        savedAdvisors={isAdmin ? advisors : []}
        isAdmin={isAdmin}
        requireName={pendingCreateAfterAdvisor}
        onClose={() => {
          setPendingCreateAfterAdvisor(false);
          setAdvisorModalOpen(false);
        }}
        onSave={handleSaveAdvisor}
        hasActiveProforma={Boolean(activeProforma && !effectiveReadOnly)}
      />

      {/* Modal de configuración del contador correlativo */}
      {canViewCounter && (
        <CounterModal
          open={counterModalOpen}
          counter={counter}
          totalProformas={directory.length}
          isAdmin={isAdmin}
          onClose={() => setCounterModalOpen(false)}
          onSave={handleSaveCounter}
        />
      )}

      {/* Modal de Ajustes, Clientes y Panel de Usuarios/Accesos */}
      {(
        <SettingsModal
          open={settingsOpen}
          initialTab={settingsTab}
          branding={branding}
          machines={machines}
          invoicedEntries={invoicedEntries}
          advisors={advisors}
          clients={clients}
          currentAdvisor={advisor}
          currentUserUid={currentUser?.uid || ''}
          currentUsername={authContext.username}
          currentUserEmail={userEmail}
          hasLinkedPassword={hasLinkedPassword}
          hasActiveProforma={Boolean(activeProforma && !effectiveReadOnly)}
          isAdmin={isAdmin}
          permissions={perms}
          teamMembers={teamMembers}
          onClose={() => setSettingsOpen(false)}
          onSaveBranding={handleSaveBranding}
          onSaveMachines={handleSaveMachines}
          onToggleMachineManualSale={toggleMachineManualSale}
          onClearMachines={handleClearMachines}
          onSaveAdvisorProfile={handleSaveAdvisorProfile}
          onSelectSavedAdvisor={handleSelectSavedAdvisor}
          onDeleteSavedAdvisor={handleDeleteSavedAdvisor}
          onSaveClient={upsertClientRecord}
          onDeleteClient={deleteSavedClient}
          onSaveAdminCredentials={saveAdminCredentials}
          onCreateTeamUser={createTeamUser}
          onToggleUserEnabled={toggleUserEnabled}
          onUpdateUserAccess={updateUserAccess}
          onResetUserPasswordEmail={resetUserPasswordEmail}
        />
      )}

      </div>

      {/* Pie de página institucional discreto */}
      <footer className="no-print mt-auto border-t border-slate-200/80 bg-white/70 py-2.5 text-center">
        <span className="font-mono text-[10px] font-medium tracking-widest text-slate-400">
          DERECHOS RESERVADOS ADRA@2026 
        </span>
      </footer>

      {/* Barra inferior de navegación rápida para celular y tablet (< md) */}
      <nav
        aria-label="Navegación móvil"
        className="no-print fixed right-0 bottom-0 left-0 z-30 border-t border-slate-200 bg-white/95 backdrop-blur-xs pb-safe md:hidden"
      >
        <div className="mx-auto flex h-14 max-w-lg items-center justify-around px-2 text-[10px] font-semibold">
          {canViewDirectory && (
            <button
              type="button"
              onClick={() => void navigateTo(null)}
              className={`flex flex-1 flex-col items-center justify-center gap-0.5 py-1 ${
                !routeState.proformaId && !isDraftMode
                  ? 'text-red-600'
                  : 'text-slate-500 hover:text-slate-900'
              }`}
            >
              <FileSearch className="h-4 w-4" />
              <span>Consultar</span>
            </button>
          )}

          {canCreate && (
            <button
              type="button"
              onClick={handleCreateNew}
              disabled={creating}
              className={`flex flex-1 flex-col items-center justify-center gap-0.5 py-1 ${
                isDraftMode ? 'text-red-600' : 'text-slate-500 hover:text-slate-900'
              }`}
            >
              <FilePlus2 className="h-4 w-4" />
              <span>Nueva</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => openSettings('clients')}
            className="flex flex-1 flex-col items-center justify-center gap-0.5 py-1 text-slate-500 hover:text-slate-900"
          >
            <Users className="h-4 w-4" />
            <span>Clientes</span>
          </button>

          {canOpenAnySettings && (
            <button
              type="button"
              onClick={() => openSettings(isAdmin ? 'team' : 'advisor')}
              className="flex flex-1 flex-col items-center justify-center gap-0.5 py-1 text-slate-500 hover:text-slate-900"
            >
              <Settings className="h-4 w-4" />
              <span>{isAdmin ? 'Usuarios' : 'Ajustes'}</span>
            </button>
          )}
        </div>
      </nav>

      {/* Guía de instalación directa en iPhone / iPad (Safari) */}
      {iosInstallGuideOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/50 p-4 backdrop-blur-xs sm:items-center">
          <div className="w-full max-w-sm rounded-2xl border border-slate-200 bg-white p-5 shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <Smartphone className="h-4 w-4 text-red-600" />
                <h2 className="text-sm font-bold text-slate-900">
                  Instalar en iPhone / iPad
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setIosInstallGuideOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <ol className="mt-3 space-y-2.5 text-xs text-slate-700">
              <li>
                <strong>1.</strong> Pulsa el botón <strong>Compartir</strong> (cuadro con
                flecha hacia arriba) en la barra inferior de Safari.
              </li>
              <li>
                <strong>2.</strong> Desliza hacia abajo y selecciona{' '}
                <strong>"Agregar a pantalla de inicio"</strong>.
              </li>
              <li>
                <strong>3.</strong> Pulsa <strong>Agregar</strong> en la esquina superior
                derecha para tener el acceso directo como aplicación.
              </li>
            </ol>
            <button
              type="button"
              onClick={() => setIosInstallGuideOpen(false)}
              className="mt-4 w-full rounded-lg bg-slate-900 py-2 text-xs font-semibold text-white hover:bg-slate-800"
            >
              Entendido
            </button>
          </div>
        </div>
      )}

      {/* Modal personal para cambiar contraseña (cuentas con contraseña) */}
      {changePassOpen && (hasLinkedPassword || authContext.authMethod === 'password') && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
              <div className="flex items-center gap-2">
                <KeyRound className="h-4 w-4 text-red-600" />
                <h2 className="text-sm font-bold text-slate-900">
                  Cambiar mi contraseña
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setChangePassOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleOwnPasswordUpdate(e)} className="space-y-3 p-5">
              {passMsg && (
                <div
                  className={`rounded-lg border px-3 py-2 text-xs font-medium ${
                    passMsg.type === 'ok'
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                      : 'border-red-200 bg-red-50 text-red-700'
                  }`}
                >
                  {passMsg.text}
                </div>
              )}

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Contraseña actual
                </label>
                <input
                  type="password"
                  required
                  value={currentPass}
                  onChange={(e) => setCurrentPass(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900 outline-none focus:border-red-600"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Nueva contraseña (mínimo 6 caracteres)
                </label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={nextPass}
                  onChange={(e) => setNextPass(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900 outline-none focus:border-red-600"
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Confirmar nueva contraseña
                </label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={confirmNextPass}
                  onChange={(e) => setConfirmNextPass(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900 outline-none focus:border-red-600"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setChangePassOpen(false)}
                  className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Cerrar
                </button>
                <button
                  type="submit"
                  disabled={changingPass}
                  className="rounded-lg bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                >
                  {changingPass ? 'Guardando...' : 'Actualizar contraseña'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal de confirmación cuando existen cambios sin actualizar al salir */}
      {pendingNavigation && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5 shadow-xl">
            <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-5 w-5 shrink-0 text-amber-600" />
                <h3 className="text-sm font-bold text-slate-900">
                  Cambios sin actualizar
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setPendingNavigation(null)}
                className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-3 text-xs text-slate-700">
              Tienes modificaciones pendientes en esta proforma que aún no se han guardado. Si sales ahora sin hacer clic en <strong>Actualizar</strong>, esos cambios se descartarán.
            </p>
            <div className="mt-5 flex justify-end gap-2 border-t border-slate-100 pt-3">
              <button
                type="button"
                onClick={() => setPendingNavigation(null)}
                className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Seguir editando
              </button>
              <button
                type="button"
                onClick={async () => {
                  const nav = pendingNavigation;
                  setPendingNavigation(null);
                  if (nav.openNewDraft) {
                    await discardActiveProformaChanges();
                    if (!advisor.nombre.trim()) {
                      setPendingCreateAfterAdvisor(true);
                      setAdvisorModalOpen(true);
                    } else {
                      openNewDraftRequest(advisor);
                    }
                  } else {
                    await navigateTo(nav.proformaId, nav.readOnly, true);
                  }
                }}
                className="rounded-lg bg-red-600 px-4 py-2 text-xs font-semibold text-white hover:bg-red-700"
              >
                Salir sin guardar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
