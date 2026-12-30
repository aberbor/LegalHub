import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  LayoutDashboard,
  Users,
  ShieldAlert,
  Briefcase,
  FolderOpen,
  CalendarClock,
  ReceiptEuro,
  Search,
  Moon,
  Sun,
  LogOut,
  Menu,
  X,
  Scale,
  PhoneCall,
  Sparkles,
  Inbox,
  Landmark,
  ShieldCheck,
} from 'lucide-react';
import { apiRequest, setAuthToken } from './lib/api';
import { LoginView } from './components/LoginView';
import { DashboardView } from './components/DashboardView';
import { ClientsView } from './components/ClientsView';
import { ConflictsView } from './components/ConflictsView';
import { MattersView } from './components/MattersView';
import { DocumentsWorkspace } from './components/DocumentWorkspace';
import { AgendaView } from './components/AgendaView';
import { BillingView } from './components/BillingView';
import { AssistantView } from './components/AssistantView';
import { NotificationsInboxView } from './components/NotificationsInboxView';
import { FiscalView } from './components/FiscalView';
import { TeamAuditView } from './components/TeamAuditView';
import { ClientPortalView } from './components/ClientPortalView';
import { CommunicationsWorkspace, type QuickCallPayload } from './components/CommunicationsWorkspace';
import {
  FloatingCallDialer,
  triggerTelDialer,
  type ActiveCallTarget,
} from './components/FloatingCallDialer';
import { GlobalSearch } from './components/GlobalSearch';
import { ToastContainer } from './components/Toast';
import type { Client, Matter, NavSection, NotifyTarget, ThemeMode, ToastMessage, User } from './types';

const NAV_ITEMS: { id: NavSection; label: string; icon: typeof LayoutDashboard }[] = [
  { id: 'dashboard', label: 'Inicio', icon: LayoutDashboard },
  { id: 'assistant', label: 'Asistente IA', icon: Sparkles },
  { id: 'clients', label: 'Clientes', icon: Users },
  { id: 'communications', label: 'Comunicaciones', icon: PhoneCall },
  { id: 'conflicts', label: 'Conflictos', icon: ShieldAlert },
  { id: 'matters', label: 'Expedientes', icon: Briefcase },
  { id: 'notifications', label: 'LexNET / DEHú', icon: Inbox },
  { id: 'documents', label: 'Documentos', icon: FolderOpen },
  { id: 'agenda', label: 'Agenda y plazos', icon: CalendarClock },
  { id: 'billing', label: 'Facturación', icon: ReceiptEuro },
  { id: 'fiscal', label: 'Fiscal y AEAT', icon: Landmark },
  { id: 'team', label: 'Equipo y auditoría', icon: ShieldCheck },
];

interface SidebarNavProps {
  section: NavSection;
  onNavigate: (target: NavSection) => void;
}

function SidebarNav({ section, onNavigate }: SidebarNavProps) {
  const navRef = useRef<HTMLElement>(null);
  const itemRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [indicator, setIndicator] = useState<{ top: number; height: number; ready: boolean }>({
    top: 0,
    height: 0,
    ready: false,
  });

  const measure = useCallback(() => {
    const activeEl = itemRefs.current[section];
    if (!activeEl) return;
    setIndicator({
      top: activeEl.offsetTop,
      height: activeEl.offsetHeight,
      ready: true,
    });
  }, [section]);

  useLayoutEffect(() => {
    measure();
  }, [measure]);

  useEffect(() => {
    const navEl = navRef.current;
    if (!navEl) return;
    const ro = new ResizeObserver(measure);
    ro.observe(navEl);
    window.addEventListener('resize', measure);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [measure]);

  return (
    <nav ref={navRef} className="relative flex-1 px-3 py-4 space-y-1 overflow-y-auto overflow-x-hidden">
      {/* Smooth sliding active indicator pill + thin accent bar */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute left-3 right-3 top-0 rounded-lg bg-surface-elevated border border-line/60 flex items-center"
        style={{
          transform: `translate3d(0, ${indicator.top}px, 0)`,
          height: `${indicator.height}px`,
          opacity: indicator.ready ? 1 : 0,
          transition: indicator.ready
            ? 'transform 300ms cubic-bezier(0.22, 1, 0.36, 1), height 300ms cubic-bezier(0.22, 1, 0.36, 1), opacity 180ms ease'
            : 'none',
        }}
      >
        <span className="w-[2.5px] h-5 rounded-full bg-accent ml-0.5" />
      </span>

      {NAV_ITEMS.map((item) => {
        const Icon = item.icon;
        const active = section === item.id;
        return (
          <button
            key={item.id}
            ref={(el) => {
              itemRefs.current[item.id] = el;
            }}
            type="button"
            onClick={() => onNavigate(item.id)}
            className={`relative z-10 w-full min-w-0 flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-sm font-medium transition-colors duration-200 ${
              active
                ? 'text-accent'
                : 'text-ink-secondary hover:text-ink hover:bg-surface-hover/60'
            }`}
          >
            <Icon className="w-4 h-4 shrink-0" />
            <span className="truncate">{item.label}</span>
          </button>
        );
      })}
    </nav>
  );
}

export default function App() {
  const [theme, setTheme] = useState<ThemeMode>(() => {
    try {
      const saved = window.localStorage.getItem('lh_theme_mode');
      if (saved === 'light' || saved === 'dark') return saved;
    } catch {
      // ignore storage errors
    }
    return 'light';
  });

  const [user, setUser] = useState<User | null>(null);
  const [checkingSession, setCheckingSession] = useState(true);

  const [section, setSection] = useState<NavSection>('dashboard');
  const [selectedClientId, setSelectedClientId] = useState<number | null>(null);
  const [selectedMatterId, setSelectedMatterId] = useState<number | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [mobileMenuRendered, setMobileMenuRendered] = useState(false);
  const [mobileMenuClosing, setMobileMenuClosing] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);

  const [refreshSignal, setRefreshSignal] = useState(0);
  const [commsVersion, setCommsVersion] = useState(0);
  const [activeCall, setActiveCall] = useState<ActiveCallTarget | null>(null);
  const [pendingCreateClient, setPendingCreateClient] = useState(false);
  const [pendingCreateMatter, setPendingCreateMatter] = useState(false);
  const [preselectedClientForMatter, setPreselectedClientForMatter] = useState<number | null>(null);
  const [pendingTaskFocus, setPendingTaskFocus] = useState<{
    taskId: number;
    tab: 'tablero' | 'agenda';
  } | null>(null);

  const [portalToken] = useState<string | null>(() => {
    try {
      const qp = new URLSearchParams(window.location.search).get('portal');
      if (qp && qp.trim().length >= 20) return qp.trim();
      const hashMatch = window.location.hash.match(/^#\/portal\/([^/?#]+)/);
      if (hashMatch?.[1]) return decodeURIComponent(hashMatch[1]);
    } catch {
      // ignore URL errors
    }
    return null;
  });

  const [sharedClients, setSharedClients] = useState<Client[]>([]);
  const [sharedMatters, setSharedMatters] = useState<Matter[]>([]);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  // Sync Tailwind v4 .dark class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      window.localStorage.setItem('lh_theme_mode', theme);
    } catch {
      // ignore storage errors
    }
  }, [theme]);

  // Verify existing server session cookie if present (skip when viewing public client portal)
  useEffect(() => {
    if (portalToken) {
      setCheckingSession(false);
      return;
    }
    apiRequest<{ user: User }>('/api/auth/me')
      .then((res) => setUser(res.user))
      .catch(() => setUser(null))
      .finally(() => setCheckingSession(false));
  }, [portalToken]);

  useEffect(() => {
    if (!user || portalToken) return;
    if (section === 'assistant' || section === 'notifications') {
      Promise.all([
        apiRequest<{ clients: Client[] }>('/api/clients'),
        apiRequest<{ matters: Matter[] }>('/api/matters'),
      ])
        .then(([cRes, mRes]) => {
          setSharedClients(cRes.clients);
          setSharedMatters(mRes.matters);
        })
        .catch(() => {
          // ignore silent prefetch errors
        });
    }
  }, [user, portalToken, section, refreshSignal]);

  // Smooth mobile drawer enter/exit lifecycle
  useEffect(() => {
    if (mobileMenuOpen) {
      setMobileMenuRendered(true);
      setMobileMenuClosing(false);
      return;
    }
    if (mobileMenuRendered) {
      setMobileMenuClosing(true);
      const timer = window.setTimeout(() => {
        setMobileMenuRendered(false);
        setMobileMenuClosing(false);
      }, 210);
      return () => window.clearTimeout(timer);
    }
  }, [mobileMenuOpen, mobileMenuRendered]);

  // Global Cmd/Ctrl+K shortcut for instant search
  useEffect(() => {
    if (!user) return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [user]);

  const notify = useCallback(
    (tone: ToastMessage['tone'], title: string, detail?: string, target?: NotifyTarget) => {
      const id = Date.now() + Math.floor(Math.random() * 1000);

      let action: ToastMessage['action'];
      if (target) {
        if (target.onClick) {
          action = { label: target.label || 'Ver', onClick: target.onClick };
        } else if (target.taskId) {
          const tId = target.taskId;
          const tTab = target.agendaTab === 'tablero' ? 'tablero' : 'agenda';
          action = {
            label: target.label || 'Ver plazo en agenda',
            onClick: () => {
              setPendingCreateClient(false);
              setPendingCreateMatter(false);
              setPreselectedClientForMatter(null);
              setSelectedClientId(null);
              setSelectedMatterId(null);
              setPendingTaskFocus({ taskId: tId, tab: tTab });
              setSection('agenda');
              setMobileMenuOpen(false);
            },
          };
        } else if (target.matterId) {
          const mId = target.matterId;
          action = {
            label: target.label || 'Ver expediente',
            onClick: () => {
              setPendingCreateClient(false);
              setPendingCreateMatter(false);
              setPreselectedClientForMatter(null);
              setSection('matters');
              setSelectedMatterId(mId);
              setMobileMenuOpen(false);
            },
          };
        } else if (target.clientId) {
          const cId = target.clientId;
          action = {
            label: target.label || 'Ver ficha',
            onClick: () => {
              setPendingCreateClient(false);
              setPendingCreateMatter(false);
              setPreselectedClientForMatter(null);
              setSection('clients');
              setSelectedClientId(cId);
              setMobileMenuOpen(false);
            },
          };
        } else if (target.section) {
          const sec = target.section;
          const defaultLabel: Record<NavSection, string> = {
            dashboard: 'Ir a inicio',
            assistant: 'Abrir asistente IA',
            clients: 'Ver clientes',
            communications: 'Ver comunicaciones',
            conflicts: 'Ver conflictos',
            matters: 'Ver expedientes',
            notifications: 'Ver buzón LexNET',
            documents: 'Ver documentos',
            agenda: 'Ver en agenda',
            billing: 'Ver facturación',
            fiscal: 'Ver fiscal y AEAT',
            team: 'Ver equipo',
          };
          action = {
            label: target.label || defaultLabel[sec],
            onClick: () => {
              setSection(sec);
              setPendingCreateClient(false);
              setPendingCreateMatter(false);
              setPreselectedClientForMatter(null);
              if (sec !== 'clients') setSelectedClientId(null);
              if (sec !== 'matters') setSelectedMatterId(null);
              setMobileMenuOpen(false);
            },
          };
        }
      }

      setToasts((prev) => [...prev.slice(-3), { id, tone, title, detail, action }]);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, action ? 6000 : 4500);
    },
    [],
  );

  const dismissToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const bumpRefresh = useCallback(() => {
    setRefreshSignal((s) => s + 1);
  }, []);

  const startQuickCall = useCallback(
    (payload: QuickCallPayload) => {
      if (payload.phone) {
        triggerTelDialer(payload.phone);
      }
      setActiveCall({
        ...payload,
        triggerKey: Date.now() + Math.floor(Math.random() * 1000),
      });
    },
    [],
  );

  const toggleTheme = () => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  };

  const handleLogout = async () => {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } catch {
      // clear local state regardless
    }
    setAuthToken(null);
    setUser(null);
    setSection('dashboard');
    setSelectedClientId(null);
    setSelectedMatterId(null);
  };

  const navigateSection = (target: NavSection) => {
    setSection(target);
    setPendingCreateClient(false);
    setPendingCreateMatter(false);
    setPreselectedClientForMatter(null);
    if (target !== 'agenda') setPendingTaskFocus(null);
    if (target !== 'clients') setSelectedClientId(null);
    if (target !== 'matters') setSelectedMatterId(null);
    setMobileMenuOpen(false);
  };

  const openClient = (clientId: number) => {
    setPendingCreateClient(false);
    setPendingCreateMatter(false);
    setPreselectedClientForMatter(null);
    setSection('clients');
    setSelectedClientId(clientId);
    setMobileMenuOpen(false);
  };

  const openMatter = (matterId: number) => {
    setPendingCreateClient(false);
    setPendingCreateMatter(false);
    setPreselectedClientForMatter(null);
    setSection('matters');
    setSelectedMatterId(matterId);
    setMobileMenuOpen(false);
  };

  const currentBreadcrumb = (() => {
    if (section === 'clients' && selectedClientId) return 'Clientes / Ficha de cliente';
    if (section === 'matters' && selectedMatterId) return 'Expedientes / Ficha de asunto';
    const found = NAV_ITEMS.find((i) => i.id === section);
    return found?.label || 'Inicio';
  })();

  // Public standalone Client Portal (isolated from staff auth session)
  if (portalToken) {
    return <ClientPortalView token={portalToken} />;
  }

  if (checkingSession) {
    return (
      <div className="min-h-screen bg-canvas text-ink flex items-center justify-center">
        <div className="flex items-center gap-2.5 text-sm text-ink-muted">
          <Scale className="w-5 h-5 text-accent" />
          <span className="font-display text-lg text-ink">LegalHub</span>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <>
        <LoginView
          theme={theme}
          onToggleTheme={toggleTheme}
          onAuthenticated={(u) => {
            setUser(u);
            notify('ok', `Bienvenido/a, ${u.name}`);
          }}
        />
        <ToastContainer toasts={toasts} onDismiss={dismissToast} />
      </>
    );
  }

  const sidebarContent = (
    <div className="flex flex-col h-full w-full bg-surface border-r border-line overflow-x-hidden">
      <div className="flex items-center justify-between px-5 h-16 border-b border-line shrink-0">
        <button
          type="button"
          onClick={() => navigateSection('dashboard')}
          className="flex items-center gap-2.5 whitespace-nowrap shrink-0"
        >
          <Scale className="w-4.5 h-4.5 text-accent" />
          <span className="font-display text-lg font-semibold text-ink tracking-tight">
            LegalHub
          </span>
        </button>
        <button
          type="button"
          onClick={() => setMobileMenuOpen(false)}
          className="lg:hidden p-1 text-ink-muted hover:text-ink"
          aria-label="Cerrar menú"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <SidebarNav section={section} onNavigate={navigateSection} />

      <div className="p-4 border-t border-line shrink-0 space-y-3">
        <div className="min-w-0">
          <p className="text-xs font-semibold text-ink truncate">{user.name}</p>
          <p className="text-[11px] text-ink-muted truncate mt-0.5">
            {user.role}
            {user.bar_number ? ` · ${user.bar_number}` : ''}
          </p>
        </div>
        <button
          type="button"
          onClick={handleLogout}
          className="w-full flex items-center justify-center gap-2 py-2 px-3 rounded-lg border border-line text-xs font-medium text-ink-secondary hover:text-ink hover:bg-surface-hover transition-colors"
        >
          <LogOut className="w-3.5 h-3.5" />
          Cerrar sesión
        </button>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen w-full max-w-full overflow-x-clip bg-canvas text-ink flex">
      {/* Desktop sidebar */}
      <aside className="hidden lg:block w-60 shrink-0 sticky top-0 h-screen no-print">
        {sidebarContent}
      </aside>

      {/* Mobile drawer */}
      {mobileMenuRendered && (
        <div
          className={`fixed inset-0 z-40 lg:hidden flex bg-black/60 backdrop-blur-[2px] no-print ${
            mobileMenuClosing ? 'animate-backdrop-out' : 'animate-backdrop-in'
          }`}
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setMobileMenuOpen(false);
          }}
        >
          <aside
            className={`w-64 max-w-[85vw] h-full overflow-x-hidden shadow-2xl shadow-black/30 ${
              mobileMenuClosing ? 'animate-drawer-out' : 'animate-drawer-in'
            }`}
          >
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main viewport */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 h-16 bg-surface/95 backdrop-blur-sm border-b border-line px-3 sm:px-6 lg:px-8 flex items-center justify-between gap-2 sm:gap-4 no-print">
          <div className="flex items-center gap-2 sm:gap-3 flex-1 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-1.5 rounded-lg text-ink-secondary hover:text-ink hover:bg-surface-hover shrink-0"
              aria-label="Abrir menú"
            >
              <Menu className="w-5 h-5" />
            </button>
            <p className="text-xs sm:text-sm font-medium text-ink-secondary truncate">
              {currentBreadcrumb}
            </p>
          </div>

          <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              className="flex items-center gap-2 px-2.5 sm:px-3 py-1.5 rounded-lg border border-line bg-canvas text-xs text-ink-muted hover:text-ink hover:border-line-strong transition-colors whitespace-nowrap shrink-0"
              aria-label="Buscar en el despacho"
            >
              <Search className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Buscar en el despacho...</span>
              <span className="hidden md:inline font-mono text-[10px] text-ink-muted ml-1">
                ⌘K
              </span>
            </button>

            <button
              type="button"
              onClick={toggleTheme}
              className="p-2 rounded-lg border border-line text-ink-secondary hover:text-ink hover:bg-surface-hover transition-colors shrink-0"
              aria-label={theme === 'dark' ? 'Activar modo claro' : 'Activar modo oscuro'}
              title={theme === 'dark' ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'}
            >
              {theme === 'dark' ? (
                <Sun className="w-4 h-4" />
              ) : (
                <Moon className="w-4 h-4" />
              )}
            </button>
          </div>
        </header>

        <main className="flex-1 min-w-0 px-3.5 sm:px-6 lg:px-10 py-5 sm:py-6 lg:py-8 max-w-[1360px] w-full mx-auto">
          <div
            key={`${section}-${selectedClientId ?? 'list'}-${selectedMatterId ?? 'list'}`}
            className="animate-view-in min-w-0"
          >
            {section === 'dashboard' && (
              <DashboardView
                userName={user.name}
                onNavigate={navigateSection}
                onOpenMatter={openMatter}
                onOpenNewClient={() => {
                  setPendingCreateMatter(false);
                  setSection('clients');
                  setSelectedClientId(null);
                  setPendingCreateClient(true);
                }}
                onOpenNewMatter={() => {
                  setPendingCreateClient(false);
                  setSection('matters');
                  setSelectedMatterId(null);
                  setPreselectedClientForMatter(null);
                  setPendingCreateMatter(true);
                }}
                refreshSignal={refreshSignal}
              />
            )}

            {section === 'clients' && (
              <ClientsView
                selectedClientId={selectedClientId}
                onSelectClient={setSelectedClientId}
                onOpenMatter={openMatter}
                onOpenNewMatterForClient={(clientId) => {
                  setPendingCreateClient(false);
                  setSection('matters');
                  setSelectedMatterId(null);
                  setPreselectedClientForMatter(clientId);
                  setPendingCreateMatter(true);
                }}
                onStartCall={startQuickCall}
                commsVersion={commsVersion}
                onNotify={notify}
                onDataChanged={bumpRefresh}
                openCreate={pendingCreateClient}
                onCreateHandled={() => setPendingCreateClient(false)}
              />
            )}

            {section === 'communications' && (
              <CommunicationsWorkspace
                commsVersion={commsVersion}
                onStartCall={startQuickCall}
                onNotify={notify}
                onDataChanged={bumpRefresh}
                onOpenClient={openClient}
                onOpenMatter={openMatter}
              />
            )}

            {section === 'conflicts' && (
              <ConflictsView onOpenClient={openClient} onOpenMatter={openMatter} />
            )}

            {section === 'matters' && (
              <MattersView
                selectedMatterId={selectedMatterId}
                onSelectMatter={setSelectedMatterId}
                onOpenClient={openClient}
                onNotify={notify}
                onDataChanged={bumpRefresh}
                openCreate={pendingCreateMatter}
                onCreateHandled={() => {
                  setPendingCreateMatter(false);
                  setPreselectedClientForMatter(null);
                }}
                preselectedClientForNew={preselectedClientForMatter}
              />
            )}

            {section === 'documents' && (
              <DocumentsWorkspace
                onNotify={notify}
                onDataChanged={bumpRefresh}
                onOpenMatter={openMatter}
              />
            )}

            {section === 'agenda' && (
              <AgendaView
                onOpenMatter={openMatter}
                onNotify={notify}
                onDataChanged={bumpRefresh}
                focusTask={pendingTaskFocus}
                onFocusHandled={() => setPendingTaskFocus(null)}
              />
            )}

            {section === 'billing' && (
              <BillingView onNotify={notify} onDataChanged={bumpRefresh} />
            )}

            {section === 'assistant' && (
              <AssistantView
                clients={sharedClients}
                matters={sharedMatters}
                notify={notify}
                onNavigateClient={openClient}
                onNavigateMatter={openMatter}
                onTaskCreated={bumpRefresh}
              />
            )}

            {section === 'notifications' && (
              <NotificationsInboxView
                clients={sharedClients}
                matters={sharedMatters}
                notify={notify}
                onTaskCreated={bumpRefresh}
                onDataChanged={bumpRefresh}
              />
            )}

            {section === 'fiscal' && (
              <FiscalView notify={notify} onTaskCreated={bumpRefresh} />
            )}

            {section === 'team' && (
              <TeamAuditView currentUser={user} notify={notify} />
            )}
          </div>
        </main>
      </div>

      <GlobalSearch
        open={searchOpen}
        onClose={() => setSearchOpen(false)}
        onNavigateClient={openClient}
        onNavigateMatter={openMatter}
        onNavigateDocuments={() => navigateSection('documents')}
        onNavigateAgenda={() => navigateSection('agenda')}
      />

      <FloatingCallDialer
        target={activeCall}
        onClose={() => setActiveCall(null)}
        onCallSaved={() => {
          setCommsVersion((v) => v + 1);
          bumpRefresh();
        }}
        onNotify={notify}
      />

      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}
