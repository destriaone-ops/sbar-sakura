import 'dotenv/config';
import crypto from 'crypto';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import fs from 'fs';
import path from 'path';

type UserRole = 'owner' | 'nurse';
type NursePosition =
  | 'Owner / Kepala Unit'
  | 'Kepala Ruangan'
  | 'Kashift'
  | 'Perawat Pelaksana';

interface StoredUserRecord {
  id: string;
  username: string;
  fullName: string;
  role: UserRole;
  position: NursePosition;
  passwordSalt: string;
  passwordHash: string;
  tokenVersion: number;
  active: boolean;
  createdAt: string;
  createdBy: string;
  lastLoginAt?: string;
}

interface SecurityPolicy {
  autoLockMinutes: number;
  defaultPrivacyMask: boolean;
  allowNurseExport: boolean;
  allowNurseJsonBackup: boolean;
}

interface AuditLogEntry {
  id: string;
  timestamp: string;
  actorUsername: string;
  actorName: string;
  actorRole: string;
  action: string;
  detail: string;
  status: 'success' | 'denied';
}

interface StoredWardData {
  beds: unknown[];
  session: Record<string, unknown>;
  history: unknown[];
  movements: unknown[];
  securityPolicy: SecurityPolicy;
  updatedAt: string;
  updatedBy: string;
}

interface AuthenticatedRequest extends Request {
  authUser?: StoredUserRecord;
}

const PORT = 3000;
const DATA_DIR = path.resolve(process.cwd(), 'data');
const USERS_FILE = path.join(DATA_DIR, 'users.json');
const WARD_FILE = path.join(DATA_DIR, 'ward-state.json');
const AUDIT_FILE = path.join(DATA_DIR, 'audit-logs.json');

const SESSION_SECRET =
  (process.env.SESSION_SECRET || '').trim() || crypto.randomBytes(32).toString('hex');
const TOKEN_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 hari dengan perpanjangan otomatis saat aktif
const SESSION_COOKIE_NAME = 'sakura_session';

const DEFAULT_SECURITY_POLICY: SecurityPolicy = {
  autoLockMinutes: 30,
  defaultPrivacyMask: false,
  allowNurseExport: true,
  allowNurseJsonBackup: false,
};

const USERNAME_REGEX = /^[a-zA-Z0-9._-]{3,32}$/;

// In-memory rate limiting for login endpoints (per IP + key)
const loginAttempts = new Map<string, number[]>();
const RATE_WINDOW_MS = 5 * 60 * 1000;
const MAX_LOGIN_FAILURES = 10;

function ensureDataDir(): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function atomicWriteJson(filePath: string, data: unknown): void {
  ensureDataDir();
  const resolved = path.resolve(filePath);
  if (!resolved.startsWith(DATA_DIR + path.sep)) {
    throw new Error('Invalid storage path');
  }
  const serialized = JSON.stringify(data, null, 2);
  if (fs.existsSync(resolved)) {
    try {
      const existing = fs.readFileSync(resolved, 'utf8');
      if (existing.trim().length > 0) {
        fs.writeFileSync(`${resolved}.bak`, existing, 'utf8');
      }
    } catch {
      // Ignore backup read errors
    }
  }
  const tmpPath = `${resolved}.${crypto.randomUUID()}.tmp`;
  fs.writeFileSync(tmpPath, serialized, 'utf8');
  fs.renameSync(tmpPath, resolved);
}

function readJsonSafe<T>(filePath: string, fallback: T): T {
  const resolved = path.resolve(filePath);
  if (!resolved.startsWith(DATA_DIR + path.sep)) return fallback;

  for (const candidate of [resolved, `${resolved}.bak`]) {
    try {
      if (!fs.existsSync(candidate)) continue;
      const raw = fs.readFileSync(candidate, 'utf8');
      if (!raw.trim()) continue;
      return JSON.parse(raw) as T;
    } catch {
      // Try backup file if primary is unreadable
    }
  }
  return fallback;
}

function loadUsers(): StoredUserRecord[] {
  const list = readJsonSafe<StoredUserRecord[]>(USERS_FILE, []);
  return Array.isArray(list) ? list : [];
}

function saveUsers(users: StoredUserRecord[]): void {
  const current = loadUsers();
  if (users.length === 0 && current.length > 0) {
    throw new Error('Penghapusan seluruh akun tidak diizinkan');
  }
  atomicWriteJson(USERS_FILE, users);
}

function loadAuditLogs(): AuditLogEntry[] {
  const logs = readJsonSafe<AuditLogEntry[]>(AUDIT_FILE, []);
  return Array.isArray(logs) ? logs : [];
}

function appendAuditLog(entry: Omit<AuditLogEntry, 'id' | 'timestamp'>): void {
  const current = loadAuditLogs();
  const next: AuditLogEntry = {
    id: `aud-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
    timestamp: new Date().toISOString(),
    ...entry,
  };
  const trimmed = [next, ...current].slice(0, 500);
  atomicWriteJson(AUDIT_FILE, trimmed);
}

function loadRawSecurityPolicy(): SecurityPolicy {
  const raw = readJsonSafe<Partial<StoredWardData> | null>(WARD_FILE, null);
  return normalizePolicy(raw?.securityPolicy);
}

function loadWardState(): StoredWardData | null {
  const data = readJsonSafe<StoredWardData | null>(WARD_FILE, null);
  if (!data || !Array.isArray(data.beds) || data.beds.length !== 33) {
    return null;
  }
  return {
    ...data,
    history: Array.isArray(data.history) ? data.history : [],
    movements: Array.isArray(data.movements) ? data.movements : [],
    securityPolicy: normalizePolicy(data.securityPolicy),
  };
}

function saveWardState(data: StoredWardData): void {
  atomicWriteJson(WARD_FILE, data);
}

function normalizePolicy(raw: unknown): SecurityPolicy {
  const obj = (raw && typeof raw === 'object' ? raw : {}) as Partial<SecurityPolicy>;
  const allowedMinutes = [0, 5, 10, 15, 30, 60];
  const autoLockMinutes = allowedMinutes.includes(Number(obj.autoLockMinutes))
    ? Number(obj.autoLockMinutes)
    : DEFAULT_SECURITY_POLICY.autoLockMinutes;
  return {
    autoLockMinutes,
    defaultPrivacyMask:
      typeof obj.defaultPrivacyMask === 'boolean'
        ? obj.defaultPrivacyMask
        : DEFAULT_SECURITY_POLICY.defaultPrivacyMask,
    allowNurseExport:
      typeof obj.allowNurseExport === 'boolean'
        ? obj.allowNurseExport
        : DEFAULT_SECURITY_POLICY.allowNurseExport,
    allowNurseJsonBackup:
      typeof obj.allowNurseJsonBackup === 'boolean'
        ? obj.allowNurseJsonBackup
        : DEFAULT_SECURITY_POLICY.allowNurseJsonBackup,
  };
}

function hashPassword(password: string): { salt: string; hash: string } {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return { salt, hash };
}

function verifyPassword(password: string, salt: string, expectedHash: string): boolean {
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const expectedBuf = Buffer.from(expectedHash, 'hex');
    if (derived.length !== expectedBuf.length) return false;
    return crypto.timingSafeEqual(derived, expectedBuf);
  } catch {
    return false;
  }
}

function constantTimeStringMatch(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function sanitizeUser(user: StoredUserRecord) {
  return {
    id: user.id,
    username: user.username,
    fullName: user.fullName,
    role: user.role,
    position: user.position,
    active: user.active,
    createdAt: user.createdAt,
    createdBy: user.createdBy,
    lastLoginAt: user.lastLoginAt,
  };
}

function signToken(user: StoredUserRecord): string {
  const payload = {
    sub: user.id,
    role: user.role,
    tv: user.tokenVersion,
    exp: Date.now() + TOKEN_TTL_MS,
  };
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(encoded)
    .digest('base64url');
  return `${encoded}.${sig}`;
}

function verifyToken(token: string): { sub: string; tv: number; exp: number } | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;

  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(encoded)
    .digest('base64url');

  if (!constantTimeStringMatch(sig, expectedSig)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as {
      sub?: string;
      tv?: number;
      exp?: number;
    };
    if (!parsed.sub || typeof parsed.tv !== 'number' || typeof parsed.exp !== 'number') {
      return null;
    }
    if (Date.now() > parsed.exp) return null;
    return { sub: parsed.sub, tv: parsed.tv, exp: parsed.exp };
  } catch {
    return null;
  }
}

function getEnvOwnerPasscode(): string {
  return (process.env.OWNER_PASSCODE || '').trim();
}

function isRateLimited(key: string): boolean {
  const now = Date.now();
  const timestamps = (loginAttempts.get(key) || []).filter((ts) => now - ts < RATE_WINDOW_MS);
  loginAttempts.set(key, timestamps);
  return timestamps.length >= MAX_LOGIN_FAILURES;
}

function recordLoginFailure(key: string): void {
  const now = Date.now();
  const timestamps = (loginAttempts.get(key) || []).filter((ts) => now - ts < RATE_WINDOW_MS);
  timestamps.push(now);
  loginAttempts.set(key, timestamps);
}

function clearLoginFailures(key: string): void {
  loginAttempts.delete(key);
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = part.slice(0, eqIdx).trim();
    const rawVal = part.slice(eqIdx + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(rawVal);
    } catch {
      out[key] = rawVal;
    }
  }
  return out;
}

function setSessionCookie(res: Response, token: string): void {
  const maxAgeSec = Math.floor(TOKEN_TTL_MS / 1000);
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; Max-Age=${maxAgeSec}; HttpOnly; Secure; SameSite=None; Partitioned`
  );
}

function clearSessionCookie(res: Response): void {
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; Secure; SameSite=None; Partitioned`
  );
}

function extractAuthToken(req: Request): { token: string | null; viaCookie: boolean } {
  const authHeader = req.headers.authorization || '';
  if (authHeader.startsWith('Bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (bearer) return { token: bearer, viaCookie: false };
  }
  const cookies = parseCookies(req.headers.cookie);
  const cookieToken = cookies[SESSION_COOKIE_NAME];
  if (cookieToken) {
    return { token: cookieToken, viaCookie: true };
  }
  return { token: null, viaCookie: false };
}

function verifyCookieCsrf(req: Request): boolean {
  const method = req.method.toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') {
    return true;
  }
  const originHeader = req.get('origin');
  const forwardedHost = (req.get('x-forwarded-host') || '').split(',')[0].trim().toLowerCase();
  const hostHeader = (req.get('host') || '').split(',')[0].trim().toLowerCase();
  const expectedHosts = new Set([forwardedHost, hostHeader].filter(Boolean));

  if (originHeader) {
    try {
      const originHost = new URL(originHeader).host.toLowerCase();
      if (!expectedHosts.has(originHost)) {
        return false;
      }
    } catch {
      return false;
    }
  }

  const customHeader = req.get('x-requested-with');
  return Boolean(originHeader || (customHeader && customHeader.trim().length > 0));
}

function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  const { token, viaCookie } = extractAuthToken(req);
  if (!token) {
    res.status(401).json({ error: 'Sesi tidak ditemukan. Silakan login terlebih dahulu.' });
    return;
  }
  if (viaCookie && !verifyCookieCsrf(req)) {
    res.status(403).json({ error: 'Permintaan lintas asal ditolak.' });
    return;
  }
  const verified = verifyToken(token);
  if (!verified) {
    if (viaCookie) clearSessionCookie(res);
    res.status(401).json({ error: 'Sesi berakhir atau tidak valid. Silakan login kembali.' });
    return;
  }

  const users = loadUsers();
  const user = users.find((u) => u.id === verified.sub);
  if (!user || !user.active || user.tokenVersion !== verified.tv) {
    if (viaCookie) clearSessionCookie(res);
    res.status(401).json({ error: 'Akun tidak aktif atau sesi telah dicabut.' });
    return;
  }

  req.authUser = user;
  next();
}

function requireOwner(req: AuthenticatedRequest, res: Response, next: NextFunction): void {
  if (!req.authUser || req.authUser.role !== 'owner') {
    if (req.authUser) {
      appendAuditLog({
        actorUsername: req.authUser.username,
        actorName: req.authUser.fullName,
        actorRole: req.authUser.position,
        action: 'ACCESS_DENIED',
        detail: `Mencoba mengakses fitur khusus Owner: ${req.method} ${req.path}`,
        status: 'denied',
      });
    }
    res.status(403).json({ error: 'Akses ditolak. Hanya Owner yang berwenang.' });
    return;
  }
  next();
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '4mb' }));

  app.use('/api', (_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  // Legacy local disk status (metadata only, no PII) for one-time migration to Firestore
  app.get('/api/legacy/status', (_req, res) => {
    const legacyWard = loadWardState();
    const legacyUsers = loadUsers();
    const occupiedCount = legacyWard
      ? legacyWard.beds.filter(
          (b) => Boolean(b && typeof b === 'object' && (b as { occupied?: boolean }).occupied)
        ).length
      : 0;
    res.json({
      hasLegacyWard: Boolean(legacyWard && legacyUsers.length > 0),
      occupiedCount,
    });
  });

  // Verify legacy Owner password before returning old disk data for migration
  app.post('/api/legacy/claim', (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
      string,
      unknown
    >;
    const username =
      typeof body.username === 'string' ? body.username.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const ipKey = `${req.ip || 'local'}:legacy:${username}`;

    if (isRateLimited(ipKey)) {
      res.status(429).json({ error: 'Terlalu banyak percobaan gagal. Coba lagi nanti.' });
      return;
    }

    const users = loadUsers();
    const owner = users.find((u) => u.role === 'owner' && u.username === username);
    if (!owner || !verifyPassword(password, owner.passwordSalt, owner.passwordHash)) {
      recordLoginFailure(ipKey);
      res.status(401).json({ error: 'Username atau password Owner lama tidak sesuai.' });
      return;
    }

    clearLoginFailures(ipKey);
    const ward = loadWardState();
    if (!ward) {
      res.status(404).json({ error: 'Data lama tidak ditemukan di server.' });
      return;
    }

    res.json({
      wardData: {
        beds: ward.beds,
        session: ward.session,
        history: ward.history,
        movements: ward.movements,
      },
    });
  });

  // Public auth status (only reveals whether an owner exists and account count, never PII)
  app.get('/api/auth/status', (_req, res) => {
    const users = loadUsers();
    const activeUsers = users.filter((u) => u.active);
    const hasOwner = activeUsers.some((u) => u.role === 'owner');
    res.json({
      hasOwner,
      envOwnerPasscodeActive: getEnvOwnerPasscode().length > 0,
      activeAccountCount: activeUsers.length,
    });
  });

  // First-run atomic Owner setup (permanently locks once Owner exists)
  app.post('/api/auth/setup-owner', (req, res) => {
    const users = loadUsers();
    const existingOwner = users.some((u) => u.role === 'owner');
    if (existingOwner) {
      res.status(403).json({ error: 'Akun Owner sudah terdaftar. Gunakan menu login.' });
      return;
    }

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
      string,
      unknown
    >;
    const fullName = typeof body.fullName === 'string' ? body.fullName.trim() : '';
    const username =
      typeof body.username === 'string' ? body.username.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';

    if (fullName.length < 3 || fullName.length > 80) {
      res.status(400).json({ error: 'Nama lengkap Owner minimal 3 karakter.' });
      return;
    }
    if (!USERNAME_REGEX.test(username)) {
      res.status(400).json({
        error: 'Username harus 3–32 karakter (huruf, angka, titik, garis bawah, atau hubung).',
      });
      return;
    }
    if (password.length < 8 || password.length > 128) {
      res.status(400).json({ error: 'Password minimal 8 karakter.' });
      return;
    }

    const { salt, hash } = hashPassword(password);
    const now = new Date().toISOString();
    const ownerUser: StoredUserRecord = {
      id: `usr-owner-${crypto.randomUUID()}`,
      username,
      fullName,
      role: 'owner',
      position: 'Owner / Kepala Unit',
      passwordSalt: salt,
      passwordHash: hash,
      tokenVersion: 1,
      active: true,
      createdAt: now,
      createdBy: 'system-setup',
      lastLoginAt: now,
    };

    saveUsers([ownerUser, ...users]);
    appendAuditLog({
      actorUsername: ownerUser.username,
      actorName: ownerUser.fullName,
      actorRole: ownerUser.position,
      action: 'SETUP_OWNER',
      detail: 'Aktivasi akun Owner pertama kali berhasil dilakukan',
      status: 'success',
    });

    const token = signToken(ownerUser);
    setSessionCookie(res, token);
    res.status(201).json({ token, user: sanitizeUser(ownerUser) });
  });

  // Login with Username & Password (Owner or Nurse)
  app.post('/api/auth/login', (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
      string,
      unknown
    >;
    const username =
      typeof body.username === 'string' ? body.username.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const ipKey = `${req.ip || 'local'}:${username}`;

    if (isRateLimited(ipKey)) {
      res.status(429).json({
        error: 'Terlalu banyak percobaan login gagal. Coba lagi dalam 5 menit.',
      });
      return;
    }

    if (!username || !password) {
      res.status(400).json({ error: 'Username dan password wajib diisi.' });
      return;
    }

    const users = loadUsers();
    const idx = users.findIndex((u) => u.username === username);
    const user = idx >= 0 ? users[idx] : null;

    if (!user || !verifyPassword(password, user.passwordSalt, user.passwordHash)) {
      recordLoginFailure(ipKey);
      appendAuditLog({
        actorUsername: username,
        actorName: user?.fullName || username,
        actorRole: user?.position || 'Tidak Dikenal',
        action: 'LOGIN_FAILED',
        detail: 'Percobaan login gagal (username atau password salah)',
        status: 'denied',
      });
      res.status(401).json({ error: 'Username atau password salah.' });
      return;
    }

    if (!user.active) {
      appendAuditLog({
        actorUsername: user.username,
        actorName: user.fullName,
        actorRole: user.position,
        action: 'LOGIN_BLOCKED',
        detail: 'Login ditolak karena akun berstatus nonaktif',
        status: 'denied',
      });
      res.status(403).json({
        error: 'Akun Anda dinonaktifkan oleh Owner. Hubungi Owner ruangan.',
      });
      return;
    }

    clearLoginFailures(ipKey);
    const now = new Date().toISOString();
    users[idx] = { ...user, lastLoginAt: now };
    saveUsers(users);

    appendAuditLog({
      actorUsername: user.username,
      actorName: user.fullName,
      actorRole: user.position,
      action: 'LOGIN',
      detail: 'Berhasil masuk ke sistem handover Ruangan Sakura',
      status: 'success',
    });

    const token = signToken(users[idx]);
    setSessionCookie(res, token);
    res.json({ token, user: sanitizeUser(users[idx]) });
  });

  // Optional Owner Passcode Login (active only when process.env.OWNER_PASSCODE is set)
  app.post('/api/auth/login-owner-passcode', (req, res) => {
    const envPasscode = getEnvOwnerPasscode();
    if (!envPasscode) {
      res.status(404).json({ error: 'Login passcode server tidak diaktifkan.' });
      return;
    }

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
      string,
      unknown
    >;
    const passcode = typeof body.passcode === 'string' ? body.passcode : '';
    const ipKey = `${req.ip || 'local'}:owner-passcode`;

    if (isRateLimited(ipKey)) {
      res.status(429).json({
        error: 'Terlalu banyak percobaan passcode gagal. Coba lagi dalam 5 menit.',
      });
      return;
    }

    if (!passcode || !constantTimeStringMatch(passcode, envPasscode)) {
      recordLoginFailure(ipKey);
      appendAuditLog({
        actorUsername: 'owner-passcode',
        actorName: 'Owner Passcode',
        actorRole: 'Owner / Kepala Unit',
        action: 'LOGIN_FAILED',
        detail: 'Passcode Owner server tidak sesuai',
        status: 'denied',
      });
      res.status(401).json({ error: 'Passcode Owner tidak sesuai.' });
      return;
    }

    clearLoginFailures(ipKey);
    const users = loadUsers();
    let ownerIdx = users.findIndex((u) => u.role === 'owner');
    const now = new Date().toISOString();

    if (ownerIdx === -1) {
      const { salt, hash } = hashPassword(crypto.randomBytes(24).toString('hex'));
      const newOwner: StoredUserRecord = {
        id: `usr-owner-${crypto.randomUUID()}`,
        username: 'owner',
        fullName: 'Owner Ruangan Sakura',
        role: 'owner',
        position: 'Owner / Kepala Unit',
        passwordSalt: salt,
        passwordHash: hash,
        tokenVersion: 1,
        active: true,
        createdAt: now,
        createdBy: 'env-passcode',
        lastLoginAt: now,
      };
      users.unshift(newOwner);
      ownerIdx = 0;
    } else {
      users[ownerIdx] = { ...users[ownerIdx], active: true, lastLoginAt: now };
    }

    saveUsers(users);
    const owner = users[ownerIdx];

    appendAuditLog({
      actorUsername: owner.username,
      actorName: owner.fullName,
      actorRole: owner.position,
      action: 'LOGIN_OWNER_PASSCODE',
      detail: 'Owner berhasil masuk menggunakan passcode server',
      status: 'success',
    });

    const token = signToken(owner);
    setSessionCookie(res, token);
    res.json({ token, user: sanitizeUser(owner) });
  });

  // Restore active session from HttpOnly cookie on page refresh
  app.get('/api/auth/session', (req, res) => {
    const { token: rawToken, viaCookie } = extractAuthToken(req);
    if (!rawToken) {
      res.json({ authenticated: false });
      return;
    }
    const verified = verifyToken(rawToken);
    if (!verified) {
      if (viaCookie) clearSessionCookie(res);
      res.json({ authenticated: false });
      return;
    }
    const users = loadUsers();
    const user = users.find((u) => u.id === verified.sub);
    if (!user || !user.active || user.tokenVersion !== verified.tv) {
      if (viaCookie) clearSessionCookie(res);
      res.json({ authenticated: false });
      return;
    }
    const freshToken = signToken(user);
    setSessionCookie(res, freshToken);
    res.json({ authenticated: true, token: freshToken, user: sanitizeUser(user) });
  });

  app.get('/api/auth/me', requireAuth, (req: AuthenticatedRequest, res) => {
    res.json({ user: sanitizeUser(req.authUser!) });
  });

  // Verify password to unlock idle screen lock
  app.post('/api/auth/verify-unlock', requireAuth, (req: AuthenticatedRequest, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
      string,
      unknown
    >;
    const password = typeof body.password === 'string' ? body.password : '';
    const user = req.authUser!;

    const envPasscode = getEnvOwnerPasscode();
    const matchesUserPassword = verifyPassword(password, user.passwordSalt, user.passwordHash);
    const matchesOwnerPasscode =
      user.role === 'owner' && envPasscode.length > 0 && constantTimeStringMatch(password, envPasscode);

    if (!matchesUserPassword && !matchesOwnerPasscode) {
      appendAuditLog({
        actorUsername: user.username,
        actorName: user.fullName,
        actorRole: user.position,
        action: 'UNLOCK_FAILED',
        detail: 'Gagal membuka kunci layar (password salah)',
        status: 'denied',
      });
      res.status(401).json({ error: 'Password salah.' });
      return;
    }

    res.json({ ok: true });
  });

  // Change own password
  app.post('/api/auth/change-password', requireAuth, (req: AuthenticatedRequest, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
      string,
      unknown
    >;
    const currentPassword =
      typeof body.currentPassword === 'string' ? body.currentPassword : '';
    const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';

    if (newPassword.length < 8 || newPassword.length > 128) {
      res.status(400).json({ error: 'Password baru minimal 8 karakter.' });
      return;
    }

    const users = loadUsers();
    const idx = users.findIndex((u) => u.id === req.authUser!.id);
    if (idx === -1) {
      res.status(404).json({ error: 'Akun tidak ditemukan.' });
      return;
    }

    const user = users[idx];
    if (!verifyPassword(currentPassword, user.passwordSalt, user.passwordHash)) {
      res.status(401).json({ error: 'Password saat ini tidak sesuai.' });
      return;
    }

    const { salt, hash } = hashPassword(newPassword);
    users[idx] = {
      ...user,
      passwordSalt: salt,
      passwordHash: hash,
      tokenVersion: user.tokenVersion + 1,
    };
    saveUsers(users);

    appendAuditLog({
      actorUsername: user.username,
      actorName: user.fullName,
      actorRole: user.position,
      action: 'CHANGE_PASSWORD',
      detail: 'Pengguna memperbarui password akunnya sendiri',
      status: 'success',
    });

    const token = signToken(users[idx]);
    setSessionCookie(res, token);
    res.json({ token, user: sanitizeUser(users[idx]) });
  });

  // Silent sliding session refresh while user is active
  app.post('/api/auth/refresh', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    const token = signToken(user);
    setSessionCookie(res, token);
    res.json({ token, user: sanitizeUser(user) });
  });

  // Logout hanya mencatat log audit — tidak pernah menghapus akun atau data pasien
  app.post('/api/auth/logout', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = req.authUser!;
    appendAuditLog({
      actorUsername: user.username,
      actorName: user.fullName,
      actorRole: user.position,
      action: 'LOGOUT',
      detail: 'Keluar dari sesi handover (seluruh akun & data pasien tetap tersimpan)',
      status: 'success',
    });
    clearSessionCookie(res);
    res.json({ ok: true });
  });

  // Owner: List all accounts
  app.get('/api/users', requireAuth, requireOwner, (_req, res) => {
    const users = loadUsers().map(sanitizeUser);
    res.json({ users });
  });

  // Owner: Create nurse account
  app.post('/api/users', requireAuth, requireOwner, (req: AuthenticatedRequest, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
      string,
      unknown
    >;
    const fullName = typeof body.fullName === 'string' ? body.fullName.trim() : '';
    const username =
      typeof body.username === 'string' ? body.username.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    const position: NursePosition =
      body.position === 'Kepala Ruangan'
        ? 'Kepala Ruangan'
        : body.position === 'Kashift'
          ? 'Kashift'
          : 'Perawat Pelaksana';

    if (fullName.length < 3 || fullName.length > 80) {
      res.status(400).json({ error: 'Nama lengkap perawat minimal 3 karakter.' });
      return;
    }
    if (!USERNAME_REGEX.test(username)) {
      res.status(400).json({
        error: 'Username harus 3–32 karakter (huruf, angka, titik, garis bawah, atau hubung).',
      });
      return;
    }
    if (password.length < 8 || password.length > 128) {
      res.status(400).json({ error: 'Password awal minimal 8 karakter.' });
      return;
    }

    const users = loadUsers();
    if (users.some((u) => u.username === username)) {
      res.status(409).json({ error: `Username "${username}" sudah digunakan.` });
      return;
    }

    const { salt, hash } = hashPassword(password);
    const newNurse: StoredUserRecord = {
      id: `usr-nurse-${crypto.randomUUID()}`,
      username,
      fullName,
      role: 'nurse',
      position,
      passwordSalt: salt,
      passwordHash: hash,
      tokenVersion: 1,
      active: true,
      createdAt: new Date().toISOString(),
      createdBy: req.authUser!.username,
    };

    users.push(newNurse);
    saveUsers(users);

    appendAuditLog({
      actorUsername: req.authUser!.username,
      actorName: req.authUser!.fullName,
      actorRole: req.authUser!.position,
      action: 'CREATE_NURSE_ACCOUNT',
      detail: `Membuat akun perawat: ${newNurse.fullName} (@${newNurse.username}, ${newNurse.position})`,
      status: 'success',
    });

    res.status(201).json({ user: sanitizeUser(newNurse) });
  });

  // Owner: Update nurse account (active/inactive, position, fullName, or password reset)
  app.patch('/api/users/:id', requireAuth, requireOwner, (req: AuthenticatedRequest, res) => {
    const userId = String(req.params.id || '');
    const users = loadUsers();
    const idx = users.findIndex((u) => u.id === userId);
    if (idx === -1) {
      res.status(404).json({ error: 'Akun perawat tidak ditemukan.' });
      return;
    }

    const target = users[idx];
    if (target.role === 'owner' && target.id === req.authUser!.id && req.body?.active === false) {
      res.status(400).json({ error: 'Owner tidak dapat menonaktifkan akunnya sendiri.' });
      return;
    }

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
      string,
      unknown
    >;

    const next = { ...target };
    const changes: string[] = [];

    if (typeof body.fullName === 'string' && body.fullName.trim().length >= 3) {
      next.fullName = body.fullName.trim().slice(0, 80);
      changes.push('nama');
    }
    if (
      target.role === 'nurse' &&
      (body.position === 'Kepala Ruangan' ||
        body.position === 'Kashift' ||
        body.position === 'Perawat Pelaksana')
    ) {
      next.position = body.position;
      changes.push(`jabatan=${body.position}`);
    }
    if (typeof body.active === 'boolean' && target.role === 'nurse') {
      next.active = body.active;
      if (!body.active) {
        next.tokenVersion += 1;
      }
      changes.push(body.active ? 'diaktifkan' : 'dinonaktifkan');
    }
    if (typeof body.newPassword === 'string' && body.newPassword.length > 0) {
      if (body.newPassword.length < 8 || body.newPassword.length > 128) {
        res.status(400).json({ error: 'Password reset minimal 8 karakter.' });
        return;
      }
      const { salt, hash } = hashPassword(body.newPassword);
      next.passwordSalt = salt;
      next.passwordHash = hash;
      next.tokenVersion += 1;
      changes.push('reset password');
    }

    users[idx] = next;
    saveUsers(users);

    appendAuditLog({
      actorUsername: req.authUser!.username,
      actorName: req.authUser!.fullName,
      actorRole: req.authUser!.position,
      action: 'UPDATE_NURSE_ACCOUNT',
      detail: `Memperbarui akun @${target.username}: ${changes.join(', ') || 'profil'}`,
      status: 'success',
    });

    res.json({ user: sanitizeUser(next) });
  });

  // Owner: Delete nurse account
  app.delete('/api/users/:id', requireAuth, requireOwner, (req: AuthenticatedRequest, res) => {
    const userId = String(req.params.id || '');
    const users = loadUsers();
    const target = users.find((u) => u.id === userId);
    if (!target) {
      res.status(404).json({ error: 'Akun tidak ditemukan.' });
      return;
    }
    if (target.role === 'owner') {
      res.status(400).json({ error: 'Akun Owner tidak boleh dihapus.' });
      return;
    }

    const filtered = users.filter((u) => u.id !== userId);
    saveUsers(filtered);

    appendAuditLog({
      actorUsername: req.authUser!.username,
      actorName: req.authUser!.fullName,
      actorRole: req.authUser!.position,
      action: 'DELETE_NURSE_ACCOUNT',
      detail: `Menghapus akun perawat ${target.fullName} (@${target.username})`,
      status: 'success',
    });

    res.json({ ok: true });
  });

  // Owner: Audit Logs
  app.get('/api/audit-logs', requireAuth, requireOwner, (_req, res) => {
    const logs = loadAuditLogs();
    res.json({ logs });
  });

  // Authenticated Ward State Fetch
  app.get('/api/ward', requireAuth, (_req, res) => {
    const state = loadWardState();
    if (!state) {
      res.json({
        initialized: false,
        securityPolicy: loadRawSecurityPolicy(),
      });
      return;
    }
    res.json({
      initialized: true,
      beds: state.beds,
      session: state.session,
      history: state.history,
      movements: state.movements,
      securityPolicy: state.securityPolicy,
    });
  });

  // One-time authenticated bootstrap of initial or migrated ward data
  app.post('/api/ward/bootstrap', requireAuth, (req: AuthenticatedRequest, res) => {
    const existing = loadWardState();
    if (existing) {
      res.json({
        initialized: true,
        beds: existing.beds,
        session: existing.session,
        history: existing.history,
        movements: existing.movements,
        securityPolicy: existing.securityPolicy,
      });
      return;
    }

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
      string,
      unknown
    >;
    if (!Array.isArray(body.beds) || body.beds.length !== 33 || !body.session || typeof body.session !== 'object') {
      res.status(400).json({ error: 'Data awal harus berisi tepat 33 bed Ruangan Sakura.' });
      return;
    }

    const initial: StoredWardData = {
      beds: body.beds,
      session: body.session as Record<string, unknown>,
      history: Array.isArray(body.history) ? body.history : [],
      movements: Array.isArray(body.movements) ? body.movements : [],
      securityPolicy: loadRawSecurityPolicy(),
      updatedAt: new Date().toISOString(),
      updatedBy: req.authUser!.fullName,
    };
    saveWardState(initial);

    appendAuditLog({
      actorUsername: req.authUser!.username,
      actorName: req.authUser!.fullName,
      actorRole: req.authUser!.position,
      action: 'WARD_INITIALIZED',
      detail: body.migratedFromLocal
        ? 'Memigrasikan data 33 bed ke penyimpanan server terproteksi'
        : 'Inisialisasi awal data 33 bed di server terproteksi',
      status: 'success',
    });

    res.status(201).json({
      initialized: true,
      beds: initial.beds,
      session: initial.session,
      history: initial.history,
      movements: initial.movements,
      securityPolicy: initial.securityPolicy,
    });
  });

  // Authenticated Ward State Mutation
  app.put('/api/ward/state', requireAuth, (req: AuthenticatedRequest, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
      string,
      unknown
    >;
    if (!Array.isArray(body.beds) || body.beds.length !== 33 || !body.session || typeof body.session !== 'object') {
      res.status(400).json({ error: 'Format data tidak valid (wajib 33 bed).' });
      return;
    }

    const current = loadWardState();
    const policy = current?.securityPolicy || loadRawSecurityPolicy();

    const countOccupied = (bedsArr: unknown[]): number =>
      bedsArr.filter((b) => Boolean(b && typeof b === 'object' && (b as { occupied?: boolean }).occupied)).length;

    const currentOccupied = current ? countOccupied(current.beds) : 0;
    const nextOccupied = countOccupied(body.beds);
    const auditAction = typeof body.auditAction === 'string' ? body.auditAction.trim() : '';

    // Cegah penimpaan tak disengaja yang mengosongkan seluruh pasien terisi
    if (
      currentOccupied > 1 &&
      nextOccupied === 0 &&
      body.confirmResetBlank !== true &&
      auditAction !== 'DISCHARGE_PATIENT_KRS'
    ) {
      res.status(409).json({
        error: 'Penghapusan seluruh data bed ditolak otomatis demi keamanan data pasien.',
      });
      return;
    }

    const next: StoredWardData = {
      beds: body.beds,
      session: body.session as Record<string, unknown>,
      history: Array.isArray(body.history) ? body.history.slice(0, 30) : [],
      movements: Array.isArray(body.movements) ? body.movements.slice(0, 500) : [],
      securityPolicy: policy,
      updatedAt: new Date().toISOString(),
      updatedBy: req.authUser!.fullName,
    };
    saveWardState(next);

    if (auditAction) {
      appendAuditLog({
        actorUsername: req.authUser!.username,
        actorName: req.authUser!.fullName,
        actorRole: req.authUser!.position,
        action: auditAction.slice(0, 48),
        detail:
          typeof body.auditDetail === 'string' && body.auditDetail.trim()
            ? body.auditDetail.trim().slice(0, 200)
            : 'Perubahan data klinis Ruangan Sakura',
        status: 'success',
      });
    }

    res.json({ ok: true, updatedAt: next.updatedAt });
  });

  // Import JSON backup (respects securityPolicy.allowNurseJsonBackup)
  app.post('/api/ward/import', requireAuth, (req: AuthenticatedRequest, res) => {
    const current = loadWardState();
    const policy = current?.securityPolicy || DEFAULT_SECURITY_POLICY;
    const user = req.authUser!;

    if (user.role !== 'owner' && !policy.allowNurseJsonBackup) {
      appendAuditLog({
        actorUsername: user.username,
        actorName: user.fullName,
        actorRole: user.position,
        action: 'IMPORT_DENIED',
        detail: 'Percobaan impor JSON ditolak oleh kebijakan keamanan Owner',
        status: 'denied',
      });
      res.status(403).json({
        error: 'Impor file JSON dibatasi hanya untuk Owner sesuai kebijakan keamanan.',
      });
      return;
    }

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
      string,
      unknown
    >;
    if (!Array.isArray(body.beds) || body.beds.length !== 33 || !body.session || typeof body.session !== 'object') {
      res.status(400).json({ error: 'Format file tidak sesuai (harus berisi 33 bed Ruangan Sakura).' });
      return;
    }

    const next: StoredWardData = {
      beds: body.beds,
      session: body.session as Record<string, unknown>,
      history: Array.isArray(body.history) ? body.history.slice(0, 30) : [],
      movements: Array.isArray(body.movements) ? body.movements.slice(0, 500) : [],
      securityPolicy: policy,
      updatedAt: new Date().toISOString(),
      updatedBy: user.fullName,
    };
    saveWardState(next);

    appendAuditLog({
      actorUsername: user.username,
      actorName: user.fullName,
      actorRole: user.position,
      action: 'WARD_IMPORT',
      detail: 'Memulihkan data 33 bed dari file backup JSON',
      status: 'success',
    });

    res.json({
      ok: true,
      beds: next.beds,
      session: next.session,
      history: next.history,
      movements: next.movements,
      securityPolicy: next.securityPolicy,
    });
  });

  // Record & enforce export permission
  app.post('/api/audit-logs/export', requireAuth, (req: AuthenticatedRequest, res) => {
    const current = loadWardState();
    const policy = current?.securityPolicy || DEFAULT_SECURITY_POLICY;
    const user = req.authUser!;

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<
      string,
      unknown
    >;
    const format = typeof body.format === 'string' ? body.format.trim().slice(0, 40) : 'Laporan';

    const isJson = format.toUpperCase().includes('JSON');
    const allowed =
      user.role === 'owner' || (isJson ? policy.allowNurseJsonBackup : policy.allowNurseExport);

    if (!allowed) {
      appendAuditLog({
        actorUsername: user.username,
        actorName: user.fullName,
        actorRole: user.position,
        action: 'EXPORT_DENIED',
        detail: `Percobaan unduh/ekspor (${format}) ditolak oleh kebijakan Owner`,
        status: 'denied',
      });
      res.status(403).json({
        error: 'Ekspor data pasien dibatasi oleh Owner demi kerahasiaan pasien.',
      });
      return;
    }

    appendAuditLog({
      actorUsername: user.username,
      actorName: user.fullName,
      actorRole: user.position,
      action: 'EXPORT_REPORT',
      detail: `Mengunduh / menyalin laporan pasien (${format})`,
      status: 'success',
    });

    res.json({ ok: true });
  });

  // Owner: Update Security Policy
  app.put('/api/security/policy', requireAuth, requireOwner, (req: AuthenticatedRequest, res) => {
    const current = loadWardState();
    const nextPolicy = normalizePolicy(req.body);
    if (current) {
      saveWardState({
        ...current,
        securityPolicy: nextPolicy,
        updatedAt: new Date().toISOString(),
        updatedBy: req.authUser!.fullName,
      });
    } else {
      saveWardState({
        beds: [],
        session: {},
        history: [],
        movements: [],
        securityPolicy: nextPolicy,
        updatedAt: new Date().toISOString(),
        updatedBy: req.authUser!.fullName,
      });
    }

    appendAuditLog({
      actorUsername: req.authUser!.username,
      actorName: req.authUser!.fullName,
      actorRole: req.authUser!.position,
      action: 'POLICY_UPDATE',
      detail: `Kebijakan keamanan: Auto-lock ${nextPolicy.autoLockMinutes}m, Privasi default=${nextPolicy.defaultPrivacyMask ? 'Ya' : 'Tidak'}, Ekspor perawat=${nextPolicy.allowNurseExport ? 'Ya' : 'Tidak'}, JSON=${nextPolicy.allowNurseJsonBackup ? 'Ya' : 'Tidak'}`,
      status: 'success',
    });

    res.json({ securityPolicy: nextPolicy });
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api')) {
        next();
        return;
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Ruangan Sakura Handover server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
