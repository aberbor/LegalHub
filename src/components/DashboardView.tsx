import { useEffect, useState } from 'react';
import { ArrowUpRight, Plus, ShieldAlert, FileText } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { formatCurrency, formatDate, relativeDeadlineLabel } from '../lib/format';
import type { DashboardSummary, NavSection } from '../types';

interface DashboardViewProps {
  userName: string;
  onNavigate: (section: NavSection) => void;
  onOpenMatter: (matterId: number) => void;
  onOpenNewMatter: () => void;
  onOpenNewClient: () => void;
  refreshSignal: number;
}

export function DashboardView({
  userName,
  onNavigate,
  onOpenMatter,
  onOpenNewMatter,
  onOpenNewClient,
  refreshSignal,
}: DashboardViewProps) {
  const [data, setData] = useState<DashboardSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    apiRequest<DashboardSummary>('/api/dashboard')
      .then((res) => {
        if (active) setData(res);
      })
      .catch((err: any) => {
        if (active) setError(err?.message || 'Error al cargar el resumen del despacho.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [refreshSignal]);

  const firstName = userName.split(' ')[0] || 'abogado/a';

  if (loading && !data) {
    return (
      <div className="space-y-6">
        <div className="h-8 w-64 bg-surface rounded-lg animate-pulse" />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-24 bg-surface border border-line rounded-xl animate-pulse" />
          ))}
        </div>
        <div className="grid lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 min-w-0 h-72 bg-surface border border-line rounded-xl animate-pulse" />
          <div className="lg:col-span-5 min-w-0 h-72 bg-surface border border-line rounded-xl animate-pulse" />
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="bg-surface border border-line rounded-xl p-8 text-center">
        <p className="text-sm text-status-danger">{error || 'No hay datos disponibles.'}</p>
      </div>
    );
  }

  const { counts, upcomingTasks, recentLogs, recentDocuments, pendingInvoices } = data;

  return (
    <div className="space-y-8">
      {/* Greeting & direct actions */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="min-w-0">
          <p className="text-xs text-ink-muted">
            Resumen diario · {new Intl.DateTimeFormat('es-ES', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date())}
          </p>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold text-ink mt-1">
            Buenos días, {firstName}
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
          <button
            type="button"
            onClick={() => onNavigate('conflicts')}
            className="flex items-center gap-1.5 px-3 py-2 rounded-lg border border-line text-xs font-medium text-ink-secondary hover:text-ink hover:bg-surface-hover transition-colors whitespace-nowrap"
          >
            <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
            Comprobar conflicto
          </button>
          <button
            type="button"
            onClick={onOpenNewClient}
            className="flex items-center gap-1.5 px-3 py-2 rounded-lg border border-line text-xs font-medium text-ink-secondary hover:text-ink hover:bg-surface-hover transition-colors whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5 shrink-0" />
            Nuevo cliente
          </button>
          <button
            type="button"
            onClick={onOpenNewMatter}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-accent text-accent-ink text-xs font-semibold hover:bg-accent-hover transition-colors whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5 shrink-0" />
            Nuevo expediente
          </button>
        </div>
      </div>

      {/* 4 clean single-level KPIs */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 border border-line rounded-xl bg-surface divide-y sm:divide-y-0 lg:divide-x divide-line overflow-hidden">
        <button
          type="button"
          onClick={() => onNavigate('matters')}
          className="text-left p-4 sm:p-5 sm:border-b sm:border-r lg:border-b-0 lg:border-r-0 border-line hover:bg-surface-hover transition-colors min-w-0"
        >
          <p className="text-xs text-ink-muted">Expedientes activos</p>
          <p className="font-mono text-xl sm:text-2xl font-medium text-ink tabular-nums mt-2">
            {counts.activeMatters}
          </p>
          <p className="text-xs text-ink-muted mt-1">
            {counts.totalMatters} totales · {counts.clients} clientes
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('agenda')}
          className="text-left p-4 sm:p-5 sm:border-b lg:border-b-0 border-line hover:bg-surface-hover transition-colors min-w-0"
        >
          <p className="text-xs text-ink-muted">Plazos y tareas pendientes</p>
          <p className="font-mono text-xl sm:text-2xl font-medium text-ink tabular-nums mt-2">
            {counts.pendingDeadlines + counts.overdueDeadlines}
          </p>
          <p className={`text-xs mt-1 ${counts.overdueDeadlines > 0 ? 'text-status-danger font-medium' : 'text-ink-muted'}`}>
            {counts.overdueDeadlines > 0
              ? `${counts.overdueDeadlines} vencido${counts.overdueDeadlines > 1 ? 's' : ''} por revisar`
              : 'Sin vencimientos atrasados'}
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('documents')}
          className="text-left p-4 sm:p-5 sm:border-r lg:border-r-0 border-line hover:bg-surface-hover transition-colors min-w-0"
        >
          <p className="text-xs text-ink-muted">Documentos archivados</p>
          <p className="font-mono text-xl sm:text-2xl font-medium text-ink tabular-nums mt-2">
            {counts.documents}
          </p>
          <p className="text-xs text-ink-muted mt-1">Listos para descarga y análisis IA</p>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('billing')}
          className="text-left p-4 sm:p-5 hover:bg-surface-hover transition-colors min-w-0"
        >
          <p className="text-xs text-ink-muted">Pendiente de cobro</p>
          <p className="font-mono text-xl sm:text-2xl font-medium text-ink tabular-nums mt-2 break-words">
            {formatCurrency(counts.pendingBilling)}
          </p>
          <p className="text-xs text-ink-muted mt-1 tabular-nums">
            Cobrado: {formatCurrency(counts.collectedBilling)}
          </p>
        </button>
      </section>

      {/* Main 2-column grid */}
      <div className="grid lg:grid-cols-12 gap-6 items-start">
        {/* Upcoming deadlines & hearings */}
        <section className="lg:col-span-7 min-w-0 bg-surface border border-line rounded-xl overflow-hidden">
          <div className="flex items-center justify-between px-5 py-4 border-b border-line">
            <div>
              <h2 className="text-sm font-semibold text-ink">Próximos plazos y señalamientos</h2>
              <p className="text-xs text-ink-muted mt-0.5">Ordenados por fecha límite</p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('agenda')}
              className="flex items-center gap-1 text-xs font-medium text-accent hover:underline whitespace-nowrap shrink-0"
            >
              Ver agenda <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>
          {upcomingTasks.length === 0 ? (
            <div className="p-8 text-center text-xs text-ink-muted">
              No hay plazos ni tareas pendientes en este momento.
            </div>
          ) : (
            <ul className="divide-y divide-line">
              {upcomingTasks.map((t) => {
                const rel = relativeDeadlineLabel(t.due_date);
                const relColor =
                  rel.tone === 'danger'
                    ? 'text-status-danger'
                    : rel.tone === 'warn'
                      ? 'text-status-warn'
                      : 'text-status-ok';
                return (
                  <li key={t.id}>
                    <button
                      type="button"
                      onClick={() => {
                        if (t.matter_id) onOpenMatter(t.matter_id);
                        else onNavigate('agenda');
                      }}
                      className="w-full text-left px-5 py-3.5 hover:bg-surface-hover transition-colors flex items-start justify-between gap-4"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-ink truncate">{t.title}</p>
                        <p className="text-xs text-ink-muted mt-1 truncate">
                          {t.task_type} · {t.matter_code || 'Sin expediente'}
                          {t.client_name ? ` · ${t.client_name}` : ''}
                          {t.source === 'ia' ? ' · Detectado por IA' : ''}
                        </p>
                      </div>
                      <div className="text-right shrink-0">
                        <p className="font-mono text-xs text-ink tabular-nums">
                          {formatDate(t.due_date)}
                          {t.due_time ? ` ${t.due_time}` : ''}
                        </p>
                        <p className={`text-[11px] font-medium mt-0.5 ${relColor}`}>
                          {rel.text}
                        </p>
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* Right column: Recent Activity & Pending Invoices */}
        <div className="lg:col-span-5 min-w-0 space-y-6">
          <section className="bg-surface border border-line rounded-xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-line">
              <h2 className="text-sm font-semibold text-ink">Facturas pendientes</h2>
              <button
                type="button"
                onClick={() => onNavigate('billing')}
                className="flex items-center gap-1 text-xs font-medium text-accent hover:underline whitespace-nowrap shrink-0"
              >
                Facturación <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
            </div>
            {pendingInvoices.length === 0 ? (
              <p className="px-5 py-6 text-xs text-ink-muted text-center">
                Todas las facturas emitidas están cobradas.
              </p>
            ) : (
              <ul className="divide-y divide-line">
                {pendingInvoices.map((inv) => (
                  <li key={inv.id} className="px-5 py-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-ink truncate">
                        <span className="font-mono text-xs text-ink-muted mr-1.5">
                          {inv.invoice_number}
                        </span>
                        {inv.client_name}
                      </p>
                      <p className="text-xs text-ink-muted mt-0.5">
                        Vence {formatDate(inv.due_date)} ·{' '}
                        <span className={inv.status === 'vencida' ? 'text-status-danger font-medium' : 'text-status-warn'}>
                          {inv.status === 'vencida' ? 'Vencida' : 'Emitida'}
                        </span>
                      </p>
                    </div>
                    <p className="font-mono text-sm font-medium text-ink tabular-nums shrink-0">
                      {formatCurrency(inv.total_amount)}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="bg-surface border border-line rounded-xl overflow-hidden">
            <div className="flex items-center justify-between px-5 py-4 border-b border-line">
              <h2 className="text-sm font-semibold text-ink">Documentos recientes</h2>
              <button
                type="button"
                onClick={() => onNavigate('documents')}
                className="flex items-center gap-1 text-xs font-medium text-accent hover:underline whitespace-nowrap shrink-0"
              >
                Archivo <ArrowUpRight className="w-3.5 h-3.5" />
              </button>
            </div>
            <ul className="divide-y divide-line">
              {recentDocuments.map((d) => (
                <li key={d.id}>
                  <button
                    type="button"
                    onClick={() => {
                      if (d.matter_id) onOpenMatter(d.matter_id);
                      else onNavigate('documents');
                    }}
                    className="w-full text-left px-5 py-3 hover:bg-surface-hover transition-colors flex items-center gap-3"
                  >
                    <FileText className="w-4 h-4 text-ink-muted shrink-0" />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium text-ink truncate">{d.original_name}</p>
                      <p className="text-xs text-ink-muted truncate">
                        {d.category} · {d.matter_code || d.client_name || 'Sin vínculo'}
                        {d.ai_analyzed_at ? ' · Analizado con IA' : ''}
                      </p>
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        </div>
      </div>

      {/* Recent matter log entries */}
      <section className="bg-surface border border-line rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-line">
          <h2 className="text-sm font-semibold text-ink">Actividad reciente en bitácora</h2>
        </div>
        <div className="divide-y divide-line">
          {recentLogs.map((log) => (
            <button
              key={log.id}
              type="button"
              onClick={() => onOpenMatter(log.matter_id)}
              className="w-full text-left px-5 py-3.5 hover:bg-surface-hover transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-2"
            >
              <div className="min-w-0">
                <p className="text-sm font-medium text-ink">
                  <span className="font-mono text-xs text-accent mr-2">{log.matter_code}</span>
                  {log.title}
                </p>
                {log.details && (
                  <p className="text-xs text-ink-muted mt-0.5 line-clamp-1">{log.details}</p>
                )}
              </div>
              <p className="text-xs text-ink-muted shrink-0 tabular-nums">
                {log.author} · {formatDate(log.created_at)}
              </p>
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}
