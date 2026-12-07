export type ShiftType = 'Pagi' | 'Sore' | 'Malam';

export type TeamZone = 'Tim A' | 'Tim B' | 'Tim C';

export type RoomType = 'Reguler' | 'VIP';

export type AcuityLevel = 'Stabil' | 'Observasi' | 'Kritis';

export type FallRiskLevel = 'Rendah' | 'Sedang' | 'Tinggi';

export type DoctorRoleType = 'Konsulan' | 'Rawat Bersama';

export type MasterDoctorStatus = 'Aktif' | 'Tidak Aktif';

export interface MasterDoctor {
  id: string;
  doctorCode: string; // Contoh: DOK-001
  fullName: string; // Nama lengkap dan gelar dokter
  specialty: string; // Spesialisasi
  status: MasterDoctorStatus;
  updatedAt?: string;
  updatedBy?: string;
}

export interface ConsultantEntry {
  name: string;
  type: DoctorRoleType;
  visited: boolean;
  visitedAt?: string;
}

export type ConsciousnessLevel =
  | 'Compos Mentis'
  | 'Apatis'
  | 'Somnolen'
  | 'Sopor'
  | 'Koma';

export interface VitalSigns {
  systolic: number;
  diastolic: number;
  heartRate: number;
  respRate: number;
  temperature: number;
  spo2: number;
  painScore: number; // 0-10
  oxygenSupport: boolean;
  oxygenDetail: string;
  updatedAt: string;
}

export interface SafetyFlags {
  hasAllergy: boolean;
  allergyNote: string;
  fallRisk: FallRiskLevel;
  npoStatus: boolean; // Puasa
  isolation: boolean;
  isolationNote: string;
  highAlertMeds: boolean;
  highAlertNote: string;
}

export interface SbarNotes {
  situation: string;
  background: string;
  assessment: string;
  recommendation: string;
  ivAccess: string;
  therapy?: string; // Terapi yang diberikan
  pendingTasks: string[]; // Tindakan yang dioperkan ke sif berikutnya yang belum dilakukan
  completedTasks: string[]; // Tindakan yang sudah selesai dilakukan
}

export interface PatientData {
  name: string;
  mrn: string;
  age: number;
  gender: 'L' | 'P';
  diagnosis: string;
  dpjp: string; // Dokter Penanggung Jawab Pelayanan utama
  dpjpVisited: boolean; // Checklist sudah visite DPJP atau belum
  dpjpVisitedAt?: string;
  consultants: ConsultantEntry[]; // Daftar dokter konsulan / rawat bersama + status visite
  admittedDate: string; // YYYY-MM-DD
  consciousness: ConsciousnessLevel;
  acuity: AcuityLevel;
  vitals: VitalSigns;
  safety: SafetyFlags;
  sbar: SbarNotes;
}

export interface HandoverVerification {
  verified: boolean;
  verifiedBy: string;
  verifiedAt: string;
  shiftVerified: ShiftType;
  receiverNote: string;
}

export interface BedRecord {
  bedNumber: number; // 1 to 33
  bedCode: string; // "Bed 1" .. "Bed 3" (diulang tiap ruang)
  roomLabel: string; // "Sakura 1" .. "Sakura 13"
  roomType: RoomType; // "Reguler" | "VIP" (Sakura 11-13)
  roomBedSlot: string; // "Reguler" | "VIP"
  team: TeamZone;
  occupied: boolean;
  patient: PatientData | null;
  handover: HandoverVerification;
  lastModifiedAt: string;
  lastModifiedBy: string;
}

export interface ShiftSession {
  date: string; // YYYY-MM-DD
  shift: ShiftType;
  kashift: string; // 1 Kashift (Kepala Shift) Sif Berjalan
  perawatPelaksana1: string; // Perawat Pelaksana 1 Sif Berjalan
  perawatPelaksana2: string; // Perawat Pelaksana 2 Sif Berjalan
  nextKashift: string; // 1 Kashift Shift Berikutnya
  nextPerawatPelaksana1: string; // Perawat Pelaksana 1 Shift Berikutnya
  nextPerawatPelaksana2: string; // Perawat Pelaksana 2 Shift Berikutnya
  startedAt: string;
  generalWardNote: string;
}

export type PatientMovementType = 'MRS' | 'KRS';

export interface PatientMovementEntry {
  id: string;
  date: string; // YYYY-MM-DD
  type: PatientMovementType;
  bedCode: string;
  roomLabel: string;
  patientName: string;
  mrn: string;
  diagnosis?: string;
  dpjp?: string;
  note: string;
  shift: ShiftType;
  recordedAt: string;
}

export interface HandoverArchiveEntry {
  id: string;
  date: string;
  shift: ShiftType;
  kashift?: string;
  perawatPelaksana1?: string;
  perawatPelaksana2?: string;
  nextKashift?: string;
  nextPerawatPelaksana1?: string;
  nextPerawatPelaksana2?: string;
  outgoingNurse?: string;
  incomingNurse?: string;
  teamLeader?: string;
  completedAt: string;
  totalOccupied: number;
  totalVerified: number;
  criticalCount: number;
  observationCount: number;
  pendingTaskCount?: number;
  mrsCount?: number;
  krsCount?: number;
  generalWardNote: string;
  bedSnapshots: {
    bedCode: string;
    roomLabel?: string;
    patientName: string;
    mrn: string;
    admittedDate?: string;
    hospitalDays?: number | null;
    dpjp?: string;
    dpjpVisited?: boolean;
    consultants?: ConsultantEntry[];
    acuity: AcuityLevel;
    diagnosis: string;
    recommendation: string;
    pendingTasks?: string[];
    verified: boolean;
  }[];
}

export type AppView = 'board' | 'tasks' | 'handover' | 'doctors' | 'report' | 'security';

export type BedFilter =
  | 'semua'
  | 'terisi'
  | 'kosong'
  | 'kritis'
  | 'ada_raber'
  | 'ada_konsulan'
  | 'ada_tindakan'
  | 'belum_visite_dpjp'
  | 'belum_operan'
  | 'sudah_operan';
