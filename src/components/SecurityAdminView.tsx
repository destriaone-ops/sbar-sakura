import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Eye,
  EyeOff,
  History,
  KeyRound,
  Lock,
  RefreshCw,
  ShieldCheck,
  Trash2,
  UserCheck,
  UserPlus,
  UserX,
} from 'lucide-react';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { StaffAccountRecord, useAuth } from '../hooks/useAuth';
import {
  checkEmailPasswordProviderEnabled,
  db,
  FIREBASE_PROJECT_ID,
  handleFirestoreError,
  hashStaffPassword,
  OperationType,
  provisionNurseAuthAccount,
  sanitizeFirestoreId,
  WARD_ID,
} from '../lib/firebase';
import {
  AuditLogEntry,
  NursePosition,
  SecurityPolicy,
} from '../types/auth';
import { formatDateId, formatTimeId } from '../utils/ews';

interface SecurityAdminViewProps {
  securityPolicy: SecurityPolicy;
  memberUids: string[];
  onUpdatePolicy: (policy: SecurityPolicy) => Promise<{ ok: boolean; error?: string }>;
  onSyncMembers: (nextMemberUids: string[]) => Promise<void>;
  onImportLegacyJson?: (json: string) => Promise<{ ok: boolean; error?: string }>;
}

function generateSecurePassword(length = 10): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789@#$';
  const arr = new Uint32Array(length);
  crypto.getRandomValues(arr);
  return Array.from(arr, (n) => chars[n % chars.length]).join('');
}

const USERNAME_REGEX = /^[a-zA-Z0-9._-]{3,32}$/;

export const SecurityAdminView: React.FC<SecurityAdminViewProps> = ({
  securityPolicy,
  memberUids,
  onUpdatePolicy,
  onSyncMembers,
  onImportLegacyJson,
}) => {
  const {
    firebaseUser,
    user,
    staffAccounts,
    changeOwnStaffPassword,
    recordAuditEvent,
  } = useAuth();
  const isOwner = user?.role === 'owner';

  // Change Own Staff Password
  const [currentPw, setCurrentPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [confirmNewPw, setConfirmNewPw] = useState('');
  const [pwMsg, setPwMsg] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Create Nurse Account (Username & Password)
  const [nurseFullName, setNurseFullName] = useState('');
  const [nurseUsername, setNurseUsername] = useState('');
  const [nursePosition, setNursePosition] = useState<
    'Kepala Ruangan' | 'Kashift' | 'Perawat Pelaksana'
  >('Perawat Pelaksana');
  const [nursePassword, setNursePassword] = useState('');
  const [showNursePw, setShowNursePw] = useState(true);
  const [creatingNurse, setCreatingNurse] = useState(false);
  const [createNurseError, setCreateNurseError] = useState<string | null>(null);
  const [createdCredential, setCreatedCredential] = useState<{
    fullName: string;
    username: string;
    position: NursePosition;
    password: string;
    multiDeviceNote?: string;
  } | null>(null);
  const [copiedCred, setCopiedCred] = useState(false);

  // Reset Password & Delete Inline State
  const [resetTarget, setResetTarget] = useState<StaffAccountRecord | null>(null);
  const [resetPasswordVal, setResetPasswordVal] = useState('');
  const [resetNotice, setResetNotice] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [loadingCloudAccounts, setLoadingCloudAccounts] = useState(false);
  const [emailPasswordEnabled, setEmailPasswordEnabled] = useState<boolean | null>(null);
  const [checkingProvider, setCheckingProvider] = useState(false);

  // Owner: Policy Draft
  const [policyDraft, setPolicyDraft] = useState<SecurityPolicy>(securityPolicy);
  const [policySaved, setPolicySaved] = useState(false);

  // Owner: Audit Logs
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [auditFilter, setAuditFilter] = useState('');

  // Optional Legacy Server Disk Migration (only shown if old ./data/ exists on server)
  const [legacyStatus, setLegacyStatus] = useState<{
    hasLegacyWard: boolean;
    occupiedCount: number;
  } | null>(null);
  const [legacyUser, setLegacyUser] = useState('');
  const [legacyPass, setLegacyPass] = useState('');
  const [legacyMsg, setLegacyMsg] = useState<string | null>(null);
  const [migratingLegacy, setMigratingLegacy] = useState(false);

  useEffect(() => {
    setPolicyDraft(securityPolicy);
  }, [securityPolicy]);

  const refreshProviderStatus = useCallback(async () => {
    if (!isOwner) return;
    setCheckingProvider(true);
    const enabled = await checkEmailPasswordProviderEnabled();
    setEmailPasswordEnabled(enabled);
    setCheckingProvider(false);
  }, [isOwner]);

  useEffect(() => {
    if (!isOwner) return;
    void refreshProviderStatus();
    fetch('/api/legacy/status')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { hasLegacyWard?: boolean; occupiedCount?: number } | null) => {
        if (data?.hasLegacyWard) {
          setLegacyStatus({
            hasLegacyWard: true,
            occupiedCount: Number(data.occupiedCount || 0),
          });
        }
      })
      .catch(() => {
        // Ignore if endpoint unavailable
      });
  }, [isOwner, refreshProviderStatus]);

  const loadOwnerCloudData = useCallback(async () => {
    if (!isOwner || !firebaseUser) return;
    setLoadingCloudAccounts(true);
    try {
      const logsSnap = await getDocs(
        query(
          collection(db, 'wards', WARD_ID, 'auditLogs'),
          where('ownerUid', '==', firebaseUser.uid),
          orderBy('createdAt', 'desc'),
          limit(100)
        )
      ).catch(async () => {
        return getDocs(
          query(
            collection(db, 'wards', WARD_ID, 'auditLogs'),
            where('ownerUid', '==', firebaseUser.uid)
          )
        ).catch(() => null);
      });

      if (logsSnap) {
        const lList: AuditLogEntry[] = logsSnap.docs
          .map((d) => {
            const data = d.data() as Record<string, unknown>;
            return {
              id: d.id,
              timestamp: String(data.timestamp || ''),
              actorUsername: String(data.actorUsername || ''),
              actorName: String(data.actorName || ''),
              actorRole: String(data.actorRole || ''),
              action: String(data.action || ''),
              detail: String(data.detail || ''),
              status: data.status === 'denied' ? 'denied' : 'success',
            } as AuditLogEntry;
          })
          .sort((a, b) => b.timestamp.localeCompare(a.timestamp))
          .slice(0, 100);
        setAuditLogs(lList);
      }
    } finally {
      setLoadingCloudAccounts(false);
    }
  }, [firebaseUser, isOwner]);

  useEffect(() => {
    void loadOwnerCloudData();
  }, [loadOwnerCloudData]);

  const handleChangeOwnPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwMsg(null);
    if (newPw !== confirmNewPw) {
      setPwMsg({ type: 'err', text: 'Konfirmasi password baru tidak cocok.' });
      return;
    }
    const res = await changeOwnStaffPassword(currentPw, newPw);
    if (res.ok) {
      setPwMsg({ type: 'ok', text: 'Password berhasil diperbarui.' });
      setCurrentPw('');
      setNewPw('');
      setConfirmNewPw('');
    } else {
      setPwMsg({ type: 'err', text: res.error || 'Gagal memperbarui password.' });
    }
  };

  const handleCreateNurseStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) return;
    setCreateNurseError(null);

    const cleanName = nurseFullName.trim();
    const cleanUsername = nurseUsername.trim().toLowerCase();
    if (cleanName.length < 3 || cleanName.length > 80) {
      setCreateNurseError('Nama lengkap perawat minimal 3 karakter.');
      return;
    }
    if (!USERNAME_REGEX.test(cleanUsername)) {
      setCreateNurseError(
        'Username harus 3–32 karakter (huruf, angka, titik, garis bawah, atau hubung).'
      );
      return;
    }
    if (nursePassword.length < 8 || nursePassword.length > 128) {
      setCreateNurseError('Password awal minimal 8 karakter.');
      return;
    }
    if (staffAccounts.some((s) => s.username.toLowerCase() === cleanUsername)) {
      setCreateNurseError(`Username "${cleanUsername}" sudah digunakan.`);
      return;
    }

    setCreatingNurse(true);
    try {
      const { salt, hash } = await hashStaffPassword(nursePassword);
      const staffId = sanitizeFirestoreId(
        `stf-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
      );
      const staffPath = `wards/${WARD_ID}/staff/${staffId}`;

      let authUid: string | undefined;
      let multiDeviceNote: string | undefined;

      const authRes = await provisionNurseAuthAccount(cleanUsername, nursePassword);
      if (authRes.ok) {
        authUid = authRes.uid;
        setEmailPasswordEnabled(true);
        const userRef = doc(db, 'users', authUid);
        const existingUser = await getDoc(userRef);
        if (existingUser.exists()) {
          await updateDoc(userRef, {
            fullName: cleanName.slice(0, 80),
            username: cleanUsername,
            position: nursePosition,
            active: true,
            lastLoginAt: new Date().toISOString(),
            updatedAt: serverTimestamp(),
          });
        } else {
          await setDoc(userRef, {
            uid: authUid,
            email: authRes.email,
            fullName: cleanName.slice(0, 80),
            username: cleanUsername,
            role: 'nurse',
            position: nursePosition,
            active: true,
            createdBy: 'owner-staff',
            lastLoginAt: new Date().toISOString(),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
        await onSyncMembers(Array.from(new Set([firebaseUser.uid, ...memberUids, authUid])));
      } else if (authRes.code === 'auth/operation-not-allowed') {
        setEmailPasswordEnabled(false);
        multiDeviceNote =
          'Penyedia Email/Password di Firebase Console belum aktif. Aktifkan sekali di Firebase Console agar perawat dapat login dari perangkat mana pun tanpa email Owner.';
      }

      const staffPayload: Record<string, unknown> = {
        ownerUid: firebaseUser.uid,
        id: staffId,
        username: cleanUsername,
        fullName: cleanName,
        role: 'nurse',
        position: nursePosition,
        passwordSalt: salt,
        passwordHash: hash,
        active: true,
        createdBy: (user?.username || 'owner').slice(0, 80),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (authUid) {
        staffPayload.authUid = authUid;
      }

      try {
        await setDoc(doc(db, 'wards', WARD_ID, 'staff', staffId), staffPayload);
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, staffPath);
      }

      await recordAuditEvent(
        'CREATE_NURSE_ACCOUNT',
        `Membuat akun perawat: ${cleanName} (@${cleanUsername}, ${nursePosition})`
      );

      setCreatedCredential({
        fullName: cleanName,
        username: cleanUsername,
        position: nursePosition,
        password: nursePassword,
        multiDeviceNote,
      });
      setNurseFullName('');
      setNurseUsername('');
      setNursePassword('');
      await loadOwnerCloudData();
    } catch (err) {
      setCreateNurseError(err instanceof Error ? err.message : 'Gagal membuat akun perawat.');
    } finally {
      setCreatingNurse(false);
    }
  };

  const handleToggleStaffActive = async (target: StaffAccountRecord) => {
    const staffPath = `wards/${WARD_ID}/staff/${target.id}`;
    const nextActive = !target.active;
    try {
      await updateDoc(doc(db, 'wards', WARD_ID, 'staff', target.id), {
        active: nextActive,
        updatedAt: serverTimestamp(),
      });
      if (target.authUid) {
        await updateDoc(doc(db, 'users', target.authUid), {
          active: nextActive,
          updatedAt: serverTimestamp(),
        }).catch(() => undefined);
        const baseMembers = firebaseUser ? [firebaseUser.uid, ...memberUids] : memberUids;
        const nextMembers = nextActive
          ? Array.from(new Set([...baseMembers, target.authUid]))
          : Array.from(new Set(baseMembers)).filter((id) => id !== target.authUid);
        await onSyncMembers(nextMembers);
      }
      await recordAuditEvent(
        'UPDATE_NURSE_ACCOUNT',
        `${nextActive ? 'Mengaktifkan' : 'Menonaktifkan'} akun @${target.username}`
      );
      await loadOwnerCloudData();
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, staffPath);
    }
  };

  const handleChangeStaffPosition = async (
    target: StaffAccountRecord,
    nextPosition: 'Kepala Ruangan' | 'Kashift' | 'Perawat Pelaksana'
  ) => {
    const staffPath = `wards/${WARD_ID}/staff/${target.id}`;
    try {
      await updateDoc(doc(db, 'wards', WARD_ID, 'staff', target.id), {
        position: nextPosition,
        updatedAt: serverTimestamp(),
      });
      if (target.authUid) {
        await updateDoc(doc(db, 'users', target.authUid), {
          position: nextPosition,
          updatedAt: serverTimestamp(),
        }).catch(() => undefined);
      }
      await recordAuditEvent(
        'UPDATE_NURSE_ACCOUNT',
        `Mengubah jabatan @${target.username} menjadi ${nextPosition}`
      );
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, staffPath);
    }
  };

  const handleResetStaffPasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTarget || resetPasswordVal.length < 8 || !firebaseUser) return;
    const staffPath = `wards/${WARD_ID}/staff/${resetTarget.id}`;
    const { salt, hash } = await hashStaffPassword(resetPasswordVal);
    try {
      let linkedAuthUid = resetTarget.authUid;
      let syncNote = '';

      if (!linkedAuthUid && resetTarget.role === 'nurse') {
        const authRes = await provisionNurseAuthAccount(resetTarget.username, resetPasswordVal);
        if (authRes.ok) {
          linkedAuthUid = authRes.uid;
          setEmailPasswordEnabled(true);
          const userRef = doc(db, 'users', linkedAuthUid);
          const existingUser = await getDoc(userRef);
          if (existingUser.exists()) {
            await updateDoc(userRef, {
              fullName: resetTarget.fullName.slice(0, 80),
              username: resetTarget.username.toLowerCase(),
              position: resetTarget.position,
              active: resetTarget.active,
              lastLoginAt: new Date().toISOString(),
              updatedAt: serverTimestamp(),
            });
          } else {
            await setDoc(userRef, {
              uid: linkedAuthUid,
              email: authRes.email,
              fullName: resetTarget.fullName.slice(0, 80),
              username: resetTarget.username.toLowerCase(),
              role: 'nurse',
              position: resetTarget.position,
              active: resetTarget.active,
              createdBy: 'owner-staff',
              lastLoginAt: new Date().toISOString(),
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
          await onSyncMembers(Array.from(new Set([firebaseUser.uid, ...memberUids, linkedAuthUid])));
          syncNote = ' (akun aktif untuk login lintas perangkat tanpa email Owner!)';
        } else if (authRes.code === 'auth/operation-not-allowed') {
          setEmailPasswordEnabled(false);
          syncNote = ' (Email/Password di Firebase Console belum diaktifkan)';
        }
      }

      const staffPatch: Record<string, unknown> = {
        passwordSalt: salt,
        passwordHash: hash,
        updatedAt: serverTimestamp(),
      };
      if (linkedAuthUid && !resetTarget.authUid) {
        staffPatch.authUid = linkedAuthUid;
      }

      await updateDoc(doc(db, 'wards', WARD_ID, 'staff', resetTarget.id), staffPatch);
      await recordAuditEvent(
        'UPDATE_NURSE_ACCOUNT',
        `Reset password akun @${resetTarget.username}`
      );
      setResetNotice(
        `Password untuk @${resetTarget.username} (${resetTarget.fullName}) berhasil disimpan: ${resetPasswordVal}${syncNote}`
      );
      setResetTarget(null);
      setResetPasswordVal('');
      await loadOwnerCloudData();
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, staffPath);
    }
  };

  const handleDeleteStaff = async (target: StaffAccountRecord) => {
    const staffPath = `wards/${WARD_ID}/staff/${target.id}`;
    try {
      await deleteDoc(doc(db, 'wards', WARD_ID, 'staff', target.id));
      if (target.authUid) {
        await deleteDoc(doc(db, 'users', target.authUid)).catch(() => undefined);
        await onSyncMembers(memberUids.filter((id) => id !== target.authUid));
      }
      await recordAuditEvent(
        'DELETE_NURSE_ACCOUNT',
        `Menghapus akun perawat ${target.fullName} (@${target.username})`
      );
      setConfirmDeleteId(null);
      await loadOwnerCloudData();
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, staffPath);
    }
  };

  const handleSavePolicy = async () => {
    const res = await onUpdatePolicy(policyDraft);
    if (res.ok) {
      setPolicySaved(true);
      setTimeout(() => setPolicySaved(false), 2500);
      await loadOwnerCloudData();
    }
  };

  const handleCopyCredential = async () => {
    if (!createdCredential) return;
    const text = `Akun Handover Ruangan Sakura\nNama: ${createdCredential.fullName}\nJabatan: ${createdCredential.position}\nUsername: ${createdCredential.username}\nPassword: ${createdCredential.password}`;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const el = document.createElement('textarea');
      el.value = text;
      document.body.appendChild(el);
      el.select();
      document.execCommand('copy');
      document.body.removeChild(el);
    }
    setCopiedCred(true);
    setTimeout(() => setCopiedCred(false), 2500);
  };

  const handleMigrateLegacyServerData = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onImportLegacyJson) return;
    setLegacyMsg(null);
    setMigratingLegacy(true);
    try {
      const res = await fetch('/api/legacy/claim', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: legacyUser.trim(), password: legacyPass }),
      });
      const data = (await res.json()) as { error?: string; wardData?: unknown };
      if (!res.ok || !data.wardData) {
        setLegacyMsg(data.error || 'Kredensial lama tidak cocok.');
        return;
      }
      const importRes = await onImportLegacyJson(JSON.stringify(data.wardData));
      if (importRes.ok) {
        setLegacyMsg('Berhasil! Seluruh data lama dari server telah dipindahkan ke Cloud Firestore.');
        setLegacyStatus(null);
      } else {
        setLegacyMsg(importRes.error || 'Gagal mengimpor data lama.');
      }
    } catch {
      setLegacyMsg('Gagal terhubung ke server.');
    } finally {
      setMigratingLegacy(false);
    }
  };

  const filteredLogs = auditLogs.filter((log) => {
    const q = auditFilter.trim().toLowerCase();
    if (!q) return true;
    return `${log.actorName} ${log.actorUsername} ${log.action} ${log.detail}`
      .toLowerCase()
      .includes(q);
  });

  const hasStaffAccountForCurrentUser =
    user?.source === 'staff' ||
    user?.source === 'nurse-auth' ||
    staffAccounts.some((s) => s.username.toLowerCase() === (user?.username || '').toLowerCase());

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-1">
          <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-teal-700" />
            <span>
              {isOwner
                ? 'Pusat Keamanan, Kerahasiaan Pasien & Akun Perawat'
                : 'Keamanan Akun & Kerahasiaan Pasien'}
            </span>
          </h2>
          <p className="text-xs text-slate-500">
            {isOwner
              ? 'Kelola akun login perawat (cukup username & password), atur kebijakan kerahasiaan pasien, dan pantau log akses.'
              : 'Kelola password akun Anda dan tinjau kebijakan kerahasiaan Ruangan Sakura.'}
          </p>
        </div>

        <div className="px-3.5 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs shrink-0">
          <span className="font-bold text-slate-900 block">{user?.fullName}</span>
          <span className="text-slate-500 font-mono">
            @{user?.username} · {user?.position}
          </span>
        </div>
      </section>

      {isOwner && (
        <div className="rounded-2xl border border-teal-200 bg-teal-50/70 p-4 text-xs text-teal-950 space-y-1">
          <p className="font-bold text-teal-900">
            Penyimpanan Permanen Cloud Firestore Aktif
          </p>
          <p className="leading-relaxed text-teal-900">
            Seluruh akun ({staffAccounts.length} akun perawat) dan data 33 bed tersimpan permanen di Cloud Firestore. Perawat selain Owner cukup login menggunakan username &amp; password, dan keluar sesi tidak pernah menghapus data atau akun yang sudah ada.
          </p>
        </div>
      )}

      {isOwner && emailPasswordEnabled === false && (
        <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-xs text-amber-950 space-y-2">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <p className="font-bold text-amber-950">
              Aktivasi Login Perawat Tanpa Email Owner (1x Pengaturan Firebase)
            </p>
            <button
              type="button"
              onClick={() => void refreshProviderStatus()}
              disabled={checkingProvider}
              className="px-3 py-1.5 rounded-lg border border-amber-400 bg-white text-amber-900 font-semibold hover:bg-amber-100 cursor-pointer shrink-0"
            >
              {checkingProvider ? 'Memeriksa...' : 'Periksa Status Lagi'}
            </button>
          </div>
          <p className="leading-relaxed">
            Agar perawat yang sudah dibuatkan akun dapat masuk langsung dari HP/laptop mereka hanya dengan <strong>Username &amp; Password</strong> (tanpa login email Owner), aktifkan metode <strong>Email/Password</strong> di Firebase Console:
          </p>
          <p className="font-mono text-[11px] bg-white/80 border border-amber-200 rounded-lg px-3 py-2 break-all">
            https://console.firebase.google.com/project/{FIREBASE_PROJECT_ID}/authentication/providers → Sign-in method → Email/Password → Enable → Save
          </p>
          <p className="text-[11px] text-amber-900">
            Setelah diaktifkan, klik <strong>Periksa Status Lagi</strong> lalu klik <strong>Aktifkan PW</strong> pada akun perawat lama yang belum terhubung lintas perangkat.
          </p>
        </div>
      )}

      {/* Optional Legacy Server Data Recovery Banner */}
      {isOwner && legacyStatus?.hasLegacyWard && (
        <section className="rounded-2xl border border-amber-300 bg-amber-50 p-5 space-y-3">
          <div>
            <h3 className="text-sm font-bold text-amber-950">
              Ditemukan Data Server Lama ({legacyStatus.occupiedCount} Bed Terisi)
            </h3>
            <p className="text-xs text-amber-900 mt-0.5">
              Masukkan username &amp; password Owner lama Anda untuk memindahkan data lama ke Cloud Firestore tanpa kehilangan satu pun pasien.
            </p>
          </div>
          <form onSubmit={handleMigrateLegacyServerData} className="flex flex-col sm:flex-row gap-2.5">
            <input
              type="text"
              value={legacyUser}
              onChange={(e) => setLegacyUser(e.target.value)}
              placeholder="Username Owner lama..."
              required
              className="min-h-[40px] px-3 py-1.5 rounded-xl border border-amber-300 bg-white text-xs font-mono"
            />
            <input
              type="password"
              value={legacyPass}
              onChange={(e) => setLegacyPass(e.target.value)}
              placeholder="Password Owner lama..."
              required
              className="min-h-[40px] px-3 py-1.5 rounded-xl border border-amber-300 bg-white text-xs"
            />
            <button
              type="submit"
              disabled={migratingLegacy}
              className="min-h-[40px] px-4 py-1.5 rounded-xl bg-amber-800 text-white text-xs font-semibold hover:bg-amber-900 cursor-pointer"
            >
              {migratingLegacy ? 'Memindahkan...' : 'Pulihkan ke Cloud Firestore'}
            </button>
          </form>
          {legacyMsg && <p className="text-xs font-semibold text-amber-950">{legacyMsg}</p>}
        </section>
      )}

      {/* Owner Section: Workstation Staff Accounts (Username + Password) */}
      {isOwner && (
        <section className="rounded-2xl border border-slate-200 bg-white p-5 space-y-5">
          <div className="border-b border-slate-100 pb-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div>
              <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <UserPlus className="w-4 h-4 text-teal-700" />
                <span>Akun Perawat Ruangan (Login Username &amp; Password)</span>
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Perawat selain Owner cukup login memakai username &amp; password di bawah ini tanpa memasukkan email Owner.
              </p>
            </div>
            <span className="text-xs font-mono font-semibold text-teal-800 tabular-nums">
              {staffAccounts.filter((n) => n.active).length} Aktif / {staffAccounts.length} Total
            </span>
          </div>

          <form
            onSubmit={handleCreateNurseStaff}
            className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-3"
          >
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Nama Lengkap Perawat
              </label>
              <input
                type="text"
                value={nurseFullName}
                onChange={(e) => setNurseFullName(e.target.value)}
                required
                minLength={3}
                placeholder="Ns. Ratna Sari, S.Kep"
                className="w-full min-h-[42px] px-3 py-1.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:border-teal-700"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Username Login
              </label>
              <input
                type="text"
                value={nurseUsername}
                onChange={(e) => setNurseUsername(e.target.value)}
                required
                minLength={3}
                placeholder="ratna.sakura"
                className="w-full min-h-[42px] px-3 py-1.5 rounded-xl border border-slate-300 text-sm font-mono focus:outline-none focus:border-teal-700"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Jabatan Perawat
              </label>
              <select
                value={nursePosition}
                onChange={(e) =>
                  setNursePosition(
                    e.target.value as 'Kepala Ruangan' | 'Kashift' | 'Perawat Pelaksana'
                  )
                }
                className="w-full min-h-[42px] px-3 py-1.5 rounded-xl border border-slate-300 bg-white text-sm focus:outline-none focus:border-teal-700"
              >
                <option value="Perawat Pelaksana">Perawat Pelaksana</option>
                <option value="Kashift">Kashift</option>
                <option value="Kepala Ruangan">Kepala Ruangan</option>
              </select>
            </div>

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-xs font-semibold text-slate-700">
                  Password Awal (Min. 8)
                </label>
                <button
                  type="button"
                  onClick={() => setNursePassword(generateSecurePassword(10))}
                  className="text-[11px] font-semibold text-teal-700 hover:underline cursor-pointer"
                >
                  Buat Acak
                </button>
              </div>
              <div className="relative">
                <input
                  type={showNursePw ? 'text' : 'password'}
                  value={nursePassword}
                  onChange={(e) => setNursePassword(e.target.value)}
                  required
                  minLength={8}
                  placeholder="Min. 8 karakter"
                  className="w-full min-h-[42px] pl-3 pr-9 py-1.5 rounded-xl border border-slate-300 text-sm font-mono focus:outline-none focus:border-teal-700"
                />
                <button
                  type="button"
                  onClick={() => setShowNursePw((v) => !v)}
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  {showNursePw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <div className="flex items-end">
              <button
                type="submit"
                disabled={creatingNurse}
                className="w-full min-h-[42px] px-4 py-2 rounded-xl bg-teal-700 text-white text-xs font-semibold hover:bg-teal-800 disabled:opacity-60 flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <UserPlus className="w-4 h-4" />
                <span>{creatingNurse ? 'Menyimpan...' : 'Buat Akun Perawat'}</span>
              </button>
            </div>
          </form>

          {createNurseError && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs font-medium text-red-700">
              {createNurseError}
            </div>
          )}

          {createdCredential && (
            <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="text-xs text-emerald-950 space-y-1">
                <p className="font-bold">
                  Akun perawat berhasil disimpan permanen di cloud! Berikan kredensial ini:
                </p>
                <p className="font-mono">
                  Nama: <strong>{createdCredential.fullName}</strong> ({createdCredential.position}) · Username:{' '}
                  <strong>{createdCredential.username}</strong> · Password:{' '}
                  <strong>{createdCredential.password}</strong>
                </p>
                {createdCredential.multiDeviceNote && (
                  <p className="text-[11px] text-amber-800">{createdCredential.multiDeviceNote}</p>
                )}
              </div>
              <button
                type="button"
                onClick={handleCopyCredential}
                className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-emerald-700 text-white text-xs font-semibold hover:bg-emerald-800 flex items-center gap-1.5 shrink-0 cursor-pointer"
              >
                {copiedCred ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                <span>{copiedCred ? 'Tersalin!' : 'Salin Kredensial'}</span>
              </button>
            </div>
          )}

          {resetNotice && (
            <div className="p-3.5 rounded-xl bg-teal-50 border border-teal-200 flex items-center justify-between gap-2 text-xs text-teal-900">
              <span className="font-mono">{resetNotice}</span>
              <button
                type="button"
                onClick={() => setResetNotice(null)}
                className="text-xs font-semibold underline cursor-pointer"
              >
                Tutup
              </button>
            </div>
          )}

          {resetTarget && (
            <form
              onSubmit={handleResetStaffPasswordSubmit}
              className="p-4 rounded-xl bg-slate-50 border border-slate-200 flex flex-col sm:flex-row sm:items-end gap-3"
            >
              <div className="flex-1">
                <label className="block text-xs font-semibold text-slate-800 mb-1">
                  Password Baru untuk {resetTarget.fullName} (@{resetTarget.username})
                </label>
                <input
                  type="text"
                  value={resetPasswordVal}
                  onChange={(e) => setResetPasswordVal(e.target.value)}
                  required
                  minLength={8}
                  placeholder="Minimal 8 karakter..."
                  className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-300 bg-white text-xs font-mono focus:outline-none focus:border-teal-700"
                />
              </div>
              <button
                type="button"
                onClick={() => setResetPasswordVal(generateSecurePassword(10))}
                className="min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700 cursor-pointer"
              >
                Buat Acak
              </button>
              <button
                type="submit"
                className="min-h-[40px] px-4 py-1.5 rounded-xl bg-slate-900 text-white text-xs font-semibold cursor-pointer"
              >
                Simpan Password Baru
              </button>
              <button
                type="button"
                onClick={() => {
                  setResetTarget(null);
                  setResetPasswordVal('');
                }}
                className="min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-300 bg-white text-xs text-slate-600 cursor-pointer"
              >
                Batal
              </button>
            </form>
          )}

          <div className="overflow-x-auto rounded-xl border border-slate-200">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                <tr>
                  <th className="py-2.5 px-3.5 font-semibold">Nama &amp; Username</th>
                  <th className="py-2.5 px-3.5 font-semibold">Jabatan</th>
                  <th className="py-2.5 px-3.5 font-semibold">Status</th>
                  <th className="py-2.5 px-3.5 font-semibold">Login Terakhir</th>
                  <th className="py-2.5 px-3.5 font-semibold text-right">Aksi Owner</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {staffAccounts.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-6 text-center text-slate-400">
                      Belum ada akun perawat perangkat ruang. Tambahkan lewat formulir di atas bila perawat login bergantian di satu komputer ruangan.
                    </td>
                  </tr>
                ) : (
                  staffAccounts.map((acc) => (
                    <tr key={acc.id} className="hover:bg-slate-50/60">
                      <td className="py-2.5 px-3.5">
                        <span className="font-bold text-slate-900 block">{acc.fullName}</span>
                        <span className="font-mono text-[11px] text-slate-500">
                          @{acc.username}
                        </span>
                      </td>
                      <td className="py-2.5 px-3.5">
                        {acc.role === 'owner' ? (
                          <span className="font-semibold text-teal-800">{acc.position}</span>
                        ) : (
                          <select
                            aria-label={`Jabatan ${acc.fullName}`}
                            value={acc.position}
                            onChange={(e) =>
                              void handleChangeStaffPosition(
                                acc,
                                e.target.value as
                                  | 'Kepala Ruangan'
                                  | 'Kashift'
                                  | 'Perawat Pelaksana'
                              )
                            }
                            className="px-2 py-1 rounded-lg border border-slate-200 bg-white text-xs font-semibold focus:outline-none focus:border-teal-700 cursor-pointer"
                          >
                            <option value="Perawat Pelaksana">Perawat Pelaksana</option>
                            <option value="Kashift">Kashift</option>
                            <option value="Kepala Ruangan">Kepala Ruangan</option>
                          </select>
                        )}
                      </td>
                      <td className="py-2.5 px-3.5">
                        {acc.active ? (
                          <div className="space-y-0.5">
                            <span className="text-emerald-700 font-semibold block">Aktif</span>
                            {acc.authUid ? (
                              <span className="text-[10px] text-teal-700 font-medium block">
                                Lintas Perangkat Siap
                              </span>
                            ) : (
                              <span className="text-[10px] text-amber-700 font-medium block">
                                Perlu Aktivasi Lintas Perangkat
                              </span>
                            )}
                          </div>
                        ) : (
                          <span className="text-red-700 font-semibold">Nonaktif</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3.5 font-mono text-[11px] text-slate-500 tabular-nums">
                        {acc.lastLoginAt
                          ? `${formatDateId(acc.lastLoginAt.slice(0, 10))} · ${formatTimeId(acc.lastLoginAt)}`
                          : 'Belum pernah'}
                      </td>
                      <td className="py-2.5 px-3.5 text-right whitespace-nowrap">
                        {confirmDeleteId === acc.id ? (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => void handleDeleteStaff(acc)}
                              className="px-2.5 py-1 rounded-lg bg-red-700 text-white text-[11px] font-semibold cursor-pointer"
                            >
                              Ya, Hapus
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="px-2.5 py-1 rounded-lg border border-slate-300 text-[11px] text-slate-700 cursor-pointer"
                            >
                              Batal
                            </button>
                          </div>
                        ) : (
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setResetTarget(acc);
                                setResetPasswordVal(generateSecurePassword(10));
                                setResetNotice(null);
                              }}
                              className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-[11px] font-semibold text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1 cursor-pointer"
                            >
                              <KeyRound className="w-3 h-3" />
                              <span>{acc.authUid ? 'Reset PW' : 'Aktifkan PW'}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleToggleStaffActive(acc)}
                              className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer ${
                                acc.active
                                  ? 'border-amber-300 text-amber-800 bg-amber-50/60 hover:bg-amber-100'
                                  : 'border-emerald-300 text-emerald-800 bg-emerald-50/60 hover:bg-emerald-100'
                              }`}
                            >
                              {acc.active ? (
                                <>
                                  <UserX className="w-3 h-3" />
                                  <span>Nonaktifkan</span>
                                </>
                              ) : (
                                <>
                                  <UserCheck className="w-3 h-3" />
                                  <span>Aktifkan</span>
                                </>
                              )}
                            </button>
                            {acc.role !== 'owner' && (
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(acc.id)}
                                aria-label={`Hapus akun ${acc.fullName}`}
                                className="p-1.5 text-slate-400 hover:text-red-600 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Security Policy & Change Password Grid */}
      <div className={`grid grid-cols-1 ${isOwner ? 'lg:grid-cols-2' : ''} gap-5`}>
        {isOwner && (
          <section className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4">
            <div className="border-b border-slate-100 pb-3">
              <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <Lock className="w-4 h-4 text-teal-700" />
                <span>Kebijakan Kerahasiaan Pasien (Owner)</span>
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Atur perlindungan layar ruang jaga dan batasan unduhan data medis pasien.
              </p>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Kunci Layar Otomatis Saat Tidak Ada Aktivitas
                </label>
                <select
                  value={policyDraft.autoLockMinutes}
                  onChange={(e) =>
                    setPolicyDraft({ ...policyDraft, autoLockMinutes: Number(e.target.value) })
                  }
                  className="w-full min-h-[42px] px-3 py-1.5 rounded-xl border border-slate-300 bg-white text-sm focus:outline-none focus:border-teal-700"
                >
                  <option value={5}>Otomatis kunci setelah 5 menit</option>
                  <option value={10}>Otomatis kunci setelah 10 menit</option>
                  <option value={15}>Otomatis kunci setelah 15 menit (Disarankan)</option>
                  <option value={30}>Otomatis kunci setelah 30 menit</option>
                  <option value={60}>Otomatis kunci setelah 60 menit</option>
                  <option value={0}>Nonaktifkan kunci otomatis</option>
                </select>
              </div>

              <label className="flex items-start gap-3 p-3 rounded-xl border border-slate-200 bg-slate-50/50 cursor-pointer">
                <input
                  type="checkbox"
                  checked={policyDraft.defaultPrivacyMask}
                  onChange={(e) =>
                    setPolicyDraft({ ...policyDraft, defaultPrivacyMask: e.target.checked })
                  }
                  className="w-4 h-4 mt-0.5 accent-teal-700"
                />
                <div>
                  <span className="font-semibold text-slate-900 block">
                    Samarkan Nama &amp; No. RM Pasien secara Default
                  </span>
                  <span className="text-slate-500">
                    Nama pasien tampil tersamar (misal Tn. A*** S***) di papan bed untuk mencegah intipan pihak luar.
                  </span>
                </div>
              </label>

              <label className="flex items-start gap-3 p-3 rounded-xl border border-slate-200 bg-slate-50/50 cursor-pointer">
                <input
                  type="checkbox"
                  checked={policyDraft.allowNurseExport}
                  onChange={(e) =>
                    setPolicyDraft({ ...policyDraft, allowNurseExport: e.target.checked })
                  }
                  className="w-4 h-4 mt-0.5 accent-teal-700"
                />
                <div>
                  <span className="font-semibold text-slate-900 block">
                    Izinkan Perawat Unduh Excel (.xlsx), PDF (.pdf) &amp; Salin WhatsApp
                  </span>
                  <span className="text-slate-500">
                    Jika dimatikan, hanya akun Owner yang dapat mengekspor atau menyalin rekap pasien.
                  </span>
                </div>
              </label>

              <label className="flex items-start gap-3 p-3 rounded-xl border border-slate-200 bg-slate-50/50 cursor-pointer">
                <input
                  type="checkbox"
                  checked={policyDraft.allowNurseJsonBackup}
                  onChange={(e) =>
                    setPolicyDraft({ ...policyDraft, allowNurseJsonBackup: e.target.checked })
                  }
                  className="w-4 h-4 mt-0.5 accent-teal-700"
                />
                <div>
                  <span className="font-semibold text-slate-900 block">
                    Izinkan Perawat Unduh / Impor File Backup Mentah (.json)
                  </span>
                  <span className="text-slate-500">
                    Disarankan tetap mati agar database lengkap pasien hanya bisa dibackup oleh Owner.
                  </span>
                </div>
              </label>
            </div>

            <div className="flex items-center justify-between pt-1">
              <span className="text-xs font-semibold text-emerald-700">
                {policySaved ? 'Kebijakan keamanan tersimpan!' : ''}
              </span>
              <button
                type="button"
                onClick={() => void handleSavePolicy()}
                className="min-h-[42px] px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-semibold hover:bg-teal-800 cursor-pointer"
              >
                Simpan Kebijakan Keamanan
              </button>
            </div>
          </section>
        )}

        {/* Change Own Staff Password */}
        {hasStaffAccountForCurrentUser && (
          <section className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4">
            <div className="border-b border-slate-100 pb-3">
              <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-teal-700" />
                <span>Ganti Password Akun Saya</span>
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Perbarui password perangkat ruang jaga Anda demi keamanan akses pribadi.
              </p>
            </div>

            <form onSubmit={handleChangeOwnPassword} className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Password Saat Ini
                </label>
                <input
                  type="password"
                  value={currentPw}
                  onChange={(e) => setCurrentPw(e.target.value)}
                  required
                  className="w-full min-h-[42px] px-3 py-1.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:border-teal-700"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Password Baru (Minimal 8 Karakter)
                </label>
                <input
                  type="password"
                  value={newPw}
                  onChange={(e) => setNewPw(e.target.value)}
                  required
                  minLength={8}
                  className="w-full min-h-[42px] px-3 py-1.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:border-teal-700"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Ulangi Password Baru
                </label>
                <input
                  type="password"
                  value={confirmNewPw}
                  onChange={(e) => setConfirmNewPw(e.target.value)}
                  required
                  minLength={8}
                  className="w-full min-h-[42px] px-3 py-1.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:border-teal-700"
                />
              </div>

              {pwMsg && (
                <div
                  className={`p-3 rounded-xl text-xs font-medium border ${
                    pwMsg.type === 'ok'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-red-50 border-red-200 text-red-700'
                  }`}
                >
                  {pwMsg.text}
                </div>
              )}

              <button
                type="submit"
                className="min-h-[42px] px-4 py-2 rounded-xl bg-teal-700 text-white text-xs font-semibold hover:bg-teal-800 cursor-pointer"
              >
                Perbarui Password
              </button>
            </form>
          </section>
        )}
      </div>

      {/* Owner Section: Security & Access Audit Log */}
      {isOwner && (
        <section className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-3">
            <div>
              <h3 className="text-base font-bold text-slate-900 flex items-center gap-2">
                <History className="w-4 h-4 text-teal-700" />
                <span>Log Audit Akses &amp; Aktivitas Keamanan</span>
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Mencatat setiap akses login, perubahan data pasien, KRS, ekspor laporan, dan pengelolaan akun.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="search"
                value={auditFilter}
                onChange={(e) => setAuditFilter(e.target.value)}
                placeholder="Cari nama/aktivitas..."
                className="min-h-[38px] px-3 py-1.5 rounded-xl border border-slate-300 text-xs focus:outline-none focus:border-teal-700"
              />
              <button
                type="button"
                onClick={() => void loadOwnerCloudData()}
                className="min-h-[38px] px-3 py-1.5 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Segarkan</span>
              </button>
            </div>
          </div>

          <div className="overflow-x-auto max-h-96 overflow-y-auto rounded-xl border border-slate-200">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 sticky top-0">
                <tr>
                  <th className="py-2.5 px-3 font-semibold">Waktu</th>
                  <th className="py-2.5 px-3 font-semibold">Pengguna</th>
                  <th className="py-2.5 px-3 font-semibold">Aktivitas</th>
                  <th className="py-2.5 px-3 font-semibold">Rincian</th>
                  <th className="py-2.5 px-3 font-semibold">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredLogs.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-6 text-center text-slate-400">
                      Belum ada catatan audit yang cocok.
                    </td>
                  </tr>
                ) : (
                  filteredLogs.slice(0, 100).map((log) => (
                    <tr key={log.id} className="hover:bg-slate-50/60">
                      <td className="py-2 px-3 font-mono text-[11px] text-slate-500 whitespace-nowrap tabular-nums">
                        {formatDateId(log.timestamp.slice(0, 10))} {formatTimeId(log.timestamp)}
                      </td>
                      <td className="py-2 px-3 whitespace-nowrap">
                        <span className="font-semibold text-slate-900 block">
                          {log.actorName}
                        </span>
                        <span className="text-[11px] text-slate-500 font-mono">
                          @{log.actorUsername} · {log.actorRole}
                        </span>
                      </td>
                      <td className="py-2 px-3 font-mono text-[11px] font-semibold text-slate-800 whitespace-nowrap">
                        {log.action}
                      </td>
                      <td className="py-2 px-3 text-slate-700 max-w-md">{log.detail}</td>
                      <td className="py-2 px-3 whitespace-nowrap">
                        {log.status === 'success' ? (
                          <span className="text-emerald-700 font-semibold">Berhasil</span>
                        ) : (
                          <span className="text-red-700 font-semibold">Ditolak</span>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
};
