import { deleteApp, getApps, initializeApp } from 'firebase/app';
import {
  createUserWithEmailAndPassword,
  EmailAuthProvider,
  getAuth,
  GoogleAuthProvider,
  linkWithCredential,
  reauthenticateWithCredential,
  reauthenticateWithPopup,
  sendPasswordResetEmail,
  signOut,
  updatePassword,
  type User,
} from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

export const WORKSPACE_ID = 'platino';
export const BOOTSTRAP_ADMIN_EMAIL = 'aramos@platino.hn';
export const SYNTHETIC_LOGIN_DOMAIN = 'acceso.platino.local';
const ADMIN_USERNAME_ALIAS_KEY = 'platino_admin_username_alias_v1';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({
  prompt: 'select_account',
});

export function getSavedAdminUsernameAlias(): string {
  try {
    return (localStorage.getItem(ADMIN_USERNAME_ALIAS_KEY) || '').trim().toLowerCase();
  } catch {
    return '';
  }
}

export function setSavedAdminUsernameAlias(username: string): void {
  try {
    const clean = username.trim().toLowerCase().replace(/[^a-z0-9._-]/g, '');
    if (clean) {
      localStorage.setItem(ADMIN_USERNAME_ALIAS_KEY, clean);
    }
  } catch {
    // Ignore storage error
  }
}

export function resolveAuthEmail(rawIdentifier: string): {
  authEmail: string;
  username: string;
  hasRealEmail: boolean;
} {
  const clean = rawIdentifier.trim().toLowerCase();
  if (!clean) {
    return { authEmail: '', username: '', hasRealEmail: false };
  }
  if (clean.includes('@')) {
    const [localPart] = clean.split('@');
    const isSynthetic = clean.endsWith(`@${SYNTHETIC_LOGIN_DOMAIN}`);
    return {
      authEmail: clean,
      username: (localPart || clean).slice(0, 80),
      hasRealEmail: !isSynthetic,
    };
  }
  const username = clean.replace(/[^a-z0-9._-]/g, '').slice(0, 80);
  const adminPrefix = BOOTSTRAP_ADMIN_EMAIL.split('@')[0].toLowerCase();
  const savedAlias = getSavedAdminUsernameAlias();
  if (username && (username === adminPrefix || (savedAlias && username === savedAlias))) {
    return {
      authEmail: BOOTSTRAP_ADMIN_EMAIL.toLowerCase(),
      username,
      hasRealEmail: true,
    };
  }
  return {
    authEmail: username ? `${username}@${SYNTHETIC_LOGIN_DOMAIN}` : '',
    username,
    hasRealEmail: false,
  };
}

export function resolveLoginEmailCandidates(rawIdentifier: string): string[] {
  const clean = rawIdentifier.trim().toLowerCase();
  if (!clean) return [];
  if (clean.includes('@')) return [clean];

  const username = clean.replace(/[^a-z0-9._-]/g, '').slice(0, 80);
  if (!username) return [];

  const adminPrefix = BOOTSTRAP_ADMIN_EMAIL.split('@')[0].toLowerCase();
  const savedAlias = getSavedAdminUsernameAlias();
  const synthetic = `${username}@${SYNTHETIC_LOGIN_DOMAIN}`;

  if (username === adminPrefix || (savedAlias && username === savedAlias)) {
    return [BOOTSTRAP_ADMIN_EMAIL.toLowerCase(), synthetic];
  }
  return [synthetic];
}

export function isSyntheticLoginEmail(email: string | null | undefined): boolean {
  if (!email) return false;
  return email.trim().toLowerCase().endsWith(`@${SYNTHETIC_LOGIN_DOMAIN}`);
}

export async function linkOrUpdateAdminPassword(
  currentUser: User,
  newPassword: string,
  currentPassword?: string
): Promise<{ ok: boolean; error?: string }> {
  const adminEmail = (currentUser.email || BOOTSTRAP_ADMIN_EMAIL).trim().toLowerCase();
  const hasPasswordProvider = currentUser.providerData.some(
    (p) => p.providerId === 'password'
  );
  const hasGoogleProvider = currentUser.providerData.some(
    (p) => p.providerId === 'google.com'
  );

  try {
    if (!hasPasswordProvider) {
      const cred = EmailAuthProvider.credential(adminEmail, newPassword);
      try {
        await linkWithCredential(currentUser, cred);
      } catch (err) {
        const code =
          err && typeof err === 'object' && 'code' in err
            ? String((err as { code?: string }).code || '')
            : '';
        if (code.includes('auth/requires-recent-login') && hasGoogleProvider) {
          await reauthenticateWithPopup(currentUser, googleProvider);
          await linkWithCredential(currentUser, cred);
        } else if (
          code.includes('auth/provider-already-linked') ||
          code.includes('auth/credential-already-in-use')
        ) {
          await updatePassword(currentUser, newPassword);
        } else {
          throw err;
        }
      }
      return { ok: true };
    }

    // Ya tiene contraseña vinculada: actualizar sin duplicar usuario
    if (currentPassword) {
      const oldCred = EmailAuthProvider.credential(adminEmail, currentPassword);
      await reauthenticateWithCredential(currentUser, oldCred);
    }
    try {
      await updatePassword(currentUser, newPassword);
    } catch (err) {
      const code =
        err && typeof err === 'object' && 'code' in err
          ? String((err as { code?: string }).code || '')
          : '';
      if (code.includes('auth/requires-recent-login') && hasGoogleProvider) {
        await reauthenticateWithPopup(currentUser, googleProvider);
        await updatePassword(currentUser, newPassword);
      } else {
        throw err;
      }
    }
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
          'Debes habilitar "Correo electrónico/contraseña" en Firebase Console → Authentication → Sign-in method.',
      };
    }
    if (code.includes('auth/wrong-password') || code.includes('auth/invalid-credential')) {
      return {
        ok: false,
        error: 'La contraseña actual ingresada es incorrecta.',
      };
    }
    if (code.includes('auth/requires-recent-login')) {
      return {
        ok: false,
        error:
          'Por seguridad Firebase requiere volver a iniciar sesión o ingresar tu contraseña actual para cambiarla.',
      };
    }
    if (code.includes('auth/weak-password')) {
      return {
        ok: false,
        error: 'La contraseña debe tener al menos 6 caracteres.',
      };
    }
    return {
      ok: false,
      error: 'No se pudo vincular la contraseña al usuario administrador.',
    };
  }
}

export async function createAuthAccountAsAdmin(
  authEmail: string,
  initialPassword: string
): Promise<{ uid: string }> {
  const appName = 'admin-user-creator';
  const existing = getApps().find((a) => a.name === appName);
  const secondaryApp = existing ?? initializeApp(firebaseConfig, appName);
  const secondaryAuth = getAuth(secondaryApp);

  try {
    const cred = await createUserWithEmailAndPassword(
      secondaryAuth,
      authEmail,
      initialPassword
    );
    const uid = cred.user.uid;
    await signOut(secondaryAuth).catch(() => {});
    return { uid };
  } finally {
    await deleteApp(secondaryApp).catch(() => {});
  }
}

export async function sendUserPasswordReset(identifierOrEmail: string): Promise<void> {
  const { authEmail, hasRealEmail } = resolveAuthEmail(identifierOrEmail);
  if (!authEmail) {
    throw new Error('Ingresa un correo electrónico válido para enviar el enlace de restablecimiento.');
  }
  if (!hasRealEmail) {
    throw new Error(
      'Esta cuenta usa un usuario interno sin correo real. Pide al administrador asignarle un correo o recrear la contraseña.'
    );
  }
  await sendPasswordResetEmail(auth, authEmail);
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export function emailDocId(email: string): string {
  return email
    .trim()
    .toLowerCase()
    .replace(/_/g, '_u_')
    .replace(/@/g, '_a_')
    .replace(/\./g, '_d_')
    .replace(/\+/g, '_p_')
    .replace(/-/g, '_m_');
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}

void testConnection();
