import React, { useEffect, useState } from 'react';
import { Plus, ArrowLeft, Edit3, Trash2, AlertTriangle, Briefcase, PhoneCall, Mail, Upload } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { formatCurrency, formatDate } from '../lib/format';
import { Modal } from './Modal';
import { ImportModal } from './ImportModal';
import { ClientPortalPanel } from './ClientPortalPanel';
import { DocumentsWorkspace } from './DocumentWorkspace';
import { CommunicationsWorkspace, type QuickCallPayload } from './CommunicationsWorkspace';
import { SlidingSegmented, SlidingTabs } from './SlidingControls';
import { Select } from './Select';
import type { Client, ConflictMatch, Invoice, LegalDocument, Matter, NotifyFn } from '../types';

interface ClientsViewProps {
  selectedClientId: number | null;
  onSelectClient: (id: number | null) => void;
  onOpenMatter: (matterId: number) => void;
  onOpenNewMatterForClient: (clientId: number) => void;
  onStartCall: (payload: QuickCallPayload) => void;
  commsVersion: number;
  onNotify: NotifyFn;
  onDataChanged: () => void;
  openCreate: boolean;
  onCreateHandled: () => void;
}

const EMPTY_CLIENT = {
  type: 'fisica' as 'fisica' | 'juridica',
  name: '',
  tax_id: '',
  email: '',
  phone: '',
  address: '',
  city: 'Sevilla',
  province: 'Sevilla',
  contact_person: '',
  notes: '',
};

export function ClientsView({
  selectedClientId,
  onSelectClient,
  onOpenMatter,
  onOpenNewMatterForClient,
  onStartCall,
  commsVersion,
  onNotify,
  onDataChanged,
  openCreate,
  onCreateHandled,
}: ClientsViewProps) {
  const [clients, setClients] = useState<Client[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('');

  const [detail, setDetail] = useState<{
    client: Client;
    matters: Matter[];
    documents: LegalDocument[];
    invoices: Invoice[];
    communications_count?: number;
  } | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailTab, setDetailTab] = useState<
    'resumen' | 'comunicaciones' | 'documentos' | 'facturas' | 'portal'
  >('resumen');
  const [openEmailSignal, setOpenEmailSignal] = useState(0);

  const [modalOpen, setModalOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [form, setForm] = useState(EMPTY_CLIENT);
  const [saving, setSaving] = useState(false);
  const [conflicts, setConflicts] = useState<ConflictMatch[]>([]);

  const loadClients = async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (search.trim()) qs.set('q', search.trim());
      if (typeFilter) qs.set('type', typeFilter);
      const res = await apiRequest<{ clients: Client[] }>(`/api/clients?${qs.toString()}`);
      setClients(res.clients);
    } catch (err: any) {
      onNotify('danger', 'Error al cargar clientes', err?.message);
    } finally {
      setLoading(false);
    }
  };

  const loadDetail = async (id: number, silent = false) => {
    if (!silent) setDetailLoading(true);
    try {
      const res = await apiRequest<{
        client: Client;
        matters: Matter[];
        documents: LegalDocument[];
        invoices: Invoice[];
        communications_count?: number;
      }>(`/api/clients/${id}`);
      setDetail(res);
    } catch (err: any) {
      onNotify('danger', 'No se pudo cargar la ficha', err?.message);
      if (!silent) onSelectClient(null);
    } finally {
      if (!silent) setDetailLoading(false);
    }
  };

  useEffect(() => {
    const t = window.setTimeout(loadClients, 180);
    return () => window.clearTimeout(t);
  }, [search, typeFilter]);

  useEffect(() => {
    if (selectedClientId) {
      setDetailTab('resumen');
      loadDetail(selectedClientId);
    } else {
      setDetail(null);
    }
  }, [selectedClientId]);

  useEffect(() => {
    if (commsVersion > 0 && selectedClientId) {
      loadDetail(selectedClientId, true);
    }
  }, [commsVersion, selectedClientId]);

  useEffect(() => {
    if (openCreate) {
      openCreateModal();
      onCreateHandled();
    }
  }, [openCreate]);

  // Automatic conflict-of-interest check while typing inside create/edit client modal
  useEffect(() => {
    if (!modalOpen || editingId) {
      setConflicts([]);
      return;
    }
    if (form.name.trim().length < 3 && form.tax_id.trim().length < 4 && form.email.trim().length < 4) {
      setConflicts([]);
      return;
    }
    const timer = window.setTimeout(async () => {
      try {
        const qs = new URLSearchParams();
        if (form.name.trim()) qs.set('q', form.name.trim());
        if (form.tax_id.trim()) qs.set('tax_id', form.tax_id.trim());
        if (form.email.trim()) qs.set('email', form.email.trim());
        const res = await apiRequest<{ matches: ConflictMatch[] }>(
          `/api/conflicts/check?${qs.toString()}`,
        );
        setConflicts(res.matches);
      } catch {
        // ignore transient typing errors
      }
    }, 260);
    return () => window.clearTimeout(timer);
  }, [modalOpen, editingId, form.name, form.tax_id, form.email]);

  const openCreateModal = () => {
    setEditingId(null);
    setForm(EMPTY_CLIENT);
    setConflicts([]);
    setModalOpen(true);
  };

  const openEditModal = (c: Client) => {
    setEditingId(c.id);
    setForm({
      type: c.type,
      name: c.name,
      tax_id: c.tax_id,
      email: c.email,
      phone: c.phone,
      address: c.address,
      city: c.city,
      province: c.province,
      contact_person: c.contact_person,
      notes: c.notes,
    });
    setConflicts([]);
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      if (editingId) {
        await apiRequest(`/api/clients/${editingId}`, {
          method: 'PUT',
          body: JSON.stringify(form),
        });
        onNotify('ok', 'Cliente actualizado', form.name, {
          clientId: editingId,
          label: 'Ver ficha',
        });
        if (selectedClientId === editingId) await loadDetail(editingId);
      } else {
        const res = await apiRequest<{ client: Client }>('/api/clients', {
          method: 'POST',
          body: JSON.stringify(form),
        });
        onNotify('ok', 'Cliente dado de alta', res.client.name, {
          clientId: res.client.id,
          label: 'Ver ficha',
        });
        onSelectClient(res.client.id);
      }
      setModalOpen(false);
      await loadClients();
      onDataChanged();
    } catch (err: any) {
      onNotify('danger', 'No se pudo guardar', err?.message);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (c: Client) => {
    try {
      await apiRequest(`/api/clients/${c.id}`, { method: 'DELETE' });
      onNotify('ok', 'Cliente eliminado', c.name);
      onSelectClient(null);
      await loadClients();
      onDataChanged();
    } catch (err: any) {
      onNotify('danger', 'No se pudo eliminar', err?.message);
    }
  };

  // Client Detail View
  if (selectedClientId) {
    return (
      <div className="space-y-6">
        <button
          type="button"
          onClick={() => onSelectClient(null)}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-ink-muted hover:text-ink transition-colors"
        >
          <ArrowLeft className="w-3.5 h-3.5" /> Volver a clientes
        </button>

        {detailLoading || !detail ? (
          <div className="bg-surface border border-line rounded-xl p-10 text-center text-xs text-ink-muted">
            Cargando ficha de cliente...
          </div>
        ) : (
          <>
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-line pb-5">
              <div>
                <p className="text-xs text-ink-muted">
                  {detail.client.type === 'juridica' ? 'Persona jurídica' : 'Persona física'} ·{' '}
                  <span className="font-mono">{detail.client.tax_id || 'Sin NIF/CIF'}</span>
                </p>
                <h1 className="font-display text-2xl sm:text-3xl font-semibold text-ink mt-1">
                  {detail.client.name}
                </h1>
                <p className="text-xs text-ink-secondary mt-2">
                  {[detail.client.email, detail.client.phone, detail.client.city]
                    .filter(Boolean)
                    .join(' · ') || 'Sin datos de contacto'}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    onStartCall({
                      clientId: detail.client.id,
                      clientName: detail.client.name,
                      phone: detail.client.phone || '',
                    });
                    setDetailTab('comunicaciones');
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-accent text-accent-ink text-xs font-semibold hover:bg-accent-hover transition-colors whitespace-nowrap"
                >
                  <PhoneCall className="w-3.5 h-3.5" /> Llamar
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setDetailTab('comunicaciones');
                    setOpenEmailSignal((s) => s + 1);
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-line text-xs font-medium text-ink hover:bg-surface-hover transition-colors whitespace-nowrap"
                >
                  <Mail className="w-3.5 h-3.5" /> Email
                </button>
                <button
                  type="button"
                  onClick={() => onOpenNewMatterForClient(detail.client.id)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-line text-xs font-medium text-ink hover:bg-surface-hover transition-colors whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" /> Nuevo expediente
                </button>
                <button
                  type="button"
                  onClick={() => openEditModal(detail.client)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-line text-xs font-medium text-ink hover:bg-surface-hover transition-colors whitespace-nowrap"
                >
                  <Edit3 className="w-3.5 h-3.5" /> Editar ficha
                </button>
                <button
                  type="button"
                  onClick={() => handleDelete(detail.client)}
                  className="p-2 rounded-lg border border-line text-ink-muted hover:text-status-danger hover:bg-surface-hover transition-colors"
                  title="Eliminar cliente"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Detail tabs */}
            <SlidingTabs
              tabs={
                [
                  { id: 'resumen', label: `Resumen y asuntos (${detail.matters.length})` },
                  { id: 'comunicaciones', label: `Comunicaciones (${detail.communications_count ?? 0})` },
                  { id: 'documentos', label: `Documentos (${detail.documents.length})` },
                  { id: 'facturas', label: `Facturas (${detail.invoices.length})` },
                  { id: 'portal', label: 'Portal cliente' },
                ] as const
              }
              activeId={detailTab}
              onChange={setDetailTab}
            />

            {detailTab === 'resumen' && (
              <div className="animate-view-in grid lg:grid-cols-12 gap-6 items-start">
                <section className="lg:col-span-4 min-w-0 bg-surface border border-line rounded-xl p-5 space-y-4">
                  <h2 className="text-sm font-semibold text-ink">Datos de contacto</h2>
                  <dl className="space-y-3 text-xs">
                    <div>
                      <dt className="text-ink-muted">Dirección</dt>
                      <dd className="text-ink mt-0.5">
                        {detail.client.address || '—'}
                        {detail.client.city ? `, ${detail.client.city}` : ''}
                        {detail.client.province ? ` (${detail.client.province})` : ''}
                      </dd>
                    </div>
                    {detail.client.contact_person && (
                      <div>
                        <dt className="text-ink-muted">Persona de contacto</dt>
                        <dd className="text-ink mt-0.5">{detail.client.contact_person}</dd>
                      </div>
                    )}
                    <div>
                      <dt className="text-ink-muted">Correo</dt>
                      <dd className="text-ink mt-0.5 break-all">
                        {detail.client.email ? (
                          <button
                            type="button"
                            onClick={() => {
                              setDetailTab('comunicaciones');
                              setOpenEmailSignal((s) => s + 1);
                            }}
                            className="hover:text-accent transition-colors text-left break-all"
                          >
                            {detail.client.email}
                          </button>
                        ) : (
                          '—'
                        )}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-ink-muted">Teléfono</dt>
                      <dd className="font-mono text-ink mt-0.5">
                        {detail.client.phone ? (
                          <button
                            type="button"
                            onClick={() =>
                              onStartCall({
                                clientId: detail.client.id,
                                clientName: detail.client.name,
                                phone: detail.client.phone,
                              })
                            }
                            className="inline-flex items-center gap-1.5 hover:text-accent transition-colors"
                            title="Llamar con 1 clic"
                          >
                            <span>{detail.client.phone}</span>
                            <PhoneCall className="w-3 h-3 text-accent" />
                          </button>
                        ) : (
                          '—'
                        )}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-ink-muted">Notas internas</dt>
                      <dd className="text-ink-secondary mt-0.5 leading-relaxed">
                        {detail.client.notes || 'Sin observaciones.'}
                      </dd>
                    </div>
                  </dl>
                </section>

                <section className="lg:col-span-8 min-w-0 bg-surface border border-line rounded-xl overflow-hidden">
                  <div className="px-5 py-4 border-b border-line flex items-center justify-between">
                    <h2 className="text-sm font-semibold text-ink">Expedientes vinculados</h2>
                  </div>
                  {detail.matters.length === 0 ? (
                    <div className="p-8 text-center text-xs text-ink-muted">
                      Este cliente aún no tiene expedientes abiertos.
                    </div>
                  ) : (
                    <ul className="divide-y divide-line">
                      {detail.matters.map((m) => (
                        <li key={m.id}>
                          <button
                            type="button"
                            onClick={() => onOpenMatter(m.id)}
                            className="w-full text-left px-5 py-4 hover:bg-surface-hover transition-colors flex items-start justify-between gap-4"
                          >
                            <div className="min-w-0">
                              <p className="text-sm font-medium text-ink flex items-center gap-2">
                                <Briefcase className="w-3.5 h-3.5 text-ink-muted shrink-0" />
                                <span className="font-mono text-xs text-accent">{m.code}</span>
                                <span className="truncate">{m.title}</span>
                              </p>
                              <p className="text-xs text-ink-muted mt-1">
                                {m.jurisdiction} · {m.docket_number || m.court || 'Sin autos'} ·{' '}
                                {m.document_count || 0} archivos · {m.pending_task_count || 0} tareas
                              </p>
                            </div>
                            <span className="text-xs font-medium text-ink-secondary whitespace-nowrap shrink-0">
                              {m.status}
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              </div>
            )}

            {detailTab === 'comunicaciones' && (
              <div className="animate-view-in">
                <CommunicationsWorkspace
                  preselectedClientId={detail.client.id}
                  preselectedClient={detail.client}
                  compact
                  commsVersion={commsVersion}
                  openEmailSignal={openEmailSignal}
                  onEmailSignalHandled={() => setOpenEmailSignal(0)}
                  onStartCall={onStartCall}
                  onNotify={onNotify}
                  onDataChanged={() => {
                    loadDetail(detail.client.id, true);
                    onDataChanged();
                  }}
                  onOpenMatter={onOpenMatter}
                />
              </div>
            )}

            {detailTab === 'documentos' && (
              <div className="animate-view-in">
                <DocumentsWorkspace
                  preselectedClientId={detail.client.id}
                  compact
                  onNotify={onNotify}
                  onDataChanged={() => {
                    loadDetail(detail.client.id, true);
                    onDataChanged();
                  }}
                />
              </div>
            )}

            {detailTab === 'facturas' && (
              <div className="animate-view-in bg-surface border border-line rounded-xl overflow-hidden">
                {detail.invoices.length === 0 ? (
                  <p className="p-8 text-center text-xs text-ink-muted">
                    No hay facturas emitidas para este cliente.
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
                          <tr key={inv.id} className="hover:bg-surface-hover">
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

            {detailTab === 'portal' && (
              <div className="animate-view-in">
                <ClientPortalPanel
                  clientId={detail.client.id}
                  clientName={detail.client.name}
                  onNotify={onNotify}
                />
              </div>
            )}
          </>
        )}

        <ClientFormModal
          open={modalOpen}
          onClose={() => setModalOpen(false)}
          editing={Boolean(editingId)}
          form={form}
          setForm={setForm}
          conflicts={conflicts}
          saving={saving}
          onSubmit={handleSave}
        />
      </div>
    );
  }

  // Client Directory View
  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold text-ink">Clientes</h1>
          <p className="text-xs text-ink-muted mt-1">
            Directorio unificado con comprobación automática de conflicto de intereses al dar de alta.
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
            onClick={openCreateModal}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-accent text-accent-ink text-xs font-semibold hover:bg-accent-hover transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" /> Nuevo cliente
          </button>
        </div>
        <ImportModal
          open={importOpen}
          onClose={() => setImportOpen(false)}
          entity="clients"
          notify={onNotify}
          onImported={() => {
            void loadClients();
            onDataChanged();
          }}
        />
      </div>

      <div className="flex flex-col sm:flex-row sm:items-center gap-3">
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Buscar por nombre, NIF/CIF, correo o teléfono..."
          className="w-full sm:max-w-sm px-3.5 py-2 text-sm rounded-lg bg-surface border border-line text-ink placeholder:text-ink-muted focus:outline-none focus:border-accent"
        />
        <SlidingSegmented
          options={[
            { id: '', label: 'Todos' },
            { id: 'fisica', label: 'Particulares' },
            { id: 'juridica', label: 'Empresas' },
          ]}
          value={typeFilter}
          onChange={setTypeFilter}
        />
      </div>

      <div className="bg-surface border border-line rounded-xl overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-xs text-ink-muted">Cargando clientes...</div>
        ) : clients.length === 0 ? (
          <div className="p-10 text-center">
            <p className="text-sm font-medium text-ink">No se encontraron clientes</p>
            <p className="text-xs text-ink-muted mt-1">
              Ajusta los filtros o añade un nuevo cliente para empezar.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-line text-[11px] font-medium text-ink-muted">
                  <th className="px-5 py-3">Cliente</th>
                  <th className="px-4 py-3">NIF / CIF</th>
                  <th className="px-4 py-3">Contacto</th>
                  <th className="px-4 py-3 text-right">Asuntos</th>
                  <th className="px-4 py-3 text-right">Archivos</th>
                  <th className="px-4 py-3 text-right">Actualizado</th>
                  <th className="px-5 py-3 text-right w-24">Llamar</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line text-sm">
                {clients.map((c) => (
                  <tr
                    key={c.id}
                    onClick={() => onSelectClient(c.id)}
                    className="hover:bg-surface-hover transition-colors cursor-pointer group"
                  >
                    <td className="px-5 py-3.5">
                      <p className="font-medium text-ink">{c.name}</p>
                      <p className="text-xs text-ink-muted mt-0.5">
                        {c.type === 'juridica' ? 'Empresa' : 'Particular'}
                        {c.city ? ` · ${c.city}` : ''}
                      </p>
                    </td>
                    <td className="px-4 py-3.5 font-mono text-xs text-ink-secondary tabular-nums whitespace-nowrap">
                      {c.tax_id || '—'}
                    </td>
                    <td className="px-4 py-3.5">
                      <p className="text-xs text-ink-secondary">{c.email || '—'}</p>
                      <p className="font-mono text-xs text-ink-muted mt-0.5">{c.phone || ''}</p>
                    </td>
                    <td className="px-4 py-3.5 font-mono text-xs text-ink tabular-nums text-right">
                      {c.active_matter_count ?? 0} / {c.matter_count ?? 0}
                    </td>
                    <td className="px-4 py-3.5 font-mono text-xs text-ink-secondary tabular-nums text-right">
                      {c.document_count ?? 0}
                    </td>
                    <td className="px-4 py-3.5 font-mono text-xs text-ink-muted tabular-nums text-right whitespace-nowrap">
                      {formatDate(c.updated_at)}
                    </td>
                    <td className="px-5 py-3.5 text-right">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onStartCall({
                            clientId: c.id,
                            clientName: c.name,
                            phone: c.phone || '',
                          });
                        }}
                        className="inline-flex items-center justify-center p-2 rounded-lg border border-line text-accent hover:bg-accent hover:text-accent-ink hover:border-accent transition-colors"
                        title={`Llamar a ${c.name}`}
                        aria-label={`Llamar a ${c.name}`}
                      >
                        <PhoneCall className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <ClientFormModal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        editing={Boolean(editingId)}
        form={form}
        setForm={setForm}
        conflicts={conflicts}
        saving={saving}
        onSubmit={handleSave}
      />
    </div>
  );
}

interface ClientFormModalProps {
  open: boolean;
  onClose: () => void;
  editing: boolean;
  form: typeof EMPTY_CLIENT;
  setForm: React.Dispatch<React.SetStateAction<typeof EMPTY_CLIENT>>;
  conflicts: ConflictMatch[];
  saving: boolean;
  onSubmit: (e: React.FormEvent) => void;
}

function ClientFormModal({
  open,
  onClose,
  editing,
  form,
  setForm,
  conflicts,
  saving,
  onSubmit,
}: ClientFormModalProps) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editing ? 'Editar ficha de cliente' : 'Nuevo cliente'}
      subtitle="Los datos se contrastan automáticamente frente a partes contrarias y clientes existentes."
      size="lg"
    >
      <form onSubmit={onSubmit} className="space-y-4">
        {conflicts.length > 0 && (
          <div className="p-3.5 rounded-lg border border-status-danger/40 bg-status-danger/5 space-y-1.5">
            <p className="text-xs font-semibold text-status-danger flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              Posible conflicto de intereses detectado ({conflicts.length})
            </p>
            <ul className="space-y-1 text-xs text-ink-secondary">
              {conflicts.slice(0, 3).map((m, idx) => (
                <li key={idx}>
                  <span className="font-medium text-ink">{m.matched_value}</span> — {m.reason}
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="grid sm:grid-cols-3 gap-3.5">
          <div>
            <label className="block text-xs font-medium text-ink-secondary mb-1.5">Tipo</label>
            <Select
              value={form.type}
              onChange={(val) => setForm((p) => ({ ...p, type: val as 'fisica' | 'juridica' }))}
              ariaLabel="Tipo de cliente"
              options={[
                { value: 'fisica', label: 'Persona física' },
                { value: 'juridica', label: 'Persona jurídica' },
              ]}
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-ink-secondary mb-1.5">
              Nombre completo o razón social *
            </label>
            <input
              type="text"
              required
              value={form.name}
              onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
              className="w-full px-3 py-2 text-sm rounded-lg bg-canvas border border-line text-ink focus:outline-none focus:border-accent"
            />
          </div>
        </div>

        <div className="grid sm:grid-cols-3 gap-3.5">
          <div>
            <label className="block text-xs font-medium text-ink-secondary mb-1.5">NIF / CIF</label>
            <input
              type="text"
              value={form.tax_id}
              onChange={(e) => setForm((p) => ({ ...p, tax_id: e.target.value }))}
              placeholder="Ej. B91000000"
              className="w-full px-3 py-2 text-sm font-mono rounded-lg bg-canvas border border-line text-ink focus:outline-none focus:border-accent"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-ink-secondary mb-1.5">Correo</label>
            <input
              type="email"
              value={form.email}
              onChange={(e) => setForm((p) => ({ ...p, email: e.target.value }))}
              className="w-full px-3 py-2 text-sm rounded-lg bg-canvas border border-line text-ink focus:outline-none focus:border-accent"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-ink-secondary mb-1.5">Teléfono</label>
            <input
              type="text"
              value={form.phone}
              onChange={(e) => setForm((p) => ({ ...p, phone: e.target.value }))}
              className="w-full px-3 py-2 text-sm font-mono rounded-lg bg-canvas border border-line text-ink focus:outline-none focus:border-accent"
            />
          </div>
        </div>

        <div className="grid sm:grid-cols-3 gap-3.5">
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-ink-secondary mb-1.5">Dirección</label>
            <input
              type="text"
              value={form.address}
              onChange={(e) => setForm((p) => ({ ...p, address: e.target.value }))}
              className="w-full px-3 py-2 text-sm rounded-lg bg-canvas border border-line text-ink focus:outline-none focus:border-accent"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-ink-secondary mb-1.5">Ciudad</label>
            <input
              type="text"
              value={form.city}
              onChange={(e) => setForm((p) => ({ ...p, city: e.target.value }))}
              className="w-full px-3 py-2 text-sm rounded-lg bg-canvas border border-line text-ink focus:outline-none focus:border-accent"
            />
          </div>
        </div>

        {form.type === 'juridica' && (
          <div>
            <label className="block text-xs font-medium text-ink-secondary mb-1.5">
              Persona de contacto
            </label>
            <input
              type="text"
              value={form.contact_person}
              onChange={(e) => setForm((p) => ({ ...p, contact_person: e.target.value }))}
              className="w-full px-3 py-2 text-sm rounded-lg bg-canvas border border-line text-ink focus:outline-none focus:border-accent"
            />
          </div>
        )}

        <div>
          <label className="block text-xs font-medium text-ink-secondary mb-1.5">
            Notas internas
          </label>
          <textarea
            rows={3}
            value={form.notes}
            onChange={(e) => setForm((p) => ({ ...p, notes: e.target.value }))}
            className="w-full px-3 py-2 text-sm rounded-lg bg-canvas border border-line text-ink focus:outline-none focus:border-accent"
          />
        </div>

        <div className="flex items-center justify-end gap-2.5 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg border border-line text-xs font-medium text-ink-secondary hover:text-ink hover:bg-surface-hover transition-colors"
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={saving}
            className="px-4 py-2 rounded-lg bg-accent text-accent-ink text-xs font-semibold hover:bg-accent-hover transition-colors disabled:opacity-60"
          >
            {saving ? 'Guardando...' : editing ? 'Guardar cambios' : 'Crear cliente'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
