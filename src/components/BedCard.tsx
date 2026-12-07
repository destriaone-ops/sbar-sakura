import React from 'react';
import {
  AlertTriangle,
  BedDouble,
  Check,
  CheckCircle2,
  ChevronRight,
  Circle,
  Clock,
  LogOut,
  ShieldAlert,
} from 'lucide-react';
import { BedRecord, DoctorRoleType } from '../types/handover';
import {
  calculateEwsScore,
  formatDateId,
  formatHospitalDays,
  validateSbarCompleteness,
} from '../utils/ews';
import { maskMrn, maskPatientName } from '../utils/privacy';

interface BedCardProps {
  bed: BedRecord;
  sessionDate: string;
  isSelected?: boolean;
  privacyMasked?: boolean;
  onSelect: (bed: BedRecord) => void;
  onQuickVerify: (bedNumber: number, nextState: boolean) => void;
  onQuickToggleTask?: (bedNumber: number, taskText: string) => void;
  onQuickToggleDpjpVisit?: (bedNumber: number, visited: boolean) => void;
  onQuickToggleConsultantVisit?: (
    bedNumber: number,
    doctorName: string,
    role: DoctorRoleType,
    visited: boolean
  ) => void;
  onQuickAdmit: (bed: BedRecord) => void;
  onQuickKrs: (bed: BedRecord) => void;
}

export const BedCard: React.FC<BedCardProps> = ({
  bed,
  sessionDate,
  isSelected = false,
  privacyMasked = false,
  onSelect,
  onQuickVerify,
  onQuickToggleTask,
  onQuickToggleDpjpVisit,
  onQuickToggleConsultantVisit,
  onQuickAdmit,
  onQuickKrs,
}) => {
  if (!bed.occupied || !bed.patient) {
    return (
      <div
        className={`rounded-2xl border transition-colors duration-150 p-4 flex flex-col justify-between gap-3 ${
          isSelected
            ? 'border-teal-700 bg-teal-50/40'
            : bed.roomType === 'VIP'
              ? 'border-dashed border-amber-300 bg-amber-50/20 hover:bg-white hover:border-amber-400'
              : 'border-dashed border-slate-300 bg-slate-50/60 hover:bg-white hover:border-slate-400'
        }`}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="flex items-center gap-1.5 text-xs text-slate-500">
              <span className="font-mono font-semibold text-slate-800 tabular-nums">
                {bed.bedCode}
              </span>
              <span aria-hidden="true">·</span>
              <span>{bed.roomLabel}</span>
              <span aria-hidden="true">·</span>
              <span>{bed.team}</span>
            </div>
            <p className="mt-1.5 text-sm font-medium text-slate-500">
              {bed.roomType === 'VIP' ? 'Kamar 1 Bed Kosong' : 'Tempat Tidur Kosong'}
            </p>
          </div>
          <BedDouble className="w-4 h-4 text-slate-400 shrink-0 mt-0.5" aria-hidden="true" />
        </div>

        <button
          type="button"
          onClick={() => onQuickAdmit(bed)}
          className="w-full min-h-[44px] px-4 py-2 rounded-xl border border-slate-300 bg-white text-slate-800 text-xs font-semibold hover:border-teal-700 hover:text-teal-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          + Terima Pasien Baru
        </button>
      </div>
    );
  }

  const p = bed.patient;
  const ews = calculateEwsScore(p.vitals, p.consciousness);
  const sbarCheck = validateSbarCompleteness(p);

  const isCritical = p.acuity === 'Kritis';
  const isObservasi = p.acuity === 'Observasi';

  const cardSurfaceClass = isSelected
    ? 'border-teal-700 bg-teal-50/30 shadow-sm'
    : isCritical
      ? 'border-red-200 bg-red-50/30 hover:border-red-300'
      : isObservasi
        ? 'border-amber-200 bg-amber-50/20 hover:border-amber-300'
        : 'border-slate-200 bg-white hover:border-slate-300';

  const acuityTextClass = isCritical
    ? 'text-red-700 font-semibold'
    : isObservasi
      ? 'text-amber-700 font-semibold'
      : 'text-emerald-700 font-medium';

  const safetyAlerts: string[] = [];
  if (p.safety.hasAllergy) safetyAlerts.push(`Alergi: ${p.safety.allergyNote || 'Ada'}`);
  if (p.safety.fallRisk === 'Tinggi') safetyAlerts.push('Risiko Jatuh Tinggi');
  if (p.safety.npoStatus) safetyAlerts.push('Puasa (NPO)');
  if (p.safety.isolation) safetyAlerts.push('Isolasi');
  if (p.safety.highAlertMeds) safetyAlerts.push('Obat High-Alert');

  return (
    <article
      className={`rounded-2xl border transition-colors duration-150 p-4 flex flex-col justify-between gap-3 ${cardSurfaceClass}`}
    >
      <div className="space-y-2.5">
        <button
          type="button"
          onClick={() => onSelect(bed)}
          className="text-left w-full focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-700 rounded-lg cursor-pointer"
        >
          {/* Top Metadata Line */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs text-slate-500 min-w-0">
              <span className="font-mono font-bold text-slate-900 tabular-nums shrink-0">
                {bed.bedCode}
              </span>
              <span aria-hidden="true">·</span>
              <span className="truncate">{bed.roomLabel}</span>
              <span aria-hidden="true">·</span>
              <span className="shrink-0">{bed.team}</span>
            </div>

            <div className={`flex items-center gap-1 text-xs shrink-0 ${acuityTextClass}`}>
              {isCritical && <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />}
              <span>{p.acuity}</span>
              <span aria-hidden="true" className="text-slate-300">·</span>
              <span className="font-mono tabular-nums">EWS {ews.score}</span>
            </div>
          </div>

          {/* Primary Identity */}
          <div className="mt-2 flex items-start justify-between gap-2">
            <div className="min-w-0">
              <h3 className="text-base font-semibold text-slate-900 truncate">
                {privacyMasked ? maskPatientName(p.name) : p.name}
              </h3>
              <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                <span className="font-mono text-slate-700">
                  {privacyMasked ? maskMrn(p.mrn) : p.mrn}
                </span>
                <span aria-hidden="true"> · </span>
                <span>{p.age} th / {p.gender}</span>
              </p>
              <p className="text-[11px] text-slate-600 mt-0.5 tabular-nums">
                <span>Masuk: {formatDateId(p.admittedDate)}</span>
                <span aria-hidden="true"> · </span>
                <span className="font-semibold text-teal-800">
                  {formatHospitalDays(p.admittedDate, sessionDate)}
                </span>
              </p>
            </div>
            <ChevronRight className="w-4 h-4 text-slate-400 shrink-0 mt-1" aria-hidden="true" />
          </div>

          {/* Diagnosis */}
          <p className="mt-1.5 text-xs font-medium text-slate-700 line-clamp-1">
            {p.diagnosis}
          </p>

          {/* Compact Vitals Grid (Tabular Numerals) */}
          <div className="mt-2.5 pt-2.5 border-t border-slate-100 grid grid-cols-4 gap-2 text-[11px] font-mono tabular-nums">
            <div>
              <span className="block text-slate-400 font-sans">TD</span>
              <span className="font-semibold text-slate-800">
                {p.vitals.systolic}/{p.vitals.diastolic}
              </span>
            </div>
            <div>
              <span className="block text-slate-400 font-sans">N / RR</span>
              <span className="font-semibold text-slate-800">
                {p.vitals.heartRate} / {p.vitals.respRate}
              </span>
            </div>
            <div>
              <span className="block text-slate-400 font-sans">Suhu</span>
              <span className={`font-semibold ${p.vitals.temperature >= 38 ? 'text-red-700' : 'text-slate-800'}`}>
                {p.vitals.temperature.toFixed(1)}°
              </span>
            </div>
            <div>
              <span className="block text-slate-400 font-sans">SpO2</span>
              <span className={`font-semibold ${p.vitals.spo2 <= 93 ? 'text-red-700' : 'text-slate-800'}`}>
                {p.vitals.spo2}%
              </span>
            </div>
          </div>

          {/* Infus & Terapi yang Diberikan */}
          <div className="mt-2.5 pt-2.5 border-t border-slate-100 space-y-1 text-[11px] leading-snug">
            <p className="text-slate-700 line-clamp-2">
              <span className="font-semibold text-teal-800">Infus:</span>{' '}
              <span className={p.sbar.ivAccess?.trim() ? 'text-slate-800' : 'text-slate-400 italic'}>
                {p.sbar.ivAccess?.trim() || 'Belum diisi'}
              </span>
            </p>
            <p className="text-slate-700 whitespace-pre-line line-clamp-3">
              <span className="font-semibold text-slate-900">Terapi:</span>{' '}
              <span className={p.sbar.therapy?.trim() ? 'text-slate-800' : 'text-slate-400 italic'}>
                {p.sbar.therapy?.trim() || 'Belum diisi'}
              </span>
            </p>
          </div>

          {/* Safety Alerts */}
          {safetyAlerts.length > 0 && (
            <div className="mt-2.5 flex items-start gap-1.5 text-xs text-red-700 font-medium">
              <ShieldAlert className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
              <span className="line-clamp-1">{safetyAlerts.join(' · ')}</span>
            </div>
          )}
        </button>

        {/* Checklist Visite DPJP & Konsulan / Rawat Bersama */}
        <div className="pt-2 border-t border-slate-100 space-y-1.5">
          <button
            type="button"
            onClick={() =>
              onQuickToggleDpjpVisit
                ? onQuickToggleDpjpVisit(bed.bedNumber, !p.dpjpVisited)
                : onSelect(bed)
            }
            className={`w-full text-left px-2.5 py-1.5 rounded-lg border text-[11px] flex items-center justify-between gap-2 transition-colors cursor-pointer ${
              p.dpjpVisited
                ? 'bg-emerald-50/60 border-emerald-200 text-emerald-900'
                : 'bg-slate-50 border-slate-200 text-slate-800 hover:bg-slate-100'
            }`}
          >
            <span className="flex items-center gap-2 min-w-0">
              <span
                className={`w-3.5 h-3.5 rounded-xs flex items-center justify-center shrink-0 ${
                  p.dpjpVisited
                    ? 'bg-emerald-700 text-white'
                    : 'border border-slate-400 bg-white'
                }`}
              >
                {p.dpjpVisited && <Check className="w-2.5 h-2.5" />}
              </span>
              <span className="truncate">
                <strong>DPJP:</strong> {p.dpjp}
              </span>
            </span>
            <span
              className={`font-semibold shrink-0 ${
                p.dpjpVisited ? 'text-emerald-700' : 'text-amber-700'
              }`}
            >
              {p.dpjpVisited ? 'Sudah Visite' : 'Belum Visite'}
            </span>
          </button>

          {(p.consultants || []).map((c, idx) => (
            <button
              key={`${bed.bedNumber}-cons-${idx}`}
              type="button"
              onClick={() =>
                onQuickToggleConsultantVisit
                  ? onQuickToggleConsultantVisit(bed.bedNumber, c.name, c.type, !c.visited)
                  : onSelect(bed)
              }
              title={
                c.type === 'Konsulan' && !c.visited
                  ? 'Klik saat sudah visite untuk langsung menghapus nama dokter konsulan'
                  : undefined
              }
              className={`w-full text-left px-2.5 py-1.5 rounded-lg border text-[11px] flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                c.visited
                  ? 'bg-emerald-50/60 border-emerald-200 text-emerald-900'
                  : 'bg-slate-50 border-slate-200 text-slate-800 hover:bg-slate-100'
              }`}
            >
              <span className="flex items-center gap-2 min-w-0">
                <span
                  className={`w-3.5 h-3.5 rounded-xs flex items-center justify-center shrink-0 ${
                    c.visited
                      ? 'bg-emerald-700 text-white'
                      : 'border border-slate-400 bg-white'
                  }`}
                >
                  {c.visited && <Check className="w-2.5 h-2.5" />}
                </span>
                <span className="truncate">
                  <strong>{c.type}:</strong> {c.name}
                </span>
              </span>
              <span
                className={`font-semibold shrink-0 ${
                  c.visited ? 'text-emerald-700' : 'text-amber-700'
                }`}
              >
                {c.visited ? 'Sudah Visite' : 'Belum Visite'}
              </span>
            </button>
          ))}
        </div>

        {/* Tindakan Belum Dilakukan (Operan ke Sif Berikutnya) */}
        {p.sbar.pendingTasks.length > 0 && (
          <div className="pt-2 border-t border-slate-100 space-y-1.5">
            <div className="flex items-center justify-between text-[11px] font-semibold text-amber-800">
              <span className="flex items-center gap-1">
                <Clock className="w-3 h-3 shrink-0" aria-hidden="true" />
                <span>Tindakan Belum Selesai ({p.sbar.pendingTasks.length})</span>
              </span>
            </div>
            <div className="space-y-1">
              {p.sbar.pendingTasks.slice(0, 2).map((task, i) => (
                <button
                  key={`${bed.bedNumber}-task-${i}`}
                  type="button"
                  onClick={() =>
                    onQuickToggleTask
                      ? onQuickToggleTask(bed.bedNumber, task)
                      : onSelect(bed)
                  }
                  className="w-full text-left px-2.5 py-1.5 rounded-lg bg-amber-50/70 border border-amber-200/80 hover:bg-amber-100/70 text-[11px] text-slate-800 flex items-start gap-2 transition-colors cursor-pointer"
                >
                  <span className="w-3.5 h-3.5 mt-0.5 rounded-xs border border-amber-700 bg-white shrink-0" />
                  <span className="line-clamp-1 flex-1">{task}</span>
                </button>
              ))}
              {p.sbar.pendingTasks.length > 2 && (
                <button
                  type="button"
                  onClick={() => onSelect(bed)}
                  className="text-[11px] font-medium text-teal-800 hover:underline pl-1 cursor-pointer"
                >
                  +{p.sbar.pendingTasks.length - 2} tindakan lainnya...
                </button>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Bottom Action Bar */}
      <div className="pt-2.5 border-t border-slate-100 flex items-center justify-between gap-2">
        <div className="text-[11px] text-slate-500 min-w-0 truncate">
          {!sbarCheck.isComplete ? (
            <span className="text-amber-700 font-medium">
              SBAR belum lengkap ({sbarCheck.missingFields.length})
            </span>
          ) : bed.handover.verified ? (
            <span className="text-emerald-700 font-medium">
              Operan terverifikasi
            </span>
          ) : (
            <span>Siap dioperkan</span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onQuickKrs(bed);
            }}
            title="Catat Pasien KRS & Kosongkan Bed"
            className="min-h-[44px] px-2.5 py-2 rounded-xl border border-slate-300 bg-white text-slate-700 hover:border-red-300 hover:bg-red-50 hover:text-red-700 text-xs font-semibold flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>KRS</span>
          </button>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onQuickVerify(bed.bedNumber, !bed.handover.verified);
            }}
            className={`min-h-[44px] px-3 py-2 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              bed.handover.verified
                ? 'bg-emerald-50 text-emerald-800 border border-emerald-200 hover:bg-emerald-100'
                : 'bg-slate-900 text-white hover:bg-teal-800'
            }`}
          >
            {bed.handover.verified ? (
              <>
                <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Terverifikasi</span>
              </>
            ) : (
              <>
                <Circle className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Verifikasi</span>
              </>
            )}
          </button>
        </div>
      </div>
    </article>
  );
};
