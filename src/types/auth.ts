export type UserRole = 'owner' | 'nurse';

export type NursePosition =
  | 'Owner / Kepala Unit'
  | 'Kepala Ruangan'
  | 'Kashift'
  | 'Perawat Pelaksana';

export interface UserProfile {
  id: string;
  uid?: string;
  email?: string;
  username: string;
  fullName: string;
  role: UserRole;
  position: NursePosition;
  active: boolean;
  source: 'google' | 'staff' | 'nurse-auth';
  createdAt: string;
  createdBy: string;
  lastLoginAt?: string;
}

export interface NurseInvite {
  id: string;
  email: string;
  fullName: string;
  username: string;
  position: 'Kepala Ruangan' | 'Kashift' | 'Perawat Pelaksana';
  active: boolean;
  createdByUid: string;
  createdAt?: string;
}

export interface SecurityPolicy {
  autoLockMinutes: number; // 0 = nonaktif, 5, 10, 15, 30, 60
  defaultPrivacyMask: boolean;
  allowNurseExport: boolean;
  allowNurseJsonBackup: boolean;
}

export interface AuditLogEntry {
  id: string;
  timestamp: string;
  actorUsername: string;
  actorName: string;
  actorRole: string;
  action: string;
  detail: string;
  status: 'success' | 'denied';
}
