import React, { useState } from 'react';
import {
  Clock,
  Eye,
  EyeOff,
  Lock,
  LogIn,
  LogOut,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import { useAuth } from '../hooks/useAuth';

export const AuthGate: React.FC = () => {
  const {
    firebaseUser,
    cloudUser,
    staffAccounts,
    authReady,
    loadingStatus,
    stationSignedOut,
    pendingApproval,
    sessionNotice,
    authError,
    clearSessionNotice,
    loginWithGoogle,
    loginWithStaff,
    signOutGoogle,
  } = useAuth();

  const [loginTab, setLoginTab] = useState<'nurse' | 'owner'>('nurse');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleGoogleSignIn = async () => {
    setErrorMsg(null);
    setSubmitting(true);
    const res = await loginWithGoogle();
    setSubmitting(false);
    if (!res.ok) {
      setErrorMsg(res.error || 'Gagal masuk dengan Google.');
    }
  };

  const handleNurseLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setSubmitting(true);
    const res = await loginWithStaff(username.trim(), password);
    setSubmitting(false);
    if (!res.ok) {
      setErrorMsg(res.error || 'Username atau password salah.');
    }
  };

  const displayError = errorMsg || authError;
  const isWorkstationConnected = Boolean(
    firebaseUser && cloudUser?.role === 'owner' && cloudUser?.active && stationSignedOut
  );

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center p-4">
      <div className="w-full max-w-md space-y-5">
        {/* Header Branding */}
        <div className="text-center space-y-2">
          <div className="w-12 h-12 rounded-2xl bg-teal-700 text-white flex items-center justify-center mx-auto shadow-xs">
            <ShieldCheck className="w-6 h-6" />
          </div>
          <h1 className="text-xl font-bold text-slate-900 tracking-tight">
            Handover Keperawatan — Ruangan Sakura
          </h1>
          <p className="text-xs text-slate-500 max-w-sm mx-auto leading-relaxed">
            Sistem terproteksi cloud untuk kerahasiaan data rekam medis &amp; serah terima 33 bed pasien.
          </p>
        </div>

        {sessionNotice && (
          <div className="rounded-xl border border-teal-200 bg-teal-50 px-4 py-3 text-xs text-teal-900 flex items-start justify-between gap-2">
            <span className="leading-relaxed">{sessionNotice}</span>
            <button
              type="button"
              onClick={clearSessionNotice}
              className="text-teal-800 font-semibold underline shrink-0 cursor-pointer"
            >
              Tutup
            </button>
          </div>
        )}

        {/* Auth Card */}
        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-xs space-y-5">
          {!authReady || loadingStatus ? (
            <div className="py-8 text-center text-xs text-slate-500">
              Menghubungkan ke penyimpanan aman cloud Ruangan Sakura...
            </div>
          ) : pendingApproval && cloudUser ? (
            <div className="space-y-4 text-center">
              <div className="w-11 h-11 rounded-2xl bg-amber-50 text-amber-700 flex items-center justify-center mx-auto">
                <Clock className="w-5 h-5" />
              </div>
              <div className="space-y-1.5">
                <h2 className="text-base font-bold text-slate-900">
                  Akun Google Ini Bukan Owner Terdaftar
                </h2>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Email <strong className="font-mono">{cloudUser.email}</strong> tidak memiliki akses Owner. Untuk perawat ruangan, silakan kembali dan masuk cukup dengan <strong>Username &amp; Password</strong>.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void signOutGoogle()}
                className="w-full min-h-[44px] px-4 py-2.5 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 flex items-center justify-center gap-2 cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
                <span>Kembali ke Halaman Login</span>
              </button>
            </div>
          ) : (
            <div className="space-y-5">
              {/* Role Mode Tabs: Nurse (Username+Password) vs Owner (Google) */}
              <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-slate-100 border border-slate-200">
                <button
                  type="button"
                  onClick={() => {
                    setLoginTab('nurse');
                    setErrorMsg(null);
                  }}
                  className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                    loginTab === 'nurse'
                      ? 'bg-white text-teal-800 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Login Perawat
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setLoginTab('owner');
                    setErrorMsg(null);
                  }}
                  className={`min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                    loginTab === 'owner'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Login Owner
                </button>
              </div>

              {loginTab === 'nurse' ? (
                <form onSubmit={handleNurseLogin} className="space-y-4">
                  <div className="space-y-1">
                    <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                      <Lock className="w-4 h-4 text-teal-700" />
                      <span>Masuk Perawat Ruangan</span>
                    </h2>
                    <p className="text-xs text-slate-500 leading-relaxed">
                      Masuk langsung dengan username dan password akun Anda tanpa perlu memasukkan email Owner.
                    </p>
                  </div>

                  {isWorkstationConnected && (
                    <div className="px-3 py-2 rounded-xl bg-teal-50/70 border border-teal-200 text-[11px] text-teal-900 flex items-center gap-2">
                      <UserCheck className="w-4 h-4 text-teal-700 shrink-0" />
                      <span>
                        Perangkat ruang jaga terhubung ke Cloud (
                        {staffAccounts.filter((s) => s.active).length} akun aktif).
                      </span>
                    </div>
                  )}

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Username Perawat
                    </label>
                    <input
                      type="text"
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      required
                      autoComplete="username"
                      placeholder="Masukkan username..."
                      className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-300 text-sm font-mono focus:outline-none focus:border-teal-700"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      Password
                    </label>
                    <div className="relative">
                      <input
                        type={showPassword ? 'text' : 'password'}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        required
                        autoComplete="current-password"
                        placeholder="Masukkan password..."
                        className="w-full min-h-[44px] pl-3.5 pr-11 py-2 rounded-xl border border-slate-300 text-sm focus:outline-none focus:border-teal-700"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((v) => !v)}
                        aria-label={showPassword ? 'Sembunyikan password' : 'Lihat password'}
                        className="absolute right-2 top-1/2 -translate-y-1/2 p-2 text-slate-400 hover:text-slate-700 cursor-pointer"
                      >
                        {showPassword ? (
                          <EyeOff className="w-4 h-4" />
                        ) : (
                          <Eye className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                  </div>

                  {displayError && (
                    <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs font-medium text-red-700">
                      {displayError}
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full min-h-[46px] px-4 py-2.5 rounded-xl bg-teal-700 text-white text-sm font-semibold hover:bg-teal-800 disabled:opacity-60 flex items-center justify-center gap-2 cursor-pointer shadow-xs"
                  >
                    <LogIn className="w-4 h-4" />
                    <span>{submitting ? 'Memeriksa Akun...' : 'Masuk dengan Username & Password'}</span>
                  </button>
                </form>
              ) : (
                <div className="space-y-4">
                  <div className="space-y-1">
                    <h2 className="text-base font-bold text-slate-900 flex items-center gap-2">
                      <ShieldCheck className="w-4 h-4 text-teal-700" />
                      <span>Masuk Owner Ruangan</span>
                    </h2>
                    <p className="text-xs text-slate-500 leading-relaxed">
                      Khusus Owner / Kepala Unit untuk mengelola akun perawat, kebijakan kerahasiaan, dan memantau log audit.
                    </p>
                  </div>

                  {isWorkstationConnected && cloudUser && (
                    <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-700 space-y-1">
                      <p className="font-semibold text-slate-900">
                        Cloud terhubung: {cloudUser.fullName}
                      </p>
                      <p className="font-mono text-[11px] text-slate-500">{cloudUser.email}</p>
                    </div>
                  )}

                  {displayError && (
                    <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs font-medium text-red-700">
                      {displayError}
                    </div>
                  )}

                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => void handleGoogleSignIn()}
                    className="w-full min-h-[46px] px-4 py-2.5 rounded-xl bg-slate-900 text-white text-sm font-semibold hover:bg-slate-800 disabled:opacity-60 flex items-center justify-center gap-2.5 cursor-pointer shadow-xs"
                  >
                    <LogIn className="w-4 h-4" />
                    <span>
                      {submitting
                        ? 'Menghubungkan Akun...'
                        : isWorkstationConnected
                          ? 'Verifikasi & Masuk sebagai Owner'
                          : 'Masuk Owner dengan Akun Google'}
                    </span>
                  </button>

                  {isWorkstationConnected && (
                    <button
                      type="button"
                      onClick={() => void signOutGoogle()}
                      className="w-full min-h-[40px] px-4 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-600 hover:bg-slate-50 flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      <span>Putuskan Sesi Google di Perangkat Ini</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        <div className="text-center text-[11px] text-slate-500 space-y-1">
          <p className="font-medium text-teal-800">
            Seluruh data 33 bed, riwayat sif, dan akun perawat tersimpan permanen di Cloud Firestore.
          </p>
          <p>
            Keluar sesi tidak akan pernah meminta aktivasi ulang Owner atau menghapus data pasien yang sudah terisi.
          </p>
        </div>
      </div>
    </div>
  );
};
