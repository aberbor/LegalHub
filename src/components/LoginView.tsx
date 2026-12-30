import React, { useEffect, useState } from 'react';
import { Moon, Sun, ArrowRight, Scale } from 'lucide-react';
import { apiRequest, setAuthToken } from '../lib/api';
import { SlidingTabs } from './SlidingControls';
import type { ThemeMode, User } from '../types';

interface LoginViewProps {
  theme: ThemeMode;
  onToggleTheme: () => void;
  onAuthenticated: (user: User) => void;
}

export function LoginView({ theme, onToggleTheme, onAuthenticated }: LoginViewProps) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [name, setName] = useState('');
  const [barNumber, setBarNumber] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [demoHint, setDemoHint] = useState<{
    email: string;
    demoPasswordHint: string | null;
  } | null>({
    email: 'prueba@legal.com',
    demoPasswordHint: 'legal1234',
  });

  useEffect(() => {
    apiRequest<{ email: string; demoPasswordHint: string | null }>('/api/auth/demo-hint')
      .then((res) => setDemoHint(res))
      .catch(() => {});
  }, []);

  const handleFillDemo = () => {
    if (!demoHint) return;
    setMode('login');
    setEmail(demoHint.email);
    if (demoHint.demoPasswordHint) {
      setPassword(demoHint.demoPasswordHint);
    }
    setError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const endpoint = mode === 'login' ? '/api/auth/login' : '/api/auth/register';
      const payload =
        mode === 'login'
          ? { email, password }
          : { name, email, password, bar_number: barNumber };
      const res = await apiRequest<{ token: string; user: User }>(endpoint, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setAuthToken(res.token);
      onAuthenticated(res.user);
    } catch (err: any) {
      setError(err?.message || 'No se pudo iniciar sesión.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen w-full overflow-x-clip bg-canvas text-ink flex flex-col">
      <header className="flex items-center justify-between gap-4 sm:gap-8 px-4 sm:px-6 lg:px-10 py-4 sm:py-5 border-b border-line">
        <div className="flex items-center gap-2.5 whitespace-nowrap shrink-0">
          <Scale className="w-5 h-5 text-accent" />
          <span className="font-display text-xl font-semibold tracking-tight text-ink">
            LegalHub
          </span>
        </div>
        <button
          type="button"
          onClick={onToggleTheme}
          className="flex items-center gap-2 px-3 py-1.5 rounded-lg border border-line text-xs font-medium text-ink-secondary hover:text-ink hover:bg-surface transition-colors whitespace-nowrap shrink-0"
          aria-label="Cambiar tema"
        >
          {theme === 'dark' ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
          <span>{theme === 'dark' ? 'Modo claro' : 'Modo oscuro'}</span>
        </button>
      </header>

      <main className="flex-1 grid lg:grid-cols-12 items-stretch">
        {/* Left editorial column */}
        <section className="lg:col-span-7 min-w-0 flex flex-col justify-between px-4 sm:px-12 lg:px-16 py-10 sm:py-12 lg:py-20 border-b lg:border-b-0 lg:border-r border-line">
          <div className="max-w-xl">
            <p className="text-xs font-medium text-accent tracking-wide">
              Gestión de despachos · Derecho digital y litigación
            </p>
            <h1 className="font-display text-3xl sm:text-5xl font-semibold text-ink mt-4 leading-[1.12] tracking-tight">
              Cada cliente, expediente y plazo en un solo lugar.
            </h1>
            <p className="text-base text-ink-secondary mt-6 leading-relaxed">
              Centraliza fichas de clientes, control de conflicto de intereses, documentación
              procesal con lectura asistida por IA, vencimientos en días hábiles y facturación
              con IVA e IRPF.
            </p>
          </div>

          <div className="mt-12 pt-8 border-t border-line grid grid-cols-1 sm:grid-cols-3 gap-8 max-w-xl">
            <div>
              <p className="font-mono text-lg font-medium text-ink tabular-nums">SQLite</p>
              <p className="text-xs text-ink-muted mt-1 leading-relaxed">
                Persistencia relacional real en servidor con documentos descargables.
              </p>
            </div>
            <div>
              <p className="font-mono text-lg font-medium text-ink tabular-nums">IA documental</p>
              <p className="text-xs text-ink-muted mt-1 leading-relaxed">
                Resúmenes, detección de partes y plazos accionables sobre PDF e imagen.
              </p>
            </div>
            <div>
              <p className="font-mono text-lg font-medium text-ink tabular-nums">IVA · IRPF</p>
              <p className="text-xs text-ink-muted mt-1 leading-relaxed">
                Minutas, suplidos y provisiones con vista lista para imprimir.
              </p>
            </div>
          </div>
        </section>

        {/* Right auth column */}
        <section className="lg:col-span-5 flex flex-col justify-center px-6 sm:px-12 lg:px-14 py-12 bg-surface">
          <div className="w-full max-w-sm mx-auto">
            <SlidingTabs
              tabs={
                [
                  { id: 'login', label: 'Iniciar sesión' },
                  { id: 'register', label: 'Crear cuenta' },
                ] as const
              }
              activeId={mode}
              onChange={(nextMode) => {
                setMode(nextMode);
                setError(null);
              }}
              size="sm"
              className="mb-7"
            />

            <form onSubmit={handleSubmit} className="space-y-4">
              {mode === 'register' && (
                <>
                  <div>
                    <label className="block text-xs font-medium text-ink-secondary mb-1.5">
                      Nombre completo
                    </label>
                    <input
                      type="text"
                      required
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Ej. Carlos Martín Pérez"
                      className="w-full px-3.5 py-2.5 text-sm rounded-lg bg-canvas border border-line text-ink placeholder:text-ink-muted/70 focus:outline-none focus:border-accent"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-ink-secondary mb-1.5">
                      N.º colegiado (opcional)
                    </label>
                    <input
                      type="text"
                      value={barNumber}
                      onChange={(e) => setBarNumber(e.target.value)}
                      placeholder="Ej. ICAS 19.420 (Sevilla)"
                      className="w-full px-3.5 py-2.5 text-sm rounded-lg bg-canvas border border-line text-ink placeholder:text-ink-muted/70 focus:outline-none focus:border-accent"
                    />
                  </div>
                </>
              )}

              <div>
                <label className="block text-xs font-medium text-ink-secondary mb-1.5">
                  Correo profesional
                </label>
                <input
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="abogado@legalhub.es"
                  className="w-full px-3.5 py-2.5 text-sm rounded-lg bg-canvas border border-line text-ink placeholder:text-ink-muted/70 focus:outline-none focus:border-accent"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-ink-secondary mb-1.5">
                  Contraseña
                </label>
                <input
                  type="password"
                  required
                  minLength={mode === 'register' ? 8 : 1}
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full px-3.5 py-2.5 text-sm rounded-lg bg-canvas border border-line text-ink placeholder:text-ink-muted/70 focus:outline-none focus:border-accent"
                />
              </div>

              {error && (
                <p className="text-xs text-status-danger border border-status-danger/30 bg-status-danger/5 rounded-lg px-3 py-2">
                  {error}
                </p>
              )}

              <button
                type="submit"
                disabled={loading}
                className="w-full flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-accent text-accent-ink text-sm font-semibold hover:bg-accent-hover transition-colors disabled:opacity-60"
              >
                <span>
                  {loading
                    ? 'Verificando...'
                    : mode === 'login'
                      ? 'Acceder al despacho'
                      : 'Registrar y entrar'}
                </span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </form>

            {mode === 'login' && demoHint && (
              <div className="mt-7 pt-5 border-t border-line">
                <p className="text-xs font-medium text-ink-secondary">
                  Cuenta de prueba con datos ficticios precargados
                </p>
                <div className="mt-2 font-mono text-xs text-ink-muted space-y-1">
                  <p>Usuario: <span className="text-ink">{demoHint.email}</span></p>
                  {demoHint.demoPasswordHint && (
                    <p>Contraseña: <span className="text-ink">{demoHint.demoPasswordHint}</span></p>
                  )}
                </div>
                {demoHint.demoPasswordHint && (
                  <button
                    type="button"
                    onClick={handleFillDemo}
                    className="mt-3 text-xs font-medium text-accent hover:underline"
                  >
                    Rellenar credenciales de prueba
                  </button>
                )}
              </div>
            )}
          </div>
        </section>
      </main>
    </div>
  );
}
