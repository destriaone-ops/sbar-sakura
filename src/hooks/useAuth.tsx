import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  EmailAuthProvider,
  onAuthStateChanged,
  reauthenticateWithCredential,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updatePassword,
  User,
} from 'firebase/auth';
import {
  arrayUnion,
  collection,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  auth,
  BOOTSTRAP_OWNER_EMAIL,
  db,
  googleProvider,
  handleFirestoreError,
  hashEmailInviteId,
  hashStaffPassword,
  OperationType,
  provisionNurseAuthAccount,
  sanitizeFirestoreId,
  toNurseAuthEmail,
  verifyStaffPassword,
  WARD_ID,
} from '../lib/firebase';
import { NursePosition, UserProfile, UserRole } from '../types/auth';

export interface StaffAccountRecord {
  id: string;
  ownerUid: string;
  username: string;
  fullName: string;
  role: UserRole;
  position: NursePosition;
  passwordSalt: string;
  passwordHash: string;
  active: boolean;
  authUid?: string;
  createdAt: string;
  createdBy: string;
  lastLoginAt?: string;
}

interface AuthContextValue {
  firebaseUser: User | null;
  cloudUser: UserProfile | null;
  user: UserProfile | null;
  staffAccounts: StaffAccountRecord[];
  authReady: boolean;
  loadingStatus: boolean;
  isLocked: boolean;
  stationSignedOut: boolean;
  pendingApproval: boolean;
  sessionNotice: string | null;
  authError: string | null;
  clearSessionNotice: () => void;
  loginWithGoogle: () => Promise<{ ok: boolean; error?: string }>;
  loginWithStaff: (username: string, password: string) => Promise<{ ok: boolean; error?: string }>;
  resumeCloudSession: () => void;
  logout: () => Promise<void>;
  signOutGoogle: () => Promise<void>;
  lockScreen: () => void;
  unlockScreenWithPassword: (password: string) => Promise<{ ok: boolean; error?: string }>;
  unlockScreenWithGoogle: () => Promise<{ ok: boolean; error?: string }>;
  changeOwnStaffPassword: (
    currentPassword: string,
    newPassword: string
  ) => Promise<{ ok: boolean; error?: string }>;
  recordAuditEvent: (action: string, detail: string, status?: 'success' | 'denied') => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const SCREEN_LOCK_UI_KEY = 'sakura_screen_locked_ui';
const STATION_SIGNED_OUT_KEY = 'sakura_station_signed_out';
const ACTIVE_STAFF_ID_KEY = 'sakura_active_staff_id';

function buildUsernameFromEmail(email: string, fallbackName: string): string {
  const prefix = (email.split('@')[0] || fallbackName || 'user')
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, '.')
    .replace(/\.+/g, '.')
    .replace(/^\.|\.$/g, '');
  const clean = prefix.length >= 3 ? prefix.slice(0, 32) : `user.${prefix}`.slice(0, 32);
  return clean;
}

function isPasswordNurseFirebaseUser(fbUser: User): boolean {
  const hasPasswordProvider = fbUser.providerData.some((p) => p.providerId === 'password');
  const isNurseSyntheticEmail = Boolean(fbUser.email?.toLowerCase().endsWith('@sakura.ward'));
  return hasPasswordProvider || (!fbUser.emailVerified && isNurseSyntheticEmail);
}

function readStationOutStorage(): boolean {
  try {
    return (
      window.localStorage.getItem(STATION_SIGNED_OUT_KEY) === '1' ||
      window.sessionStorage.getItem(STATION_SIGNED_OUT_KEY) === '1'
    );
  } catch {
    return false;
  }
}

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [cloudUser, setCloudUser] = useState<UserProfile | null>(null);
  const [staffAccounts, setStaffAccounts] = useState<StaffAccountRecord[]>([]);
  const [activeStaffId, setActiveStaffId] = useState<string | null>(() => {
    try {
      return window.sessionStorage.getItem(ACTIVE_STAFF_ID_KEY);
    } catch {
      return null;
    }
  });
  const [stationSignedOut, setStationSignedOut] = useState<boolean>(readStationOutStorage);
  const [authReady, setAuthReady] = useState(false);
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [isLocked, setIsLocked] = useState<boolean>(() => {
    try {
      return window.sessionStorage.getItem(SCREEN_LOCK_UI_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);

  const clearSessionNotice = useCallback(() => {
    setSessionNotice(null);
  }, []);

  const setStationOutFlag = useCallback((val: boolean) => {
    setStationSignedOut(val);
    try {
      if (val) {
        window.localStorage.setItem(STATION_SIGNED_OUT_KEY, '1');
        window.sessionStorage.setItem(STATION_SIGNED_OUT_KEY, '1');
      } else {
        window.localStorage.removeItem(STATION_SIGNED_OUT_KEY);
        window.sessionStorage.removeItem(STATION_SIGNED_OUT_KEY);
      }
    } catch {
      // Ignore storage errors
    }
  }, []);

  const setActiveStaffIdSafe = useCallback((id: string | null) => {
    setActiveStaffId(id);
    try {
      if (id) {
        window.sessionStorage.setItem(ACTIVE_STAFF_ID_KEY, id);
      } else {
        window.sessionStorage.removeItem(ACTIVE_STAFF_ID_KEY);
      }
    } catch {
      // Ignore storage errors
    }
  }, []);

  const setLockedSafe = useCallback((locked: boolean) => {
    setIsLocked(locked);
    try {
      if (locked) {
        window.sessionStorage.setItem(SCREEN_LOCK_UI_KEY, '1');
      } else {
        window.sessionStorage.removeItem(SCREEN_LOCK_UI_KEY);
      }
    } catch {
      // Ignore storage errors
    }
  }, []);

  const syncOrCreateCloudUser = useCallback(async (fbUser: User): Promise<UserProfile | null> => {
    const email = (fbUser.email || '').trim().toLowerCase();
    const isNursePassword = isPasswordNurseFirebaseUser(fbUser);

    if (!isNursePassword && (!email || !fbUser.emailVerified)) {
      setAuthError('Akun Google Anda harus memiliki email terverifikasi.');
      return null;
    }

    const userPath = `users/${fbUser.uid}`;
    const userRef = doc(db, 'users', fbUser.uid);

    let snap;
    try {
      snap = await getDoc(userRef);
    } catch (error) {
      if (isNursePassword) {
        setAuthError('Akun perawat dinonaktifkan atau belum terdaftar di Ruangan Sakura.');
        return null;
      }
      handleFirestoreError(error, OperationType.GET, userPath);
    }

    const nowIso = new Date().toISOString();

    if (isNursePassword) {
      if (!snap.exists()) {
        setAuthError('Akun perawat belum terdaftar atau belum diaktifkan oleh Owner.');
        return null;
      }
      const data = snap.data() as Record<string, unknown>;
      const profile: UserProfile = {
        id: fbUser.uid,
        uid: fbUser.uid,
        email: String(data.email || email),
        username: String(data.username || buildUsernameFromEmail(email, 'perawat')),
        fullName: String(data.fullName || 'Perawat Sakura'),
        role: data.role === 'owner' ? 'owner' : 'nurse',
        position: (data.position as NursePosition) || 'Perawat Pelaksana',
        active: Boolean(data.active),
        source: 'nurse-auth',
        createdAt: data.lastLoginAt ? String(data.lastLoginAt) : nowIso,
        createdBy: String(data.createdBy || 'owner-staff'),
        lastLoginAt: nowIso,
      };
      if (profile.active) {
        try {
          await updateDoc(userRef, {
            lastLoginAt: nowIso,
            updatedAt: serverTimestamp(),
          });
        } catch {
          // Non-fatal
        }
      }
      return profile;
    }

    const isBootstrapOwner = email === BOOTSTRAP_OWNER_EMAIL;

    if (snap.exists()) {
      const data = snap.data() as Record<string, unknown>;
      const profile: UserProfile = {
        id: fbUser.uid,
        uid: fbUser.uid,
        email: String(data.email || email),
        username: String(data.username || buildUsernameFromEmail(email, fbUser.displayName || 'user')),
        fullName: String(data.fullName || fbUser.displayName || 'Petugas Sakura'),
        role: data.role === 'owner' ? 'owner' : 'nurse',
        position: (data.position as NursePosition) || 'Perawat Pelaksana',
        active: Boolean(data.active),
        source: 'google',
        createdAt: data.lastLoginAt ? String(data.lastLoginAt) : nowIso,
        createdBy: String(data.createdBy || 'google-auth'),
        lastLoginAt: nowIso,
      };

      try {
        await updateDoc(userRef, {
          lastLoginAt: nowIso,
          updatedAt: serverTimestamp(),
        });
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, userPath);
      }

      return profile;
    }

    // First time Google user signs in: check bootstrap owner or existing invite
    const role: UserRole = isBootstrapOwner ? 'owner' : 'nurse';
    let position: NursePosition = isBootstrapOwner ? 'Owner / Kepala Unit' : 'Perawat Pelaksana';
    let fullName =
      (fbUser.displayName || '').trim() ||
      (isBootstrapOwner ? 'Owner Ruangan Sakura' : email.split('@')[0]);
    let username = buildUsernameFromEmail(email, fullName);
    let active = isBootstrapOwner;
    let inviteId: string | undefined;

    if (!isBootstrapOwner) {
      try {
        const deterministicInviteId = await hashEmailInviteId(email);
        const inviteSnap = await getDoc(doc(db, 'invites', deterministicInviteId));
        if (inviteSnap.exists() && inviteSnap.data()?.active === true) {
          const inv = inviteSnap.data();
          inviteId = deterministicInviteId;
          fullName = String(inv.fullName || fullName);
          username = String(inv.username || username);
          position = (inv.position as NursePosition) || 'Perawat Pelaksana';
          active = true;
        } else {
          const qInv = query(collection(db, 'invites'), where('email', '==', email));
          const invList = await getDocs(qInv);
          const activeDoc = invList.docs.find((d) => d.data()?.active === true);
          if (activeDoc) {
            const inv = activeDoc.data();
            inviteId = activeDoc.id;
            fullName = String(inv.fullName || fullName);
            username = String(inv.username || username);
            position = (inv.position as NursePosition) || 'Perawat Pelaksana';
            active = true;
          }
        }
      } catch (error) {
        handleFirestoreError(error, OperationType.GET, 'invites');
      }
    }

    const newUserPayload: Record<string, unknown> = {
      uid: fbUser.uid,
      email,
      fullName: fullName.slice(0, 80),
      username,
      role,
      position,
      active,
      createdBy: isBootstrapOwner ? 'bootstrap-owner' : inviteId ? 'owner-invite' : 'self-request',
      lastLoginAt: nowIso,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (inviteId) {
      newUserPayload.inviteId = inviteId;
    }

    try {
      await setDoc(userRef, newUserPayload);
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, userPath);
    }

    return {
      id: fbUser.uid,
      uid: fbUser.uid,
      email,
      username,
      fullName: fullName.slice(0, 80),
      role,
      position,
      active,
      source: 'google',
      createdAt: nowIso,
      createdBy: String(newUserPayload.createdBy),
      lastLoginAt: nowIso,
    };
  }, []);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (fbUser) => {
      setLoadingStatus(true);
      setAuthError(null);
      setFirebaseUser(fbUser);

      if (!fbUser) {
        setCloudUser(null);
        setStaffAccounts([]);
        setActiveStaffIdSafe(null);
        setStationOutFlag(false);
        setLockedSafe(false);
        setAuthReady(true);
        setLoadingStatus(false);
        return;
      }

      try {
        const profile = await syncOrCreateCloudUser(fbUser);
        setCloudUser(profile);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Gagal memuat profil pengguna.';
        setAuthError(msg);
        setCloudUser(null);
      } finally {
        setAuthReady(true);
        setLoadingStatus(false);
      }
    });

    return () => unsubscribe();
  }, [setActiveStaffIdSafe, setLockedSafe, setStationOutFlag, syncOrCreateCloudUser]);

  // Listen to cloudUser profile changes in real time
  useEffect(() => {
    if (!firebaseUser) return;
    const isNursePassword = isPasswordNurseFirebaseUser(firebaseUser);
    const userPath = `users/${firebaseUser.uid}`;
    const unsub = onSnapshot(
      doc(db, 'users', firebaseUser.uid),
      (snap) => {
        if (!snap.exists()) return;
        const data = snap.data() as Record<string, unknown>;
        setCloudUser((prev) => ({
          id: firebaseUser.uid,
          uid: firebaseUser.uid,
          email: String(data.email || firebaseUser.email || ''),
          username: String(data.username || prev?.username || 'petugas'),
          fullName: String(data.fullName || prev?.fullName || 'Petugas Sakura'),
          role: data.role === 'owner' ? 'owner' : 'nurse',
          position: (data.position as NursePosition) || 'Perawat Pelaksana',
          active: Boolean(data.active),
          source: isNursePassword ? 'nurse-auth' : 'google',
          createdAt: prev?.createdAt || new Date().toISOString(),
          createdBy: String(data.createdBy || prev?.createdBy || 'google-auth'),
          lastLoginAt: data.lastLoginAt ? String(data.lastLoginAt) : prev?.lastLoginAt,
        }));
      },
      (error) => {
        if (!isNursePassword) {
          handleFirestoreError(error, OperationType.GET, userPath);
        }
      }
    );
    return () => unsub();
  }, [firebaseUser]);

  // Listen to ward staff roster (Owner sees all staff; password nurse sees own linked staff doc)
  useEffect(() => {
    if (!firebaseUser || !cloudUser || !cloudUser.active) {
      setStaffAccounts([]);
      return;
    }

    const isOwnerAccount = cloudUser.role === 'owner';
    const isPasswordNurse = isPasswordNurseFirebaseUser(firebaseUser);
    if (!isOwnerAccount && !isPasswordNurse) {
      setStaffAccounts([]);
      return;
    }

    const qStaff = isOwnerAccount
      ? query(collection(db, 'wards', WARD_ID, 'staff'), where('ownerUid', '==', firebaseUser.uid))
      : query(collection(db, 'wards', WARD_ID, 'staff'), where('authUid', '==', firebaseUser.uid));

    const unsub = onSnapshot(
      qStaff,
      (snapshot) => {
        const list: StaffAccountRecord[] = snapshot.docs.map((d) => {
          const data = d.data() as Record<string, unknown>;
          return {
            id: d.id,
            ownerUid: String(data.ownerUid || ''),
            username: String(data.username || ''),
            fullName: String(data.fullName || ''),
            role: data.role === 'owner' ? 'owner' : 'nurse',
            position: (data.position as NursePosition) || 'Perawat Pelaksana',
            passwordSalt: String(data.passwordSalt || ''),
            passwordHash: String(data.passwordHash || ''),
            active: Boolean(data.active),
            authUid: data.authUid ? String(data.authUid) : undefined,
            createdAt: new Date().toISOString(),
            createdBy: String(data.createdBy || 'owner'),
            lastLoginAt: data.lastLoginAt ? String(data.lastLoginAt) : undefined,
          };
        });
        setStaffAccounts(list);
      },
      () => {
        // Ignore if ward isn't created yet
      }
    );
    return () => unsub();
  }, [firebaseUser, cloudUser]);

  const activeStaffProfile: UserProfile | null = useMemo(() => {
    if (!activeStaffId || !cloudUser || cloudUser.role !== 'owner') return null;
    const found = staffAccounts.find((s) => s.id === activeStaffId && s.active);
    if (!found) return null;
    return {
      id: found.id,
      uid: firebaseUser?.uid,
      username: found.username,
      fullName: found.fullName,
      role: found.role,
      position: found.position,
      active: found.active,
      source: 'staff',
      createdAt: found.createdAt,
      createdBy: found.createdBy,
      lastLoginAt: found.lastLoginAt,
    };
  }, [activeStaffId, cloudUser, firebaseUser?.uid, staffAccounts]);

  const pendingApproval = Boolean(
    firebaseUser && cloudUser && !cloudUser.active && cloudUser.source === 'google'
  );

  const effectiveUser: UserProfile | null = useMemo(() => {
    if (!firebaseUser || !cloudUser || !cloudUser.active) {
      return null;
    }
    if (activeStaffProfile) {
      return activeStaffProfile;
    }
    if (stationSignedOut) {
      return null;
    }
    return cloudUser;
  }, [activeStaffProfile, cloudUser, firebaseUser, stationSignedOut]);

  const recordAuditEvent = useCallback(
    async (action: string, detail: string, status: 'success' | 'denied' = 'success') => {
      if (!firebaseUser || !cloudUser || !cloudUser.active) return;
      const wardRef = doc(db, 'wards', WARD_ID);
      try {
        const wardSnap = await getDoc(wardRef);
        if (!wardSnap.exists()) return;
        const ownerUid = String(wardSnap.data()?.ownerUid || firebaseUser.uid);
        const actor = effectiveUser || cloudUser;
        const logId = sanitizeFirestoreId(
          `aud-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
        );
        await setDoc(doc(db, 'wards', WARD_ID, 'auditLogs', logId), {
          ownerUid,
          actorUid: firebaseUser.uid,
          id: logId,
          timestamp: new Date().toISOString(),
          actorUsername: actor.username.slice(0, 80),
          actorName: actor.fullName.slice(0, 80),
          actorRole: actor.position.slice(0, 80),
          action: action.slice(0, 64),
          detail: detail.slice(0, 300),
          status,
          createdAt: serverTimestamp(),
        });
      } catch {
        // Non-blocking audit log write
      }
    },
    [cloudUser, effectiveUser, firebaseUser]
  );

  const loginWithGoogle = useCallback(async (): Promise<{ ok: boolean; error?: string }> => {
    setAuthError(null);
    setSessionNotice(null);
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      setStationOutFlag(false);
      setActiveStaffIdSafe(null);
      setLockedSafe(false);
      if (cred.user) {
        const profile = await syncOrCreateCloudUser(cred.user);
        setCloudUser(profile);
      }
      return { ok: true };
    } catch (err) {
      const message =
        err instanceof Error && err.message.includes('popup-closed-by-user')
          ? 'Jendela login Google ditutup sebelum selesai.'
          : err instanceof Error
            ? err.message
            : 'Gagal masuk dengan Google.';
      return { ok: false, error: message };
    }
  }, [setActiveStaffIdSafe, setLockedSafe, setStationOutFlag, syncOrCreateCloudUser]);

  const linkExistingStaffAuthInBackground = useCallback(
    async (match: StaffAccountRecord, password: string) => {
      if (!firebaseUser || cloudUser?.role !== 'owner' || match.authUid || match.role !== 'nurse') {
        return;
      }
      try {
        const res = await provisionNurseAuthAccount(match.username, password);
        if (!res.ok) return;
        const nowIso = new Date().toISOString();
        const userRef = doc(db, 'users', res.uid);
        const existingUser = await getDoc(userRef);
        if (existingUser.exists()) {
          await updateDoc(userRef, {
            fullName: match.fullName.slice(0, 80),
            username: match.username.toLowerCase(),
            position: match.position,
            active: true,
            lastLoginAt: nowIso,
            updatedAt: serverTimestamp(),
          });
        } else {
          await setDoc(userRef, {
            uid: res.uid,
            email: res.email,
            fullName: match.fullName.slice(0, 80),
            username: match.username.toLowerCase(),
            role: 'nurse',
            position: match.position,
            active: true,
            createdBy: 'owner-staff',
            lastLoginAt: nowIso,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
        await updateDoc(doc(db, 'wards', WARD_ID, 'staff', match.id), {
          authUid: res.uid,
          updatedAt: serverTimestamp(),
        });
        await updateDoc(doc(db, 'wards', WARD_ID), {
          memberUids: arrayUnion(res.uid),
          updatedBy: cloudUser.fullName.slice(0, 80),
          updatedAt: serverTimestamp(),
        });
      } catch {
        // Non-blocking opportunistic linking
      }
    },
    [cloudUser?.fullName, cloudUser?.role, firebaseUser]
  );

  const loginWithStaff = useCallback(
    async (username: string, password: string): Promise<{ ok: boolean; error?: string }> => {
      const cleanUser = username.trim().toLowerCase();
      if (!cleanUser || !password) {
        return { ok: false, error: 'Username dan password wajib diisi.' };
      }

      // Path A: Workstation connected under active Owner Google session
      if (firebaseUser && cloudUser?.role === 'owner' && cloudUser.active) {
        const match = staffAccounts.find((s) => s.username.toLowerCase() === cleanUser);
        if (!match) {
          return {
            ok: false,
            error: 'Username tidak ditemukan pada daftar akun perawat Ruangan Sakura.',
          };
        }
        const valid = await verifyStaffPassword(password, match.passwordSalt, match.passwordHash);
        if (!valid) {
          return { ok: false, error: 'Username atau password salah.' };
        }
        if (!match.active) {
          return {
            ok: false,
            error: 'Akun Anda dinonaktifkan oleh Owner. Hubungi Owner ruangan.',
          };
        }

        const nowIso = new Date().toISOString();
        try {
          await updateDoc(doc(db, 'wards', WARD_ID, 'staff', match.id), {
            lastLoginAt: nowIso,
            updatedAt: serverTimestamp(),
          });
        } catch {
          // Non-fatal
        }

        void linkExistingStaffAuthInBackground(match, password);

        setActiveStaffIdSafe(match.id);
        setLockedSafe(false);
        setSessionNotice(null);
        return { ok: true };
      }

      // Path B: Independent nurse device login using username + password only (no Owner email required)
      try {
        const cred = await signInWithEmailAndPassword(auth, toNurseAuthEmail(cleanUser), password);
        setActiveStaffIdSafe(null);
        setStationOutFlag(false);
        setLockedSafe(false);
        setSessionNotice(null);
        const profile = await syncOrCreateCloudUser(cred.user);
        if (!profile || !profile.active) {
          await signOut(auth);
          return {
            ok: false,
            error:
              'Akun perawat dinonaktifkan atau belum terhubung. Hubungi Owner Ruangan Sakura.',
          };
        }
        setCloudUser(profile);
        return { ok: true };
      } catch (err: unknown) {
        const code =
          err && typeof err === 'object' && 'code' in err ? String((err as { code: unknown }).code) : '';
        if (code === 'auth/operation-not-allowed') {
          return {
            ok: false,
            error:
              'Login langsung dengan username & password belum diaktifkan di Firebase Console (penyedia Email/Password masih mati). Minta Owner mengaktifkan Email/Password di menu Keamanan.',
          };
        }
        if (code === 'auth/too-many-requests') {
          return {
            ok: false,
            error: 'Terlalu banyak percobaan login gagal. Coba beberapa menit lagi.',
          };
        }
        return {
          ok: false,
          error:
            'Username atau password tidak cocok. Jika akun dibuat sebelum aktivasi lintas perangkat, minta Owner menekan Reset PW / Sinkronkan di menu Keamanan.',
        };
      }
    },
    [
      cloudUser,
      firebaseUser,
      linkExistingStaffAuthInBackground,
      setActiveStaffIdSafe,
      setLockedSafe,
      setStationOutFlag,
      staffAccounts,
      syncOrCreateCloudUser,
    ]
  );

  const resumeCloudSession = useCallback(() => {
    setActiveStaffIdSafe(null);
    setStationOutFlag(false);
    setLockedSafe(false);
    setSessionNotice(null);
  }, [setActiveStaffIdSafe, setLockedSafe, setStationOutFlag]);

  const logout = useCallback(async () => {
    await recordAuditEvent(
      'LOGOUT',
      'Keluar dari sesi handover (seluruh akun & data 33 bed tetap tersimpan aman di Firestore)'
    );
    setLockedSafe(false);
    setActiveStaffIdSafe(null);

    if (cloudUser?.role === 'owner') {
      // Keep Owner cloud connection on ward workstation so next shift nurse only enters username & password
      setStationOutFlag(true);
    } else {
      // Independent nurse session signs out cleanly back to Username & Password screen
      setStationOutFlag(false);
      await signOut(auth);
    }

    setSessionNotice(
      'Anda telah keluar sesi. Seluruh akun perawat dan data 33 bed pasien tetap tersimpan aman di cloud.'
    );
  }, [cloudUser?.role, recordAuditEvent, setActiveStaffIdSafe, setLockedSafe, setStationOutFlag]);

  const signOutGoogle = useCallback(async () => {
    await recordAuditEvent('LOGOUT_GOOGLE', 'Memutuskan sesi akun Google pada perangkat ini');
    setLockedSafe(false);
    setActiveStaffIdSafe(null);
    setStationOutFlag(false);
    await signOut(auth);
    setSessionNotice(
      'Sesi akun Google ditutup. Seluruh akun perawat dan data 33 bed tetap tersimpan aman di cloud Firestore.'
    );
  }, [recordAuditEvent, setActiveStaffIdSafe, setLockedSafe, setStationOutFlag]);

  const lockScreen = useCallback(() => {
    if (effectiveUser) {
      setLockedSafe(true);
    }
  }, [effectiveUser, setLockedSafe]);

  const unlockScreenWithPassword = useCallback(
    async (password: string): Promise<{ ok: boolean; error?: string }> => {
      if (!effectiveUser) return { ok: false, error: 'Sesi tidak ditemukan.' };

      if (effectiveUser.source === 'nurse-auth' && firebaseUser?.email) {
        try {
          const cred = EmailAuthProvider.credential(firebaseUser.email, password);
          await reauthenticateWithCredential(firebaseUser, cred);
          setLockedSafe(false);
          return { ok: true };
        } catch {
          await recordAuditEvent('UNLOCK_FAILED', 'Gagal membuka kunci layar (password salah)', 'denied');
          return { ok: false, error: 'Password salah.' };
        }
      }

      const targetStaff =
        effectiveUser.source === 'staff'
          ? staffAccounts.find((s) => s.id === effectiveUser.id)
          : staffAccounts.find(
              (s) => s.username.toLowerCase() === effectiveUser.username.toLowerCase()
            );

      if (!targetStaff) {
        return {
          ok: false,
          error: 'Akun Google ini belum memiliki password perangkat. Gunakan verifikasi Google.',
        };
      }
      const ok = await verifyStaffPassword(password, targetStaff.passwordSalt, targetStaff.passwordHash);
      if (!ok) {
        await recordAuditEvent('UNLOCK_FAILED', 'Gagal membuka kunci layar (password salah)', 'denied');
        return { ok: false, error: 'Password salah.' };
      }
      setLockedSafe(false);
      return { ok: true };
    },
    [effectiveUser, firebaseUser, recordAuditEvent, setLockedSafe, staffAccounts]
  );

  const unlockScreenWithGoogle = useCallback(async (): Promise<{ ok: boolean; error?: string }> => {
    if (!firebaseUser) return { ok: false, error: 'Sesi Google tidak ditemukan.' };
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      if (cred.user.uid !== firebaseUser.uid) {
        return { ok: false, error: 'Akun Google yang dipilih berbeda dengan sesi saat ini.' };
      }
      setLockedSafe(false);
      return { ok: true };
    } catch {
      return { ok: false, error: 'Verifikasi Google dibatalkan atau gagal.' };
    }
  }, [firebaseUser, setLockedSafe]);

  const changeOwnStaffPassword = useCallback(
    async (
      currentPassword: string,
      newPassword: string
    ): Promise<{ ok: boolean; error?: string }> => {
      if (!effectiveUser || !firebaseUser) {
        return { ok: false, error: 'Sesi tidak ditemukan.' };
      }
      if (newPassword.length < 8 || newPassword.length > 128) {
        return { ok: false, error: 'Password baru minimal 8 karakter.' };
      }

      if (effectiveUser.source === 'nurse-auth' && firebaseUser.email) {
        try {
          const cred = EmailAuthProvider.credential(firebaseUser.email, currentPassword);
          await reauthenticateWithCredential(firebaseUser, cred);
          await updatePassword(firebaseUser, newPassword);

          const linkedStaff = staffAccounts.find((s) => s.authUid === firebaseUser.uid);
          if (linkedStaff) {
            const { salt, hash } = await hashStaffPassword(newPassword);
            await updateDoc(doc(db, 'wards', WARD_ID, 'staff', linkedStaff.id), {
              passwordSalt: salt,
              passwordHash: hash,
              updatedAt: serverTimestamp(),
            });
          }

          await recordAuditEvent('CHANGE_PASSWORD', 'Memperbarui password akun perawat sendiri');
          return { ok: true };
        } catch {
          return { ok: false, error: 'Password saat ini tidak sesuai atau gagal memperbarui password.' };
        }
      }

      const targetStaff = staffAccounts.find((s) =>
        effectiveUser.source === 'staff'
          ? s.id === effectiveUser.id
          : s.username.toLowerCase() === effectiveUser.username.toLowerCase()
      );
      if (!targetStaff) {
        return { ok: false, error: 'Akun ini login melalui Google dan tidak memakai password lokal.' };
      }
      const ok = await verifyStaffPassword(
        currentPassword,
        targetStaff.passwordSalt,
        targetStaff.passwordHash
      );
      if (!ok) {
        return { ok: false, error: 'Password saat ini tidak sesuai.' };
      }
      const { salt, hash } = await hashStaffPassword(newPassword);
      try {
        await updateDoc(doc(db, 'wards', WARD_ID, 'staff', targetStaff.id), {
          passwordSalt: salt,
          passwordHash: hash,
          updatedAt: serverTimestamp(),
        });
        await recordAuditEvent('CHANGE_PASSWORD', 'Memperbarui password akun perangkat sendiri');
        return { ok: true };
      } catch (error) {
        handleFirestoreError(
          error,
          OperationType.UPDATE,
          `wards/${WARD_ID}/staff/${targetStaff.id}`
        );
      }
    },
    [effectiveUser, firebaseUser, recordAuditEvent, staffAccounts]
  );

  return (
    <AuthContext.Provider
      value={{
        firebaseUser,
        cloudUser,
        user: effectiveUser,
        staffAccounts,
        authReady,
        loadingStatus,
        isLocked,
        stationSignedOut,
        pendingApproval,
        sessionNotice,
        authError,
        clearSessionNotice,
        loginWithGoogle,
        loginWithStaff,
        resumeCloudSession,
        logout,
        signOutGoogle,
        lockScreen,
        unlockScreenWithPassword,
        unlockScreenWithGoogle,
        changeOwnStaffPassword,
        recordAuditEvent,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth harus digunakan di dalam AuthProvider');
  }
  return ctx;
}
