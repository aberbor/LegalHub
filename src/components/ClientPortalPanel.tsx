import { useCallback, useEffect, useState } from 'react';
import { Check, Copy, Link2, Loader2, RefreshCw, ShieldOff } from 'lucide-react';
import { apiRequest } from '../lib/api';
import type { NotifyFn } from '../types';
import { Select } from './Select';

interface PortalLinkRow {
  id: number;
  client_id: number;
  token_prefix: string;
  expires_at: string | null;
  is_active: number;
  last_accessed_at: string | null;
  created_at: string;
}

interface PortalDocRow {
  id: number;
  original_name: string;
  category: string;
  size_bytes: number;
  shared_with_client: number;
  created_at: string;
}

interface ClientPortalPanelProps {
  clientId: number;
  clientName: string;
  onNotify: NotifyFn;
}

export function ClientPortalPanel({ clientId, clientName, onNotify }: ClientPortalPanelProps) {
  const [link, setLink] = useState<PortalLinkRow | null>(null);
  const [docs, setDocs] = useState<PortalDocRow[]>([]);
  const [daysValid, setDaysValid] = useState('30');
  const [generatedUrl, setGeneratedUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{ link: PortalLinkRow | null; documents: PortalDocRow[] }>(
        `/api/clients/${clientId}/portal`,
      );
      setLink(res.link);
      setDocs(res.documents);
    } catch (err: any) {
      onNotify('danger', 'No se pudo cargar la configuración del portal', err?.message);
    } finally {
      setLoading(false);
    }
  }, [clientId, onNotify]);

  useEffect(() => {
    setGeneratedUrl(null);
    void load();
  }, [load]);

  const handleGenerate = async () => {
    setBusy(true);
    try {
      const res = await apiRequest<{ link: PortalLinkRow; raw_token: string }>(
        `/api/clients/${clientId}/portal`,
        {
          method: 'POST',
          body: JSON.stringify({ days_valid: Number(daysValid) || 30 }),
        },
      );
      setLink(res.link);
      const url = `${window.location.origin}/?portal=${encodeURIComponent(res.raw_token)}`;
      setGeneratedUrl(url);
      onNotify(
        'ok',
        'Enlace seguro generado',
        'Cópialo ahora: por seguridad no se almacena el token en claro.',
      );
    } catch (err: any) {
      onNotify('danger', 'No se pudo generar el enlace', err?.message);
    } finally {
      setBusy(false);
    }
  };

  const handleRevoke = async () => {
    setBusy(true);
    try {
      await apiRequest(`/api/clients/${clientId}/portal`, { method: 'DELETE' });
      setGeneratedUrl(null);
      await load();
      onNotify('info', 'Enlace del portal revocado', clientName);
    } catch (err: any) {
      onNotify('danger', 'No se pudo revocar el enlace', err?.message);
    } finally {
      setBusy(false);
    }
  };

  const handleToggleShare = async (doc: PortalDocRow) => {
    const next = doc.shared_with_client ? 0 : 1;
    try {
      await apiRequest(`/api/documents/${doc.id}/share`, {
        method: 'PUT',
        body: JSON.stringify({ shared_with_client: Boolean(next) }),
      });
      setDocs((prev) =>
        prev.map((d) => (d.id === doc.id ? { ...d, shared_with_client: next } : d)),
      );
      onNotify('ok', next ? 'Documento compartido en portal' : 'Documento oculto del portal');
    } catch (err: any) {
      onNotify('danger', 'No se pudo actualizar la visibilidad', err?.message);
    }
  };

  const handleCopy = async () => {
    if (!generatedUrl) return;
    try {
      await navigator.clipboard.writeText(generatedUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      onNotify('warn', 'Copia el enlace manualmente desde el campo');
    }
  };

  if (loading) {
    return (
      <div className="bg-surface border border-line rounded-xl p-8 text-center text-xs text-ink-muted">
        Cargando portal del cliente…
      </div>
    );
  }

  return (
    <div className="grid lg:grid-cols-12 gap-6 items-start">
      <section className="lg:col-span-5 min-w-0 bg-surface border border-line rounded-xl p-4 sm:p-5 space-y-4">
        <div>
          <h2 className="text-sm font-semibold text-ink font-display">Enlace de acceso seguro</h2>
          <p className="text-xs text-ink-muted mt-1 leading-relaxed">
            Permite a {clientName} consultar el estado de sus expedientes, descargar únicamente los
            documentos marcados y enviarte mensajes. El enlace se guarda solo como huella SHA-256.
          </p>
        </div>

        {link && Boolean(link.is_active) ? (
          <div className="rounded-lg border border-line bg-canvas p-3.5 text-xs space-y-1">
            <div className="font-semibold text-status-ok">Enlace activo</div>
            <div className="text-ink-muted font-mono">Prefijo: {link.token_prefix}••••••••</div>
            <div className="text-ink-muted tabular-nums">
              Caduca: {link.expires_at ? link.expires_at.slice(0, 10) : 'Sin caducidad'}
            </div>
            {link.last_accessed_at && (
              <div className="text-ink-muted tabular-nums">
                Último acceso: {link.last_accessed_at.slice(0, 16)}
              </div>
            )}
          </div>
        ) : (
          <div className="rounded-lg border border-line bg-canvas p-3.5 text-xs text-ink-muted">
            Actualmente no hay ningún enlace activo para este cliente.
          </div>
        )}

        {generatedUrl && (
          <div className="space-y-2 rounded-lg border border-accent/50 bg-canvas p-3">
            <div className="text-[11px] font-semibold text-accent">
              Enlace listo (solo visible una vez):
            </div>
            <div className="flex items-center gap-2">
              <input
                readOnly
                value={generatedUrl}
                className="flex-1 min-w-0 rounded-md border border-line bg-surface px-2.5 py-1.5 text-[11px] font-mono text-ink"
              />
              <button
                type="button"
                onClick={() => void handleCopy()}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-accent text-accent-ink text-[11px] font-medium shrink-0"
              >
                {copied ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                {copied ? 'Copiado' : 'Copiar'}
              </button>
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-end gap-2">
          <label className="text-xs space-y-1 flex-1 min-w-[120px]">
            <span className="text-ink-muted block">Caducidad</span>
            <Select
              size="sm"
              value={daysValid}
              onChange={setDaysValid}
              options={[
                { value: '7', label: '7 días' },
                { value: '30', label: '30 días' },
                { value: '90', label: '90 días' },
                { value: '180', label: '180 días' },
              ]}
            />
          </label>
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleGenerate()}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-medium bg-accent text-accent-ink hover:bg-accent-hover disabled:opacity-60"
          >
            {busy ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : link?.is_active ? (
              <RefreshCw className="w-3.5 h-3.5" />
            ) : (
              <Link2 className="w-3.5 h-3.5" />
            )}
            {link?.is_active ? 'Regenerar' : 'Generar enlace'}
          </button>
        </div>

        {link && Boolean(link.is_active) && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleRevoke()}
            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium border border-line text-ink-secondary hover:border-status-danger hover:text-status-danger transition-colors"
          >
            <ShieldOff className="w-3.5 h-3.5" />
            Revocar acceso inmediatamente
          </button>
        )}
      </section>

      <section className="lg:col-span-7 min-w-0 bg-surface border border-line rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-line">
          <h2 className="text-sm font-semibold text-ink font-display">
            Documentos visibles en el portal
          </h2>
          <p className="text-xs text-ink-muted mt-0.5">
            Por defecto ningún documento se comparte hasta que lo actives manualmente.
          </p>
        </div>
        {docs.length === 0 ? (
          <div className="p-8 text-center text-xs text-ink-muted">
            Este cliente no tiene documentos subidos todavía.
          </div>
        ) : (
          <div className="divide-y divide-line">
            {docs.map((doc) => (
              <div
                key={doc.id}
                className="px-4 sm:px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 text-xs"
              >
                <div className="min-w-0">
                  <div className="font-medium text-ink truncate">{doc.original_name}</div>
                  <div className="text-[11px] text-ink-muted tabular-nums mt-0.5">
                    {doc.category} · {doc.created_at.slice(0, 10)} ·{' '}
                    {Math.max(1, Math.round(doc.size_bytes / 1024))} KB
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void handleToggleShare(doc)}
                  className={`px-3 py-1 rounded-md border text-[11px] font-medium shrink-0 transition-colors ${
                    doc.shared_with_client
                      ? 'border-status-ok text-status-ok bg-canvas'
                      : 'border-line text-ink-muted hover:border-accent hover:text-ink'
                  }`}
                >
                  {doc.shared_with_client ? 'Visible al cliente' : 'Oculto'}
                </button>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
