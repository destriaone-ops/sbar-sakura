import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  Check,
  CheckCircle2,
  LogOut,
  Plus,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import {
  AcuityLevel,
  BedRecord,
  ConsciousnessLevel,
  DoctorRoleType,
  FallRiskLevel,
  MasterDoctor,
  PatientData,
} from '../types/handover';
import {
  calculateEwsScore,
  formatDateId,
  formatHospitalDays,
  formatTimeId,
  validateSbarCompleteness,
} from '../utils/ews';
import { createDefaultPatientData } from '../utils/wardStructure';
import { DoctorAutocompleteInput } from './DoctorAutocompleteInput';

interface BedDetailDrawerProps {
  bed: BedRecord;
  sessionDate: string;
  emptyBeds: BedRecord[];
  masterDoctors: MasterDoctor[];
  nurseTeamLabel?: string;
  flushRef?: React.MutableRefObject<(() => void) | null>;
  onClose: () => void;
  onAdmitPatient: (bedNumber: number, patient: PatientData, receiverNote?: string) => void;
  onSavePatient: (bedNumber: number, updated: PatientData, receiverNote?: string) => void;
  onToggleVerify: (bedNumber: number, verified: boolean, receiverNote?: string) => void;
  onDischarge: (bedNumber: number, reason: string) => void;
  onTransfer: (fromBed: number, toBed: number) => void;
}

export const BedDetailDrawer: React.FC<BedDetailDrawerProps> = ({
  bed,
  sessionDate,
  emptyBeds,
  masterDoctors,
  nurseTeamLabel,
  flushRef,
  onClose,
  onAdmitPatient,
  onSavePatient,
  onToggleVerify,
  onDischarge,
  onTransfer,
}) => {
  const [draft, setDraftState] = useState<PatientData>(() =>
    bed.patient ? structuredClone(bed.patient) : createDefaultPatientData(sessionDate)
  );
  const [receiverNote, setReceiverNoteState] = useState(bed.handover.receiverNote || '');
  const [newTaskText, setNewTaskText] = useState('');
  const [newConsultantText, setNewConsultantText] = useState('');
  const [newConsultantRole, setNewConsultantRole] = useState<DoctorRoleType>('Konsulan');
  const [showTransfer, setShowTransfer] = useState(false);
  const [targetBed, setTargetBed] = useState<number>(emptyBeds[0]?.bedNumber || 0);
  const [confirmDischarge, setConfirmDischarge] = useState(false);
  const [dischargeReason, setDischargeReason] = useState('Pulang Medis / Sembuh');
  const [autoSaveStatus, setAutoSaveStatus] = useState<'idle' | 'saving' | 'saved'>('idle');

  const bedNumberRef = useRef(bed.bedNumber);
  const draftRef = useRef<PatientData>(draft);
  const receiverNoteRef = useRef<string>(receiverNote);
  const dirtyRef = useRef(false);
  const hasAdmittedRef = useRef(bed.occupied);
  const saveTimerRef = useRef<number | null>(null);
  const prevBedNumRef = useRef(bed.bedNumber);
  const prevOccupiedRef = useRef(bed.occupied);
  const callbacksRef = useRef({ onAdmitPatient, onSavePatient });
  callbacksRef.current = { onAdmitPatient, onSavePatient };

  const commitNow = useCallback(() => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    if (!dirtyRef.current) return;
    dirtyRef.current = false;

    const targetBedNumber = bedNumberRef.current;
    const withUpdatedTimestamp: PatientData = {
      ...draftRef.current,
      mrn: draftRef.current.mrn.toUpperCase(),
      vitals: {
        ...draftRef.current.vitals,
        updatedAt: new Date().toISOString(),
      },
    };

    if (!hasAdmittedRef.current) {
      hasAdmittedRef.current = true;
      callbacksRef.current.onAdmitPatient(
        targetBedNumber,
        withUpdatedTimestamp,
        receiverNoteRef.current
      );
    } else {
      callbacksRef.current.onSavePatient(
        targetBedNumber,
        withUpdatedTimestamp,
        receiverNoteRef.current
      );
    }
    setAutoSaveStatus('saved');
  }, []);

  const scheduleAutoSave = useCallback(() => {
    dirtyRef.current = true;
    setAutoSaveStatus('saving');
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
    }
    saveTimerRef.current = window.setTimeout(() => {
      commitNow();
    }, 250);
  }, [commitNow]);

  const setDraft = (next: PatientData) => {
    draftRef.current = next;
    setDraftState(next);
    scheduleAutoSave();
  };

  useEffect(() => {
    if (flushRef) {
      flushRef.current = commitNow;
      return () => {
        if (flushRef.current === commitNow) {
          flushRef.current = null;
        }
      };
    }
    return undefined;
  }, [flushRef, commitNow]);

  useEffect(() => {
    const bedChanged = prevBedNumRef.current !== bed.bedNumber;
    const dischargedExternally = prevOccupiedRef.current && !bed.occupied;

    if (bedChanged && dirtyRef.current) {
      // Pastikan edit pada bed sebelumnya tersimpan sebelum berpindah bed
      commitNow();
    }

    if (bedChanged || dischargedExternally) {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      bedNumberRef.current = bed.bedNumber;
      dirtyRef.current = false;
      hasAdmittedRef.current = bed.occupied;
      const initial = bed.patient
        ? structuredClone(bed.patient)
        : createDefaultPatientData(sessionDate);
      draftRef.current = initial;
      setDraftState(initial);
      const initialNote = bed.handover.receiverNote || '';
      receiverNoteRef.current = initialNote;
      setReceiverNoteState(initialNote);
      setNewConsultantText('');
      setNewConsultantRole('Konsulan');
      setNewTaskText('');
      setShowTransfer(false);
      setConfirmDischarge(false);
      setTargetBed(emptyBeds[0]?.bedNumber || 0);
      setAutoSaveStatus('idle');
    } else if (bed.occupied) {
      bedNumberRef.current = bed.bedNumber;
      hasAdmittedRef.current = true;
    }

    prevBedNumRef.current = bed.bedNumber;
    prevOccupiedRef.current = bed.occupied;
  }, [bed.bedNumber, bed.occupied, bed.patient, bed.handover.receiverNote, emptyBeds, sessionDate, commitNow]);

  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') {
        commitNow();
      }
    };
    const handlePageHide = () => {
      commitNow();
    };
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('pagehide', handlePageHide);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('pagehide', handlePageHide);
      if (dirtyRef.current) {
        commitNow();
      } else if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }
    };
  }, [commitNow]);

  const handleClose = () => {
    commitNow();
    onClose();
  };

  const ews = calculateEwsScore(draft.vitals, draft.consciousness);
  const sbarCheck = validateSbarCompleteness(draft);

  const handleAddConsultant = () => {
    const clean = newConsultantText.trim();
    if (!clean) return;
    const current = draft.consultants || [];
    if (!current.some((c) => c.name === clean && c.type === newConsultantRole)) {
      setDraft({
        ...draft,
        consultants: [
          ...current,
          { name: clean, type: newConsultantRole, visited: false },
        ],
      });
    }
    setNewConsultantText('');
  };

  const handleToggleConsultantVisited = (index: number) => {
    const currentList = draft.consultants || [];
    const target = currentList[index];
    if (!target) return;

    if (target.type === 'Konsulan' && !target.visited) {
      setDraft({
        ...draft,
        consultants: currentList.filter((_, idx) => idx !== index),
      });
      return;
    }

    const now = new Date().toISOString();
    setDraft({
      ...draft,
      consultants: currentList.map((c, idx) =>
        idx === index
          ? { ...c, visited: !c.visited, visitedAt: !c.visited ? now : undefined }
          : c
      ),
    });
  };

  const handleRemoveConsultant = (index: number) => {
    setDraft({
      ...draft,
      consultants: (draft.consultants || []).filter((_, idx) => idx !== index),
    });
  };

  const handleAddTask = () => {
    const trimmed = newTaskText.trim();
    if (!trimmed) return;
    setDraft({
      ...draft,
      sbar: {
        ...draft.sbar,
        pendingTasks: [...draft.sbar.pendingTasks, trimmed],
      },
    });
    setNewTaskText('');
  };

  const handleToggleTask = (task: string, fromPending: boolean) => {
    if (fromPending) {
      setDraft({
        ...draft,
        sbar: {
          ...draft.sbar,
          pendingTasks: draft.sbar.pendingTasks.filter((t) => t !== task),
          completedTasks: [...draft.sbar.completedTasks, task],
        },
      });
    } else {
      setDraft({
        ...draft,
        sbar: {
          ...draft.sbar,
          completedTasks: draft.sbar.completedTasks.filter((t) => t !== task),
          pendingTasks: [...draft.sbar.pendingTasks, task],
        },
      });
    }
  };

  const handleRemoveTask = (task: string, fromPending: boolean) => {
    setDraft({
      ...draft,
      sbar: {
        ...draft.sbar,
        pendingTasks: fromPending
          ? draft.sbar.pendingTasks.filter((t) => t !== task)
          : draft.sbar.pendingTasks,
        completedTasks: !fromPending
          ? draft.sbar.completedTasks.filter((t) => t !== task)
          : draft.sbar.completedTasks,
      },
    });
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-end lg:items-stretch lg:justify-end">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="drawer-bed-title"
        className="w-full lg:max-w-2xl bg-white rounded-t-3xl lg:rounded-none lg:rounded-l-2xl border-t lg:border-l border-slate-200 h-[92vh] lg:h-full flex flex-col overflow-hidden"
      >
        <div className="lg:hidden pt-2.5 pb-1 flex justify-center shrink-0">
          <div className="w-10 h-1.5 rounded-full bg-slate-300" />
        </div>

        {/* Sticky Drawer Header */}
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-3 shrink-0 bg-white">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
              <span className="font-mono font-bold text-slate-900 tabular-nums">
                {bed.roomLabel} · {bed.bedCode}
              </span>
              <span aria-hidden="true">·</span>
              <span>{bed.team}</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums text-slate-700">
                EWS {ews.score} ({ews.riskLabel})
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-semibold text-teal-800 tabular-nums">
                Masuk {formatDateId(draft.admittedDate)} ({formatHospitalDays(draft.admittedDate, sessionDate)})
              </span>
            </div>
            <h2
              id="drawer-bed-title"
              className="text-lg font-bold text-slate-900 truncate mt-0.5"
            >
              {draft.name.trim() || `Pasien Baru — ${bed.roomLabel} · ${bed.bedCode}`}
            </h2>
          </div>

          <button
            type="button"
            onClick={handleClose}
            aria-label="Tutup detail bed"
            className="min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center text-slate-500 hover:bg-slate-100 shrink-0 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Clinical Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-6">
          {/* Allergy / Safety Alert Banner */}
          {(draft.safety.hasAllergy ||
            draft.safety.fallRisk === 'Tinggi' ||
            draft.safety.isolation ||
            draft.safety.highAlertMeds) && (
            <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 space-y-1.5 text-xs text-red-900">
              <div className="flex items-center gap-2 font-bold text-red-800">
                <ShieldAlert className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Peringatan Keselamatan Pasien</span>
              </div>
              <ul className="space-y-1 pl-6 list-disc">
                {draft.safety.hasAllergy && (
                  <li>
                    <strong>Alergi:</strong> {draft.safety.allergyNote || 'Periksa rekam medis'}
                  </li>
                )}
                {draft.safety.fallRisk === 'Tinggi' && (
                  <li>
                    <strong>Risiko Jatuh Tinggi:</strong> Pasang pengaman tempat tidur & penanda kuning.
                  </li>
                )}
                {draft.safety.isolation && (
                  <li>
                    <strong>Kewaspadaan Isolasi:</strong> {draft.safety.isolationNote || 'Gunakan APD sesuai protokol'}
                  </li>
                )}
                {draft.safety.highAlertMeds && (
                  <li>
                    <strong>Obat High-Alert:</strong> {draft.safety.highAlertNote || 'Lakukan double-check 2 perawat'}
                  </li>
                )}
              </ul>
            </div>
          )}

          {!sbarCheck.isComplete && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 flex items-start gap-2.5 text-xs text-amber-900">
              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <span className="font-semibold">Data belum lengkap untuk serah terima: </span>
                <span>{sbarCheck.missingFields.join(', ')}</span>
              </div>
            </div>
          )}

          {/* Section 1: Identitas, DPJP & Dokter Konsulan / Rawat Bersama */}
          <section className="space-y-3.5">
            <h3 className="text-sm font-bold text-slate-900 border-b border-slate-200 pb-1.5">
              1. Identitas, Visite DPJP & Dokter Konsulan / Rawat Bersama
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Nama Pasien
                </label>
                <input
                  type="text"
                  value={draft.name}
                  onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                  placeholder="Contoh: Ny. Ratna Dewi"
                  className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-slate-300 text-sm focus:outline-none focus:border-teal-700"
                />
              </div>
              <div className="grid grid-cols-4 gap-2">
                <div className="col-span-2">
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    No. RM
                  </label>
                  <input
                    type="text"
                    value={draft.mrn}
                    onChange={(e) => setDraft({ ...draft, mrn: e.target.value })}
                    placeholder="RM-241201"
                    className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-slate-300 text-sm font-mono focus:outline-none focus:border-teal-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Umur
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={draft.age || ''}
                    onChange={(e) =>
                      setDraft({ ...draft, age: Math.max(0, Number(e.target.value) || 0) })
                    }
                    placeholder="Th"
                    className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-slate-300 text-sm font-mono focus:outline-none focus:border-teal-700"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    JK
                  </label>
                  <select
                    value={draft.gender}
                    onChange={(e) =>
                      setDraft({ ...draft, gender: e.target.value as 'L' | 'P' })
                    }
                    className="w-full min-h-[44px] px-2 py-2 rounded-xl border border-slate-300 text-sm bg-white focus:outline-none focus:border-teal-700"
                  >
                    <option value="L">L</option>
                    <option value="P">P</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Tanggal Masuk
                </label>
                <input
                  type="date"
                  value={draft.admittedDate}
                  onChange={(e) =>
                    setDraft({ ...draft, admittedDate: e.target.value })
                  }
                  className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-slate-300 text-sm font-mono focus:outline-none focus:border-teal-700"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Lama Rawat (Otomatis s/d {formatDateId(sessionDate)})
                </label>
                <div className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-sm font-semibold text-teal-800 flex items-center tabular-nums">
                  {formatHospitalDays(draft.admittedDate, sessionDate)}
                </div>
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Diagnosa Medis
                </label>
                <input
                  type="text"
                  value={draft.diagnosis}
                  onChange={(e) => setDraft({ ...draft, diagnosis: e.target.value })}
                  placeholder="Contoh: DHF Grade II / Pneumonia Komunitas"
                  className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-slate-300 text-sm focus:outline-none focus:border-teal-700"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Dokter DPJP Utama
                </label>
                <DoctorAutocompleteInput
                  value={draft.dpjp}
                  onChange={(val) => setDraft({ ...draft, dpjp: val })}
                  onSelectDoctor={(doc) => setDraft({ ...draft, dpjp: doc.fullName })}
                  doctors={masterDoctors}
                  placeholder="Ketik nama atau spesialisasi DPJP..."
                  ariaLabel="Dokter DPJP Utama"
                />
              </div>

              <div className="flex items-end">
                <button
                  type="button"
                  onClick={() =>
                    setDraft({
                      ...draft,
                      dpjpVisited: !draft.dpjpVisited,
                      dpjpVisitedAt: !draft.dpjpVisited
                        ? new Date().toISOString()
                        : undefined,
                    })
                  }
                  className={`w-full min-h-[44px] px-3.5 py-2 rounded-xl border text-xs font-semibold flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                    draft.dpjpVisited
                      ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                      : 'bg-amber-50/60 border-amber-300 text-amber-900'
                  }`}
                >
                  <span className="flex items-center gap-2">
                    <span
                      className={`w-4 h-4 rounded-xs flex items-center justify-center shrink-0 ${
                        draft.dpjpVisited
                          ? 'bg-emerald-700 text-white'
                          : 'border border-amber-600 bg-white'
                      }`}
                    >
                      {draft.dpjpVisited && <Check className="w-3 h-3" />}
                    </span>
                    <span>
                      {draft.dpjpVisited ? 'DPJP Sudah Visite' : 'DPJP Belum Visite'}
                    </span>
                  </span>
                  {draft.dpjpVisited && draft.dpjpVisitedAt && (
                    <span className="font-mono text-[11px] text-emerald-700 tabular-nums">
                      {formatTimeId(draft.dpjpVisitedAt)}
                    </span>
                  )}
                </button>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Tingkat Kegawatan
                </label>
                <select
                  value={draft.acuity}
                  onChange={(e) =>
                    setDraft({ ...draft, acuity: e.target.value as AcuityLevel })
                  }
                  className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white focus:outline-none focus:border-teal-700"
                >
                  <option value="Stabil">Stabil</option>
                  <option value="Observasi">Observasi</option>
                  <option value="Kritis">Kritis / Prioritas</option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Kesadaran
                </label>
                <select
                  value={draft.consciousness}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      consciousness: e.target.value as ConsciousnessLevel,
                    })
                  }
                  className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white focus:outline-none focus:border-teal-700"
                >
                  <option value="Compos Mentis">Compos Mentis</option>
                  <option value="Apatis">Apatis</option>
                  <option value="Somnolen">Somnolen</option>
                  <option value="Sopor">Sopor</option>
                  <option value="Koma">Koma</option>
                </select>
              </div>
            </div>

            {/* Tambah Dokter Konsulan atau Rawat Bersama + Checklist Visite */}
            <div className="pt-2 space-y-2.5">
              <label className="block text-xs font-semibold text-slate-700">
                Dokter Konsulan atau Rawat Bersama & Status Visite
              </label>

              <div className="flex flex-col sm:flex-row gap-2">
                <DoctorAutocompleteInput
                  value={newConsultantText}
                  onChange={setNewConsultantText}
                  onSelectDoctor={(doc) => setNewConsultantText(doc.fullName)}
                  onSubmitEnterWithoutSelection={handleAddConsultant}
                  doctors={masterDoctors}
                  placeholder="Ketik nama dokter konsulan / raber..."
                  ariaLabel="Dokter Konsulan atau Rawat Bersama"
                />
                <select
                  value={newConsultantRole}
                  onChange={(e) => setNewConsultantRole(e.target.value as DoctorRoleType)}
                  className="min-h-[44px] px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-semibold text-slate-800 focus:outline-none focus:border-teal-700"
                >
                  <option value="Konsulan">Konsulan</option>
                  <option value="Rawat Bersama">Rawat Bersama</option>
                </select>
                <button
                  type="button"
                  onClick={handleAddConsultant}
                  className="min-h-[44px] px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-semibold hover:bg-teal-800 flex items-center justify-center gap-1.5 shrink-0 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>Tambah</span>
                </button>
              </div>

              {(draft.consultants || []).length > 0 && (
                <div className="space-y-2">
                  {draft.consultants.map((c, idx) => (
                    <div
                      key={`${c.name}-${c.type}-${idx}`}
                      className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 text-xs"
                    >
                      <div className="min-w-0 flex-1">
                        <span className="font-bold text-slate-900 block truncate">
                          {c.name}
                        </span>
                        <span className="text-[11px] text-slate-500">
                          Peran: {c.type}
                          {c.visited && c.visitedAt ? ` · Visite ${formatTimeId(c.visitedAt)}` : ''}
                        </span>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleToggleConsultantVisited(idx)}
                          title={
                            c.type === 'Konsulan' && !c.visited
                              ? 'Klik untuk tandai sudah visite & langsung hapus dokter konsulan'
                              : undefined
                          }
                          className={`min-h-[36px] px-3 py-1.5 rounded-lg border text-xs font-semibold flex items-center gap-1.5 cursor-pointer ${
                            c.visited
                              ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                              : 'bg-white border-amber-300 text-amber-800 hover:bg-amber-50'
                          }`}
                        >
                          <span
                            className={`w-3.5 h-3.5 rounded-xs flex items-center justify-center shrink-0 ${
                              c.visited
                                ? 'bg-emerald-700 text-white'
                                : 'border border-amber-600 bg-white'
                            }`}
                          >
                            {c.visited && <Check className="w-2.5 h-2.5" />}
                          </span>
                          <span>{c.visited ? 'Sudah Visite' : 'Belum Visite'}</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => handleRemoveConsultant(idx)}
                          aria-label={`Hapus ${c.name}`}
                          className="p-2 text-slate-400 hover:text-red-600 cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>

          {/* Section 2: Tanda-Tanda Vital (TTV) */}
          <section className="space-y-3">
            <div className="flex items-center justify-between border-b border-slate-200 pb-1.5">
              <h3 className="text-sm font-bold text-slate-900">
                2. Tanda-Tanda Vital Terakhir
              </h3>
              <span className="text-xs font-mono text-slate-500 tabular-nums">
                Update: {formatTimeId(draft.vitals.updatedAt)} · EWS {ews.score}
              </span>
            </div>

            <div className="grid grid-cols-3 sm:grid-cols-6 gap-2.5">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  TD Sistol
                </label>
                <input
                  type="number"
                  value={draft.vitals.systolic}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      vitals: { ...draft.vitals, systolic: Number(e.target.value) || 0 },
                    })
                  }
                  className="w-full min-h-[44px] px-2.5 py-2 rounded-xl border border-slate-300 text-sm font-mono tabular-nums focus:outline-none focus:border-teal-700"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  TD Diastol
                </label>
                <input
                  type="number"
                  value={draft.vitals.diastolic}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      vitals: { ...draft.vitals, diastolic: Number(e.target.value) || 0 },
                    })
                  }
                  className="w-full min-h-[44px] px-2.5 py-2 rounded-xl border border-slate-300 text-sm font-mono tabular-nums focus:outline-none focus:border-teal-700"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Nadi (/mnt)
                </label>
                <input
                  type="number"
                  value={draft.vitals.heartRate}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      vitals: { ...draft.vitals, heartRate: Number(e.target.value) || 0 },
                    })
                  }
                  className="w-full min-h-[44px] px-2.5 py-2 rounded-xl border border-slate-300 text-sm font-mono tabular-nums focus:outline-none focus:border-teal-700"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  RR (/mnt)
                </label>
                <input
                  type="number"
                  value={draft.vitals.respRate}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      vitals: { ...draft.vitals, respRate: Number(e.target.value) || 0 },
                    })
                  }
                  className="w-full min-h-[44px] px-2.5 py-2 rounded-xl border border-slate-300 text-sm font-mono tabular-nums focus:outline-none focus:border-teal-700"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  Suhu (°C)
                </label>
                <input
                  type="number"
                  step="0.1"
                  value={draft.vitals.temperature}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      vitals: { ...draft.vitals, temperature: Number(e.target.value) || 0 },
                    })
                  }
                  className="w-full min-h-[44px] px-2.5 py-2 rounded-xl border border-slate-300 text-sm font-mono tabular-nums focus:outline-none focus:border-teal-700"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  SpO2 (%)
                </label>
                <input
                  type="number"
                  value={draft.vitals.spo2}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      vitals: { ...draft.vitals, spo2: Number(e.target.value) || 0 },
                    })
                  }
                  className="w-full min-h-[44px] px-2.5 py-2 rounded-xl border border-slate-300 text-sm font-mono tabular-nums focus:outline-none focus:border-teal-700"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Skor Nyeri (0–10)
                </label>
                <input
                  type="number"
                  min={0}
                  max={10}
                  value={draft.vitals.painScore}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      vitals: {
                        ...draft.vitals,
                        painScore: Math.min(10, Math.max(0, Number(e.target.value) || 0)),
                      },
                    })
                  }
                  className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-slate-300 text-sm font-mono focus:outline-none focus:border-teal-700"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Suplementasi Oksigen
                </label>
                <div className="flex items-center gap-2">
                  <label className="min-h-[44px] px-3 rounded-xl border border-slate-300 flex items-center gap-2 text-xs font-medium text-slate-700 shrink-0 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={draft.vitals.oxygenSupport}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          vitals: {
                            ...draft.vitals,
                            oxygenSupport: e.target.checked,
                            oxygenDetail: e.target.checked
                              ? draft.vitals.oxygenDetail === 'Udara Ruangan'
                                ? 'Nasal Kanul 3 Lpm'
                                : draft.vitals.oxygenDetail
                              : 'Udara Ruangan',
                          },
                        })
                      }
                      className="w-4 h-4 accent-teal-700"
                    />
                    <span>Pakai O2</span>
                  </label>
                  <input
                    type="text"
                    value={draft.vitals.oxygenDetail}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        vitals: { ...draft.vitals, oxygenDetail: e.target.value },
                      })
                    }
                    placeholder="Contoh: Nasal Kanul 3 Lpm"
                    className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-slate-300 text-sm focus:outline-none focus:border-teal-700"
                  />
                </div>
              </div>
            </div>
          </section>

          {/* Section 3: Dokumentasi SBAR */}
          <section className="space-y-3">
            <h3 className="text-sm font-bold text-slate-900 border-b border-slate-200 pb-1.5">
              3. Catatan Handover SBAR
            </h3>

            <div>
              <label className="block text-xs font-semibold text-slate-800 mb-1">
                S — Situation (Kondisi & keluhan utama terkini)
              </label>
              <textarea
                rows={2}
                value={draft.sbar.situation}
                onChange={(e) =>
                  setDraft({ ...draft, sbar: { ...draft.sbar, situation: e.target.value } })
                }
                className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm focus:outline-none focus:border-teal-700"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-800 mb-1">
                B — Background (Riwayat, terapi berjalan, hasil lab penting)
              </label>
              <textarea
                rows={2}
                value={draft.sbar.background}
                onChange={(e) =>
                  setDraft({ ...draft, sbar: { ...draft.sbar, background: e.target.value } })
                }
                className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm focus:outline-none focus:border-teal-700"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-800 mb-1">
                A — Assessment (Masalah keperawatan, luka/drain, status akses)
              </label>
              <textarea
                rows={2}
                value={draft.sbar.assessment}
                onChange={(e) =>
                  setDraft({ ...draft, sbar: { ...draft.sbar, assessment: e.target.value } })
                }
                className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm focus:outline-none focus:border-teal-700"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-800 mb-1">
                R — Recommendation (Rencana tindakan & kewaspadaan sif berikutnya)
              </label>
              <textarea
                rows={2}
                value={draft.sbar.recommendation}
                onChange={(e) =>
                  setDraft({
                    ...draft,
                    sbar: { ...draft.sbar, recommendation: e.target.value },
                  })
                }
                className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm focus:outline-none focus:border-teal-700"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-800 mb-1">
                Akses IV / Cairan Infus Berjalan
              </label>
              <input
                type="text"
                value={draft.sbar.ivAccess}
                onChange={(e) =>
                  setDraft({ ...draft, sbar: { ...draft.sbar, ivAccess: e.target.value } })
                }
                placeholder="Contoh: IVFD RL 20 tpm tangan kanan hari ke-2"
                className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-slate-300 text-sm focus:outline-none focus:border-teal-700"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-800 mb-1">
                Terapi yang Diberikan (Obat, Injeksi, Cairan, Tindakan Medis)
              </label>
              <textarea
                rows={2}
                value={draft.sbar.therapy || ''}
                onChange={(e) =>
                  setDraft({ ...draft, sbar: { ...draft.sbar, therapy: e.target.value } })
                }
                placeholder="Contoh: IVFD NaCl 0.9% 20 tpm, Inj. Ceftriaxone 2x1 gr IV, Nebulizer Combivent / 8 jam"
                className="w-full px-3 py-2 rounded-xl border border-slate-300 text-sm focus:outline-none focus:border-teal-700"
              />
            </div>
          </section>

          {/* Section 4: Tindakan Operan ke Sif Berikutnya */}
          <section className="space-y-3">
            <h3 className="text-sm font-bold text-slate-900 border-b border-slate-200 pb-1.5">
              4. Tindakan Operan ke Sif Berikutnya (Belum Dilakukan)
            </h3>

            <div className="flex gap-2">
              <input
                type="text"
                value={newTaskText}
                onChange={(e) => setNewTaskText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddTask();
                  }
                }}
                placeholder="Tambah tindakan belum selesai (misal: Cek GDS pukul 18.00)..."
                className="flex-1 min-h-[44px] px-3 py-2 rounded-xl border border-slate-300 text-sm focus:outline-none focus:border-teal-700"
              />
              <button
                type="button"
                onClick={handleAddTask}
                className="min-h-[44px] px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-semibold flex items-center gap-1.5 hover:bg-teal-800 shrink-0 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Tambah</span>
              </button>
            </div>

            <div className="space-y-2">
              {draft.sbar.pendingTasks.map((task, idx) => (
                <div
                  key={`pending-${idx}`}
                  className="flex items-center justify-between gap-2 p-2.5 rounded-xl border border-amber-200 bg-amber-50/50"
                >
                  <button
                    type="button"
                    onClick={() => handleToggleTask(task, true)}
                    className="flex items-center gap-2.5 text-left text-xs font-medium text-slate-900 flex-1 min-h-[36px] cursor-pointer"
                  >
                    <span className="w-5 h-5 rounded-md border-2 border-amber-600 bg-white shrink-0" />
                    <span>{task}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRemoveTask(task, true)}
                    aria-label="Hapus tindakan"
                    className="p-2 text-slate-400 hover:text-red-600 cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}

              {draft.sbar.completedTasks.map((task, idx) => (
                <div
                  key={`done-${idx}`}
                  className="flex items-center justify-between gap-2 p-2.5 rounded-xl border border-slate-200 bg-white"
                >
                  <button
                    type="button"
                    onClick={() => handleToggleTask(task, false)}
                    className="flex items-center gap-2.5 text-left text-xs text-slate-500 line-through flex-1 min-h-[36px] cursor-pointer"
                  >
                    <span className="w-5 h-5 rounded-md bg-teal-700 text-white flex items-center justify-center shrink-0">
                      <Check className="w-3.5 h-3.5" />
                    </span>
                    <span>{task}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRemoveTask(task, false)}
                    aria-label="Hapus tindakan selesai"
                    className="p-2 text-slate-400 hover:text-red-600 cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          </section>

          {/* Section 5: Keselamatan Pasien */}
          <section className="space-y-3">
            <h3 className="text-sm font-bold text-slate-900 border-b border-slate-200 pb-1.5">
              5. Kewaspadaan & Keselamatan Pasien
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-slate-600 mb-1">
                  Risiko Jatuh
                </label>
                <select
                  value={draft.safety.fallRisk}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      safety: { ...draft.safety, fallRisk: e.target.value as FallRiskLevel },
                    })
                  }
                  className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-slate-300 text-sm bg-white focus:outline-none focus:border-teal-700"
                >
                  <option value="Rendah">Rendah</option>
                  <option value="Sedang">Sedang</option>
                  <option value="Tinggi">Tinggi</option>
                </select>
              </div>

              <div className="flex items-end">
                <label className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-slate-300 flex items-center gap-2.5 text-sm font-medium text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={draft.safety.npoStatus}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        safety: { ...draft.safety, npoStatus: e.target.checked },
                      })
                    }
                    className="w-4 h-4 accent-amber-600"
                  />
                  <span>Status Puasa (NPO)</span>
                </label>
              </div>
            </div>

            <div className="space-y-2">
              <label className="flex items-center gap-2.5 text-sm font-medium text-slate-800 cursor-pointer min-h-[36px]">
                <input
                  type="checkbox"
                  checked={draft.safety.hasAllergy}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      safety: { ...draft.safety, hasAllergy: e.target.checked },
                    })
                  }
                  className="w-4 h-4 accent-red-600"
                />
                <span>Alergi Obat / Makanan</span>
              </label>
              {draft.safety.hasAllergy && (
                <input
                  type="text"
                  value={draft.safety.allergyNote}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      safety: { ...draft.safety, allergyNote: e.target.value },
                    })
                  }
                  placeholder="Detail alergi..."
                  className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-red-300 text-sm focus:outline-none focus:border-red-600"
                />
              )}

              <label className="flex items-center gap-2.5 text-sm font-medium text-slate-800 cursor-pointer min-h-[36px]">
                <input
                  type="checkbox"
                  checked={draft.safety.highAlertMeds}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      safety: { ...draft.safety, highAlertMeds: e.target.checked },
                    })
                  }
                  className="w-4 h-4 accent-red-600"
                />
                <span>Terapi Obat High-Alert / Transfusi / AV Shunt</span>
              </label>
              {draft.safety.highAlertMeds && (
                <input
                  type="text"
                  value={draft.safety.highAlertNote}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      safety: { ...draft.safety, highAlertNote: e.target.value },
                    })
                  }
                  placeholder="Detail obat high-alert / perhatian khusus..."
                  className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-slate-300 text-sm focus:outline-none focus:border-teal-700"
                />
              )}

              <label className="flex items-center gap-2.5 text-sm font-medium text-slate-800 cursor-pointer min-h-[36px]">
                <input
                  type="checkbox"
                  checked={draft.safety.isolation}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      safety: { ...draft.safety, isolation: e.target.checked },
                    })
                  }
                  className="w-4 h-4 accent-amber-600"
                />
                <span>Pasien Isolasi (Airborne / Droplet / Kontak)</span>
              </label>
              {draft.safety.isolation && (
                <input
                  type="text"
                  value={draft.safety.isolationNote}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      safety: { ...draft.safety, isolationNote: e.target.value },
                    })
                  }
                  placeholder="Jenis isolasi & kewaspadaan APD..."
                  className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-slate-300 text-sm focus:outline-none focus:border-teal-700"
                />
              )}
            </div>
          </section>

          {/* Section 6: Catatan Verifikasi Penerima & Manajemen Bed */}
          <section className="space-y-3">
            <h3 className="text-sm font-bold text-slate-900 border-b border-slate-200 pb-1.5">
              6. Catatan Penerima & Manajemen Bed
            </h3>

            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                Catatan Penerima Operan / Kashift ({nurseTeamLabel || 'Tim Sif'})
              </label>
              <input
                type="text"
                value={receiverNote}
                onChange={(e) => {
                  const next = e.target.value;
                  receiverNoteRef.current = next;
                  setReceiverNoteState(next);
                  scheduleAutoSave();
                }}
                placeholder="Contoh: Gelang identitas, cairan infus, dan luka sudah dicek bersama..."
                className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-slate-300 text-sm focus:outline-none focus:border-teal-700"
              />
            </div>

            {bed.occupied && (
              <div className="flex flex-wrap items-center gap-2 pt-1">
                {emptyBeds.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowTransfer((prev) => !prev)}
                    className="min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 flex items-center gap-1.5 cursor-pointer"
                  >
                    <ArrowRightLeft className="w-4 h-4" />
                    <span>Pindah Bed</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setConfirmDischarge(true)}
                  className="min-h-[44px] px-3.5 py-2 rounded-xl border border-red-200 text-xs font-semibold text-red-700 hover:bg-red-50 flex items-center gap-1.5 cursor-pointer"
                >
                  <LogOut className="w-4 h-4" />
                  <span>Pasien KRS (Kosongkan Bed)</span>
                </button>
              </div>
            )}

            {showTransfer && emptyBeds.length > 0 && (
              <div className="p-3 rounded-xl border border-slate-200 bg-slate-50 flex flex-wrap items-center gap-2">
                <span className="text-xs font-medium text-slate-700">
                  Pindahkan pasien ke:
                </span>
                <select
                  value={targetBed}
                  onChange={(e) => setTargetBed(Number(e.target.value))}
                  className="min-h-[40px] px-3 py-1.5 rounded-lg border border-slate-300 text-xs bg-white font-mono"
                >
                  {emptyBeds.map((eb) => (
                    <option key={eb.bedNumber} value={eb.bedNumber}>
                      {eb.roomLabel} · {eb.bedCode}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => {
                    onTransfer(bed.bedNumber, targetBed);
                    onClose();
                  }}
                  className="min-h-[40px] px-3.5 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-semibold cursor-pointer"
                >
                  Konfirmasi Pindah
                </button>
              </div>
            )}

            {confirmDischarge && (
              <div className="p-3.5 rounded-xl border border-red-200 bg-red-50 space-y-2.5">
                <p className="text-xs font-medium text-red-900">
                  Catat KRS & kosongkan <strong>{bed.roomLabel} · {bed.bedCode}</strong> atas nama{' '}
                  <strong>{draft.name}</strong>?
                </p>
                <div>
                  <label className="block text-[11px] font-semibold text-red-900 mb-1">
                    Status Keluar (KRS)
                  </label>
                  <select
                    value={dischargeReason}
                    onChange={(e) => setDischargeReason(e.target.value)}
                    className="w-full min-h-[40px] px-3 py-1.5 rounded-lg border border-red-200 bg-white text-xs font-medium text-slate-800 focus:outline-none focus:border-red-600"
                  >
                    <option value="Pulang Medis / Sembuh">Pulang Medis / Sembuh</option>
                    <option value="Pulang Atas Permintaan Sendiri (APS)">
                      Pulang Atas Permintaan Sendiri (APS)
                    </option>
                    <option value="Pindah Ruangan / ICU">Pindah Ruangan / ICU</option>
                    <option value="Dirujuk ke RS Lain">Dirujuk ke RS Lain</option>
                    <option value="Meninggal">Meninggal</option>
                  </select>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      onDischarge(bed.bedNumber, dischargeReason);
                      onClose();
                    }}
                    className="min-h-[40px] px-3.5 py-1.5 rounded-lg bg-red-700 text-white text-xs font-semibold cursor-pointer"
                  >
                    Ya, Catat KRS & Kosongkan Bed
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDischarge(false)}
                    className="min-h-[40px] px-3.5 py-1.5 rounded-lg bg-white border border-slate-300 text-xs font-medium text-slate-700 cursor-pointer"
                  >
                    Batal
                  </button>
                </div>
              </div>
            )}
          </section>
        </div>

        {/* Sticky Bottom Action Footer */}
        <div className="px-5 py-3.5 border-t border-slate-200 bg-white flex flex-wrap items-center justify-between gap-3 shrink-0 pb-safe">
          <div className="text-xs text-slate-500">
            {autoSaveStatus === 'saving' ? (
              <span className="text-amber-700 font-medium">Menyimpan otomatis...</span>
            ) : autoSaveStatus === 'saved' ? (
              <span className="text-teal-700 font-semibold">Tersimpan otomatis</span>
            ) : (
              <span>Perubahan tersimpan otomatis saat diisi.</span>
            )}
          </div>

          <div className="flex items-center gap-2.5 w-full sm:w-auto justify-end">
            <button
              type="button"
              onClick={handleClose}
              className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-300 bg-white text-slate-900 text-xs font-semibold hover:bg-slate-50 flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span>Tutup</span>
            </button>

            {bed.occupied && (
              <button
                type="button"
                onClick={() => {
                  commitNow();
                  onToggleVerify(bed.bedNumber, !bed.handover.verified, receiverNoteRef.current);
                }}
                className={`min-h-[44px] px-4 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
                  bed.handover.verified
                    ? 'bg-emerald-700 text-white hover:bg-emerald-800'
                    : 'bg-teal-700 text-white hover:bg-teal-800'
                }`}
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>
                  {bed.handover.verified ? 'Sudah Terverifikasi' : 'Verifikasi Operan'}
                </span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
