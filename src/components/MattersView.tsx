import React, { useEffect, useState } from 'react';
import {
  Plus,
  ArrowLeft,
  Edit3,
  Trash2,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Upload,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { formatCurrency, formatDate, formatDateTime, relativeDeadlineLabel } from '../lib/format';
import { Modal } from './Modal';
import { ImportModal } from './ImportModal';
import { DocumentsWorkspace } from './DocumentWorkspace';
import { SlidingTabs } from './SlidingControls';
import { Select } from './Select';
import type {
  AgendaTask,
  Client,
  ConflictMatch,
  Invoice,
  LegalDocument,
  Matter,
  MatterJurisdiction,
  MatterLog,
  MatterStatus,
  NotifyFn,
} from '../types';

const JURISDICTIONS: MatterJurisdiction[] = [
  'Civil',
  'Laboral',
  'Mercantil',
  'Administrativo',
  'Penal',
  'Digital',
];

const STATUSES: MatterStatus[] = [
  'Abierto',
  'En tramite',
  'Senalado',
  'Suspendido',
  'Cerrado',
];

interface MattersViewProps {
  selectedMatterId: number | null;
  onSelectMatter: (id: number | null) => void;
  onOpenClient: (clientId: number) => void;
  onNotify: NotifyFn;
  onDataChanged: () => void;
  openCreate: boolean;
  onCreateHandled: () => void;
  preselectedClientForNew: number | null;
}

const EMPTY_MATTER = {
  client_id: '',
  title: '',
  jurisdiction: 'Civil' as MatterJurisdiction,
  court: '',
  docket_number: '',
  opposing_party: '',
  opposing_counsel: '',
  phase: 'Estudio inicial',
  status: 'Abierto' as MatterStatus,
  responsible_lawyer: 'Lucía Herrera Gómez',
  agreed_fee: 0,
  description: '',
};

export function MattersView({
  selectedMatterId,
  onSelectMatter,
  onOpenClient,
  onNotify,
  onDataChanged,
  openCreate,
  onCreateHandled,
  preselectedClientForNew,
}: MattersViewProps) {
  const [matters, setMatters] = useState<Matter[]>([]);
  const [clients, setClients] = useState<Client[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [jurisdictionFilter, setJurisdictionFilter] = useState('');

  const [detail, setDetail] = useState<{
    matter: Matter;
    logs: MatterLog[];
    documents: LegalDocument[];
    tasks: AgendaTask[];
    invoices: Invoice[];
  } | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailTab, setDetailTab] = useState<'resumen' | 'documentos' | 'plazos' | 'facturas'>(
    'resumen',
  );

  // Matter create/edit modal
  const [modalOpen, setModalOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [form, setForm] = useState(EMPTY_MATTER);
  const [saving, setSaving] = useState(false);
  const [opposingConflicts, setOpposingConflicts] = useState<ConflictMatch[]>([]);

  // Log entry inline form
  const [logType, setLogType] = useState<MatterLog['entry_type']>('actuacion');
  const [logTitle, setLogTitle] = useState('');
  const [logDetails, setLogDetails] = useState('');
  const [addingLog, setAddingLog] = useState(false);

  // Quick task modal inside matter
  const [taskModalOpen, setTaskModalOpen] = useState(false);
  const [taskTitle, setTaskTitle] = useState('');
  const [taskType, setTaskType] = useState<AgendaTask['task_type']>('Plazo procesal');
  const [taskDue, setTaskDue] = useState(new Date().toISOString().slice(0, 10));
  const [taskPriority, setTaskPriority] = useState<AgendaTask['priority']>('alta');

  const loadList = async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (search.trim()) qs.set('q', search.trim());
      if (statusFilter) qs.set('status', statusFilter);
      if (jurisdictionFilter) qs.set('jurisdiction', jurisdictionFilter);
      const [mRes, cRes] = await Promise.all([
        apiRequest<{ matters: Matter[] }>(`/api/matters?${qs.toString()}`),
        apiRequest<{ clients: Client[] }>('/api/clients'),
      ]);
      setMatters(mRes.matters);
      setClients(cRes.clients);
    } catch (err: any) {
      onNotify('danger', 'Error al cargar expedientes', err?.message);
    } finally {
      setLoading(false);
    }
  };

  const loadDetail = async (id: number, silent = false) => {
    if (!silent) setDetailLoading(true);
    try {
      const res = await apiRequest<{
        matter: Matter;
        logs: MatterLog[];
        documents: LegalDocument[];
        tasks: AgendaTask[];
        invoices: Invoice[];
      }>(`/api/matters/${id}`);
      setDetail(res);
    } catch (err: any) {
      onNotify('danger', 'No se pudo cargar el expediente', err?.message);
      if (!silent) onSelectMatter(null);
    } finally {
      if (!silent) setDetailLoading(false);
    }
  };

  useEffect(() => {
    const t = window.setTimeout(loadList, 180);
    return () => window.clearTimeout(t);
  }, [search, statusFilter, jurisdictionFilter]);

  useEffect(() => {
    if (selectedMatterId) {
      setDetailTab('resumen');
      loadDetail(selectedMatterId);
    } else {
      setDetail(null);
    }
  }, [selectedMatterId]);

  useEffect(() => {
    if (openCreate) {
      openCreateModal(preselectedClientForNew);
      onCreateHandled();
    }
  }, [openCreate, preselectedClientForNew]);

  useEffect(() => {
    if (!modalOpen || editingId || form.opposing_party.trim().length < 3) {
      setOpposingConflicts([]);
      return;
    }
    const timer = window.setTimeout(async () => {
      try {
        const res = await apiRequest<{ matches: ConflictMatch[] }>(
          `/api/conflicts/check?q=${encodeURIComponent(form.opposing_party.trim())}`,
        );
        setOpposingConflicts(res.matches);
      } catch {
        // ignore transient typing errors
      }
    }, 260);
    return () => window.clearTimeout(timer);
  }, [modalOpen, editingId, form.opposing_party]);

  const openCreateModal = (clientId?: number | null) => {
    setEditingId(null);
    setForm({
      ...EMPTY_MATTER,
      client_id: clientId ? String(clientId) : clients[0] ? String(clients[0].id) : '',
    });
    setOpposingConflicts([]);
    setModalOpen(true);
  };

  const openEditModal = (m: Matter) => {
    setEditingId(m.id);
    setForm({
      client_id: String(m.client_id),
      title: m.title,
      jurisdiction: m.jurisdiction,
      court: m.court,
      docket_number: m.docket_number,
      opposing_party: m.opposing_party,
      opposing_counsel: m.opposing_counsel,
      phase: m.phase,
      status: m.status,
      responsible_lawyer: m.responsible_lawyer,
      agreed_fee: m.agreed_fee,
      description: m.description,
    });
    setOpposingConflicts([]);
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      if (editingId) {
        await apiRequest(`/api/matters/${editingId}`, {
          method: 'PUT',
          body: JSON.stringify(form),
        });
        onNotify('ok', 'Expediente actualizado', form.title, {
          matterId: editingId,
          label: 'Ver expediente',
        });
        if (selectedMatterId === editingId) await loadDetail(editingId);
      } else {
        const res = await apiRequest<{ matter: Matter }>('/api/matters', {
          method: 'POST',
          body: JSON.stringify({
            ...form,
            client_id: Number(form.client_id),
            agreed_fee: Number(form.agreed_fee) || 0,
          }),
        });
        onNotify('ok', 'Expediente abierto', res.matter.code, {
          matterId: res.matter.id,
          label: 'Abrir expediente',
        });
        onSelectMatter(res.matter.id);
      }
      setModalOpen(false);
      await loadList();
      onDataChanged();
    } catch (err: any) {
      onNotify('danger', 'No se pudo guardar el expediente', err?.message);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (m: Matter) => {
    try {
      await apiRequest(`/api/matters/${m.id}`, { method: 'DELETE' });
      onNotify('ok', 'Expediente eliminado', m.code);
      onSelectMatter(null);
      await loadList();
      onDataChanged();
    } catch (err: any) {
      onNotify('danger', 'Error al eliminar', err?.message);
    }
  };

  const handleAddLog = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedMatterId || !logTitle.trim()) return;
    setAddingLog(true);
    try {
      await apiRequest(`/api/matters/${selectedMatterId}/logs`, {
        method: 'POST',
        body: JSON.stringify({
          entry_type: logType,
          title: logTitle.trim(),
          details: logDetails.trim(),
        }),
      });
      setLogTitle('');
      setLogDetails('');
      onNotify('ok', 'Actuación registrada en bitácora', logTitle.trim(), {
        matterId: selectedMatterId,
        label: 'Ver expediente',
      });
      await loadDetail(selectedMatterId);
      onDataChanged();
    } catch (err: any) {
      onNotify('danger', 'No se pudo añadir la actuación', err?.message);
    } finally {
      setAddingLog(false);
    }
  };

  const handleToggleTaskDone = async (task: AgendaTask) => {
    const nextStatus = task.status === 'hecho' ? 'pendiente' : 'hecho';
    try {
      await apiRequest(`/api/tasks/${task.id}`, {
        method: 'PUT',
        body: JSON.stringify({ status: nextStatus }),
      });
      if (selectedMatterId) await loadDetail(selectedMatterId);
      onDataChanged();
    } catch (err: any) {
      onNotify('danger', 'Error al actualizar tarea', err?.message);
    }
  };

  const handleAddTask = async (e: React.FormEvent) => {
    e.preventDefault();
    const createdTitle = taskTitle.trim();
    if (!selectedMatterId || !createdTitle) return;
    try {
      const res = await apiRequest<{ task: AgendaTask }>('/api/tasks', {
        method: 'POST',
        body: JSON.stringify({
          matter_id: selectedMatterId,
          title: createdTitle,
          task_type: taskType,
          due_date: taskDue,
          priority: taskPriority,
          status: 'pendiente',
          source: 'manual',
        }),
      });
      setTaskTitle('');
      setTaskModalOpen(false);
      await loadDetail(selectedMatterId, true);
      onDataChanged();
      onNotify('ok', 'Plazo añadido al expediente', createdTitle, {
        taskId: res.task.id,
        agendaTab: 'agenda',
        label: 'Ir al plazo en la agenda',
      });
    } catch (err: any) {
      onNotify('danger', 'No se pudo crear la tarea', err?.message);
    }
  };

  const statusTone = (status: MatterStatus) => {
    if (status === 'Cerrado') return 'text-ink-muted';
    if (status === 'Suspendido') return 'text-status-warn';
    if (status === 'Senalado') return 'text-accent';
    return 'text-status-ok';
  };

  // Matter Detail View
  if (selectedMatterId) {
    return (
      <div className="space-y-6">
        <button
          type="button"
          onClick={() => onSelectMatter(null)}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-ink-muted hover:text-ink transition-colors"
        >
          <ArrowLeft className="w-3.5 h-3.5" /> Volver a expedientes
        </button>

        {detailLoading || !detail ? (
          <div className="bg-surface border border-line rounded-xl p-10 text-center text-xs text-ink-muted">
            Cargando expediente...
          </div>
        ) : (
          <>
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-line pb-5">
              <div>
                <p className="text-xs text-ink-muted">
                  <span className="font-mono text-accent">{detail.matter.code}</span> ·{' '}
                  {detail.matter.jurisdiction} ·{' '}
                  <span className={`font-medium ${statusTone(detail.matter.status)}`}>
                    {detail.matter.status}
                  </span>
                </p>
                <h1 className="font-display text-2xl sm:text-3xl font-semibold text-ink mt-1">
                  {detail.matter.title}
                </h1>
                <p className="text-xs text-ink-secondary mt-2">
                  Cliente:{' '}
                  <button
                    type="button"
                    onClick={() => onOpenClient(detail.matter.client_id)}
                    className="text-accent hover:underline font-medium"
                  >
                    {detail.matter.client_name}
                  </button>
                  {detail.matter.docket_number ? ` · Autos ${detail.matter.docket_number}` : ''}
                  {detail.matter.court ? ` · ${detail.matter.court}` : ''}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => openEditModal(detail.matter)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-line text-xs font-medium text-ink hover:bg-surface-hover transition-colors whitespace-nowrap"
                >
                  <Edit3 className="w-3.5 h-3.5" /> Editar
                </button>
                <button
                  type="button"
                  onClick={() => handleDelete(detail.matter)}
                  className="p-2 rounded-lg border border-line text-ink-muted hover:text-status-danger hover:bg-surface-hover transition-colors"
                  title="Eliminar expediente"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>

            <SlidingTabs
              tabs={
                [
                  { id: 'resumen', label: `Resumen y bitácora (${detail.logs.length})` },
                  { id: 'documentos', label: `Documentos e IA (${detail.documents.length})` },
                  { id: 'plazos', label: `Plazos y tareas (${detail.tasks.length})` },
                  { id: 'facturas', label: `Facturación (${detail.invoices.length})` },
                ] as const
              }
              activeId={detailTab}
              onChange={setDetailTab}
            />

            {detailTab === 'resumen' && (
              <div className="animate-view-in grid lg:grid-cols-12 gap-6 items-start">
                <section className="lg:col-span-4 min-w-0 bg-surface border border-line rounded-xl p-5 space-y-4">
                  <h2 className="text-sm font-semibold text-ink">Ficha procesal</h2>
                  <dl className="space-y-3 text-xs">
                    <div>
                      <dt className="text-ink-muted">Fase actual</dt>
                      <dd className="text-ink font-medium mt-0.5">{detail.matter.phase}</dd>
                    </div>
                    <div>
                      <dt className="text-ink-muted">Parte contraria</dt>
                      <dd className="text-ink mt-0.5">{detail.matter.opposing_party || '—'}</dd>
                    </div>
                    <div>
                      <dt className="text-ink-muted">Letrado contrario</dt>
                      <dd className="text-ink mt-0.5">{detail.matter.opposing_counsel || '—'}</dd>
                    </div>
                    <div>
                      <dt className="text-ink-muted">Responsable</dt>
                      <dd className="text-ink mt-0.5">{detail.matter.responsible_lawyer}</dd>
                    </div>
                    <div>
                      <dt className="text-ink-muted">Honorarios pactados</dt>
                      <dd className="font-mono text-ink tabular-nums mt-0.5">
                        {formatCurrency(detail.matter.agreed_fee)}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-ink-muted">Fecha de apertura</dt>
                      <dd className="font-mono text-ink tabular-nums mt-0.5">
                        {formatDate(detail.matter.opened_at)}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-ink-muted">Descripción del asunto</dt>
                      <dd className="text-ink-secondary mt-0.5 leading-relaxed">
                        {detail.matter.description || 'Sin descripción adicional.'}
                      </dd>
                    </div>
                  </dl>
                </section>

                <section className="lg:col-span-8 min-w-0 space-y-5">
                  <form
                    onSubmit={handleAddLog}
                    className="bg-surface border border-line rounded-xl p-5 space-y-3"
                  >
                    <h2 className="text-sm font-semibold text-ink">Nueva entrada en bitácora</h2>
                    <div className="grid sm:grid-cols-3 gap-3">
                      <Select
                        value={logType}
                        onChange={(val) => setLogType(val as MatterLog['entry_type'])}
                        size="sm"
                        ariaLabel="Tipo de entrada en bitácora"
                        options={[
                          { value: 'actuacion', label: 'Actuación' },
                          { value: 'llamada', label: 'Llamada' },
                          { value: 'escrito', label: 'Escrito presentado' },
                          { value: 'notificacion', label: 'Notificación judicial' },
                          { value: 'estado', label: 'Cambio de estado' },
                        ]}
                      />
                      <input
                        type="text"
                        required
                        value={logTitle}
                        onChange={(e) => setLogTitle(e.target.value)}
                        placeholder="Ej. Llamada con el cliente para confirmar cita"
                        className="sm:col-span-2 px-3 py-2 text-xs rounded-lg bg-canvas border border-line text-ink placeholder:text-ink-muted focus:outline-none focus:border-accent"
                      />
                    </div>
                    <textarea
                      rows={2}
                      value={logDetails}
                      onChange={(e) => setLogDetails(e.target.value)}
                      placeholder="Detalles o próximos pasos..."
                      className="w-full px-3 py-2 text-xs rounded-lg bg-canvas border border-line text-ink placeholder:text-ink-muted focus:outline-none focus:border-accent"
                    />
                    <div className="flex justify-end">
                      <button
                        type="submit"
                        disabled={addingLog}
                        className="px-4 py-2 rounded-lg bg-accent text-accent-ink text-xs font-semibold hover:bg-accent-hover transition-colors disabled:opacity-60"
                      >
                        {addingLog ? 'Guardando...' : 'Registrar actuación'}
                      </button>
                    </div>
                  </form>

                  <div className="bg-surface border border-line rounded-xl overflow-hidden">
                    <div className="px-5 py-3.5 border-b border-line">
                      <h3 className="text-sm font-semibold text-ink">Historial del expediente</h3>
                    </div>
                    {detail.logs.length === 0 ? (
                      <p className="p-8 text-center text-xs text-ink-muted">
                        Aún no hay actuaciones registradas en la bitácora.
                      </p>
                    ) : (
                      <ul className="divide-y divide-line">
                        {detail.logs.map((log) => (
                          <li key={log.id} className="px-5 py-4">
                            <div className="flex flex-wrap items-baseline justify-between gap-2">
                              <p className="text-sm font-medium text-ink">
                                <span className="text-xs font-normal text-accent capitalize mr-2">
                                  {log.entry_type}
                                </span>
                                {log.title}
                              </p>
                              <span className="font-mono text-[11px] text-ink-muted tabular-nums">
                                {formatDateTime(log.created_at)}
                              </span>
                            </div>
                            {log.details && (
                              <p className="text-xs text-ink-secondary mt-1 leading-relaxed">
                                {log.details}
                              </p>
                            )}
                            <p className="text-[11px] text-ink-muted mt-1.5">{log.author}</p>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </section>
              </div>
            )}

            {detailTab === 'documentos' && (
              <div className="animate-view-in">
                <DocumentsWorkspace
                  preselectedMatterId={detail.matter.id}
                  preselectedClientId={detail.matter.client_id}
                  compact
                  onNotify={onNotify}
                  onDataChanged={() => {
                    loadDetail(detail.matter.id, true);
                    onDataChanged();
                  }}
                />
              </div>
            )}

            {detailTab === 'plazos' && (
              <div className="animate-view-in space-y-4">
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => setTaskModalOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-accent text-accent-ink text-xs font-semibold hover:bg-accent-hover transition-colors"
                  >
                    <Plus className="w-3.5 h-3.5" /> Nuevo plazo / tarea
                  </button>
                </div>
                <div className="bg-surface border border-line rounded-xl overflow-hidden">
                  {detail.tasks.length === 0 ? (
                    <p className="p-8 text-center text-xs text-ink-muted">
                      Sin plazos ni tareas vinculadas a este expediente.
                    </p>
                  ) : (
                    <ul className="divide-y divide-line">
                      {detail.tasks.map((t) => {
                        const rel = relativeDeadlineLabel(t.due_date);
                        return (
                          <li
                            key={t.id}
                            className="px-5 py-3.5 flex items-center justify-between gap-4 hover:bg-surface-hover"
                          >
                            <div className="flex items-start gap-3 min-w-0">
                              <button
                                type="button"
                                onClick={() => handleToggleTaskDone(t)}
                                className={`mt-0.5 transition-colors ${
                                  t.status === 'hecho'
                                    ? 'text-status-ok'
                                    : 'text-ink-muted hover:text-accent'
                                }`}
                                aria-label="Cambiar estado"
                              >
                                {t.status === 'hecho' ? (
                                  <CheckCircle2 className="w-4 h-4" />
                                ) : (
                                  <Clock className="w-4 h-4" />
                                )}
                              </button>
                              <div className="min-w-0">
                                <p
                                  className={`text-sm font-medium ${
                                    t.status === 'hecho' ? 'line-through text-ink-muted' : 'text-ink'
                                  }`}
                                >
                                  {t.title}
                                </p>
                                <p className="text-xs text-ink-muted mt-0.5">
                                  {t.task_type} · Prioridad {t.priority}
                                  {t.source === 'ia' ? ' · Extraído por IA' : t.source === 'calculadora' ? ' · Calculadora' : ''}
                                </p>
                              </div>
                            </div>
                            <div className="text-right shrink-0">
                              <p className="font-mono text-xs text-ink tabular-nums">
                                {formatDate(t.due_date)}
                              </p>
                              {t.status !== 'hecho' && (
                                <p
                                  className={`text-[11px] font-medium ${
                                    rel.tone === 'danger'
                                      ? 'text-status-danger'
                                      : rel.tone === 'warn'
                                        ? 'text-status-warn'
                                        : 'text-status-ok'
                                  }`}
                                >
                                  {rel.text}
                                </p>
                              )}
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              </div>
            )}

            {detailTab === 'facturas' && (
              <div className="animate-view-in bg-surface border border-line rounded-xl overflow-hidden">
                {detail.invoices.length === 0 ? (
                  <p className="p-8 text-center text-xs text-ink-muted">
                    No hay facturas asociadas a este expediente.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead>
                        <tr className="border-b border-line text-[11px] font-medium text-ink-muted">
                          <th className="px-5 py-3">N.º</th>
                          <th className="px-4 py-3">Concepto</th>
                          <th className="px-4 py-3">Emisión</th>
                          <th className="px-4 py-3">Estado</th>
                          <th className="px-5 py-3 text-right">Total</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-line">
                        {detail.invoices.map((inv) => (
                          <tr key={inv.id}>
                            <td className="px-5 py-3 font-mono text-xs text-ink">{inv.invoice_number}</td>
                            <td className="px-4 py-3 text-ink-secondary">{inv.concept}</td>
                            <td className="px-4 py-3 font-mono text-xs text-ink-muted tabular-nums">
                              {formatDate(inv.issue_date)}
                            </td>
                            <td className="px-4 py-3 text-xs capitalize text-ink-secondary">
                              {inv.status}
                            </td>
                            <td className="px-5 py-3 font-mono text-xs font-medium text-ink tabular-nums text-right">
                              {formatCurrency(inv.total_amount)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </>
        )}

        <MatterFormModal
          open={modalOpen}
          onClose={() => setModalOpen(false)}
          editing={Boolean(editingId)}
          form={form}
          setForm={setForm}
          clients={clients}
          conflicts={opposingConflicts}
          saving={saving}
          onSubmit={handleSave}
        />

        <Modal
          open={taskModalOpen}
          onClose={() => setTaskModalOpen(false)}
          title="Añadir plazo o tarea al expediente"
        >
          <form onSubmit={handleAddTask} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-ink-secondary mb-1.5">Título *</label>
              <input
                type="text"
                required
                value={taskTitle}
                onChange={(e) => setTaskTitle(e.target.value)}
                placeholder="Ej. Presentar escrito de proposición de prueba"
                className="w-full px-3 py-2 text-sm rounded-lg bg-canvas border border-line text-ink focus:outline-none focus:border-accent"
              />
            </div>
            <div className="grid sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-medium text-ink-secondary mb-1.5">Tipo</label>
                <Select
                  value={taskType}
                  onChange={(val) => setTaskType(val as AgendaTask['task_type'])}
                  ariaLabel="Tipo de tarea"
                  options={[
                    { value: 'Plazo procesal', label: 'Plazo procesal' },
                    { value: 'Senalamiento', label: 'Señalamiento' },
                    { value: 'Reunion', label: 'Reunión' },
                    { value: 'Tarea interna', label: 'Tarea interna' },
                  ]}
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-ink-secondary mb-1.5">Fecha</label>
                <input
                  type="date"
                  required
                  value={taskDue}
                  onChange={(e) => setTaskDue(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono rounded-lg bg-canvas border border-line text-ink focus:outline-none focus:border-accent"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-ink-secondary mb-1.5">Prioridad</label>
                <Select
                  value={taskPriority}
                  onChange={(val) => setTaskPriority(val as AgendaTask['priority'])}
                  ariaLabel="Prioridad de tarea"
                  options={[
                    { value: 'baja', label: 'Baja' },
                    { value: 'media', label: 'Media' },
                    { value: 'alta', label: 'Alta' },
                    { value: 'urgente', label: 'Urgente' },
                  ]}
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setTaskModalOpen(false)}
                className="px-4 py-2 rounded-lg border border-line text-xs font-medium text-ink-secondary hover:text-ink"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-accent text-accent-ink text-xs font-semibold hover:bg-accent-hover"
              >
                Guardar
              </button>
            </div>
          </form>
        </Modal>
      </div>
    );
  }

  // Matters list view
  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold text-ink">Expedientes</h1>
          <p className="text-xs text-ink-muted mt-1">
            Asuntos vinculados a clientes con autos, bitácora, documentos e IA en una sola ficha.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setImportOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-line-strong bg-surface text-ink-secondary hover:text-ink hover:border-accent text-xs font-medium transition-colors whitespace-nowrap"
          >
            <Upload className="w-3.5 h-3.5 text-accent" /> Importar
          </button>
          <button
            type="button"
            onClick={() => openCreateModal(null)}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-accent text-accent-ink text-xs font-semibold hover:bg-accent-hover transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" /> Nuevo expediente
          </button>
        </div>
        <ImportModal
          open={importOpen}
          onClose={() => setImportOpen(false)}
          entity="matters"
          notify={onNotify}
          onImported={() => {
            void loadList();
            onDataChanged();
          }}
        />
      </div>

      <div className="flex flex-col sm:flex-row gap-3">
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Buscar por código, asunto, autos, cliente o parte contraria..."
          className="w-full sm:max-w-sm px-3.5 py-2 text-sm rounded-lg bg-surface border border-line text-ink placeholder:text-ink-muted focus:outline-none focus:border-accent"
        />
        <Select
          value={jurisdictionFilter}
          onChange={setJurisdictionFilter}
          surface="surface"
          className="w-full sm:w-52"
          ariaLabel="Filtrar por jurisdicción"
          options={[
            { value: '', label: 'Todas las jurisdicciones' },
            ...JURISDICTIONS.map((j) => ({ value: j, label: j })),
          ]}
        />
        <Select
          value={statusFilter}
          onChange={setStatusFilter}
          surface="surface"
          className="w-full sm:w-44"
          ariaLabel="Filtrar por estado"
          options={[
            { value: '', label: 'Todos los estados' },
            ...STATUSES.map((s) => ({ value: s, label: s })),
          ]}
        />
      </div>

      <div className="bg-surface border border-line rounded-xl overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-xs text-ink-muted">Cargando expedientes...</div>
        ) : matters.length === 0 ? (
          <div className="p-10 text-center">
            <p className="text-sm font-medium text-ink">Sin expedientes que coincidan</p>
            <p className="text-xs text-ink-muted mt-1">
              Modifica los filtros o abre un nuevo expediente.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-line text-[11px] font-medium text-ink-muted">
                  <th className="px-5 py-3">Código / Asunto</th>
                  <th className="px-4 py-3">Cliente</th>
                  <th className="px-4 py-3">Jurisdicción / Autos</th>
                  <th className="px-4 py-3">Parte contraria</th>
                  <th className="px-4 py-3">Estado</th>
                  <th className="px-5 py-3 text-right">Archivos</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line text-sm">
                {matters.map((m) => (
                  <tr
                    key={m.id}
                    onClick={() => onSelectMatter(m.id)}
                    className="hover:bg-surface-hover transition-colors cursor-pointer"
                  >
                    <td className="px-5 py-3.5 max-w-xs">
                      <p className="font-medium text-ink truncate">{m.title}</p>
                      <p className="font-mono text-[11px] text-accent mt-0.5">{m.code}</p>
                    </td>
                    <td className="px-4 py-3.5 text-xs text-ink-secondary">{m.client_name}</td>
                    <td className="px-4 py-3.5">
                      <p className="text-xs text-ink-secondary">{m.jurisdiction}</p>
                      <p className="font-mono text-[11px] text-ink-muted mt-0.5">
                        {m.docket_number || m.court || 'Extrajudicial'}
                      </p>
                    </td>
                    <td className="px-4 py-3.5 text-xs text-ink-muted truncate max-w-[180px]">
                      {m.opposing_party || '—'}
                    </td>
                    <td className="px-4 py-3.5 whitespace-nowrap">
                      <span className={`text-xs font-medium ${statusTone(m.status)}`}>
                        {m.status}
                      </span>
                    </td>
                    <td className="px-5 py-3.5 font-mono text-xs text-ink-secondary tabular-nums text-right">
                      {m.document_count ?? 0}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <MatterFormModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        editing={Boolean(editingId)}
        form={form}
        setForm={setForm}
        clients={clients}
        conflicts={opposingConflicts}
        saving={saving}
        onSubmit={handleSave}
      />
    </div>
  );
}

interface MatterFormModalProps {
  open: boolean;
  onClose: () => void;
  editing: boolean;
  form: typeof EMPTY_MATTER;
  setForm: React.Dispatch<React.SetStateAction<typeof EMPTY_MATTER>>;
  clients: Client[];
  conflicts: ConflictMatch[];
  saving: boolean;
  onSubmit: (e: React.FormEvent) => void;
}

function MatterFormModal({
  open,
  onClose,
  editing,
  form,
  setForm,
  clients,
  conflicts,
  saving,
  onSubmit,
}: MatterFormModalProps) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editing ? 'Editar expediente' : 'Abrir nuevo expediente'}
      subtitle="Vincula el asunto a un cliente y registra los datos del órgano judicial y parte contraria."
      size="lg"
    >
      <form onSubmit={onSubmit} className="space-y-4">
        {conflicts.length > 0 && (
          <div className="p-3.5 rounded-lg border border-status-warn/40 bg-status-warn/5 space-y-1">
            <p className="text-xs font-semibold text-status-warn flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              Aviso sobre la parte contraria ({conflicts.length})
            </p>
            {conflicts.slice(0, 2).map((c, i) => (
              <p key={i} className="text-xs text-ink-secondary">
                {c.matched_value}: {c.reason}
              </p>
            ))}
          </div>
        )}

        <div className="grid sm:grid-cols-2 gap-3.5">
          <div>
            <label className="block text-xs font-medium text-ink-secondary mb-1.5">
              Cliente *
            </label>
            <Select
              required
              disabled={editing}
              value={form.client_id}
              onChange={(val) => setForm((p) => ({ ...p, client_id: val }))}
              placeholder="Selecciona cliente..."
              ariaLabel="Cliente del expediente"
              options={[
                { value: '', label: 'Selecciona cliente...' },
                ...clients.map((c) => ({ value: String(c.id), label: c.name })),
              ]}
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-ink-secondary mb-1.5">
              Jurisdicción
            </label>
            <Select
              value={form.jurisdiction}
              onChange={(val) =>
                setForm((p) => ({ ...p, jurisdiction: val as MatterJurisdiction }))
              }
              ariaLabel="Jurisdicción"
              options={JURISDICTIONS.map((j) => ({ value: j, label: j }))}
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-ink-secondary mb-1.5">
            Título del asunto *
          </label>
          <input
            type="text"
            required
            value={form.title}
            onChange={(e) => setForm((p) => ({ ...p, title: e.target.value }))}
            placeholder="Ej. Reclamación de cantidad por incumplimiento contractual"
            className="w-full px-3 py-2 text-sm rounded-lg bg-canvas border border-line text-ink focus:outline-none focus:border-accent"
          />
        </div>

        <div className="grid sm:grid-cols-2 gap-3.5">
          <div>
            <label className="block text-xs font-medium text-ink-secondary mb-1.5">
              Órgano judicial
            </label>
            <input
              type="text"
              value={form.court}
              onChange={(e) => setForm((p) => ({ ...p, court: e.target.value }))}
              placeholder="Ej. Juzgado 1.ª Instancia n.º 5 de Sevilla"
              className="w-full px-3 py-2 text-sm rounded-lg bg-canvas border border-line text-ink focus:outline-none focus:border-accent"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-ink-secondary mb-1.5">
              N.º de autos / procedimiento
            </label>
            <input
              type="text"
              value={form.docket_number}
              onChange={(e) => setForm((p) => ({ ...p, docket_number: e.target.value }))}
              placeholder="Ej. J.O. 510/2026"
              className="w-full px-3 py-2 text-sm font-mono rounded-lg bg-canvas border border-line text-ink focus:outline-none focus:border-accent"
            />
          </div>
        </div>

        <div className="grid sm:grid-cols-2 gap-3.5">
          <div>
            <label className="block text-xs font-medium text-ink-secondary mb-1.5">
              Parte contraria
            </label>
            <input
              type="text"
              value={form.opposing_party}
              onChange={(e) => setForm((p) => ({ ...p, opposing_party: e.target.value }))}
              className="w-full px-3 py-2 text-sm rounded-lg bg-canvas border border-line text-ink focus:outline-none focus:border-accent"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-ink-secondary mb-1.5">
              Letrado contrario
            </label>
            <input
              type="text"
              value={form.opposing_counsel}
              onChange={(e) => setForm((p) => ({ ...p, opposing_counsel: e.target.value }))}
              className="w-full px-3 py-2 text-sm rounded-lg bg-canvas border border-line text-ink focus:outline-none focus:border-accent"
            />
          </div>
        </div>

        <div className="grid sm:grid-cols-3 gap-3.5">
          <div>
            <label className="block text-xs font-medium text-ink-secondary mb-1.5">Estado</label>
            <Select
              value={form.status}
              onChange={(val) => setForm((p) => ({ ...p, status: val as MatterStatus }))}
              ariaLabel="Estado del expediente"
              options={STATUSES.map((s) => ({ value: s, label: s }))}
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-ink-secondary mb-1.5">Fase</label>
            <input
              type="text"
              value={form.phase}
              onChange={(e) => setForm((p) => ({ ...p, phase: e.target.value }))}
              className="w-full px-3 py-2 text-sm rounded-lg bg-canvas border border-line text-ink focus:outline-none focus:border-accent"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-ink-secondary mb-1.5">
              Honorarios pactados (€)
            </label>
            <input
              type="number"
              min="0"
              step="0.01"
              value={form.agreed_fee}
              onChange={(e) => setForm((p) => ({ ...p, agreed_fee: Number(e.target.value) }))}
              className="w-full px-3 py-2 text-sm font-mono tabular-nums rounded-lg bg-canvas border border-line text-ink focus:outline-none focus:border-accent"
            />
          </div>
        </div>

        <div>
          <label className="block text-xs font-medium text-ink-secondary mb-1.5">
            Descripción / hechos relevantes
          </label>
          <textarea
            rows={3}
            value={form.description}
            onChange={(e) => setForm((p) => ({ ...p, description: e.target.value }))}
            className="w-full px-3 py-2 text-sm rounded-lg bg-canvas border border-line text-ink focus:outline-none focus:border-accent"
          />
        </div>

        <div className="flex justify-end gap-2.5 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg border border-line text-xs font-medium text-ink-secondary hover:text-ink"
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={saving}
            className="px-4 py-2 rounded-lg bg-accent text-accent-ink text-xs font-semibold hover:bg-accent-hover disabled:opacity-60"
          >
            {saving ? 'Guardando...' : editing ? 'Guardar cambios' : 'Abrir expediente'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
