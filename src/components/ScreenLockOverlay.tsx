import React, { useState } from 'react';
import { Eye, EyeOff, Lock, LogOut, ShieldAlert, ShieldCheck } from 'lucide-react';
import { useAuth } from '../hooks/useAuth';

export const ScreenLockOverlay: React.FC = () => {
  const {
    user,
    staffAccounts,
    unlockScreenWithPassword,
    unlockScreenWithGoogle,
    logout,
  } = useAuth();
  const [password, setPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);

  if (!user) return null;

  const hasLocalStaffPassword =
    user.source === 'staff' ||
    user.source === 'nurse-auth' ||
    staffAccounts.some((s) => s.username.toLowerCase() === user.username.toLowerCase());

  const handleUnlockPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setChecking(true);
    const res = await unlockScreenWithPassword(password);
    setChecking(false);
    if (!res.ok) {
      setErrorMsg(res.error || 'Password salah.');
      return;
    }
    setPassword('');
  };

  const handleUnlockGoogle = async () => {
    setErrorMsg(null);
    setChecking(true);
    const res = await unlockScreenWithGoogle();
    setChecking(false);
    if (!res.ok) {
      setErrorMsg(res.error || 'Verifikasi Google gagal.');
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="screen-lock-title"
      className="fixed inset-0 z-[100] bg-slate-900/95 backdrop-blur-md flex items-center justify-center p-4"
    >
      <div className="w-full max-w-sm rounded-2xl bg-white border border-slate-200 p-6 space-y-5 shadow-lg">
        <div className="text-center space-y-2">
          <div className="w-12 h-12 rounded-2xl bg-slate-900 text-white flex items-center justify-center mx-auto">
            <Lock className="w-6 h-6" />
          </div>
          <h2 id="screen-lock-title" className="text-lg font-bold text-slate-900">
            Layar Terkunci Sementara
          </h2>
          <p className="text-xs text-slate-500 leading-relaxed">
            Anda masih masuk (belum logout) dan seluruh data pasien tetap tersimpan aman di cloud. Verifikasi untuk melanjutkan.
          </p>
        </div>

        <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs">
          <p className="font-bold text-slate-900">{user.fullName}</p>
          <p className="text-slate-500 mt-0.5 font-mono">
            @{user.username} · {user.position}
          </p>
        </div>

        {hasLocalStaffPassword && (
          <form onSubmit={handleUnlockPassword} className="space-y-3.5">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Password Akun
              </label>
              <div className="relative">
                <input
                  type={showPass ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  autoFocus
                  placeholder="Masukkan password..."
                  className="w-full min-h-[44px] pl-3.5 pr-11 py-2 rounded-xl border border-slate-300 text-sm focus:outline-none focus:border-teal-700"
                />
                <button
                  type="button"
                  onClick={() => setShowPass((v) => !v)}
                  aria-label={showPass ? 'Sembunyikan password' : 'Lihat password'}
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-2 text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={checking}
              className="w-full min-h-[44px] px-4 py-2 rounded-xl bg-teal-700 text-white text-sm font-semibold hover:bg-teal-800 disabled:opacity-60 cursor-pointer"
            >
              {checking ? 'Memverifikasi...' : 'Buka Kunci dengan Password'}
            </button>
          </form>
        )}

        {user.source === 'google' && (
          <button
            type="button"
            disabled={checking}
            onClick={() => void handleUnlockGoogle()}
            className="w-full min-h-[44px] px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 disabled:opacity-60 flex items-center justify-center gap-2 cursor-pointer"
          >
            <ShieldCheck className="w-4 h-4" />
            <span>{checking ? 'Memverifikasi...' : 'Buka Kunci dengan Akun Google'}</span>
          </button>
        )}

        {errorMsg && (
          <div className="p-2.5 rounded-xl bg-red-50 border border-red-200 text-xs font-medium text-red-700 flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        <button
          type="button"
          onClick={() => void logout()}
          className="w-full min-h-[42px] px-4 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 flex items-center justify-center gap-2 cursor-pointer"
        >
          <LogOut className="w-4 h-4" />
          <span>Keluar / Ganti Akun (Data Tetap Tersimpan)</span>
        </button>
      </div>
    </div>
  );
};
