import { useCallback, useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  db,
  handleFirestoreError,
  OperationType,
  sanitizeFirestoreId,
  stripUndefinedDeep,
  WARD_ID,
} from '../lib/firebase';
import { SecurityPolicy, UserProfile } from '../types/auth';
import {
  BedRecord,
  ConsultantEntry,
  DoctorRoleType,
  HandoverArchiveEntry,
  MasterDoctor,
  MasterDoctorStatus,
  PatientData,
  PatientMovementEntry,
  ShiftSession,
  ShiftType,
} from '../types/handover';
import { calculateHospitalDays, computeDailyCensus } from '../utils/ews';
import {
  DEFAULT_MASTER_DOCTORS,
  getNextDoctorCode,
  normalizeDoctorIdentityKey,
} from '../utils/masterDoctors';
import {
  createBlankWard33,
  createEmptyBed,
  createInitialShiftSession,
  getRoomAndTeamForBed,
} from '../utils/wardStructure';

const LEGACY_KEYS = [
  'sakura_ward_handover_v3',
  'sakura_ward_handover_v2',
  'sakura_ward_handover_v1',
];

const DEFAULT_POLICY: SecurityPolicy = {
  autoLockMinutes: 15,
  defaultPrivacyMask: false,
  allowNurseExport: true,
  allowNurseJsonBackup: false,
};

interface WardState {
  ownerUid: string;
  memberUids: string[];
  beds: BedRecord[];
  session: ShiftSession;
  history: HandoverArchiveEntry[];
  movements: PatientMovementEntry[];
  masterDoctors: MasterDoctor[];
  securityPolicy: SecurityPolicy;
}

function toIsoStringMaybe(val: unknown): string | undefined {
  if (typeof val === 'string') return val;
  if (val && typeof val === 'object' && 'toDate' in val && typeof (val as { toDate: () => Date }).toDate === 'function') {
    try {
      return (val as { toDate: () => Date }).toDate().toISOString();
    } catch {
      return undefined;
    }
  }
  return undefined;
}

function normalizeMasterDoctors(rawDocs: unknown[]): MasterDoctor[] {
  const list: MasterDoctor[] = [];
  for (const raw of rawDocs) {
    if (!raw || typeof raw !== 'object') continue;
    const obj = raw as Record<string, unknown>;
    const id = String(obj.id || '').trim();
    const doctorCode = String(obj.doctorCode || '').trim();
    const fullName = String(obj.fullName || '').trim();
    const specialty = String(obj.specialty || '').trim();
    if (!id || !doctorCode || !fullName) continue;
    const status: MasterDoctorStatus = obj.status === 'Tidak Aktif' ? 'Tidak Aktif' : 'Aktif';
    list.push({
      id,
      doctorCode,
      fullName,
      specialty: specialty || 'Dokter / Tenaga Medis',
      status,
      updatedBy: typeof obj.updatedBy === 'string' ? obj.updatedBy : undefined,
      updatedAt: toIsoStringMaybe(obj.updatedAt),
    });
  }
  return list.sort((a, b) => a.doctorCode.localeCompare(b.doctorCode, 'id', { numeric: true }));
}

function bedDocId(bedNumber: number): string {
  return `bed-${String(bedNumber).padStart(2, '0')}`;
}

function getNextShift(current: ShiftType): { nextShift: ShiftType; nextDateOffset: number } {
  if (current === 'Pagi') return { nextShift: 'Sore', nextDateOffset: 0 };
  if (current === 'Sore') return { nextShift: 'Malam', nextDateOffset: 0 };
  return { nextShift: 'Pagi', nextDateOffset: 1 };
}

function normalizeConsultants(raw: unknown): ConsultantEntry[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item): ConsultantEntry | null => {
      if (typeof item === 'string') {
        const clean = item.trim();
        return clean ? { name: clean, type: 'Konsulan', visited: false } : null;
      }
      if (item && typeof item === 'object' && 'name' in item) {
        const obj = item as Partial<ConsultantEntry>;
        const clean = String(obj.name || '').trim();
        if (!clean) return null;
        return stripUndefinedDeep({
          name: clean,
          type: obj.type === 'Rawat Bersama' ? 'Rawat Bersama' : 'Konsulan',
          visited: Boolean(obj.visited),
          visitedAt: obj.visitedAt,
        });
      }
      return null;
    })
    .filter((x): x is ConsultantEntry => x !== null);
}

function normalizeBeds(rawBeds: BedRecord[]): BedRecord[] {
  const byNumber = new Map<number, BedRecord>();
  for (const bed of rawBeds) {
    if (bed && typeof bed.bedNumber === 'number') {
      byNumber.set(bed.bedNumber, bed);
    }
  }

  return Array.from({ length: 33 }, (_, i) => {
    const bedNumber = i + 1;
    const raw = byNumber.get(bedNumber);
    const meta = getRoomAndTeamForBed(bedNumber);
    if (!raw) return createEmptyBed(bedNumber);

    const cleanHandover = {
      verified: Boolean(raw.handover?.verified),
      verifiedBy: String(raw.handover?.verifiedBy || '').slice(0, 80),
      verifiedAt: String(raw.handover?.verifiedAt || '').slice(0, 64),
      shiftVerified:
        raw.handover?.shiftVerified === 'Sore' || raw.handover?.shiftVerified === 'Malam'
          ? raw.handover.shiftVerified
          : ('Pagi' as ShiftType),
      receiverNote: String(raw.handover?.receiverNote || '').slice(0, 1000),
    };

    return stripUndefinedDeep({
      bedNumber,
      bedCode: meta.bedCode,
      roomLabel: meta.roomLabel,
      roomType: meta.roomType,
      roomBedSlot: meta.roomBedSlot,
      team: meta.team,
      occupied: Boolean(raw.occupied && raw.patient),
      patient:
        raw.occupied && raw.patient
          ? {
              ...raw.patient,
              admittedDate:
                raw.patient.admittedDate || new Date().toLocaleDateString('en-CA'),
              dpjpVisited: Boolean(raw.patient.dpjpVisited),
              consultants: normalizeConsultants(raw.patient.consultants),
              sbar: {
                ...raw.patient.sbar,
                therapy:
                  typeof raw.patient.sbar?.therapy === 'string' ? raw.patient.sbar.therapy : '',
                pendingTasks: Array.isArray(raw.patient.sbar?.pendingTasks)
                  ? raw.patient.sbar.pendingTasks
                  : [],
                completedTasks: Array.isArray(raw.patient.sbar?.completedTasks)
                  ? raw.patient.sbar.completedTasks
                  : [],
              },
            }
          : null,
      handover: cleanHandover,
      lastModifiedAt: String(raw.lastModifiedAt || '').slice(0, 64),
      lastModifiedBy: String(raw.lastModifiedBy || '').slice(0, 80),
    });
  });
}

function normalizeSession(raw: unknown): ShiftSession {
  const defaults = createInitialShiftSession();
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Partial<ShiftSession> & {
    outgoingNurse?: string;
    incomingNurse?: string;
    teamLeader?: string;
  };
  return {
    date: String(obj.date || defaults.date).slice(0, 20),
    shift:
      obj.shift === 'Pagi' || obj.shift === 'Sore' || obj.shift === 'Malam'
        ? obj.shift
        : defaults.shift,
    kashift: String(obj.kashift ?? obj.teamLeader ?? '').slice(0, 80),
    perawatPelaksana1: String(obj.perawatPelaksana1 ?? obj.outgoingNurse ?? '').slice(0, 80),
    perawatPelaksana2: String(obj.perawatPelaksana2 ?? obj.incomingNurse ?? '').slice(0, 80),
    nextKashift: String(obj.nextKashift ?? '').slice(0, 80),
    nextPerawatPelaksana1: String(obj.nextPerawatPelaksana1 ?? '').slice(0, 80),
    nextPerawatPelaksana2: String(obj.nextPerawatPelaksana2 ?? '').slice(0, 80),
    startedAt: String(obj.startedAt || defaults.startedAt).slice(0, 64),
    generalWardNote: String(obj.generalWardNote || '').slice(0, 2000),
  };
}

function normalizePolicy(raw: unknown): SecurityPolicy {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Partial<SecurityPolicy>;
  const allowed = [0, 5, 10, 15, 30, 60];
  const autoLockMinutes = allowed.includes(Number(obj.autoLockMinutes))
    ? Number(obj.autoLockMinutes)
    : DEFAULT_POLICY.autoLockMinutes;
  return {
    autoLockMinutes,
    defaultPrivacyMask:
      typeof obj.defaultPrivacyMask === 'boolean'
        ? obj.defaultPrivacyMask
        : DEFAULT_POLICY.defaultPrivacyMask,
    allowNurseExport:
      typeof obj.allowNurseExport === 'boolean'
        ? obj.allowNurseExport
        : DEFAULT_POLICY.allowNurseExport,
    allowNurseJsonBackup:
      typeof obj.allowNurseJsonBackup === 'boolean'
        ? obj.allowNurseJsonBackup
        : DEFAULT_POLICY.allowNurseJsonBackup,
  };
}

function readLegacyLocalData(): {
  beds: BedRecord[];
  session: ShiftSession;
  history: HandoverArchiveEntry[];
  movements: PatientMovementEntry[];
  found: boolean;
} {
  try {
    for (const key of LEGACY_KEYS) {
      const raw = localStorage.getItem(key);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<WardState>;
        if (Array.isArray(parsed.beds) && parsed.beds.length === 33 && parsed.session) {
          return {
            beds: normalizeBeds(parsed.beds),
            session: normalizeSession(parsed.session),
            history: Array.isArray(parsed.history) ? parsed.history : [],
            movements: Array.isArray(parsed.movements) ? parsed.movements : [],
            found: true,
          };
        }
      }
    }
  } catch {
    // Ignore storage errors
  }

  return {
    beds: createBlankWard33(),
    session: createInitialShiftSession(),
    history: [],
    movements: [],
    found: false,
  };
}

function clearLegacyLocalData(): void {
  try {
    for (const key of LEGACY_KEYS) {
      localStorage.removeItem(key);
    }
  } catch {
    // Ignore
  }
}

interface UseWardStoreParams {
  firebaseUser: User | null;
  user: UserProfile | null;
  cloudUser: UserProfile | null;
  recordAuditEvent: (action: string, detail: string, status?: 'success' | 'denied') => Promise<void>;
}

export function useWardStore({
  firebaseUser,
  user,
  cloudUser,
  recordAuditEvent,
}: UseWardStoreParams) {
  const [state, setState] = useState<WardState>(() => ({
    ownerUid: '',
    memberUids: [],
    beds: createBlankWard33(),
    session: createInitialShiftSession(),
    history: [],
    movements: [],
    masterDoctors: DEFAULT_MASTER_DOCTORS,
    securityPolicy: DEFAULT_POLICY,
  }));
  const [loadingWard, setLoadingWard] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);
  const [bedsMemberSample, setBedsMemberSample] = useState<string[] | null>(null);
  const stateRef = useRef<WardState>(state);
  stateRef.current = state;
  const lastAutoSyncedKeyRef = useRef<string>('');
  const masterDoctorsSeedAttemptedRef = useRef<boolean>(false);

  const isSessionActive = Boolean(firebaseUser && user && cloudUser?.active);
  const actorName =
    user?.fullName || state.session.perawatPelaksana1 || state.session.kashift || 'Perawat Jaga';

  const ensureWardBootstrapped = useCallback(async (): Promise<boolean> => {
    if (!firebaseUser || !cloudUser?.active) return false;

    const wardRef = doc(db, 'wards', WARD_ID);
    const wardPath = `wards/${WARD_ID}`;
    let wardSnap;
    try {
      wardSnap = await getDoc(wardRef);
    } catch (error) {
      handleFirestoreError(error, OperationType.GET, wardPath);
    }

    if (wardSnap.exists()) {
      const data = wardSnap.data() as Record<string, unknown>;
      const memberUids = Array.isArray(data.memberUids)
        ? (data.memberUids as string[])
        : [];
      if (!memberUids.includes(firebaseUser.uid) && memberUids.length < 50) {
        try {
          await updateDoc(wardRef, {
            memberUids: [...memberUids, firebaseUser.uid],
            updatedAt: serverTimestamp(),
          });
        } catch (error) {
          handleFirestoreError(error, OperationType.UPDATE, wardPath);
        }
      }
      clearLegacyLocalData();
      return true;
    }

    if (cloudUser.role !== 'owner') {
      setSyncError('Ruangan Sakura belum diinisialisasi oleh Owner ruangan.');
      return false;
    }

    const legacy = readLegacyLocalData();
    const ownerUid = firebaseUser.uid;
    const memberUids = [ownerUid];

    try {
      await setDoc(wardRef, {
        ownerUid,
        name: 'Ruangan Sakura',
        memberUids,
        session: normalizeSession(legacy.session),
        securityPolicy: DEFAULT_POLICY,
        updatedBy: cloudUser.fullName.slice(0, 80),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, wardPath);
    }

    const batch = writeBatch(db);
    for (const bed of legacy.beds) {
      const cleanBed = normalizeBeds([bed]).find((b) => b.bedNumber === bed.bedNumber) || bed;
      const bRef = doc(db, 'wards', WARD_ID, 'beds', bedDocId(bed.bedNumber));
      batch.set(bRef, {
        ownerUid,
        memberUids,
        ...stripUndefinedDeep(cleanBed),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    for (const mov of legacy.movements.slice(0, 200)) {
      const movId = sanitizeFirestoreId(mov.id || `mov-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);
      const mRef = doc(db, 'wards', WARD_ID, 'movements', movId);
      batch.set(mRef, {
        ownerUid,
        memberUids,
        ...stripUndefinedDeep({ ...mov, id: movId }),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    for (const hist of legacy.history.slice(0, 30)) {
      const histId = sanitizeFirestoreId(hist.id || `shift-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`);
      const hRef = doc(db, 'wards', WARD_ID, 'history', histId);
      batch.set(hRef, {
        ownerUid,
        memberUids,
        ...stripUndefinedDeep({ ...hist, id: histId }),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    try {
      await batch.commit();
      clearLegacyLocalData();
      await recordAuditEvent(
        'WARD_INITIALIZED',
        legacy.found
          ? 'Memigrasikan data 33 bed lokal ke Cloud Firestore'
          : 'Inisialisasi awal 33 bed Ruangan Sakura di Cloud Firestore'
      );
      return true;
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `wards/${WARD_ID}/beds`);
    }
  }, [cloudUser, firebaseUser, recordAuditEvent]);

  const ensureMasterDoctorsSeeded = useCallback(
    async (explicitOwnerUid?: string, explicitMemberUids?: string[]): Promise<boolean> => {
      if (!firebaseUser || cloudUser?.role !== 'owner') return false;
      let ownerUid = explicitOwnerUid || stateRef.current.ownerUid || '';
      let baseMembers =
        explicitMemberUids && explicitMemberUids.length > 0
          ? explicitMemberUids
          : stateRef.current.memberUids;

      if (!ownerUid || baseMembers.length === 0) {
        try {
          const wardSnap = await getDoc(doc(db, 'wards', WARD_ID));
          if (wardSnap.exists()) {
            const wData = wardSnap.data() as Record<string, unknown>;
            if (!ownerUid && typeof wData.ownerUid === 'string') {
              ownerUid = wData.ownerUid;
            }
            if (baseMembers.length === 0 && Array.isArray(wData.memberUids)) {
              baseMembers = wData.memberUids as string[];
            }
          }
        } catch {
          // Fallback below
        }
      }

      if (!ownerUid) ownerUid = firebaseUser.uid;
      const memberUids = Array.from(new Set([ownerUid, ...baseMembers])).slice(0, 50);

      const doctorsPath = `wards/${WARD_ID}/masterDokter`;
      try {
        const existingSnap = await getDocs(
          query(collection(db, 'wards', WARD_ID, 'masterDokter'), where('ownerUid', '==', ownerUid))
        );
        if (!existingSnap.empty) {
          return true;
        }

        const batch = writeBatch(db);
        const safeActor = (cloudUser.fullName || 'Owner').trim().slice(0, 80) || 'Owner';
        for (const docItem of DEFAULT_MASTER_DOCTORS) {
          const cleanId = sanitizeFirestoreId(docItem.id);
          batch.set(doc(db, 'wards', WARD_ID, 'masterDokter', cleanId), {
            ownerUid,
            memberUids,
            id: cleanId,
            doctorCode: docItem.doctorCode.slice(0, 24),
            fullName: docItem.fullName.slice(0, 120),
            specialty: docItem.specialty.slice(0, 120),
            status: docItem.status,
            updatedBy: safeActor,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
        await batch.commit();
        await recordAuditEvent(
          'SEED_MASTER_DOKTER',
          `Menginisialisasi ${DEFAULT_MASTER_DOCTORS.length} data MASTER_DOKTER rumah sakit`
        );
        return true;
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, doctorsPath);
      }
    },
    [cloudUser, firebaseUser, recordAuditEvent]
  );

  useEffect(() => {
    if (!isSessionActive || !firebaseUser) {
      masterDoctorsSeedAttemptedRef.current = false;
      setLoadingWard(false);
      setSyncError(null);
      setIsSaving(false);
      setState({
        ownerUid: '',
        memberUids: [],
        beds: createBlankWard33(),
        session: createInitialShiftSession(),
        history: [],
        movements: [],
        masterDoctors: DEFAULT_MASTER_DOCTORS,
        securityPolicy: DEFAULT_POLICY,
      });
      return;
    }

    let cancelled = false;
    const unsubs: (() => void)[] = [];

    const startSync = async () => {
      setLoadingWard(true);
      setSyncError(null);
      try {
        const ready = await ensureWardBootstrapped();
        if (!ready || cancelled) {
          setLoadingWard(false);
          return;
        }

        const uid = firebaseUser.uid;
        let receivedMeta = false;
        let receivedBeds = false;

        const checkDoneLoading = () => {
          if (receivedMeta && receivedBeds) {
            setLoadingWard(false);
          }
        };

        // 1. Ward master listener
        const wardPath = `wards/${WARD_ID}`;
        unsubs.push(
          onSnapshot(
            doc(db, 'wards', WARD_ID),
            (snap) => {
              if (!snap.exists()) return;
              const data = snap.data() as Record<string, unknown>;
              receivedMeta = true;
              setState((prev) => ({
                ...prev,
                ownerUid: String(data.ownerUid || uid),
                memberUids: Array.isArray(data.memberUids)
                  ? (data.memberUids as string[])
                  : [uid],
                session: normalizeSession(data.session),
                securityPolicy: normalizePolicy(data.securityPolicy),
              }));
              checkDoneLoading();
            },
            (error) => {
              handleFirestoreError(error, OperationType.GET, wardPath);
            }
          )
        );

        // 2. 33 Beds listener
        const bedsPath = `wards/${WARD_ID}/beds`;
        const qBeds = query(
          collection(db, 'wards', WARD_ID, 'beds'),
          where('memberUids', 'array-contains', uid)
        );
        unsubs.push(
          onSnapshot(
            qBeds,
            async (snapshot) => {
              let rawBeds = snapshot.docs.map((d) => d.data() as BedRecord);
              if (rawBeds.length < 33 && cloudUser?.role !== 'owner') {
                try {
                  const bedSnaps = await Promise.all(
                    Array.from({ length: 33 }, (_, idx) =>
                      getDoc(doc(db, 'wards', WARD_ID, 'beds', bedDocId(idx + 1)))
                    )
                  );
                  const fetched = bedSnaps
                    .filter((s) => s.exists())
                    .map((s) => s.data() as BedRecord);
                  if (fetched.length > rawBeds.length) {
                    rawBeds = fetched;
                  }
                } catch {
                  // Keep query results if fallback read fails
                }
              }
              if (cancelled) return;
              receivedBeds = true;
              const firstSample =
                snapshot.docs.length > 0
                  ? ((snapshot.docs[0].data()?.memberUids as string[] | undefined) || [])
                  : null;
              setBedsMemberSample(firstSample);
              setState((prev) => ({
                ...prev,
                beds: normalizeBeds(rawBeds),
              }));
              checkDoneLoading();
            },
            (error) => {
              handleFirestoreError(error, OperationType.LIST, bedsPath);
            }
          )
        );

        // 3. Patient movements listener
        const movPath = `wards/${WARD_ID}/movements`;
        const qMov = query(
          collection(db, 'wards', WARD_ID, 'movements'),
          where('memberUids', 'array-contains', uid)
        );
        unsubs.push(
          onSnapshot(
            qMov,
            (snapshot) => {
              const list = snapshot.docs
                .map((d) => d.data() as PatientMovementEntry)
                .sort((a, b) => (b.recordedAt || '').localeCompare(a.recordedAt || ''))
                .slice(0, 500);
              setState((prev) => ({ ...prev, movements: list }));
            },
            (error) => {
              handleFirestoreError(error, OperationType.LIST, movPath);
            }
          )
        );

        // 4. Handover history listener
        const histPath = `wards/${WARD_ID}/history`;
        const qHist = query(
          collection(db, 'wards', WARD_ID, 'history'),
          where('memberUids', 'array-contains', uid)
        );
        unsubs.push(
          onSnapshot(
            qHist,
            (snapshot) => {
              const list = snapshot.docs
                .map((d) => d.data() as HandoverArchiveEntry)
                .sort((a, b) => (b.completedAt || '').localeCompare(a.completedAt || ''))
                .slice(0, 30);
              setState((prev) => ({ ...prev, history: list }));
            },
            (error) => {
              handleFirestoreError(error, OperationType.LIST, histPath);
            }
          )
        );

        // 5. MASTER_DOKTER listener (non-destructive: seeds only if Owner & empty)
        const doctorsPath = `wards/${WARD_ID}/masterDokter`;
        const qDoctors = query(
          collection(db, 'wards', WARD_ID, 'masterDokter'),
          where('memberUids', 'array-contains', uid)
        );
        unsubs.push(
          onSnapshot(
            qDoctors,
            (snapshot) => {
              if (snapshot.empty) {
                if (
                  cloudUser?.role === 'owner' &&
                  !masterDoctorsSeedAttemptedRef.current
                ) {
                  masterDoctorsSeedAttemptedRef.current = true;
                  void ensureMasterDoctorsSeeded();
                }
                setState((prev) => ({
                  ...prev,
                  masterDoctors:
                    prev.masterDoctors.length > 0 ? prev.masterDoctors : DEFAULT_MASTER_DOCTORS,
                }));
                return;
              }
              const list = normalizeMasterDoctors(snapshot.docs.map((d) => d.data()));
              if (list.length > 0) {
                setState((prev) => ({ ...prev, masterDoctors: list }));
              }
            },
            (error) => {
              handleFirestoreError(error, OperationType.LIST, doctorsPath);
            }
          )
        );
      } catch (err) {
        if (!cancelled) {
          setSyncError(err instanceof Error ? err.message : 'Gagal memuat data Ruangan Sakura.');
          setLoadingWard(false);
        }
      }
    };

    void startSync();

    return () => {
      cancelled = true;
      for (const u of unsubs) u();
    };
  }, [ensureWardBootstrapped, firebaseUser, isSessionActive]);

  const runMutation = useCallback(async (fn: () => Promise<void>) => {
    setIsSaving(true);
    setSyncError(null);
    try {
      await fn();
      setLastSavedAt(new Date().toISOString());
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : 'Gagal menyimpan perubahan ke cloud.');
    } finally {
      setIsSaving(false);
    }
  }, []);

  const flushPendingSaves = useCallback(async () => {
    // Firestore writes await directly in runMutation
  }, []);

  const reloadFromServer = useCallback(async () => {
    await ensureWardBootstrapped();
  }, [ensureWardBootstrapped]);

  const getOwnerAndMembers = () => {
    const ownerUid = stateRef.current.ownerUid || firebaseUser?.uid || '';
    const memberUids =
      stateRef.current.memberUids.length > 0
        ? stateRef.current.memberUids
        : ownerUid
          ? [ownerUid]
          : [];
    return { ownerUid, memberUids };
  };

  const updateSession = useCallback(
    (patch: Partial<ShiftSession>) => {
      const nextSession = normalizeSession({ ...stateRef.current.session, ...patch });
      setState((prev) => ({ ...prev, session: nextSession }));
      void runMutation(async () => {
        const path = `wards/${WARD_ID}`;
        try {
          await updateDoc(doc(db, 'wards', WARD_ID), {
            session: nextSession,
            updatedBy: actorName.slice(0, 80),
            updatedAt: serverTimestamp(),
          });
          await recordAuditEvent(
            'UPDATE_SHIFT_SESSION',
            `Memperbarui info sif ${patch.shift || nextSession.shift}`
          );
        } catch (error) {
          handleFirestoreError(error, OperationType.UPDATE, path);
        }
      });
    },
    [actorName, recordAuditEvent, runMutation]
  );

  const writeSingleBed = useCallback(
    async (bed: BedRecord) => {
      const path = `wards/${WARD_ID}/beds/${bedDocId(bed.bedNumber)}`;
      const clean = stripUndefinedDeep({
        occupied: bed.occupied,
        patient: bed.patient,
        handover: bed.handover,
        lastModifiedAt: bed.lastModifiedAt,
        lastModifiedBy: bed.lastModifiedBy.slice(0, 80),
        updatedAt: serverTimestamp(),
      });
      try {
        await updateDoc(doc(db, 'wards', WARD_ID, 'beds', bedDocId(bed.bedNumber)), clean);
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, path);
      }
    },
    []
  );

  const updateBedPatient = useCallback(
    (
      bedNumber: number,
      updatedPatient: PatientData,
      modifiedBy?: string,
      receiverNote?: string
    ) => {
      const prevBed = stateRef.current.beds.find((b) => b.bedNumber === bedNumber);
      if (!prevBed) return;
      const now = new Date().toISOString();
      const nextBed: BedRecord = {
        ...prevBed,
        occupied: true,
        patient: stripUndefinedDeep(updatedPatient),
        handover:
          receiverNote !== undefined
            ? { ...prevBed.handover, receiverNote }
            : prevBed.handover,
        lastModifiedAt: now,
        lastModifiedBy: (modifiedBy || actorName).slice(0, 80),
      };

      // Sync first matching MRS log if name/admission date updated
      const prevVipLabel =
        prevBed.bedNumber >= 31 && prevBed.bedNumber <= 33
          ? `VIP ${prevBed.bedNumber - 30}`
          : '';
      const matchingMrs = stateRef.current.movements.find(
        (m) =>
          m.type === 'MRS' &&
          (m.roomLabel === prevBed.roomLabel ||
            (prevVipLabel !== '' && m.roomLabel === prevVipLabel)) &&
          m.bedCode === prevBed.bedCode &&
          (m.patientName === (prevBed.patient?.name || '') || !m.patientName.trim())
      );

      setState((prev) => ({
        ...prev,
        beds: prev.beds.map((b) => (b.bedNumber === bedNumber ? nextBed : b)),
      }));

      void runMutation(async () => {
        await writeSingleBed(nextBed);
        if (matchingMrs) {
          const movPath = `wards/${WARD_ID}/movements/${matchingMrs.id}`;
          try {
            await updateDoc(doc(db, 'wards', WARD_ID, 'movements', matchingMrs.id), {
              date: updatedPatient.admittedDate || matchingMrs.date,
              patientName: updatedPatient.name.slice(0, 120),
              mrn: updatedPatient.mrn.slice(0, 40),
              diagnosis: (updatedPatient.diagnosis || '').slice(0, 300),
              dpjp: (updatedPatient.dpjp || '').slice(0, 120),
              updatedAt: serverTimestamp(),
            });
          } catch (error) {
            handleFirestoreError(error, OperationType.UPDATE, movPath);
          }
        }
        await recordAuditEvent(
          'UPDATE_PATIENT',
          `Memperbarui SBAR/TTV Bed #${bedNumber} (${updatedPatient.name || 'Pasien Baru'})`
        );
      });
    },
    [actorName, recordAuditEvent, runMutation, writeSingleBed]
  );

  const admitPatientToBed = useCallback(
    (bedNumber: number, patient: PatientData, receiverNote = '') => {
      const prevBed = stateRef.current.beds.find((b) => b.bedNumber === bedNumber);
      if (!prevBed) return;
      const now = new Date().toISOString();
      const nextBed: BedRecord = {
        ...prevBed,
        occupied: true,
        patient: stripUndefinedDeep(patient),
        handover: {
          verified: false,
          verifiedBy: '',
          verifiedAt: '',
          shiftVerified: stateRef.current.session.shift,
          receiverNote,
        },
        lastModifiedAt: now,
        lastModifiedBy: actorName.slice(0, 80),
      };

      const movId = sanitizeFirestoreId(`mov-mrs-${Date.now()}-${bedNumber}`);
      const { ownerUid, memberUids } = getOwnerAndMembers();
      const mrsEntry: PatientMovementEntry = {
        id: movId,
        date: patient.admittedDate || stateRef.current.session.date,
        type: 'MRS',
        bedCode: prevBed.bedCode,
        roomLabel: prevBed.roomLabel,
        patientName: patient.name.slice(0, 120),
        mrn: patient.mrn.slice(0, 40),
        diagnosis: (patient.diagnosis || '').slice(0, 300),
        dpjp: (patient.dpjp || '').slice(0, 120),
        note: 'Pasien Baru Masuk (MRS)',
        shift: stateRef.current.session.shift,
        recordedAt: now,
      };

      setState((prev) => ({
        ...prev,
        beds: prev.beds.map((b) => (b.bedNumber === bedNumber ? nextBed : b)),
        movements: [mrsEntry, ...prev.movements],
      }));

      void runMutation(async () => {
        await writeSingleBed(nextBed);
        const movPath = `wards/${WARD_ID}/movements/${movId}`;
        try {
          await setDoc(doc(db, 'wards', WARD_ID, 'movements', movId), {
            ownerUid,
            memberUids,
            ...stripUndefinedDeep(mrsEntry),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } catch (error) {
          handleFirestoreError(error, OperationType.CREATE, movPath);
        }
        await recordAuditEvent(
          'ADMIT_PATIENT_MRS',
          `MRS ${prevBed.roomLabel} · ${prevBed.bedCode}: ${patient.name || 'Pasien Baru'}`
        );
      });
    },
    [actorName, recordAuditEvent, runMutation, writeSingleBed]
  );

  const dischargeBed = useCallback(
    (bedNumber: number, reason: string = 'Pulang Medis / Sembuh') => {
      const prevBed = stateRef.current.beds.find((b) => b.bedNumber === bedNumber);
      if (!prevBed) return;
      const patientLabel = prevBed.patient?.name || `Bed #${bedNumber}`;
      const now = new Date().toISOString();
      const emptyBed = createEmptyBed(bedNumber);
      const { ownerUid, memberUids } = getOwnerAndMembers();

      const movId = sanitizeFirestoreId(`mov-krs-${Date.now()}-${bedNumber}`);
      const krsEntry: PatientMovementEntry | null =
        prevBed.occupied && prevBed.patient
          ? {
              id: movId,
              date: stateRef.current.session.date,
              type: 'KRS',
              bedCode: prevBed.bedCode,
              roomLabel: prevBed.roomLabel,
              patientName: prevBed.patient.name.slice(0, 120),
              mrn: prevBed.patient.mrn.slice(0, 40),
              diagnosis: (prevBed.patient.diagnosis || '').slice(0, 300),
              dpjp: (prevBed.patient.dpjp || '').slice(0, 120),
              note: (reason.trim() || 'Pulang Medis / Sembuh').slice(0, 300),
              shift: stateRef.current.session.shift,
              recordedAt: now,
            }
          : null;

      setState((prev) => ({
        ...prev,
        beds: prev.beds.map((b) => (b.bedNumber === bedNumber ? emptyBed : b)),
        movements: krsEntry ? [krsEntry, ...prev.movements] : prev.movements,
      }));

      void runMutation(async () => {
        await writeSingleBed(emptyBed);
        if (krsEntry) {
          const movPath = `wards/${WARD_ID}/movements/${movId}`;
          try {
            await setDoc(doc(db, 'wards', WARD_ID, 'movements', movId), {
              ownerUid,
              memberUids,
              ...stripUndefinedDeep(krsEntry),
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          } catch (error) {
            handleFirestoreError(error, OperationType.CREATE, movPath);
          }
        }
        await recordAuditEvent(
          'DISCHARGE_PATIENT_KRS',
          `KRS ${prevBed.roomLabel} · ${prevBed.bedCode}: ${patientLabel} (${reason})`
        );
      });
    },
    [recordAuditEvent, runMutation, writeSingleBed]
  );

  const addManualMovement = useCallback(
    (entry: Omit<PatientMovementEntry, 'id' | 'recordedAt'>) => {
      const now = new Date().toISOString();
      const movId = sanitizeFirestoreId(`mov-${entry.type.toLowerCase()}-${Date.now()}`);
      const { ownerUid, memberUids } = getOwnerAndMembers();
      const newEntry: PatientMovementEntry = {
        ...entry,
        id: movId,
        patientName: entry.patientName.slice(0, 120),
        mrn: entry.mrn.slice(0, 40),
        note: entry.note.slice(0, 300),
        recordedAt: now,
      };

      setState((prev) => ({ ...prev, movements: [newEntry, ...prev.movements] }));

      void runMutation(async () => {
        const movPath = `wards/${WARD_ID}/movements/${movId}`;
        try {
          await setDoc(doc(db, 'wards', WARD_ID, 'movements', movId), {
            ownerUid,
            memberUids,
            ...stripUndefinedDeep(newEntry),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } catch (error) {
          handleFirestoreError(error, OperationType.CREATE, movPath);
        }
        await recordAuditEvent(
          `MANUAL_${entry.type}`,
          `${entry.type} manual ${entry.roomLabel} · ${entry.bedCode}: ${entry.patientName}`
        );
      });
    },
    [recordAuditEvent, runMutation]
  );

  const removeMovement = useCallback(
    (id: string) => {
      const cleanId = sanitizeFirestoreId(id);
      setState((prev) => ({
        ...prev,
        movements: prev.movements.filter((m) => m.id !== id),
      }));

      void runMutation(async () => {
        const movPath = `wards/${WARD_ID}/movements/${cleanId}`;
        try {
          await deleteDoc(doc(db, 'wards', WARD_ID, 'movements', cleanId));
        } catch (error) {
          handleFirestoreError(error, OperationType.DELETE, movPath);
        }
        await recordAuditEvent('REMOVE_MOVEMENT_LOG', `Menghapus entri log mutasi (${id})`);
      });
    },
    [recordAuditEvent, runMutation]
  );

  const transferBed = useCallback(
    (fromBedNumber: number, toBedNumber: number) => {
      if (fromBedNumber === toBedNumber) return;
      const source = stateRef.current.beds.find((b) => b.bedNumber === fromBedNumber);
      const target = stateRef.current.beds.find((b) => b.bedNumber === toBedNumber);
      if (!source || !target || !source.occupied || !source.patient || target.occupied) return;

      const now = new Date().toISOString();
      const emptySource = createEmptyBed(fromBedNumber);
      const nextTarget: BedRecord = {
        ...target,
        occupied: true,
        patient: source.patient,
        handover: source.handover,
        lastModifiedAt: now,
        lastModifiedBy: actorName.slice(0, 80),
      };

      setState((prev) => ({
        ...prev,
        beds: prev.beds.map((b) => {
          if (b.bedNumber === fromBedNumber) return emptySource;
          if (b.bedNumber === toBedNumber) return nextTarget;
          return b;
        }),
      }));

      void runMutation(async () => {
        const batch = writeBatch(db);
        batch.update(doc(db, 'wards', WARD_ID, 'beds', bedDocId(fromBedNumber)), {
          occupied: false,
          patient: null,
          handover: emptySource.handover,
          lastModifiedAt: '',
          lastModifiedBy: '',
          updatedAt: serverTimestamp(),
        });
        batch.update(doc(db, 'wards', WARD_ID, 'beds', bedDocId(toBedNumber)), {
          occupied: true,
          patient: stripUndefinedDeep(nextTarget.patient),
          handover: stripUndefinedDeep(nextTarget.handover),
          lastModifiedAt: now,
          lastModifiedBy: actorName.slice(0, 80),
          updatedAt: serverTimestamp(),
        });
        try {
          await batch.commit();
        } catch (error) {
          handleFirestoreError(error, OperationType.WRITE, `wards/${WARD_ID}/beds`);
        }
        await recordAuditEvent('TRANSFER_BED', `Pindah bed #${fromBedNumber} ke #${toBedNumber}`);
      });
    },
    [actorName, recordAuditEvent, runMutation]
  );

  const toggleBedVerification = useCallback(
    (bedNumber: number, verified: boolean, receiverNote?: string) => {
      const prevBed = stateRef.current.beds.find((b) => b.bedNumber === bedNumber);
      if (!prevBed) return;
      const nextBed: BedRecord = {
        ...prevBed,
        handover: {
          verified,
          verifiedBy: verified ? actorName.slice(0, 80) : '',
          verifiedAt: verified ? new Date().toISOString() : '',
          shiftVerified: stateRef.current.session.shift,
          receiverNote:
            receiverNote !== undefined ? receiverNote : prevBed.handover.receiverNote,
        },
      };

      setState((prev) => ({
        ...prev,
        beds: prev.beds.map((b) => (b.bedNumber === bedNumber ? nextBed : b)),
      }));

      void runMutation(async () => {
        await writeSingleBed(nextBed);
        await recordAuditEvent(
          verified ? 'VERIFY_HANDOVER' : 'UNVERIFY_HANDOVER',
          `${verified ? 'Verifikasi' : 'Batalkan verifikasi'} operan Bed #${bedNumber}`
        );
      });
    },
    [actorName, recordAuditEvent, runMutation, writeSingleBed]
  );

  const updateReceiverNote = useCallback(
    (bedNumber: number, receiverNote: string) => {
      const prevBed = stateRef.current.beds.find((b) => b.bedNumber === bedNumber);
      if (!prevBed) return;
      const nextBed: BedRecord = {
        ...prevBed,
        handover: { ...prevBed.handover, receiverNote },
      };
      setState((prev) => ({
        ...prev,
        beds: prev.beds.map((b) => (b.bedNumber === bedNumber ? nextBed : b)),
      }));
      void runMutation(async () => {
        await writeSingleBed(nextBed);
      });
    },
    [runMutation, writeSingleBed]
  );

  const togglePatientTask = useCallback(
    (bedNumber: number, taskText: string, markDone: boolean) => {
      const prevBed = stateRef.current.beds.find((b) => b.bedNumber === bedNumber);
      if (!prevBed || !prevBed.patient) return;
      const pending = prevBed.patient.sbar.pendingTasks;
      const completed = prevBed.patient.sbar.completedTasks;
      const nextBed: BedRecord = {
        ...prevBed,
        lastModifiedAt: new Date().toISOString(),
        lastModifiedBy: actorName.slice(0, 80),
        patient: {
          ...prevBed.patient,
          sbar: {
            ...prevBed.patient.sbar,
            pendingTasks: markDone
              ? pending.filter((t) => t !== taskText)
              : [taskText, ...pending],
            completedTasks: markDone
              ? [taskText, ...completed]
              : completed.filter((t) => t !== taskText),
          },
        },
      };

      setState((prev) => ({
        ...prev,
        beds: prev.beds.map((b) => (b.bedNumber === bedNumber ? nextBed : b)),
      }));

      void runMutation(async () => {
        await writeSingleBed(nextBed);
        await recordAuditEvent(
          'TOGGLE_TASK',
          `${markDone ? 'Menyelesaikan' : 'Membuka kembali'} tindakan Bed #${bedNumber}: ${taskText}`
        );
      });
    },
    [actorName, recordAuditEvent, runMutation, writeSingleBed]
  );

  const addPendingTask = useCallback(
    (bedNumber: number, taskText: string) => {
      const clean = taskText.trim();
      if (!clean) return;
      const prevBed = stateRef.current.beds.find((b) => b.bedNumber === bedNumber);
      if (!prevBed || !prevBed.patient) return;

      const nextBed: BedRecord = {
        ...prevBed,
        lastModifiedAt: new Date().toISOString(),
        lastModifiedBy: actorName.slice(0, 80),
        patient: {
          ...prevBed.patient,
          sbar: {
            ...prevBed.patient.sbar,
            pendingTasks: [...prevBed.patient.sbar.pendingTasks, clean],
          },
        },
      };

      setState((prev) => ({
        ...prev,
        beds: prev.beds.map((b) => (b.bedNumber === bedNumber ? nextBed : b)),
      }));

      void runMutation(async () => {
        await writeSingleBed(nextBed);
        await recordAuditEvent('ADD_TASK', `Menambah tindakan Bed #${bedNumber}: ${clean}`);
      });
    },
    [actorName, recordAuditEvent, runMutation, writeSingleBed]
  );

  const toggleDpjpVisit = useCallback(
    (bedNumber: number, visited: boolean) => {
      const prevBed = stateRef.current.beds.find((b) => b.bedNumber === bedNumber);
      if (!prevBed || !prevBed.patient) return;
      const now = new Date().toISOString();
      const nextBed: BedRecord = {
        ...prevBed,
        lastModifiedAt: now,
        lastModifiedBy: actorName.slice(0, 80),
        patient: stripUndefinedDeep({
          ...prevBed.patient,
          dpjpVisited: visited,
          dpjpVisitedAt: visited ? now : undefined,
        }),
      };

      setState((prev) => ({
        ...prev,
        beds: prev.beds.map((b) => (b.bedNumber === bedNumber ? nextBed : b)),
      }));

      void runMutation(async () => {
        await writeSingleBed(nextBed);
        await recordAuditEvent(
          'TOGGLE_DPJP_VISIT',
          `Visite DPJP Bed #${bedNumber}: ${visited ? 'Sudah Visite' : 'Belum Visite'}`
        );
      });
    },
    [actorName, recordAuditEvent, runMutation, writeSingleBed]
  );

  const toggleConsultantVisit = useCallback(
    (bedNumber: number, doctorName: string, role: DoctorRoleType, visited: boolean) => {
      const prevBed = stateRef.current.beds.find((b) => b.bedNumber === bedNumber);
      if (!prevBed || !prevBed.patient) return;
      const now = new Date().toISOString();
      const removeKonsulanOnVisit = role === 'Konsulan' && visited;
      const nextConsultants = removeKonsulanOnVisit
        ? (prevBed.patient.consultants || []).filter(
            (c) => !(c.name === doctorName && c.type === 'Konsulan')
          )
        : (prevBed.patient.consultants || []).map((c) =>
            c.name === doctorName && c.type === role
              ? stripUndefinedDeep({ ...c, visited, visitedAt: visited ? now : undefined })
              : c
          );

      const nextBed: BedRecord = {
        ...prevBed,
        lastModifiedAt: now,
        lastModifiedBy: actorName.slice(0, 80),
        patient: {
          ...prevBed.patient,
          consultants: nextConsultants,
        },
      };

      setState((prev) => ({
        ...prev,
        beds: prev.beds.map((b) => (b.bedNumber === bedNumber ? nextBed : b)),
      }));

      void runMutation(async () => {
        await writeSingleBed(nextBed);
        await recordAuditEvent(
          'TOGGLE_CONSULTANT_VISIT',
          removeKonsulanOnVisit
            ? `Konsulan (${doctorName}) selesai visite & dihapus dari Bed #${bedNumber}`
            : `Visite ${role} (${doctorName}) Bed #${bedNumber}: ${visited ? 'Sudah' : 'Belum'}`
        );
      });
    },
    [actorName, recordAuditEvent, runMutation, writeSingleBed]
  );

  const completeShiftAndRotate = useCallback(() => {
    const prev = stateRef.current;
    const occupied = prev.beds.filter((b) => b.occupied && b.patient);
    const pendingTaskCount = occupied.reduce(
      (sum, b) => sum + (b.patient?.sbar.pendingTasks.length || 0),
      0
    );
    const census = computeDailyCensus(prev.beds, prev.movements, prev.session.date);
    const histId = sanitizeFirestoreId(`shift-${Date.now()}`);
    const archiveEntry: HandoverArchiveEntry = {
      id: histId,
      date: prev.session.date,
      shift: prev.session.shift,
      kashift: (prev.session.kashift || '-').slice(0, 80),
      perawatPelaksana1: (prev.session.perawatPelaksana1 || '-').slice(0, 80),
      perawatPelaksana2: (prev.session.perawatPelaksana2 || '-').slice(0, 80),
      nextKashift: (prev.session.nextKashift || '-').slice(0, 80),
      nextPerawatPelaksana1: (prev.session.nextPerawatPelaksana1 || '-').slice(0, 80),
      nextPerawatPelaksana2: (prev.session.nextPerawatPelaksana2 || '-').slice(0, 80),
      completedAt: new Date().toISOString(),
      totalOccupied: Math.trunc(occupied.length),
      totalVerified: Math.trunc(occupied.filter((b) => b.handover.verified).length),
      criticalCount: Math.trunc(occupied.filter((b) => b.patient?.acuity === 'Kritis').length),
      observationCount: Math.trunc(
        occupied.filter((b) => b.patient?.acuity === 'Observasi').length
      ),
      pendingTaskCount: Math.trunc(pendingTaskCount),
      mrsCount: Math.trunc(census.mrsCount),
      krsCount: Math.trunc(census.krsCount),
      generalWardNote: prev.session.generalWardNote.slice(0, 2000),
      bedSnapshots: occupied.map((b) =>
        stripUndefinedDeep({
          bedCode: b.bedCode,
          roomLabel: b.roomLabel,
          patientName: b.patient!.name,
          mrn: b.patient!.mrn,
          admittedDate: b.patient!.admittedDate,
          hospitalDays: calculateHospitalDays(b.patient!.admittedDate, prev.session.date),
          dpjp: b.patient!.dpjp,
          dpjpVisited: b.patient!.dpjpVisited,
          consultants: [...(b.patient!.consultants || [])],
          acuity: b.patient!.acuity,
          diagnosis: b.patient!.diagnosis,
          recommendation: b.patient!.sbar.recommendation,
          pendingTasks: [...b.patient!.sbar.pendingTasks],
          verified: b.handover.verified,
        })
      ),
    };

    const { nextShift, nextDateOffset } = getNextShift(prev.session.shift);
    let nextDate = prev.session.date;
    const isNewDay = nextDateOffset > 0;
    if (isNewDay) {
      const parts = prev.session.date.split('-').map(Number);
      if (parts.length === 3 && !parts.some(isNaN)) {
        const d = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + nextDateOffset));
        nextDate = d.toISOString().slice(0, 10);
      }
    }

    const nextSession = normalizeSession({
      date: nextDate,
      shift: nextShift,
      kashift: prev.session.nextKashift || '',
      perawatPelaksana1: prev.session.nextPerawatPelaksana1 || '',
      perawatPelaksana2: prev.session.nextPerawatPelaksana2 || '',
      nextKashift: '',
      nextPerawatPelaksana1: '',
      nextPerawatPelaksana2: '',
      startedAt: new Date().toISOString(),
      generalWardNote: '',
    });

    const resetBeds: BedRecord[] = prev.beds.map((bed) => ({
      ...bed,
      patient:
        bed.patient && isNewDay
          ? stripUndefinedDeep({
              ...bed.patient,
              dpjpVisited: false,
              dpjpVisitedAt: undefined,
              consultants: (bed.patient.consultants || []).map((c) =>
                stripUndefinedDeep({
                  ...c,
                  visited: false,
                  visitedAt: undefined,
                })
              ),
            })
          : bed.patient,
      handover: {
        verified: false,
        verifiedBy: '',
        verifiedAt: '',
        shiftVerified: nextShift,
        receiverNote: '',
      },
    }));

    const { ownerUid, memberUids } = getOwnerAndMembers();
    setState((curr) => ({
      ...curr,
      beds: resetBeds,
      session: nextSession,
      history: [archiveEntry, ...curr.history].slice(0, 30),
    }));

    void runMutation(async () => {
      const batch = writeBatch(db);
      batch.update(doc(db, 'wards', WARD_ID), {
        session: nextSession,
        updatedBy: actorName.slice(0, 80),
        updatedAt: serverTimestamp(),
      });
      for (const bed of resetBeds) {
        batch.update(doc(db, 'wards', WARD_ID, 'beds', bedDocId(bed.bedNumber)), {
          occupied: bed.occupied,
          patient: stripUndefinedDeep(bed.patient),
          handover: stripUndefinedDeep(bed.handover),
          lastModifiedAt: bed.lastModifiedAt,
          lastModifiedBy: bed.lastModifiedBy.slice(0, 80),
          updatedAt: serverTimestamp(),
        });
      }
      batch.set(doc(db, 'wards', WARD_ID, 'history', histId), {
        ownerUid,
        memberUids,
        ...stripUndefinedDeep(archiveEntry),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      try {
        await batch.commit();
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, `wards/${WARD_ID}`);
      }
      await recordAuditEvent(
        'COMPLETE_SHIFT',
        `Menutup sif ${prev.session.shift} & mengarsipkan operan`
      );
    });
  }, [actorName, recordAuditEvent, runMutation]);

  const resetToBlankWard = useCallback(() => {
    const blankBeds = createBlankWard33();
    setState((prev) => ({
      ...prev,
      beds: blankBeds,
      movements: [],
    }));

    void runMutation(async () => {
      const batch = writeBatch(db);
      for (const bed of blankBeds) {
        batch.update(doc(db, 'wards', WARD_ID, 'beds', bedDocId(bed.bedNumber)), {
          occupied: false,
          patient: null,
          handover: stripUndefinedDeep(bed.handover),
          lastModifiedAt: '',
          lastModifiedBy: '',
          updatedAt: serverTimestamp(),
        });
      }
      for (const mov of stateRef.current.movements) {
        batch.delete(doc(db, 'wards', WARD_ID, 'movements', sanitizeFirestoreId(mov.id)));
      }
      try {
        await batch.commit();
      } catch (error) {
        handleFirestoreError(error, OperationType.WRITE, `wards/${WARD_ID}/beds`);
      }
      await recordAuditEvent('RESET_BLANK_WARD', 'Mengosongkan seluruh 33 bed Ruangan Sakura');
    });
  }, [recordAuditEvent, runMutation]);

  const importWardData = useCallback(
    async (jsonString: string): Promise<{ ok: boolean; error?: string }> => {
      if (!user) return { ok: false, error: 'Sesi tidak ditemukan.' };
      if (user.role !== 'owner' && !stateRef.current.securityPolicy.allowNurseJsonBackup) {
        await recordAuditEvent(
          'IMPORT_DENIED',
          'Percobaan impor JSON ditolak oleh kebijakan keamanan Owner',
          'denied'
        );
        return {
          ok: false,
          error: 'Impor file JSON dibatasi hanya untuk Owner sesuai kebijakan keamanan.',
        };
      }

      try {
        const parsed = JSON.parse(jsonString) as Partial<WardState>;
        if (!Array.isArray(parsed.beds) || parsed.beds.length !== 33 || !parsed.session) {
          return {
            ok: false,
            error: 'Format file tidak sesuai (harus berisi 33 bed Ruangan Sakura).',
          };
        }

        const nextBeds = normalizeBeds(parsed.beds);
        const nextSession = normalizeSession(parsed.session);
        const nextHistory = Array.isArray(parsed.history) ? parsed.history.slice(0, 30) : [];
        const nextMovements = Array.isArray(parsed.movements)
          ? parsed.movements.slice(0, 500)
          : [];
        const { ownerUid, memberUids } = getOwnerAndMembers();

        const batch = writeBatch(db);
        batch.update(doc(db, 'wards', WARD_ID), {
          session: nextSession,
          updatedBy: actorName.slice(0, 80),
          updatedAt: serverTimestamp(),
        });

        for (const bed of nextBeds) {
          batch.update(doc(db, 'wards', WARD_ID, 'beds', bedDocId(bed.bedNumber)), {
            occupied: bed.occupied,
            patient: stripUndefinedDeep(bed.patient),
            handover: stripUndefinedDeep(bed.handover),
            lastModifiedAt: bed.lastModifiedAt,
            lastModifiedBy: bed.lastModifiedBy.slice(0, 80),
            updatedAt: serverTimestamp(),
          });
        }

        for (const mov of nextMovements) {
          const movId = sanitizeFirestoreId(
            mov.id || `mov-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
          );
          batch.set(doc(db, 'wards', WARD_ID, 'movements', movId), {
            ownerUid,
            memberUids,
            ...stripUndefinedDeep({ ...mov, id: movId }),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }

        for (const hist of nextHistory) {
          const histId = sanitizeFirestoreId(
            hist.id || `shift-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
          );
          batch.set(doc(db, 'wards', WARD_ID, 'history', histId), {
            ownerUid,
            memberUids,
            ...stripUndefinedDeep({ ...hist, id: histId }),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }

        await batch.commit();
        await recordAuditEvent('WARD_IMPORT', 'Memulihkan data 33 bed dari file backup JSON');
        return { ok: true };
      } catch (err) {
        return {
          ok: false,
          error:
            err instanceof Error
              ? err.message
              : 'File JSON tidak valid atau gagal disimpan ke cloud.',
        };
      }
    },
    [actorName, recordAuditEvent, user]
  );

  const exportWardDataJson = useCallback((): string => {
    const { beds, session, history, movements } = stateRef.current;
    return JSON.stringify({ beds, session, history, movements }, null, 2);
  }, []);

  const updateSecurityPolicy = useCallback(
    async (nextPolicyRaw: SecurityPolicy): Promise<{ ok: boolean; error?: string }> => {
      if (!user || user.role !== 'owner') {
        return { ok: false, error: 'Hanya Owner yang dapat mengubah kebijakan keamanan.' };
      }
      const nextPolicy = normalizePolicy(nextPolicyRaw);
      const path = `wards/${WARD_ID}`;
      try {
        await updateDoc(doc(db, 'wards', WARD_ID), {
          securityPolicy: nextPolicy,
          updatedBy: actorName.slice(0, 80),
          updatedAt: serverTimestamp(),
        });
        setState((prev) => ({ ...prev, securityPolicy: nextPolicy }));
        await recordAuditEvent(
          'POLICY_UPDATE',
          `Kebijakan keamanan: Auto-lock ${nextPolicy.autoLockMinutes}m, Privasi default=${nextPolicy.defaultPrivacyMask ? 'Ya' : 'Tidak'}, Ekspor perawat=${nextPolicy.allowNurseExport ? 'Ya' : 'Tidak'}, JSON=${nextPolicy.allowNurseJsonBackup ? 'Ya' : 'Tidak'}`
        );
        return { ok: true };
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, path);
      }
    },
    [actorName, recordAuditEvent, user]
  );

  const logAndAuthorizeExport = useCallback(
    async (format: string): Promise<{ ok: boolean; error?: string }> => {
      if (!user) return { ok: false, error: 'Sesi tidak ditemukan.' };
      const policy = stateRef.current.securityPolicy;
      const isJson = format.toUpperCase().includes('JSON');
      const allowed =
        user.role === 'owner' || (isJson ? policy.allowNurseJsonBackup : policy.allowNurseExport);

      if (!allowed) {
        await recordAuditEvent(
          'EXPORT_DENIED',
          `Percobaan unduh/ekspor (${format}) ditolak oleh kebijakan Owner`,
          'denied'
        );
        return {
          ok: false,
          error: 'Ekspor data pasien dibatasi oleh Owner demi kerahasiaan pasien.',
        };
      }

      await recordAuditEvent('EXPORT_REPORT', `Mengunduh / menyalin laporan pasien (${format})`);
      return { ok: true };
    },
    [recordAuditEvent, user]
  );

  const addMasterDoctor = useCallback(
    async (input: {
      fullName: string;
      specialty: string;
      doctorCode?: string;
    }): Promise<{ ok: boolean; error?: string; doctor?: MasterDoctor }> => {
      if (!user || user.role !== 'owner') {
        return { ok: false, error: 'Hanya Owner yang dapat menambah data MASTER_DOKTER.' };
      }
      const cleanName = input.fullName.trim().slice(0, 120);
      const cleanSpecialty = input.specialty.trim().slice(0, 120);
      if (cleanName.length < 2) {
        return { ok: false, error: 'Nama lengkap dan gelar dokter minimal 2 karakter.' };
      }
      if (!cleanSpecialty) {
        return { ok: false, error: 'Spesialisasi dokter wajib diisi.' };
      }

      const nameKey = normalizeDoctorIdentityKey(cleanName);
      if (
        stateRef.current.masterDoctors.some(
          (d) => normalizeDoctorIdentityKey(d.fullName) === nameKey
        )
      ) {
        return { ok: false, error: 'Dokter dengan nama tersebut sudah terdaftar di MASTER_DOKTER.' };
      }

      await ensureMasterDoctorsSeeded();

      const rawCode = (input.doctorCode || '').trim().replace(/[^a-zA-Z0-9._-]/g, '').slice(0, 24);
      const doctorCode =
        rawCode.length >= 3 ? rawCode.toUpperCase() : getNextDoctorCode(stateRef.current.masterDoctors);

      let docId = sanitizeFirestoreId(doctorCode.toLowerCase());
      if (stateRef.current.masterDoctors.some((d) => d.id === docId)) {
        docId = sanitizeFirestoreId(`dok-${Date.now().toString(36)}`);
      }

      const { ownerUid, memberUids } = getOwnerAndMembers();
      const safeActor = actorName.trim().slice(0, 80) || 'Owner';
      const path = `wards/${WARD_ID}/masterDokter/${docId}`;

      try {
        await setDoc(doc(db, 'wards', WARD_ID, 'masterDokter', docId), {
          ownerUid,
          memberUids,
          id: docId,
          doctorCode,
          fullName: cleanName,
          specialty: cleanSpecialty,
          status: 'Aktif',
          updatedBy: safeActor,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        const newDoctor: MasterDoctor = {
          id: docId,
          doctorCode,
          fullName: cleanName,
          specialty: cleanSpecialty,
          status: 'Aktif',
          updatedBy: safeActor,
          updatedAt: new Date().toISOString(),
        };

        await recordAuditEvent(
          'ADD_MASTER_DOCTOR',
          `Menambahkan dokter ${doctorCode} (${cleanName}) ke MASTER_DOKTER`
        );
        return { ok: true, doctor: newDoctor };
      } catch (error) {
        handleFirestoreError(error, OperationType.CREATE, path);
      }
    },
    [actorName, ensureMasterDoctorsSeeded, recordAuditEvent, user]
  );

  const updateMasterDoctor = useCallback(
    async (
      id: string,
      patch: { fullName: string; specialty: string; status: MasterDoctorStatus }
    ): Promise<{ ok: boolean; error?: string }> => {
      if (!user || user.role !== 'owner') {
        return { ok: false, error: 'Hanya Owner yang dapat mengubah data MASTER_DOKTER.' };
      }
      const cleanName = patch.fullName.trim().slice(0, 120);
      const cleanSpecialty = patch.specialty.trim().slice(0, 120);
      if (cleanName.length < 2) {
        return { ok: false, error: 'Nama lengkap dan gelar dokter minimal 2 karakter.' };
      }
      if (!cleanSpecialty) {
        return { ok: false, error: 'Spesialisasi dokter wajib diisi.' };
      }

      const duplicate = stateRef.current.masterDoctors.some(
        (d) =>
          d.id !== id &&
          normalizeDoctorIdentityKey(d.fullName) === normalizeDoctorIdentityKey(cleanName)
      );
      if (duplicate) {
        return { ok: false, error: 'Nama dokter tersebut sudah digunakan oleh entri lain.' };
      }

      await ensureMasterDoctorsSeeded();

      const { memberUids } = getOwnerAndMembers();
      const safeActor = actorName.trim().slice(0, 80) || 'Owner';
      const cleanId = sanitizeFirestoreId(id);
      const path = `wards/${WARD_ID}/masterDokter/${cleanId}`;

      try {
        await updateDoc(doc(db, 'wards', WARD_ID, 'masterDokter', cleanId), {
          memberUids,
          fullName: cleanName,
          specialty: cleanSpecialty,
          status: patch.status,
          updatedBy: safeActor,
          updatedAt: serverTimestamp(),
        });
        await recordAuditEvent(
          'UPDATE_MASTER_DOCTOR',
          `Memperbarui data dokter ${cleanName} (${patch.status})`
        );
        return { ok: true };
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, path);
      }
    },
    [actorName, ensureMasterDoctorsSeeded, recordAuditEvent, user]
  );

  const toggleMasterDoctorStatus = useCallback(
    async (id: string, nextStatus: MasterDoctorStatus): Promise<{ ok: boolean; error?: string }> => {
      if (!user || user.role !== 'owner') {
        return { ok: false, error: 'Hanya Owner yang dapat mengaktifkan/menonaktifkan dokter.' };
      }
      await ensureMasterDoctorsSeeded();

      const target = stateRef.current.masterDoctors.find((d) => d.id === id);
      if (!target) {
        return { ok: false, error: 'Data dokter tidak ditemukan.' };
      }

      const { memberUids } = getOwnerAndMembers();
      const safeActor = actorName.trim().slice(0, 80) || 'Owner';
      const cleanId = sanitizeFirestoreId(id);
      const path = `wards/${WARD_ID}/masterDokter/${cleanId}`;

      try {
        await updateDoc(doc(db, 'wards', WARD_ID, 'masterDokter', cleanId), {
          memberUids,
          status: nextStatus,
          updatedBy: safeActor,
          updatedAt: serverTimestamp(),
        });
        await recordAuditEvent(
          'TOGGLE_MASTER_DOCTOR_STATUS',
          `Mengubah status ${target.fullName} menjadi ${nextStatus}`
        );
        return { ok: true };
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, path);
      }
    },
    [actorName, ensureMasterDoctorsSeeded, recordAuditEvent, user]
  );

  const syncMemberUidsAcrossWard = useCallback(async (nextMemberUids: string[]) => {
    const ownerUid = stateRef.current.ownerUid || firebaseUser?.uid || '';
    if (!ownerUid) return;
    const cleanUids = Array.from(new Set([ownerUid, ...nextMemberUids])).slice(0, 50);
    if (cleanUids.length === 0) return;

    const movSnap = await getDocs(
      query(collection(db, 'wards', WARD_ID, 'movements'), where('ownerUid', '==', ownerUid))
    );
    const histSnap = await getDocs(
      query(collection(db, 'wards', WARD_ID, 'history'), where('ownerUid', '==', ownerUid))
    );
    const docSnap = await getDocs(
      query(collection(db, 'wards', WARD_ID, 'masterDokter'), where('ownerUid', '==', ownerUid))
    );

    const refs = [
      doc(db, 'wards', WARD_ID),
      ...Array.from({ length: 33 }, (_, i) => doc(db, 'wards', WARD_ID, 'beds', bedDocId(i + 1))),
      ...movSnap.docs.map((d) => d.ref),
      ...histSnap.docs.map((d) => d.ref),
      ...docSnap.docs.map((d) => d.ref),
    ];

    try {
      const CHUNK_SIZE = 400;
      for (let i = 0; i < refs.length; i += CHUNK_SIZE) {
        const batch = writeBatch(db);
        for (const ref of refs.slice(i, i + CHUNK_SIZE)) {
          batch.update(ref, {
            memberUids: cleanUids,
            updatedAt: serverTimestamp(),
          });
        }
        await batch.commit();
      }
      setBedsMemberSample(cleanUids);
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `wards/${WARD_ID}`);
    }
  }, [firebaseUser?.uid]);

  useEffect(() => {
    if (!isSessionActive || cloudUser?.role !== 'owner' || !bedsMemberSample) return;
    if (state.memberUids.length === 0) return;
    const missingMember = state.memberUids.some((m) => !bedsMemberSample.includes(m));
    const syncKey = state.memberUids.slice().sort().join(',');
    if (missingMember && syncKey && lastAutoSyncedKeyRef.current !== syncKey) {
      lastAutoSyncedKeyRef.current = syncKey;
      void syncMemberUidsAcrossWard(state.memberUids);
    }
  }, [bedsMemberSample, cloudUser?.role, isSessionActive, state.memberUids, syncMemberUidsAcrossWard]);

  return {
    ownerUid: state.ownerUid,
    memberUids: state.memberUids,
    beds: state.beds,
    session: state.session,
    history: state.history,
    movements: state.movements,
    masterDoctors: state.masterDoctors,
    securityPolicy: state.securityPolicy,
    loadingWard,
    syncError,
    isSaving,
    lastSavedAt,
    flushPendingSaves,
    reloadFromServer,
    updateSession,
    updateBedPatient,
    admitPatientToBed,
    dischargeBed,
    addManualMovement,
    removeMovement,
    transferBed,
    toggleBedVerification,
    updateReceiverNote,
    togglePatientTask,
    addPendingTask,
    toggleDpjpVisit,
    toggleConsultantVisit,
    completeShiftAndRotate,
    resetToBlankWard,
    importWardData,
    exportWardDataJson,
    updateSecurityPolicy,
    logAndAuthorizeExport,
    addMasterDoctor,
    updateMasterDoctor,
    toggleMasterDoctorStatus,
    syncMemberUidsAcrossWard,
  };
}
