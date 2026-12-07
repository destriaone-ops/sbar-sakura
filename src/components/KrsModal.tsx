import React, { useMemo, useState } from 'react';
import { LogOut, X } from 'lucide-react';
import { BedRecord } from '../types/handover';
import { formatDateId, formatHospitalDays } from '../utils/ews';

export const KRS_OPTIONS = [
  'Pulang Medis / Sembuh',
  'Pulang Atas Permintaan Sendiri (APS)',
  'Pindah Ruangan / ICU',
  'Dirujuk ke RS Lain',
  'Meninggal',
] as const;

interface KrsModalProps {
  occupiedBeds: BedRecord[];
  initialBedNumber?: number;
  sessionDate: string;
  onClose: () => void;
  onConfirmKrs: (bedNumber: number, reason: string) => void;
}

export const KrsModal: React.FC<KrsModalProps> = ({
  occupiedBeds,
  initialBedNumber,
  sessionDate,
  onClose,
  onConfirmKrs,
}) => {
  const [selectedBedNum, setSelectedBedNum] = useState<number>(
    initialBedNumber || occupiedBeds[0]?.bedNumber || 0
  );
  const [reason, setReason] = useState<string>(KRS_OPTIONS[0]);
  const [extraNote, setExtraNote] = useState('');

  const selectedBed = useMemo(
    () => occupiedBeds.find((b) => b.bedNumber === selectedBedNum) || occupiedBeds[0] || null,
    [occupiedBeds, selectedBedNum]
  );

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedBed || !selectedBed.patient) return;
    const finalReason = extraNote.trim()
      ? `${reason} — ${extraNote.trim()}`
      : reason;
    onConfirmKrs(selectedBed.bedNumber, finalReason);
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-end md:items-center justify-center p-0 md:p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="krs-modal-title"
        className="w-full md:max-w-lg bg-white rounded-t-3xl md:rounded-2xl border border-slate-200 max-h-[92vh] flex flex-col overflow-hidden"
      >
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
          <div>
            <p className="text-xs font-medium text-red-700">
              Pencatatan Pasien Keluar (KRS)
            </p>
            <h2 id="krs-modal-title" className="text-lg font-bold text-slate-900">
              Konfirmasi Pasien KRS & Kosongkan Bed
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup modal KRS"
            className="min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center text-slate-500 hover:bg-slate-100 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {occupiedBeds.length === 0 || !selectedBed || !selectedBed.patient ? (
          <div className="p-6 text-center space-y-3">
            <p className="text-sm font-semibold text-slate-800">
              Saat ini tidak ada bed yang terisi pasien.
            </p>
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700 cursor-pointer"
            >
              Tutup
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="p-5 overflow-y-auto space-y-4">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Pilih Pasien / Bed yang KRS
              </label>
              <select
                value={selectedBed.bedNumber}
                onChange={(e) => setSelectedBedNum(Number(e.target.value))}
                className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-slate-300 bg-white text-sm font-medium text-slate-900 focus:outline-none focus:border-teal-700"
              >
                {occupiedBeds.map((b) => (
                  <option key={b.bedNumber} value={b.bedNumber}>
                    {b.roomLabel} · {b.bedCode} — {b.patient!.name} ({b.patient!.mrn})
                  </option>
                ))}
              </select>
            </div>

            <div className="p-3.5 rounded-xl border border-slate-200 bg-slate-50 space-y-1 text-xs">
              <p className="font-bold text-slate-900 text-sm">
                {selectedBed.patient.name}{' '}
                <span className="font-mono font-normal text-slate-600 text-xs">
                  ({selectedBed.patient.mrn})
                </span>
              </p>
              <p className="text-slate-600">
                {selectedBed.roomLabel} · {selectedBed.bedCode} · {selectedBed.patient.diagnosis}
              </p>
              <p className="text-slate-600 tabular-nums">
                Masuk: {formatDateId(selectedBed.patient.admittedDate)} ·{' '}
                <strong className="text-teal-800">
                  {formatHospitalDays(selectedBed.patient.admittedDate, sessionDate)}
                </strong>
              </p>
            </div>

            <div className="space-y-2">
              <label className="block text-xs font-semibold text-slate-700">
                Pilihan Status Pasien KRS *
              </label>
              <div className="grid grid-cols-1 gap-2">
                {KRS_OPTIONS.map((opt) => {
                  const active = reason === opt;
                  return (
                    <button
                      key={opt}
                      type="button"
                      onClick={() => setReason(opt)}
                      className={`w-full min-h-[42px] px-3.5 py-2 rounded-xl border text-left text-xs font-semibold flex items-center justify-between transition-colors cursor-pointer ${
                        active
                          ? 'bg-red-50 border-red-400 text-red-900'
                          : 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      <span>{opt}</span>
                      <span
                        className={`w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${
                          active ? 'border-red-700 bg-red-700' : 'border-slate-400 bg-white'
                        }`}
                      >
                        {active && <span className="w-1.5 h-1.5 rounded-full bg-white" />}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Keterangan Tambahan (Opsional)
              </label>
              <input
                type="text"
                value={extraNote}
                onChange={(e) => setExtraNote(e.target.value)}
                placeholder="Misal: Ruang tujuan / RS rujukan / jam keluar..."
                className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-slate-300 text-sm focus:outline-none focus:border-teal-700"
              />
            </div>

            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
              Setelah konfirmasi KRS, pasien otomatis masuk ke rekap <strong>KRS harian</strong> dan{' '}
              <strong>{selectedBed.roomLabel} · {selectedBed.bedCode} langsung dikosongkan</strong>.
            </div>

            <div className="pt-1 flex items-center justify-end gap-2.5">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-300 text-sm font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Batal
              </button>
              <button
                type="submit"
                className="min-h-[44px] px-4 py-2 rounded-xl bg-red-700 text-white text-sm font-semibold hover:bg-red-800 flex items-center gap-1.5 cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
                <span>Konfirmasi KRS & Kosongkan Bed</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
