import { useCallback, useEffect, useState } from 'react';
import { History, Loader2, Shield, UserPlus } from 'lucide-react';
import { apiRequest } from '../lib/api';
import type { AuditLogEntry, NotifyFn, RoleKey, User } from '../types';
import { SlidingTabs } from './SlidingControls';
import { Select } from './Select';
import { Modal } from './Modal';

interface TeamAuditViewProps {
  currentUser: User;
  notify: NotifyFn;
}

const ROLE_OPTIONS: Array<{ value: RoleKey; label: string }> = [
  { value: 'socio', label: 'Socio/a (acceso total)' },
  { value: 'abogado', label: 'Abogado/a asociado/a' },
  { value: 'administracion', label: 'Administración y fiscal' },
  { value: 'pasante', label: 'Pasante / apoyo jurídico' },
];

export function TeamAuditView({ currentUser, notify }: TeamAuditViewProps) {
  const [tab, setTab] = useState<'equipo' | 'auditoria'>('equipo');
  const [users, setUsers] = useState<User[]>([]);
  const [logs, setLogs] = useState<AuditLogEntry[]>([]);
  const [entityFilter, setEntityFilter] = useState('todos');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [forbiddenMsg, setForbiddenMsg] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  const [newUser, setNewUser] = useState({
    name: '',
    email: '',
    password: '',
    role_key: 'abogado' as RoleKey,
    bar_number: '',
  });

  const isPartner = currentUser.role_key === 'socio';

  const loadUsers = useCallback(async () => {
    try {
      const res = await apiRequest<{ users: User[] }>('/api/team/users');
      setUsers(res.users);
    } catch (err: any) {
      if (String(err?.message || '').toLowerCase().includes('rol')) {
        setForbiddenMsg(err.message);
      } else {
        notify('danger', 'No se pudo cargar el equipo', err?.message);
      }
    } finally {
      setLoading(false);
    }
  }, [notify]);

  const loadAudit = useCallback(async () => {
    try {
      const qs = new URLSearchParams();
      if (entityFilter !== 'todos') qs.set('entity_type', entityFilter);
      if (search.trim()) qs.set('q', search.trim());
      const res = await apiRequest<{ logs: AuditLogEntry[] }>(`/api/audit?${qs.toString()}`);
      setLogs(res.logs);
    } catch (err: any) {
      if (!forbiddenMsg) {
        notify('danger', 'No se pudo cargar la auditoría', err?.message);
      }
    }
  }, [entityFilter, search, notify, forbiddenMsg]);

  useEffect(() => {
    void loadUsers();
  }, [loadUsers]);

  useEffect(() => {
    if (!forbiddenMsg) void loadAudit();
  }, [loadAudit, forbiddenMsg]);

  const handleRoleChange = async (userId: number, roleKey: RoleKey) => {
    try {
      await apiRequest(`/api/team/users/${userId}`, {
        method: 'PUT',
        body: JSON.stringify({ role_key: roleKey }),
      });
      await loadUsers();
      await loadAudit();
      notify('ok', 'Rol actualizado', 'Se revocaron sesiones activas por seguridad.');
    } catch (err: any) {
      notify('danger', 'No se pudo actualizar el rol', err?.message);
    }
  };

  const handleToggleActive = async (u: User) => {
    const nextActive = u.is_active ? 0 : 1;
    try {
      await apiRequest(`/api/team/users/${u.id}`, {
        method: 'PUT',
        body: JSON.stringify({ is_active: Boolean(nextActive) }),
      });
      await loadUsers();
      await loadAudit();
      notify('ok', nextActive ? 'Cuenta reactivada' : 'Cuenta desactivada', u.name);
    } catch (err: any) {
      notify('danger', 'No se pudo cambiar el estado', err?.message);
    }
  };

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await apiRequest('/api/team/users', {
        method: 'POST',
        body: JSON.stringify(newUser),
      });
      setAddOpen(false);
      setNewUser({ name: '', email: '', password: '', role_key: 'abogado', bar_number: '' });
      await loadUsers();
      await loadAudit();
      notify('ok', 'Miembro añadido al equipo');
    } catch (err: any) {
      notify('danger', 'No se pudo crear el usuario', err?.message);
    } finally {
      setSaving(false);
    }
  };

  if (forbiddenMsg) {
    return (
      <div className="max-w-xl mx-auto mt-12 p-8 bg-surface border border-line rounded-xl text-center">
        <Shield className="w-8 h-8 text-accent mx-auto mb-3" />
        <h1 className="text-lg font-semibold text-ink font-display">Acceso restringido</h1>
        <p className="text-sm text-ink-muted mt-1">{forbiddenMsg}</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-ink font-display">Equipo y auditoría</h1>
          <p className="text-sm text-ink-muted mt-1">
            Control de permisos por rol (RBAC), sesiones activas y registro inmutable de acciones
            sensibles del despacho.
          </p>
        </div>
        {isPartner && (
          <button
            type="button"
            onClick={() => setAddOpen(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium bg-accent text-accent-ink hover:bg-accent-hover transition-colors"
          >
            <UserPlus className="w-3.5 h-3.5" />
            Añadir miembro
          </button>
        )}
      </div>

      <SlidingTabs
        tabs={[
          { id: 'equipo', label: 'Equipo y roles' },
          { id: 'auditoria', label: 'Registro de auditoría' },
        ]}
        activeId={tab}
        onChange={setTab}
      />

      {tab === 'equipo' && (
        <div className="bg-surface border border-line rounded-xl overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="border-b border-line text-ink-muted">
              <tr>
                <th className="text-left font-medium px-5 py-3">Profesional</th>
                <th className="text-left font-medium px-5 py-3">Colegiado</th>
                <th className="text-left font-medium px-5 py-3">Rol y permisos</th>
                <th className="text-left font-medium px-5 py-3">Último acceso</th>
                <th className="text-right font-medium px-5 py-3">Estado</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {loading ? (
                <tr>
                  <td colSpan={5} className="px-5 py-8 text-center text-ink-muted">
                    Cargando equipo…
                  </td>
                </tr>
              ) : (
                users.map((u) => (
                  <tr key={u.id} className="hover:bg-surface-hover">
                    <td className="px-5 py-3.5">
                      <div className="font-semibold text-ink">{u.name}</div>
                      <div className="text-[11px] text-ink-muted">{u.email}</div>
                    </td>
                    <td className="px-5 py-3.5 text-ink-secondary">{u.bar_number || '—'}</td>
                    <td className="px-5 py-3.5 w-60">
                      {isPartner ? (
                        <Select
                          size="sm"
                          value={u.role_key || 'abogado'}
                          onChange={(v) => void handleRoleChange(u.id, v as RoleKey)}
                          options={ROLE_OPTIONS}
                        />
                      ) : (
                        <span className="text-ink-secondary">{u.role}</span>
                      )}
                    </td>
                    <td className="px-5 py-3.5 tabular-nums text-ink-muted">
                      {u.last_login_at ? u.last_login_at.slice(0, 16) : 'Sin registro'}
                    </td>
                    <td className="px-5 py-3.5 text-right">
                      {isPartner && u.id !== currentUser.id ? (
                        <button
                          type="button"
                          onClick={() => void handleToggleActive(u)}
                          className={`px-2.5 py-1 rounded-md border text-[11px] font-medium transition-colors ${
                            u.is_active
                              ? 'border-line text-status-ok hover:border-status-danger hover:text-status-danger'
                              : 'border-line text-ink-muted hover:border-status-ok hover:text-status-ok'
                          }`}
                        >
                          {u.is_active ? 'Activo' : 'Desactivado'}
                        </button>
                      ) : (
                        <span className="text-[11px] font-medium text-status-ok">
                          {u.is_active ? 'Activo' : 'Desactivado'}
                        </span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'auditoria' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar por usuario, acción o detalle…"
              className="flex-1 min-w-0 w-full sm:w-auto sm:min-w-[220px] rounded-lg border border-line bg-surface px-3.5 py-2 text-xs text-ink placeholder:text-ink-muted focus:outline-none focus:border-accent"
            />
            <Select
              size="sm"
              surface="surface"
              value={entityFilter}
              onChange={setEntityFilter}
              options={[
                { value: 'todos', label: 'Todos los módulos' },
                { value: 'user', label: 'Usuarios y accesos' },
                { value: 'client', label: 'Clientes y portal' },
                { value: 'matters', label: 'Expedientes' },
                { value: 'inbox', label: 'Buzón LexNET / DEHú' },
                { value: 'fiscal', label: 'Fiscal / Veri*factu' },
                { value: 'expense', label: 'Gastos' },
                { value: 'task', label: 'Agenda' },
              ]}
              className="w-full sm:w-52"
            />
          </div>

          <div className="bg-surface border border-line rounded-xl overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="border-b border-line text-ink-muted">
                <tr>
                  <th className="text-left font-medium px-5 py-3">Fecha (UTC)</th>
                  <th className="text-left font-medium px-5 py-3">Usuario</th>
                  <th className="text-left font-medium px-5 py-3">Acción</th>
                  <th className="text-left font-medium px-5 py-3">Descripción</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {logs.length === 0 ? (
                  <tr>
                    <td colSpan={4} className="px-5 py-8 text-center text-ink-muted">
                      <History className="w-5 h-5 text-accent mx-auto mb-1.5 opacity-70" />
                      Sin eventos coincidentes.
                    </td>
                  </tr>
                ) : (
                  logs.map((entry) => (
                    <tr key={entry.id} className="hover:bg-surface-hover">
                      <td className="px-5 py-3 tabular-nums text-ink-muted whitespace-nowrap">
                        {entry.created_at.slice(0, 19)}
                      </td>
                      <td className="px-5 py-3 font-medium text-ink whitespace-nowrap">
                        {entry.user_name}
                      </td>
                      <td className="px-5 py-3 font-mono text-[11px] text-accent whitespace-nowrap">
                        {entry.action}
                      </td>
                      <td className="px-5 py-3 text-ink-secondary">{entry.summary}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      <Modal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        title="Añadir miembro al despacho"
        subtitle="La contraseña inicial deberá tener al menos 8 caracteres"
      >
        <form onSubmit={handleCreateUser} className="space-y-4 text-xs">
          <label className="space-y-1 block">
            <span className="text-ink-muted block">Nombre completo *</span>
            <input
              required
              value={newUser.name}
              onChange={(e) => setNewUser({ ...newUser, name: e.target.value })}
              className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-sm text-ink"
            />
          </label>
          <label className="space-y-1 block">
            <span className="text-ink-muted block">Correo electrónico *</span>
            <input
              required
              type="email"
              value={newUser.email}
              onChange={(e) => setNewUser({ ...newUser, email: e.target.value })}
              className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-sm text-ink"
            />
          </label>
          <label className="space-y-1 block">
            <span className="text-ink-muted block">Contraseña inicial *</span>
            <input
              required
              type="password"
              minLength={8}
              value={newUser.password}
              onChange={(e) => setNewUser({ ...newUser, password: e.target.value })}
              className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-sm text-ink"
            />
          </label>
          <label className="space-y-1 block">
            <span className="text-ink-muted block">Rol y permisos</span>
            <Select
              value={newUser.role_key}
              onChange={(v) => setNewUser({ ...newUser, role_key: v as RoleKey })}
              options={ROLE_OPTIONS}
            />
          </label>
          <label className="space-y-1 block">
            <span className="text-ink-muted block">Número de colegiado (opcional)</span>
            <input
              value={newUser.bar_number}
              onChange={(e) => setNewUser({ ...newUser, bar_number: e.target.value })}
              className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-sm text-ink"
            />
          </label>
          <div className="pt-3 border-t border-line flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setAddOpen(false)}
              className="px-3.5 py-2 rounded-lg text-xs font-medium border border-line text-ink-secondary hover:bg-surface-hover"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-medium bg-accent text-accent-ink hover:bg-accent-hover disabled:opacity-60"
            >
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Crear usuario
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
