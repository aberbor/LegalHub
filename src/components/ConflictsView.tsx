import React, { useState } from 'react';
import { ShieldCheck, ShieldAlert, Search, ArrowUpRight } from 'lucide-react';
import { apiRequest } from '../lib/api';
import type { ConflictMatch } from '../types';

interface ConflictsViewProps {
  onOpenClient: (clientId: number) => void;
  onOpenMatter: (matterId: number) => void;
}

export function ConflictsView({ onOpenClient, onOpenMatter }: ConflictsViewProps) {
  const [nameQuery, setNameQuery] = useState('');
  const [taxId, setTaxId] = useState('');
  const [email, setEmail] = useState('');
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState(false);
  const [matches, setMatches] = useState<ConflictMatch[]>([]);
  const [error, setError] = useState<string | null>(null);

  const runCheck = async (qVal = nameQuery, taxVal = taxId, emailVal = email) => {
    if (qVal.trim().length < 2 && taxVal.trim().length < 3 && emailVal.trim().length < 3) {
      setError('Introduce al menos un nombre, NIF/CIF o correo para comprobar conflictos.');
      return;
    }
    setError(null);
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (qVal.trim()) qs.set('q', qVal.trim());
      if (taxVal.trim()) qs.set('tax_id', taxVal.trim());
      if (emailVal.trim()) qs.set('email', emailVal.trim());
      const res = await apiRequest<{ matches: ConflictMatch[] }>(
        `/api/conflicts/check?${qs.toString()}`,
      );
      setMatches(res.matches);
      setSearched(true);
    } catch (err: any) {
      setError(err?.message || 'No se pudo completar la comprobación.');
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    runCheck();
  };

  const applySample = (sample: string) => {
    setNameQuery(sample);
    setTaxId('');
    setEmail('');
    runCheck(sample, '', '');
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h1 className="font-display text-2xl sm:text-3xl font-semibold text-ink">
          Control de conflicto de intereses
        </h1>
        <p className="text-xs text-ink-muted mt-1 leading-relaxed">
          Comprueba antes de aceptar un encargo si la persona o sociedad consta ya como cliente,
          persona de contacto, parte contraria o despacho contrario en algún expediente.
        </p>
      </div>

      <form
        onSubmit={handleSubmit}
        className="bg-surface border border-line rounded-xl p-6 space-y-4"
      >
        <div className="grid sm:grid-cols-3 gap-4">
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-ink-secondary mb-1.5">
              Nombre o razón social
            </label>
            <input
              type="text"
              value={nameQuery}
              onChange={(e) => setNameQuery(e.target.value)}
              placeholder="Ej. Inmobiliaria Triana Norte S.L."
              className="w-full px-3.5 py-2.5 text-sm rounded-lg bg-canvas border border-line text-ink placeholder:text-ink-muted focus:outline-none focus:border-accent"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-ink-secondary mb-1.5">
              NIF / CIF (opcional)
            </label>
            <input
              type="text"
              value={taxId}
              onChange={(e) => setTaxId(e.target.value)}
              placeholder="Ej. B91482033"
              className="w-full px-3.5 py-2.5 text-sm font-mono rounded-lg bg-canvas border border-line text-ink placeholder:text-ink-muted focus:outline-none focus:border-accent"
            />
          </div>
        </div>

        <div className="grid sm:grid-cols-3 gap-4 items-end">
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-ink-secondary mb-1.5">
              Correo electrónico (opcional)
            </label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="contacto@empresa.es"
              className="w-full px-3.5 py-2.5 text-sm rounded-lg bg-canvas border border-line text-ink placeholder:text-ink-muted focus:outline-none focus:border-accent"
            />
          </div>
          <button
            type="submit"
            disabled={loading}
            className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-accent text-accent-ink text-xs font-semibold hover:bg-accent-hover transition-colors disabled:opacity-60"
          >
            <Search className="w-3.5 h-3.5" />
            {loading ? 'Comprobando...' : 'Comprobar ahora'}
          </button>
        </div>

        <div className="pt-2 border-t border-line flex flex-wrap items-center gap-2 text-xs text-ink-muted">
          <span>Ejemplos rápidos:</span>
          {[
            'Inmobiliaria Triana Norte',
            'Constructora Alcosa',
            'Logística Bética',
            'Empresa Libre S.L.',
          ].map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => applySample(s)}
              className="px-2.5 py-1 rounded-md border border-line text-ink-secondary hover:text-ink hover:bg-surface-hover transition-colors"
            >
              {s}
            </button>
          ))}
        </div>

        {error && <p className="text-xs text-status-danger">{error}</p>}
      </form>

      {searched && (
        <section className="animate-view-in bg-surface border border-line rounded-xl overflow-hidden">
          {matches.length === 0 ? (
            <div className="p-8 flex items-start gap-4">
              <ShieldCheck className="w-6 h-6 text-status-ok shrink-0 mt-0.5" />
              <div>
                <h2 className="text-sm font-semibold text-ink">
                  Sin conflictos detectados
                </h2>
                <p className="text-xs text-ink-secondary mt-1 leading-relaxed">
                  No constan coincidencias en clientes, contactos, partes contrarias ni letrados
                  contrarios con los datos consultados. Puedes continuar con la apertura del asunto.
                </p>
              </div>
            </div>
          ) : (
            <div>
              <div className="px-6 py-4 border-b border-line flex items-start gap-3">
                <ShieldAlert className="w-5 h-5 text-status-danger shrink-0 mt-0.5" />
                <div>
                  <h2 className="text-sm font-semibold text-status-danger">
                    {matches.length} {matches.length === 1 ? 'coincidencia encontrada' : 'coincidencias encontradas'} — Revisar antes de aceptar el asunto
                  </h2>
                  <p className="text-xs text-ink-muted mt-0.5">
                    Verifica deontológicamente la compatibilidad con el expediente afectado.
                  </p>
                </div>
              </div>
              <ul className="divide-y divide-line">
                {matches.map((m, idx) => (
                  <li
                    key={idx}
                    className="px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-ink-muted">
                        <span className={m.severity === 'alta' ? 'text-status-danger' : 'text-status-warn'}>
                          {m.severity === 'alta' ? 'Riesgo alto' : 'Coincidencia media'}
                        </span>
                        {' · '}
                        {m.matched_field}
                      </p>
                      <p className="text-sm font-semibold text-ink mt-1">{m.matched_value}</p>
                      <p className="text-xs text-ink-secondary mt-1">{m.reason}</p>
                    </div>
                    <div className="flex items-center gap-3 shrink-0">
                      {m.matter_id && (
                        <button
                          type="button"
                          onClick={() => onOpenMatter(m.matter_id!)}
                          className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline whitespace-nowrap"
                        >
                          {m.matter_code} <ArrowUpRight className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => onOpenClient(m.client_id)}
                        className="inline-flex items-center gap-1 text-xs font-medium text-ink-secondary hover:text-ink whitespace-nowrap"
                      >
                        Ver cliente <ArrowUpRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
