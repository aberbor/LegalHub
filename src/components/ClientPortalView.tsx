import { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FileText,
  FolderOpen,
  Loader2,
  Lock,
  Receipt,
  Scale,
  Send,
} from 'lucide-react';
import { SlidingTabs } from './SlidingControls';
import { Modal } from './Modal';
import { PdfCanvasViewer } from './PdfCanvasViewer';

interface ClientPortalViewProps {
  token: string;
}

interface PortalData {
  client: { name: string; tax_id: string; email: string };
  expires_at: string | null;
  matters: Array<{
    id: number;
    code: string;
    title: string;
    jurisdiction: string;
    status: string;
    phase: string;
    court: string;
    opened_at: string;
  }>;
  documents: Array<{
    id: number;
    original_name: string;
    mime_type: string;
    size_bytes: number;
    category: string;
    created_at: string;
  }>;
  invoices: Array<{
    id: number;
    invoice_number: string;
    issue_date: string;
    due_date: string;
    concept: string;
    total_amount: number;
    status: string;
    integrity_hash?: string | null;
  }>;
  messages: Array<{
    id: number;
    direction: string;
    subject: string;
    body: string;
    occurred_at: string;
  }>;
}

const fmtEur = (n: number) =>
  new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' }).format(Number(n) || 0);

export function ClientPortalView({ token }: ClientPortalViewProps) {
  const [data, setData] = useState<PortalData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<'expedientes' | 'documentos' | 'facturas' | 'mensajes'>(
    'expedientes',
  );
  const [previewDoc, setPreviewDoc] = useState<{ id: number; name: string } | null>(null);
  const [previewBuffer, setPreviewBuffer] = useState<ArrayBuffer | null>(null);
  const [subject, setSubject] = useState('');

  useEffect(() => {
    if (!previewDoc) {
      setPreviewBuffer(null);
      return;
    }
    let cancelled = false;
    fetch(`/api/portal/${encodeURIComponent(token)}/documents/${previewDoc.id}/file`)
      .then((r) => {
        if (!r.ok) throw new Error('No disponible');
        return r.arrayBuffer();
      })
      .then((buf) => {
        if (!cancelled) setPreviewBuffer(buf);
      })
      .catch(() => {
        if (!cancelled) {
          setError('No se pudo cargar la vista previa del documento.');
          setPreviewDoc(null);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [previewDoc, token]);
  const [body, setBody] = useState('');
  const [sending, setSending] = useState(false);
  const [sentOk, setSentOk] = useState(false);

  const loadPortal = useCallback(async () => {
    setLoading(true);
    try {
      const resp = await fetch(`/api/portal/${encodeURIComponent(token)}`);
      const json = await resp.json();
      if (!resp.ok) {
        setError(json.error || 'Enlace no válido o caducado.');
        setData(null);
      } else {
        setData(json);
        setError(null);
      }
    } catch {
      setError('No se pudo conectar con el despacho. Inténtalo de nuevo más tarde.');
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void loadPortal();
  }, [loadPortal]);

  const handleSendMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!body.trim()) return;
    setSending(true);
    setSentOk(false);
    try {
      const resp = await fetch(`/api/portal/${encodeURIComponent(token)}/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ subject: subject.trim(), body: body.trim() }),
      });
      const json = await resp.json();
      if (!resp.ok) throw new Error(json.error || 'No se pudo enviar el mensaje.');
      setSubject('');
      setBody('');
      setSentOk(true);
      await loadPortal();
    } catch (err: any) {
      setError(err?.message || 'Error al enviar el mensaje.');
    } finally {
      setSending(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-canvas text-ink flex items-center justify-center p-6">
        <div className="flex items-center gap-2 text-sm text-ink-muted">
          <Loader2 className="w-4 h-4 animate-spin text-accent" />
          Cargando portal privado del cliente…
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="min-h-screen bg-canvas text-ink flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-surface border border-line rounded-xl p-8 text-center">
          <Lock className="w-8 h-8 text-accent mx-auto mb-3" />
          <h1 className="text-lg font-semibold font-display">Acceso no disponible</h1>
          <p className="text-sm text-ink-muted mt-2">
            {error || 'Este enlace ha caducado o fue revocado por el despacho.'}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen w-full overflow-x-clip bg-canvas text-ink">
      <header className="border-b border-line bg-surface">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 py-4 sm:py-5 flex flex-wrap items-center justify-between gap-3 sm:gap-4">
          <div className="flex items-center gap-3">
            <Scale className="w-6 h-6 text-accent" />
            <div>
              <div className="text-base font-semibold font-display leading-tight">
                LegalHub · Portal del Cliente
              </div>
              <div className="text-xs text-ink-muted">{data.client.name}</div>
            </div>
          </div>
          {data.expires_at && (
            <div className="text-[11px] text-ink-muted tabular-nums">
              Acceso válido hasta el {data.expires_at.slice(0, 10)}
            </div>
          )}
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
        <SlidingTabs
          tabs={[
            { id: 'expedientes', label: `Expedientes (${data.matters.length})` },
            { id: 'documentos', label: `Documentos (${data.documents.length})` },
            { id: 'facturas', label: `Facturas (${data.invoices.length})` },
            { id: 'mensajes', label: 'Mensajes' },
          ]}
          activeId={tab}
          onChange={setTab}
        />

        {tab === 'expedientes' && (
          <div className="bg-surface border border-line rounded-xl divide-y divide-line">
            {data.matters.length === 0 ? (
              <div className="p-8 text-center text-xs text-ink-muted">
                <FolderOpen className="w-6 h-6 text-accent mx-auto mb-2 opacity-75" />
                No hay expedientes activos para mostrar.
              </div>
            ) : (
              data.matters.map((m) => (
                <div key={m.id} className="p-5 flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="text-[11px] font-mono text-accent">{m.code}</div>
                    <div className="text-sm font-semibold text-ink mt-0.5">{m.title}</div>
                    <div className="text-xs text-ink-muted mt-1">
                      {m.jurisdiction} {m.court ? `· ${m.court}` : ''}
                    </div>
                  </div>
                  <div className="text-right text-xs">
                    <div className="font-semibold text-ink">{m.status}</div>
                    <div className="text-ink-muted mt-0.5">{m.phase}</div>
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {tab === 'documentos' && (
          <div className="bg-surface border border-line rounded-xl divide-y divide-line">
            {data.documents.length === 0 ? (
              <div className="p-8 text-center text-xs text-ink-muted">
                <FileText className="w-6 h-6 text-accent mx-auto mb-2 opacity-75" />
                El despacho todavía no ha compartido documentos en tu portal.
              </div>
            ) : (
              data.documents.map((doc) => {
                const fileUrl = `/api/portal/${encodeURIComponent(token)}/documents/${doc.id}/file`;
                const isPdf =
                  doc.mime_type === 'application/pdf' || /\.pdf$/i.test(doc.original_name);
                return (
                  <div
                    key={doc.id}
                    className="p-5 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-ink truncate">{doc.original_name}</div>
                      <div className="text-xs text-ink-muted mt-0.5 tabular-nums">
                        {doc.category} · {doc.created_at.slice(0, 10)} ·{' '}
                        {Math.max(1, Math.round(doc.size_bytes / 1024))} KB
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {isPdf && (
                        <button
                          type="button"
                          onClick={() => setPreviewDoc({ id: doc.id, name: doc.original_name })}
                          className="px-3 py-1.5 rounded-lg border border-line text-xs font-medium text-ink-secondary hover:border-accent hover:text-ink"
                        >
                          Ver
                        </button>
                      )}
                      <a
                        href={fileUrl}
                        download={doc.original_name}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-line-strong text-xs font-medium text-ink hover:border-accent"
                      >
                        <Download className="w-3.5 h-3.5 text-accent" />
                        Descargar
                      </a>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        )}

        {tab === 'facturas' && (
          <div className="bg-surface border border-line rounded-xl overflow-x-auto">
            {data.invoices.length === 0 ? (
              <div className="p-8 text-center text-xs text-ink-muted">
                <Receipt className="w-6 h-6 text-accent mx-auto mb-2 opacity-75" />
                No hay facturas emitidas.
              </div>
            ) : (
              <table className="w-full text-xs">
                <thead className="border-b border-line text-ink-muted">
                  <tr>
                    <th className="text-left font-medium px-5 py-3">N.º factura</th>
                    <th className="text-left font-medium px-5 py-3">Fecha</th>
                    <th className="text-left font-medium px-5 py-3">Concepto</th>
                    <th className="text-left font-medium px-5 py-3">Estado</th>
                    <th className="text-right font-medium px-5 py-3">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {data.invoices.map((inv) => (
                    <tr key={inv.id}>
                      <td className="px-5 py-3 font-mono font-medium text-ink">
                        {inv.invoice_number}
                      </td>
                      <td className="px-5 py-3 tabular-nums text-ink-secondary">{inv.issue_date}</td>
                      <td className="px-5 py-3 text-ink-secondary">{inv.concept}</td>
                      <td className="px-5 py-3 capitalize text-ink-muted">{inv.status}</td>
                      <td className="px-5 py-3 text-right font-semibold tabular-nums text-ink">
                        {fmtEur(inv.total_amount)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}

        {tab === 'mensajes' && (
          <div className="grid lg:grid-cols-12 gap-5 items-start">
            <form
              onSubmit={handleSendMessage}
              className="lg:col-span-5 min-w-0 bg-surface border border-line rounded-xl p-4 sm:p-5 space-y-3 text-xs"
            >
              <h2 className="text-sm font-semibold text-ink font-display">
                Escribir al despacho
              </h2>
              <input
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="Asunto (opcional)"
                className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-sm text-ink"
              />
              <textarea
                required
                rows={4}
                value={body}
                onChange={(e) => setBody(e.target.value)}
                placeholder="Describe tu consulta o avisa del envío de documentación…"
                className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-sm text-ink"
              />
              {sentOk && (
                <div className="flex items-center gap-1.5 text-status-ok text-xs">
                  <CheckCircle2 className="w-4 h-4" />
                  Mensaje recibido por el despacho.
                </div>
              )}
              <button
                type="submit"
                disabled={sending || !body.trim()}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 rounded-lg text-xs font-medium bg-accent text-accent-ink hover:bg-accent-hover disabled:opacity-60"
              >
                {sending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                Enviar mensaje
              </button>
            </form>

            <div className="lg:col-span-7 min-w-0 bg-surface border border-line rounded-xl divide-y divide-line overflow-hidden">
              <div className="px-5 py-3.5 border-b border-line text-sm font-semibold text-ink font-display">
                Mensajes enviados
              </div>
              {data.messages.length === 0 ? (
                <div className="p-6 text-xs text-ink-muted">
                  Aún no has enviado mensajes desde el portal.
                </div>
              ) : (
                data.messages.map((m) => (
                  <div key={m.id} className="p-5 space-y-1">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-ink">{m.subject}</span>
                      <span className="text-ink-muted tabular-nums">{m.occurred_at.slice(0, 16)}</span>
                    </div>
                    <p className="text-xs text-ink-secondary whitespace-pre-wrap leading-relaxed">
                      {m.body}
                    </p>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </main>

      <Modal
        open={Boolean(previewDoc)}
        onClose={() => setPreviewDoc(null)}
        title={previewDoc?.name || 'Documento'}
        subtitle="Vista previa segura"
        size="xl"
      >
        {previewDoc && (
          <PdfCanvasViewer data={previewBuffer} />
        )}
      </Modal>
    </div>
  );
}
