import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CalendarPlus,
  CheckCircle2,
  ExternalLink,
  FolderOpen,
  Globe,
  Loader2,
  MessageSquarePlus,
  Send,
  Sparkles,
  Trash2,
  UserCheck,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import type { Client, Matter, NotifyFn } from '../types';

interface ConversationRow {
  id: number;
  title: string;
  created_at: string;
  updated_at: string;
  message_count?: number;
}

interface AssistantRef {
  kind: 'client' | 'matter' | 'task' | 'web';
  id?: number;
  label: string;
  url?: string;
}

interface ProposedTaskAction {
  type: 'create_task';
  title: string;
  due_date: string;
  priority: 'baja' | 'media' | 'alta' | 'urgente';
  matter_id?: number | null;
  client_id?: number | null;
  task_type: string;
  notes: string;
  confirmed?: boolean;
}

interface AssistantMsg {
  id: number;
  conversation_id: number;
  role: 'user' | 'assistant';
  content: string;
  references: AssistantRef[];
  proposed_action: ProposedTaskAction | null;
  created_at: string;
}

interface AssistantViewProps {
  clients: Client[];
  matters: Matter[];
  notify: NotifyFn;
  onNavigateClient: (id: number) => void;
  onNavigateMatter: (id: number) => void;
  onTaskCreated: () => void;
}

const SUGGESTIONS = [
  '¿Qué plazos vencen en los próximos 14 días?',
  'Resume la facturación pendiente y vencida del despacho',
  '¿Qué hemos hablado recientemente con Taller Gráfico Guadalquivir?',
  'Crea un plazo de alegaciones para dentro de 10 días con prioridad alta',
];

export function AssistantView({
  notify,
  onNavigateClient,
  onNavigateMatter,
  onTaskCreated,
}: AssistantViewProps) {
  const [conversations, setConversations] = useState<ConversationRow[]>([]);
  const [activeId, setActiveId] = useState<number | null>(null);
  const [messages, setMessages] = useState<AssistantMsg[]>([]);
  const [input, setInput] = useState('');
  const [includeWeb, setIncludeWeb] = useState(true);
  const [sending, setSending] = useState(false);
  const [loadingList, setLoadingList] = useState(true);
  const [confirmingMsgId, setConfirmingMsgId] = useState<number | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  const loadConversations = useCallback(async () => {
    try {
      const res = await apiRequest<{ conversations: ConversationRow[] }>(
        '/api/assistant/conversations',
      );
      setConversations(res.conversations);
      if (res.conversations.length > 0 && activeId === null) {
        setActiveId(res.conversations[0].id);
      }
    } catch (err: any) {
      notify('danger', 'No se pudo cargar el historial del asistente', err?.message);
    } finally {
      setLoadingList(false);
    }
  }, [activeId, notify]);

  const loadMessages = useCallback(
    async (convId: number) => {
      try {
        const res = await apiRequest<{ messages: AssistantMsg[] }>(
          `/api/assistant/conversations/${convId}/messages`,
        );
        setMessages(res.messages);
      } catch (err: any) {
        notify('danger', 'No se pudieron cargar los mensajes', err?.message);
      }
    },
    [notify],
  );

  useEffect(() => {
    void loadConversations();
  }, [loadConversations]);

  useEffect(() => {
    if (activeId) {
      void loadMessages(activeId);
    } else {
      setMessages([]);
    }
  }, [activeId, loadMessages]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, sending]);

  const handleNewConversation = () => {
    setActiveId(null);
    setMessages([]);
    setInput('');
  };

  const handleDeleteConversation = async (id: number) => {
    try {
      await apiRequest(`/api/assistant/conversations/${id}`, { method: 'DELETE' });
      const next = conversations.filter((c) => c.id !== id);
      setConversations(next);
      if (activeId === id) {
        setActiveId(next[0]?.id ?? null);
        if (next.length === 0) setMessages([]);
      }
      notify('info', 'Conversación eliminada');
    } catch (err: any) {
      notify('danger', 'No se pudo eliminar', err?.message);
    }
  };

  const handleSend = async (customPrompt?: string) => {
    const text = (customPrompt ?? input).trim();
    if (!text || sending) return;

    const optimisticUser: AssistantMsg = {
      id: -Date.now(),
      conversation_id: activeId ?? 0,
      role: 'user',
      content: text,
      references: [],
      proposed_action: null,
      created_at: new Date().toISOString(),
    };
    setMessages((prev) => [...prev, optimisticUser]);
    if (!customPrompt) setInput('');
    setSending(true);

    try {
      const res = await apiRequest<{
        conversation_id: number;
        assistant_message: AssistantMsg;
      }>('/api/assistant/chat', {
        method: 'POST',
        body: JSON.stringify({
          conversation_id: activeId || undefined,
          message: text,
          include_official_sources: includeWeb,
        }),
      });
      setActiveId(res.conversation_id);
      setMessages((prev) => [...prev, res.assistant_message]);
      await loadConversations();
    } catch (err: any) {
      notify('danger', 'Error al consultar el asistente IA', err?.message);
      setMessages((prev) => prev.filter((m) => m.id !== optimisticUser.id));
    } finally {
      setSending(false);
    }
  };

  const handleConfirmAction = async (msg: AssistantMsg) => {
    if (!msg.proposed_action || msg.proposed_action.confirmed) return;
    setConfirmingMsgId(msg.id);
    try {
      await apiRequest('/api/assistant/confirm-action', {
        method: 'POST',
        body: JSON.stringify({
          action: msg.proposed_action,
          message_id: msg.id,
        }),
      });
      setMessages((prev) =>
        prev.map((m) =>
          m.id === msg.id && m.proposed_action
            ? { ...m, proposed_action: { ...m.proposed_action, confirmed: true } }
            : m,
        ),
      );
      onTaskCreated();
      notify('ok', 'Plazo añadido a la agenda', msg.proposed_action.title, {
        section: 'agenda',
        label: 'Ver agenda',
      });
    } catch (err: any) {
      notify('danger', 'No se pudo crear el plazo', err?.message);
    } finally {
      setConfirmingMsgId(null);
    }
  };

  return (
    <div className="lg:h-[calc(100vh-8rem)] min-h-[540px] flex flex-col lg:flex-row gap-4 lg:gap-5 min-w-0">
      {/* Left history rail */}
      <aside className="lg:w-72 shrink-0 max-h-56 lg:max-h-none flex flex-col bg-surface border border-line rounded-xl overflow-hidden">
        <div className="p-4 border-b border-line flex items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-ink font-display">Consultas</h2>
            <p className="text-[11px] text-ink-muted">Privadas de tu sesión</p>
          </div>
          <button
            type="button"
            onClick={handleNewConversation}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg bg-accent text-accent-ink hover:bg-accent-hover transition-colors"
          >
            <MessageSquarePlus className="w-3.5 h-3.5" />
            Nueva
          </button>
        </div>

        <div className="flex-1 overflow-y-auto divide-y divide-line">
          {loadingList ? (
            <div className="p-6 text-center text-xs text-ink-muted">Cargando historial…</div>
          ) : conversations.length === 0 ? (
            <div className="p-6 text-xs text-ink-muted leading-relaxed">
              Aún no tienes conversaciones guardadas. Pregunta sobre expedientes, plazos, clientes o
              facturación del despacho.
            </div>
          ) : (
            conversations.map((conv) => {
              const active = conv.id === activeId;
              return (
                <div
                  key={conv.id}
                  className={`group flex items-center gap-2 px-4 py-3 cursor-pointer transition-colors ${
                    active ? 'bg-surface-elevated' : 'hover:bg-surface-hover'
                  }`}
                  onClick={() => setActiveId(conv.id)}
                >
                  <div className="min-w-0 flex-1">
                    <div
                      className={`text-xs truncate ${
                        active ? 'font-semibold text-ink' : 'font-medium text-ink-secondary'
                      }`}
                    >
                      {conv.title}
                    </div>
                    <div className="text-[11px] text-ink-muted mt-0.5 tabular-nums">
                      {conv.updated_at.slice(0, 10)} · {conv.message_count ?? 0} msg
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      void handleDeleteConversation(conv.id);
                    }}
                    className="opacity-0 group-hover:opacity-100 p-1 rounded text-ink-muted hover:text-status-danger transition-opacity"
                    aria-label="Eliminar conversación"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })
          )}
        </div>
      </aside>

      {/* Main chat canvas */}
      <section className="flex-1 min-w-0 flex flex-col bg-surface border border-line rounded-xl overflow-hidden">
        <header className="px-4 sm:px-6 py-4 border-b border-line flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <Sparkles className="w-5 h-5 text-accent shrink-0" />
            <div className="min-w-0">
              <h1 className="text-base font-semibold text-ink font-display truncate">
                Asistente IA del despacho
              </h1>
              <p className="text-xs text-ink-muted truncate">
                Conectado a clientes, expedientes, agenda, llamadas y facturación en tiempo real.
              </p>
            </div>
          </div>

          <label className="inline-flex items-center gap-2 text-xs text-ink-secondary cursor-pointer select-none">
            <input
              type="checkbox"
              checked={includeWeb}
              onChange={(e) => setIncludeWeb(e.target.checked)}
              className="rounded border-line-strong text-accent focus:ring-accent"
            />
            <Globe className="w-3.5 h-3.5 text-accent" />
            Citar fuentes oficiales (BOE / AEAT)
          </label>
        </header>

        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5">
          {messages.length === 0 ? (
            <div className="max-w-2xl mx-auto py-8">
              <p className="text-sm font-medium text-ink font-display mb-1">
                Consulta datos del despacho o prepara un nuevo plazo
              </p>
              <p className="text-xs text-ink-muted mb-6">
                Las respuestas se basan únicamente en los registros reales guardados en LegalHub y,
                si activas la casilla superior, en normativa oficial consultable.
              </p>
              <div className="grid sm:grid-cols-2 gap-3">
                {SUGGESTIONS.map((s) => (
                  <button
                    key={s}
                    type="button"
                    onClick={() => void handleSend(s)}
                    className="text-left p-3.5 rounded-lg border border-line bg-canvas hover:border-accent hover:bg-surface-hover transition-colors text-xs text-ink-secondary leading-relaxed"
                  >
                    {s}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((msg) => (
              <div
                key={msg.id}
                className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
              >
                <div
                  className={`max-w-full sm:max-w-3xl break-words rounded-xl px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap ${
                    msg.role === 'user'
                      ? 'bg-surface-elevated border border-line-strong text-ink'
                      : 'bg-canvas border border-line text-ink-secondary'
                  }`}
                >
                  {msg.content}
                </div>

                {/* Clickable references to real entities or official URLs */}
                {msg.role === 'assistant' && msg.references && msg.references.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-2 max-w-3xl">
                    {msg.references.map((ref, idx) => {
                      if (ref.kind === 'web' && ref.url) {
                        return (
                          <a
                            key={`${ref.url}-${idx}`}
                            href={ref.url}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1.5 text-[11px] text-ink-secondary hover:text-accent border border-line rounded-md px-2 py-1 bg-surface transition-colors"
                          >
                            <ExternalLink className="w-3 h-3 text-accent shrink-0" />
                            <span className="truncate max-w-[220px]">{ref.label}</span>
                          </a>
                        );
                      }
                      if (ref.kind === 'client' && ref.id) {
                        return (
                          <button
                            key={`c-${ref.id}-${idx}`}
                            type="button"
                            onClick={() => onNavigateClient(ref.id!)}
                            className="inline-flex items-center gap-1.5 text-[11px] text-ink-secondary hover:text-accent border border-line rounded-md px-2 py-1 bg-surface transition-colors"
                          >
                            <UserCheck className="w-3 h-3 text-accent shrink-0" />
                            {ref.label}
                          </button>
                        );
                      }
                      if (ref.kind === 'matter' && ref.id) {
                        return (
                          <button
                            key={`m-${ref.id}-${idx}`}
                            type="button"
                            onClick={() => onNavigateMatter(ref.id!)}
                            className="inline-flex items-center gap-1.5 text-[11px] text-ink-secondary hover:text-accent border border-line rounded-md px-2 py-1 bg-surface transition-colors"
                          >
                            <FolderOpen className="w-3 h-3 text-accent shrink-0" />
                            {ref.label}
                          </button>
                        );
                      }
                      return null;
                    })}
                  </div>
                )}

                {/* 1-click confirmation card before writing a task */}
                {msg.role === 'assistant' && msg.proposed_action && (
                  <div className="mt-3 max-w-md w-full border border-line-strong bg-surface-elevated rounded-xl p-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-[11px] font-semibold uppercase tracking-wide text-accent">
                          Propuesta para agenda
                        </div>
                        <div className="text-sm font-semibold text-ink mt-1">
                          {msg.proposed_action.title}
                        </div>
                        <div className="text-xs text-ink-muted mt-1 tabular-nums">
                          Vencimiento: {msg.proposed_action.due_date} · Prioridad:{' '}
                          {msg.proposed_action.priority} · {msg.proposed_action.task_type}
                        </div>
                        {msg.proposed_action.notes && (
                          <p className="text-xs text-ink-secondary mt-2 leading-relaxed">
                            {msg.proposed_action.notes}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="mt-3 pt-3 border-t border-line flex items-center justify-end">
                      {msg.proposed_action.confirmed ? (
                        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-status-ok">
                          <CheckCircle2 className="w-4 h-4" />
                          Añadido a la agenda
                        </span>
                      ) : (
                        <button
                          type="button"
                          disabled={confirmingMsgId === msg.id}
                          onClick={() => void handleConfirmAction(msg)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-accent text-accent-ink hover:bg-accent-hover disabled:opacity-60 transition-colors"
                        >
                          {confirmingMsgId === msg.id ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <CalendarPlus className="w-3.5 h-3.5" />
                          )}
                          Confirmar y crear plazo
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            ))
          )}

          {sending && (
            <div className="flex items-center gap-2 text-xs text-ink-muted">
              <Loader2 className="w-4 h-4 animate-spin text-accent" />
              Consultando registros del despacho y redactando respuesta…
            </div>
          )}
          <div ref={bottomRef} />
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleSend();
          }}
          className="p-4 border-t border-line bg-surface flex items-end gap-3"
        >
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void handleSend();
              }
            }}
            rows={2}
            placeholder="Pregunta sobre expedientes, clientes, plazos, facturas o normativa española…"
            className="flex-1 resize-none rounded-lg border border-line bg-canvas px-3.5 py-2.5 text-sm text-ink placeholder:text-ink-muted focus:outline-none focus:border-accent"
          />
          <button
            type="submit"
            disabled={!input.trim() || sending}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg text-sm font-medium bg-accent text-accent-ink hover:bg-accent-hover disabled:opacity-50 transition-colors shrink-0"
          >
            <Send className="w-4 h-4" />
            Enviar
          </button>
        </form>
      </section>
    </div>
  );
}
