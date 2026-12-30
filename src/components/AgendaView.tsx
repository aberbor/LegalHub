import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Plus, Calculator, Trash2, CalendarPlus, ArrowUpRight } from 'lucide-react';
import { apiRequest } from '../lib/api';
import { formatDate, relativeDeadlineLabel } from '../lib/format';
import { calculateProceduralDeadline, PROCEDURAL_PRESETS } from '../lib/deadlines';
import { Modal } from './Modal';
import { SlidingTabs } from './SlidingControls';
import { Select } from './Select';
import type { AgendaTask, Matter, NotifyFn, TaskPriority, TaskStatus, TaskType } from '../types';

interface AgendaViewProps {
  onOpenMatter: (matterId: number) => void;
  onNotify: NotifyFn;
  onDataChanged: () => void;
  focusTask?: { taskId: number; tab: 'tablero' | 'agenda' } | null;
  onFocusHandled?: () => void;
}

export function AgendaView({
  onOpenMatter,
  onNotify,
  onDataChanged,
  focusTask = null,
  onFocusHandled,
}: AgendaViewProps) {
  const [tasks, setTasks] = useState<AgendaTask[]>([]);
  const [matters, setMatters] = useState<Matter[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<'tablero' | 'agenda' | 'calculadora'>('tablero');
  const [typeFilter, setTypeFilter] = useState('');

  // Create task modal
  const [modalOpen, setModalOpen] = useState(false);
  const [formTitle, setFormTitle] = useState('');
  const [formMatterId, setFormMatterId] = useState('');
  const [formType, setFormType] = useState<TaskType>('Plazo procesal');
  const [formDueDate, setFormDueDate] = useState(new Date().toISOString().slice(0, 10));
  const [formDueTime, setFormDueTime] = useState('');
  const [formPriority, setFormPriority] = useState<TaskPriority>('alta');
  const [formAssignee, setFormAssignee] = useState('Lucía Herrera Gómez');
  const [formNotes, setFormNotes] = useState('');

  // Procedural deadline calculator state
  const [calcDate, setCalcDate] = useState(new Date().toISOString().slice(0, 10));
  const [calcDays, setCalcDays] = useState(20);
  const [calcMode, setCalcMode] = useState<'habiles' | 'naturales'>('habiles');
  const [excludeAugust, setExcludeAugust] = useState(true);
  const [includeAndalucia, setIncludeAndalucia] = useState(true);
  const [includeSevilla, setIncludeSevilla] = useState(true);
  const [calcLabel, setCalcLabel] = useState('Contestación a la demanda');
  const [calcMatterId, setCalcMatterId] = useState('');
  const [savingCalc, setSavingCalc] = useState(false);

  // Task deep-link scroll & highlight
  const taskRefs = useRef<Record<number, HTMLElement | null>>({});
  const [highlightedTaskId, setHighlightedTaskId] = useState<number | null>(null);
  const [pendingScrollId, setPendingScrollId] = useState<number | null>(null);
  const highlightTimerRef = useRef<number | null>(null);

  const focusSpecificTask = (taskId: number, tab: 'tablero' | 'agenda') => {
    setTypeFilter('');
    setActiveTab(tab);
    setPendingScrollId(taskId);
  };

  useEffect(() => {
    if (!focusTask) return;
    focusSpecificTask(focusTask.taskId, focusTask.tab);
    onFocusHandled?.();
  }, [focusTask]);

  useEffect(() => {
    if (pendingScrollId === null || loading) return;
    const el = taskRefs.current[pendingScrollId];
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    setHighlightedTaskId(pendingScrollId);
    setPendingScrollId(null);
    if (highlightTimerRef.current) window.clearTimeout(highlightTimerRef.current);
    highlightTimerRef.current = window.setTimeout(() => {
      setHighlightedTaskId(null);
    }, 2700);
  }, [pendingScrollId, loading, activeTab, tasks]);

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current) window.clearTimeout(highlightTimerRef.current);
    };
  }, []);

  const loadData = async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (typeFilter) qs.set('task_type', typeFilter);
      const [tRes, mRes] = await Promise.all([
        apiRequest<{ tasks: AgendaTask[] }>(`/api/tasks?${qs.toString()}`),
        apiRequest<{ matters: Matter[] }>('/api/matters'),
      ]);
      setTasks(tRes.tasks);
      setMatters(mRes.matters);
      if (!calcMatterId && mRes.matters.length > 0) {
        setCalcMatterId(String(mRes.matters[0].id));
      }
    } catch (err: any) {
      onNotify('danger', 'Error al cargar agenda', err?.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [typeFilter]);

  const calcResult = useMemo(
    () =>
      calculateProceduralDeadline({
        notificationDate: calcDate,
        days: calcDays,
        mode: calcMode,
        excludeAugust,
        includeAndalucia,
        includeSevilla,
      }),
    [calcDate, calcDays, calcMode, excludeAugust, includeAndalucia, includeSevilla],
  );

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    const createdTitle = formTitle.trim();
    try {
      const res = await apiRequest<{ task: AgendaTask }>('/api/tasks', {
        method: 'POST',
        body: JSON.stringify({
          title: createdTitle,
          matter_id: formMatterId ? Number(formMatterId) : null,
          task_type: formType,
          due_date: formDueDate,
          due_time: formDueTime,
          priority: formPriority,
          assignee: formAssignee,
          notes: formNotes,
          status: 'pendiente',
          source: 'manual',
        }),
      });
      setModalOpen(false);
      setFormTitle('');
      setFormNotes('');
      await loadData();
      onDataChanged();
      onNotify('ok', 'Tarea guardada en la agenda', createdTitle, {
        label: 'Ver tarea en tablero',
        onClick: () => focusSpecificTask(res.task.id, 'tablero'),
      });
    } catch (err: any) {
      onNotify('danger', 'Error al crear tarea', err?.message);
    }
  };

  const handleStatusChange = async (task: AgendaTask, status: TaskStatus) => {
    try {
      await apiRequest(`/api/tasks/${task.id}`, {
        method: 'PUT',
        body: JSON.stringify({ status }),
      });
      setTasks((prev) => prev.map((t) => (t.id === task.id ? { ...t, status } : t)));
      onDataChanged();
    } catch (err: any) {
      onNotify('danger', 'No se pudo mover la tarea', err?.message);
    }
  };

  const handleDeleteTask = async (id: number) => {
    try {
      await apiRequest(`/api/tasks/${id}`, { method: 'DELETE' });
      setTasks((prev) => prev.filter((t) => t.id !== id));
      onNotify('ok', 'Tarea eliminada');
      onDataChanged();
    } catch (err: any) {
      onNotify('danger', 'No se pudo eliminar', err?.message);
    }
  };

  const handleSaveCalculatedDeadline = async () => {
    setSavingCalc(true);
    try {
      const res = await apiRequest<{ task: AgendaTask }>('/api/tasks', {
        method: 'POST',
        body: JSON.stringify({
          title: calcLabel.trim() || `Plazo ${calcDays} días ${calcMode}`,
          matter_id: calcMatterId ? Number(calcMatterId) : null,
          task_type: 'Plazo procesal',
          due_date: calcResult.dueDate,
          priority: 'alta',
          status: 'pendiente',
          source: 'calculadora',
          notes: `Notificación: ${formatDate(calcDate)}. ${calcDays} días ${calcMode} (${calcResult.calendarDaysElapsed} naturales transcurridos). ${excludeAugust ? 'Agosto inhábil aplicado.' : 'Agosto hábil.'}`,
        }),
      });
      await loadData();
      onDataChanged();
      onNotify(
        'ok',
        'Plazo guardado en agenda',
        `${res.task.title} · Vence el ${formatDate(calcResult.dueDate)}`,
        {
          label: 'Ir al plazo en la agenda',
          onClick: () => focusSpecificTask(res.task.id, 'agenda'),
        },
      );
    } catch (err: any) {
      onNotify('danger', 'No se pudo guardar el plazo', err?.message);
    } finally {
      setSavingCalc(false);
    }
  };

  const columns: { id: TaskStatus; label: string }[] = [
    { id: 'pendiente', label: 'Pendientes' },
    { id: 'en_curso', label: 'En curso' },
    { id: 'hecho', label: 'Completadas' },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold text-ink">
            Agenda, tareas y plazos
          </h1>
          <p className="text-xs text-ink-muted mt-1">
            Control de vencimientos procesales, señalamientos y calculadora de días hábiles en España.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setModalOpen(true)}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-accent text-accent-ink text-xs font-semibold hover:bg-accent-hover transition-colors whitespace-nowrap shrink-0"
        >
          <Plus className="w-3.5 h-3.5" /> Nueva tarea o plazo
        </button>
      </div>

      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 border-b border-line">
        <SlidingTabs
          tabs={
            [
              { id: 'tablero', label: 'Tablero de tareas' },
              { id: 'agenda', label: 'Agenda cronológica' },
              { id: 'calculadora', label: 'Calculadora de plazos' },
            ] as const
          }
          activeId={activeTab}
          onChange={setActiveTab}
          className="border-b-0"
        />
        {activeTab !== 'calculadora' && (
          <Select
            value={typeFilter}
            onChange={setTypeFilter}
            size="sm"
            surface="surface"
            className="mb-2 w-full sm:w-48"
            ariaLabel="Filtrar por tipo de tarea"
            options={[
              { value: '', label: 'Todos los tipos' },
              { value: 'Plazo procesal', label: 'Plazos procesales' },
              { value: 'Senalamiento', label: 'Señalamientos' },
              { value: 'Reunion', label: 'Reuniones' },
              { value: 'Tarea interna', label: 'Tareas internas' },
            ]}
          />
        )}
      </div>

      {activeTab === 'tablero' && (
        <div className="animate-view-in grid lg:grid-cols-3 gap-5 items-start">
          {columns.map((col) => {
            const items = tasks.filter((t) => t.status === col.id);
            return (
              <section
                key={col.id}
                className="bg-surface border border-line rounded-xl overflow-hidden"
              >
                <div className="px-4 py-3 border-b border-line flex items-center justify-between">
                  <h2 className="text-xs font-semibold text-ink">{col.label}</h2>
                  <span className="font-mono text-xs text-ink-muted tabular-nums">
                    {items.length}
                  </span>
                </div>
                {loading ? (
                  <p className="p-6 text-center text-xs text-ink-muted">Cargando...</p>
                ) : items.length === 0 ? (
                  <p className="p-6 text-center text-xs text-ink-muted">Sin tareas aquí</p>
                ) : (
                  <ul className="divide-y divide-line">
                    {items.map((t) => {
                      const rel = relativeDeadlineLabel(t.due_date);
                      return (
                        <li
                          key={t.id}
                          ref={(el) => {
                            taskRefs.current[t.id] = el;
                          }}
                          className={`p-4 space-y-2.5 transition-colors ${
                            highlightedTaskId === t.id ? 'animate-task-flash' : ''
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <p className="text-sm font-medium text-ink leading-snug">
                              {t.title}
                            </p>
                            <button
                              type="button"
                              onClick={() => handleDeleteTask(t.id)}
                              className="text-ink-muted hover:text-status-danger p-0.5 shrink-0"
                              title="Eliminar"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                          <p className="text-xs text-ink-muted">
                            {t.task_type} · Prioridad{' '}
                            <span
                              className={
                                t.priority === 'urgente'
                                  ? 'text-status-danger font-medium'
                                  : t.priority === 'alta'
                                    ? 'text-status-warn font-medium'
                                    : ''
                              }
                            >
                              {t.priority}
                            </span>
                            {t.source === 'ia' ? ' · IA' : t.source === 'calculadora' ? ' · Calc.' : ''}
                          </p>
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="font-mono text-ink-secondary tabular-nums">
                              {formatDate(t.due_date)}
                              {t.due_time ? ` ${t.due_time}` : ''}
                            </span>
                            {col.id !== 'hecho' && (
                              <span
                                className={`text-[11px] font-medium ${
                                  rel.tone === 'danger'
                                    ? 'text-status-danger'
                                    : rel.tone === 'warn'
                                      ? 'text-status-warn'
                                      : 'text-status-ok'
                                }`}
                              >
                                {rel.text}
                              </span>
                            )}
                          </div>
                          {t.matter_id && (
                            <button
                              type="button"
                              onClick={() => onOpenMatter(t.matter_id!)}
                              className="inline-flex items-center gap-1 font-mono text-[11px] text-accent hover:underline"
                            >
                              {t.matter_code} <ArrowUpRight className="w-3 h-3" />
                            </button>
                          )}
                          <div className="flex items-center gap-1.5 pt-1">
                            {col.id !== 'pendiente' && (
                              <button
                                type="button"
                                onClick={() => handleStatusChange(t, 'pendiente')}
                                className="text-[11px] px-2 py-1 rounded border border-line text-ink-muted hover:text-ink hover:bg-surface-hover"
                              >
                                Pendiente
                              </button>
                            )}
                            {col.id !== 'en_curso' && (
                              <button
                                type="button"
                                onClick={() => handleStatusChange(t, 'en_curso')}
                                className="text-[11px] px-2 py-1 rounded border border-line text-ink-muted hover:text-ink hover:bg-surface-hover"
                              >
                                En curso
                              </button>
                            )}
                            {col.id !== 'hecho' && (
                              <button
                                type="button"
                                onClick={() => handleStatusChange(t, 'hecho')}
                                className="text-[11px] px-2 py-1 rounded border border-status-ok/40 text-status-ok hover:bg-status-ok/10"
                              >
                                Completar
                              </button>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>
            );
          })}
        </div>
      )}

      {activeTab === 'agenda' && (
        <div className="animate-view-in bg-surface border border-line rounded-xl overflow-hidden">
          {tasks.length === 0 ? (
            <p className="p-8 text-center text-xs text-ink-muted">No hay eventos en agenda.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-line text-[11px] font-medium text-ink-muted">
                    <th className="px-5 py-3">Fecha</th>
                    <th className="px-4 py-3">Evento / Plazo</th>
                    <th className="px-4 py-3">Expediente</th>
                    <th className="px-4 py-3">Responsable</th>
                    <th className="px-5 py-3 text-right">Estado</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line text-sm">
                  {tasks.map((t) => {
                    const rel = relativeDeadlineLabel(t.due_date);
                    return (
                      <tr
                        key={t.id}
                        ref={(el) => {
                          taskRefs.current[t.id] = el;
                        }}
                        className={`hover:bg-surface-hover transition-colors ${
                          highlightedTaskId === t.id ? 'animate-task-flash' : ''
                        }`}
                      >
                        <td className="px-5 py-3.5 whitespace-nowrap">
                          <p className="font-mono text-xs text-ink tabular-nums">
                            {formatDate(t.due_date)}
                            {t.due_time ? ` · ${t.due_time}` : ''}
                          </p>
                          {t.status !== 'hecho' && (
                            <p
                              className={`text-[11px] ${
                                rel.tone === 'danger'
                                  ? 'text-status-danger'
                                  : rel.tone === 'warn'
                                    ? 'text-status-warn'
                                    : 'text-ink-muted'
                              }`}
                            >
                              {rel.text}
                            </p>
                          )}
                        </td>
                        <td className="px-4 py-3.5">
                          <p className={`font-medium ${t.status === 'hecho' ? 'line-through text-ink-muted' : 'text-ink'}`}>
                            {t.title}
                          </p>
                          <p className="text-xs text-ink-muted mt-0.5">
                            {t.task_type} · {t.priority}
                          </p>
                        </td>
                        <td className="px-4 py-3.5">
                          {t.matter_id ? (
                            <button
                              type="button"
                              onClick={() => onOpenMatter(t.matter_id!)}
                              className="font-mono text-xs text-accent hover:underline"
                            >
                              {t.matter_code}
                            </button>
                          ) : (
                            <span className="text-xs text-ink-muted">—</span>
                          )}
                        </td>
                        <td className="px-4 py-3.5 text-xs text-ink-secondary">{t.assignee}</td>
                        <td className="px-5 py-3.5 text-right">
                          <Select
                            value={t.status}
                            onChange={(val) => handleStatusChange(t, val as TaskStatus)}
                            size="sm"
                            className="w-32 ml-auto"
                            ariaLabel="Estado de la tarea"
                            options={[
                              { value: 'pendiente', label: 'Pendiente' },
                              { value: 'en_curso', label: 'En curso' },
                              { value: 'hecho', label: 'Completada' },
                            ]}
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {activeTab === 'calculadora' && (
        <div className="animate-view-in grid lg:grid-cols-12 gap-6 items-start">
          <section className="lg:col-span-7 min-w-0 bg-surface border border-line rounded-xl p-4 sm:p-6 space-y-5">
            <div className="flex items-center gap-2">
              <Calculator className="w-4 h-4 text-accent" />
              <h2 className="text-sm font-semibold text-ink">
                Calculadora determinista de plazos procesales
              </h2>
            </div>

            <div>
              <p className="text-xs text-ink-muted mb-2">Plantillas habituales</p>
              <div className="flex flex-wrap gap-2">
                {PROCEDURAL_PRESETS.map((p) => (
                  <button
                    key={p.label}
                    type="button"
                    onClick={() => {
                      setCalcDays(p.days);
                      setCalcMode(p.mode);
                      setExcludeAugust(p.excludeAugust);
                      setCalcLabel(p.label.split(' (')[0]);
                    }}
                    className="px-2.5 py-1.5 text-xs rounded-md border border-line text-ink-secondary hover:text-ink hover:bg-surface-hover transition-colors"
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-medium text-ink-secondary mb-1.5">
                  Fecha de notificación
                </label>
                <input
                  type="date"
                  value={calcDate}
                  onChange={(e) => setCalcDate(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono rounded-lg bg-canvas border border-line text-ink focus:outline-none focus:border-accent"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-ink-secondary mb-1.5">
                  Plazo (días)
                </label>
                <input
                  type="number"
                  min="1"
                  max="365"
                  value={calcDays}
                  onChange={(e) => setCalcDays(Number(e.target.value) || 1)}
                  className="w-full px-3 py-2 text-sm font-mono tabular-nums rounded-lg bg-canvas border border-line text-ink focus:outline-none focus:border-accent"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-ink-secondary mb-1.5">
                  Cómputo
                </label>
                <Select
                  value={calcMode}
                  onChange={(val) => setCalcMode(val as 'habiles' | 'naturales')}
                  ariaLabel="Tipo de cómputo"
                  options={[
                    { value: 'habiles', label: 'Días hábiles' },
                    { value: 'naturales', label: 'Días naturales' },
                  ]}
                />
              </div>
            </div>

            <div className="space-y-2 text-xs text-ink-secondary">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={excludeAugust}
                  onChange={(e) => setExcludeAugust(e.target.checked)}
                  className="accent-accent"
                />
                Excluir mes de agosto (inhábil en orden civil, art. 130.2 LEC)
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeAndalucia}
                  onChange={(e) => setIncludeAndalucia(e.target.checked)}
                  className="accent-accent"
                />
                Incluir festivos autonómicos de Andalucía (28-F y Jueves Santo)
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeSevilla}
                  onChange={(e) => setIncludeSevilla(e.target.checked)}
                  className="accent-accent"
                />
                Incluir festivo local de Sevilla (30 de mayo, San Fernando)
              </label>
            </div>

            <div className="pt-4 border-t border-line grid sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-ink-secondary mb-1.5">
                  Descripción para la agenda
                </label>
                <input
                  type="text"
                  value={calcLabel}
                  onChange={(e) => setCalcLabel(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg bg-canvas border border-line text-ink focus:outline-none focus:border-accent"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-ink-secondary mb-1.5">
                  Vincular a expediente
                </label>
                <Select
                  value={calcMatterId}
                  onChange={setCalcMatterId}
                  ariaLabel="Vincular a expediente"
                  options={[
                    { value: '', label: 'Sin expediente' },
                    ...matters.map((m) => ({
                      value: String(m.id),
                      label: `${m.code} — ${m.title}`,
                    })),
                  ]}
                />
              </div>
            </div>
          </section>

          <section className="lg:col-span-5 min-w-0 bg-surface border border-line rounded-xl p-4 sm:p-6 space-y-4">
            <div>
              <p className="text-xs text-ink-muted">Fecha estimada de vencimiento</p>
              <p className="font-display text-3xl font-semibold text-accent mt-1 tabular-nums">
                {formatDate(calcResult.dueDate)}
              </p>
              <p className="text-xs text-ink-secondary mt-2">
                {calcResult.calendarDaysElapsed} días naturales transcurridos desde el{' '}
                {formatDate(calcResult.startDate)}.
              </p>
            </div>

            <button
              type="button"
              disabled={savingCalc}
              onClick={handleSaveCalculatedDeadline}
              className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-accent text-accent-ink text-xs font-semibold hover:bg-accent-hover transition-colors disabled:opacity-60"
            >
              <CalendarPlus className="w-4 h-4" />
              {savingCalc ? 'Guardando...' : 'Guardar plazo en la agenda'}
            </button>

            <div className="pt-4 border-t border-line">
              <p className="text-xs font-medium text-ink mb-2">
                Días inhábiles descontados ({calcResult.skippedDetails.length})
              </p>
              {calcResult.skippedDetails.length === 0 ? (
                <p className="text-xs text-ink-muted">Ninguno en este rango.</p>
              ) : (
                <ul className="space-y-1 max-h-56 overflow-y-auto text-xs">
                  {calcResult.skippedDetails.map((s, i) => (
                    <li key={i} className="flex items-center justify-between gap-2 text-ink-secondary">
                      <span className="font-mono text-ink-muted tabular-nums">
                        {formatDate(s.date)}
                      </span>
                      <span className="truncate">{s.reason}</span>
                    </li>
                  ))}
                </ul>
              )}
              <p className="text-[11px] text-ink-muted mt-3 leading-relaxed">
                Cálculo orientativo de apoyo al abogado. Verifica siempre festivos locales
                específicos del partido judicial y reglas de LexNET (día de gracia art. 135 LEC).
              </p>
            </div>
          </section>
        </div>
      )}

      {/* Create Task Modal */}
      <Modal
        open={modalOpen}
        onClose={() => setModalOpen(false)}
        title="Nueva tarea o plazo"
      >
        <form onSubmit={handleCreateTask} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-ink-secondary mb-1.5">Título *</label>
            <input
              type="text"
              required
              value={formTitle}
              onChange={(e) => setFormTitle(e.target.value)}
              placeholder="Ej. Preparar escrito de conclusiones"
              className="w-full px-3 py-2 text-sm rounded-lg bg-canvas border border-line text-ink focus:outline-none focus:border-accent"
            />
          </div>
          <div className="grid sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-medium text-ink-secondary mb-1.5">Tipo</label>
              <Select
                value={formType}
                onChange={(val) => setFormType(val as TaskType)}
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
              <label className="block text-xs font-medium text-ink-secondary mb-1.5">
                Expediente
              </label>
              <Select
                value={formMatterId}
                onChange={setFormMatterId}
                ariaLabel="Expediente vinculado"
                options={[
                  { value: '', label: 'Sin expediente' },
                  ...matters.map((m) => ({
                    value: String(m.id),
                    label: `${m.code} — ${m.title}`,
                  })),
                ]}
              />
            </div>
          </div>
          <div className="grid sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-ink-secondary mb-1.5">Fecha *</label>
              <input
                type="date"
                required
                value={formDueDate}
                onChange={(e) => setFormDueDate(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono rounded-lg bg-canvas border border-line text-ink focus:outline-none focus:border-accent"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-ink-secondary mb-1.5">Hora</label>
              <input
                type="time"
                value={formDueTime}
                onChange={(e) => setFormDueTime(e.target.value)}
                className="w-full px-3 py-2 text-sm font-mono rounded-lg bg-canvas border border-line text-ink focus:outline-none focus:border-accent"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-ink-secondary mb-1.5">Prioridad</label>
              <Select
                value={formPriority}
                onChange={(val) => setFormPriority(val as TaskPriority)}
                ariaLabel="Prioridad"
                options={[
                  { value: 'baja', label: 'Baja' },
                  { value: 'media', label: 'Media' },
                  { value: 'alta', label: 'Alta' },
                  { value: 'urgente', label: 'Urgente' },
                ]}
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-ink-secondary mb-1.5">Responsable</label>
            <input
              type="text"
              value={formAssignee}
              onChange={(e) => setFormAssignee(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg bg-canvas border border-line text-ink focus:outline-none focus:border-accent"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-ink-secondary mb-1.5">Notas</label>
            <textarea
              rows={2}
              value={formNotes}
              onChange={(e) => setFormNotes(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg bg-canvas border border-line text-ink focus:outline-none focus:border-accent"
            />
          </div>
          <div className="flex justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="px-4 py-2 rounded-lg border border-line text-xs font-medium text-ink-secondary hover:text-ink"
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="px-4 py-2 rounded-lg bg-accent text-accent-ink text-xs font-semibold hover:bg-accent-hover"
            >
              Guardar en agenda
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
