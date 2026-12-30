import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  PhoneCall,
  PhoneIncoming,
  PhoneOutgoing,
  Mail,
  Play,
  Sparkles,
  Trash2,
  Upload,
  FileAudio,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Loader2,
  Clock,
  Send,
  X,
  Edit3,
  Check,
} from 'lucide-react';
import { apiRequest, fetchCommunicationAudioBlobUrl } from '../lib/api';
import { formatDateTime, formatFileSize } from '../lib/format';
import { Select } from './Select';
import { SlidingSegmented } from './SlidingControls';
import { triggerMailtoComposer } from './FloatingCallDialer';
import type {
  Client,
  Communication,
  CommunicationChannel,
  CommunicationDirection,
  NotifyFn,
} from '../types';

export interface QuickCallPayload {
  clientId: number;
  clientName: string;
  phone: string;
  matterId?: number | null;
  matterCode?: string | null;
}

interface CommunicationsWorkspaceProps {
  preselectedClientId?: number | null;
  preselectedClient?: Client | null;
  compact?: boolean;
  commsVersion?: number;
  openEmailSignal?: number;
  onEmailSignalHandled?: () => void;
  onStartCall: (target: QuickCallPayload) => void;
  onNotify: NotifyFn;
  onDataChanged: () => void;
  onOpenClient?: (clientId: number) => void;
  onOpenMatter?: (matterId: number) => void;
}

interface CommStats {
  total: number;
  calls: number;
  emails: number;
  recorded: number;
}

const CALL_OUTCOMES = [
  { value: 'Conectada', label: 'Conectada' },
  { value: 'No contesta', label: 'No contesta' },
  { value: 'Buzón de voz', label: 'Buzón de voz' },
  { value: 'Seguimiento', label: 'Seguimiento' },
] as const;

function formatDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds || 0));
  const mins = Math.floor(s / 60);
  const rem = s % 60;
  return `${String(mins).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
}

export function CommunicationsWorkspace({
  preselectedClientId = null,
  preselectedClient = null,
  compact = false,
  commsVersion = 0,
  openEmailSignal = 0,
  onEmailSignalHandled,
  onStartCall,
  onNotify,
  onDataChanged,
  onOpenClient,
  onOpenMatter,
}: CommunicationsWorkspaceProps) {
  const [items, setItems] = useState<Communication[]>([]);
  const [stats, setStats] = useState<CommStats>({ total: 0, calls: 0, emails: 0, recorded: 0 });
  const [loading, setLoading] = useState(true);

  const [clients, setClients] = useState<Client[]>([]);
  const [search, setSearch] = useState('');
  const [channelFilter, setChannelFilter] = useState<'' | CommunicationChannel>('');
  const [clientFilter, setClientFilter] = useState<string>(
    preselectedClientId ? String(preselectedClientId) : '',
  );

  // Inline quick-call picker (only shown on global page if no client is filtered)
  const [showQuickDialPicker, setShowQuickDialPicker] = useState(false);

  // Inline quick email composer (replaces heavy modal overlay)
  const [emailComposerOpen, setEmailComposerOpen] = useState(false);
  const [emailClientId, setEmailClientId] = useState<string>('');
  const [emailAddress, setEmailAddress] = useState('');
  const [emailDirection, setEmailDirection] = useState<CommunicationDirection>('outbound');
  const [emailSubject, setEmailSubject] = useState('');
  const [emailBody, setEmailBody] = useState('');
  const [sendingEmail, setSendingEmail] = useState(false);

  // Quick 1-click audio file upload
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [uploadingAudio, setUploadingAudio] = useState(false);

  // Audio playback Blob URL cache per communication ID
  const [audioUrls, setAudioUrls] = useState<Record<number, string>>({});
  const audioUrlsRef = useRef<Record<number, string>>({});
  const [loadingAudioId, setLoadingAudioId] = useState<number | null>(null);

  // AI, transcript expansion & inline edit state
  const [expandedTranscripts, setExpandedTranscripts] = useState<Record<number, boolean>>({});
  const [transcribingId, setTranscribingId] = useState<number | null>(null);
  const [summarizingId, setSummarizingId] = useState<number | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editSubject, setEditSubject] = useState('');
  const [editBody, setEditBody] = useState('');
  const [editOutcome, setEditOutcome] = useState('Conectada');
  const [savingEdit, setSavingEdit] = useState(false);

  useEffect(() => {
    audioUrlsRef.current = audioUrls;
  }, [audioUrls]);

  useEffect(() => {
    return () => {
      Object.values(audioUrlsRef.current).forEach((url) => URL.revokeObjectURL(url));
    };
  }, []);

  useEffect(() => {
    if (preselectedClientId) {
      setClientFilter(String(preselectedClientId));
    }
  }, [preselectedClientId]);

  const loadDirectory = useCallback(async () => {
    try {
      const cRes = await apiRequest<{ clients: Client[] }>('/api/clients');
      setClients(cRes.clients);
    } catch {
      // non-fatal
    }
  }, []);

  const loadCommunications = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const qs = new URLSearchParams();
        const scopedClientId = preselectedClientId ? String(preselectedClientId) : clientFilter;
        if (scopedClientId) qs.set('client_id', scopedClientId);
        if (channelFilter) qs.set('channel', channelFilter);
        if (search.trim()) qs.set('q', search.trim());
        const res = await apiRequest<{ communications: Communication[]; stats: CommStats }>(
          `/api/communications?${qs.toString()}`,
        );
        setItems(res.communications);
        setStats(res.stats);
      } catch (err: any) {
        onNotify('danger', 'No se pudieron cargar las comunicaciones', err?.message);
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [preselectedClientId, clientFilter, channelFilter, search, onNotify],
  );

  useEffect(() => {
    loadDirectory();
  }, [loadDirectory]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      loadCommunications(false);
    }, 150);
    return () => window.clearTimeout(t);
  }, [loadCommunications]);

  // Live refresh when FloatingCallDialer saves or finishes AI transcription
  useEffect(() => {
    if (commsVersion > 0) {
      loadCommunications(true);
    }
  }, [commsVersion, loadCommunications]);

  const openInlineEmail = useCallback(() => {
    const targetId = preselectedClientId
      ? String(preselectedClientId)
      : clientFilter || (clients[0] ? String(clients[0].id) : '');
    const clientObj =
      (preselectedClient && String(preselectedClient.id) === targetId
        ? preselectedClient
        : clients.find((c) => String(c.id) === targetId)) || null;
    setEmailClientId(targetId);
    setEmailAddress(clientObj?.email || '');
    setEmailDirection('outbound');
    setEmailSubject('');
    setEmailBody('');
    setShowQuickDialPicker(false);
    setEmailComposerOpen(true);
  }, [preselectedClientId, preselectedClient, clientFilter, clients]);

  // Handle external Email button click from ClientsView header
  useEffect(() => {
    if (openEmailSignal > 0) {
      openInlineEmail();
      onEmailSignalHandled?.();
    }
  }, [openEmailSignal, openInlineEmail, onEmailSignalHandled]);

  const resolveActiveClient = useCallback((): Client | null => {
    if (preselectedClient) return preselectedClient;
    const idStr = preselectedClientId ? String(preselectedClientId) : clientFilter;
    if (!idStr) return null;
    return clients.find((c) => String(c.id) === idStr) || null;
  }, [preselectedClient, preselectedClientId, clientFilter, clients]);

  const handleOneClickCall = () => {
    const active = resolveActiveClient();
    if (active) {
      setShowQuickDialPicker(false);
      onStartCall({
        clientId: active.id,
        clientName: active.name,
        phone: active.phone || '',
      });
      return;
    }
    setEmailComposerOpen(false);
    setShowQuickDialPicker((prev) => !prev);
  };

  const handleQuickUploadAudio = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const active = resolveActiveClient();
    if (!active) {
      onNotify('warn', 'Selecciona primero un cliente para vincular el audio');
      return;
    }

    setUploadingAudio(true);
    try {
      const fd = new FormData();
      fd.append('client_id', String(active.id));
      fd.append('direction', 'outbound');
      fd.append('subject', `Llamada grabada (${active.name})`);
      fd.append('phone_or_email', active.phone || '');
      fd.append('outcome', 'Conectada');
      fd.append('audio', file, file.name);

      const res = await apiRequest<{ communication: Communication }>(
        '/api/communications/call-recording',
        { method: 'POST', body: fd },
      );
      const created = res.communication;
      setItems((prev) => [created, ...prev]);
      onDataChanged();

      onNotify('info', 'Audio subido · Transcribiendo con IA...', active.name);

      // Auto-transcribe immediately in background
      apiRequest<{ communication: Communication }>(
        `/api/communications/${created.id}/transcribe`,
        { method: 'POST' },
      )
        .then((tRes) => {
          setItems((prev) => prev.map((it) => (it.id === created.id ? tRes.communication : it)));
          setExpandedTranscripts((prev) => ({ ...prev, [created.id]: true }));
          onNotify('ok', 'Transcripción y resumen listos', active.name);
          loadCommunications(true);
          onDataChanged();
        })
        .catch((tErr: any) => {
          onNotify('warn', 'Audio guardado sin transcripción', tErr?.message);
        });
    } catch (err: any) {
      onNotify('danger', 'No se pudo subir el audio', err?.message);
    } finally {
      setUploadingAudio(false);
    }
  };

  const handleSaveEmail = async (openPcMail: boolean) => {
    const cid = preselectedClientId || Number(emailClientId);
    if (!cid) {
      onNotify('warn', 'Elige un cliente para el correo');
      return;
    }
    if (!emailSubject.trim() && !emailBody.trim()) {
      onNotify('warn', 'Escribe al menos el asunto o el mensaje');
      return;
    }

    if (openPcMail && emailAddress.trim()) {
      triggerMailtoComposer(emailAddress, emailSubject, emailBody);
    }

    setSendingEmail(true);
    try {
      const res = await apiRequest<{ communication: Communication }>('/api/communications', {
        method: 'POST',
        body: JSON.stringify({
          client_id: cid,
          channel: 'email',
          direction: emailDirection,
          subject: emailSubject.trim() || 'Correo registrado',
          body: emailBody.trim(),
          phone_or_email: emailAddress.trim(),
          outcome: emailDirection === 'inbound' ? 'Recibido' : 'Enviado',
        }),
      });
      setItems((prev) => [res.communication, ...prev]);
      setEmailComposerOpen(false);
      setEmailSubject('');
      setEmailBody('');
      onNotify('ok', 'Correo registrado', res.communication.subject);
      loadCommunications(true);
      onDataChanged();
    } catch (err: any) {
      onNotify('danger', 'No se pudo registrar el correo', err?.message);
    } finally {
      setSendingEmail(false);
    }
  };

  const handleLoadAudio = async (commId: number) => {
    if (audioUrls[commId]) return;
    setLoadingAudioId(commId);
    try {
      const { url } = await fetchCommunicationAudioBlobUrl(commId);
      setAudioUrls((prev) => ({ ...prev, [commId]: url }));
    } catch (err: any) {
      onNotify('danger', 'No se pudo reproducir el audio', err?.message);
    } finally {
      setLoadingAudioId(null);
    }
  };

  const handleTranscribe = async (comm: Communication) => {
    setTranscribingId(comm.id);
    try {
      const res = await apiRequest<{ communication: Communication }>(
        `/api/communications/${comm.id}/transcribe`,
        { method: 'POST' },
      );
      setItems((prev) => prev.map((it) => (it.id === comm.id ? res.communication : it)));
      setExpandedTranscripts((prev) => ({ ...prev, [comm.id]: true }));
      onNotify('ok', 'Transcripción y resumen listos', comm.subject);
      loadCommunications(true);
      onDataChanged();
    } catch (err: any) {
      onNotify('danger', 'Error al transcribir la llamada', err?.message);
    } finally {
      setTranscribingId(null);
    }
  };

  const handleSummarize = async (comm: Communication) => {
    setSummarizingId(comm.id);
    try {
      const res = await apiRequest<{ communication: Communication }>(
        `/api/communications/${comm.id}/summarize`,
        { method: 'POST' },
      );
      setItems((prev) => prev.map((it) => (it.id === comm.id ? res.communication : it)));
      onNotify('ok', 'Resumen IA actualizado', comm.subject);
      onDataChanged();
    } catch (err: any) {
      onNotify('danger', 'No se pudo resumir la llamada', err?.message);
    } finally {
      setSummarizingId(null);
    }
  };

  const startInlineEdit = (comm: Communication) => {
    setEditingId(comm.id);
    setEditSubject(comm.subject);
    setEditBody(comm.body);
    setEditOutcome(comm.outcome || 'Conectada');
  };

  const handleSaveInlineEdit = async (comm: Communication) => {
    setSavingEdit(true);
    try {
      const res = await apiRequest<{ communication: Communication }>(
        `/api/communications/${comm.id}`,
        {
          method: 'PUT',
          body: JSON.stringify({
            subject: editSubject.trim() || comm.subject,
            body: editBody.trim(),
            outcome: editOutcome,
          }),
        },
      );
      setItems((prev) => prev.map((it) => (it.id === comm.id ? res.communication : it)));
      setEditingId(null);
      onNotify('ok', 'Cambios guardados', res.communication.subject);
    } catch (err: any) {
      onNotify('danger', 'No se pudo actualizar', err?.message);
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDelete = async (comm: Communication) => {
    try {
      await apiRequest(`/api/communications/${comm.id}`, { method: 'DELETE' });
      if (audioUrls[comm.id]) {
        URL.revokeObjectURL(audioUrls[comm.id]);
        setAudioUrls((prev) => {
          const next = { ...prev };
          delete next[comm.id];
          return next;
        });
      }
      setConfirmDeleteId(null);
      setItems((prev) => prev.filter((it) => it.id !== comm.id));
      onNotify('ok', 'Registro eliminado', comm.subject);
      loadCommunications(true);
      onDataChanged();
    } catch (err: any) {
      onNotify('danger', 'No se pudo eliminar', err?.message);
    }
  };

  const clientOptions = useMemo(
    () => [
      { value: '', label: 'Todos los clientes' },
      ...clients.map((c) => ({ value: String(c.id), label: c.name })),
    ],
    [clients],
  );

  const pickerClientOptions = useMemo(
    () => clients.map((c) => ({ value: String(c.id), label: c.name })),
    [clients],
  );

  const canUploadDirectly = Boolean(resolveActiveClient());

  return (
    <div className="space-y-5">
      {/* Hidden 1-click audio file uploader */}
      <input
        ref={fileInputRef}
        type="file"
        accept="audio/*,.webm,.wav,.mp3,.m4a,.ogg,.mp4"
        onChange={handleQuickUploadAudio}
        className="hidden"
      />

      {/* Header */}
      {!compact ? (
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-line pb-5">
          <div>
            <h1 className="font-display text-2xl sm:text-3xl font-semibold text-ink">
              Comunicaciones
            </h1>
            <p className="text-xs text-ink-muted mt-1">
              Llama con un clic desde el PC: la llamada se graba, se guarda y se transcribe al colgar.
            </p>
            <p className="text-xs text-ink-secondary mt-3 font-mono tabular-nums">
              {stats.total} registros · {stats.calls} llamadas · {stats.emails} correos ·{' '}
              {stats.recorded} grabadas o transcritas
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {canUploadDirectly && (
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={uploadingAudio}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-line bg-surface text-xs font-medium text-ink-secondary hover:text-ink hover:bg-surface-hover transition-colors whitespace-nowrap disabled:opacity-60"
                title="Subir una grabación existente y transcribirla"
              >
                {uploadingAudio ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Upload className="w-3.5 h-3.5" />
                )}
                Subir audio
              </button>
            )}
            <button
              type="button"
              onClick={() => (emailComposerOpen ? setEmailComposerOpen(false) : openInlineEmail())}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap ${
                emailComposerOpen
                  ? 'border-accent text-accent bg-accent/10'
                  : 'border-line bg-surface text-ink hover:bg-surface-hover'
              }`}
            >
              <Mail className="w-3.5 h-3.5" /> Email
            </button>
            <button
              type="button"
              onClick={handleOneClickCall}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-accent text-accent-ink text-xs font-semibold hover:bg-accent-hover transition-colors whitespace-nowrap"
            >
              <PhoneCall className="w-3.5 h-3.5" /> Llamar
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <p className="text-xs text-ink-secondary font-mono tabular-nums">
            {stats.total} registros · {stats.calls} llamadas · {stats.emails} correos ·{' '}
            {stats.recorded} grabadas o transcritas
          </p>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={uploadingAudio}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-line bg-surface text-xs font-medium text-ink-secondary hover:text-ink hover:bg-surface-hover transition-colors whitespace-nowrap disabled:opacity-60"
              title="Subir una grabación de llamada y transcribirla"
            >
              {uploadingAudio ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Upload className="w-3.5 h-3.5" />
              )}
              Audio
            </button>
            <button
              type="button"
              onClick={() => (emailComposerOpen ? setEmailComposerOpen(false) : openInlineEmail())}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap ${
                emailComposerOpen
                  ? 'border-accent text-accent bg-accent/10'
                  : 'border-line bg-surface text-ink hover:bg-surface-hover'
              }`}
            >
              <Mail className="w-3.5 h-3.5" /> Email
            </button>
            <button
              type="button"
              onClick={handleOneClickCall}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-accent text-accent-ink text-xs font-semibold hover:bg-accent-hover transition-colors whitespace-nowrap"
            >
              <PhoneCall className="w-3.5 h-3.5" /> Llamar
            </button>
          </div>
        </div>
      )}

      {/* 1-Click Quick Dial Strip (global view when no client is filtered) */}
      {showQuickDialPicker && (
        <div className="animate-view-in bg-surface border border-accent/35 rounded-xl p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-semibold text-ink">Pulsa un cliente para llamar al instante</p>
            <button
              type="button"
              onClick={() => setShowQuickDialPicker(false)}
              className="p-1 text-ink-muted hover:text-ink"
              aria-label="Cerrar selector"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {clients.map((c) => (
              <button
                key={c.id}
                type="button"
                onClick={() => {
                  setShowQuickDialPicker(false);
                  onStartCall({
                    clientId: c.id,
                    clientName: c.name,
                    phone: c.phone || '',
                  });
                }}
                className="flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-lg bg-canvas border border-line hover:border-accent/60 hover:bg-surface-hover transition-colors text-left"
              >
                <div className="min-w-0">
                  <p className="text-xs font-medium text-ink truncate">{c.name}</p>
                  <p className="text-[11px] font-mono text-ink-muted truncate">
                    {c.phone || 'Sin teléfono'}
                  </p>
                </div>
                <PhoneCall className="w-3.5 h-3.5 text-accent shrink-0" />
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Inline Quick Email Composer (NO blocking modal) */}
      {emailComposerOpen && (
        <div className="animate-view-in bg-surface border border-line-strong rounded-xl p-4 space-y-3">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <span className="text-xs font-semibold text-ink flex items-center gap-1.5">
                <Mail className="w-3.5 h-3.5 text-accent" />
                Correo rápido
              </span>
              <SlidingSegmented
                options={[
                  { id: 'outbound', label: 'Enviado' },
                  { id: 'inbound', label: 'Recibido' },
                ]}
                value={emailDirection}
                onChange={setEmailDirection}
              />
            </div>
            <button
              type="button"
              onClick={() => setEmailComposerOpen(false)}
              className="p-1 text-ink-muted hover:text-ink"
              aria-label="Cerrar correo rápido"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid sm:grid-cols-2 gap-2.5">
            {!preselectedClientId && (
              <Select
                value={emailClientId}
                onChange={(val) => {
                  setEmailClientId(val);
                  const c = clients.find((cl) => String(cl.id) === val);
                  setEmailAddress(c?.email || '');
                }}
                options={pickerClientOptions}
                size="sm"
                ariaLabel="Cliente"
              />
            )}
            <input
              type="email"
              value={emailAddress}
              onChange={(e) => setEmailAddress(e.target.value)}
              placeholder="Para: cliente@empresa.es"
              className={`px-3 py-1.5 text-xs font-mono rounded-lg bg-canvas border border-line text-ink placeholder:text-ink-muted focus:outline-none focus:border-accent ${
                preselectedClientId ? 'sm:col-span-2' : ''
              }`}
            />
          </div>

          <input
            type="text"
            value={emailSubject}
            onChange={(e) => setEmailSubject(e.target.value)}
            placeholder="Asunto del correo..."
            className="w-full px-3 py-2 text-xs sm:text-sm rounded-lg bg-canvas border border-line text-ink placeholder:text-ink-muted focus:outline-none focus:border-accent"
          />

          <textarea
            rows={3}
            value={emailBody}
            onChange={(e) => setEmailBody(e.target.value)}
            placeholder="Mensaje o resumen breve del correo..."
            className="w-full px-3 py-2 text-xs sm:text-sm rounded-lg bg-canvas border border-line text-ink placeholder:text-ink-muted focus:outline-none focus:border-accent"
          />

          <div className="flex flex-wrap items-center justify-end gap-2">
            {emailAddress.trim() && emailDirection === 'outbound' && (
              <button
                type="button"
                disabled={sendingEmail}
                onClick={() => handleSaveEmail(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-line text-xs font-medium text-ink hover:bg-surface-hover transition-colors disabled:opacity-60"
              >
                <ExternalLink className="w-3.5 h-3.5 text-accent" />
                Abrir en correo y guardar
              </button>
            )}
            <button
              type="button"
              disabled={sendingEmail}
              onClick={() => handleSaveEmail(false)}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-accent text-accent-ink text-xs font-semibold hover:bg-accent-hover transition-colors disabled:opacity-60"
            >
              {sendingEmail ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Send className="w-3.5 h-3.5" />
              )}
              Guardar en historial
            </button>
          </div>
        </div>
      )}

      {/* Filter bar */}
      <div className="flex flex-col md:flex-row md:items-center gap-3">
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Buscar por asunto, notas, transcripción o teléfono..."
          className="w-full md:flex-1 md:max-w-md px-3.5 py-2 text-sm rounded-lg bg-surface border border-line text-ink placeholder:text-ink-muted focus:outline-none focus:border-accent"
        />

        <SlidingSegmented
          options={[
            { id: '', label: 'Todas' },
            { id: 'call', label: 'Llamadas' },
            { id: 'email', label: 'Emails' },
          ]}
          value={channelFilter}
          onChange={setChannelFilter}
        />

        {!compact && (
          <Select
            value={clientFilter}
            onChange={setClientFilter}
            options={clientOptions}
            surface="surface"
            className="w-full md:w-56"
            ariaLabel="Filtrar por cliente"
          />
        )}
      </div>

      {/* Timeline */}
      {loading ? (
        <div className="bg-surface border border-line rounded-xl p-10 text-center text-xs text-ink-muted">
          Cargando historial de comunicaciones...
        </div>
      ) : items.length === 0 ? (
        <div className="bg-surface border border-line rounded-xl p-10 text-center space-y-2">
          <p className="text-sm font-medium text-ink">No hay comunicaciones registradas</p>
          <p className="text-xs text-ink-muted max-w-md mx-auto">
            Pulsa Llamar para iniciar una llamada desde el PC con grabación automática o registra un correo rápido en línea.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {items.map((comm, idx) => {
            const isCall = comm.channel === 'call';
            const isLast = idx === items.length - 1;
            const audioUrl = audioUrls[comm.id];
            const transcriptOpen = Boolean(expandedTranscripts[comm.id]);
            const isTranscribing = transcribingId === comm.id;
            const isSummarizing = summarizingId === comm.id;
            const isEditing = editingId === comm.id;

            const Icon = isCall
              ? comm.direction === 'inbound'
                ? PhoneIncoming
                : PhoneOutgoing
              : Mail;

            const channelLabel = isCall
              ? comm.direction === 'inbound'
                ? 'Llamada entrante'
                : 'Llamada saliente'
              : comm.direction === 'inbound'
                ? 'Correo recibido'
                : 'Correo enviado';

            return (
              <div key={comm.id} className="relative flex gap-3.5 sm:gap-4">
                <div className="flex flex-col items-center shrink-0 pt-1">
                  <div
                    className={`w-8 h-8 rounded-full border flex items-center justify-center ${
                      isCall
                        ? 'bg-accent/10 border-accent/35 text-accent'
                        : 'bg-surface-elevated border-line-strong text-ink-secondary'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5" />
                  </div>
                  {!isLast && <div className="w-px flex-1 bg-line mt-2 min-h-[20px]" />}
                </div>

                <article className="flex-1 min-w-0 bg-surface border border-line rounded-xl p-4 sm:p-5 space-y-3 hover:border-line-strong transition-colors">
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-[11px] text-ink-muted flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                        <span className="font-medium text-ink-secondary">{channelLabel}</span>
                        {comm.outcome && (
                          <>
                            <span>·</span>
                            <span>{comm.outcome}</span>
                          </>
                        )}
                        {isCall && comm.duration_seconds > 0 && (
                          <>
                            <span>·</span>
                            <span className="font-mono tabular-nums inline-flex items-center gap-1">
                              <Clock className="w-3 h-3" />
                              {formatDuration(comm.duration_seconds)}
                            </span>
                          </>
                        )}
                        {comm.phone_or_email && (
                          <>
                            <span>·</span>
                            {isCall ? (
                              <button
                                type="button"
                                onClick={() =>
                                  onStartCall({
                                    clientId: comm.client_id,
                                    clientName: comm.client_name || 'Cliente',
                                    phone: comm.phone_or_email,
                                    matterId: comm.matter_id,
                                    matterCode: comm.matter_code,
                                  })
                                }
                                className="font-mono hover:text-accent transition-colors"
                                title="Volver a llamar con 1 clic"
                              >
                                {comm.phone_or_email}
                              </button>
                            ) : (
                              <span className="font-mono">{comm.phone_or_email}</span>
                            )}
                          </>
                        )}
                      </p>
                      <h3 className="text-sm sm:text-[15px] font-semibold text-ink mt-1 leading-snug">
                        {comm.subject}
                      </h3>
                      <p className="text-xs text-ink-muted mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                        {!compact && comm.client_name && (
                          <button
                            type="button"
                            onClick={() => onOpenClient?.(comm.client_id)}
                            className="text-ink-secondary hover:text-accent transition-colors font-medium"
                          >
                            {comm.client_name}
                          </button>
                        )}
                        {!compact && comm.matter_code && <span>·</span>}
                        {comm.matter_id && comm.matter_code && (
                          <button
                            type="button"
                            onClick={() => onOpenMatter?.(comm.matter_id!)}
                            className="font-mono text-accent hover:underline"
                          >
                            {comm.matter_code}
                          </button>
                        )}
                        {(comm.client_name && !compact) || comm.matter_code ? <span>·</span> : null}
                        <span>{comm.author}</span>
                      </p>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className="font-mono text-[11px] text-ink-muted tabular-nums whitespace-nowrap mr-1">
                        {formatDateTime(comm.occurred_at)}
                      </span>
                      <button
                        type="button"
                        onClick={() => (isEditing ? setEditingId(null) : startInlineEdit(comm))}
                        className="p-1.5 rounded-lg text-ink-muted hover:text-ink hover:bg-surface-hover transition-colors"
                        title="Editar título o notas"
                        aria-label="Editar comunicación"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      {confirmDeleteId === comm.id ? (
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => handleDelete(comm)}
                            className="px-2 py-1 rounded text-[11px] font-medium text-status-danger bg-status-danger/10 hover:bg-status-danger/20 transition-colors"
                          >
                            Eliminar
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="px-1.5 py-1 rounded text-[11px] text-ink-muted hover:text-ink transition-colors"
                          >
                            No
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(comm.id)}
                          className="p-1.5 rounded-lg text-ink-muted hover:text-status-danger hover:bg-surface-hover transition-colors"
                          title="Eliminar registro"
                          aria-label="Eliminar comunicación"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Optional inline edit (no modal) */}
                  {isEditing ? (
                    <div className="rounded-lg bg-canvas border border-line p-3 space-y-2.5">
                      <div className="grid sm:grid-cols-3 gap-2">
                        <input
                          type="text"
                          value={editSubject}
                          onChange={(e) => setEditSubject(e.target.value)}
                          className="sm:col-span-2 px-2.5 py-1.5 text-xs rounded-lg bg-surface border border-line text-ink focus:outline-none focus:border-accent"
                        />
                        {isCall && (
                          <Select
                            value={editOutcome}
                            onChange={setEditOutcome}
                            options={CALL_OUTCOMES}
                            size="sm"
                            ariaLabel="Resultado"
                          />
                        )}
                      </div>
                      <textarea
                        rows={2}
                        value={editBody}
                        onChange={(e) => setEditBody(e.target.value)}
                        placeholder="Notas o contenido..."
                        className="w-full px-2.5 py-1.5 text-xs rounded-lg bg-surface border border-line text-ink focus:outline-none focus:border-accent"
                      />
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          className="px-2.5 py-1 rounded text-[11px] text-ink-muted hover:text-ink"
                        >
                          Cancelar
                        </button>
                        <button
                          type="button"
                          onClick={() => handleSaveInlineEdit(comm)}
                          disabled={savingEdit}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-accent text-accent-ink text-[11px] font-semibold hover:bg-accent-hover disabled:opacity-60"
                        >
                          <Check className="w-3 h-3" /> Guardar
                        </button>
                      </div>
                    </div>
                  ) : (
                    comm.body && (
                      <p className="text-xs sm:text-[13px] text-ink-secondary leading-relaxed whitespace-pre-line">
                        {comm.body}
                      </p>
                    )
                  )}

                  {/* Audio playback & AI transcription */}
                  {isCall && comm.has_audio && (
                    <div className="rounded-lg bg-canvas border border-line p-3 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 text-xs text-ink-secondary min-w-0">
                          <FileAudio className="w-3.5 h-3.5 text-accent shrink-0" />
                          <span className="font-medium text-ink">Grabación de llamada</span>
                          {comm.audio_size_bytes > 0 && (
                            <span className="font-mono text-[11px] text-ink-muted tabular-nums">
                              · {formatFileSize(comm.audio_size_bytes)}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          {!audioUrl && (
                            <button
                              type="button"
                              onClick={() => handleLoadAudio(comm.id)}
                              disabled={loadingAudioId === comm.id}
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-line text-[11px] font-medium text-ink hover:bg-surface-hover transition-colors disabled:opacity-60"
                            >
                              {loadingAudioId === comm.id ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : (
                                <Play className="w-3 h-3" />
                              )}
                              Reproducir
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleTranscribe(comm)}
                            disabled={isTranscribing}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-accent/40 text-[11px] font-medium text-accent hover:bg-accent/10 transition-colors disabled:opacity-60"
                          >
                            {isTranscribing ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <Sparkles className="w-3 h-3" />
                            )}
                            {isTranscribing
                              ? 'Transcribiendo...'
                              : comm.transcript
                                ? 'Re-transcribir IA'
                                : 'Transcribir IA'}
                          </button>
                        </div>
                      </div>
                      {audioUrl && (
                        <audio
                          controls
                          src={audioUrl}
                          className="w-full h-9 rounded-md"
                          preload="metadata"
                        />
                      )}
                    </div>
                  )}

                  {/* AI Summary */}
                  {comm.ai_summary && (
                    <div className="rounded-lg bg-accent/5 border border-accent/20 p-3.5 space-y-1">
                      <p className="text-[11px] font-semibold text-accent flex items-center gap-1.5">
                        <Sparkles className="w-3 h-3" /> Resumen IA
                      </p>
                      <p className="text-xs text-ink-secondary leading-relaxed whitespace-pre-line">
                        {comm.ai_summary}
                      </p>
                    </div>
                  )}

                  {/* Collapsible Transcript */}
                  {comm.transcript && (
                    <div className="pt-1 border-t border-line/70 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedTranscripts((prev) => ({
                              ...prev,
                              [comm.id]: !prev[comm.id],
                            }))
                          }
                          className="inline-flex items-center gap-1.5 text-xs font-medium text-ink-secondary hover:text-ink transition-colors"
                        >
                          {transcriptOpen ? (
                            <ChevronUp className="w-3.5 h-3.5" />
                          ) : (
                            <ChevronDown className="w-3.5 h-3.5" />
                          )}
                          {transcriptOpen ? 'Ocultar transcripción' : 'Ver transcripción completa'}
                        </button>

                        {!comm.ai_summary && (
                          <button
                            type="button"
                            onClick={() => handleSummarize(comm)}
                            disabled={isSummarizing}
                            className="inline-flex items-center gap-1.5 text-[11px] font-medium text-accent hover:underline disabled:opacity-60"
                          >
                            {isSummarizing ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <Sparkles className="w-3 h-3" />
                            )}
                            {isSummarizing ? 'Resumiendo...' : 'Resumir con IA'}
                          </button>
                        )}
                      </div>

                      {transcriptOpen && (
                        <div className="rounded-lg bg-canvas border border-line p-3.5 text-xs text-ink-secondary leading-relaxed whitespace-pre-line max-h-72 overflow-y-auto">
                          {comm.transcript}
                        </div>
                      )}
                    </div>
                  )}
                </article>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
