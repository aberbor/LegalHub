import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Search, Users, Briefcase, FileText, CalendarClock, X } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { formatDate } from '../lib/format';
import type { GlobalSearchResults } from '../types';

interface GlobalSearchProps {
  open: boolean;
  onClose: () => void;
  onNavigateClient: (clientId: number) => void;
  onNavigateMatter: (matterId: number) => void;
  onNavigateDocuments: () => void;
  onNavigateAgenda: () => void;
}

export function GlobalSearch({
  open,
  onClose,
  onNavigateClient,
  onNavigateMatter,
  onNavigateDocuments,
  onNavigateAgenda,
}: GlobalSearchProps) {
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [results, setResults] = useState<GlobalSearchResults>({
    clients: [],
    matters: [],
    documents: [],
    tasks: [],
  });

  const [rendered, setRendered] = useState(open);
  const [closing, setClosing] = useState(false);

  useEffect(() => {
    if (open) {
      setRendered(true);
      setClosing(false);
      return;
    }
    setQuery('');
    if (rendered) {
      setClosing(true);
      const timer = window.setTimeout(() => {
        setRendered(false);
        setClosing(false);
      }, 190);
      return () => window.clearTimeout(timer);
    }
  }, [open, rendered]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKey);
    };
  }, [open, onClose]);

  useEffect(() => {
    if (!open || query.trim().length < 2) {
      setResults({ clients: [], matters: [], documents: [], tasks: [] });
      return;
    }
    const timer = window.setTimeout(async () => {
      setLoading(true);
      try {
        const res = await apiRequest<GlobalSearchResults>(
          `/api/search?q=${encodeURIComponent(query.trim())}`,
        );
        setResults(res);
      } catch {
        // silent fail for transient typing
      } finally {
        setLoading(false);
      }
    }, 180);
    return () => window.clearTimeout(timer);
  }, [open, query]);

  if (!rendered) return null;

  const totalCount =
    results.clients.length +
    results.matters.length +
    results.documents.length +
    results.tasks.length;

  return createPortal(
    <div
      className={`fixed inset-0 z-50 bg-black/60 backdrop-blur-[3px] flex items-start justify-center pt-[10vh] px-4 no-print ${
        closing ? 'animate-backdrop-out' : 'animate-backdrop-in'
      }`}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className={`w-full max-w-2xl bg-surface border border-line-strong rounded-xl overflow-hidden shadow-2xl shadow-black/25 ${
          closing ? 'animate-modal-out' : 'animate-search-in'
        }`}
      >
        <div className="flex items-center gap-3 px-4 py-3.5 border-b border-line">
          <Search className="w-4 h-4 text-ink-muted shrink-0" />
          <input
            autoFocus
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar clientes, NIF, autos, partes contrarias, documentos o plazos..."
            className="flex-1 bg-transparent text-sm text-ink placeholder:text-ink-muted focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-ink-muted hover:text-ink transition-colors"
            aria-label="Cerrar búsqueda"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="max-h-[60vh] overflow-y-auto divide-y divide-line">
          {query.trim().length < 2 ? (
            <div className="px-5 py-8 text-center text-xs text-ink-muted">
              Escribe al menos 2 caracteres para buscar en todo el despacho (por ejemplo,{' '}
              <span className="font-mono text-ink-secondary">412/2026</span>,{' '}
              <span className="font-mono text-ink-secondary">Triana</span> o{' '}
              <span className="font-mono text-ink-secondary">LexNET</span>).
            </div>
          ) : loading ? (
            <div className="px-5 py-8 text-center text-xs text-ink-muted">Buscando...</div>
          ) : totalCount === 0 ? (
            <div className="px-5 py-8 text-center text-xs text-ink-muted">
              Sin coincidencias para «{query.trim()}».
            </div>
          ) : (
            <>
              {results.clients.length > 0 && (
                <div className="p-3">
                  <p className="px-2 pb-1.5 text-[11px] font-medium text-ink-muted flex items-center gap-1.5">
                    <Users className="w-3.5 h-3.5" /> Clientes
                  </p>
                  {results.clients.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => {
                        onNavigateClient(c.id);
                        onClose();
                      }}
                      className="w-full text-left px-2.5 py-2 rounded-lg hover:bg-surface-hover transition-colors flex items-center justify-between gap-4"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-ink truncate">{c.name}</p>
                        <p className="text-xs text-ink-muted truncate">
                          {c.tax_id || 'Sin NIF'} · {c.email || c.phone || c.city}
                        </p>
                      </div>
                      <span className="text-xs text-accent shrink-0">Ver ficha</span>
                    </button>
                  ))}
                </div>
              )}

              {results.matters.length > 0 && (
                <div className="p-3">
                  <p className="px-2 pb-1.5 text-[11px] font-medium text-ink-muted flex items-center gap-1.5">
                    <Briefcase className="w-3.5 h-3.5" /> Expedientes
                  </p>
                  {results.matters.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => {
                        onNavigateMatter(m.id);
                        onClose();
                      }}
                      className="w-full text-left px-2.5 py-2 rounded-lg hover:bg-surface-hover transition-colors flex items-center justify-between gap-4"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-ink truncate">
                          <span className="font-mono text-xs text-ink-muted mr-2">{m.code}</span>
                          {m.title}
                        </p>
                        <p className="text-xs text-ink-muted truncate">
                          {m.client_name} · {m.docket_number || m.jurisdiction}
                          {m.opposing_party ? ` · Contra ${m.opposing_party}` : ''}
                        </p>
                      </div>
                      <span className="text-xs text-ink-secondary shrink-0">{m.status}</span>
                    </button>
                  ))}
                </div>
              )}

              {results.documents.length > 0 && (
                <div className="p-3">
                  <p className="px-2 pb-1.5 text-[11px] font-medium text-ink-muted flex items-center gap-1.5">
                    <FileText className="w-3.5 h-3.5" /> Documentos
                  </p>
                  {results.documents.map((d) => (
                    <button
                      key={d.id}
                      type="button"
                      onClick={() => {
                        if (d.matter_id) onNavigateMatter(d.matter_id);
                        else onNavigateDocuments();
                        onClose();
                      }}
                      className="w-full text-left px-2.5 py-2 rounded-lg hover:bg-surface-hover transition-colors flex items-center justify-between gap-4"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-ink truncate">{d.original_name}</p>
                        <p className="text-xs text-ink-muted truncate">
                          {d.category} · {d.matter_code || d.client_name || 'Archivo general'}
                        </p>
                      </div>
                      <span className="text-xs text-accent shrink-0">Abrir</span>
                    </button>
                  ))}
                </div>
              )}

              {results.tasks.length > 0 && (
                <div className="p-3">
                  <p className="px-2 pb-1.5 text-[11px] font-medium text-ink-muted flex items-center gap-1.5">
                    <CalendarClock className="w-3.5 h-3.5" /> Agenda y plazos
                  </p>
                  {results.tasks.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => {
                        onNavigateAgenda();
                        onClose();
                      }}
                      className="w-full text-left px-2.5 py-2 rounded-lg hover:bg-surface-hover transition-colors flex items-center justify-between gap-4"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-ink truncate">{t.title}</p>
                        <p className="text-xs text-ink-muted truncate">
                          {t.task_type} · {t.matter_code || 'General'}
                        </p>
                      </div>
                      <span className="font-mono text-xs text-ink-secondary tabular-nums shrink-0">
                        {formatDate(t.due_date)}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
