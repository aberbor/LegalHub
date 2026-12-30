export type ThemeMode = 'dark' | 'light';

export type NavSection =
  | 'dashboard'
  | 'assistant'
  | 'clients'
  | 'communications'
  | 'conflicts'
  | 'matters'
  | 'notifications'
  | 'documents'
  | 'agenda'
  | 'billing'
  | 'fiscal'
  | 'team';

export type RoleKey = 'socio' | 'abogado' | 'administracion' | 'pasante';

export interface User {
  id: number;
  name: string;
  email: string;
  role: string;
  role_key?: RoleKey;
  bar_number: string;
  is_active?: number | boolean;
  last_login_at?: string | null;
  created_at?: string;
}

export interface Client {
  id: number;
  type: 'fisica' | 'juridica';
  name: string;
  tax_id: string;
  email: string;
  phone: string;
  address: string;
  city: string;
  province: string;
  contact_person: string;
  notes: string;
  created_at: string;
  updated_at: string;
  matter_count?: number;
  active_matter_count?: number;
  document_count?: number;
}

export type MatterJurisdiction =
  | 'Civil'
  | 'Laboral'
  | 'Mercantil'
  | 'Administrativo'
  | 'Penal'
  | 'Digital';

export type MatterStatus =
  | 'Abierto'
  | 'En tramite'
  | 'Senalado'
  | 'Suspendido'
  | 'Cerrado';

export interface Matter {
  id: number;
  code: string;
  client_id: number;
  client_name?: string;
  client_tax_id?: string;
  title: string;
  jurisdiction: MatterJurisdiction;
  court: string;
  docket_number: string;
  opposing_party: string;
  opposing_counsel: string;
  phase: string;
  status: MatterStatus;
  responsible_lawyer: string;
  agreed_fee: number;
  description: string;
  opened_at: string;
  updated_at: string;
  document_count?: number;
  pending_task_count?: number;
}

export interface MatterLog {
  id: number;
  matter_id: number;
  entry_type: 'actuacion' | 'llamada' | 'escrito' | 'notificacion' | 'estado';
  title: string;
  details: string;
  author: string;
  created_at: string;
}

export interface DocumentAnalysisDeadline {
  title: string;
  date: string;
  days_hint: string;
  priority: 'baja' | 'media' | 'alta' | 'urgente';
  notes: string;
}

export interface DocumentAnalysis {
  summary: string;
  document_type: string;
  parties: string[];
  detected_client_info: string;
  key_dates: DocumentAnalysisDeadline[];
  risks_and_notes: string[];
  recommended_actions: string[];
  analyzed_at: string;
}

export interface LegalDocument {
  id: number;
  client_id: number | null;
  matter_id: number | null;
  client_name?: string | null;
  matter_code?: string | null;
  matter_title?: string | null;
  original_name: string;
  mime_type: string;
  size_bytes: number;
  category:
    | 'Demanda'
    | 'Notificacion LexNET'
    | 'Contrato'
    | 'Escrito'
    | 'Prueba'
    | 'Poder'
    | 'Factura'
    | 'Otro';
  notes: string;
  uploaded_by: string;
  shared_with_client?: number | boolean;
  created_at: string;
  ai_analysis: DocumentAnalysis | null;
  ai_analyzed_at: string | null;
}

export type TaskType = 'Plazo procesal' | 'Senalamiento' | 'Reunion' | 'Tarea interna';
export type TaskPriority = 'baja' | 'media' | 'alta' | 'urgente';
export type TaskStatus = 'pendiente' | 'en_curso' | 'hecho';

export interface AgendaTask {
  id: number;
  matter_id: number | null;
  client_id: number | null;
  matter_code?: string | null;
  matter_title?: string | null;
  client_name?: string | null;
  title: string;
  task_type: TaskType;
  due_date: string;
  due_time: string;
  priority: TaskPriority;
  status: TaskStatus;
  assignee: string;
  source: 'manual' | 'calculadora' | 'ia';
  notes: string;
  created_at: string;
}

export interface InvoiceLine {
  description: string;
  type: 'honorario' | 'suplido';
  quantity: number;
  unit_price: number;
}

export type InvoiceStatus = 'borrador' | 'emitida' | 'cobrada' | 'vencida';

export interface Invoice {
  id: number;
  invoice_number: string;
  client_id: number;
  matter_id: number | null;
  client_name?: string;
  client_tax_id?: string;
  client_address?: string;
  matter_code?: string | null;
  matter_title?: string | null;
  issue_date: string;
  due_date: string;
  concept: string;
  lines: InvoiceLine[];
  subtotal_fees: number;
  subtotal_expenses: number;
  vat_rate: number;
  vat_amount: number;
  irpf_rate: number;
  irpf_amount: number;
  advance_payment: number;
  total_amount: number;
  status: InvoiceStatus;
  notes: string;
  integrity_hash?: string | null;
  prev_hash?: string | null;
  chain_index?: number | null;
  issued_at_iso?: string | null;
  qr_payload?: string | null;
  created_at: string;
}

export interface ConflictMatch {
  source: 'cliente' | 'parte_contraria' | 'letrado_contrario' | 'contacto';
  matched_field: string;
  matched_value: string;
  severity: 'alta' | 'media';
  client_id: number;
  client_name: string;
  matter_id: number | null;
  matter_code: string | null;
  matter_title: string | null;
  matter_status: string | null;
  reason: string;
}

export interface DashboardSummary {
  counts: {
    clients: number;
    activeMatters: number;
    totalMatters: number;
    documents: number;
    pendingDeadlines: number;
    overdueDeadlines: number;
    pendingBilling: number;
    collectedBilling: number;
  };
  upcomingTasks: AgendaTask[];
  recentLogs: (MatterLog & { matter_code: string; matter_title: string })[];
  recentDocuments: LegalDocument[];
  pendingInvoices: Invoice[];
}

export interface GlobalSearchResults {
  clients: Client[];
  matters: Matter[];
  documents: LegalDocument[];
  tasks: AgendaTask[];
}

export interface NotifyTarget {
  section?: NavSection;
  clientId?: number;
  matterId?: number;
  taskId?: number;
  agendaTab?: 'tablero' | 'agenda' | 'calculadora';
  label?: string;
  onClick?: () => void;
}

export type NotifyFn = (
  tone: 'ok' | 'warn' | 'danger' | 'info',
  title: string,
  detail?: string,
  target?: NotifyTarget,
) => void;

export interface ToastMessage {
  id: number;
  tone: 'ok' | 'warn' | 'danger' | 'info';
  title: string;
  detail?: string;
  action?: {
    label: string;
    onClick: () => void;
  };
}

export type CommunicationChannel = 'call' | 'email';
export type CommunicationDirection = 'outbound' | 'inbound';

export interface Communication {
  id: number;
  client_id: number;
  matter_id: number | null;
  client_name?: string;
  client_phone?: string;
  client_email?: string;
  matter_code?: string | null;
  matter_title?: string | null;
  channel: CommunicationChannel;
  direction: CommunicationDirection;
  subject: string;
  body: string;
  phone_or_email: string;
  duration_seconds: number;
  outcome: string;
  has_audio: boolean;
  audio_mime_type: string | null;
  audio_size_bytes: number;
  transcript: string;
  ai_summary: string;
  author: string;
  occurred_at: string;
  created_at: string;
}

// ---------- AI ASSISTANT ----------
export interface AiReference {
  type: 'matter' | 'client' | 'web';
  id?: number;
  label: string;
  url?: string;
}

export interface AiProposedAction {
  kind: 'create_task';
  title: string;
  due_date: string;
  priority: TaskPriority;
  task_type: TaskType;
  matter_id: number | null;
  matter_code?: string | null;
  notes: string;
  status: 'pending' | 'confirmed' | 'cancelled';
  created_task_id?: number | null;
}

export interface AiMessage {
  id: number;
  conversation_id: number;
  role: 'user' | 'assistant';
  content: string;
  references: AiReference[];
  proposed_action: AiProposedAction | null;
  created_at: string;
}

export interface AiConversation {
  id: number;
  user_id: number;
  title: string;
  matter_id: number | null;
  updated_at: string;
  created_at: string;
  message_count?: number;
}

// ---------- LEXNET & DEHU INBOX ----------
export type InboxSource = 'lexnet' | 'dehu' | 'sede';
export type InboxStatus = 'pendiente' | 'revisada' | 'archivada';

export interface InboxNotification {
  id: number;
  source: InboxSource;
  status: InboxStatus;
  original_name: string;
  batch_name: string;
  document_id: number | null;
  matter_id: number | null;
  matter_code?: string | null;
  matter_title?: string | null;
  client_id?: number | null;
  client_name?: string | null;
  issuing_body: string;
  docket_number: string;
  notification_date: string;
  procedure_regime: 'procesal' | 'administrativo';
  deadline_days: number;
  deadline_unit: 'habiles' | 'naturales' | 'meses';
  suggested_deadline_date: string;
  suggested_title: string;
  priority: TaskPriority;
  summary: string;
  task_id: number | null;
  uploaded_by: string;
  created_at: string;
}

// ---------- FISCAL AEAT & EXPENSES ----------
export interface Expense {
  id: number;
  vendor_name: string;
  vendor_tax_id: string;
  invoice_number: string;
  issue_date: string;
  category: string;
  description: string;
  base_amount: number;
  vat_rate: number;
  vat_amount: number;
  irpf_rate: number;
  irpf_amount: number;
  total_amount: number;
  deductible: number | boolean;
  matter_id: number | null;
  matter_code?: string | null;
  document_id: number | null;
  created_by: string;
  created_at: string;
}

export interface TaxCheckIssue {
  severity: 'ok' | 'warn' | 'danger';
  code: string;
  message: string;
  detail?: string;
}

export interface TaxModel347Row {
  entity: string;
  tax_id: string;
  direction: 'emitida' | 'recibida';
  annual_total: number;
}

export interface FiscalCalendarItem {
  model: string;
  label: string;
  period: string;
  due_date: string;
  description: string;
  overdue: boolean;
  surcharge_hint?: string;
}

export interface OfficialGovPortal {
  id: string;
  name: string;
  agency: string;
  description: string;
  url: string;
}

export interface FiscalSummaryResponse {
  year: number;
  quarter: '1T' | '2T' | '3T' | '4T' | 'ANUAL';
  period_label: string;
  counts: {
    issued_invoices: number;
    expenses: number;
  };
  modelo_303: {
    casilla_01_base_devengada: number;
    casilla_03_cuota_devengada: number;
    casilla_28_base_soportada: number;
    casilla_29_cuota_soportada: number;
    resultado: number;
    due_date: string;
  };
  modelo_130: {
    ingresos_acumulados: number;
    gastos_deducibles_acumulados: number;
    rendimiento_neto: number;
    pago_20_por_ciento: number;
    retenciones_soportadas_irpf: number;
    resultado: number;
    due_date: string;
  };
  modelo_111: {
    perceptores: number;
    base_retenciones: number;
    cuota_ingresar: number;
    due_date: string;
  };
  modelo_390: {
    base_devengada_anual: number;
    iva_devengado_anual: number;
    base_soportada_anual: number;
    iva_soportado_anual: number;
    resultado_anual: number;
  };
  modelo_347: TaxModel347Row[];
  checks: TaxCheckIssue[];
  calendar: FiscalCalendarItem[];
  portals: OfficialGovPortal[];
}

export interface VerifactuChainStatus {
  valid: boolean;
  total_chained: number;
  broken_at_invoice: string | null;
  invoices: Invoice[];
}

// ---------- AUDIT LOG ----------
export interface AuditLogEntry {
  id: number;
  user_id: number | null;
  user_name: string;
  action: string;
  entity_type: string;
  entity_id: string;
  summary: string;
  created_at: string;
}

// ---------- CLIENT PORTAL ----------
export interface PortalLinkInfo {
  id: number;
  client_id: number;
  is_active: number | boolean;
  expires_at: string | null;
  last_accessed_at: string | null;
  created_by: string;
  created_at: string;
}

export interface PortalPayload {
  client: {
    id: number;
    name: string;
    tax_id: string;
    email: string;
    phone: string;
  };
  matters: Array<{
    id: number;
    code: string;
    title: string;
    jurisdiction: string;
    court: string;
    docket_number: string;
    phase: string;
    status: string;
    responsible_lawyer: string;
    opened_at: string;
    updated_at: string;
  }>;
  documents: Array<{
    id: number;
    original_name: string;
    mime_type: string;
    size_bytes: number;
    category: string;
    matter_code: string | null;
    created_at: string;
  }>;
  invoices: Array<{
    id: number;
    invoice_number: string;
    concept: string;
    issue_date: string;
    due_date: string;
    total_amount: number;
    status: string;
  }>;
  messages: Array<{
    id: number;
    direction: CommunicationDirection;
    subject: string;
    body: string;
    author: string;
    occurred_at: string;
  }>;
}

