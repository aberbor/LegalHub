import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CalendarPlus,
  CheckCircle2,
  Eye,
  Inbox,
  Loader2,
  Scale,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { apiRequest, fetchDocumentBuffer } from '../lib/api';
import type { Client, Matter, NotifyFn } from '../types';
import { SlidingSegmented } from './SlidingControls';
import { Select } from './Select';
import { Modal } from './Modal';
import { PdfCanvasViewer } from './PdfCanvasViewer';

interface InboxRow {
  id: number;
  source: 'lexnet' | 'dehu' | 'sede';
  regime: 'procesal' | 'administrativo';
  external_ref: string;
  sender_org: string;
  subject: string;
  received_at: string;
  deadline_days: number | null;
  deadline_unit: 'habiles' | 'naturales' | 'meses';
  computed_due_date: string | null;
  document_id: number | null;
  document_name?: string | null;
  matter_id: number | null;
  matter_code?: string | null;
  matter_title?: string | null;
  client_id: number | null;
  client_name?: string | null;
  status: 'pendiente' | 'archivada' | 'descartada';
  notes: string;
  extracted?: {
    summary?: string;
    key_identifiers?: string[];
  } | null;
}

interface NotificationsInboxViewProps {
  clients: Client[];
  matters: Matter[];
  notify: NotifyFn;
  onTaskCreated: () => void;
  onDataChanged: () => void;
}

const SOURCE_LABELS: Record<'lexnet' | 'dehu' | 'sede', string> = {
  lexnet: 'LexNET (Judicial)',
  dehu: 'DEHú (Administración)',
  sede: 'Sede electrónica',
};

export function NotificationsInboxView({
  clients,
  matters,
  notify,
  onTaskCreated,
  onDataChanged,
}: NotificationsInboxViewProps) {
  const [sourceFilter, setSourceFilter] = useState<'todos' | 'lexnet' | 'dehu' | 'sede'>('todos');
  const [statusFilter, setStatusFilter] = useState<'pendiente' | 'archivada' | 'todos'>('pendiente');
  const [items, setItems] = useState<InboxRow[]>([]);
  const [counts, setCounts] = useState({ total: 0, pending: 0, lexnet: 0, admin: 0 });
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [uploadSource, setUploadSource] = useState<'lexnet' | 'dehu' | 'sede'>('lexnet');
  const [uploadDate, setUploadDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [analyzingId, setAnalyzingId] = useState<number | null>(null);
  const [archivingId, setArchivingId] = useState<number | null>(null);
  const [selected, setSelected] = useState<InboxRow | null>(null);
  const [previewDoc, setPreviewDoc] = useState<{ id: number; name: string } | null>(null);
  const [previewBuffer, setPreviewBuffer] = useState<ArrayBuffer | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!previewDoc) {
      setPreviewBuffer(null);
      return;
    }
    let cancelled = false;
    fetchDocumentBuffer(previewDoc.id)
      .then((res) => {
        if (!cancelled) setPreviewBuffer(res.buffer);
      })
      .catch((err: any) => {
        if (!cancelled) {
          notify('danger', 'No se pudo cargar el PDF', err?.message);
          setPreviewDoc(null);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [previewDoc, notify]);

  const loadInbox = useCallback(async () => {
    try {
      const qs = new URLSearchParams({ source: sourceFilter, status: statusFilter });
      const res = await apiRequest<{
        notifications: InboxRow[];
        counts: { total: number; pending: number; lexnet: number; admin: number };
      }>(`/api/inbox?${qs.toString()}`);
      setItems(res.notifications);
      setCounts(res.counts);
      if (selected) {
        const updated = res.notifications.find((n) => n.id === selected.id) || null;
        if (updated) setSelected(updated);
      }
    } catch (err: any) {
      notify('danger', 'No se pudo cargar el buzón', err?.message);
    } finally {
      setLoading(false);
    }
  }, [sourceFilter, statusFilter, notify, selected]);

  useEffect(() => {
    void loadInbox();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceFilter, statusFilter]);

  const handleUpload = async (file: File | undefined) => {
    if (!file) return;
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('source', uploadSource);
      fd.append('regime', uploadSource === 'lexnet' ? 'procesal' : 'administrativo');
      fd.append('received_at', uploadDate);
      const res = await apiRequest<{ notifications: InboxRow[] }>('/api/inbox/upload', {
        method: 'POST',
        body: fd,
      });
      notify(
        'ok',
        `${res.notifications.length} notificación(es) importada(s)`,
        `Añadidas al buzón ${uploadSource.toUpperCase()}.`,
      );
      setStatusFilter('pendiente');
      await loadInbox();
      if (res.notifications[0]) setSelected(res.notifications[0]);
      onDataChanged();
    } catch (err: any) {
      notify('danger', 'No se pudo importar el archivo', err?.message);
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const handleAnalyze = async (item: InboxRow) => {
    setAnalyzingId(item.id);
    try {
      const res = await apiRequest<{ notification: InboxRow }>(`/api/inbox/${item.id}/analyze`, {
        method: 'POST',
      });
      setSelected(res.notification);
      setItems((prev) => prev.map((n) => (n.id === item.id ? res.notification : n)));
      notify('ok', 'Notificación analizada con IA', 'Se han actualizado órgano, referencia y plazo.');
    } catch (err: any) {
      notify('danger', 'No se pudo analizar con IA', err?.message);
    } finally {
      setAnalyzingId(null);
    }
  };

  const handleUpdateSelected = async (patch: Partial<InboxRow>) => {
    if (!selected) return;
    try {
      const res = await apiRequest<{ notification: InboxRow }>(`/api/inbox/${selected.id}`, {
        method: 'PUT',
        body: JSON.stringify(patch),
      });
      setSelected(res.notification);
      setItems((prev) => prev.map((n) => (n.id === selected.id ? res.notification : n)));
    } catch (err: any) {
      notify('danger', 'No se pudo guardar el cambio', err?.message);
    }
  };

  const handleArchiveAndCreateDeadline = async (item: InboxRow) => {
    setArchivingId(item.id);
    try {
      const res = await apiRequest<{ notification: InboxRow; task: { title: string; due_date: string } }>(
        `/api/inbox/${item.id}/create-deadline`,
        {
          method: 'POST',
          body: JSON.stringify({
            regime: item.regime,
            deadline_days: item.deadline_days || 10,
            deadline_unit: item.deadline_unit || 'habiles',
            received_at: item.received_at,
            due_date: item.computed_due_date,
            matter_id: item.matter_id,
            client_id: item.client_id,
          }),
        },
      );
      setSelected(res.notification);
      await loadInbox();
      onTaskCreated();
      notify(
        'ok',
        'Archivada y plazo creado en agenda',
        `${res.task.title} · Vence el ${res.task.due_date}`,
        { section: 'agenda', label: 'Ver agenda' },
      );
    } catch (err: any) {
      notify('danger', 'No se pudo crear el plazo', err?.message);
    } finally {
      setArchivingId(null);
    }
  };

  const handleDelete = async (item: InboxRow) => {
    try {
      await apiRequest(`/api/inbox/${item.id}`, { method: 'DELETE' });
      if (selected?.id === item.id) setSelected(null);
      await loadInbox();
      notify('info', 'Notificación eliminada del buzón');
    } catch (err: any) {
      notify('danger', 'No se pudo eliminar', err?.message);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold text-ink font-display">Buzón LexNET y DEHú</h1>
          <p className="text-sm text-ink-muted mt-1">
            Importa paquetes ZIP o PDF judiciales y administrativos. Diferencia automáticamente
            plazos procesales (agosto inhábil) y administrativos (Ley 39/2015, agosto hábil).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 w-full sm:w-auto">
          <Select
            size="sm"
            value={uploadSource}
            onChange={(v) => setUploadSource(v as 'lexnet' | 'dehu' | 'sede')}
            options={[
              { value: 'lexnet', label: 'LexNET (Judicial)' },
              { value: 'dehu', label: 'DEHú (AEAT / Admin)' },
              { value: 'sede', label: 'Otra sede oficial' },
            ]}
            className="w-full sm:w-44"
          />
          <input
            type="date"
            value={uploadDate}
            onChange={(e) => setUploadDate(e.target.value)}
            className="rounded-md border border-line bg-canvas px-2.5 py-1.5 text-xs text-ink tabular-nums focus:outline-none focus:border-accent"
            aria-label="Fecha de recepción"
          />
          <input
            ref={fileRef}
            type="file"
            accept=".pdf,.zip"
            className="hidden"
            onChange={(e) => void handleUpload(e.target.files?.[0])}
          />
          <button
            type="button"
            disabled={uploading}
            onClick={() => fileRef.current?.click()}
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium bg-accent text-accent-ink hover:bg-accent-hover disabled:opacity-60 transition-colors"
          >
            {uploading ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Upload className="w-3.5 h-3.5" />
            )}
            Importar PDF / ZIP
          </button>
        </div>
      </div>

      {/* KPI hairline strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 border border-line bg-surface rounded-xl divide-y sm:divide-y-0 md:divide-x divide-line overflow-hidden">
        <div className="p-4">
          <div className="text-[11px] text-ink-muted uppercase tracking-wide">Pendientes</div>
          <div className="text-2xl font-semibold text-ink tabular-nums mt-1">{counts.pending}</div>
        </div>
        <div className="p-4">
          <div className="text-[11px] text-ink-muted uppercase tracking-wide">Total buzón</div>
          <div className="text-2xl font-semibold text-ink tabular-nums mt-1">{counts.total}</div>
        </div>
        <div className="p-4">
          <div className="text-[11px] text-ink-muted uppercase tracking-wide">LexNET judicial</div>
          <div className="text-2xl font-semibold text-ink tabular-nums mt-1">{counts.lexnet}</div>
        </div>
        <div className="p-4">
          <div className="text-[11px] text-ink-muted uppercase tracking-wide">DEHú / Admin</div>
          <div className="text-2xl font-semibold text-ink tabular-nums mt-1">{counts.admin}</div>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <SlidingSegmented
          options={[
            { id: 'todos', label: 'Todos los canales' },
            { id: 'lexnet', label: 'LexNET' },
            { id: 'dehu', label: 'DEHú' },
            { id: 'sede', label: 'Sedes' },
          ]}
          value={sourceFilter}
          onChange={setSourceFilter}
        />
        <SlidingSegmented
          options={[
            { id: 'pendiente', label: 'Pendientes' },
            { id: 'archivada', label: 'Archivadas' },
            { id: 'todos', label: 'Todas' },
          ]}
          value={statusFilter}
          onChange={setStatusFilter}
        />
      </div>

      <div className="grid lg:grid-cols-12 gap-5 items-start">
        {/* Notifications list */}
        <div className="lg:col-span-7 min-w-0 bg-surface border border-line rounded-xl overflow-hidden divide-y divide-line">
          {loading ? (
            <div className="p-8 text-center text-xs text-ink-muted">Cargando notificaciones…</div>
          ) : items.length === 0 ? (
            <div className="p-10 text-center">
              <Inbox className="w-7 h-7 text-accent mx-auto mb-2 opacity-80" />
              <div className="text-sm font-medium text-ink">No hay notificaciones en esta vista</div>
              <p className="text-xs text-ink-muted mt-1">
                Sube un PDF o un paquete ZIP descargado de LexNET o DEHú para procesarlo.
              </p>
            </div>
          ) : (
            items.map((item) => {
              const active = selected?.id === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSelected(item)}
                  className={`w-full text-left px-5 py-4 transition-colors ${
                    active ? 'bg-surface-elevated' : 'hover:bg-surface-hover'
                  }`}
                >
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2 sm:gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-ink-muted">
                        <span className="font-semibold text-accent uppercase tracking-wide">
                          {item.source}
                        </span>
                        <span>·</span>
                        <span>{item.regime === 'procesal' ? 'Procesal (LEC)' : 'Administrativo (Ley 39/2015)'}</span>
                        {item.external_ref && (
                          <>
                            <span>·</span>
                            <span className="font-mono">{item.external_ref}</span>
                          </>
                        )}
                      </div>
                      <div className="text-sm font-semibold text-ink mt-1 truncate">
                        {item.subject || 'Sin asunto'}
                      </div>
                      <div className="text-xs text-ink-muted mt-0.5 truncate">
                        {item.sender_org}
                      </div>
                    </div>
                    <div className="text-right shrink-0 tabular-nums">
                      <div className="text-[11px] text-ink-muted">Recibida {item.received_at}</div>
                      {item.computed_due_date && (
                        <div className="text-xs font-semibold text-ink mt-1">
                          Vence {item.computed_due_date}
                        </div>
                      )}
                      {item.status === 'archivada' && (
                        <div className="text-[11px] text-status-ok mt-0.5 inline-flex items-center gap-1">
                          <CheckCircle2 className="w-3 h-3" /> Archivada
                        </div>
                      )}
                    </div>
                  </div>
                </button>
              );
            })
          )}
        </div>

        {/* Detail / Action panel */}
        <div className="lg:col-span-5 min-w-0 bg-surface border border-line rounded-xl p-4 sm:p-5 space-y-4">
          {!selected ? (
            <div className="py-10 text-center">
              <Scale className="w-7 h-7 text-accent mx-auto mb-2 opacity-75" />
              <div className="text-sm font-medium text-ink">Selecciona una notificación</div>
              <p className="text-xs text-ink-muted mt-1">
                Revisa el cómputo de días hábiles, vincula el expediente y archívala creando el
                plazo en la agenda en un clic.
              </p>
            </div>
          ) : (
            <>
              <div className="flex items-start justify-between gap-2 pb-3 border-b border-line">
                <div className="min-w-0">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-accent">
                    {SOURCE_LABELS[selected.source]}
                  </div>
                  <h2 className="text-base font-semibold text-ink font-display mt-0.5">
                    {selected.subject}
                  </h2>
                  <p className="text-xs text-ink-muted mt-0.5">{selected.sender_org}</p>
                </div>
                <button
                  type="button"
                  onClick={() => void handleDelete(selected)}
                  className="p-1.5 rounded-lg text-ink-muted hover:text-status-danger hover:bg-surface-hover"
                  aria-label="Eliminar notificación"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={analyzingId === selected.id}
                  onClick={() => void handleAnalyze(selected)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-line-strong bg-canvas text-ink hover:border-accent transition-colors"
                >
                  {analyzingId === selected.id ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-accent" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5 text-accent" />
                  )}
                  Extraer datos con IA
                </button>
                {selected.document_id && (
                  <button
                    type="button"
                    onClick={() =>
                      setPreviewDoc({
                        id: selected.document_id!,
                        name: selected.document_name || 'notificacion.pdf',
                      })
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border border-line bg-canvas text-ink-secondary hover:text-ink transition-colors"
                  >
                    <Eye className="w-3.5 h-3.5 text-accent" />
                    Ver PDF
                  </button>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <label className="space-y-1">
                  <span className="text-ink-muted block">Régimen de cómputo</span>
                  <Select
                    size="sm"
                    value={selected.regime}
                    onChange={(v) =>
                      void handleUpdateSelected({
                        regime: v as 'procesal' | 'administrativo',
                      })
                    }
                    options={[
                      { value: 'procesal', label: 'Procesal (agosto inhábil)' },
                      { value: 'administrativo', label: 'Admin. (agosto hábil)' },
                    ]}
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-ink-muted block">Fecha notificación</span>
                  <input
                    type="date"
                    value={selected.received_at}
                    onChange={(e) => void handleUpdateSelected({ received_at: e.target.value })}
                    className="w-full rounded-md border border-line bg-canvas px-2.5 py-1.5 text-xs text-ink tabular-nums"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-ink-muted block">Plazo</span>
                  <input
                    type="number"
                    min={1}
                    max={365}
                    value={selected.deadline_days ?? ''}
                    placeholder="10"
                    onChange={(e) =>
                      void handleUpdateSelected({
                        deadline_days: e.target.value ? Number(e.target.value) : null,
                      })
                    }
                    className="w-full rounded-md border border-line bg-canvas px-2.5 py-1.5 text-xs text-ink tabular-nums"
                  />
                </label>

                <label className="space-y-1">
                  <span className="text-ink-muted block">Unidad</span>
                  <Select
                    size="sm"
                    value={selected.deadline_unit}
                    onChange={(v) =>
                      void handleUpdateSelected({
                        deadline_unit: v as 'habiles' | 'naturales' | 'meses',
                      })
                    }
                    options={[
                      { value: 'habiles', label: 'Días hábiles' },
                      { value: 'naturales', label: 'Días naturales' },
                      { value: 'meses', label: 'Meses' },
                    ]}
                  />
                </label>
              </div>

              <div className="rounded-lg border border-line bg-canvas p-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-[11px] text-ink-muted">Vencimiento calculado</div>
                  <div className="text-base font-semibold text-ink tabular-nums">
                    {selected.computed_due_date || 'Indica los días de plazo'}
                  </div>
                </div>
                <span className="text-[11px] text-ink-muted text-left sm:text-right">
                  {selected.regime === 'procesal'
                    ? 'Excluye sábados, domingos, festivos y agosto (LEC)'
                    : 'Excluye sábados, domingos y festivos (Ley 39/2015)'}
                </span>
              </div>

              <div className="grid grid-cols-1 gap-3 text-xs">
                <label className="space-y-1">
                  <span className="text-ink-muted block">Expediente vinculado</span>
                  <Select
                    size="sm"
                    value={selected.matter_id ? String(selected.matter_id) : ''}
                    onChange={(v) => {
                      const m = matters.find((mt) => String(mt.id) === v);
                      void handleUpdateSelected({
                        matter_id: v ? Number(v) : null,
                        client_id: m ? m.client_id : selected.client_id,
                      });
                    }}
                    placeholder="Sin vincular"
                    options={[
                      { value: '', label: 'Sin expediente vinculado' },
                      ...matters.map((m) => ({
                        value: String(m.id),
                        label: `${m.code} · ${m.title}`,
                      })),
                    ]}
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-ink-muted block">Cliente</span>
                  <Select
                    size="sm"
                    value={selected.client_id ? String(selected.client_id) : ''}
                    onChange={(v) =>
                      void handleUpdateSelected({ client_id: v ? Number(v) : null })
                    }
                    placeholder="Sin asignar"
                    options={[
                      { value: '', label: 'Sin cliente asignado' },
                      ...clients.map((c) => ({ value: String(c.id), label: c.name })),
                    ]}
                  />
                </label>
              </div>

              {selected.notes && (
                <div className="text-xs text-ink-secondary bg-canvas border border-line rounded-lg p-3 leading-relaxed">
                  {selected.notes}
                </div>
              )}

              <div className="pt-2 border-t border-line">
                {selected.status === 'archivada' ? (
                  <div className="inline-flex items-center gap-2 text-xs font-medium text-status-ok">
                    <CheckCircle2 className="w-4 h-4" />
                    Notificación archivada y plazo enviado a la agenda.
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={archivingId === selected.id}
                    onClick={() => void handleArchiveAndCreateDeadline(selected)}
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg text-sm font-medium bg-accent text-accent-ink hover:bg-accent-hover disabled:opacity-60 transition-colors"
                  >
                    {archivingId === selected.id ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <CalendarPlus className="w-4 h-4" />
                    )}
                    Archivar y crear plazo en agenda
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      </div>

      <Modal
        open={Boolean(previewDoc)}
        onClose={() => setPreviewDoc(null)}
        title={previewDoc?.name || 'Documento'}
        subtitle="Vista previa del PDF adjunto a la notificación"
        size="xl"
      >
        {previewDoc && (
          <PdfCanvasViewer data={previewBuffer} />
        )}
      </Modal>
    </div>
  );
}
