import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Check,
  Copy,
  Database,
  FileDown,
  FileSpreadsheet,
  Printer,
  Stethoscope,
} from 'lucide-react';
import {
  BedRecord,
  DoctorRoleType,
  MasterDoctor,
  MasterDoctorStatus,
  ShiftSession,
} from '../types/handover';
import {
  buildDoctorSheetWhatsApp,
  calculateEwsScore,
  DoctorSheetGroup,
  DoctorSheetRole,
  formatDateId,
  formatHospitalDays,
  formatTimeId,
  groupBedsByDoctor,
} from '../utils/ews';
import { exportDoctorSheetsToExcel, exportDoctorSheetsToPdf } from '../utils/exportReports';
import { maskMrn, maskPatientName } from '../utils/privacy';
import { MasterDoctorManager } from './MasterDoctorManager';

type RoleFilterOption = 'Semua' | DoctorSheetRole | 'Raber & Konsulan';

function matchesRoleFilter(role: DoctorSheetRole, filter: RoleFilterOption): boolean {
  if (filter === 'Semua') return true;
  if (filter === 'Raber & Konsulan') {
    return role === 'Konsulan' || role === 'Rawat Bersama';
  }
  return role === filter;
}

interface DoctorSheetsViewProps {
  beds: BedRecord[];
  session: ShiftSession;
  masterDoctors: MasterDoctor[];
  isOwner: boolean;
  privacyMasked?: boolean;
  canExport?: boolean;
  onAuthorizeExport?: (format: string) => Promise<{ ok: boolean; error?: string }>;
  onToggleDpjpVisit: (bedNumber: number, visited: boolean) => void;
  onToggleConsultantVisit: (
    bedNumber: number,
    doctorName: string,
    role: DoctorRoleType,
    visited: boolean
  ) => void;
  onOpenBedDetail: (bed: BedRecord) => void;
  onAddMasterDoctor: (input: {
    fullName: string;
    specialty: string;
    doctorCode?: string;
  }) => Promise<{ ok: boolean; error?: string; doctor?: MasterDoctor }>;
  onUpdateMasterDoctor: (
    id: string,
    patch: { fullName: string; specialty: string; status: MasterDoctorStatus }
  ) => Promise<{ ok: boolean; error?: string }>;
  onToggleMasterDoctorStatus: (
    id: string,
    nextStatus: MasterDoctorStatus
  ) => Promise<{ ok: boolean; error?: string }>;
}

export const DoctorSheetsView: React.FC<DoctorSheetsViewProps> = ({
  beds,
  session,
  masterDoctors,
  isOwner,
  privacyMasked = false,
  canExport = true,
  onAuthorizeExport,
  onToggleDpjpVisit,
  onToggleConsultantVisit,
  onOpenBedDetail,
  onAddMasterDoctor,
  onUpdateMasterDoctor,
  onToggleMasterDoctorStatus,
}) => {
  const [subTab, setSubTab] = useState<'sheets' | 'master'>('sheets');
  const doctorGroups = useMemo(() => groupBedsByDoctor(beds), [beds]);
  const [selectedDoctor, setSelectedDoctor] = useState<string>('ALL');
  const [roleFilter, setRoleFilter] = useState<RoleFilterOption>('Semua');
  const [visitFilter, setVisitFilter] = useState<'Semua' | 'Belum' | 'Sudah'>('Semua');
  const [copiedDoctor, setCopiedDoctor] = useState<string | null>(null);
  const [exportDeniedMsg, setExportDeniedMsg] = useState<string | null>(null);
  const activeDoctorCount = useMemo(
    () => masterDoctors.filter((d) => d.status === 'Aktif').length,
    [masterDoctors]
  );

  const roleFilteredGroups = useMemo(() => {
    return doctorGroups
      .map((g) => {
        const filteredEntries = g.entries.filter((e) => {
          if (!matchesRoleFilter(e.role, roleFilter)) return false;
          if (visitFilter === 'Belum' && e.visited) return false;
          if (visitFilter === 'Sudah' && !e.visited) return false;
          return true;
        });
        return {
          ...g,
          entries: filteredEntries,
        };
      })
      .filter((g) => g.entries.length > 0);
  }, [doctorGroups, roleFilter, visitFilter]);

  useEffect(() => {
    if (
      selectedDoctor !== 'ALL' &&
      !roleFilteredGroups.some((g) => g.doctorName === selectedDoctor)
    ) {
      setSelectedDoctor('ALL');
    }
  }, [roleFilteredGroups, selectedDoctor]);

  const visibleGroups = useMemo(() => {
    return selectedDoctor === 'ALL'
      ? roleFilteredGroups
      : roleFilteredGroups.filter((g) => g.doctorName === selectedDoctor);
  }, [roleFilteredGroups, selectedDoctor]);

  const authorize = async (format: string): Promise<boolean> => {
    setExportDeniedMsg(null);
    if (!canExport) {
      setExportDeniedMsg('Ekspor sheet dokter dibatasi oleh Owner demi kerahasiaan pasien.');
      return false;
    }
    if (onAuthorizeExport) {
      const res = await onAuthorizeExport(format);
      if (!res.ok) {
        setExportDeniedMsg(res.error || 'Ekspor dibatasi oleh kebijakan Owner.');
        return false;
      }
    }
    return true;
  };

  const handleCopyDoctorSheet = async (group: DoctorSheetGroup) => {
    if (!(await authorize(`WhatsApp Sheet Dokter (${group.doctorName})`))) return;
    const text = buildDoctorSheetWhatsApp(group, session);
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
    setCopiedDoctor(group.doctorName);
    setTimeout(() => setCopiedDoctor(null), 2500);
  };

  const tabSwitcher = (
    <div className="flex items-center gap-1.5 p-1 bg-slate-100 rounded-xl w-fit max-w-full overflow-x-auto no-print">
      <button
        type="button"
        onClick={() => setSubTab('sheets')}
        className={`min-h-[40px] px-3.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
          subTab === 'sheets'
            ? 'bg-white text-slate-900 shadow-xs'
            : 'text-slate-600 hover:text-slate-900'
        }`}
      >
        <Stethoscope className="w-4 h-4" />
        <span>Sheet Visite Dokter ({doctorGroups.length})</span>
      </button>
      <button
        type="button"
        onClick={() => setSubTab('master')}
        className={`min-h-[40px] px-3.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-2 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
          subTab === 'master'
            ? 'bg-white text-slate-900 shadow-xs'
            : 'text-slate-600 hover:text-slate-900'
        }`}
      >
        <Database className="w-4 h-4" />
        <span>MASTER_DOKTER ({activeDoctorCount} Aktif)</span>
      </button>
    </div>
  );

  if (subTab === 'master') {
    return (
      <div className="space-y-5">
        {tabSwitcher}
        <MasterDoctorManager
          doctors={masterDoctors}
          isOwner={isOwner}
          onAddDoctor={onAddMasterDoctor}
          onUpdateDoctor={onUpdateMasterDoctor}
          onToggleStatus={onToggleMasterDoctorStatus}
        />
      </div>
    );
  }

  if (doctorGroups.length === 0) {
    return (
      <div className="space-y-5">
        {tabSwitcher}
        <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center max-w-xl mx-auto">
          <Stethoscope className="w-8 h-8 text-slate-400 mx-auto mb-3" />
          <h2 className="text-base font-bold text-slate-900">
            Belum Ada Data Dokter DPJP / Konsulan / Rawat Bersama
          </h2>
          <p className="text-xs text-slate-500 mt-1">
            Tambahkan pasien terlebih dahulu pada Papan Bed untuk melihat sheet otomatis per dokter, atau buka tab Master Dokter untuk mengelola daftar dokter rumah sakit.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {tabSwitcher}
      {/* Selector & Toolbar */}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4 no-print">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-4">
          <div>
            <h2 className="text-lg font-bold text-slate-900">
              Sheet Dokter DPJP, Konsulan & Rawat Bersama
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Pantau status visite tiap dokter dan centang langsung saat DPJP, Konsulan, atau Dokter Rawat Bersama selesai visite.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 self-start sm:self-center shrink-0">
            <button
              type="button"
              disabled={!canExport}
              onClick={async () => {
                if (await authorize('Excel Sheet Dokter')) {
                  exportDoctorSheetsToExcel(visibleGroups, session);
                }
              }}
              className="min-h-[44px] px-3.5 py-2 rounded-xl bg-emerald-700 text-white text-xs font-semibold hover:bg-emerald-800 disabled:opacity-40 flex items-center gap-2 whitespace-nowrap cursor-pointer"
            >
              <FileSpreadsheet className="w-4 h-4" />
              <span>Unduh Excel (.xlsx)</span>
            </button>
            <button
              type="button"
              disabled={!canExport}
              onClick={async () => {
                if (await authorize('PDF Sheet Dokter')) {
                  exportDoctorSheetsToPdf(visibleGroups, session);
                }
              }}
              className="min-h-[44px] px-3.5 py-2 rounded-xl bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 disabled:opacity-40 flex items-center gap-2 whitespace-nowrap cursor-pointer"
            >
              <FileDown className="w-4 h-4" />
              <span>Unduh PDF (.pdf)</span>
            </button>
            <button
              type="button"
              disabled={!canExport}
              onClick={async () => {
                if (await authorize('Cetak Sheet Dokter')) {
                  window.print();
                }
              }}
              className="min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-300 bg-white text-slate-800 text-xs font-semibold hover:bg-slate-50 disabled:opacity-40 flex items-center gap-2 whitespace-nowrap cursor-pointer"
            >
              <Printer className="w-4 h-4" />
              <span>Cetak Sheet</span>
            </button>
          </div>
        </div>

        {exportDeniedMsg && (
          <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs font-medium text-red-700">
            {exportDeniedMsg}
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">
              Pilih Dokter
            </label>
            <select
              value={selectedDoctor}
              onChange={(e) => setSelectedDoctor(e.target.value)}
              className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-slate-300 bg-white text-sm font-medium text-slate-900 focus:outline-none focus:border-teal-700"
            >
              <option value="ALL">
                Semua Dokter Sesuai Filter ({roleFilteredGroups.length} Dokter)
              </option>
              {roleFilteredGroups.map((g) => {
                const visitedInView = g.entries.filter((e) => e.visited).length;
                return (
                  <option key={g.doctorName} value={g.doctorName}>
                    {g.doctorName} — Visite {visitedInView}/{g.entries.length}
                  </option>
                );
              })}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">
              Filter Pasien (DPJP / Raber / Konsulan)
            </label>
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-xl overflow-x-auto">
              {(
                [
                  { id: 'Semua', label: 'Semua' },
                  { id: 'DPJP', label: 'DPJP' },
                  { id: 'Rawat Bersama', label: 'Raber' },
                  { id: 'Konsulan', label: 'Konsulan' },
                  { id: 'Raber & Konsulan', label: 'Raber & Konsulan' },
                ] as const
              ).map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => setRoleFilter(r.id)}
                  className={`min-h-[36px] px-2.5 py-1 text-xs font-semibold rounded-lg whitespace-nowrap shrink-0 cursor-pointer ${
                    roleFilter === r.id
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {r.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">
              Filter Status Visite
            </label>
            <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-xl">
              {(
                [
                  { id: 'Semua', label: 'Semua' },
                  { id: 'Belum', label: 'Belum Visite' },
                  { id: 'Sudah', label: 'Sudah Visite' },
                ] as const
              ).map((vf) => (
                <button
                  key={vf.id}
                  type="button"
                  onClick={() => setVisitFilter(vf.id)}
                  className={`flex-1 min-h-[36px] px-2.5 py-1 text-xs font-semibold rounded-lg whitespace-nowrap cursor-pointer ${
                    visitFilter === vf.id
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {vf.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Quick Doctor Cards Overview */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 pt-1">
          {roleFilteredGroups.map((g) => {
            const isActive = selectedDoctor === g.doctorName;
            const visitedInView = g.entries.filter((e) => e.visited).length;
            const pendingVisits = g.entries.length - visitedInView;
            const dpjpViewCount = g.entries.filter((e) => e.role === 'DPJP').length;
            const consViewCount = g.entries.filter((e) => e.role === 'Konsulan').length;
            const raberViewCount = g.entries.filter((e) => e.role === 'Rawat Bersama').length;
            return (
              <button
                key={g.doctorName}
                type="button"
                onClick={() =>
                  setSelectedDoctor(isActive ? 'ALL' : g.doctorName)
                }
                className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                  isActive
                    ? 'border-teal-700 bg-teal-50/60'
                    : 'border-slate-200 bg-slate-50/70 hover:bg-white hover:border-slate-300'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <p className="text-sm font-bold text-slate-900 truncate">
                    {g.doctorName}
                  </p>
                  <span
                    className={`text-xs font-mono font-semibold shrink-0 tabular-nums ${
                      pendingVisits === 0 ? 'text-emerald-700' : 'text-amber-700'
                    }`}
                  >
                    {visitedInView}/{g.entries.length} Visite
                  </span>
                </div>
                <p className="text-xs text-slate-600 mt-0.5 font-mono tabular-nums">
                  {dpjpViewCount} DPJP · {raberViewCount} Raber · {consViewCount} Konsulan
                </p>
              </button>
            );
          })}
        </div>
      </section>

      {/* Doctor Sheets */}
      {visibleGroups.length === 0 ? (
        <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center">
          <p className="text-sm font-semibold text-slate-800">
            Tidak ada pasien yang cocok dengan filter peran / status visite.
          </p>
        </div>
      ) : (
        <div className="space-y-6">
          {visibleGroups.map((group) => (
            <section
              key={group.doctorName}
              className="rounded-2xl border border-slate-200 bg-white overflow-hidden print-break-inside-avoid"
            >
              <div className="px-5 py-4 border-b border-slate-200 bg-slate-50/70 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <p className="text-xs font-medium text-teal-800">
                    Sheet Visite Dokter · Sif {session.shift} ({session.date})
                  </p>
                  <h3 className="text-base sm:text-lg font-bold text-slate-900 mt-0.5">
                    {group.doctorName}
                  </h3>
                  <p className="text-xs text-slate-600 mt-0.5 tabular-nums">
                    Total {group.entries.length} Pasien · Sudah Visite:{' '}
                    <strong className="text-emerald-700">
                      {group.entries.filter((e) => e.visited).length}/{group.entries.length}
                    </strong>{' '}
                    · {group.dpjpCount} DPJP · {group.consultantCount} Konsulan · {group.rawatBersamaCount} Rawat Bersama
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => handleCopyDoctorSheet(group)}
                  className="min-h-[42px] px-3.5 py-2 rounded-xl bg-teal-700 text-white text-xs font-semibold hover:bg-teal-800 flex items-center gap-1.5 self-start sm:self-center whitespace-nowrap shrink-0 no-print cursor-pointer"
                >
                  {copiedDoctor === group.doctorName ? (
                    <Check className="w-4 h-4" />
                  ) : (
                    <Copy className="w-4 h-4" />
                  )}
                  <span>
                    {copiedDoctor === group.doctorName
                      ? 'Sheet Tersalin!'
                      : 'Salin Sheet (WhatsApp)'}
                  </span>
                </button>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-600 bg-white">
                      <th className="py-3 px-4 font-semibold">Ruang / Bed</th>
                      <th className="py-3 px-4 font-semibold">Peran</th>
                      <th className="py-3 px-4 font-semibold">Status Visite</th>
                      <th className="py-3 px-4 font-semibold">Pasien & Diagnosa</th>
                      <th className="py-3 px-4 font-semibold">TTV & Status</th>
                      <th className="py-3 px-4 font-semibold">Rencana & Tindakan Belum Selesai</th>
                      <th className="py-3 px-4 font-semibold text-right no-print">Aksi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {group.entries.map(({ bed, role, visited, visitedAt }) => {
                      const p = bed.patient!;
                      const ews = calculateEwsScore(p.vitals, p.consciousness);
                      return (
                        <tr
                          key={`${group.doctorName}-${bed.bedNumber}-${role}`}
                          className="align-top hover:bg-slate-50/50"
                        >
                          <td className="py-3 px-4 whitespace-nowrap font-mono tabular-nums">
                            <span className="font-bold text-slate-900 block">
                              {bed.roomLabel}
                            </span>
                            <span className="text-[11px] text-slate-500">
                              {bed.bedCode}
                            </span>
                          </td>

                          <td className="py-3 px-4 whitespace-nowrap">
                            <span
                              className={`font-semibold ${
                                role === 'DPJP'
                                  ? 'text-teal-800'
                                  : role === 'Rawat Bersama'
                                    ? 'text-slate-900'
                                    : 'text-slate-700'
                              }`}
                            >
                              {role === 'DPJP' ? 'DPJP Utama' : role}
                            </span>
                            {role !== 'DPJP' && (
                              <span className="block text-[11px] text-slate-500 mt-0.5">
                                DPJP: {p.dpjp}
                              </span>
                            )}
                          </td>

                          <td className="py-3 px-4 whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => {
                                if (role === 'DPJP') {
                                  onToggleDpjpVisit(bed.bedNumber, !visited);
                                } else {
                                  onToggleConsultantVisit(
                                    bed.bedNumber,
                                    group.doctorName,
                                    role,
                                    !visited
                                  );
                                }
                              }}
                              title={
                                role === 'Konsulan' && !visited
                                  ? 'Klik saat sudah visite untuk langsung menghapus nama dokter konsulan'
                                  : undefined
                              }
                              className={`min-h-[38px] px-3 py-1.5 rounded-lg border text-xs font-semibold inline-flex items-center gap-2 transition-colors cursor-pointer ${
                                visited
                                  ? 'bg-emerald-50 border-emerald-300 text-emerald-800 hover:bg-emerald-100'
                                  : 'bg-amber-50/60 border-amber-300 text-amber-900 hover:bg-amber-100'
                              }`}
                            >
                              <span
                                className={`w-4 h-4 rounded-xs flex items-center justify-center shrink-0 ${
                                  visited
                                    ? 'bg-emerald-700 text-white'
                                    : 'border border-amber-600 bg-white'
                                }`}
                              >
                                {visited && <Check className="w-3 h-3" />}
                              </span>
                              <span>{visited ? 'Sudah Visite' : 'Belum Visite'}</span>
                            </button>
                            {visited && visitedAt && (
                              <span className="block text-[11px] font-mono text-slate-500 mt-1 tabular-nums">
                                Pukul {formatTimeId(visitedAt)}
                              </span>
                            )}
                          </td>

                          <td className="py-3 px-4 min-w-[200px]">
                            <span className="font-bold text-slate-900 block">
                              {privacyMasked ? maskPatientName(p.name) : p.name}
                            </span>
                            <span className="font-mono text-[11px] text-slate-500 block tabular-nums">
                              {privacyMasked ? maskMrn(p.mrn) : p.mrn} · {p.age}th/{p.gender}
                            </span>
                            <span className="text-[11px] text-slate-600 block mt-0.5 tabular-nums">
                              Masuk: {formatDateId(p.admittedDate)} ·{' '}
                              <strong className="text-teal-800">
                                {formatHospitalDays(p.admittedDate, session.date)}
                              </strong>
                            </span>
                            <span className="text-slate-700 font-medium block mt-1">
                              {p.diagnosis}
                            </span>
                            {p.safety.hasAllergy && (
                              <span className="text-red-700 font-semibold block mt-0.5">
                                Alergi: {p.safety.allergyNote}
                              </span>
                            )}
                          </td>

                          <td className="py-3 px-4 font-mono text-[11px] whitespace-nowrap tabular-nums">
                            <span
                              className={`font-sans font-semibold block ${
                                p.acuity === 'Kritis'
                                  ? 'text-red-700'
                                  : p.acuity === 'Observasi'
                                    ? 'text-amber-700'
                                    : 'text-emerald-700'
                              }`}
                            >
                              {p.acuity} (EWS {ews.score})
                            </span>
                            <span>
                              TD {p.vitals.systolic}/{p.vitals.diastolic}
                            </span>
                            <span className="block">
                              N {p.vitals.heartRate} · RR {p.vitals.respRate}
                            </span>
                            <span className="block">
                              S {p.vitals.temperature.toFixed(1)}°C · SpO2 {p.vitals.spo2}%
                            </span>
                          </td>

                          <td className="py-3 px-4 min-w-[240px] space-y-1.5 text-slate-700">
                            <p>
                              <strong className="text-slate-900">S:</strong> {p.sbar.situation}
                            </p>
                            <p>
                              <strong className="text-slate-900">R:</strong> {p.sbar.recommendation}
                            </p>
                            <p>
                              <strong className="text-teal-800">Infus:</strong>{' '}
                              {p.sbar.ivAccess?.trim() || '-'}
                            </p>
                            <p className="whitespace-pre-line">
                              <strong className="text-slate-900">Terapi:</strong>{' '}
                              {p.sbar.therapy?.trim() || '-'}
                            </p>
                            {p.sbar.pendingTasks.length > 0 && (
                              <div className="pt-1">
                                <span className="font-semibold text-amber-800 block">
                                  Tindakan Belum Selesai:
                                </span>
                                <ul className="list-disc pl-4 space-y-0.5 text-slate-800">
                                  {p.sbar.pendingTasks.map((t, i) => (
                                    <li key={i}>{t}</li>
                                  ))}
                                </ul>
                              </div>
                            )}
                          </td>

                          <td className="py-3 px-4 text-right whitespace-nowrap no-print">
                            <button
                              type="button"
                              onClick={() => onOpenBedDetail(bed)}
                              className="min-h-[38px] px-3 py-1.5 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 inline-flex items-center gap-1 cursor-pointer"
                            >
                              <span>Detail</span>
                              <ArrowRight className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          ))}
        </div>
      )}
    </div>
  );
};
