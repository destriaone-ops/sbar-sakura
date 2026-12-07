import React, { useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  FileDown,
  FileSpreadsheet,
  LogOut,
  Plus,
  Printer,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  BedRecord,
  HandoverArchiveEntry,
  PatientMovementEntry,
  PatientMovementType,
  ShiftSession,
} from '../types/handover';
import {
  buildWhatsAppHandoverReport,
  calculateEwsScore,
  computeDailyCensus,
  formatDateId,
  formatHospitalDays,
  formatTimeId,
  getNextShiftLabel,
} from '../utils/ews';
import { exportHandoverToExcel, exportHandoverToPdf } from '../utils/exportReports';
import { maskMrn, maskPatientName } from '../utils/privacy';
import { ShiftHistoryView } from './ShiftHistoryView';

interface ReportExportViewProps {
  beds: BedRecord[];
  session: ShiftSession;
  history: HandoverArchiveEntry[];
  movements: PatientMovementEntry[];
  privacyMasked?: boolean;
  canExport?: boolean;
  canBackupJson?: boolean;
  onAuthorizeExport?: (format: string) => Promise<{ ok: boolean; error?: string }>;
  onOpenKrsModal: () => void;
  onAddMovement: (entry: Omit<PatientMovementEntry, 'id' | 'recordedAt'>) => void;
  onDischargeBed: (bedNumber: number, reason: string) => void;
  onRemoveMovement: (id: string) => void;
  onExportJson: () => string;
  onImportJson: (json: string) => Promise<{ ok: boolean; error?: string }>;
  onResetBlank: () => void;
}

export const ReportExportView: React.FC<ReportExportViewProps> = ({
  beds,
  session,
  history,
  movements,
  privacyMasked = false,
  canExport = true,
  canBackupJson = false,
  onAuthorizeExport,
  onOpenKrsModal,
  onAddMovement,
  onDischargeBed,
  onRemoveMovement,
  onExportJson,
  onImportJson,
  onResetBlank,
}) => {
  const [subTab, setSubTab] = useState<'summary' | 'history'>('summary');
  const [censusDate, setCensusDate] = useState(session.date);
  const [showManualForm, setShowManualForm] = useState(false);
  const [manualType, setManualType] = useState<PatientMovementType>('KRS');
  const [manualName, setManualName] = useState('');
  const [manualMrn, setManualMrn] = useState('');
  const [manualBedNumber, setManualBedNumber] = useState<number>(1);
  const [manualNote, setManualNote] = useState('Pulang Medis / Sembuh');
  const [copied, setCopied] = useState(false);
  const [importStatus, setImportStatus] = useState<{
    type: 'success' | 'error';
    msg: string;
  } | null>(null);
  const [confirmBlank, setConfirmBlank] = useState(false);
  const [exportDeniedMsg, setExportDeniedMsg] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const occupiedBeds = beds.filter((b) => b.occupied && b.patient);
  const reportText = buildWhatsAppHandoverReport(beds, session, movements);
  const dailyCensus = useMemo(
    () => computeDailyCensus(beds, movements, censusDate || session.date),
    [beds, movements, censusDate, session.date]
  );
  const shiftDayCensus = useMemo(
    () => computeDailyCensus(beds, movements, session.date),
    [beds, movements, session.date]
  );

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualName.trim()) return;
    const matchedBed = beds.find((b) => b.bedNumber === manualBedNumber);
    const noteText =
      manualNote.trim() ||
      (manualType === 'MRS' ? 'Masuk Rawat Inap' : 'Pulang Medis / Sembuh');

    if (manualType === 'KRS' && matchedBed && matchedBed.occupied) {
      onDischargeBed(matchedBed.bedNumber, noteText);
    } else {
      onAddMovement({
        date: censusDate || session.date,
        type: manualType,
        bedCode: matchedBed?.bedCode || 'Bed 1',
        roomLabel: matchedBed?.roomLabel || 'Sakura 1',
        patientName: manualName.trim(),
        mrn: manualMrn.trim().toUpperCase() || '-',
        note: noteText,
        shift: session.shift,
      });
    }
    setManualName('');
    setManualMrn('');
    setShowManualForm(false);
  };

  const authorize = async (format: string, isJson = false): Promise<boolean> => {
    setExportDeniedMsg(null);
    if (isJson ? !canBackupJson : !canExport) {
      setExportDeniedMsg(
        isJson
          ? 'Unduh / impor backup JSON dibatasi hanya untuk Owner demi kerahasiaan data pasien.'
          : 'Ekspor laporan dibatasi oleh kebijakan keamanan Owner.'
      );
      return false;
    }
    if (onAuthorizeExport) {
      const res = await onAuthorizeExport(format);
      if (!res.ok) {
        setExportDeniedMsg(res.error || 'Aksi ekspor dibatasi oleh Owner.');
        return false;
      }
    }
    return true;
  };

  const handleCopyWhatsApp = async () => {
    if (!(await authorize('WhatsApp Handover'))) return;
    try {
      await navigator.clipboard.writeText(reportText);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      const el = document.createElement('textarea');
      el.value = reportText;
      document.body.appendChild(el);
      el.select();
      document.execCommand('copy');
      document.body.removeChild(el);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    }
  };

  const handleDownloadBackup = async () => {
    if (!(await authorize('Backup JSON', true))) return;
    const json = onExportJson();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `sakura-handover-${session.date}-sif-${session.shift.toLowerCase()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      const content = typeof reader.result === 'string' ? reader.result : '';
      const result = await onImportJson(content);
      if (result.ok) {
        setImportStatus({
          type: 'success',
          msg: 'Data 33 bed Ruangan Sakura berhasil dipulihkan dari file backup.',
        });
      } else {
        setImportStatus({
          type: 'error',
          msg: result.error || 'Gagal membaca file backup.',
        });
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  return (
    <div className="space-y-5">
      <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-xl w-fit no-print">
        <button
          type="button"
          onClick={() => setSubTab('summary')}
          className={`min-h-[40px] px-4 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
            subTab === 'summary'
              ? 'bg-white text-slate-900 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          Laporan 33 Bed & Backup
        </button>
        <button
          type="button"
          onClick={() => setSubTab('history')}
          className={`min-h-[40px] px-4 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
            subTab === 'history'
              ? 'bg-white text-slate-900 shadow-xs'
              : 'text-slate-600 hover:text-slate-900'
          }`}
        >
          Riwayat Sif ({history.length})
        </button>
      </div>

      {subTab === 'history' ? (
        <ShiftHistoryView history={history} />
      ) : (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 no-print">
            <section className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  Unduh & Bagikan Laporan Handover
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Unduh rekap 33 bed, tindakan operan, visite dokter, & sensus MRS/KRS langsung dalam format Excel (.xlsx) atau PDF (.pdf), salin ke WhatsApp, atau cetak fisik.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  disabled={!canExport}
                  onClick={async () => {
                    if (await authorize('Excel Handover 33 Bed')) {
                      exportHandoverToExcel(beds, session, movements);
                    }
                  }}
                  className="min-h-[44px] px-4 py-2 rounded-xl bg-emerald-700 text-white text-xs font-semibold hover:bg-emerald-800 disabled:opacity-40 flex items-center gap-2 whitespace-nowrap cursor-pointer"
                >
                  <FileSpreadsheet className="w-4 h-4" />
                  <span>Unduh Excel (.xlsx)</span>
                </button>

                <button
                  type="button"
                  disabled={!canExport}
                  onClick={async () => {
                    if (await authorize('PDF Handover 33 Bed')) {
                      exportHandoverToPdf(beds, session, movements);
                    }
                  }}
                  className="min-h-[44px] px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 disabled:opacity-40 flex items-center gap-2 whitespace-nowrap cursor-pointer"
                >
                  <FileDown className="w-4 h-4" />
                  <span>Unduh PDF (.pdf)</span>
                </button>

                <button
                  type="button"
                  disabled={!canExport}
                  onClick={handleCopyWhatsApp}
                  className="min-h-[44px] px-4 py-2 rounded-xl bg-teal-700 text-white text-xs font-semibold hover:bg-teal-800 disabled:opacity-40 flex items-center gap-2 whitespace-nowrap cursor-pointer"
                >
                  {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                  <span>
                    {copied ? 'Teks Tersalin!' : 'Salin Format WhatsApp'}
                  </span>
                </button>

                <button
                  type="button"
                  disabled={!canExport}
                  onClick={async () => {
                    if (await authorize('Cetak Handover')) {
                      window.print();
                    }
                  }}
                  className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-300 bg-white text-slate-800 text-xs font-semibold hover:bg-slate-50 disabled:opacity-40 flex items-center gap-2 whitespace-nowrap cursor-pointer"
                >
                  <Printer className="w-4 h-4" />
                  <span>Cetak Langsung</span>
                </button>
              </div>

              {exportDeniedMsg && (
                <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs font-medium text-red-700">
                  {exportDeniedMsg}
                </div>
              )}
            </section>

            <section className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  Backup & Transfer Data (Khusus Otorisasi)
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  {canBackupJson
                    ? 'Unduh atau pulihkan file backup JSON 33 bed Ruangan Sakura.'
                    : 'Backup file mentah JSON dibatasi hanya untuk akun Owner demi kerahasiaan data pasien.'}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  disabled={!canBackupJson}
                  onClick={handleDownloadBackup}
                  className="min-h-[44px] px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 disabled:opacity-40 flex items-center gap-2 whitespace-nowrap cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                  <span>Unduh Backup (.json)</span>
                </button>

                <button
                  type="button"
                  disabled={!canBackupJson}
                  onClick={() => fileInputRef.current?.click()}
                  className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-300 bg-white text-slate-800 text-xs font-semibold hover:bg-slate-50 disabled:opacity-40 flex items-center gap-2 whitespace-nowrap cursor-pointer"
                >
                  <Upload className="w-4 h-4" />
                  <span>Muat File Backup</span>
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="application/json"
                  onChange={handleFileChange}
                  className="hidden"
                />
              </div>

              {importStatus && (
                <div
                  className={`p-3 rounded-xl text-xs font-medium border ${
                    importStatus.type === 'success'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-red-50 border-red-200 text-red-700'
                  }`}
                >
                  {importStatus.msg}
                </div>
              )}

              <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmBlank(true)}
                  className="min-h-[40px] px-3 py-1.5 rounded-xl border border-red-200 text-xs font-medium text-red-700 hover:bg-red-50 flex items-center gap-1.5 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Kosongkan Semua 33 Bed</span>
                </button>
              </div>

              {confirmBlank && (
                <div className="p-3 rounded-xl border border-amber-200 bg-amber-50 space-y-2">
                  <p className="text-xs font-medium text-amber-900">
                    Semua 33 bed akan dikosongkan agar Anda bisa menginput data pasien Ruangan Sakura dari awal. Lanjutkan?
                  </p>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        onResetBlank();
                        setConfirmBlank(false);
                      }}
                      className="min-h-[36px] px-3 py-1 rounded-lg bg-slate-900 text-white text-xs font-semibold cursor-pointer"
                    >
                      Ya, Lanjutkan
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmBlank(false)}
                      className="min-h-[36px] px-3 py-1 rounded-lg bg-white border border-slate-300 text-xs font-medium text-slate-700 cursor-pointer"
                    >
                      Batal
                    </button>
                  </div>
                </div>
              )}
            </section>
          </div>

          {/* Rekap Harian Pasien MRS & KRS */}
          <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-200 pb-4">
              <div>
                <h2 className="text-base sm:text-lg font-bold text-slate-900">
                  Rekap Harian Pasien MRS (Masuk) & KRS (Keluar)
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Otomatis tercatat saat menerima pasien baru (MRS) atau memulangkan/mengosongkan bed (KRS).
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 no-print">
                <input
                  type="date"
                  value={censusDate}
                  onChange={(e) => setCensusDate(e.target.value)}
                  className="min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-300 text-xs font-mono focus:outline-none focus:border-teal-700"
                />
                {occupiedBeds.length > 0 && (
                  <button
                    type="button"
                    onClick={onOpenKrsModal}
                    className="min-h-[40px] px-3 py-1.5 rounded-xl bg-red-700 text-white text-xs font-semibold hover:bg-red-800 flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>Catat Pasien KRS</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowManualForm((v) => !v)}
                  className="min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-800 hover:bg-slate-50 flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Catat Manual</span>
                </button>
              </div>
            </div>

            {showManualForm && (
              <form
                onSubmit={handleManualSubmit}
                className="p-3.5 rounded-xl border border-slate-200 bg-slate-50 grid grid-cols-1 sm:grid-cols-6 gap-2.5 no-print"
              >
                <select
                  value={manualType}
                  onChange={(e) => {
                    const nextType = e.target.value as PatientMovementType;
                    setManualType(nextType);
                    setManualNote(
                      nextType === 'MRS' ? 'Masuk Rawat Inap' : 'Pulang Medis / Sembuh'
                    );
                  }}
                  className="min-h-[40px] px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold"
                >
                  <option value="KRS">KRS (Keluar)</option>
                  <option value="MRS">MRS (Masuk)</option>
                </select>
                <select
                  value={manualBedNumber}
                  onChange={(e) => setManualBedNumber(Number(e.target.value))}
                  className="min-h-[40px] px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-mono"
                >
                  {beds.map((b) => (
                    <option key={b.bedNumber} value={b.bedNumber}>
                      {b.roomLabel} · {b.bedCode}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  value={manualName}
                  onChange={(e) => setManualName(e.target.value)}
                  placeholder="Nama pasien..."
                  required
                  className="min-h-[40px] px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs"
                />
                <input
                  type="text"
                  value={manualMrn}
                  onChange={(e) => setManualMrn(e.target.value)}
                  placeholder="No. RM (opsional)"
                  className="min-h-[40px] px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-mono"
                />
                <input
                  type="text"
                  value={manualNote}
                  onChange={(e) => setManualNote(e.target.value)}
                  placeholder="Keterangan (Pulang/APS/IGD)"
                  className="min-h-[40px] px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white text-xs"
                />
                <button
                  type="submit"
                  className="min-h-[40px] px-3 py-1.5 rounded-lg bg-teal-700 text-white text-xs font-semibold hover:bg-teal-800 cursor-pointer"
                >
                  Simpan Log
                </button>
              </form>
            )}

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="rounded-xl border border-teal-200 bg-teal-50/40 p-3">
                <p className="text-[11px] font-semibold text-teal-800">
                  Total MRS ({formatDateId(dailyCensus.date)})
                </p>
                <p className="mt-1 text-2xl font-bold font-mono text-teal-900 tabular-nums">
                  {dailyCensus.mrsCount}
                </p>
              </div>
              <div className="rounded-xl border border-amber-200 bg-amber-50/40 p-3">
                <p className="text-[11px] font-semibold text-amber-800">
                  Total KRS ({formatDateId(dailyCensus.date)})
                </p>
                <p className="mt-1 text-2xl font-bold font-mono text-amber-900 tabular-nums">
                  {dailyCensus.krsCount}
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                <p className="text-[11px] font-medium text-slate-600">
                  Selisih Bersih (MRS − KRS)
                </p>
                <p className="mt-1 text-2xl font-bold font-mono text-slate-900 tabular-nums">
                  {dailyCensus.netChange > 0
                    ? `+${dailyCensus.netChange}`
                    : dailyCensus.netChange}
                </p>
              </div>
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                <p className="text-[11px] font-medium text-slate-600">
                  Pasien Terisi Saat Ini
                </p>
                <p className="mt-1 text-2xl font-bold font-mono text-slate-900 tabular-nums">
                  {occupiedBeds.length}
                  <span className="text-xs font-normal text-slate-500"> / 33</span>
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-1">
              <div className="rounded-xl border border-slate-200 p-3.5 space-y-2.5">
                <h3 className="text-xs font-bold text-teal-900 border-b border-slate-100 pb-1.5">
                  Daftar Pasien MRS ({dailyCensus.mrsCount})
                </h3>
                {dailyCensus.mrsList.length === 0 ? (
                  <p className="text-xs text-slate-400 italic py-2">
                    Belum ada pasien masuk pada {formatDateId(dailyCensus.date)}.
                  </p>
                ) : (
                  <ul className="divide-y divide-slate-100 text-xs">
                    {dailyCensus.mrsList.map((item) => (
                      <li
                        key={item.id}
                        className="py-2 flex items-start justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <p className="font-semibold text-slate-900">
                            {item.roomLabel} · {item.bedCode} — {item.patientName}
                          </p>
                          <p className="text-[11px] text-slate-500 tabular-nums">
                            {item.mrn} · {item.note}
                            {item.shift ? ` · Sif ${item.shift}` : ''}
                            {item.recordedAt ? ` (${formatTimeId(item.recordedAt)})` : ''}
                          </p>
                        </div>
                        {item.source === 'log' && (
                          <button
                            type="button"
                            onClick={() => onRemoveMovement(item.id)}
                            aria-label="Hapus catatan MRS"
                            className="p-1.5 text-slate-400 hover:text-red-600 shrink-0 no-print cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="rounded-xl border border-slate-200 p-3.5 space-y-2.5">
                <h3 className="text-xs font-bold text-amber-900 border-b border-slate-100 pb-1.5">
                  Daftar Pasien KRS ({dailyCensus.krsCount})
                </h3>
                {dailyCensus.krsList.length === 0 ? (
                  <p className="text-xs text-slate-400 italic py-2">
                    Belum ada pasien keluar pada {formatDateId(dailyCensus.date)}.
                  </p>
                ) : (
                  <ul className="divide-y divide-slate-100 text-xs">
                    {dailyCensus.krsList.map((item) => (
                      <li
                        key={item.id}
                        className="py-2 flex items-start justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <p className="font-semibold text-slate-900">
                            {item.roomLabel} · {item.bedCode} — {item.patientName}
                          </p>
                          <p className="text-[11px] text-slate-500 tabular-nums">
                            {item.mrn} · {item.note}
                            {item.shift ? ` · Sif ${item.shift}` : ''}
                            {item.recordedAt ? ` (${formatTimeId(item.recordedAt)})` : ''}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => onRemoveMovement(item.id)}
                          aria-label="Hapus catatan KRS"
                          className="p-1.5 text-slate-400 hover:text-red-600 shrink-0 no-print cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </section>

          <section className="rounded-2xl border border-slate-200 bg-white p-5 sm:p-6 space-y-4">
            <div className="border-b border-slate-200 pb-4 flex flex-col sm:flex-row sm:items-end justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold text-slate-900">
                  Lembar Ringkasan Serah Terima — Ruangan Sakura (Sakura 1–10 × 3 Bed & Sakura 11–13 × 1 Bed)
                </h2>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  Tanggal: <strong className="font-mono">{session.date}</strong> · Sif Berjalan:{' '}
                  <strong>{session.shift}</strong> (Kashift:{' '}
                  <strong>{session.kashift || '-'}</strong> · Pelaksana 1:{' '}
                  <strong>{session.perawatPelaksana1 || '-'}</strong> · Pelaksana 2:{' '}
                  <strong>{session.perawatPelaksana2 || '-'}</strong>)
                  <br />
                  Sif Berikutnya: <strong>{getNextShiftLabel(session.shift)}</strong> (Kashift:{' '}
                  <strong>{session.nextKashift || '-'}</strong> · Pelaksana 1:{' '}
                  <strong>{session.nextPerawatPelaksana1 || '-'}</strong> · Pelaksana 2:{' '}
                  <strong>{session.nextPerawatPelaksana2 || '-'}</strong>)
                </p>
              </div>
              <p className="text-xs font-mono text-slate-700 tabular-nums">
                Terisi: {occupiedBeds.length}/33 · MRS: {shiftDayCensus.mrsCount} · KRS: {shiftDayCensus.krsCount}
              </p>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-slate-300 text-slate-700 bg-slate-50">
                    <th className="py-2.5 px-2.5 font-semibold">Ruang / Bed</th>
                    <th className="py-2.5 px-2.5 font-semibold">Pasien & Visite Dokter</th>
                    <th className="py-2.5 px-2.5 font-semibold">Status & TTV</th>
                    <th className="py-2.5 px-2.5 font-semibold">Ringkasan SBAR & Tindakan Belum Selesai</th>
                    <th className="py-2.5 px-2.5 font-semibold">Operan</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {beds.map((bed) => {
                    if (!bed.occupied || !bed.patient) {
                      return (
                        <tr key={bed.bedNumber} className="text-slate-400">
                          <td className="py-2 px-2.5 font-mono tabular-nums whitespace-nowrap">
                            {bed.roomLabel} · {bed.bedCode}
                          </td>
                          <td colSpan={4} className="py-2 px-2.5 italic">
                            Kosong ({bed.roomType === 'VIP' ? '1 Bed' : '3 Bed'} · {bed.team})
                          </td>
                        </tr>
                      );
                    }

                    const p = bed.patient;
                    const ews = calculateEwsScore(p.vitals, p.consciousness);
                    return (
                      <tr key={bed.bedNumber} className="print-break-inside-avoid align-top">
                        <td className="py-2.5 px-2.5 font-mono font-bold text-slate-900 whitespace-nowrap tabular-nums">
                          {bed.roomLabel}
                          <span className="block font-normal text-[11px] text-slate-600">
                            {bed.bedCode} ({bed.team})
                          </span>
                        </td>
                        <td className="py-2.5 px-2.5 min-w-[210px] space-y-1">
                          <span className="font-semibold text-slate-900 block">
                            {privacyMasked ? maskPatientName(p.name) : p.name}
                          </span>
                          <span className="font-mono text-[11px] text-slate-600 block tabular-nums">
                            {privacyMasked ? maskMrn(p.mrn) : p.mrn} · {p.age}th/{p.gender}
                          </span>
                          <span className="text-[11px] text-slate-600 block tabular-nums">
                            Masuk: {formatDateId(p.admittedDate)} ·{' '}
                            <strong className="text-teal-800">
                              {formatHospitalDays(p.admittedDate, session.date)}
                            </strong>
                          </span>
                          <span className="text-[11px] text-slate-700 block">
                            {p.diagnosis}
                          </span>
                          <div className="text-[11px] text-slate-600 space-y-0.5 pt-0.5">
                            <span className="block">
                              DPJP: {p.dpjp} —{' '}
                              <strong className={p.dpjpVisited ? 'text-emerald-700' : 'text-amber-700'}>
                                {p.dpjpVisited ? 'Sudah Visite' : 'Belum Visite'}
                              </strong>
                            </span>
                            {(p.consultants || []).map((c, idx) => (
                              <span key={idx} className="block">
                                {c.type}: {c.name} —{' '}
                                <strong className={c.visited ? 'text-emerald-700' : 'text-amber-700'}>
                                  {c.visited ? 'Sudah Visite' : 'Belum Visite'}
                                </strong>
                              </span>
                            ))}
                          </div>
                        </td>
                        <td className="py-2.5 px-2.5 font-mono text-[11px] whitespace-nowrap tabular-nums">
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
                        <td className="py-2.5 px-2.5 min-w-[260px] space-y-1 text-slate-700">
                          {p.safety.hasAllergy && (
                            <p className="text-red-700 font-semibold">
                              Alergi: {p.safety.allergyNote}
                            </p>
                          )}
                          <p>
                            <strong>S:</strong> {p.sbar.situation}
                          </p>
                          <p>
                            <strong>B:</strong> {p.sbar.background}
                          </p>
                          <p>
                            <strong>A:</strong> {p.sbar.assessment}
                          </p>
                          <p>
                            <strong>R:</strong> {p.sbar.recommendation}
                          </p>
                          {p.sbar.pendingTasks.length > 0 && (
                            <p className="text-amber-800 font-medium">
                              <strong>Belum Dilakukan:</strong> {p.sbar.pendingTasks.join('; ')}
                            </p>
                          )}
                        </td>
                        <td className="py-2.5 px-2.5 whitespace-nowrap">
                          {bed.handover.verified ? (
                            <span className="text-emerald-700 font-semibold">
                              Terverifikasi
                            </span>
                          ) : (
                            <span className="text-amber-700 font-medium">
                              Belum
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}
    </div>
  );
};
