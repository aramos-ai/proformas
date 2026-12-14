import React, { useEffect, useState } from 'react';
import {
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updatePassword,
  type User,
} from 'firebase/auth';
import {
  doc,
  getDoc,
  onSnapshot,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import {
  Ban,
  Eye,
  EyeOff,
  KeyRound,
  LogOut,
  Mail,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import {
  auth,
  BOOTSTRAP_ADMIN_EMAIL,
  db,
  googleProvider,
  handleFirestoreError,
  OperationType,
  resolveLoginEmailCandidates,
  sendUserPasswordReset,
} from '../firebase.ts';
import {
  DEFAULT_ADVISOR_PERMISSIONS,
  FULL_PERMISSIONS,
  type UserPermissions,
} from '../shared/proforma.ts';

export interface VerifiedMemberContext {
  user: User;
  role: 'admin' | 'advisor';
  isAdmin: boolean;
  authMethod: 'google' | 'password';
  username: string;
  permissions: UserPermissions;
  signOutUser: () => Promise<void>;
}

interface FirebaseGateProps {
  children: (ctx: VerifiedMemberContext) => React.ReactNode;
}

type AccessPhase =
  | 'loading_auth'
  | 'signed_out'
  | 'checking_access'
  | 'disabled'
  | 'must_change_password'
  | 'no_access'
  | 'granted';

function normalizePermissions(
  raw: unknown,
  isAdminRole: boolean
): UserPermissions {
  if (isAdminRole) {
    return { ...FULL_PERMISSIONS };
  }
  const source =
    raw && typeof raw === 'object' ? (raw as Partial<UserPermissions>) : {};
  return {
    verDirectorio:
      typeof source.verDirectorio === 'boolean'
        ? source.verDirectorio
        : DEFAULT_ADVISOR_PERMISSIONS.verDirectorio,
    verTodasProformas:
      typeof source.verTodasProformas === 'boolean'
        ? source.verTodasProformas
        : DEFAULT_ADVISOR_PERMISSIONS.verTodasProformas,
    crearProforma:
      typeof source.crearProforma === 'boolean'
        ? source.crearProforma
        : DEFAULT_ADVISOR_PERMISSIONS.crearProforma,
    editarProforma:
      typeof source.editarProforma === 'boolean'
        ? source.editarProforma
        : DEFAULT_ADVISOR_PERMISSIONS.editarProforma,
    eliminarProforma:
      typeof source.eliminarProforma === 'boolean'
        ? source.eliminarProforma
        : DEFAULT_ADVISOR_PERMISSIONS.eliminarProforma,
    exportarPdf:
      typeof source.exportarPdf === 'boolean'
        ? source.exportarPdf
        : DEFAULT_ADVISOR_PERMISSIONS.exportarPdf,
    verAjustesAsesores:
      typeof source.verAjustesAsesores === 'boolean'
        ? source.verAjustesAsesores
        : DEFAULT_ADVISOR_PERMISSIONS.verAjustesAsesores,
    verAjustesMarca:
      typeof source.verAjustesMarca === 'boolean'
        ? source.verAjustesMarca
        : DEFAULT_ADVISOR_PERMISSIONS.verAjustesMarca,
    verCatalogoExcel:
      typeof source.verCatalogoExcel === 'boolean'
        ? source.verCatalogoExcel
        : DEFAULT_ADVISOR_PERMISSIONS.verCatalogoExcel,
    verContador:
      typeof source.verContador === 'boolean'
        ? source.verContador
        : DEFAULT_ADVISOR_PERMISSIONS.verContador,
  };
}

function mapFirebaseLoginError(err: unknown): string {
  const code =
    err && typeof err === 'object' && 'code' in err
      ? String((err as { code?: string }).code || '')
      : '';
  if (code.includes('auth/operation-not-allowed')) {
    return 'El acceso con usuario y contraseña aún no está activado en Firebase Console (Authentication → Sign-in method → Correo electrónico/contraseña).';
  }
  if (
    code.includes('auth/invalid-credential') ||
    code.includes('auth/wrong-password') ||
    code.includes('auth/user-not-found')
  ) {
    return 'Usuario o contraseña incorrectos. Verifica tus datos o solicita un restablecimiento.';
  }
  if (code.includes('auth/user-disabled')) {
    return 'Esta cuenta fue deshabilitada. Contacta al administrador.';
  }
  if (code.includes('auth/too-many-requests')) {
    return 'Demasiados intentos seguidos. Espera un momento o restablece tu contraseña.';
  }
  if (code.includes('auth/invalid-email')) {
    return 'El formato del usuario o correo no es válido.';
  }
  return 'No se pudo iniciar sesión. Verifica tus credenciales e intenta nuevamente.';
}

export function FirebaseGate({ children }: FirebaseGateProps) {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [phase, setPhase] = useState<AccessPhase>('loading_auth');
  const [role, setRole] = useState<'admin' | 'advisor'>('advisor');
  const [authMethod, setAuthMethod] = useState<'google' | 'password'>('password');
  const [username, setUsername] = useState('');
  const [permissions, setPermissions] = useState<UserPermissions>(
    DEFAULT_ADVISOR_PERMISSIONS
  );

  // Estado de login / reset
  const [identifierInput, setIdentifierInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [authError, setAuthError] = useState('');
  const [signingIn, setSigningIn] = useState(false);
  const [signingGoogle, setSigningGoogle] = useState(false);
  const [resetMode, setResetMode] = useState(false);
  const [resetEmail, setResetEmail] = useState('');
  const [resetBusy, setResetBusy] = useState(false);
  const [resetSuccess, setResetSuccess] = useState('');

  // Cambio obligatorio de contraseña en primer ingreso
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [updatingPassword, setUpdatingPassword] = useState(false);
  const [passwordChangeErr, setPasswordChangeErr] = useState('');

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
    });
    return unsub;
  }, []);

  useEffect(() => {
    if (!authReady) {
      setPhase('loading_auth');
      return;
    }

    if (!user) {
      setPhase('signed_out');
      return;
    }

    let cancelled = false;
    let unsubMember: (() => void) | null = null;

    const uid = user.uid;
    const rawEmail = (user.email || '').trim().toLowerCase();
    const isBootstrapAdmin =
      user.emailVerified && rawEmail === BOOTSTRAP_ADMIN_EMAIL.toLowerCase();
    const usedGoogle = user.providerData.some((p) => p.providerId === 'google.com');
    const hasPassword = user.providerData.some((p) => p.providerId === 'password');

    const ensureAdminMemberDoc = async () => {
      const memberRef = doc(db, 'teamMembers', uid);
      try {
        const snap = await getDoc(memberRef);
        const defaultUsername =
          rawEmail.split('@')[0]?.replace(/[^a-z0-9._-]/g, '').slice(0, 80) || 'aramos';
        if (!snap.exists()) {
          await setDoc(memberRef, {
            uid,
            username: defaultUsername,
            email: rawEmail,
            displayName: (user.displayName || 'Administrador').slice(0, 160),
            role: 'admin',
            authMethod: hasPassword ? 'password' : 'google',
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
    };

    const applyMemberDoc = async (data: Record<string, unknown>) => {
      const isMemberAdmin = isBootstrapAdmin || data.role === 'admin';
      const resolvedRole: 'admin' | 'advisor' = isMemberAdmin ? 'admin' : 'advisor';
      const resolvedMethod: 'google' | 'password' = hasPassword
        ? 'password'
        : data.authMethod === 'password'
          ? 'password'
          : 'google';
      const isEnabled =
        typeof data.enabled === 'boolean' ? data.enabled : true;

      // Si el usuario ingresó por Google y no es el administrador único, bloquear de inmediato
      if (usedGoogle && !hasPassword && !isMemberAdmin) {
        await signOut(auth).catch(() => {});
        if (!cancelled) {
          setAuthError(
            'El acceso con Google está restringido únicamente al administrador. Ingresa con el usuario y contraseña asignados por el administrador.'
          );
          setPhase('signed_out');
        }
        return;
      }

      if (
        isMemberAdmin &&
        (!('enabled' in data) ||
          !('permissions' in data) ||
          !('username' in data) ||
          !('authMethod' in data) ||
          !('mustChangePassword' in data))
      ) {
        const derivedUsername =
          String(data.username || rawEmail.split('@')[0] || 'aramos')
            .toLowerCase()
            .slice(0, 80);
        try {
          await updateDoc(doc(db, 'teamMembers', uid), {
            username: derivedUsername,
            displayName: String(
              data.displayName || user.displayName || derivedUsername || 'Administrador'
            ).slice(0, 160),
            role: 'admin',
            authMethod: hasPassword ? 'password' : 'google',
            enabled: true,
            mustChangePassword: false,
            permissions: FULL_PERMISSIONS,
            updatedAt: serverTimestamp(),
          });
        } catch {
          // Ignorar si ya fue actualizado
        }
      }

      if (cancelled) return;

      setRole(resolvedRole);
      setAuthMethod(resolvedMethod);
      setUsername(String(data.username || rawEmail.split('@')[0] || 'usuario'));
      setPermissions(normalizePermissions(data.permissions, isMemberAdmin));

      if (!isEnabled && !isBootstrapAdmin) {
        setPhase('disabled');
        return;
      }

      if (
        resolvedRole !== 'admin' &&
        resolvedMethod === 'password' &&
        data.mustChangePassword === true
      ) {
        setPhase('must_change_password');
        return;
      }

      setPhase('granted');
    };

    const verifyAndSubscribe = async () => {
      setPhase('checking_access');

      try {
        const memberRef = doc(db, 'teamMembers', uid);
        const memberSnap = await getDoc(memberRef);

        if (cancelled) return;

        if (memberSnap.exists()) {
          await applyMemberDoc(memberSnap.data() as Record<string, unknown>);
          unsubMember = onSnapshot(
            memberRef,
            (snap) => {
              if (cancelled) return;
              if (!snap.exists()) {
                setPhase('no_access');
                return;
              }
              void applyMemberDoc(snap.data() as Record<string, unknown>);
            },
            () => {}
          );
          return;
        }

        // Solo el administrador principal puede inicializar su perfil al ingresar por primera vez
        if (isBootstrapAdmin) {
          await ensureAdminMemberDoc();
          if (cancelled) return;
          unsubMember = onSnapshot(
            memberRef,
            (snap) => {
              if (cancelled || !snap.exists()) return;
              void applyMemberDoc(snap.data() as Record<string, unknown>);
            },
            () => {}
          );
          setRole('admin');
          setAuthMethod(hasPassword ? 'password' : 'google');
          setUsername(rawEmail.split('@')[0] || 'aramos');
          setPermissions(FULL_PERMISSIONS);
          setPhase('granted');
          return;
        }

        // Cualquier cuenta Google externa (incluyendo @platino.hn que no sea el admin único) queda bloqueada
        if (usedGoogle && !hasPassword) {
          await signOut(auth).catch(() => {});
          if (!cancelled) {
            setAuthError(
              'El acceso con correo de Google está deshabilitado para usuarios. Solo el administrador puede ingresar con Google; los demás usuarios deben usar su usuario y contraseña.'
            );
            setPhase('signed_out');
          }
          return;
        }

        setPhase('no_access');
      } catch (error) {
        handleFirestoreError(error, OperationType.GET, `teamMembers/${uid}`);
      }
    };

    void verifyAndSubscribe();

    return () => {
      cancelled = true;
      unsubMember?.();
    };
  }, [authReady, user]);

  const handlePasswordSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    const candidates = resolveLoginEmailCandidates(identifierInput);
    if (candidates.length === 0 || !passwordInput) {
      setAuthError('Ingresa tu usuario o correo y tu contraseña.');
      return;
    }

    setSigningIn(true);
    setAuthError('');
    try {
      let lastError: unknown = null;
      for (const candidateEmail of candidates) {
        try {
          await signInWithEmailAndPassword(auth, candidateEmail, passwordInput);
          setPasswordInput('');
          return;
        } catch (err) {
          lastError = err;
          const code =
            err && typeof err === 'object' && 'code' in err
              ? String((err as { code?: string }).code || '')
              : '';
          if (
            !code.includes('auth/user-not-found') &&
            !code.includes('auth/invalid-credential')
          ) {
            throw err;
          }
        }
      }
      if (lastError) throw lastError;
    } catch (err) {
      setAuthError(mapFirebaseLoginError(err));
    } finally {
      setSigningIn(false);
    }
  };

  const handleSendReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setResetBusy(true);
    setAuthError('');
    setResetSuccess('');
    try {
      await sendUserPasswordReset(resetEmail || identifierInput);
      setResetSuccess(
        'Enlace de restablecimiento enviado. Revisa tu bandeja de entrada o spam para crear una nueva contraseña.'
      );
    } catch (err) {
      setAuthError(
        err instanceof Error ? err.message : mapFirebaseLoginError(err)
      );
    } finally {
      setResetBusy(false);
    }
  };

  const handleAdminGoogleSignIn = async () => {
    setSigningGoogle(true);
    setAuthError('');
    try {
      const result = await signInWithPopup(auth, googleProvider);
      const email = (result.user.email || '').trim().toLowerCase();
      if (email !== BOOTSTRAP_ADMIN_EMAIL.toLowerCase()) {
        await signOut(auth).catch(() => {});
        setAuthError(
          'El inicio de sesión con Google es exclusivo para el administrador. Los usuarios deben ingresar con usuario y contraseña.'
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (!msg.includes('popup-closed-by-user')) {
        setAuthError(
          'No se pudo abrir el acceso Google del administrador. Permite las ventanas emergentes e intenta de nuevo.'
        );
      }
    } finally {
      setSigningGoogle(false);
    }
  };

  const handleMandatoryPasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    if (newPassword.length < 6) {
      setPasswordChangeErr('La nueva contraseña debe tener al menos 6 caracteres.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordChangeErr('Las contraseñas no coinciden.');
      return;
    }
    setUpdatingPassword(true);
    setPasswordChangeErr('');
    try {
      await updatePassword(user, newPassword);
      await updateDoc(doc(db, 'teamMembers', user.uid), {
        mustChangePassword: false,
        updatedAt: serverTimestamp(),
      });
      setNewPassword('');
      setConfirmPassword('');
      setPhase('granted');
    } catch (err) {
      const code =
        err && typeof err === 'object' && 'code' in err
          ? String((err as { code?: string }).code || '')
          : '';
      if (code.includes('requires-recent-login')) {
        setPasswordChangeErr(
          'Tu sesión expiró para cambiar la contraseña. Cierra sesión e inicia nuevamente.'
        );
      } else {
        setPasswordChangeErr(
          'No se pudo actualizar la contraseña. Intenta con una clave más segura.'
        );
      }
    } finally {
      setUpdatingPassword(false);
    }
  };

  const handleSignOut = async () => {
    await signOut(auth);
  };

  if (phase === 'loading_auth' || phase === 'checking_access') {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#f4f5f7] p-6">
        <div className="w-full max-w-sm rounded-xl border border-slate-200 bg-white p-8 text-center shadow-xs">
          <div className="mx-auto h-8 w-8 animate-spin rounded-full border-2 border-slate-200 border-t-red-600" />
          <p className="mt-4 text-sm font-semibold text-slate-800">
            Conectando con Software Proformas...
          </p>
        </div>
      </div>
    );
  }

  if (phase === 'signed_out') {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#f4f5f7] p-6">
        <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
          <div className="text-center">
            <h1 className="text-xl font-extrabold tracking-tight text-slate-900">
              Software Proformas
            </h1>
            <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
              {resetMode
                ? 'Ingresa tu correo vinculado para recibir un enlace de restablecimiento.'
                : 'Ingresa con el usuario y contraseña asignados por el administrador.'}
            </p>
          </div>

          {authError && (
            <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
              {authError}
            </div>
          )}

          {resetSuccess && (
            <div className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-700">
              {resetSuccess}
            </div>
          )}

          {resetMode ? (
            <form onSubmit={(e) => void handleSendReset(e)} className="mt-5 space-y-3">
              <div>
                <label className="mb-1 block text-xs font-semibold text-slate-700">
                  Correo electrónico de tu cuenta
                </label>
                <div className="relative">
                  <Mail className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    type="text"
                    required
                    value={resetEmail}
                    onChange={(e) => setResetEmail(e.target.value)}
                    placeholder="usuario@platino.hn"
                    className="w-full rounded-lg border border-slate-300 bg-white py-2 pr-3 pl-9 text-xs text-slate-900 outline-none focus:border-red-600 focus:ring-2 focus:ring-red-600/15"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={resetBusy}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-red-600 px-4 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-red-700 disabled:opacity-50"
              >
                <KeyRound className="h-4 w-4" />
                <span>
                  {resetBusy ? 'Enviando enlace...' : 'Enviar enlace de restablecimiento'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setResetMode(false);
                  setAuthError('');
                  setResetSuccess('');
                }}
                className="w-full text-center text-xs font-semibold text-slate-600 hover:text-slate-900"
              >
                Volver al inicio de sesión
              </button>
            </form>
          ) : (
            <>
              <form
                onSubmit={(e) => void handlePasswordSignIn(e)}
                className="mt-5 space-y-3"
              >
                <div>
                  <label className="mb-1 block text-xs font-semibold text-slate-700">
                    Usuario o correo (Administrador)
                  </label>
                  <input
                    type="text"
                    autoComplete="username"
                    value={identifierInput}
                    onChange={(e) => setIdentifierInput(e.target.value)}
                    placeholder="ej. aramos"
                    className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 outline-none focus:border-red-600 focus:ring-2 focus:ring-red-600/15"
                  />
                </div>

                <div>
                  <div className="mb-1 flex items-center justify-between">
                    <label className="text-xs font-semibold text-slate-700">
                      Contraseña
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        setResetMode(true);
                        setResetEmail(identifierInput);
                        setAuthError('');
                        setResetSuccess('');
                      }}
                      className="text-[11px] font-semibold text-red-600 hover:underline"
                    >
                      ¿Olvidaste tu contraseña? Reset
                    </button>
                  </div>
                  <div className="relative">
                    <input
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="current-password"
                      value={passwordInput}
                      onChange={(e) => setPasswordInput(e.target.value)}
                      placeholder="Ingresa tu contraseña"
                      className="w-full rounded-lg border border-slate-300 bg-white py-2 pr-9 pl-3 text-xs text-slate-900 outline-none focus:border-red-600 focus:ring-2 focus:ring-red-600/15"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                      aria-label={showPassword ? 'Ocultar' : 'Mostrar'}
                    >
                      {showPassword ? (
                        <EyeOff className="h-4 w-4" />
                      ) : (
                        <Eye className="h-4 w-4" />
                      )}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={signingIn || signingGoogle}
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-red-600 px-4 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-red-700 disabled:opacity-50"
                >
                  <KeyRound className="h-4 w-4" />
                  <span>{signingIn ? 'Verificando...' : 'Ingresar'}</span>
                </button>
              </form>

              <div className="mt-6 border-t border-slate-200 pt-4">
                <button
                  type="button"
                  onClick={() => void handleAdminGoogleSignIn()}
                  disabled={signingIn || signingGoogle}
                  className="flex w-full items-center justify-center gap-2 rounded-xl border border-slate-300 bg-slate-50 px-4 py-2 text-[11px] font-semibold text-slate-700 transition-colors hover:bg-slate-100 disabled:opacity-50"
                >
                  <ShieldCheck className="h-3.5 w-3.5 text-red-600" />
                  <span>
                    {signingGoogle
                      ? 'Abriendo Google...'
                      : 'Acceso exclusivo Administrador (Google)'}
                  </span>
                </button>
                <p className="mt-2 text-center text-[10px] leading-relaxed text-slate-400">
                  Los usuarios deben ingresar únicamente con su usuario y contraseña creados
                  por el administrador.
                </p>
              </div>
            </>
          )}
        </div>
      </div>
    );
  }

  if (phase === 'disabled') {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#f4f5f7] p-6">
        <div className="w-full max-w-md rounded-2xl border border-red-200 bg-white p-7 text-center shadow-sm">
          <Ban className="mx-auto h-10 w-10 text-red-600" />
          <h2 className="mt-3 text-base font-bold text-slate-900">
            Usuario deshabilitado
          </h2>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
            El administrador ha deshabilitado el acceso para el usuario{' '}
            <strong className="font-semibold text-slate-900">
              {username || user?.email}
            </strong>
            . Comunícate con el administrador si necesitas reactivar tu acceso.
          </p>
          <button
            type="button"
            onClick={() => void handleSignOut()}
            className="mt-5 inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>Cerrar sesión</span>
          </button>
        </div>
      </div>
    );
  }

  if (phase === 'must_change_password') {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#f4f5f7] p-6">
        <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-7 shadow-sm">
          <div className="text-center">
            <KeyRound className="mx-auto h-9 w-9 text-red-600" />
            <h2 className="mt-3 text-base font-bold text-slate-900">
              Crea tu nueva contraseña
            </h2>
            <p className="mt-1 text-xs text-slate-600">
              Por seguridad en tu primer ingreso, cambia la contraseña inicial asignada
              por el administrador.
            </p>
          </div>

          {passwordChangeErr && (
            <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
              {passwordChangeErr}
            </div>
          )}

          <form
            onSubmit={(e) => void handleMandatoryPasswordChange(e)}
            className="mt-5 space-y-3"
          >
            <div>
              <label className="mb-1 block text-xs font-semibold text-slate-700">
                Nueva contraseña (mínimo 6 caracteres)
              </label>
              <input
                type="password"
                required
                minLength={6}
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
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
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-3 py-2 text-xs text-slate-900 outline-none focus:border-red-600"
              />
            </div>

            <button
              type="submit"
              disabled={updatingPassword}
              className="w-full rounded-xl bg-red-600 px-4 py-2.5 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
            >
              {updatingPassword
                ? 'Guardando contraseña...'
                : 'Guardar contraseña y continuar'}
            </button>

            <button
              type="button"
              onClick={() => void handleSignOut()}
              className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>Cerrar sesión</span>
            </button>
          </form>
        </div>
      </div>
    );
  }

  if (phase === 'no_access') {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#f4f5f7] p-6">
        <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-7 text-center shadow-sm">
          <ShieldAlert className="mx-auto h-10 w-10 text-red-600" />
          <h2 className="mt-3 text-base font-bold text-slate-900">
            Acceso no autorizado
          </h2>
          <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
            Tu cuenta{' '}
            <strong className="font-semibold text-slate-900">
              {username || user?.email}
            </strong>{' '}
            no está registrada o fue eliminada por el administrador. Solo usuarios
            creados por el administrador pueden ingresar.
          </p>
          <button
            type="button"
            onClick={() => void handleSignOut()}
            className="mt-5 inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <LogOut className="h-3.5 w-3.5" />
            <span>Volver al inicio de sesión</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <>
      {children({
        user: user!,
        role,
        isAdmin: role === 'admin',
        authMethod,
        username,
        permissions,
        signOutUser: handleSignOut,
      })}
    </>
  );
}
