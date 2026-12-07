import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BedDouble,
  ClipboardCheck,
  ClipboardList,
  Eye,
  EyeOff,
  FileText,
  LayoutGrid,
  Lock,
  LogOut,
  Search,
  ShieldCheck,
  Stethoscope,
  X,
} from 'lucide-react';
import { AuthGate } from './components/AuthGate';
import { BedCard } from './components/BedCard';
import { BedDetailDrawer } from './components/BedDetailDrawer';
import { DoctorSheetsView } from './components/DoctorSheetsView';
import { HandoverSessionPanel } from './components/HandoverSessionPanel';
import { KrsModal } from './components/KrsModal';
import { PendingActionsView } from './components/PendingActionsView';
import { ReportExportView } from './components/ReportExportView';
import { ScreenLockOverlay } from './components/ScreenLockOverlay';
import { SecurityAdminView } from './components/SecurityAdminView';
import { useAuth } from './hooks/useAuth';
import { useWardStore } from './hooks/useWardStore';
import { AppView, BedFilter, BedRecord, RoomType, TeamZone } from './types/handover';
import { computeDailyCensus, getNextShiftLabel } from './utils/ews';

export default function App() {
  const {
    firebaseUser,
    cloudUser,
    user,
    isLocked,
    lockScreen,
    logout,
    recordAuditEvent,
  } = useAuth();

  const {
    memberUids,
    beds,
    session,
    history,
    movements,
    masterDoctors,
    securityPolicy,
    loadingWard,
    syncError,
    isSaving,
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
  } = useWardStore({ firebaseUser, user, cloudUser, recordAuditEvent });

  const [activeView, setActiveView] = useState<AppView>('board');
  const [privacyMasked, setPrivacyMasked] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [teamFilter, setTeamFilter] = useState<'Semua' | TeamZone>('Semua');
  const [roomTypeFilter, setRoomTypeFilter] = useState<'Semua' | RoomType>('Semua');
  const [statusFilter, setStatusFilter] = useState<BedFilter>('semua');
  const [selectedBedNumber, setSelectedBedNumber] = useState<number | null>(null);
  const [krsModalState, setKrsModalState] = useState<{
    open: boolean;
    initialBedNumber?: number;
  }>({ open: false });
  const drawerFlushRef = useRef<(() => void) | null>(null);

  const handleSafeLockScreen = useCallback(() => {
    drawerFlushRef.current?.();
    lockScreen();
  }, [lockScreen]);

  const handleSafeLogout = useCallback(async () => {
    drawerFlushRef.current?.();
    await flushPendingSaves();
    await logout();
  }, [flushPendingSaves, logout]);

  useEffect(() => {
    setPrivacyMasked(securityPolicy.defaultPrivacyMask);
  }, [securityPolicy.defaultPrivacyMask, user?.id]);

  useEffect(() => {
    if (!user) {
      setActiveView('board');
      setSelectedBedNumber(null);
      setKrsModalState({ open: false });
    }
  }, [user]);

  useEffect(() => {
    if (!user || isLocked || securityPolicy.autoLockMinutes <= 0) return;

    const timeoutMs = securityPolicy.autoLockMinutes * 60 * 1000;
    let timerId = window.setTimeout(() => {
      handleSafeLockScreen();
    }, timeoutMs);

    const resetTimer = () => {
      window.clearTimeout(timerId);
      timerId = window.setTimeout(() => {
        handleSafeLockScreen();
      }, timeoutMs);
    };

    const events: (keyof WindowEventMap)[] = ['mousemove', 'keydown', 'mousedown', 'touchstart'];
    events.forEach((ev) => window.addEventListener(ev, resetTimer, { passive: true }));

    return () => {
      window.clearTimeout(timerId);
      events.forEach((ev) => window.removeEventListener(ev, resetTimer));
    };
  }, [user, isLocked, securityPolicy.autoLockMinutes, handleSafeLockScreen]);

  const selectedBed = useMemo(
    () => beds.find((b) => b.bedNumber === selectedBedNumber) || null,
    [beds, selectedBedNumber]
  );

  const occupiedBeds = useMemo(
    () => beds.filter((b) => b.occupied && b.patient),
    [beds]
  );

  const emptyBeds = useMemo(
    () => beds.filter((b) => !b.occupied),
    [beds]
  );

  const stats = useMemo(() => {
    const occupied = beds.filter((b) => b.occupied && b.patient);
    const critical = occupied.filter((b) => b.patient?.acuity === 'Kritis').length;
    const observation = occupied.filter((b) => b.patient?.acuity === 'Observasi').length;
    const verified = occupied.filter((b) => b.handover.verified).length;
    const unverified = occupied.length - verified;
    const pendingTaskCount = occupied.reduce(
      (sum, b) => sum + (b.patient?.sbar.pendingTasks.length || 0),
      0
    );
    const bedsWithPendingTasks = occupied.filter(
      (b) => (b.patient?.sbar.pendingTasks.length || 0) > 0
    ).length;
    const dpjpNotVisited = occupied.filter((b) => !b.patient?.dpjpVisited).length;
    const raberCount = occupied.filter((b) =>
      (b.patient?.consultants || []).some((c) => c.type === 'Rawat Bersama')
    ).length;
    const konsulanCount = occupied.filter((b) =>
      (b.patient?.consultants || []).some((c) => c.type === 'Konsulan')
    ).length;
    const vipOccupied = occupied.filter((b) => b.roomType === 'VIP').length;

    return {
      totalBeds: beds.length,
      occupiedCount: occupied.length,
      emptyCount: beds.length - occupied.length,
      critical,
      observation,
      verified,
      unverified,
      pendingTaskCount,
      bedsWithPendingTasks,
      dpjpNotVisited,
      raberCount,
      konsulanCount,
      vipOccupied,
    };
  }, [beds]);

  const dailyCensus = useMemo(
    () => computeDailyCensus(beds, movements, session.date),
    [beds, movements, session.date]
  );

  const filteredBeds = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return beds.filter((bed) => {
      if (teamFilter !== 'Semua' && bed.team !== teamFilter) return false;
      if (roomTypeFilter !== 'Semua' && bed.roomType !== roomTypeFilter) return false;

      if (statusFilter === 'terisi' && !bed.occupied) return false;
      if (statusFilter === 'kosong' && bed.occupied) return false;
      if (
        statusFilter === 'kritis' &&
        (!bed.occupied ||
          (bed.patient?.acuity !== 'Kritis' && bed.patient?.acuity !== 'Observasi'))
      ) {
        return false;
      }
      if (
        statusFilter === 'ada_tindakan' &&
        (!bed.occupied || (bed.patient?.sbar.pendingTasks.length || 0) === 0)
      ) {
        return false;
      }
      if (
        statusFilter === 'ada_raber' &&
        (!bed.occupied ||
          !(bed.patient?.consultants || []).some((c) => c.type === 'Rawat Bersama'))
      ) {
        return false;
      }
      if (
        statusFilter === 'ada_konsulan' &&
        (!bed.occupied ||
          !(bed.patient?.consultants || []).some((c) => c.type === 'Konsulan'))
      ) {
        return false;
      }
      if (
        statusFilter === 'belum_visite_dpjp' &&
        (!bed.occupied || bed.patient?.dpjpVisited)
      ) {
        return false;
      }
      if (statusFilter === 'belum_operan' && (!bed.occupied || bed.handover.verified)) {
        return false;
      }
      if (statusFilter === 'sudah_operan' && (!bed.occupied || !bed.handover.verified)) {
        return false;
      }

      if (!q) return true;
      const bedText = `${bed.bedCode} ${bed.roomLabel} ${bed.roomBedSlot} ${bed.team}`.toLowerCase();
      if (bedText.includes(q)) return true;
      if (!bed.patient) return false;
      const consultantText = (bed.patient.consultants || [])
        .map((c) => `${c.name} ${c.type}`)
        .join(' ');
      const patientText = `${bed.patient.name} ${bed.patient.mrn} ${bed.patient.diagnosis} ${bed.patient.dpjp} ${consultantText} ${bed.patient.sbar.ivAccess || ''} ${bed.patient.sbar.therapy || ''} ${bed.patient.sbar.pendingTasks.join(' ')}`.toLowerCase();
      return patientText.includes(q);
    });
  }, [beds, searchQuery, teamFilter, roomTypeFilter, statusFilter]);

  const groupedRooms = useMemo(() => {
    const roomMap = new Map<
      string,
      { roomLabel: string; roomType: RoomType; team: TeamZone; beds: BedRecord[] }
    >();

    for (const bed of filteredBeds) {
      const existing = roomMap.get(bed.roomLabel);
      if (existing) {
        existing.beds.push(bed);
      } else {
        roomMap.set(bed.roomLabel, {
          roomLabel: bed.roomLabel,
          roomType: bed.roomType,
          team: bed.team,
          beds: [bed],
        });
      }
    }

    return Array.from(roomMap.values());
  }, [filteredBeds]);

  const navItems: { id: AppView; label: string; mobileLabel: string; icon: React.ReactNode }[] = [
    {
      id: 'board',
      label: 'Papan Bed',
      mobileLabel: 'Papan',
      icon: <LayoutGrid className="w-5 h-5" />,
    },
    {
      id: 'tasks',
      label: `Tindakan (${stats.pendingTaskCount})`,
      mobileLabel: 'Tindakan',
      icon: <ClipboardList className="w-5 h-5" />,
    },
    {
      id: 'handover',
      label: 'Operan Sif',
      mobileLabel: 'Operan',
      icon: <ClipboardCheck className="w-5 h-5" />,
    },
    {
      id: 'doctors',
      label: 'Sheet Dokter',
      mobileLabel: 'Dokter',
      icon: <Stethoscope className="w-5 h-5" />,
    },
    {
      id: 'report',
      label: 'Laporan',
      mobileLabel: 'Laporan',
      icon: <FileText className="w-5 h-5" />,
    },
    {
      id: 'security',
      label: user?.role === 'owner' ? 'Keamanan' : 'Akun',
      mobileLabel: 'Keamanan',
      icon: <ShieldCheck className="w-5 h-5" />,
    },
  ];

  if (!firebaseUser || !user) {
    return <AuthGate />;
  }

  const canExport = user.role === 'owner' || securityPolicy.allowNurseExport;
  const canBackupJson = user.role === 'owner' || securityPolicy.allowNurseJsonBackup;

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      {/* Sticky Top Bar */}
      <header className="sticky top-0 z-30 h-[52px] md:h-16 bg-white/95 backdrop-blur-md border-b border-slate-200 no-print">
        <div className="max-w-7xl mx-auto h-full px-3 sm:px-6 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => setActiveView('board')}
            className="text-base sm:text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 cursor-pointer"
          >
            Ruangan Sakura
          </button>

          <nav className="hidden md:flex items-center gap-4 lg:gap-5 text-sm font-medium overflow-x-auto">
            {navItems.map((item) => {
              const isActive = activeView === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveView(item.id)}
                  className={`py-1.5 whitespace-nowrap shrink-0 transition-colors border-b-2 cursor-pointer ${
                    isActive
                      ? 'text-teal-800 border-teal-700 font-semibold'
                      : 'text-slate-600 border-transparent hover:text-slate-900'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setPrivacyMasked((v) => !v)}
              title={
                privacyMasked
                  ? 'Mode Privasi Aktif: Nama & No. RM pasien disamarkan'
                  : 'Mode Privasi Mati: Tampilkan identitas pasien penuh'
              }
              className={`min-h-[36px] px-2.5 py-1.5 rounded-xl border text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                privacyMasked
                  ? 'bg-amber-50 border-amber-300 text-amber-800'
                  : 'bg-white border-slate-300 text-slate-700 hover:bg-slate-50'
              }`}
            >
              {privacyMasked ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
              <span className="hidden sm:inline">{privacyMasked ? 'Tersamar' : 'Privasi'}</span>
            </button>

            <button
              type="button"
              onClick={handleSafeLockScreen}
              title="Kunci Layar Sekarang"
              className="min-h-[36px] px-2.5 py-1.5 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Lock className="w-3.5 h-3.5" />
              <span className="hidden lg:inline">Kunci</span>
            </button>

            <div className="hidden xl:flex flex-col text-right px-2 leading-tight">
              <span className="text-xs font-bold text-slate-900 max-w-[130px] truncate">
                {user.fullName}
              </span>
              <span className="text-[10px] font-medium text-teal-800">{user.position}</span>
            </div>

            {activeView !== 'handover' ? (
              <button
                type="button"
                onClick={() => setActiveView('handover')}
                className="hidden sm:inline-flex items-center min-h-[38px] px-3 py-1.5 rounded-xl bg-teal-700 text-white text-xs font-semibold hover:bg-teal-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Mulai Operan ({stats.unverified})
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setActiveView('board')}
                className="hidden sm:inline-flex items-center min-h-[38px] px-3 py-1.5 rounded-xl bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                Papan 33 Bed
              </button>
            )}

            <button
              type="button"
              onClick={() => void handleSafeLogout()}
              disabled={isSaving}
              title="Keluar Sesi (Data & Akun Tetap Tersimpan)"
              aria-label="Keluar Sesi"
              className="min-h-[36px] px-2.5 py-1.5 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-red-50 hover:text-red-700 hover:border-red-200 disabled:opacity-60 flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden lg:inline">{isSaving ? 'Menyimpan...' : 'Keluar'}</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Content Container */}
      <main className="flex-1 w-full max-w-7xl mx-auto px-4 sm:px-6 pt-4 sm:pt-6 pb-24 md:pb-10 space-y-5">
        {syncError && (
          <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs font-medium text-red-700 flex items-center justify-between gap-3 no-print">
            <span>{syncError}</span>
            <button
              type="button"
              onClick={() => void reloadFromServer()}
              className="px-3 py-1.5 rounded-lg border border-red-300 bg-white text-red-800 font-semibold hover:bg-red-50 shrink-0 cursor-pointer"
            >
              Muat Ulang Data
            </button>
          </div>
        )}

        {loadingWard && beds.every((b) => !b.occupied) && history.length === 0 ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center space-y-2">
            <ShieldCheck className="w-8 h-8 text-teal-700 mx-auto animate-pulse" />
            <p className="text-sm font-semibold text-slate-800">
              Memuat data terproteksi Ruangan Sakura...
            </p>
          </div>
        ) : (
          <>
            {/* Compact Ward Context & 4-Column KPI Strip */}
            <section className="no-print space-y-3">
          <div>
            <h1 className="text-xl sm:text-2xl font-bold text-slate-900 tracking-tight text-balance">
              Serah Terima Keperawatan (SBAR) — Sakura 1–10 (30 Bed) & Sakura 11–13 (3 Bed)
            </h1>
            <p className="text-xs sm:text-sm text-slate-500 mt-0.5 leading-relaxed">
              Sif {session.shift} · {session.date} · Kashift:{' '}
              <span className="text-slate-700 font-medium">
                {session.kashift || 'Belum diisi'}
              </span>{' '}
              · Pelaksana:{' '}
              <span className="text-slate-700 font-medium">
                {[session.perawatPelaksana1, session.perawatPelaksana2]
                  .filter(Boolean)
                  .join(' & ') || 'Belum diisi'}
              </span>
              <span className="mx-1.5 text-slate-300 hidden sm:inline">|</span>
              <span className="block sm:inline">
                Sif Berikutnya ({getNextShiftLabel(session.shift)}): Kashift{' '}
                <span className="text-teal-800 font-medium">
                  {session.nextKashift || 'Belum diisi'}
                </span>{' '}
                · Pelaksana:{' '}
                <span className="text-teal-800 font-medium">
                  {[session.nextPerawatPelaksana1, session.nextPerawatPelaksana2]
                    .filter(Boolean)
                    .join(' & ') || 'Belum diisi'}
                </span>
              </span>
            </p>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <button
              type="button"
              onClick={() => setActiveView('report')}
              className="rounded-2xl border border-slate-200 bg-white hover:border-teal-300 p-3.5 sm:p-4 text-left transition-colors cursor-pointer"
            >
              <p className="text-xs text-slate-500 font-medium">
                Okupansi & Mutasi Harian
              </p>
              <p className="mt-1 text-xl sm:text-2xl font-bold font-mono tabular-nums text-slate-900">
                {stats.occupiedCount}
                <span className="text-sm font-normal text-slate-400"> / {stats.totalBeds}</span>
              </p>
              <p className="mt-0.5 text-xs text-slate-600 tabular-nums">
                <span className="font-semibold text-teal-800">MRS {dailyCensus.mrsCount}</span>
                {' · '}
                <span className="font-semibold text-amber-800">KRS {dailyCensus.krsCount}</span>
                {' · '}
                <span>{stats.emptyCount} kosong</span>
              </p>
            </button>

            <button
              type="button"
              onClick={() => setActiveView('tasks')}
              className="rounded-2xl border border-amber-200 bg-amber-50/30 hover:border-amber-300 p-3.5 sm:p-4 text-left transition-colors cursor-pointer"
            >
              <p className="text-xs text-amber-800 font-semibold">Tindakan Belum Selesai</p>
              <p className="mt-1 text-xl sm:text-2xl font-bold font-mono tabular-nums text-amber-800">
                {stats.pendingTaskCount}
              </p>
              <p className="mt-0.5 text-xs text-slate-600 tabular-nums">
                Di {stats.bedsWithPendingTasks} pasien · Ketuk untuk lihat
              </p>
            </button>

            <button
              type="button"
              onClick={() => setActiveView('doctors')}
              className="rounded-2xl border border-slate-200 bg-white hover:border-teal-300 p-3.5 sm:p-4 text-left transition-colors cursor-pointer"
            >
              <p className="text-xs text-slate-500 font-medium">Status Visite DPJP</p>
              <p className="mt-1 text-xl sm:text-2xl font-bold font-mono tabular-nums text-slate-900">
                {stats.occupiedCount - stats.dpjpNotVisited}
                <span className="text-sm font-normal text-slate-400"> / {stats.occupiedCount}</span>
              </p>
              <p className="mt-0.5 text-xs tabular-nums">
                <span className="text-amber-700 font-semibold">
                  {stats.dpjpNotVisited} belum visite DPJP
                </span>
              </p>
            </button>

            <div className="rounded-2xl border border-slate-200 bg-white p-3.5 sm:p-4">
              <p className="text-xs text-slate-500 font-medium">Progres Operan Sif</p>
              <p className="mt-1 text-xl sm:text-2xl font-bold font-mono tabular-nums text-teal-800">
                {stats.verified}
                <span className="text-sm font-normal text-slate-400"> / {stats.occupiedCount}</span>
              </p>
              <p className="mt-0.5 text-xs text-slate-500 tabular-nums">
                {stats.unverified} belum verifikasi · {stats.critical} Kritis
              </p>
            </div>
          </div>
        </section>

        {/* Active View Content */}
        {activeView === 'board' && (
          <section className="space-y-4">
            {/* Search & Filter Workspace Toolbar */}
            <div className="rounded-2xl border border-slate-200 bg-white p-3.5 sm:p-4 space-y-3">
              <div className="flex flex-col lg:flex-row gap-3">
                <div className="relative flex-1">
                  <Search
                    className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none"
                    aria-hidden="true"
                  />
                  <input
                    type="search"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Cari Sakura 1–13, Bed 1–3, Pasien, RM, Dokter..."
                    className="w-full min-h-[44px] pl-10 pr-9 py-2 rounded-xl border border-slate-300 text-sm focus:outline-none focus:border-teal-700"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      aria-label="Hapus pencarian"
                      className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-slate-700 cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>

                {/* Room Type Filter */}
                <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-xl overflow-x-auto">
                  {(
                    [
                      { id: 'Semua', label: 'Semua (13 Ruang)' },
                      { id: 'Reguler', label: 'Sakura 1–10 (3 Bed)' },
                      { id: 'VIP', label: 'Sakura 11–13 (1 Bed)' },
                    ] as const
                  ).map((rt) => (
                    <button
                      key={rt.id}
                      type="button"
                      onClick={() => setRoomTypeFilter(rt.id)}
                      className={`min-h-[38px] px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        roomTypeFilter === rt.id
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {rt.label}
                    </button>
                  ))}
                </div>

                {/* Team Zone Segmented Filter */}
                <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-xl overflow-x-auto">
                  {(['Semua', 'Tim A', 'Tim B', 'Tim C'] as const).map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setTeamFilter(t)}
                      className={`min-h-[38px] px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        teamFilter === t
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      {t === 'Semua' ? 'Semua Tim' : t}
                    </button>
                  ))}
                </div>
              </div>

              {/* Status Segmented Filter */}
              <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                {(
                  [
                    { id: 'semua', label: `Semua (${beds.length})` },
                    { id: 'terisi', label: `Terisi (${stats.occupiedCount})` },
                    { id: 'kosong', label: `Kosong (${stats.emptyCount})` },
                    {
                      id: 'belum_visite_dpjp',
                      label: `Belum Visite DPJP (${stats.dpjpNotVisited})`,
                    },
                    {
                      id: 'ada_raber',
                      label: `Pasien Raber (${stats.raberCount})`,
                    },
                    {
                      id: 'ada_konsulan',
                      label: `Pasien Konsulan (${stats.konsulanCount})`,
                    },
                    {
                      id: 'ada_tindakan',
                      label: `Ada Tindakan (${stats.bedsWithPendingTasks})`,
                    },
                    {
                      id: 'kritis',
                      label: `Kritis / Obs (${stats.critical + stats.observation})`,
                    },
                    { id: 'belum_operan', label: `Belum Operan (${stats.unverified})` },
                    { id: 'sudah_operan', label: `Terverifikasi (${stats.verified})` },
                  ] as const
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setStatusFilter(f.id)}
                    className={`min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-medium border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      statusFilter === f.id
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Grouped by Room: 10 Rooms (3 Beds each) + 3 VIP Rooms */}
            {groupedRooms.length === 0 ? (
              <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center">
                <BedDouble className="w-8 h-8 text-slate-400 mx-auto mb-2.5" />
                <p className="text-sm font-semibold text-slate-800">
                  Tidak ada tempat tidur yang cocok dengan filter
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setTeamFilter('Semua');
                    setRoomTypeFilter('Semua');
                    setStatusFilter('semua');
                  }}
                  className="mt-3 min-h-[44px] px-4 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
                >
                  Reset Semua Filter
                </button>
              </div>
            ) : (
              <div className="space-y-6">
                {groupedRooms.map((room) => (
                  <div key={room.roomLabel} className="space-y-2.5">
                    <div className="flex items-center justify-between border-b border-slate-200 pb-1.5">
                      <div className="flex items-center gap-2 text-sm">
                        <h2 className="font-bold text-slate-900">
                          {room.roomLabel}
                        </h2>
                        <span className="text-slate-300" aria-hidden="true">·</span>
                        <span className="text-xs text-slate-500">
                          {room.roomType === 'VIP'
                            ? 'Kamar 1 Bed'
                            : 'Kamar 3 Bed'}
                        </span>
                        <span className="text-slate-300" aria-hidden="true">·</span>
                        <span className="text-xs text-slate-500">{room.team}</span>
                      </div>
                      <span className="text-xs font-mono text-slate-500 tabular-nums">
                        {room.beds.filter((b) => b.occupied).length}/{room.beds.length} terisi
                      </span>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
                      {room.beds.map((bed) => (
                        <BedCard
                          key={bed.bedNumber}
                          bed={bed}
                          sessionDate={session.date}
                          privacyMasked={privacyMasked}
                          isSelected={selectedBedNumber === bed.bedNumber}
                          onSelect={(b) => setSelectedBedNumber(b.bedNumber)}
                          onQuickVerify={(num, next) => toggleBedVerification(num, next)}
                          onQuickToggleTask={(num, task) => togglePatientTask(num, task, true)}
                          onQuickToggleDpjpVisit={toggleDpjpVisit}
                          onQuickToggleConsultantVisit={toggleConsultantVisit}
                          onQuickAdmit={(b) => setSelectedBedNumber(b.bedNumber)}
                          onQuickKrs={(b) =>
                            setKrsModalState({ open: true, initialBedNumber: b.bedNumber })
                          }
                        />
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {activeView === 'tasks' && (
          <PendingActionsView
            beds={beds}
            sessionDate={session.date}
            privacyMasked={privacyMasked}
            onToggleTask={togglePatientTask}
            onAddTask={addPendingTask}
            onOpenBedDetail={(b) => setSelectedBedNumber(b.bedNumber)}
          />
        )}

        {activeView === 'handover' && (
          <HandoverSessionPanel
            beds={beds}
            session={session}
            movements={movements}
            onUpdateSession={updateSession}
            onToggleVerify={toggleBedVerification}
            onToggleTask={togglePatientTask}
            onToggleDpjpVisit={toggleDpjpVisit}
            onToggleConsultantVisit={toggleConsultantVisit}
            onOpenBedDetail={(b) => setSelectedBedNumber(b.bedNumber)}
            onCompleteShift={completeShiftAndRotate}
          />
        )}

        {activeView === 'doctors' && (
          <DoctorSheetsView
            beds={beds}
            session={session}
            masterDoctors={masterDoctors}
            isOwner={user.role === 'owner'}
            privacyMasked={privacyMasked}
            canExport={canExport}
            onAuthorizeExport={logAndAuthorizeExport}
            onToggleDpjpVisit={toggleDpjpVisit}
            onToggleConsultantVisit={toggleConsultantVisit}
            onOpenBedDetail={(b) => setSelectedBedNumber(b.bedNumber)}
            onAddMasterDoctor={addMasterDoctor}
            onUpdateMasterDoctor={updateMasterDoctor}
            onToggleMasterDoctorStatus={toggleMasterDoctorStatus}
          />
        )}

        {activeView === 'report' && (
          <ReportExportView
            beds={beds}
            session={session}
            history={history}
            movements={movements}
            privacyMasked={privacyMasked}
            canExport={canExport}
            canBackupJson={canBackupJson}
            onAuthorizeExport={logAndAuthorizeExport}
            onOpenKrsModal={() => setKrsModalState({ open: true })}
            onAddMovement={addManualMovement}
            onDischargeBed={(bedNum, reason) => {
              dischargeBed(bedNum, reason);
              if (selectedBedNumber === bedNum) setSelectedBedNumber(null);
            }}
            onRemoveMovement={removeMovement}
            onExportJson={exportWardDataJson}
            onImportJson={importWardData}
            onResetBlank={resetToBlankWard}
          />
        )}

        {activeView === 'security' && (
          <SecurityAdminView
            securityPolicy={securityPolicy}
            memberUids={memberUids}
            onUpdatePolicy={updateSecurityPolicy}
            onSyncMembers={syncMemberUidsAcrossWard}
            onImportLegacyJson={importWardData}
          />
        )}
          </>
        )}
      </main>

      {/* Mobile Fixed Bottom Navigation Bar */}
      <nav
        aria-label="Navigasi utama"
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 h-[60px] bg-white/95 backdrop-blur-md border-t border-slate-200 pb-safe no-print"
      >
        <div className="grid grid-cols-6 h-full">
          {navItems.map((item) => {
            const isActive = activeView === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveView(item.id)}
                className={`flex flex-col items-center justify-center gap-0.5 min-h-[44px] transition-colors cursor-pointer ${
                  isActive ? 'text-teal-800 font-semibold' : 'text-slate-500'
                }`}
              >
                {item.icon}
                <span className="text-[10px] tracking-tight whitespace-nowrap">
                  {item.mobileLabel}
                </span>
              </button>
            );
          })}
        </div>
      </nav>

      {selectedBed && (
        <BedDetailDrawer
          bed={selectedBed}
          sessionDate={session.date}
          emptyBeds={emptyBeds}
          masterDoctors={masterDoctors}
          nurseTeamLabel={
            [
              `Sif ${getNextShiftLabel(session.shift)}`,
              session.nextKashift ? `Kashift: ${session.nextKashift}` : '',
              session.nextPerawatPelaksana1,
              session.nextPerawatPelaksana2,
            ]
              .filter(Boolean)
              .join(' · ')
          }
          flushRef={drawerFlushRef}
          onClose={() => setSelectedBedNumber(null)}
          onAdmitPatient={admitPatientToBed}
          onSavePatient={(bedNum, updated, note) =>
            updateBedPatient(bedNum, updated, undefined, note)
          }
          onToggleVerify={toggleBedVerification}
          onDischarge={(bedNum, reason) => {
            dischargeBed(bedNum, reason);
            setSelectedBedNumber(null);
          }}
          onTransfer={transferBed}
        />
      )}

      {krsModalState.open && (
        <KrsModal
          occupiedBeds={occupiedBeds}
          initialBedNumber={krsModalState.initialBedNumber}
          sessionDate={session.date}
          onClose={() => setKrsModalState({ open: false })}
          onConfirmKrs={(bedNum, reason) => {
            dischargeBed(bedNum, reason);
            if (selectedBedNumber === bedNum) setSelectedBedNumber(null);
          }}
        />
      )}

      {isLocked && <ScreenLockOverlay />}
    </div>
  );
}
