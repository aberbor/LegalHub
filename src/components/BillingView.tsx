import React, { useEffect, useMemo, useState } from 'react';
import { Plus, Printer, Trash2, Eye } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { formatCurrency, formatDate } from '../lib/format';
import { Modal } from './Modal';
import { SlidingSegmented } from './SlidingControls';
import { Select } from './Select';
import type { Client, Invoice, InvoiceLine, InvoiceStatus, Matter, NotifyFn } from '../types';

interface BillingViewProps {
  onNotify: NotifyFn;
  onDataChanged: () => void;
}

export function BillingView({ onNotify, onDataChanged }: BillingViewProps) {
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [clients, setClients] = useState<Client[]>([]);
  const [matters, setMatters] = useState<Matter[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState('');

  const [createOpen, setCreateOpen] = useState(false);
  const [clientId, setClientId] = useState('');
  const [matterId, setMatterId] = useState('');
  const [concept, setConcept] = useState('');
  const [issueDate, setIssueDate] = useState(new Date().toISOString().slice(0, 10));
  const [dueDate, setDueDate] = useState(
    new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10),
  );
  const [vatRate, setVatRate] = useState(21);
  const [irpfRate, setIrpfRate] = useState(15);
  const [advancePayment, setAdvancePayment] = useState(0);
  const [status, setStatus] = useState<InvoiceStatus>('emitida');
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<InvoiceLine[]>([
    { description: 'Honorarios dirección letrada', type: 'honorario', quantity: 1, unit_price: 900 },
  ]);
  const [saving, setSaving] = useState(false);

  const [previewInvoice, setPreviewInvoice] = useState<Invoice | null>(null);
  const [qrInfo, setQrInfo] = useState<{
    qr_data_url: string;
    integrity_hash: string;
    chain_index: number;
  } | null>(null);

  useEffect(() => {
    if (!previewInvoice || previewInvoice.status === 'borrador') {
      setQrInfo(null);
      return;
    }
    let cancelled = false;
    apiRequest<{ qr_data_url: string; integrity_hash: string; chain_index: number }>(
      `/api/invoices/${previewInvoice.id}/qr`,
    )
      .then((res) => {
        if (!cancelled) setQrInfo(res);
      })
      .catch(() => {
        if (!cancelled) setQrInfo(null);
      });
    return () => {
      cancelled = true;
    };
  }, [previewInvoice]);

  const loadData = async () => {
    setLoading(true);
    try {
      const qs = statusFilter ? `?status=${encodeURIComponent(statusFilter)}` : '';
      const [iRes, cRes, mRes] = await Promise.all([
        apiRequest<{ invoices: Invoice[] }>(`/api/invoices${qs}`),
        apiRequest<{ clients: Client[] }>('/api/clients'),
        apiRequest<{ matters: Matter[] }>('/api/matters'),
      ]);
      setInvoices(iRes.invoices);
      setClients(cRes.clients);
      setMatters(mRes.matters);
    } catch (err: any) {
      onNotify('danger', 'Error al cargar facturación', err?.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [statusFilter]);

  const previewTotals = useMemo(() => {
    const fees = lines
      .filter((l) => l.type === 'honorario')
      .reduce((acc, l) => acc + (Number(l.quantity) || 0) * (Number(l.unit_price) || 0), 0);
    const expenses = lines
      .filter((l) => l.type === 'suplido')
      .reduce((acc, l) => acc + (Number(l.quantity) || 0) * (Number(l.unit_price) || 0), 0);
    const vat = +(fees * ((Number(vatRate) || 0) / 100)).toFixed(2);
    const irpf = +(fees * ((Number(irpfRate) || 0) / 100)).toFixed(2);
    const total = +(fees + vat - irpf + expenses - (Number(advancePayment) || 0)).toFixed(2);
    return { fees, expenses, vat, irpf, total };
  }, [lines, vatRate, irpfRate, advancePayment]);

  const summary = useMemo(() => {
    return invoices.reduce(
      (acc, inv) => {
        if (inv.status === 'cobrada') acc.cobrada += inv.total_amount;
        if (inv.status === 'emitida' || inv.status === 'vencida') acc.pendiente += inv.total_amount;
        if (inv.status === 'vencida') acc.vencida += inv.total_amount;
        return acc;
      },
      { cobrada: 0, pendiente: 0, vencida: 0 },
    );
  }, [invoices]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await apiRequest<{ invoice: Invoice }>('/api/invoices', {
        method: 'POST',
        body: JSON.stringify({
          client_id: Number(clientId),
          matter_id: matterId ? Number(matterId) : null,
          concept: concept.trim(),
          issue_date: issueDate,
          due_date: dueDate,
          lines,
          vat_rate: Number(vatRate),
          irpf_rate: Number(irpfRate),
          advance_payment: Number(advancePayment) || 0,
          status,
          notes: notes.trim(),
        }),
      });
      setCreateOpen(false);
      setPreviewInvoice(res.invoice);
      onNotify('ok', 'Minuta creada', res.invoice.invoice_number, {
        label: 'Ver factura',
        onClick: () => setPreviewInvoice(res.invoice),
      });
      await loadData();
      onDataChanged();
    } catch (err: any) {
      onNotify('danger', 'No se pudo emitir la factura', err?.message);
    } finally {
      setSaving(false);
    }
  };

  const handleStatusChange = async (inv: Invoice, next: InvoiceStatus) => {
    try {
      const res = await apiRequest<{ invoice: Invoice }>(`/api/invoices/${inv.id}`, {
        method: 'PUT',
        body: JSON.stringify({ status: next }),
      });
      setInvoices((prev) => prev.map((i) => (i.id === inv.id ? res.invoice : i)));
      if (previewInvoice?.id === inv.id) setPreviewInvoice(res.invoice);
      onDataChanged();
    } catch (err: any) {
      onNotify('danger', 'Error al actualizar estado', err?.message);
    }
  };

  const handleDelete = async (id: number) => {
    try {
      await apiRequest(`/api/invoices/${id}`, { method: 'DELETE' });
      setInvoices((prev) => prev.filter((i) => i.id !== id));
      if (previewInvoice?.id === id) setPreviewInvoice(null);
      onNotify('ok', 'Factura eliminada');
      onDataChanged();
    } catch (err: any) {
      onNotify('danger', 'Error al eliminar factura', err?.message);
    }
  };

  const updateLine = (idx: number, patch: Partial<InvoiceLine>) => {
    setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, ...patch } : l)));
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 no-print">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold text-ink">
            Facturación
          </h1>
          <p className="text-xs text-ink-muted mt-1">
            Minutas de honorarios, suplidos exentos, IVA, retención de IRPF y provisiones de fondos.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setClientId(clients[0] ? String(clients[0].id) : '');
            setMatterId('');
            setConcept('');
            setIrpfRate(clients[0]?.type === 'juridica' ? 15 : 0);
            setAdvancePayment(0);
            setNotes('');
            setLines([
              {
                description: 'Honorarios profesionales',
                type: 'honorario',
                quantity: 1,
                unit_price: 900,
              },
            ]);
            setCreateOpen(true);
          }}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-accent text-accent-ink text-xs font-semibold hover:bg-accent-hover transition-colors whitespace-nowrap shrink-0"
        >
          <Plus className="w-3.5 h-3.5" /> Nueva minuta
        </button>
      </div>

      {/* Fiscal KPI row */}
      <section className="grid grid-cols-1 sm:grid-cols-3 bg-surface border border-line rounded-xl divide-y sm:divide-y-0 sm:divide-x divide-line overflow-hidden no-print">
        <div className="p-5">
          <p className="text-xs text-ink-muted">Total cobrado</p>
          <p className="font-mono text-2xl font-medium text-status-ok tabular-nums mt-1.5">
            {formatCurrency(summary.cobrada)}
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs text-ink-muted">Pendiente de cobro</p>
          <p className="font-mono text-2xl font-medium text-ink tabular-nums mt-1.5">
            {formatCurrency(summary.pendiente)}
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs text-ink-muted">Importe vencido</p>
          <p className="font-mono text-2xl font-medium text-status-danger tabular-nums mt-1.5">
            {formatCurrency(summary.vencida)}
          </p>
        </div>
      </section>

      <SlidingSegmented
        options={[
          { id: '', label: 'Todas' },
          { id: 'borrador', label: 'Borradores' },
          { id: 'emitida', label: 'Emitidas' },
          { id: 'cobrada', label: 'Cobradas' },
          { id: 'vencida', label: 'Vencidas' },
        ]}
        value={statusFilter}
        onChange={setStatusFilter}
        className="no-print"
      />

      <div className="bg-surface border border-line rounded-xl overflow-hidden no-print">
        {loading ? (
          <div className="p-8 text-center text-xs text-ink-muted">Cargando facturas...</div>
        ) : invoices.length === 0 ? (
          <div className="p-10 text-center text-xs text-ink-muted">
            No hay facturas en este filtro.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-line text-[11px] font-medium text-ink-muted">
                  <th className="px-5 py-3">N.º</th>
                  <th className="px-4 py-3">Cliente / Concepto</th>
                  <th className="px-4 py-3">Emisión</th>
                  <th className="px-4 py-3 text-right">Base + IVA</th>
                  <th className="px-4 py-3 text-right">IRPF</th>
                  <th className="px-4 py-3 text-right">Líquido</th>
                  <th className="px-4 py-3">Estado</th>
                  <th className="px-5 py-3 text-right">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line text-sm">
                {invoices.map((inv) => (
                  <tr key={inv.id} className="hover:bg-surface-hover">
                    <td className="px-5 py-3.5 font-mono text-xs text-accent whitespace-nowrap">
                      {inv.invoice_number}
                    </td>
                    <td className="px-4 py-3.5 max-w-xs">
                      <p className="font-medium text-ink truncate">{inv.client_name}</p>
                      <p className="text-xs text-ink-muted truncate mt-0.5">{inv.concept}</p>
                    </td>
                    <td className="px-4 py-3.5 font-mono text-xs text-ink-muted tabular-nums whitespace-nowrap">
                      {formatDate(inv.issue_date)}
                    </td>
                    <td className="px-4 py-3.5 font-mono text-xs text-ink-secondary tabular-nums text-right whitespace-nowrap">
                      {formatCurrency(inv.subtotal_fees + inv.vat_amount)}
                    </td>
                    <td className="px-4 py-3.5 font-mono text-xs text-ink-muted tabular-nums text-right whitespace-nowrap">
                      {inv.irpf_amount > 0 ? `-${formatCurrency(inv.irpf_amount)}` : '—'}
                    </td>
                    <td className="px-4 py-3.5 font-mono text-xs font-medium text-ink tabular-nums text-right whitespace-nowrap">
                      {formatCurrency(inv.total_amount)}
                    </td>
                    <td className="px-4 py-3.5">
                      <Select
                        value={inv.status}
                        onChange={(val) => handleStatusChange(inv, val as InvoiceStatus)}
                        size="sm"
                        className="w-28"
                        ariaLabel="Estado de factura"
                        options={[
                          { value: 'borrador', label: 'Borrador' },
                          { value: 'emitida', label: 'Emitida' },
                          { value: 'cobrada', label: 'Cobrada' },
                          { value: 'vencida', label: 'Vencida' },
                        ]}
                      />
                    </td>
                    <td className="px-5 py-3.5 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => setPreviewInvoice(inv)}
                        className="p-1.5 rounded-md text-ink-muted hover:text-ink hover:bg-surface-elevated transition-colors"
                        title="Ver / Imprimir minuta"
                      >
                        <Eye className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(inv.id)}
                        className="p-1.5 rounded-md text-ink-muted hover:text-status-danger hover:bg-surface-elevated transition-colors"
                        title="Eliminar"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Create Invoice Modal */}
      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Nueva minuta / factura"
        subtitle="El total, IVA, retención de IRPF y suplidos se recalculan de forma exacta en el servidor."
        size="xl"
      >
        <form onSubmit={handleCreate} className="space-y-4">
          <div className="grid sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-medium text-ink-secondary mb-1.5">
                Cliente *
              </label>
              <Select
                required
                value={clientId}
                onChange={(nextId) => {
                  setClientId(nextId);
                  const found = clients.find((c) => String(c.id) === nextId);
                  if (found) setIrpfRate(found.type === 'juridica' ? 15 : 0);
                }}
                placeholder="Selecciona cliente..."
                ariaLabel="Cliente de la factura"
                options={[
                  { value: '', label: 'Selecciona cliente...' },
                  ...clients.map((c) => ({
                    value: String(c.id),
                    label: `${c.name} (${c.type === 'juridica' ? 'IRPF 15%' : 'Particular'})`,
                  })),
                ]}
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-ink-secondary mb-1.5">
                Expediente (opcional)
              </label>
              <Select
                value={matterId}
                onChange={setMatterId}
                ariaLabel="Expediente de la factura"
                options={[
                  { value: '', label: 'Sin expediente' },
                  ...matters
                    .filter((m) => !clientId || String(m.client_id) === clientId)
                    .map((m) => ({
                      value: String(m.id),
                      label: `${m.code} — ${m.title}`,
                    })),
                ]}
              />
            </div>
          </div>

          <div className="grid sm:grid-cols-3 gap-3.5">
            <div className="sm:col-span-1">
              <label className="block text-xs font-medium text-ink-secondary mb-1.5">
                Fecha emisión
              </label>
              <input
                type="date"
                required
                value={issueDate}
                onChange={(e) => setIssueDate(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono rounded-lg bg-canvas border border-line text-ink focus:outline-none focus:border-accent"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-ink-secondary mb-1.5">
                Vencimiento
              </label>
              <input
                type="date"
                required
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono rounded-lg bg-canvas border border-line text-ink focus:outline-none focus:border-accent"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-ink-secondary mb-1.5">
                Estado inicial
              </label>
              <Select
                value={status}
                onChange={(val) => setStatus(val as InvoiceStatus)}
                ariaLabel="Estado inicial"
                options={[
                  { value: 'borrador', label: 'Borrador' },
                  { value: 'emitida', label: 'Emitida' },
                  { value: 'cobrada', label: 'Cobrada' },
                ]}
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-ink-secondary mb-1.5">
              Concepto principal *
            </label>
            <input
              type="text"
              required
              value={concept}
              onChange={(e) => setConcept(e.target.value)}
              placeholder="Ej. Honorarios dirección letrada procedimiento ordinario"
              className="w-full px-3 py-2 text-sm rounded-lg bg-canvas border border-line text-ink focus:outline-none focus:border-accent"
            />
          </div>

          <div className="space-y-2.5">
            <div className="flex items-center justify-between">
              <p className="text-xs font-medium text-ink-secondary">Líneas de la minuta</p>
              <button
                type="button"
                onClick={() =>
                  setLines((prev) => [
                    ...prev,
                    { description: '', type: 'honorario', quantity: 1, unit_price: 0 },
                  ])
                }
                className="text-xs font-medium text-accent hover:underline"
              >
                + Añadir línea
              </button>
            </div>
            {lines.map((line, idx) => (
              <div key={idx} className="grid sm:grid-cols-12 gap-2 items-center">
                <input
                  type="text"
                  required
                  value={line.description}
                  onChange={(e) => updateLine(idx, { description: e.target.value })}
                  placeholder="Concepto de la partida"
                  className="sm:col-span-5 px-3 py-2 text-xs rounded-lg bg-canvas border border-line text-ink focus:outline-none focus:border-accent"
                />
                <Select
                  value={line.type}
                  onChange={(val) =>
                    updateLine(idx, { type: val as 'honorario' | 'suplido' })
                  }
                  size="sm"
                  className="sm:col-span-3"
                  ariaLabel="Tipo de partida"
                  options={[
                    { value: 'honorario', label: 'Honorario (IVA/IRPF)' },
                    { value: 'suplido', label: 'Suplido (exento)' },
                  ]}
                />
                <input
                  type="number"
                  min="0"
                  step="0.5"
                  value={line.quantity}
                  onChange={(e) => updateLine(idx, { quantity: Number(e.target.value) })}
                  className="sm:col-span-1 px-2 py-2 text-xs font-mono tabular-nums rounded-lg bg-canvas border border-line text-ink focus:outline-none focus:border-accent"
                  title="Cantidad"
                />
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={line.unit_price}
                  onChange={(e) => updateLine(idx, { unit_price: Number(e.target.value) })}
                  className="sm:col-span-2 px-2.5 py-2 text-xs font-mono tabular-nums rounded-lg bg-canvas border border-line text-ink focus:outline-none focus:border-accent"
                  title="Precio unitario €"
                />
                <button
                  type="button"
                  disabled={lines.length === 1}
                  onClick={() => setLines((prev) => prev.filter((_, i) => i !== idx))}
                  className="sm:col-span-1 p-1.5 text-ink-muted hover:text-status-danger disabled:opacity-30 flex justify-center"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>

          <div className="grid sm:grid-cols-3 gap-3.5 pt-2 border-t border-line">
            <div>
              <label className="block text-xs font-medium text-ink-secondary mb-1.5">IVA (%)</label>
              <Select
                value={String(vatRate)}
                onChange={(val) => setVatRate(Number(val))}
                mono
                ariaLabel="Porcentaje de IVA"
                options={[
                  { value: '21', label: '21% (general)' },
                  { value: '10', label: '10% (reducido)' },
                  { value: '0', label: '0% (exento)' },
                ]}
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-ink-secondary mb-1.5">IRPF (%)</label>
              <Select
                value={String(irpfRate)}
                onChange={(val) => setIrpfRate(Number(val))}
                mono
                ariaLabel="Porcentaje de IRPF"
                options={[
                  { value: '0', label: '0% (particular)' },
                  { value: '7', label: '7% (inicio actividad)' },
                  { value: '15', label: '15% (general empresas)' },
                ]}
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-ink-secondary mb-1.5">
                Provisión previa descontada (€)
              </label>
              <input
                type="number"
                min="0"
                step="0.01"
                value={advancePayment}
                onChange={(e) => setAdvancePayment(Number(e.target.value))}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums rounded-lg bg-canvas border border-line text-ink focus:outline-none focus:border-accent"
              />
            </div>
          </div>

          <div className="bg-canvas border border-line rounded-lg p-4 grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs">
            <div>
              <p className="text-ink-muted">Base honorarios</p>
              <p className="font-mono text-ink tabular-nums mt-0.5">{formatCurrency(previewTotals.fees)}</p>
            </div>
            <div>
              <p className="text-ink-muted">IVA ({vatRate}%)</p>
              <p className="font-mono text-ink tabular-nums mt-0.5">+{formatCurrency(previewTotals.vat)}</p>
            </div>
            <div>
              <p className="text-ink-muted">IRPF ({irpfRate}%)</p>
              <p className="font-mono text-ink tabular-nums mt-0.5">-{formatCurrency(previewTotals.irpf)}</p>
            </div>
            <div>
              <p className="text-ink-muted">Suplidos</p>
              <p className="font-mono text-ink tabular-nums mt-0.5">+{formatCurrency(previewTotals.expenses)}</p>
            </div>
            <div>
              <p className="text-ink-muted font-medium">Líquido total</p>
              <p className="font-mono text-sm font-semibold text-accent tabular-nums mt-0.5">
                {formatCurrency(previewTotals.total)}
              </p>
            </div>
          </div>

          <div className="flex justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={() => setCreateOpen(false)}
              className="px-4 py-2 rounded-lg border border-line text-xs font-medium text-ink-secondary hover:text-ink"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-lg bg-accent text-accent-ink text-xs font-semibold hover:bg-accent-hover disabled:opacity-60"
            >
              {saving ? 'Guardando...' : 'Guardar factura'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Printable Invoice Preview Modal */}
      <Modal
        open={Boolean(previewInvoice)}
        onClose={() => setPreviewInvoice(null)}
        title={`Minuta ${previewInvoice?.invoice_number || ''}`}
        size="lg"
      >
        {previewInvoice && (
          <div className="space-y-6">
            <div className="print-only-area bg-canvas border border-line rounded-xl p-6 space-y-6">
              <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 border-b border-line pb-5">
                <div>
                  <p className="font-display text-2xl font-semibold text-ink">LegalHub</p>
                  <p className="text-xs text-ink-muted mt-1">
                    Despacho Jurídico (Datos ficticios de demostración)
                  </p>
                  <p className="text-xs text-ink-muted">Av. de la Constitución 20 · Sevilla</p>
                </div>
                <div className="sm:text-right">
                  <p className="font-mono text-lg font-medium text-accent">
                    Factura {previewInvoice.invoice_number}
                  </p>
                  <p className="text-xs text-ink-muted mt-1 font-mono tabular-nums">
                    Emisión: {formatDate(previewInvoice.issue_date)}
                  </p>
                  <p className="text-xs text-ink-muted font-mono tabular-nums">
                    Vencimiento: {formatDate(previewInvoice.due_date)}
                  </p>
                </div>
              </div>

              <div className="grid sm:grid-cols-2 gap-4 text-xs">
                <div>
                  <p className="text-ink-muted font-medium">Facturado a</p>
                  <p className="text-sm font-semibold text-ink mt-1">
                    {previewInvoice.client_name}
                  </p>
                  <p className="font-mono text-ink-secondary mt-0.5">
                    {previewInvoice.client_tax_id || 'Sin NIF/CIF'}
                  </p>
                  {previewInvoice.client_address && (
                    <p className="text-ink-muted mt-0.5">{previewInvoice.client_address}</p>
                  )}
                </div>
                <div>
                  <p className="text-ink-muted font-medium">Asunto / Expediente</p>
                  <p className="text-ink mt-1">{previewInvoice.concept}</p>
                  {previewInvoice.matter_code && (
                    <p className="font-mono text-ink-muted mt-0.5">{previewInvoice.matter_code}</p>
                  )}
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-line text-ink-muted">
                      <th className="py-2 pr-3">Concepto</th>
                      <th className="py-2 pr-3">Tipo</th>
                      <th className="py-2 text-right pr-3">Cant.</th>
                      <th className="py-2 text-right">Importe</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {previewInvoice.lines.map((line, i) => (
                      <tr key={i}>
                        <td className="py-2.5 pr-3 text-ink">{line.description}</td>
                        <td className="py-2.5 pr-3 text-ink-muted capitalize">{line.type}</td>
                        <td className="py-2.5 pr-3 text-right font-mono tabular-nums">{line.quantity}</td>
                        <td className="py-2.5 text-right font-mono tabular-nums text-ink">
                          {formatCurrency(line.quantity * line.unit_price)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="pt-4 border-t border-line max-w-xs ml-auto space-y-1.5 text-xs">
                <div className="flex justify-between">
                  <span className="text-ink-muted">Base imponible honorarios</span>
                  <span className="font-mono tabular-nums">{formatCurrency(previewInvoice.subtotal_fees)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-ink-muted">IVA ({previewInvoice.vat_rate}%)</span>
                  <span className="font-mono tabular-nums">+{formatCurrency(previewInvoice.vat_amount)}</span>
                </div>
                {previewInvoice.irpf_amount > 0 && (
                  <div className="flex justify-between">
                    <span className="text-ink-muted">Retención IRPF ({previewInvoice.irpf_rate}%)</span>
                    <span className="font-mono tabular-nums">-{formatCurrency(previewInvoice.irpf_amount)}</span>
                  </div>
                )}
                {previewInvoice.subtotal_expenses > 0 && (
                  <div className="flex justify-between">
                    <span className="text-ink-muted">Suplidos exentos</span>
                    <span className="font-mono tabular-nums">+{formatCurrency(previewInvoice.subtotal_expenses)}</span>
                  </div>
                )}
                {previewInvoice.advance_payment > 0 && (
                  <div className="flex justify-between">
                    <span className="text-ink-muted">Provisión previa descontada</span>
                    <span className="font-mono tabular-nums">-{formatCurrency(previewInvoice.advance_payment)}</span>
                  </div>
                )}
                <div className="flex justify-between pt-2 border-t border-line text-sm font-semibold text-ink">
                  <span>Total líquido a percibir</span>
                  <span className="font-mono tabular-nums text-accent">
                    {formatCurrency(previewInvoice.total_amount)}
                  </span>
                </div>
              </div>

              {qrInfo && (
                <div className="pt-4 border-t border-line flex items-center gap-4 text-[11px] text-ink-muted">
                  <img
                    src={qrInfo.qr_data_url}
                    alt="Código QR Veri*factu"
                    className="w-20 h-20 rounded border border-line bg-white p-1 shrink-0"
                  />
                  <div className="space-y-1 min-w-0">
                    <div className="font-semibold text-ink">
                      Registro de integridad Veri*factu (#{qrInfo.chain_index})
                    </div>
                    <div className="font-mono text-[10px] break-all">
                      SHA-256: {qrInfo.integrity_hash.slice(0, 32)}…
                    </div>
                    <div>
                      Huella encadenada localmente. La remisión telemática a la AEAT requiere un
                      certificado digital homologado externo.
                    </div>
                  </div>
                </div>
              )}
            </div>

            <div className="flex justify-end gap-2.5 no-print">
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-accent text-accent-ink text-xs font-semibold hover:bg-accent-hover"
              >
                <Printer className="w-3.5 h-3.5" /> Imprimir / Guardar PDF
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
