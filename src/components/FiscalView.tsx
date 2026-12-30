import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CalendarPlus,
  CheckCircle2,
  Download,
  ExternalLink,
  Landmark,
  Loader2,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { apiRequest, getAuthToken } from '../lib/api';
import type { FiscalSummaryResponse, NotifyFn } from '../types';
import { SlidingSegmented, SlidingTabs } from './SlidingControls';
import { Select } from './Select';
import { Modal } from './Modal';

interface ExpenseRow {
  id: number;
  vendor_name: string;
  vendor_tax_id: string;
  invoice_number: string;
  issue_date: string;
  category: string;
  base_amount: number;
  vat_rate: number;
  vat_amount: number;
  irpf_rate: number;
  irpf_amount: number;
  total_amount: number;
  deductible: number;
  document_id: number | null;
  document_name?: string | null;
  notes: string;
}

interface ChainResponse {
  valid: boolean;
  total_chained: number;
  broken_ids: number[];
  latest_hash: string;
  records: Array<{
    id: number;
    invoice_number: string;
    issue_date: string;
    total_amount: number;
    chain_index: number;
    prev_hash: string;
    integrity_hash: string;
  }>;
}

interface FiscalViewProps {
  notify: NotifyFn;
  onTaskCreated: () => void;
}

const fmtEur = (n: number) =>
  new Intl.NumberFormat('es-ES', { style: 'currency', currency: 'EUR' }).format(Number(n) || 0);

const CATEGORIES = [
  'Software y bases jurídicas',
  'Suministros y oficina',
  'Peritos y procuradores',
  'Desplazamientos',
  'Colegiación y seguros',
  'Alquiler',
  'Otros',
];

export function FiscalView({ notify, onTaskCreated }: FiscalViewProps) {
  const [tab, setTab] = useState<'modelos' | 'gastos' | 'verifactu' | 'calendario'>('modelos');
  const [year, setYear] = useState(() => new Date().getFullYear());
  const [quarter, setQuarter] = useState<'1T' | '2T' | '3T' | '4T' | 'ANUAL'>('ANUAL');
  const [summary, setSummary] = useState<FiscalSummaryResponse | null>(null);
  const [expenses, setExpenses] = useState<ExpenseRow[]>([]);
  const [chain, setChain] = useState<ChainResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [forbiddenMsg, setForbiddenMsg] = useState<string | null>(null);
  const [expenseModal, setExpenseModal] = useState(false);
  const [extracting, setExtracting] = useState(false);
  const [savingExpense, setSavingExpense] = useState(false);
  const [rebuildingChain, setRebuildingChain] = useState(false);
  const ocrInputRef = useRef<HTMLInputElement>(null);

  const [form, setForm] = useState({
    vendor_name: '',
    vendor_tax_id: '',
    invoice_number: '',
    issue_date: new Date().toISOString().slice(0, 10),
    category: 'Software y bases jurídicas',
    base_amount: '',
    vat_rate: '21',
    irpf_rate: '0',
    deductible: true,
    document_id: null as number | null,
    notes: '',
  });

  const loadAll = useCallback(async () => {
    setLoading(true);
    setForbiddenMsg(null);
    try {
      const [sumRes, expRes, chainRes] = await Promise.all([
        apiRequest<FiscalSummaryResponse>(`/api/fiscal/summary?year=${year}&quarter=${quarter}`),
        apiRequest<{ expenses: ExpenseRow[] }>('/api/expenses'),
        apiRequest<ChainResponse>('/api/fiscal/chain'),
      ]);
      setSummary(sumRes);
      setExpenses(expRes.expenses);
      setChain(chainRes);
    } catch (err: any) {
      if (String(err?.message || '').toLowerCase().includes('rol')) {
        setForbiddenMsg(err.message);
      } else {
        notify('danger', 'No se pudo cargar el módulo fiscal', err?.message);
      }
    } finally {
      setLoading(false);
    }
  }, [year, quarter, notify]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleDownloadExport = async (format: 'csv' | 'json') => {
    try {
      const token = getAuthToken();
      const resp = await fetch(
        `/api/fiscal/export?year=${year}&quarter=${quarter}&format=${format}`,
        {
          credentials: 'include',
          headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        },
      );
      if (!resp.ok) throw new Error('No se pudo descargar el borrador.');
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `legalhub-aeat-${year}-${quarter}.${format}`;
      a.click();
      URL.revokeObjectURL(url);
      notify('ok', `Borrador ${format.toUpperCase()} descargado`, `${quarter} ${year}`);
    } catch (err: any) {
      notify('danger', 'Error en la exportación', err?.message);
    }
  };

  const handleExtractOcr = async (file: File | undefined) => {
    if (!file) return;
    setExtracting(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await apiRequest<{
        extracted: Record<string, any>;
        document_id: number;
      }>('/api/expenses/extract', { method: 'POST', body: fd });
      const ex = res.extracted;
      setForm({
        vendor_name: String(ex.vendor_name || ''),
        vendor_tax_id: String(ex.vendor_tax_id || ''),
        invoice_number: String(ex.invoice_number || ''),
        issue_date: /^\d{4}-\d{2}-\d{2}$/.test(String(ex.issue_date || ''))
          ? String(ex.issue_date)
          : new Date().toISOString().slice(0, 10),
        category: CATEGORIES.includes(ex.category) ? ex.category : 'Otros',
        base_amount: String(ex.base_amount ?? ''),
        vat_rate: String(ex.vat_rate ?? 21),
        irpf_rate: String(ex.irpf_rate ?? 0),
        deductible: true,
        document_id: res.document_id,
        notes: String(ex.notes || ''),
      });
      setExpenseModal(true);
      notify('ok', 'Factura recibida analizada', 'Revisa los importes antes de guardar.');
    } catch (err: any) {
      notify('danger', 'No se pudo leer la factura con IA', err?.message);
    } finally {
      setExtracting(false);
      if (ocrInputRef.current) ocrInputRef.current.value = '';
    }
  };

  const handleSaveExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingExpense(true);
    try {
      await apiRequest('/api/expenses', {
        method: 'POST',
        body: JSON.stringify({
          ...form,
          base_amount: Number(form.base_amount) || 0,
          vat_rate: Number(form.vat_rate) || 0,
          irpf_rate: Number(form.irpf_rate) || 0,
        }),
      });
      setExpenseModal(false);
      setForm({
        vendor_name: '',
        vendor_tax_id: '',
        invoice_number: '',
        issue_date: new Date().toISOString().slice(0, 10),
        category: 'Software y bases jurídicas',
        base_amount: '',
        vat_rate: '21',
        irpf_rate: '0',
        deductible: true,
        document_id: null,
        notes: '',
      });
      await loadAll();
      notify('ok', 'Gasto registrado', 'Actualizado en la previsión de modelos 303 / 130 / 111.');
    } catch (err: any) {
      notify('danger', 'No se pudo guardar el gasto', err?.message);
    } finally {
      setSavingExpense(false);
    }
  };

  const handleDeleteExpense = async (id: number) => {
    try {
      await apiRequest(`/api/expenses/${id}`, { method: 'DELETE' });
      await loadAll();
      notify('info', 'Gasto eliminado');
    } catch (err: any) {
      notify('danger', 'No se pudo eliminar', err?.message);
    }
  };

  const handleRebuildChain = async () => {
    setRebuildingChain(true);
    try {
      const res = await apiRequest<ChainResponse>('/api/fiscal/chain/rebuild', { method: 'POST' });
      setChain(res);
      notify(
        res.valid ? 'ok' : 'warn',
        res.valid ? 'Cadena SHA-256 íntegra' : 'Se detectaron inconsistencias',
        `${res.total_chained} factura(s) encadenada(s).`,
      );
    } catch (err: any) {
      notify('danger', 'No se pudo verificar la cadena', err?.message);
    } finally {
      setRebuildingChain(false);
    }
  };

  const handleAddCalendarTask = async (item: {
    model: string;
    label: string;
    period: string;
    due_date: string;
    description: string;
  }) => {
    try {
      await apiRequest('/api/tasks', {
        method: 'POST',
        body: JSON.stringify({
          title: `Presentar Modelo ${item.model} (${item.period})`,
          task_type: 'Plazo procesal',
          due_date: item.due_date,
          priority: 'alta',
          notes: item.description,
        }),
      });
      onTaskCreated();
      notify('ok', 'Hito fiscal añadido a la agenda', `${item.model} · ${item.due_date}`, {
        section: 'agenda',
        label: 'Ver agenda',
      });
    } catch (err: any) {
      notify('danger', 'No se pudo añadir a la agenda', err?.message);
    }
  };

  if (forbiddenMsg) {
    return (
      <div className="max-w-xl mx-auto mt-12 p-8 bg-surface border border-line rounded-xl text-center">
        <Landmark className="w-8 h-8 text-accent mx-auto mb-3" />
        <h1 className="text-lg font-semibold text-ink font-display">Acceso restringido</h1>
        <p className="text-sm text-ink-muted mt-1">{forbiddenMsg}</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-ink font-display">
            Fiscal y organismos públicos
          </h1>
          <p className="text-sm text-ink-muted mt-1">
            Previsión orientativa de modelos AEAT, gastos deducibles, registro de integridad
            Veri*factu y enlaces verificados a sedes oficiales.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleDownloadExport('csv')}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium border border-line-strong bg-surface text-ink hover:border-accent transition-colors"
          >
            <Download className="w-3.5 h-3.5 text-accent" />
            Exportar CSV
          </button>
          <button
            type="button"
            onClick={() => void handleDownloadExport('json')}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium border border-line bg-surface text-ink-secondary hover:text-ink transition-colors"
          >
            JSON
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-4">
        <SlidingTabs
          tabs={[
            { id: 'modelos', label: 'Modelos AEAT' },
            { id: 'gastos', label: 'Gastos e IA' },
            { id: 'verifactu', label: 'Veri*factu' },
            { id: 'calendario', label: 'Calendario fiscal y Sedes' },
          ]}
          activeId={tab}
          onChange={setTab}
        />

        {tab === 'modelos' && (
          <div className="flex flex-wrap items-center gap-2 max-w-full">
            <Select
              size="sm"
              value={String(year)}
              onChange={(v) => setYear(Number(v))}
              options={[year - 1, year, year + 1].map((y) => ({
                value: String(y),
                label: String(y),
              }))}
              className="w-24"
            />
            <SlidingSegmented
              options={[
                { id: '1T', label: '1T' },
                { id: '2T', label: '2T' },
                { id: '3T', label: '3T' },
                { id: '4T', label: '4T' },
                { id: 'ANUAL', label: 'Anual' },
              ]}
              value={quarter}
              onChange={setQuarter}
            />
          </div>
        )}
      </div>

      {loading && !summary ? (
        <div className="p-12 text-center text-sm text-ink-muted">Calculando datos fiscales…</div>
      ) : null}

      {/* TAB 1: MODELOS AEAT */}
      {tab === 'modelos' && summary && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 md:grid-cols-3 border border-line bg-surface rounded-xl divide-y md:divide-y-0 md:divide-x divide-line">
            <div className="p-5">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-accent">
                Modelo 303 · IVA
              </div>
              <div className="text-2xl font-semibold text-ink tabular-nums mt-2">
                {fmtEur(summary.modelo_303.resultado)}
              </div>
              <div className="mt-3 space-y-1 text-xs text-ink-muted tabular-nums">
                <div className="flex justify-between">
                  <span>IVA devengado (c. 03)</span>
                  <span className="text-ink-secondary">
                    {fmtEur(summary.modelo_303.casilla_03_cuota_devengada)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>IVA soportado (c. 29)</span>
                  <span className="text-ink-secondary">
                    {fmtEur(summary.modelo_303.casilla_29_cuota_soportada)}
                  </span>
                </div>
                <div className="flex justify-between pt-1 border-t border-line">
                  <span>Vencimiento ordinario</span>
                  <span>{summary.modelo_303.due_date}</span>
                </div>
              </div>
            </div>

            <div className="p-5">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-accent">
                Modelo 130 · IRPF (acumulado)
              </div>
              <div className="text-2xl font-semibold text-ink tabular-nums mt-2">
                {fmtEur(summary.modelo_130.resultado)}
              </div>
              <div className="mt-3 space-y-1 text-xs text-ink-muted tabular-nums">
                <div className="flex justify-between">
                  <span>Ingresos menos gastos</span>
                  <span className="text-ink-secondary">
                    {fmtEur(summary.modelo_130.rendimiento_neto)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span>Pago 20% − retenciones</span>
                  <span className="text-ink-secondary">
                    {fmtEur(summary.modelo_130.pago_20_por_ciento)} −{' '}
                    {fmtEur(summary.modelo_130.retenciones_soportadas_irpf)}
                  </span>
                </div>
                <div className="flex justify-between pt-1 border-t border-line">
                  <span>Vencimiento ordinario</span>
                  <span>{summary.modelo_130.due_date}</span>
                </div>
              </div>
            </div>

            <div className="p-5">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-accent">
                Modelo 111 · Retenciones
              </div>
              <div className="text-2xl font-semibold text-ink tabular-nums mt-2">
                {fmtEur(summary.modelo_111.cuota_ingresar)}
              </div>
              <div className="mt-3 space-y-1 text-xs text-ink-muted tabular-nums">
                <div className="flex justify-between">
                  <span>Perceptores</span>
                  <span className="text-ink-secondary">{summary.modelo_111.perceptores}</span>
                </div>
                <div className="flex justify-between">
                  <span>Base retenciones</span>
                  <span className="text-ink-secondary">
                    {fmtEur(summary.modelo_111.base_retenciones)}
                  </span>
                </div>
                <div className="flex justify-between pt-1 border-t border-line">
                  <span>Modelo 390 (anual IVA)</span>
                  <span className="text-ink-secondary">
                    {fmtEur(summary.modelo_390.resultado_anual)}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Pre-filing validation checks */}
          <section className="bg-surface border border-line rounded-xl p-5 space-y-3">
            <h2 className="text-sm font-semibold text-ink font-display">
              Validaciones previas y alertas (NIF/CIF y art. 27 LGT)
            </h2>
            <div className="divide-y divide-line">
              {summary.checks.map((c, idx) => (
                <div key={`${c.code}-${idx}`} className="py-3 flex items-start gap-3">
                  {c.severity === 'ok' ? (
                    <CheckCircle2 className="w-4 h-4 text-status-ok shrink-0 mt-0.5" />
                  ) : (
                    <AlertTriangle
                      className={`w-4 h-4 shrink-0 mt-0.5 ${
                        c.severity === 'danger' ? 'text-status-danger' : 'text-status-warn'
                      }`}
                    />
                  )}
                  <div className="text-xs">
                    <div className="font-medium text-ink">{c.message}</div>
                    {c.detail && <div className="text-ink-muted mt-0.5">{c.detail}</div>}
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Modelo 347 */}
          <section className="bg-surface border border-line rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-line flex items-center justify-between">
              <div>
                <h2 className="text-sm font-semibold text-ink font-display">
                  Modelo 347 · Terceros (&gt; 3.005,06 € anuales)
                </h2>
                <p className="text-xs text-ink-muted mt-0.5">
                  Clientes y proveedores que superan el umbral anual en {summary.year}.
                </p>
              </div>
            </div>
            {summary.modelo_347.length === 0 ? (
              <div className="p-6 text-xs text-ink-muted">
                Ningún tercero supera los 3.005,06 € acumulados en {summary.year}.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="border-b border-line text-ink-muted">
                    <tr>
                      <th className="text-left font-medium px-5 py-3">Entidad</th>
                      <th className="text-left font-medium px-5 py-3">NIF / CIF</th>
                      <th className="text-left font-medium px-5 py-3">Clave</th>
                      <th className="text-right font-medium px-5 py-3">Importe anual</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {summary.modelo_347.map((r, i) => (
                      <tr key={`${r.tax_id}-${i}`} className="hover:bg-surface-hover">
                        <td className="px-5 py-3 font-medium text-ink">{r.entity}</td>
                        <td className="px-5 py-3 font-mono text-ink-secondary">{r.tax_id || '—'}</td>
                        <td className="px-5 py-3 text-ink-muted">
                          {r.direction === 'emitida' ? 'Ventas / honorarios' : 'Compras / gastos'}
                        </td>
                        <td className="px-5 py-3 text-right font-semibold text-ink tabular-nums">
                          {fmtEur(r.annual_total)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <p className="text-[11px] text-ink-muted">
            Nota: estos resúmenes son borradores de cálculo interno basados en las facturas emitidas
            (no borradores) y gastos registrados. LegalHub no almacena certificados digitales ni
            presenta modelos automáticamente: la presentación final debe realizarse en la Sede
            Electrónica de la AEAT.
          </p>
        </div>
      )}

      {/* TAB 2: GASTOS E IA */}
      {tab === 'gastos' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-ink-muted">
              Registra facturas recibidas manualmente o extrae base, IVA e IRPF con IA desde un PDF
              o imagen.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <input
                ref={ocrInputRef}
                type="file"
                accept=".pdf,.png,.jpg,.jpeg,.webp"
                className="hidden"
                onChange={(e) => void handleExtractOcr(e.target.files?.[0])}
              />
              <button
                type="button"
                disabled={extracting}
                onClick={() => ocrInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium border border-line-strong bg-surface text-ink hover:border-accent transition-colors"
              >
                {extracting ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-accent" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5 text-accent" />
                )}
                Leer factura con IA
              </button>
              <button
                type="button"
                onClick={() => setExpenseModal(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium bg-accent text-accent-ink hover:bg-accent-hover transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                Nuevo gasto
              </button>
            </div>
          </div>

          <div className="bg-surface border border-line rounded-xl overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="border-b border-line text-ink-muted">
                <tr>
                  <th className="text-left font-medium px-5 py-3">Fecha</th>
                  <th className="text-left font-medium px-5 py-3">Proveedor</th>
                  <th className="text-left font-medium px-5 py-3">Categoría</th>
                  <th className="text-right font-medium px-5 py-3">Base</th>
                  <th className="text-right font-medium px-5 py-3">IVA</th>
                  <th className="text-right font-medium px-5 py-3">IRPF</th>
                  <th className="text-right font-medium px-5 py-3">Total</th>
                  <th className="w-10 px-3 py-3" />
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {expenses.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-5 py-8 text-center text-ink-muted">
                      Todavía no hay gastos registrados.
                    </td>
                  </tr>
                ) : (
                  expenses.map((exp) => (
                    <tr key={exp.id} className="hover:bg-surface-hover">
                      <td className="px-5 py-3 tabular-nums text-ink-secondary">{exp.issue_date}</td>
                      <td className="px-5 py-3">
                        <div className="font-medium text-ink">{exp.vendor_name}</div>
                        <div className="text-[11px] font-mono text-ink-muted">
                          {exp.vendor_tax_id || 'Sin NIF'}
                          {exp.invoice_number ? ` · ${exp.invoice_number}` : ''}
                        </div>
                      </td>
                      <td className="px-5 py-3 text-ink-muted">{exp.category}</td>
                      <td className="px-5 py-3 text-right tabular-nums text-ink-secondary">
                        {fmtEur(exp.base_amount)}
                      </td>
                      <td className="px-5 py-3 text-right tabular-nums text-ink-secondary">
                        {fmtEur(exp.vat_amount)}
                      </td>
                      <td className="px-5 py-3 text-right tabular-nums text-ink-muted">
                        {exp.irpf_amount > 0 ? `−${fmtEur(exp.irpf_amount)}` : '—'}
                      </td>
                      <td className="px-5 py-3 text-right tabular-nums font-semibold text-ink">
                        {fmtEur(exp.total_amount)}
                      </td>
                      <td className="px-3 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => void handleDeleteExpense(exp.id)}
                          className="p-1 text-ink-muted hover:text-status-danger"
                          aria-label="Eliminar gasto"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 3: VERI*FACTU */}
      {tab === 'verifactu' && chain && (
        <div className="space-y-4">
          <div className="bg-surface border border-line rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <ShieldCheck
                className={`w-6 h-6 shrink-0 mt-0.5 ${chain.valid ? 'text-status-ok' : 'text-status-danger'}`}
              />
              <div>
                <h2 className="text-sm font-semibold text-ink font-display">
                  {chain.valid
                    ? `Cadena de integridad Veri*factu verificada (${chain.total_chained} facturas)`
                    : 'Se detectaron saltos en la cadena de integridad'}
                </h2>
                <p className="text-xs text-ink-muted mt-1 max-w-2xl leading-relaxed">
                  Cada factura emitida enlaza criptográficamente (SHA-256) con la huella de la
                  factura anterior y genera un código QR imprimible en la minuta. La remisión en
                  tiempo real a la AEAT requiere un certificado digital homologado externo; este
                  módulo no almacena certificados personales.
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={rebuildingChain}
              onClick={() => void handleRebuildChain()}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium border border-line-strong bg-canvas text-ink hover:border-accent transition-colors"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-accent ${rebuildingChain ? 'animate-spin' : ''}`} />
              Verificar cadena
            </button>
          </div>

          <div className="bg-surface border border-line rounded-xl overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="border-b border-line text-ink-muted">
                <tr>
                  <th className="text-left font-medium px-5 py-3">#</th>
                  <th className="text-left font-medium px-5 py-3">Factura</th>
                  <th className="text-left font-medium px-5 py-3">Fecha</th>
                  <th className="text-right font-medium px-5 py-3">Total</th>
                  <th className="text-left font-medium px-5 py-3">Huella anterior</th>
                  <th className="text-left font-medium px-5 py-3">Huella SHA-256</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {chain.records.map((r) => (
                  <tr key={r.id} className="hover:bg-surface-hover">
                    <td className="px-5 py-3 tabular-nums text-ink-muted">{r.chain_index}</td>
                    <td className="px-5 py-3 font-medium text-ink font-mono">{r.invoice_number}</td>
                    <td className="px-5 py-3 tabular-nums text-ink-secondary">{r.issue_date}</td>
                    <td className="px-5 py-3 text-right tabular-nums text-ink">
                      {fmtEur(r.total_amount)}
                    </td>
                    <td className="px-5 py-3 font-mono text-[11px] text-ink-muted">
                      {r.prev_hash ? `${r.prev_hash.slice(0, 12)}…` : '—'}
                    </td>
                    <td className="px-5 py-3 font-mono text-[11px] text-accent">
                      {r.integrity_hash ? `${r.integrity_hash.slice(0, 16)}…` : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* TAB 4: CALENDARIO FISCAL Y SEDES */}
      {tab === 'calendario' && summary && (
        <div className="grid lg:grid-cols-12 gap-6 items-start">
          <section className="lg:col-span-7 min-w-0 bg-surface border border-line rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-line">
              <h2 className="text-sm font-semibold text-ink font-display">
                Calendario fiscal AEAT {summary.year}
              </h2>
              <p className="text-xs text-ink-muted mt-0.5">
                Añade cualquier vencimiento a la agenda del despacho con un solo clic.
              </p>
            </div>
            <div className="divide-y divide-line">
              {summary.calendar.map((item) => (
                <div
                  key={`${item.model}-${item.due_date}`}
                  className="px-4 sm:px-5 py-4 flex flex-col sm:flex-row sm:items-start justify-between gap-3 sm:gap-4"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-xs">
                      <span className="font-semibold text-accent font-mono">
                        Mod. {item.model}
                      </span>
                      <span className="text-ink-muted">· {item.period}</span>
                    </div>
                    <div className="text-sm font-semibold text-ink mt-0.5">{item.label}</div>
                    <p className="text-xs text-ink-muted mt-0.5">{item.description}</p>
                    {item.surcharge_hint && (
                      <p className="text-[11px] text-status-warn mt-1.5 flex items-center gap-1">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                        {item.surcharge_hint}
                      </p>
                    )}
                  </div>
                  <div className="text-left sm:text-right shrink-0 flex sm:flex-col items-center sm:items-end gap-2">
                    <div className="text-xs font-semibold text-ink tabular-nums">
                      {item.due_date}
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleAddCalendarTask(item)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-line text-[11px] font-medium text-ink-secondary hover:text-accent hover:border-accent transition-colors"
                    >
                      <CalendarPlus className="w-3 h-3 text-accent" />
                      Agendar
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </section>

          <section className="lg:col-span-5 min-w-0 bg-surface border border-line rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-line">
              <h2 className="text-sm font-semibold text-ink font-display">
                Sedes y portales oficiales
              </h2>
              <p className="text-xs text-ink-muted mt-0.5">
                Acceso directo a organismos públicos para trámites con tu certificado digital o Cl@ve.
              </p>
            </div>
            <div className="divide-y divide-line">
              {summary.portals.map((p) => (
                <a
                  key={p.id}
                  href={p.url}
                  target="_blank"
                  rel="noreferrer"
                  className="block px-5 py-3.5 hover:bg-surface-hover transition-colors"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="text-sm font-semibold text-ink">{p.name}</div>
                      <div className="text-[11px] font-medium text-accent mt-0.5">{p.agency}</div>
                      <p className="text-xs text-ink-muted mt-1 leading-relaxed">{p.description}</p>
                    </div>
                    <ExternalLink className="w-4 h-4 text-accent shrink-0 mt-1" />
                  </div>
                </a>
              ))}
            </div>
          </section>
        </div>
      )}

      {/* New expense modal */}
      <Modal
        open={expenseModal}
        onClose={() => setExpenseModal(false)}
        title="Registrar gasto deducible"
        subtitle="Se incorporará a la previsión de modelos 303, 130, 111 y 347"
        size="lg"
      >
        <form onSubmit={handleSaveExpense} className="space-y-4">
          <div className="grid sm:grid-cols-2 gap-4 text-xs">
            <label className="space-y-1">
              <span className="text-ink-muted block">Proveedor / Emisor *</span>
              <input
                required
                value={form.vendor_name}
                onChange={(e) => setForm({ ...form, vendor_name: e.target.value })}
                className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-sm text-ink"
              />
            </label>
            <label className="space-y-1">
              <span className="text-ink-muted block">NIF / CIF</span>
              <input
                value={form.vendor_tax_id}
                onChange={(e) => setForm({ ...form, vendor_tax_id: e.target.value })}
                className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-sm font-mono text-ink"
              />
            </label>
            <label className="space-y-1">
              <span className="text-ink-muted block">N.º factura</span>
              <input
                value={form.invoice_number}
                onChange={(e) => setForm({ ...form, invoice_number: e.target.value })}
                className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-sm font-mono text-ink"
              />
            </label>
            <label className="space-y-1">
              <span className="text-ink-muted block">Fecha de emisión</span>
              <input
                type="date"
                value={form.issue_date}
                onChange={(e) => setForm({ ...form, issue_date: e.target.value })}
                className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-sm text-ink tabular-nums"
              />
            </label>
            <label className="space-y-1 sm:col-span-2">
              <span className="text-ink-muted block">Categoría</span>
              <Select
                value={form.category}
                onChange={(v) => setForm({ ...form, category: v })}
                options={CATEGORIES.map((c) => ({ value: c, label: c }))}
              />
            </label>
            <label className="space-y-1">
              <span className="text-ink-muted block">Base imponible (€) *</span>
              <input
                required
                type="number"
                step="0.01"
                min="0"
                value={form.base_amount}
                onChange={(e) => setForm({ ...form, base_amount: e.target.value })}
                className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-sm text-ink tabular-nums"
              />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="space-y-1">
                <span className="text-ink-muted block">IVA (%)</span>
                <input
                  type="number"
                  step="1"
                  min="0"
                  max="21"
                  value={form.vat_rate}
                  onChange={(e) => setForm({ ...form, vat_rate: e.target.value })}
                  className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-sm text-ink tabular-nums"
                />
              </label>
              <label className="space-y-1">
                <span className="text-ink-muted block">IRPF (%)</span>
                <input
                  type="number"
                  step="1"
                  min="0"
                  max="30"
                  value={form.irpf_rate}
                  onChange={(e) => setForm({ ...form, irpf_rate: e.target.value })}
                  className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-sm text-ink tabular-nums"
                />
              </label>
            </div>
            <label className="space-y-1 sm:col-span-2">
              <span className="text-ink-muted block">Notas</span>
              <textarea
                rows={2}
                value={form.notes}
                onChange={(e) => setForm({ ...form, notes: e.target.value })}
                className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-sm text-ink"
              />
            </label>
          </div>
          <label className="inline-flex items-center gap-2 text-xs text-ink-secondary">
            <input
              type="checkbox"
              checked={form.deductible}
              onChange={(e) => setForm({ ...form, deductible: e.target.checked })}
              className="rounded border-line-strong text-accent"
            />
            Gasto fiscalmente deducible en IVA / IRPF
          </label>
          <div className="pt-3 border-t border-line flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setExpenseModal(false)}
              className="px-3.5 py-2 rounded-lg text-xs font-medium border border-line text-ink-secondary hover:bg-surface-hover"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={savingExpense}
              className="px-4 py-2 rounded-lg text-xs font-medium bg-accent text-accent-ink hover:bg-accent-hover disabled:opacity-60"
            >
              {savingExpense ? 'Guardando…' : 'Guardar gasto'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
