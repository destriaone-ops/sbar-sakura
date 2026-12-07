import {
  BedRecord,
  DoctorRoleType,
  PatientData,
  PatientMovementEntry,
  ShiftSession,
  ShiftType,
  VitalSigns,
} from '../types/handover';

export function getNextShiftLabel(shift: ShiftType): ShiftType {
  if (shift === 'Pagi') return 'Sore';
  if (shift === 'Sore') return 'Malam';
  return 'Pagi';
}

export function calculateEwsScore(vitals: VitalSigns, consciousness: PatientData['consciousness']): {
  score: number;
  riskLabel: 'Normal' | 'Waspada' | 'Tinggi';
} {
  let score = 0;

  if (vitals.respRate <= 8 || vitals.respRate >= 25) score += 3;
  else if (vitals.respRate >= 21 && vitals.respRate <= 24) score += 2;
  else if (vitals.respRate >= 9 && vitals.respRate <= 11) score += 1;

  if (vitals.spo2 <= 91) score += 3;
  else if (vitals.spo2 >= 92 && vitals.spo2 <= 93) score += 2;
  else if (vitals.spo2 >= 94 && vitals.spo2 <= 95) score += 1;

  if (vitals.oxygenSupport) score += 2;

  if (vitals.temperature <= 35.0) score += 3;
  else if (vitals.temperature >= 39.1) score += 2;
  else if ((vitals.temperature >= 35.1 && vitals.temperature <= 36.0) || (vitals.temperature >= 38.1 && vitals.temperature <= 39.0)) score += 1;

  if (vitals.systolic <= 90 || vitals.systolic >= 220) score += 3;
  else if (vitals.systolic >= 91 && vitals.systolic <= 100) score += 2;
  else if (vitals.systolic >= 101 && vitals.systolic <= 110) score += 1;

  if (vitals.heartRate <= 40 || vitals.heartRate >= 131) score += 3;
  else if (vitals.heartRate >= 111 && vitals.heartRate <= 130) score += 2;
  else if ((vitals.heartRate >= 41 && vitals.heartRate <= 50) || (vitals.heartRate >= 91 && vitals.heartRate <= 110)) score += 1;

  if (consciousness !== 'Compos Mentis') score += 3;

  const riskLabel = score >= 5 ? 'Tinggi' : score >= 3 ? 'Waspada' : 'Normal';
  return { score, riskLabel };
}

export function validateSbarCompleteness(patient: PatientData): {
  isComplete: boolean;
  missingFields: string[];
} {
  const missing: string[] = [];
  if (!patient.name.trim()) missing.push('Nama Pasien');
  if (!patient.mrn.trim()) missing.push('No. RM');
  if (!patient.diagnosis.trim()) missing.push('Diagnosa Medis');
  if (!patient.sbar.situation.trim()) missing.push('Situation (S)');
  if (!patient.sbar.background.trim()) missing.push('Background (B)');
  if (!patient.sbar.assessment.trim()) missing.push('Assessment (A)');
  if (!patient.sbar.recommendation.trim()) missing.push('Recommendation (R)');
  if (patient.safety.hasAllergy && !patient.safety.allergyNote.trim()) {
    missing.push('Detail Alergi');
  }
  return {
    isComplete: missing.length === 0,
    missingFields: missing,
  };
}

export function formatTimeId(isoString?: string): string {
  if (!isoString) return '-';
  try {
    const date = new Date(isoString);
    return date.toLocaleTimeString('id-ID', {
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '-';
  }
}

export function formatDateId(dateString?: string): string {
  if (!dateString) return '-';
  try {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateString.trim());
    const date = match
      ? new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
      : new Date(dateString);
    if (isNaN(date.getTime())) return dateString;
    return date.toLocaleDateString('id-ID', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  } catch {
    return dateString;
  }
}

export function calculateHospitalDays(
  admittedDate?: string,
  referenceDate?: string
): number | null {
  if (!admittedDate) return null;
  const admitMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(admittedDate.trim());
  if (!admitMatch) return null;

  const refStr = referenceDate || new Date().toLocaleDateString('en-CA');
  const refMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(refStr.trim());
  if (!refMatch) return null;

  const admitUtc = Date.UTC(
    Number(admitMatch[1]),
    Number(admitMatch[2]) - 1,
    Number(admitMatch[3])
  );
  const refUtc = Date.UTC(
    Number(refMatch[1]),
    Number(refMatch[2]) - 1,
    Number(refMatch[3])
  );

  const diffDays = Math.floor((refUtc - admitUtc) / 86400000);
  if (diffDays < 0) return 0;
  return diffDays + 1;
}

export function formatHospitalDays(
  admittedDate?: string,
  referenceDate?: string
): string {
  const days = calculateHospitalDays(admittedDate, referenceDate);
  if (days === null) return 'Hari Rawat -';
  if (days === 0) return 'Hari Rawat 0';
  return `Hari Rawat ke-${days}`;
}

export interface DailyCensusItem {
  id: string;
  type: 'MRS' | 'KRS';
  bedCode: string;
  roomLabel: string;
  patientName: string;
  mrn: string;
  diagnosis?: string;
  dpjp?: string;
  note: string;
  shift?: string;
  recordedAt?: string;
  source: 'active_bed' | 'log';
}

export interface DailyCensusSummary {
  date: string;
  mrsCount: number;
  krsCount: number;
  netChange: number;
  mrsList: DailyCensusItem[];
  krsList: DailyCensusItem[];
}

export function computeDailyCensus(
  beds: BedRecord[],
  movements: PatientMovementEntry[],
  targetDate: string
): DailyCensusSummary {
  const mrsLogs = movements.filter((m) => m.type === 'MRS' && m.date === targetDate);
  const krsLogs = movements.filter((m) => m.type === 'KRS' && m.date === targetDate);

  const mrsList: DailyCensusItem[] = [];
  const seenKeys = new Set<string>();

  for (const bed of beds) {
    if (!bed.occupied || !bed.patient) continue;
    if (bed.patient.admittedDate !== targetDate) continue;
    const p = bed.patient;
    const matchingLog = mrsLogs.find(
      (m) =>
        (p.mrn && m.mrn.toUpperCase() === p.mrn.toUpperCase()) ||
        (m.roomLabel === bed.roomLabel &&
          m.bedCode === bed.bedCode &&
          m.patientName.toLowerCase() === p.name.toLowerCase())
    );
    const key = `${p.mrn.toUpperCase()}|${p.name.toLowerCase()}`;
    seenKeys.add(key);
    mrsList.push({
      id: matchingLog?.id || `active-mrs-${bed.bedNumber}`,
      type: 'MRS',
      bedCode: bed.bedCode,
      roomLabel: bed.roomLabel,
      patientName: p.name,
      mrn: p.mrn,
      diagnosis: p.diagnosis,
      dpjp: p.dpjp,
      note: matchingLog?.note || 'Masuk Rawat Inap',
      shift: matchingLog?.shift,
      recordedAt: matchingLog?.recordedAt,
      source: 'active_bed',
    });
  }

  for (const log of mrsLogs) {
    const key = `${log.mrn.toUpperCase()}|${log.patientName.toLowerCase()}`;
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    mrsList.push({
      id: log.id,
      type: 'MRS',
      bedCode: log.bedCode,
      roomLabel: log.roomLabel,
      patientName: log.patientName,
      mrn: log.mrn,
      diagnosis: log.diagnosis,
      dpjp: log.dpjp,
      note: log.note,
      shift: log.shift,
      recordedAt: log.recordedAt,
      source: 'log',
    });
  }

  const krsList: DailyCensusItem[] = krsLogs.map((log) => ({
    id: log.id,
    type: 'KRS',
    bedCode: log.bedCode,
    roomLabel: log.roomLabel,
    patientName: log.patientName,
    mrn: log.mrn,
    diagnosis: log.diagnosis,
    dpjp: log.dpjp,
    note: log.note,
    shift: log.shift,
    recordedAt: log.recordedAt,
    source: 'log',
  }));

  return {
    date: targetDate,
    mrsCount: mrsList.length,
    krsCount: krsList.length,
    netChange: mrsList.length - krsList.length,
    mrsList,
    krsList,
  };
}

export function buildWhatsAppHandoverReport(
  beds: BedRecord[],
  session: ShiftSession,
  movements: PatientMovementEntry[] = []
): string {
  const occupiedBeds = beds.filter((b) => b.occupied && b.patient);
  const criticalBeds = occupiedBeds.filter((b) => b.patient?.acuity === 'Kritis');
  const obsBeds = occupiedBeds.filter((b) => b.patient?.acuity === 'Observasi');
  const verifiedCount = occupiedBeds.filter((b) => b.handover.verified).length;
  const totalPendingTasks = occupiedBeds.reduce(
    (sum, b) => sum + (b.patient?.sbar.pendingTasks.length || 0),
    0
  );
  const census = computeDailyCensus(beds, movements, session.date);
  const netStr = census.netChange > 0 ? `+${census.netChange}` : `${census.netChange}`;

  const nextShift = getNextShiftLabel(session.shift);

  const lines: string[] = [
    `*LAPORAN SERAH TERIMA (HANDOVER) RUANGAN SAKURA*`,
    `Tanggal: ${session.date} | Sif Berjalan: ${session.shift}`,
    `*Tim Sif ${session.shift} (Pemberi Operan):*`,
    `- Kashift: ${session.kashift || '-'}`,
    `- Perawat Pelaksana 1: ${session.perawatPelaksana1 || '-'}`,
    `- Perawat Pelaksana 2: ${session.perawatPelaksana2 || '-'}`,
    `*Tim Sif ${nextShift} (Penerima / Sif Berikutnya):*`,
    `- Kashift: ${session.nextKashift || '-'}`,
    `- Perawat Pelaksana 1: ${session.nextPerawatPelaksana1 || '-'}`,
    `- Perawat Pelaksana 2: ${session.nextPerawatPelaksana2 || '-'}`,
    `BOR Terisi: ${occupiedBeds.length}/33 Bed | Terverifikasi: ${verifiedCount}/${occupiedBeds.length}`,
    `Mutasi Harian: MRS ${census.mrsCount} pasien | KRS ${census.krsCount} pasien (Selisih: ${netStr})`,
    `Prioritas: ${criticalBeds.length} Kritis, ${obsBeds.length} Observasi | Tindakan Belum Selesai: ${totalPendingTasks}`,
    ``,
  ];

  if (session.generalWardNote.trim()) {
    lines.push(`*Catatan Umum Ruangan:* ${session.generalWardNote.trim()}`);
    lines.push(``);
  }

  for (const bed of occupiedBeds) {
    const p = bed.patient!;
    const ews = calculateEwsScore(p.vitals, p.consciousness);
    const flags: string[] = [];
    if (p.safety.hasAllergy) flags.push(`ALERGI: ${p.safety.allergyNote}`);
    if (p.safety.fallRisk === 'Tinggi') flags.push('Risiko Jatuh Tinggi');
    if (p.safety.npoStatus) flags.push('PUASA');
    if (p.safety.isolation) flags.push('ISOLASI');

    const dpjpStatus = p.dpjpVisited ? 'Sudah Visite' : 'Belum Visite';
    const konsulanStr =
      p.consultants && p.consultants.length > 0
        ? ` | ${p.consultants
            .map((c) => `${c.type}: ${c.name} (${c.visited ? 'Sudah Visite' : 'Belum Visite'})`)
            .join('; ')}`
        : '';

    lines.push(
      `*${bed.roomLabel} (${bed.bedCode})* — *${p.name}* (${p.age}th/${p.gender}) | RM: ${p.mrn}`
    );
    lines.push(
      `Masuk: ${formatDateId(p.admittedDate)} (${formatHospitalDays(p.admittedDate, session.date)}) | Status: ${p.acuity} (EWS ${ews.score})`
    );
    lines.push(
      `Dx: ${p.diagnosis} | DPJP: ${p.dpjp} (${dpjpStatus})${konsulanStr}`
    );
    lines.push(
      `TTV: TD ${p.vitals.systolic}/${p.vitals.diastolic}, N ${p.vitals.heartRate}, RR ${p.vitals.respRate}, S ${p.vitals.temperature}°C, SpO2 ${p.vitals.spo2}% (${p.vitals.oxygenDetail})`
    );
    if (flags.length > 0) {
      lines.push(`Peringatan: ${flags.join(' · ')}`);
    }
    lines.push(`S: ${p.sbar.situation}`);
    lines.push(`B: ${p.sbar.background}`);
    lines.push(`A: ${p.sbar.assessment}`);
    lines.push(`R: ${p.sbar.recommendation}`);
    if (p.sbar.pendingTasks.length > 0) {
      lines.push(`*Tindakan Belum Selesai (Ke Sif Berikutnya):*`);
      p.sbar.pendingTasks.forEach((t, i) => lines.push(`  ${i + 1}. [ ] ${t}`));
    }
    lines.push(
      `Status Operan: ${bed.handover.verified ? `Terverifikasi (${bed.handover.verifiedBy})` : 'Belum diverifikasi'}`
    );
    lines.push(`---`);
  }

  return lines.join('\n');
}

export type DoctorSheetRole = 'DPJP' | DoctorRoleType;

export interface DoctorPatientEntry {
  bed: BedRecord;
  role: DoctorSheetRole;
  visited: boolean;
  visitedAt?: string;
}

export interface DoctorSheetGroup {
  doctorName: string;
  dpjpCount: number;
  consultantCount: number;
  rawatBersamaCount: number;
  visitedCount: number;
  entries: DoctorPatientEntry[];
}

export function groupBedsByDoctor(beds: BedRecord[]): DoctorSheetGroup[] {
  const map = new Map<string, DoctorPatientEntry[]>();

  const addEntry = (docName: string, entry: DoctorPatientEntry) => {
    const clean = docName.trim();
    if (!clean) return;
    const list = map.get(clean) || [];
    if (!list.some((item) => item.bed.bedNumber === entry.bed.bedNumber && item.role === entry.role)) {
      list.push(entry);
      map.set(clean, list);
    }
  };

  for (const bed of beds) {
    if (!bed.occupied || !bed.patient) continue;
    addEntry(bed.patient.dpjp, {
      bed,
      role: 'DPJP',
      visited: Boolean(bed.patient.dpjpVisited),
      visitedAt: bed.patient.dpjpVisitedAt,
    });
    for (const c of bed.patient.consultants || []) {
      addEntry(c.name, {
        bed,
        role: c.type,
        visited: Boolean(c.visited),
        visitedAt: c.visitedAt,
      });
    }
  }

  return Array.from(map.entries())
    .map(([doctorName, entries]) => {
      const sorted = [...entries].sort((a, b) => a.bed.bedNumber - b.bed.bedNumber);
      return {
        doctorName,
        dpjpCount: sorted.filter((e) => e.role === 'DPJP').length,
        consultantCount: sorted.filter((e) => e.role === 'Konsulan').length,
        rawatBersamaCount: sorted.filter((e) => e.role === 'Rawat Bersama').length,
        visitedCount: sorted.filter((e) => e.visited).length,
        entries: sorted,
      };
    })
    .sort((a, b) => b.entries.length - a.entries.length || a.doctorName.localeCompare(b.doctorName));
}

function cleanSingleLine(text?: string): string {
  return (text || '').replace(/\s+/g, ' ').trim() || '-';
}

export function getPatientTherapyLines(p: PatientData): string[] {
  const explicit = p.sbar.therapy?.trim();
  if (explicit) {
    const items = explicit
      .split(/\n+|;+/)
      .map((item) => item.replace(/^[-•*]\s*/, '').trim())
      .filter(Boolean);
    if (items.length > 0) return items;
  }

  const parts: string[] = [];
  if (p.sbar.ivAccess?.trim()) {
    parts.push(p.sbar.ivAccess.trim());
  }
  if (p.safety.highAlertMeds && p.safety.highAlertNote?.trim()) {
    parts.push(`High-Alert: ${p.safety.highAlertNote.trim()}`);
  }
  if (p.sbar.completedTasks && p.sbar.completedTasks.length > 0) {
    for (const task of p.sbar.completedTasks) {
      const clean = task.trim();
      if (clean) parts.push(clean);
    }
  }

  const unique: string[] = [];
  const seen = new Set<string>();
  for (const item of parts) {
    const key = item.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(item);
    }
  }

  return unique.length > 0 ? unique : ['-'];
}

export function getPatientTherapySummary(p: PatientData): string {
  return getPatientTherapyLines(p).join('; ');
}

export function buildDoctorSheetWhatsApp(
  group: DoctorSheetGroup,
  session?: ShiftSession
): string {
  const blocks = group.entries.map(({ bed, role }, index) => {
    const p = bed.patient!;
    const o2Note =
      p.vitals.oxygenDetail?.trim() ||
      (p.vitals.oxygenSupport ? 'O2 Terpasang' : 'Udara Ruangan');
    const roleLabel = role === 'DPJP' ? 'DPJP Utama' : role;
    const therapyLines = getPatientTherapyLines(p);
    const hospitalDaysStr = formatHospitalDays(p.admittedDate, session?.date);
    const admittedStr = formatDateId(p.admittedDate);

    return [
      `*${index + 1}. ${bed.roomLabel} · ${bed.bedCode}* (${roleLabel})`,
      `Nama Pasien: *${p.name}*`,
      `No. RM: ${p.mrn}`,
      `Diagnosa: ${cleanSingleLine(p.diagnosis)}`,
      `Hari Rawat: ${hospitalDaysStr} (Masuk: ${admittedStr})`,
      ``,
      `*TTV Terakhir:*`,
      `• TD: ${p.vitals.systolic}/${p.vitals.diastolic} mmHg | Nadi: ${p.vitals.heartRate} x/mnt | RR: ${p.vitals.respRate} x/mnt`,
      `• Suhu: ${p.vitals.temperature.toFixed(1)}°C | SpO2: ${p.vitals.spo2}% (${o2Note}) | Nyeri: ${p.vitals.painScore ?? 0}/10`,
      ``,
      `*SBAR:*`,
      `• *S:* ${cleanSingleLine(p.sbar.situation)}`,
      `• *B:* ${cleanSingleLine(p.sbar.background)}`,
      `• *A:* ${cleanSingleLine(p.sbar.assessment)}`,
      `• *R:* ${cleanSingleLine(p.sbar.recommendation)}`,
      ``,
      `*Terapi yang Diberikan:*`,
      ...therapyLines.map((line) => `• ${line}`),
    ].join('\n');
  });

  return blocks.join('\n\n━━━━━━━━━━━━━━━━━━━━\n\n');
}
