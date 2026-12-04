import React, { useEffect, useState } from 'react';
import { CheckCircle2, FileSignature, KeyRound, ShieldAlert, ShieldCheck, XCircle } from 'lucide-react';
import { apiFetch } from '../lib/api';
import type { User } from '../types';

interface Props {
  user: User | null;
  activeProjectId: string | null;
  entityType: string;
  entityId: string;
  entityTitle: string;
  payloadSnapshot: unknown;
  onOpenAuth: () => void;
}

export const ElectronicSignoffPanel: React.FC<Props> = ({
  user,
  activeProjectId,
  entityType,
  entityId,
  entityTitle,
  payloadSnapshot,
  onOpenAuth,
}) => {
  const [signatures, setSignatures] = useState<any[]>([]);
  const [meaning, setMeaning] = useState<'Authored' | 'Reviewed' | 'Approved' | 'Rejected'>('Reviewed');
  const [comment, setComment] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [verifiedMap, setVerifiedMap] = useState<Record<string, { valid: boolean; checkedAt: string }>>({});

  const loadSignatures = async () => {
    try {
      const qs = new URLSearchParams();
      if (activeProjectId) qs.set('projectId', activeProjectId);
      if (entityType && entityId) {
        qs.set('entityType', entityType);
        qs.set('entityId', entityId);
      }
      const res = await apiFetch<{ signatures: any[] }>(`/api/signoff?${qs.toString()}`);
      setSignatures(res.signatures || []);
    } catch {
      setSignatures([]);
    }
  };

  useEffect(() => {
    loadSignatures();
  }, [activeProjectId, entityType, entityId, user?.id]);

  const handleSign = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return onOpenAuth();
    if (!password) {
      setError('Re-enter your account password to execute a 21 CFR Part 11 cryptographic signature.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await apiFetch('/api/signoff', {
        method: 'POST',
        body: JSON.stringify({
          projectId: activeProjectId,
          entityType,
          entityId,
          entityTitle,
          meaning,
          comment,
          password,
          payloadSnapshot,
        }),
      });
      setPassword('');
      setComment('');
      await loadSignatures();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Electronic sign-off failed.');
    } finally {
      setBusy(false);
    }
  };

  const verifySig = async (id: string) => {
    if (!user) return onOpenAuth();
    try {
      const res = await apiFetch<{ valid: boolean; checkedAt: string }>(`/api/signoff/${id}/verify`);
      setVerifiedMap((prev) => ({ ...prev, [id]: { valid: res.valid, checkedAt: res.checkedAt } }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Signature verification failed.');
    }
  };

  return (
    <div className="bg-[#0A0F18] border border-slate-800 rounded-lg p-4 space-y-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2.5">
        <div className="flex items-center gap-2 text-xs font-mono text-teal-300">
          <FileSignature className="w-4 h-4" />
          <span>21 CFR PART 11-STYLE CRYPTOGRAPHIC INVESTIGATOR SIGN-OFF</span>
        </div>
        <span className="text-[10px] font-mono text-slate-500">
          Password Re-Verification · SHA-256 Digest · HMAC-SHA256 Audit Trail
        </span>
      </div>

      {error && (
        <div className="p-2.5 rounded border border-rose-800 bg-rose-950/40 text-xs text-rose-200 flex items-center gap-2">
          <ShieldAlert className="w-4 h-4 shrink-0 text-rose-400" />
          <span>{error}</span>
        </div>
      )}

      <form onSubmit={handleSign} className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-end text-xs">
        <div className="md:col-span-3 space-y-1">
          <label className="text-[10px] font-mono text-slate-400 uppercase">Target Artifact</label>
          <div className="px-2.5 py-1.5 bg-[#070B12] border border-slate-800 rounded text-slate-300 truncate font-mono text-[11px]">
            {entityTitle}
          </div>
        </div>
        <div className="md:col-span-2 space-y-1">
          <label className="text-[10px] font-mono text-slate-400 uppercase">Attestation Meaning</label>
          <select
            value={meaning}
            onChange={(e) => setMeaning(e.target.value as any)}
            className="w-full px-2 py-1.5 bg-[#070B12] border border-slate-800 rounded text-slate-200"
          >
            <option value="Authored">Authored</option>
            <option value="Reviewed">Reviewed</option>
            <option value="Approved">Approved</option>
            <option value="Rejected">Rejected</option>
          </select>
        </div>
        <div className="md:col-span-3 space-y-1">
          <label className="text-[10px] font-mono text-slate-400 uppercase">Review Note (Optional)</label>
          <input
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            placeholder="e.g., Concordant with H&E + VCF"
            className="w-full px-2.5 py-1.5 bg-[#070B12] border border-slate-800 rounded text-slate-200"
          />
        </div>
        <div className="md:col-span-2 space-y-1">
          <label className="text-[10px] font-mono text-slate-400 uppercase flex items-center gap-1">
            <KeyRound className="w-3 h-3 text-cyan-400" /> Password Re-Auth
          </label>
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Account password"
            className="w-full px-2.5 py-1.5 bg-[#070B12] border border-slate-800 rounded text-slate-200"
          />
        </div>
        <div className="md:col-span-2">
          <button
            type="submit"
            disabled={busy}
            className="w-full py-1.5 px-3 font-semibold bg-teal-600 hover:bg-teal-500 disabled:opacity-50 text-slate-950 rounded"
          >
            {busy ? 'Signing...' : 'Sign Record'}
          </button>
        </div>
      </form>

      {signatures.length > 0 && (
        <div className="space-y-1.5 pt-2 border-t border-slate-800">
          <div className="text-[10.5px] font-mono text-slate-400 uppercase">
            Signed Attestation Ledger ({signatures.length})
          </div>
          <div className="space-y-1.5 max-h-48 overflow-y-auto">
            {signatures.map((sig) => {
              const ver = verifiedMap[sig.id];
              return (
                <div
                  key={sig.id}
                  className="p-2.5 bg-[#070B12] border border-slate-800 rounded flex flex-wrap items-center justify-between gap-2 text-[11px]"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-slate-100">{sig.signer_name}</span>
                      <span className="font-mono text-[10px] text-slate-400">({sig.signer_role})</span>
                      <span className="px-1.5 py-0.5 rounded font-mono text-[10px] border border-teal-700/70 bg-teal-950/30 text-teal-300">
                        {sig.meaning}
                      </span>
                      <span className="font-mono text-[10px] text-slate-500">{String(sig.signed_at).slice(0, 19)}Z</span>
                    </div>
                    {sig.comment && <div className="text-slate-400 mt-0.5">{sig.comment}</div>}
                    <div className="font-mono text-[10px] text-slate-500 mt-0.5 truncate">
                      SHA-256: {String(sig.payload_sha256).slice(0, 18)}… · HMAC: {String(sig.signature_hmac).slice(0, 18)}…
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {ver && (
                      <span
                        className={`inline-flex items-center gap-1 font-mono text-[10px] ${
                          ver.valid ? 'text-teal-400' : 'text-rose-400'
                        }`}
                      >
                        {ver.valid ? <CheckCircle2 className="w-3.5 h-3.5" /> : <XCircle className="w-3.5 h-3.5" />}
                        {ver.valid ? 'HMAC VALID' : 'TAMPER ALERT'}
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => verifySig(sig.id)}
                      className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-mono border border-slate-700 hover:border-cyan-500 rounded text-slate-300"
                    >
                      <ShieldCheck className="w-3 h-3 text-cyan-400" /> Verify
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
