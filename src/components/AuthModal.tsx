import React, { useEffect, useState } from 'react';
import { X, ShieldCheck } from 'lucide-react';
import { apiFetch } from '../lib/api';
import type { User } from '../types';

interface AuthModalProps {
  isOpen: boolean;
  onClose: () => void;
  onAuthenticated: (user: User) => void;
}

export const AuthModal: React.FC<AuthModalProps> = ({ isOpen, onClose, onAuthenticated }) => {
  const [mode, setMode] = useState<'login' | 'register' | 'bootstrap'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [title, setTitle] = useState('Biomedical Researcher');
  const [institution, setInstitution] = useState('CURE Research Consortium');
  const [bootstrapToken, setBootstrapToken] = useState('');
  const [demoMode, setDemoMode] = useState(false);
  const [needsAdminBootstrap, setNeedsAdminBootstrap] = useState(false);
  const [bootstrapTokenRequired, setBootstrapTokenRequired] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    let active = true;
    apiFetch<{
      user: User | null;
      demoMode?: boolean;
      needsAdminBootstrap?: boolean;
      bootstrapTokenRequired?: boolean;
    }>('/api/auth/me')
      .then((res) => {
        if (!active) return;
        const needsBootstrap = Boolean(res.needsAdminBootstrap);
        setDemoMode(Boolean(res.demoMode));
        setNeedsAdminBootstrap(needsBootstrap);
        setBootstrapTokenRequired(Boolean(res.bootstrapTokenRequired));
        if (needsBootstrap) {
          setMode('bootstrap');
          setTitle('Workstation Administrator');
        } else {
          setMode((prev) => (prev === 'bootstrap' ? 'login' : prev));
        }
      })
      .catch(() => {
        if (!active) return;
        setDemoMode(false);
        setNeedsAdminBootstrap(false);
        setBootstrapTokenRequired(false);
      });
    return () => {
      active = false;
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const endpoint =
        mode === 'login'
          ? '/api/auth/login'
          : mode === 'bootstrap'
            ? '/api/auth/bootstrap-admin'
            : '/api/auth/register';
      const body =
        mode === 'login'
          ? { email, password }
          : mode === 'bootstrap'
            ? {
                email,
                password,
                name,
                title,
                institution,
                ...(bootstrapTokenRequired ? { bootstrapToken } : {}),
              }
            : { email, password, name, title, institution };
      const res = await apiFetch<{ user: User }>(endpoint, {
        method: 'POST',
        body: JSON.stringify(body),
      });
      onAuthenticated(res.user);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Authentication failed');
    } finally {
      setLoading(false);
    }
  };

  const quickSignIn = async (presetEmail: string, presetPassword: string) => {
    setError('');
    setLoading(true);
    try {
      const res = await apiFetch<{ user: User }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email: presetEmail, password: presetPassword }),
      });
      onAuthenticated(res.user);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
      <div className="w-full max-w-md border border-slate-800 bg-[#0D131F] rounded-lg shadow-2xl">
        <div className="flex items-center justify-between px-5 py-4 border-b border-slate-800">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="w-4 h-4 text-cyan-400" />
            <h2 className="text-sm font-semibold text-slate-100">Researcher Session & Access Control</h2>
          </div>
          <button
            onClick={onClose}
            aria-label="Close authentication dialog"
            className="text-slate-400 hover:text-slate-200 p-1"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {needsAdminBootstrap && (
            <div className="p-2.5 text-[11px] text-amber-200 bg-amber-950/35 border border-amber-800/70 rounded leading-relaxed">
              <span className="font-semibold text-amber-100">First-Run Workstation Setup:</span> No administrator account
              exists yet. Claim the initial administrator account below to approve researchers and manage governance. This
              setup locks permanently once completed.
            </div>
          )}

          <div className="flex border border-slate-800 rounded-md p-0.5 bg-[#070B12]">
            {needsAdminBootstrap && (
              <button
                type="button"
                onClick={() => {
                  setMode('bootstrap');
                  setTitle('Workstation Administrator');
                  setError('');
                }}
                className={`flex-1 py-1.5 text-xs font-medium rounded transition-colors ${
                  mode === 'bootstrap' ? 'bg-amber-900/50 text-amber-200' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Initial Admin Setup
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setError('');
              }}
              className={`flex-1 py-1.5 text-xs font-medium rounded transition-colors ${
                mode === 'login' ? 'bg-slate-800 text-cyan-300' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('register');
                setTitle('Biomedical Researcher');
                setError('');
              }}
              className={`flex-1 py-1.5 text-xs font-medium rounded transition-colors ${
                mode === 'register' ? 'bg-slate-800 text-cyan-300' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Register Researcher
            </button>
          </div>

          {error && (
            <div className="p-2.5 text-xs text-rose-300 bg-rose-950/40 border border-rose-800/60 rounded">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-3">
            {(mode === 'register' || mode === 'bootstrap') && (
              <>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Full Name</label>
                  <input
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder={mode === 'bootstrap' ? 'Dr. Ada Lovelace (Admin)' : 'Dr. Ada Lovelace'}
                    className="w-full px-3 py-2 text-sm bg-[#070B12] border border-slate-800 rounded text-slate-100 focus:outline-none focus:border-cyan-500"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">Title</label>
                    <input
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      className="w-full px-3 py-2 text-xs bg-[#070B12] border border-slate-800 rounded text-slate-100 focus:outline-none focus:border-cyan-500"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-400 mb-1">Institution</label>
                    <input
                      value={institution}
                      onChange={(e) => setInstitution(e.target.value)}
                      className="w-full px-3 py-2 text-xs bg-[#070B12] border border-slate-800 rounded text-slate-100 focus:outline-none focus:border-cyan-500"
                    />
                  </div>
                </div>
                {mode === 'register' ? (
                  <div className="p-2.5 text-[11px] text-slate-400 bg-[#070B12] border border-slate-800 rounded">
                    New self-registered accounts are created with <span className="text-slate-200 font-medium">Read-Only Collaborator</span> access. Elevated roles require explicit administrator approval in Settings.
                  </div>
                ) : (
                  <div className="p-2.5 text-[11px] text-emerald-200/90 bg-emerald-950/25 border border-emerald-800/50 rounded">
                    This one-time action creates the workstation <span className="font-semibold text-emerald-200">Administrator</span> account and immediately disables further bootstrap claims.
                  </div>
                )}
              </>
            )}

            <div>
              <label className="block text-xs text-slate-400 mb-1">Institutional Email</label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder={mode === 'bootstrap' ? 'admin@institution.org' : 'researcher@cure.local'}
                className="w-full px-3 py-2 text-sm bg-[#070B12] border border-slate-800 rounded text-slate-100 focus:outline-none focus:border-cyan-500"
              />
            </div>

            <div>
              <label className="block text-xs text-slate-400 mb-1">Password</label>
              <input
                type="password"
                required
                minLength={mode === 'bootstrap' ? 8 : 6}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={mode === 'bootstrap' ? 'Minimum 8 characters' : 'Minimum 6 characters'}
                className="w-full px-3 py-2 text-sm bg-[#070B12] border border-slate-800 rounded text-slate-100 focus:outline-none focus:border-cyan-500"
              />
            </div>

            {mode === 'bootstrap' && bootstrapTokenRequired && (
              <div>
                <label className="block text-xs text-amber-300 mb-1">
                  Admin Bootstrap Token (ADMIN_BOOTSTRAP_TOKEN)
                </label>
                <input
                  type="password"
                  required
                  value={bootstrapToken}
                  onChange={(e) => setBootstrapToken(e.target.value)}
                  placeholder="Enter configured server bootstrap token"
                  className="w-full px-3 py-2 text-sm font-mono bg-[#070B12] border border-amber-800/70 rounded text-slate-100 focus:outline-none focus:border-amber-400"
                />
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className={`w-full py-2 px-4 text-xs font-semibold rounded transition-colors disabled:opacity-50 ${
                mode === 'bootstrap'
                  ? 'bg-amber-500 hover:bg-amber-400 text-slate-950'
                  : 'bg-cyan-600 hover:bg-cyan-500 text-slate-950'
              }`}
            >
              {loading
                ? 'Authenticating...'
                : mode === 'login'
                  ? 'Sign In to Workstation'
                  : mode === 'bootstrap'
                    ? 'Claim Initial Administrator Account'
                    : 'Create Researcher Account'}
            </button>
          </form>

          {demoMode && (
            <div className="pt-3 border-t border-slate-800/80 space-y-2">
              <p className="text-[11px] text-slate-400">
                Demo Mode Accounts (DEMO_MODE=true):
              </p>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => quickSignIn('pi@cure.local', 'cure-pi-local')}
                  className="px-2.5 py-2 text-left border border-slate-800 hover:border-cyan-700 rounded bg-[#070B12] transition-colors"
                >
                  <div className="text-xs font-medium text-slate-200">Dr. Elena Vance</div>
                  <div className="text-[11px] text-slate-400 font-mono">PI · pi@cure.local</div>
                </button>
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => quickSignIn('reviewer@cure.local', 'cure-reviewer-local')}
                  className="px-2.5 py-2 text-left border border-slate-800 hover:border-cyan-700 rounded bg-[#070B12] transition-colors"
                >
                  <div className="text-xs font-medium text-slate-200">Dr. Marcus Chen</div>
                  <div className="text-[11px] text-slate-400 font-mono">Reviewer · reviewer@cure.local</div>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
