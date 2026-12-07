import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  ShieldAlert,
} from 'lucide-react';
import {
  BedRecord,
  DoctorRoleType,
  PatientMovementEntry,
  ShiftSession,
  ShiftType,
} from '../types/handover';
import {
  calculateEwsScore,
  computeDailyCensus,
  formatDateId,
  formatHospitalDays,
  getNextShiftLabel,
  validateSbarCompleteness,
} from '../utils/ews';

interface HandoverSessionPanelProps {
  beds: BedRecord[];
  session: ShiftSession;
  movements: PatientMovementEntry[];
  onUpdateSession: (patch: Partial<ShiftSession>) => void;
  onToggleVerify: (bedNumber: number, verified: boolean, receiverNote?: string) => void;
  onToggleTask: (bedNumber: number, taskText: string, markDone: boolean) => void;
  onToggleDpjpVisit: (bedNumber: number, visited: boolean) => void;
  onToggleConsultantVisit: (
    bedNumber: number,
    doctorName: string,
    role: DoctorRoleType,
    visited: boolean
  ) => void;
  onOpenBedDetail: (bed: BedRecord) => void;
  onCompleteShift: () => void;
}

export const HandoverSessionPanel: React.FC<HandoverSessionPanelProps> = ({
  beds,
  session,
  movements,
  onUpdateSession,
  onToggleVerify,
  onToggleTask,
  onToggleDpjpVisit,
  onToggleConsultantVisit,
  onOpenBedDetail,
  onCompleteShift,
}) => {
  const [sortMode, setSortMode] = useState<'priority' | 'bed_order'>('priority');
  const [confirmComplete, setConfirmComplete] = useState(false);
  const [quickNote, setQuickNote] = useState<Record<number, string>>({});

  const dailyCensus = useMemo(
    () => computeDailyCensus(beds, movements, session.date),
    [beds, movements, session.date]
  );

  const occupiedBeds = useMemo(
    () => beds.filter((b) => b.occupied && b.patient),
    [beds]
  );

  const verifiedCount = useMemo(
    () => occupiedBeds.filter((b) => b.handover.verified).length,
    [occupiedBeds]
  );

  const totalPendingTasks = useMemo(
    () =>
      occupiedBeds.reduce(
        (sum, b) => sum + (b.patient?.sbar.pendingTasks.length || 0),
        0
      ),
    [occupiedBeds]
  );

  const incompleteSbarCount = useMemo(
    () =>
      occupiedBeds.filter((b) => !validateSbarCompleteness(b.patient!).isComplete)
        .length,
    [occupiedBeds]
  );

  const unverifiedCriticalCount = useMemo(
    () =>
      occupiedBeds.filter(
        (b) => b.patient?.acuity === 'Kritis' && !b.handover.verified
      ).length,
    [occupiedBeds]
  );

  const orderedBeds = useMemo(() => {
    const list = [...occupiedBeds];
    if (sortMode === 'bed_order') {
      return list.sort((a, b) => a.bedNumber - b.bedNumber);
    }
    const acuityRank = { Kritis: 0, Observasi: 1, Stabil: 2 };
    return list.sort((a, b) => {
      if (a.handover.verified !== b.handover.verified) {
        return a.handover.verified ? 1 : -1;
      }
      const rankDiff =
        acuityRank[a.patient!.acuity] - acuityRank[b.patient!.acuity];
      if (rankDiff !== 0) return rankDiff;
      return a.bedNumber - b.bedNumber;
    });
  }, [occupiedBeds, sortMode]);

  const progressPct =
    occupiedBeds.length > 0
      ? Math.round((verifiedCount / occupiedBeds.length) * 100)
      : 0;

  return (
    <div className="space-y-6">
      {/* Shift Metadata & Sign-Off Setup */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-4">
          <div>
            <h2 className="text-lg font-bold text-slate-900">
              Sesi Serah Terima Sif — Ruangan Sakura
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Lengkapi identitas 1 Kashift & 2 Perawat Pelaksana untuk sif berjalan maupun sif berikutnya, cek visite dokter & tindakan belum dilakukan ({totalPendingTasks} tindakan), lalu verifikasi setiap bed.
            </p>
          </div>
          <div className="text-left sm:text-right font-mono tabular-nums">
            <span className="text-2xl font-bold text-teal-800">
              {verifiedCount}/{occupiedBeds.length}
            </span>
            <span className="block text-xs text-slate-500 font-sans">
              Pasien terverifikasi ({progressPct}%)
            </span>
          </div>
        </div>

        <div className="w-full h-2.5 bg-slate-100 rounded-full overflow-hidden">
          <div
            className="h-full bg-teal-700 transition-all duration-300"
            style={{ width: `${progressPct}%` }}
          />
        </div>

        {/* Sensus Harian Pasien (Terisi, MRS, KRS, Kosong) */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2.5">
            <span className="text-[11px] font-medium text-slate-500 block">
              Pasien Terisi
            </span>
            <span className="text-base font-bold font-mono text-slate-900 tabular-nums">
              {occupiedBeds.length} / 33
            </span>
          </div>
          <div className="rounded-xl border border-teal-200 bg-teal-50/40 px-3 py-2.5">
            <span className="text-[11px] font-medium text-teal-800 block">
              Pasien Masuk (MRS)
            </span>
            <span className="text-base font-bold font-mono text-teal-900 tabular-nums">
              +{dailyCensus.mrsCount}
            </span>
          </div>
          <div className="rounded-xl border border-amber-200 bg-amber-50/40 px-3 py-2.5">
            <span className="text-[11px] font-medium text-amber-800 block">
              Pasien Keluar (KRS)
            </span>
            <span className="text-base font-bold font-mono text-amber-900 tabular-nums">
              -{dailyCensus.krsCount}
            </span>
          </div>
          <div className="rounded-xl border border-slate-200 bg-slate-50/70 px-3 py-2.5">
            <span className="text-[11px] font-medium text-slate-500 block">
              Bed Kosong Tersedia
            </span>
            <span className="text-base font-bold font-mono text-slate-900 tabular-nums">
              {33 - occupiedBeds.length} Bed
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Tanggal
            </label>
            <input
              type="date"
              value={session.date}
              onChange={(e) => onUpdateSession({ date: e.target.value })}
              className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-slate-300 text-sm font-mono focus:outline-none focus:border-teal-700"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Sif Berjalan
            </label>
            <select
              value={session.shift}
              onChange={(e) => onUpdateSession({ shift: e.target.value as ShiftType })}
              className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white focus:outline-none focus:border-teal-700"
            >
              <option value="Pagi">Pagi (07.00–14.00)</option>
              <option value="Sore">Sore (14.00–21.00)</option>
              <option value="Malam">Malam (21.00–07.00)</option>
            </select>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          {/* Tim Perawat Shift Berjalan */}
          <div className="rounded-xl border border-slate-200 bg-slate-50/60 p-3.5 space-y-2.5">
            <p className="text-xs font-bold text-slate-900">
              Perawat Sif Berjalan — Sif {session.shift} (Pemberi Operan)
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Kashift (1 Orang)
                </label>
                <input
                  type="text"
                  value={session.kashift}
                  onChange={(e) => onUpdateSession({ kashift: e.target.value })}
                  placeholder="Nama Kashift..."
                  className="w-full min-h-[42px] px-3 py-1.5 rounded-xl border border-slate-300 bg-white text-xs focus:outline-none focus:border-teal-700"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Perawat Pelaksana 1
                </label>
                <input
                  type="text"
                  value={session.perawatPelaksana1}
                  onChange={(e) => onUpdateSession({ perawatPelaksana1: e.target.value })}
                  placeholder="Nama Pelaksana 1..."
                  className="w-full min-h-[42px] px-3 py-1.5 rounded-xl border border-slate-300 bg-white text-xs focus:outline-none focus:border-teal-700"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Perawat Pelaksana 2
                </label>
                <input
                  type="text"
                  value={session.perawatPelaksana2}
                  onChange={(e) => onUpdateSession({ perawatPelaksana2: e.target.value })}
                  placeholder="Nama Pelaksana 2..."
                  className="w-full min-h-[42px] px-3 py-1.5 rounded-xl border border-slate-300 bg-white text-xs focus:outline-none focus:border-teal-700"
                />
              </div>
            </div>
          </div>

          {/* Tim Perawat Shift Berikutnya */}
          <div className="rounded-xl border border-teal-200 bg-teal-50/40 p-3.5 space-y-2.5">
            <p className="text-xs font-bold text-teal-900">
              Perawat Sif Berikutnya — Sif {getNextShiftLabel(session.shift)} (Penerima Operan)
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div>
                <label className="block text-[11px] font-semibold text-teal-900 mb-1">
                  Kashift (1 Orang)
                </label>
                <input
                  type="text"
                  value={session.nextKashift}
                  onChange={(e) => onUpdateSession({ nextKashift: e.target.value })}
                  placeholder="Nama Kashift..."
                  className="w-full min-h-[42px] px-3 py-1.5 rounded-xl border border-teal-200 bg-white text-xs focus:outline-none focus:border-teal-700"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-teal-900 mb-1">
                  Perawat Pelaksana 1
                </label>
                <input
                  type="text"
                  value={session.nextPerawatPelaksana1}
                  onChange={(e) => onUpdateSession({ nextPerawatPelaksana1: e.target.value })}
                  placeholder="Nama Pelaksana 1..."
                  className="w-full min-h-[42px] px-3 py-1.5 rounded-xl border border-teal-200 bg-white text-xs focus:outline-none focus:border-teal-700"
                />
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-teal-900 mb-1">
                  Perawat Pelaksana 2
                </label>
                <input
                  type="text"
                  value={session.nextPerawatPelaksana2}
                  onChange={(e) => onUpdateSession({ nextPerawatPelaksana2: e.target.value })}
                  placeholder="Nama Pelaksana 2..."
                  className="w-full min-h-[42px] px-3 py-1.5 rounded-xl border border-teal-200 bg-white text-xs focus:outline-none focus:border-teal-700"
                />
              </div>
            </div>
          </div>
        </div>

        <div>
          <label className="block text-xs font-semibold text-slate-700 mb-1">
            Catatan Umum Ruangan / Ketersediaan Alat & Logistik
          </label>
          <textarea
            rows={2}
            value={session.generalWardNote}
            onChange={(e) => onUpdateSession({ generalWardNote: e.target.value })}
            placeholder="Catatan bed kosong, stok oksigen, alat rusak, pasien rencana pulang/operasi..."
            className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm focus:outline-none focus:border-teal-700"
          />
        </div>

        {(unverifiedCriticalCount > 0 || incompleteSbarCount > 0) && (
          <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 flex items-start gap-2.5 text-xs text-amber-900">
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <div className="space-y-0.5">
              <p className="font-semibold">Pemeriksaan Anti-Kesalahan Operan:</p>
              {unverifiedCriticalCount > 0 && (
                <p>
                  • Masih ada <strong>{unverifiedCriticalCount} pasien Kritis</strong> yang belum diverifikasi.
                </p>
              )}
              {incompleteSbarCount > 0 && (
                <p>
                  • Terdapat <strong>{incompleteSbarCount} pasien</strong> dengan kolom SBAR/Alergi yang belum lengkap.
                </p>
              )}
            </div>
          </div>
        )}

        <div className="pt-2 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-xl">
            <button
              type="button"
              onClick={() => setSortMode('priority')}
              className={`min-h-[38px] px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                sortMode === 'priority'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Urutkan: Belum Operan & Kritis
            </button>
            <button
              type="button"
              onClick={() => setSortMode('bed_order')}
              className={`min-h-[38px] px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                sortMode === 'bed_order'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Urutkan: Sakura 1–13
            </button>
          </div>

          {!confirmComplete ? (
            <button
              type="button"
              onClick={() => setConfirmComplete(true)}
              className="min-h-[44px] px-5 py-2 rounded-xl bg-slate-900 text-white text-xs font-semibold hover:bg-teal-800 flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <ClipboardCheck className="w-4 h-4" />
              <span>Tutup Sif & Arsipkan Operan</span>
            </button>
          ) : (
            <div className="flex flex-wrap items-center gap-2 bg-teal-50 border border-teal-200 p-2 rounded-xl">
              <span className="text-xs font-medium text-teal-900 px-1">
                Arsipkan sif {session.shift} & lanjut sif berikutnya?
              </span>
              <button
                type="button"
                onClick={() => {
                  onCompleteShift();
                  setConfirmComplete(false);
                }}
                className="min-h-[38px] px-3.5 py-1.5 rounded-lg bg-teal-700 text-white text-xs font-semibold hover:bg-teal-800 cursor-pointer"
              >
                Ya, Selesaikan Sif
              </button>
              <button
                type="button"
                onClick={() => setConfirmComplete(false)}
                className="min-h-[38px] px-3 py-1.5 rounded-lg bg-white border border-slate-300 text-xs font-medium text-slate-700 cursor-pointer"
              >
                Batal
              </button>
            </div>
          )}
        </div>
      </section>

      {/* Guided Bed-by-Bed Handover List */}
      {orderedBeds.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center">
          <p className="text-sm font-semibold text-slate-700">
            Belum ada pasien terisi di Ruangan Sakura.
          </p>
          <p className="text-xs text-slate-500 mt-1">
            Tambahkan pasien dari Papan Bed untuk memulai operan sif.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {orderedBeds.map((bed) => {
            const p = bed.patient!;
            const ews = calculateEwsScore(p.vitals, p.consciousness);
            const noteVal =
              quickNote[bed.bedNumber] !== undefined
                ? quickNote[bed.bedNumber]
                : bed.handover.receiverNote;

            return (
              <div
                key={bed.bedNumber}
                className={`rounded-2xl border p-4 sm:p-5 transition-colors ${
                  bed.handover.verified
                    ? 'border-emerald-200 bg-emerald-50/20'
                    : p.acuity === 'Kritis'
                      ? 'border-red-200 bg-red-50/30'
                      : 'border-slate-200 bg-white'
                }`}
              >
                <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                  <div className="space-y-2.5 flex-1 min-w-0">
                    {/* Header Metadata */}
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                      <span className="font-mono font-bold text-slate-900 tabular-nums">
                        {bed.roomLabel} · {bed.bedCode}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{bed.team}</span>
                      <span aria-hidden="true">·</span>
                      <span
                        className={
                          p.acuity === 'Kritis'
                            ? 'text-red-700 font-semibold'
                            : p.acuity === 'Observasi'
                              ? 'text-amber-700 font-semibold'
                              : 'text-emerald-700 font-medium'
                        }
                      >
                        {p.acuity} (EWS {ews.score})
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        TD {p.vitals.systolic}/{p.vitals.diastolic} · N {p.vitals.heartRate} · S {p.vitals.temperature.toFixed(1)}°C · SpO2 {p.vitals.spo2}%
                      </span>
                    </div>

                    <div>
                      <h3 className="text-base font-bold text-slate-900">
                        {p.name}{' '}
                        <span className="text-xs font-normal text-slate-500 font-mono">
                          ({p.mrn} · {p.age}th/{p.gender})
                        </span>
                      </h3>
                      <p className="text-xs text-slate-600 mt-0.5 tabular-nums">
                        Masuk: {formatDateId(p.admittedDate)} ·{' '}
                        <span className="font-semibold text-teal-800">
                          {formatHospitalDays(p.admittedDate, session.date)}
                        </span>
                      </p>
                      <p className="text-xs font-medium text-slate-700 mt-0.5">
                        {p.diagnosis}
                      </p>
                    </div>

                    {/* Checklist Visite DPJP & Konsulan / Rawat Bersama */}
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => onToggleDpjpVisit(bed.bedNumber, !p.dpjpVisited)}
                        className={`px-2.5 py-1.5 rounded-lg border text-xs flex items-center gap-2 cursor-pointer ${
                          p.dpjpVisited
                            ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                            : 'bg-slate-50 border-slate-200 text-slate-800 hover:bg-slate-100'
                        }`}
                      >
                        <span
                          className={`w-3.5 h-3.5 rounded-xs flex items-center justify-center shrink-0 ${
                            p.dpjpVisited
                              ? 'bg-emerald-700 text-white'
                              : 'border border-slate-400 bg-white'
                          }`}
                        >
                          {p.dpjpVisited && <Check className="w-2.5 h-2.5" />}
                        </span>
                        <span>
                          <strong>DPJP:</strong> {p.dpjp} (
                          <span className={p.dpjpVisited ? 'text-emerald-700 font-semibold' : 'text-amber-700 font-semibold'}>
                            {p.dpjpVisited ? 'Sudah Visite' : 'Belum Visite'}
                          </span>
                          )
                        </span>
                      </button>

                      {(p.consultants || []).map((c, idx) => (
                        <button
                          key={`${bed.bedNumber}-hcons-${idx}`}
                          type="button"
                          onClick={() =>
                            onToggleConsultantVisit(bed.bedNumber, c.name, c.type, !c.visited)
                          }
                          title={
                            c.type === 'Konsulan' && !c.visited
                              ? 'Klik saat sudah visite untuk langsung menghapus nama dokter konsulan'
                              : undefined
                          }
                          className={`px-2.5 py-1.5 rounded-lg border text-xs flex items-center gap-2 cursor-pointer ${
                            c.visited
                              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                              : 'bg-slate-50 border-slate-200 text-slate-800 hover:bg-slate-100'
                          }`}
                        >
                          <span
                            className={`w-3.5 h-3.5 rounded-xs flex items-center justify-center shrink-0 ${
                              c.visited
                                ? 'bg-emerald-700 text-white'
                                : 'border border-slate-400 bg-white'
                            }`}
                          >
                            {c.visited && <Check className="w-2.5 h-2.5" />}
                          </span>
                          <span>
                            <strong>{c.type}:</strong> {c.name} (
                            <span className={c.visited ? 'text-emerald-700 font-semibold' : 'text-amber-700 font-semibold'}>
                              {c.visited ? 'Sudah Visite' : 'Belum Visite'}
                            </span>
                            )
                          </span>
                        </button>
                      ))}
                    </div>

                    {(p.safety.hasAllergy || p.safety.fallRisk === 'Tinggi' || p.safety.npoStatus || p.safety.highAlertMeds) && (
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-semibold text-red-700">
                        <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                        {p.safety.hasAllergy && <span>Alergi: {p.safety.allergyNote}</span>}
                        {p.safety.fallRisk === 'Tinggi' && <span>Risiko Jatuh Tinggi</span>}
                        {p.safety.npoStatus && <span>Puasa (NPO)</span>}
                        {p.safety.highAlertMeds && <span>{p.safety.highAlertNote || 'Obat High-Alert'}</span>}
                      </div>
                    )}

                    {/* Tindakan Belum Dilakukan */}
                    {p.sbar.pendingTasks.length > 0 && (
                      <div className="p-3 rounded-xl bg-amber-50/70 border border-amber-200 space-y-1.5">
                        <p className="text-xs font-bold text-amber-900 flex items-center gap-1.5">
                          <Clock className="w-3.5 h-3.5 shrink-0" />
                          <span>
                            Tindakan Dioperkan ke Sif Berikutnya (Belum Dilakukan):
                          </span>
                        </p>
                        <div className="space-y-1">
                          {p.sbar.pendingTasks.map((task, idx) => (
                            <button
                              key={`${bed.bedNumber}-handover-task-${idx}`}
                              type="button"
                              onClick={() => onToggleTask(bed.bedNumber, task, true)}
                              className="w-full text-left px-2.5 py-1.5 rounded-lg bg-white border border-amber-200 hover:bg-amber-50 text-xs font-medium text-slate-800 flex items-center gap-2.5 cursor-pointer"
                            >
                              <span className="w-4 h-4 rounded-xs border-2 border-amber-600 shrink-0" />
                              <span>{task}</span>
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Structured SBAR Compact Grid */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 pt-1 text-xs leading-relaxed">
                      <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-100">
                        <span className="font-bold text-slate-900">S (Situation): </span>
                        <span className="text-slate-700">{p.sbar.situation}</span>
                      </div>
                      <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-100">
                        <span className="font-bold text-slate-900">B (Background): </span>
                        <span className="text-slate-700">{p.sbar.background}</span>
                      </div>
                      <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-100">
                        <span className="font-bold text-slate-900">A (Assessment): </span>
                        <span className="text-slate-700">{p.sbar.assessment}</span>
                      </div>
                      <div className="p-2.5 rounded-xl bg-teal-50/50 border border-teal-100">
                        <span className="font-bold text-teal-900">R (Recommendation): </span>
                        <span className="text-slate-800">{p.sbar.recommendation}</span>
                      </div>
                      <div className="md:col-span-2 p-2.5 rounded-xl bg-slate-50 border border-slate-100 grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <div>
                          <span className="font-bold text-teal-800">Infus: </span>
                          <span className="text-slate-800">
                            {p.sbar.ivAccess?.trim() || '-'}
                          </span>
                        </div>
                        <div>
                          <span className="font-bold text-slate-900">Terapi yang Diberikan: </span>
                          <span className="text-slate-800 whitespace-pre-line">
                            {p.sbar.therapy?.trim() || '-'}
                          </span>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Right Side Verification Controls */}
                  <div className="lg:w-72 shrink-0 flex flex-col justify-between gap-2.5 pt-2 lg:pt-0 lg:border-l lg:border-slate-100 lg:pl-4">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                        Catatan Verifikasi Penerima
                      </label>
                      <input
                        type="text"
                        value={noteVal}
                        onChange={(e) =>
                          setQuickNote((prev) => ({
                            ...prev,
                            [bed.bedNumber]: e.target.value,
                          }))
                        }
                        placeholder="Misal: Gelang & infus sesuai..."
                        className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-300 text-xs bg-white focus:outline-none focus:border-teal-700"
                      />
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => onOpenBedDetail(bed)}
                        className="min-h-[44px] px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 flex items-center gap-1 whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <span>Edit SBAR</span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          onToggleVerify(
                            bed.bedNumber,
                            !bed.handover.verified,
                            noteVal
                          )
                        }
                        className={`flex-1 min-h-[44px] px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer ${
                          bed.handover.verified
                            ? 'bg-emerald-700 text-white hover:bg-emerald-800'
                            : 'bg-teal-700 text-white hover:bg-teal-800'
                        }`}
                      >
                        <CheckCircle2 className="w-4 h-4 shrink-0" />
                        <span>
                          {bed.handover.verified ? 'Terverifikasi' : 'Verifikasi'}
                        </span>
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
