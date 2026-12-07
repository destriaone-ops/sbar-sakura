import React, { useState } from 'react';
import { ChevronDown, ChevronUp, History } from 'lucide-react';
import { HandoverArchiveEntry } from '../types/handover';
import { formatDateId, formatTimeId } from '../utils/ews';

interface ShiftHistoryViewProps {
  history: HandoverArchiveEntry[];
}

export const ShiftHistoryView: React.FC<ShiftHistoryViewProps> = ({ history }) => {
  const [expandedId, setExpandedId] = useState<string | null>(
    history[0]?.id || null
  );

  if (history.length === 0) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-10 text-center max-w-xl mx-auto">
        <History className="w-8 h-8 text-slate-400 mx-auto mb-3" />
        <h2 className="text-base font-bold text-slate-900">
          Belum Ada Riwayat Sif Tersimpan
        </h2>
        <p className="text-xs text-slate-500 mt-1.5 leading-relaxed">
          Setelah Anda menyelesaikan proses operan pada tab <strong>Operan Sif</strong> dan menekan <strong>Tutup Sif & Arsipkan Operan</strong>, rekap sif akan tercatat otomatis di sini sebagai jejak audit keperawatan.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-lg font-bold text-slate-900">
          Riwayat Serah Terima Sif — Ruangan Sakura
        </h2>
        <p className="text-xs text-slate-500 mt-0.5">
          Menampilkan hingga 30 catatan arsip operan sif terakhir yang tersimpan di perangkat ini.
        </p>
      </div>

      <div className="space-y-3">
        {history.map((entry) => {
          const isOpen = expandedId === entry.id;
          return (
            <div
              key={entry.id}
              className="rounded-2xl border border-slate-200 bg-white overflow-hidden"
            >
              <button
                type="button"
                onClick={() => setExpandedId(isOpen ? null : entry.id)}
                className="w-full p-4 sm:p-5 text-left flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-slate-50/70 transition-colors cursor-pointer"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                    <span className="font-mono font-bold text-slate-900 tabular-nums">
                      {formatDateId(entry.date)}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-semibold text-teal-800">
                      Sif {entry.shift}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">
                      Selesai {formatTimeId(entry.completedAt)}
                    </span>
                  </div>
                  <p className="text-sm font-semibold text-slate-900">
                    Sif {entry.shift} — Kashift: {entry.kashift || entry.teamLeader || '-'} · Pelaksana:{' '}
                    {[
                      entry.perawatPelaksana1 || entry.outgoingNurse,
                      entry.perawatPelaksana2 || entry.incomingNurse,
                    ]
                      .filter(Boolean)
                      .join(' & ') || '-'}
                  </p>
                  {(entry.nextKashift ||
                    entry.nextPerawatPelaksana1 ||
                    entry.nextPerawatPelaksana2) && (
                    <p className="text-xs font-medium text-teal-800">
                      Sif Berikutnya — Kashift: {entry.nextKashift || '-'} · Pelaksana:{' '}
                      {[entry.nextPerawatPelaksana1, entry.nextPerawatPelaksana2]
                        .filter(Boolean)
                        .join(' & ') || '-'}
                    </p>
                  )}
                  <p className="text-xs text-slate-500 tabular-nums">
                    Terisi {entry.totalOccupied}/33 Bed · Terverifikasi {entry.totalVerified}/{entry.totalOccupied} · Kritis {entry.criticalCount}
                    {(entry.mrsCount !== undefined || entry.krsCount !== undefined) &&
                      ` · MRS ${entry.mrsCount ?? 0} · KRS ${entry.krsCount ?? 0}`}
                  </p>
                </div>

                <div className="flex items-center gap-2 text-xs font-semibold text-slate-700 shrink-0">
                  <span>{isOpen ? 'Tutup Detail' : 'Lihat Rekap Bed'}</span>
                  {isOpen ? (
                    <ChevronUp className="w-4 h-4" />
                  ) : (
                    <ChevronDown className="w-4 h-4" />
                  )}
                </div>
              </button>

              {isOpen && (
                <div className="border-t border-slate-200 p-4 sm:p-5 bg-slate-50/50 space-y-3">
                  {entry.generalWardNote && (
                    <div className="p-3 rounded-xl bg-white border border-slate-200 text-xs text-slate-700">
                      <span className="font-bold text-slate-900">Catatan Umum: </span>
                      {entry.generalWardNote}
                    </div>
                  )}

                  <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-slate-50 border-b border-slate-200 text-slate-600">
                        <tr>
                          <th className="py-2.5 px-3 font-semibold">Bed</th>
                          <th className="py-2.5 px-3 font-semibold">Pasien / RM</th>
                          <th className="py-2.5 px-3 font-semibold">Status</th>
                          <th className="py-2.5 px-3 font-semibold">Diagnosa & Rekomendasi</th>
                          <th className="py-2.5 px-3 font-semibold">Verifikasi</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {entry.bedSnapshots.map((snap, idx) => (
                          <tr key={`${snap.roomLabel || ''}-${snap.bedCode}-${idx}`}>
                            <td className="py-2.5 px-3 font-mono font-semibold text-slate-900 whitespace-nowrap tabular-nums">
                              {snap.roomLabel ? `${snap.roomLabel} · ` : ''}
                              {snap.bedCode}
                            </td>
                            <td className="py-2.5 px-3">
                              <span className="font-semibold text-slate-900 block">
                                {snap.patientName}
                              </span>
                              <span className="font-mono text-slate-500 text-[11px]">
                                {snap.mrn}
                              </span>
                              {snap.admittedDate && (
                                <span className="block text-[11px] text-slate-600 tabular-nums">
                                  Masuk: {formatDateId(snap.admittedDate)}
                                  {snap.hospitalDays ? ` · Hari Rawat ke-${snap.hospitalDays}` : ''}
                                </span>
                              )}
                            </td>
                            <td className="py-2.5 px-3 whitespace-nowrap">
                              <span
                                className={
                                  snap.acuity === 'Kritis'
                                    ? 'text-red-700 font-semibold'
                                    : snap.acuity === 'Observasi'
                                      ? 'text-amber-700 font-semibold'
                                      : 'text-emerald-700 font-medium'
                                }
                              >
                                {snap.acuity}
                              </span>
                            </td>
                            <td className="py-2.5 px-3 max-w-md">
                              <p className="font-medium text-slate-800">{snap.diagnosis}</p>
                              <p className="text-slate-600 mt-0.5">R: {snap.recommendation}</p>
                            </td>
                            <td className="py-2.5 px-3 whitespace-nowrap">
                              {snap.verified ? (
                                <span className="text-emerald-700 font-semibold">Ya</span>
                              ) : (
                                <span className="text-slate-400">Belum</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};
