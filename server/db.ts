import Database from 'better-sqlite3';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { buildVerifactuQrPayload, computeInvoiceIntegrityHash } from './fiscal.ts';

export const DATA_DIR = path.resolve(process.cwd(), 'data');
export const UPLOADS_DIR = path.resolve(process.cwd(), 'uploads');
const DB_PATH = path.join(DATA_DIR, 'legalhub.db');

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(UPLOADS_DIR, { recursive: true });

export const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

// Password hashing using Node crypto.scrypt with per-user salt
export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  const keyBuf = Buffer.from(keyHex, 'hex');
  const derivedBuf = crypto.scryptSync(password, salt, 64);
  if (keyBuf.length !== derivedBuf.length) return false;
  return crypto.timingSafeEqual(keyBuf, derivedBuf);
}

// Compute safe relative date strings around "today" so demo data always feels alive
function isoOffsetDays(days: number): string {
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

function isoDateTimeOffset(days: number, time = '10:00'): string {
  return `${isoOffsetDays(days)} ${time}:00`;
}

// Normalize accented Spanish text for PDF WinAnsi encoding safety
function toWinAnsiSafe(text: string): string {
  return text
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/\u20AC/g, 'EUR');
}

async function createSamplePdf(
  storedFilename: string,
  header: string,
  subtitle: string,
  bodyLines: string[],
): Promise<number> {
  const filePath = path.join(UPLOADS_DIR, storedFilename);
  const pdfDoc = await PDFDocument.create();
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const pageWidth = 595.28; // A4
  const pageHeight = 841.89;
  const margin = 52;
  const maxWidth = pageWidth - margin * 2;

  let page = pdfDoc.addPage([pageWidth, pageHeight]);
  let y = pageHeight - margin;

  // Header band line
  page.drawLine({
    start: { x: margin, y: y - 2 },
    end: { x: pageWidth - margin, y: y - 2 },
    thickness: 1.5,
    color: rgb(0.12, 0.23, 0.37),
  });
  y -= 24;

  page.drawText(toWinAnsiSafe('LEGALHUB · DOCUMENTO FICTICIO DE PRUEBA'), {
    x: margin,
    y,
    size: 8.5,
    font: fontBold,
    color: rgb(0.45, 0.48, 0.54),
  });
  y -= 22;

  page.drawText(toWinAnsiSafe(header), {
    x: margin,
    y,
    size: 16,
    font: fontBold,
    color: rgb(0.08, 0.12, 0.2),
  });
  y -= 20;

  page.drawText(toWinAnsiSafe(subtitle), {
    x: margin,
    y,
    size: 10.5,
    font: fontRegular,
    color: rgb(0.28, 0.33, 0.41),
  });
  y -= 26;

  page.drawLine({
    start: { x: margin, y },
    end: { x: pageWidth - margin, y },
    thickness: 0.75,
    color: rgb(0.82, 0.85, 0.89),
  });
  y -= 22;

  const fontSize = 10.2;
  const lineHeight = 15.2;

  const wrapLine = (line: string, font: typeof fontRegular, size: number): string[] => {
    if (!line.trim()) return [''];
    const words = toWinAnsiSafe(line).split(' ');
    const lines: string[] = [];
    let current = '';
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (font.widthOfTextAtSize(candidate, size) <= maxWidth) {
        current = candidate;
      } else {
        if (current) lines.push(current);
        current = word;
      }
    }
    if (current) lines.push(current);
    return lines;
  };

  for (const rawLine of bodyLines) {
    const isHeading = rawLine.startsWith('## ');
    const cleanText = isHeading ? rawLine.slice(3) : rawLine;
    const activeFont = isHeading ? fontBold : fontRegular;
    const activeSize = isHeading ? 11.2 : fontSize;

    const wrapped = wrapLine(cleanText, activeFont, activeSize);
    for (const w of wrapped) {
      if (y < margin + 36) {
        page = pdfDoc.addPage([pageWidth, pageHeight]);
        y = pageHeight - margin;
      }
      if (w) {
        page.drawText(w, {
          x: margin,
          y,
          size: activeSize,
          font: activeFont,
          color: isHeading ? rgb(0.12, 0.23, 0.37) : rgb(0.12, 0.16, 0.22),
        });
      }
      y -= isHeading ? lineHeight + 2 : lineHeight;
    }
    if (isHeading) y -= 2;
  }

  // Footer
  const footerY = 30;
  page.drawLine({
    start: { x: margin, y: footerY + 12 },
    end: { x: pageWidth - margin, y: footerY + 12 },
    thickness: 0.5,
    color: rgb(0.84, 0.87, 0.9),
  });
  page.drawText(
    toWinAnsiSafe('Aviso: Todos los nombres, NIF/CIF, expedientes y hechos de este documento son 100% ficticios.'),
    {
      x: margin,
      y: footerY,
      size: 7.5,
      font: fontRegular,
      color: rgb(0.45, 0.5, 0.56),
    },
  );

  const pdfBytes = await pdfDoc.save();
  fs.writeFileSync(filePath, pdfBytes);
  return pdfBytes.length;
}

export function initSchema() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'Abogada socia',
      bar_number TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS clients (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      type TEXT NOT NULL DEFAULT 'fisica',
      name TEXT NOT NULL,
      tax_id TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      address TEXT NOT NULL DEFAULT '',
      city TEXT NOT NULL DEFAULT '',
      province TEXT NOT NULL DEFAULT 'Sevilla',
      contact_person TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS matters (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      client_id INTEGER NOT NULL,
      title TEXT NOT NULL,
      jurisdiction TEXT NOT NULL,
      court TEXT NOT NULL DEFAULT '',
      docket_number TEXT NOT NULL DEFAULT '',
      opposing_party TEXT NOT NULL DEFAULT '',
      opposing_counsel TEXT NOT NULL DEFAULT '',
      phase TEXT NOT NULL DEFAULT 'Estudio inicial',
      status TEXT NOT NULL DEFAULT 'Abierto',
      responsible_lawyer TEXT NOT NULL DEFAULT 'Lucía Herrera Gómez',
      agreed_fee REAL NOT NULL DEFAULT 0,
      description TEXT NOT NULL DEFAULT '',
      opened_at TEXT NOT NULL,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS matter_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      matter_id INTEGER NOT NULL,
      entry_type TEXT NOT NULL DEFAULT 'actuacion',
      title TEXT NOT NULL,
      details TEXT NOT NULL DEFAULT '',
      author TEXT NOT NULL DEFAULT 'Lucía Herrera Gómez',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (matter_id) REFERENCES matters(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS documents (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      client_id INTEGER,
      matter_id INTEGER,
      original_name TEXT NOT NULL,
      stored_name TEXT NOT NULL UNIQUE,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      category TEXT NOT NULL DEFAULT 'Otro',
      notes TEXT NOT NULL DEFAULT '',
      uploaded_by TEXT NOT NULL DEFAULT 'Lucía Herrera Gómez',
      ai_analysis_json TEXT,
      ai_analyzed_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE SET NULL,
      FOREIGN KEY (matter_id) REFERENCES matters(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      matter_id INTEGER,
      client_id INTEGER,
      title TEXT NOT NULL,
      task_type TEXT NOT NULL DEFAULT 'Tarea interna',
      due_date TEXT NOT NULL,
      due_time TEXT NOT NULL DEFAULT '',
      priority TEXT NOT NULL DEFAULT 'media',
      status TEXT NOT NULL DEFAULT 'pendiente',
      assignee TEXT NOT NULL DEFAULT 'Lucía Herrera Gómez',
      source TEXT NOT NULL DEFAULT 'manual',
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (matter_id) REFERENCES matters(id) ON DELETE CASCADE,
      FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS invoices (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      invoice_number TEXT NOT NULL UNIQUE,
      client_id INTEGER NOT NULL,
      matter_id INTEGER,
      issue_date TEXT NOT NULL,
      due_date TEXT NOT NULL,
      concept TEXT NOT NULL,
      lines_json TEXT NOT NULL,
      subtotal_fees REAL NOT NULL DEFAULT 0,
      subtotal_expenses REAL NOT NULL DEFAULT 0,
      vat_rate REAL NOT NULL DEFAULT 21,
      vat_amount REAL NOT NULL DEFAULT 0,
      irpf_rate REAL NOT NULL DEFAULT 15,
      irpf_amount REAL NOT NULL DEFAULT 0,
      advance_payment REAL NOT NULL DEFAULT 0,
      total_amount REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'borrador',
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE RESTRICT,
      FOREIGN KEY (matter_id) REFERENCES matters(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS communications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      client_id INTEGER NOT NULL,
      matter_id INTEGER,
      channel TEXT NOT NULL DEFAULT 'call',
      direction TEXT NOT NULL DEFAULT 'outbound',
      subject TEXT NOT NULL DEFAULT '',
      body TEXT NOT NULL DEFAULT '',
      phone_or_email TEXT NOT NULL DEFAULT '',
      duration_seconds INTEGER NOT NULL DEFAULT 0,
      outcome TEXT NOT NULL DEFAULT '',
      audio_stored_name TEXT,
      audio_mime_type TEXT,
      audio_size_bytes INTEGER NOT NULL DEFAULT 0,
      transcript TEXT NOT NULL DEFAULT '',
      ai_summary TEXT NOT NULL DEFAULT '',
      author TEXT NOT NULL DEFAULT 'Lucía Herrera Gómez',
      occurred_at TEXT NOT NULL DEFAULT (datetime('now')),
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE CASCADE,
      FOREIGN KEY (matter_id) REFERENCES matters(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS ai_conversations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      title TEXT NOT NULL DEFAULT 'Nueva consulta',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS ai_messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      conversation_id INTEGER NOT NULL,
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      references_json TEXT NOT NULL DEFAULT '[]',
      proposed_action_json TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (conversation_id) REFERENCES ai_conversations(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS inbox_notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      source TEXT NOT NULL DEFAULT 'lexnet',
      regime TEXT NOT NULL DEFAULT 'procesal',
      external_ref TEXT NOT NULL DEFAULT '',
      sender_org TEXT NOT NULL DEFAULT '',
      subject TEXT NOT NULL DEFAULT '',
      received_at TEXT NOT NULL,
      deadline_days INTEGER,
      deadline_unit TEXT NOT NULL DEFAULT 'habiles',
      computed_due_date TEXT,
      document_id INTEGER,
      matter_id INTEGER,
      client_id INTEGER,
      status TEXT NOT NULL DEFAULT 'pendiente',
      extracted_json TEXT,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE SET NULL,
      FOREIGN KEY (matter_id) REFERENCES matters(id) ON DELETE SET NULL,
      FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS expenses (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      vendor_name TEXT NOT NULL,
      vendor_tax_id TEXT NOT NULL DEFAULT '',
      invoice_number TEXT NOT NULL DEFAULT '',
      issue_date TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'Otros',
      base_amount REAL NOT NULL DEFAULT 0,
      vat_rate REAL NOT NULL DEFAULT 21,
      vat_amount REAL NOT NULL DEFAULT 0,
      irpf_rate REAL NOT NULL DEFAULT 0,
      irpf_amount REAL NOT NULL DEFAULT 0,
      total_amount REAL NOT NULL DEFAULT 0,
      deductible INTEGER NOT NULL DEFAULT 1,
      document_id INTEGER,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (document_id) REFERENCES documents(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER,
      user_name TEXT NOT NULL DEFAULT 'Sistema',
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL DEFAULT '',
      summary TEXT NOT NULL,
      ip_address TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS client_portal_links (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      client_id INTEGER NOT NULL UNIQUE,
      token_hash TEXT NOT NULL UNIQUE,
      token_prefix TEXT NOT NULL DEFAULT '',
      expires_at TEXT,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_by_user_id INTEGER,
      last_accessed_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (client_id) REFERENCES clients(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_matters_client ON matters(client_id);
    CREATE INDEX IF NOT EXISTS idx_logs_matter ON matter_logs(matter_id);
    CREATE INDEX IF NOT EXISTS idx_docs_matter ON documents(matter_id);
    CREATE INDEX IF NOT EXISTS idx_docs_client ON documents(client_id);
    CREATE INDEX IF NOT EXISTS idx_tasks_due ON tasks(due_date);
    CREATE INDEX IF NOT EXISTS idx_invoices_client ON invoices(client_id);
    CREATE INDEX IF NOT EXISTS idx_comms_client ON communications(client_id);
    CREATE INDEX IF NOT EXISTS idx_comms_matter ON communications(matter_id);
    CREATE INDEX IF NOT EXISTS idx_comms_occurred ON communications(occurred_at);
    CREATE INDEX IF NOT EXISTS idx_ai_conv_user ON ai_conversations(user_id);
    CREATE INDEX IF NOT EXISTS idx_ai_msg_conv ON ai_messages(conversation_id);
    CREATE INDEX IF NOT EXISTS idx_inbox_status ON inbox_notifications(status);
    CREATE INDEX IF NOT EXISTS idx_expenses_date ON expenses(issue_date);
    CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at);
    CREATE INDEX IF NOT EXISTS idx_portal_client ON client_portal_links(client_id);
  `);

  // Idempotent column migrations for pre-existing SQLite databases
  ensureColumn('users', 'role_key', "TEXT NOT NULL DEFAULT 'abogado'");
  ensureColumn('users', 'is_active', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn('users', 'last_login_at', 'TEXT');
  ensureColumn('documents', 'shared_with_client', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('invoices', 'integrity_hash', 'TEXT');
  ensureColumn('invoices', 'prev_hash', 'TEXT');
  ensureColumn('invoices', 'chain_index', 'INTEGER');
  ensureColumn('invoices', 'issued_at_iso', 'TEXT');
  ensureColumn('invoices', 'qr_payload', 'TEXT');
}

function ensureColumn(table: string, column: string, definition: string) {
  const allowedTables = new Set(['users', 'documents', 'invoices']);
  if (!allowedTables.has(table)) return;
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

export function logAudit(params: {
  userId?: number | null;
  userName?: string;
  action: string;
  entityType: string;
  entityId?: string | number;
  summary: string;
  ipAddress?: string;
}) {
  try {
    db.prepare(
      `INSERT INTO audit_logs (user_id, user_name, action, entity_type, entity_id, summary, ip_address)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(
      params.userId ?? null,
      params.userName || 'Sistema',
      params.action,
      params.entityType,
      params.entityId !== undefined ? String(params.entityId) : '',
      params.summary,
      params.ipAddress || '',
    );
  } catch (err) {
    console.error('Audit log error:', err);
  }
}

export function recomputeAndChainInvoiceHashes() {
  const rows = db
    .prepare(
      `SELECT i.id, i.invoice_number, i.issue_date, i.subtotal_fees, i.vat_amount,
              i.irpf_amount, i.total_amount, i.status, i.integrity_hash, i.prev_hash,
              i.chain_index, i.issued_at_iso, i.created_at, c.tax_id as client_tax_id
       FROM invoices i
       JOIN clients c ON c.id = i.client_id
       WHERE i.status != 'borrador'
       ORDER BY i.issue_date ASC, i.id ASC`,
    )
    .all() as Array<{
    id: number;
    invoice_number: string;
    issue_date: string;
    subtotal_fees: number;
    vat_amount: number;
    irpf_amount: number;
    total_amount: number;
    status: string;
    integrity_hash: string | null;
    prev_hash: string | null;
    chain_index: number | null;
    issued_at_iso: string | null;
    created_at: string;
    client_tax_id: string;
  }>;

  let prevHash = '0'.repeat(64);
  const updateStmt = db.prepare(
    `UPDATE invoices
     SET integrity_hash = ?, prev_hash = ?, chain_index = ?, issued_at_iso = ?, qr_payload = ?
     WHERE id = ?`,
  );

  rows.forEach((row, idx) => {
    const chainIndex = idx + 1;
    const issuedAtIso = row.issued_at_iso || `${row.issue_date}T09:00:00.000Z`;
    const hash = computeInvoiceIntegrityHash({
      prevHash,
      invoiceNumber: row.invoice_number,
      issueDate: row.issue_date,
      clientTaxId: row.client_tax_id || '',
      subtotalFees: Number(row.subtotal_fees) || 0,
      vatAmount: Number(row.vat_amount) || 0,
      irpfAmount: Number(row.irpf_amount) || 0,
      totalAmount: Number(row.total_amount) || 0,
      issuedAtIso,
    });
    const qrPayload = buildVerifactuQrPayload({
      invoiceNumber: row.invoice_number,
      issueDate: row.issue_date,
      totalAmount: Number(row.total_amount) || 0,
      hash,
    });
    if (
      row.integrity_hash !== hash ||
      row.prev_hash !== prevHash ||
      row.chain_index !== chainIndex
    ) {
      updateStmt.run(hash, prevHash, chainIndex, issuedAtIso, qrPayload, row.id);
    }
    prevHash = hash;
  });
}

export const DEMO_EMAIL = (process.env.DEMO_USER_EMAIL || 'prueba@legal.com').trim().toLowerCase();
export const DEMO_PASSWORD = process.env.DEMO_USER_PASSWORD || 'legal1234';

export async function seedDatabaseIfEmpty() {
  initSchema();

  const existingUser = db
    .prepare('SELECT id FROM users WHERE email = ?')
    .get(DEMO_EMAIL) as { id: number } | undefined;

  if (!existingUser) {
    db.prepare(
      'INSERT INTO users (name, email, password_hash, role, role_key, bar_number, is_active) VALUES (?, ?, ?, ?, ?, ?, 1)',
    ).run(
      'Lucía Herrera Gómez',
      DEMO_EMAIL,
      hashPassword(DEMO_PASSWORD),
      'Abogada socia',
      'socio',
      'ICAS 14.892 (Sevilla)',
    );
    // Secondary team member for realistic assignment labels
    db.prepare(
      'INSERT INTO users (name, email, password_hash, role, role_key, bar_number, is_active) VALUES (?, ?, ?, ?, ?, ?, 1)',
    ).run(
      'Javier Domínguez Pardo',
      'javier@legalhub.es',
      hashPassword(crypto.randomBytes(24).toString('hex')),
      'Abogado asociado',
      'abogado',
      'ICAS 18.204 (Sevilla)',
    );
  }

  const clientCount = (db.prepare('SELECT COUNT(*) as c FROM clients').get() as { c: number }).c;
  if (clientCount > 0) {
    seedCommunicationsIfEmpty();
    await seedExtendedModulesIfEmpty();
    recomputeAndChainInvoiceHashes();
    return;
  }

  const insertClient = db.prepare(`
    INSERT INTO clients (type, name, tax_id, email, phone, address, city, province, contact_person, notes, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const c1 = Number(
    insertClient.run(
      'juridica',
      'Taller Gráfico Guadalquivir S.L.',
      'B91482033',
      'administracion@guadalquivirgrafico.example',
      '954 112 408',
      'Av. de la Innovación 14, Nave 3',
      'Sevilla',
      'Sevilla',
      'Rafael Molina Ruiz',
      'Cliente habitual de iguala mercantil y reclamaciones de impago. Prefiere comunicaciones por correo.',
      isoDateTimeOffset(-110),
      isoDateTimeOffset(-4),
    ).lastInsertRowid,
  );

  const c2 = Number(
    insertClient.run(
      'fisica',
      'Elena Morales Serrano',
      '28741059K',
      'elena.morales@correo.example',
      '622 418 905',
      'Calle Asunción 42, 3.º B',
      'Sevilla',
      'Sevilla',
      '',
      'Profesional autónoma del sector diseño. Asunto laboral y revisión de contrato de arrendamiento.',
      isoDateTimeOffset(-75),
      isoDateTimeOffset(-2),
    ).lastInsertRowid,
  );

  const c3 = Number(
    insertClient.run(
      'juridica',
      'Clínica Dental Nervión S.L.',
      'B90335182',
      'gerencia@clinicadentalnervion.example',
      '955 204 771',
      'Av. Eduardo Dato 68, Bajo',
      'Sevilla',
      'Sevilla',
      'Dra. Carmen Vega Ortiz',
      'Requiere cumplimiento RGPD, contratos de encargados de tratamiento y defensa frente a reclamación contractual.',
      isoDateTimeOffset(-90),
      isoDateTimeOffset(-6),
    ).lastInsertRowid,
  );

  const c4 = Number(
    insertClient.run(
      'fisica',
      'Marcos Valdivia Peña',
      '30984211T',
      'm.valdivia@correo.example',
      '619 883 210',
      'Calle Virgen de Luján 19, 1.º A',
      'Sevilla',
      'Sevilla',
      '',
      'Reclamación por retraso y defectos constructivos en reforma integral de vivienda.',
      isoDateTimeOffset(-52),
      isoDateTimeOffset(-1),
    ).lastInsertRowid,
  );

  const c5 = Number(
    insertClient.run(
      'juridica',
      'Transportes Aljarafe S.L.',
      'B41772904',
      'operaciones@transportesaljarafe.example',
      '954 908 312',
      'Pol. Ind. PISA, Calle Artesanía 9',
      'Mairena del Aljarafe',
      'Sevilla',
      'David Ríos Navarro',
      'Flota de 18 vehículos. Gestión contenciosa administrativa por sanciones de tráfico y litigio mercantil.',
      isoDateTimeOffset(-140),
      isoDateTimeOffset(-9),
    ).lastInsertRowid,
  );

  const c6 = Number(
    insertClient.run(
      'fisica',
      'Sofía Benítez Carmona',
      '47561902M',
      'sofia.benitez@correo.example',
      '644 705 118',
      'Calle Betis 54, 2.º Izq.',
      'Sevilla',
      'Sevilla',
      '',
      'Creadora de contenido y titular de marca registrada. Asesoramiento en propiedad intelectual y contratos SaaS.',
      isoDateTimeOffset(-28),
      isoDateTimeOffset(-3),
    ).lastInsertRowid,
  );

  const insertMatter = db.prepare(`
    INSERT INTO matters (code, client_id, title, jurisdiction, court, docket_number, opposing_party, opposing_counsel, phase, status, responsible_lawyer, agreed_fee, description, opened_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const m1 = Number(
    insertMatter.run(
      'EXP-2026-001',
      c1,
      'Reclamación de cantidad por facturas de imprenta',
      'Civil',
      'Juzgado de Primera Instancia n.º 8 de Sevilla',
      'J.O. 412/2026',
      'Inmobiliaria Triana Norte S.L.',
      'Despacho Salcedo & Asociados',
      'Contestación a la demanda',
      'En tramite',
      'Lucía Herrera Gómez',
      3200,
      'Procedimiento ordinario por impago de cinco facturas de producción gráfica y cartelería entregada durante 2025 por importe principal de 14.820 EUR más intereses moratorios.',
      isoOffsetDays(-84),
      isoDateTimeOffset(-1),
    ).lastInsertRowid,
  );

  const m2 = Number(
    insertMatter.run(
      'EXP-2026-002',
      c2,
      'Impugnación de despido objetivo y reclamación de indemnización',
      'Laboral',
      'Juzgado de lo Social n.º 4 de Sevilla',
      'AUTOS 289/2026',
      'Logística Bética Digital S.A.',
      'Bufete Romero Laboralistas',
      'Señalamiento de juicio',
      'Senalado',
      'Javier Domínguez Pardo',
      2400,
      'Demanda por despido improcedente tras amortización de puesto sin acreditación suficiente de causas organizativas. Incluye reclamación de bonus variable pendiente.',
      isoOffsetDays(-68),
      isoDateTimeOffset(-2),
    ).lastInsertRowid,
  );

  const m3 = Number(
    insertMatter.run(
      'EXP-2026-003',
      c3,
      'Revisión contractual y brecha de datos RGPD',
      'Digital',
      'Agencia Española de Protección de Datos (AEPD)',
      'EXP. AEPD-2026/0094',
      'Software Clínico Ibercloud S.L.',
      'Servicios Jurídicos Ibercloud',
      'Alegaciones previas',
      'Abierto',
      'Lucía Herrera Gómez',
      1950,
      'Incidente de seguridad atribuible a un proveedor externo de citas online. Preparación de informe de evaluación, notificación reglamentaria y adenda de encargado de tratamiento.',
      isoOffsetDays(-25),
      isoDateTimeOffset(-1),
    ).lastInsertRowid,
  );

  const m4 = Number(
    insertMatter.run(
      'EXP-2026-004',
      c4,
      'Defectos constructivos y penalización por retraso',
      'Civil',
      'Juzgado de Primera Instancia n.º 19 de Sevilla',
      'J.O. 118/2026',
      'Constructora Alcosa Obras S.L.',
      'Iñigo Castro Abogados',
      'Fase probatoria pericial',
      'En tramite',
      'Lucía Herrera Gómez',
      3800,
      'Reclamación derivada de contrato de ejecución de obra en vivienda particular por deficiencias de impermeabilización y retraso de 14 semanas sobre fecha pactada.',
      isoOffsetDays(-49),
      isoDateTimeOffset(-3),
    ).lastInsertRowid,
  );

  const m5 = Number(
    insertMatter.run(
      'EXP-2026-005',
      c5,
      'Recurso contencioso contra sanción de transporte',
      'Administrativo',
      'Juzgado de lo Contencioso-Administrativo n.º 2 de Sevilla',
      'P.A. 74/2026',
      'Consejería de Fomento (Junta de Andalucía)',
      'Letrado de la Junta de Andalucía',
      'Demanda admitida',
      'En tramite',
      'Javier Domínguez Pardo',
      1600,
      'Recurso frente a resolución sancionadora de 4.001 EUR por supuesta manipulación de disco tacógrafo en ruta Sevilla-Córdoba.',
      isoOffsetDays(-60),
      isoDateTimeOffset(-5),
    ).lastInsertRowid,
  );

  const m6 = Number(
    insertMatter.run(
      'EXP-2026-006',
      c6,
      'Contrato de licencia de uso y cesión de imagen',
      'Mercantil',
      'Extrajudicial',
      'EXT-2026-11',
      'Moda Sur Retail S.L.',
      'Asesoría Interna Moda Sur',
      'Negociación de borrador',
      'Abierto',
      'Lucía Herrera Gómez',
      1250,
      'Negociación de cláusulas de exclusividad territorial, plazo de explotación en redes sociales y remuneración variable por ventas atribuidas.',
      isoOffsetDays(-16),
      isoDateTimeOffset(-2),
    ).lastInsertRowid,
  );

  const m7 = Number(
    insertMatter.run(
      'EXP-2025-041',
      c1,
      'Resolución amistosa de arrendamiento de nave industrial',
      'Civil',
      'Extrajudicial',
      'EXT-2025-41',
      'Patrimonios Hispalis S.L.',
      '',
      'Acuerdo firmado y cerrado',
      'Cerrado',
      'Lucía Herrera Gómez',
      1100,
      'Liquidación de fianza y pacto de entrega anticipada de llaves sin penalización en Polígono Calonge.',
      isoOffsetDays(-160),
      isoDateTimeOffset(-35),
    ).lastInsertRowid,
  );

  // Matter logs (bitácora)
  const insertLog = db.prepare(`
    INSERT INTO matter_logs (matter_id, entry_type, title, details, author, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `);
  insertLog.run(
    m1,
    'notificacion',
    'Recepción de cédula de emplazamiento LexNET',
    'Admitida a trámite la demanda ordinaria. Se concede plazo de 20 días hábiles para contestación o traslado posterior.',
    'Lucía Herrera Gómez',
    isoDateTimeOffset(-6, '09:30'),
  );
  insertLog.run(
    m1,
    'llamada',
    'Llamada con Rafael Molina (Taller Gráfico Guadalquivir)',
    'Confirma que conserva albaranes firmados de las entregas de septiembre y octubre. Los subirá esta semana.',
    'Lucía Herrera Gómez',
    isoDateTimeOffset(-3, '16:15'),
  );
  insertLog.run(
    m2,
    'escrito',
    'Aportación de nóminas y correos de objetivos',
    'Presentado escrito complementario de prueba documental previa al acto de conciliación judicial.',
    'Javier Domínguez Pardo',
    isoDateTimeOffset(-4, '11:45'),
  );
  insertLog.run(
    m3,
    'actuacion',
    'Reunión de auditoría inicial de brecha RGPD',
    'Se identifica acceso indebido a agenda de citas durante 3 horas. Pendiente respuesta formal de Ibercloud sobre logs.',
    'Lucía Herrera Gómez',
    isoDateTimeOffset(-2, '12:00'),
  );
  insertLog.run(
    m4,
    'notificacion',
    'Designación de perito arquitecto',
    'El juzgado notifica aceptación del cargo pericial y señala visita a la vivienda para revisión de humedades.',
    'Lucía Herrera Gómez',
    isoDateTimeOffset(-5, '10:20'),
  );
  insertLog.run(
    m6,
    'escrito',
    'Envío de versión comentada de contrato v2',
    'Se propone limitar la exclusividad a Andalucía Occidental y fijar un mínimo garantizado de 2.500 EUR/trimestre.',
    'Lucía Herrera Gómez',
    isoDateTimeOffset(-2, '17:05'),
  );

  // Sample downloadable PDFs inside uploads/
  const pdf1Name = 'seed-notif-lexnet-412-2026.pdf';
  const pdf1Size = await createSamplePdf(
    pdf1Name,
    'CEDULA DE EMPLAZAMIENTO Y DILIGENCIA DE ORDENACION',
    'Juzgado de Primera Instancia n. 8 de Sevilla · Autos J.O. 412/2026',
    [
      '## 1. Datos de la notificacion',
      `Fecha de puesta a disposicion en LexNET: ${isoOffsetDays(-6)} a las 09:12 horas.`,
      'Organo judicial: Juzgado de Primera Instancia numero 8 de Sevilla (Av. de la Buhaira 26).',
      'Parte actora: Taller Grafico Guadalquivir S.L. (CIF B91482033).',
      'Parte demandada: Inmobiliaria Triana Norte S.L. (CIF B41908211).',
      'Cuantia del procedimiento: 14.820,00 EUR de principal mas intereses legales moratorios.',
      '',
      '## 2. Resolucion acordada',
      'Por presentada la demanda de juicio ordinario junto con los documentos de facturas impagadas F-2025-188 a F-2025-192 y albaranes de entrega. Se acuerda su admision a tramite.',
      '',
      '## 3. Plazos procesales conferidos',
      `- Se confiere a las partes plazo de 10 dias habiles (vencimiento estimado: ${isoOffsetDays(8)}) para subsanar la designacion de letrado y procurador o aportar poder apud acta.`,
      `- Se senala fecha limite de ${isoOffsetDays(18)} para la contestacion formal a la demanda y proposicion de documental adicional.`,
      `- Audiencia previa prevista de forma orientativa para el dia ${isoOffsetDays(42)} a las 10:30 horas en Sala de Vistas 4.`,
      '',
      '## 4. Advertencias legales',
      'El transcurso del plazo sin verificar el tramite comportara la preclusion del derecho conforme al articulo 136 de la Ley de Enjuiciamiento Civil.',
    ],
  );

  const pdf2Name = 'seed-demanda-despido-elena.pdf';
  const pdf2Size = await createSamplePdf(
    pdf2Name,
    'CARTA DE DESPIDO OBJETIVO Y LIQUIDACION',
    'Logistica Betica Digital S.A. · Trabajadora: Elena Morales Serrano',
    [
      '## Datos de la comunicacion',
      `Sevilla, a ${isoOffsetDays(-35)}.`,
      'Destinataria: Dña. Elena Morales Serrano (NIF 28741059K).',
      'Puesto: Responsable de Diseno UX y Contenidos Digitales. Antiguedad: 14/03/2021.',
      '',
      '## Hechos y causa alegada',
      'La direccion de la empresa le comunica la extincion de su contrato de trabajo por causas objetivas organizativas y productivas (art. 52.c del Estatuto de los Trabajadores), debido a la internalizacion de proyectos en otro departamento.',
      '',
      '## Condiciones economicas y plazos',
      `Fecha de efectos del despido: ${isoOffsetDays(-20)}.`,
      'Indemnizacion puesta a disposicion (20 dias por ano): 11.420,50 EUR.',
      'Preaviso abonado en nomina: 15 dias naturales por valor de 1.650,00 EUR.',
      `Plazo legal de impugnacion judicial: 20 dias habiles desde la fecha de efectos (limite orientativo: ${isoOffsetDays(4)}).`,
    ],
  );

  const pdf3Name = 'seed-informe-brecha-rgpd.pdf';
  const pdf3Size = await createSamplePdf(
    pdf3Name,
    'INFORME PRELIMINAR DE INCIDENTE DE SEGURIDAD (RGPD)',
    'Clinica Dental Nervion S.L. · Proveedor afectado: Software Clinico Ibercloud S.L.',
    [
      '## Resumen del incidente',
      `Fecha de deteccion: ${isoOffsetDays(-4)} a las 08:40 horas.`,
      'Sistemas afectados: Modulo web de reserva de citas online (no afecta a radiografias ni historial clinico completo).',
      'Alcance estimado: 184 pacientes con nombre, telefono y franja horaria de cita potencialmente visibles durante 3 horas.',
      '',
      '## Obligaciones y plazos criticos',
      `- Notificacion de brecha a la AEPD en plazo de 72 horas desde el conocimiento (limite urgente: ${isoOffsetDays(1)}).`,
      `- Requerimiento formal a Software Clinico Ibercloud S.L. para entrega de logs forenses antes del ${isoOffsetDays(6)}.`,
      '- Revision de adenda de Encargado del Tratamiento conforme al articulo 28 del Reglamento (UE) 2016/679.',
      '',
      '## Riesgo identificado',
      'Ausencia de doble factor de autenticacion en el panel de soporte del proveedor externo.',
    ],
  );

  const pdf4Name = 'seed-contrato-licencia-sofia.pdf';
  const pdf4Size = await createSamplePdf(
    pdf4Name,
    'BORRADOR DE CONTRATO DE LICENCIA DE IMAGEN Y MARCA',
    'Entre Sofia Benitez Carmona y Moda Sur Retail S.L.',
    [
      '## Objeto del contrato',
      'La titular cede a la empresa una licencia no exclusiva de uso de imagen y activos creativos para la campana Primavera-Verano 2027 en Espana y Portugal.',
      '',
      '## Duracion y condiciones economicas',
      `Inicio de vigencia: ${isoOffsetDays(15)}. Duracion inicial: 12 meses prorrogables por mutuo acuerdo.`,
      'Honorarios fijos: 9.000,00 EUR mas IVA, abonados en tres plazos trimestrales de 3.000,00 EUR.',
      'Clausula a revisar: La version actual incluye cesion indefinida en redes sociales y penalizacion desproporcionada de 15.000 EUR por colaboracion con terceros.',
      '',
      '## Fecha limite de firma propuesta',
      `Se solicita respuesta y comentarios finales antes del ${isoOffsetDays(9)}.`,
    ],
  );

  const pdf5Name = 'seed-dictamen-pericial-alcosa.pdf';
  const pdf5Size = await createSamplePdf(
    pdf5Name,
    'INFORME PERICIAL DE DEFICIENCIAS CONSTRUCTIVAS',
    'Vivienda Calle Virgen de Lujan 19, 1. A · Sevilla',
    [
      '## Conclusiones tecnicas',
      '1. Se detectan filtraciones activas en cerramiento de terraza atribuibles a ejecucion defectuosa de lamina asfaltica.',
      '2. Valoracion economica de subsanacion y pintura: 18.640,00 EUR (IVA incluido).',
      '3. Retraso documentado sobre calendario contractual: 98 dias naturales (14 semanas).',
      '',
      '## Actuaciones pendientes',
      `Visita de ratificacion conjunta con el perito judicial senalada para el ${isoOffsetDays(11)} a las 11:00 horas.`,
    ],
  );

  const pdf6Name = 'seed-recurso-sancion-aljarafe.pdf';
  const pdf6Size = await createSamplePdf(
    pdf6Name,
    'ESCRITO DE ADMISION DE RECURSO CONTENCIOSO-ADMINISTRATIVO',
    'Juzgado de lo Contencioso n. 2 de Sevilla · P.A. 74/2026',
    [
      '## Datos del procedimiento',
      'Recurrente: Transportes Aljarafe S.L. (CIF B41772904).',
      'Administracion demandada: Consejeria de Fomento de la Junta de Andalucia.',
      'Acto impugnado: Sancion por importe de 4.001,00 EUR (Exp. SAN-SE-2025/1842).',
      '',
      '## Tramite acordado',
      `Se requiere a la Administracion la remision del expediente administrativo antes del ${isoOffsetDays(14)}.`,
      `Vista oral fijada para el dia ${isoOffsetDays(38)} a las 09:45 horas.`,
    ],
  );

  const insertDoc = db.prepare(`
    INSERT INTO documents (client_id, matter_id, original_name, stored_name, mime_type, size_bytes, category, notes, uploaded_by, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  insertDoc.run(
    c1,
    m1,
    'Notificacion_LexNET_JO_412_2026.pdf',
    pdf1Name,
    'application/pdf',
    pdf1Size,
    'Notificacion LexNET',
    'Cédula de emplazamiento recién descargada. Ideal para probar el análisis IA de plazos.',
    'Lucía Herrera Gómez',
    isoDateTimeOffset(-6, '09:35'),
  );
  insertDoc.run(
    c2,
    m2,
    'Carta_Despido_Objetivo_Elena_Morales.pdf',
    pdf2Name,
    'application/pdf',
    pdf2Size,
    'Prueba',
    'Carta entregada por Logística Bética Digital S.A. con fecha límite de impugnación.',
    'Javier Domínguez Pardo',
    isoDateTimeOffset(-28, '13:10'),
  );
  insertDoc.run(
    c3,
    m3,
    'Informe_Incidente_RGPD_Clinica_Nervion.pdf',
    pdf3Name,
    'application/pdf',
    pdf3Size,
    'Escrito',
    'Resumen preliminar de la brecha de seguridad del proveedor Ibercloud.',
    'Lucía Herrera Gómez',
    isoDateTimeOffset(-3, '10:05'),
  );
  insertDoc.run(
    c6,
    m6,
    'Borrador_Contrato_Licencia_Imagen_v2.pdf',
    pdf4Name,
    'application/pdf',
    pdf4Size,
    'Contrato',
    'Revisar cláusula de exclusividad y cesión indefinida antes de firma.',
    'Lucía Herrera Gómez',
    isoDateTimeOffset(-2, '17:15'),
  );
  insertDoc.run(
    c4,
    m4,
    'Informe_Pericial_Humedades_Lujan19.pdf',
    pdf5Name,
    'application/pdf',
    pdf5Size,
    'Prueba',
    'Valoración económica de reparación redactada por arquitecto colegiado.',
    'Lucía Herrera Gómez',
    isoDateTimeOffset(-12, '11:20'),
  );
  insertDoc.run(
    c5,
    m5,
    'Admision_Recurso_PA_74_2026.pdf',
    pdf6Name,
    'application/pdf',
    pdf6Size,
    'Notificacion LexNET',
    'Decreto de admisión con fecha de vista oral en Juzgado de lo Contencioso n.º 2.',
    'Javier Domínguez Pardo',
    isoDateTimeOffset(-15, '14:00'),
  );

  // Tasks & procedural deadlines
  const insertTask = db.prepare(`
    INSERT INTO tasks (matter_id, client_id, title, task_type, due_date, due_time, priority, status, assignee, source, notes, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  insertTask.run(
    m3,
    c3,
    'Notificar brecha de seguridad a la AEPD (72h)',
    'Plazo procesal',
    isoOffsetDays(1),
    '14:00',
    'urgente',
    'en_curso',
    'Lucía Herrera Gómez',
    'manual',
    'Adjuntar medidas de contención aplicadas por la clínica.',
    isoDateTimeOffset(-3),
  );
  insertTask.run(
    m2,
    c2,
    'Confirmar testigos y prueba documental laboral',
    'Tarea interna',
    isoOffsetDays(2),
    '12:00',
    'alta',
    'pendiente',
    'Javier Domínguez Pardo',
    'manual',
    'Revisar correo de objetivos anuales y capturas de entregas.',
    isoDateTimeOffset(-4),
  );
  insertTask.run(
    m1,
    c1,
    'Subsanar poder apud acta en J.O. 412/2026',
    'Plazo procesal',
    isoOffsetDays(5),
    '13:30',
    'alta',
    'pendiente',
    'Lucía Herrera Gómez',
    'calculadora',
    'Calculado a 10 días hábiles desde la notificación LexNET.',
    isoDateTimeOffset(-5),
  );
  insertTask.run(
    m4,
    c4,
    'Visita de inspección pericial en C/ Virgen de Luján',
    'Senalamiento',
    isoOffsetDays(11),
    '11:00',
    'media',
    'pendiente',
    'Lucía Herrera Gómez',
    'manual',
    'Acudir con copia del informe pericial y planos originales.',
    isoDateTimeOffset(-6),
  );
  insertTask.run(
    m6,
    c6,
    'Reunión de cierre contractual con Sofía Benítez',
    'Reunion',
    isoOffsetDays(3),
    '17:30',
    'media',
    'pendiente',
    'Lucía Herrera Gómez',
    'manual',
    'Validar redacción final de exclusividad territorial.',
    isoDateTimeOffset(-2),
  );
  insertTask.run(
    m5,
    c5,
    'Comprobar remisión de expediente administrativo',
    'Plazo procesal',
    isoOffsetDays(-2),
    '15:00',
    'alta',
    'pendiente',
    'Javier Domínguez Pardo',
    'manual',
    'Revisar en LexNET si la Junta ha aportado las pruebas del tacógrafo.',
    isoDateTimeOffset(-14),
  );
  insertTask.run(
    m1,
    c1,
    'Solicitar albaranes sellados de octubre a cliente',
    'Tarea interna',
    isoOffsetDays(-1),
    '10:00',
    'media',
    'hecho',
    'Lucía Herrera Gómez',
    'manual',
    'Cliente envió carpeta escaneada por correo el viernes.',
    isoDateTimeOffset(-7),
  );
  insertTask.run(
    m5,
    c5,
    'Vista oral P.A. 74/2026 — Juzgado Contencioso n.º 2',
    'Senalamiento',
    isoOffsetDays(38),
    '09:45',
    'alta',
    'pendiente',
    'Javier Domínguez Pardo',
    'manual',
    'Sala de Vistas 2, Av. de la Buhaira.',
    isoDateTimeOffset(-15),
  );

  // Invoices (with IVA 21%, IRPF 15% for corporate clients, suplidos exempt from IVA/IRPF)
  const insertInvoice = db.prepare(`
    INSERT INTO invoices (invoice_number, client_id, matter_id, issue_date, due_date, concept, lines_json, subtotal_fees, subtotal_expenses, vat_rate, vat_amount, irpf_rate, irpf_amount, advance_payment, total_amount, status, notes, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const calcInvoice = (
    lines: { description: string; type: 'honorario' | 'suplido'; quantity: number; unit_price: number }[],
    vatRate: number,
    irpfRate: number,
    advance: number,
  ) => {
    const subtotalFees = lines
      .filter((l) => l.type === 'honorario')
      .reduce((acc, l) => acc + l.quantity * l.unit_price, 0);
    const subtotalExpenses = lines
      .filter((l) => l.type === 'suplido')
      .reduce((acc, l) => acc + l.quantity * l.unit_price, 0);
    const vatAmount = +(subtotalFees * (vatRate / 100)).toFixed(2);
    const irpfAmount = +(subtotalFees * (irpfRate / 100)).toFixed(2);
    const total = +(subtotalFees + vatAmount - irpfAmount + subtotalExpenses - advance).toFixed(2);
    return { subtotalFees, subtotalExpenses, vatAmount, irpfAmount, total };
  };

  const inv1Lines = [
    { description: 'Provisión inicial dirección letrada J.O. 412/2026', type: 'honorario' as const, quantity: 1, unit_price: 1600 },
    { description: 'Suplido derechos de procurador (nota simple y tasa)', type: 'suplido' as const, quantity: 1, unit_price: 185 },
  ];
  const inv1 = calcInvoice(inv1Lines, 21, 15, 0);
  insertInvoice.run(
    '2026-001',
    c1,
    m1,
    isoOffsetDays(-45),
    isoOffsetDays(-15),
    'Honorarios fase de demanda J.O. 412/2026',
    JSON.stringify(inv1Lines),
    inv1.subtotalFees,
    inv1.subtotalExpenses,
    21,
    inv1.vatAmount,
    15,
    inv1.irpfAmount,
    0,
    inv1.total,
    'cobrada',
    'Transferencia recibida en cuenta despacho.',
    isoDateTimeOffset(-45),
  );

  const inv2Lines = [
    { description: 'Estudio y redacción de demanda por despido objetivo', type: 'honorario' as const, quantity: 1, unit_price: 950 },
    { description: 'Asistencia a acto previo de conciliación CMAC', type: 'honorario' as const, quantity: 1, unit_price: 350 },
  ];
  const inv2 = calcInvoice(inv2Lines, 21, 0, 300);
  insertInvoice.run(
    '2026-002',
    c2,
    m2,
    isoOffsetDays(-20),
    isoOffsetDays(10),
    'Primera minuta procedimiento laboral AUTOS 289/2026',
    JSON.stringify(inv2Lines),
    inv2.subtotalFees,
    inv2.subtotalExpenses,
    21,
    inv2.vatAmount,
    0,
    inv2.irpfAmount,
    300,
    inv2.total,
    'emitida',
    'Persona física sin retención IRPF. Descontada provisión previa de 300 EUR.',
    isoDateTimeOffset(-20),
  );

  const inv3Lines = [
    { description: 'Auditoría incidente de seguridad RGPD y redacción informe', type: 'honorario' as const, quantity: 1, unit_price: 1200 },
    { description: 'Revisión contractual adenda encargado tratamiento', type: 'honorario' as const, quantity: 1, unit_price: 450 },
  ];
  const inv3 = calcInvoice(inv3Lines, 21, 15, 0);
  insertInvoice.run(
    '2026-003',
    c3,
    m3,
    isoOffsetDays(-12),
    isoOffsetDays(-2),
    'Asesoramiento incidente RGPD y cumplimiento AEPD',
    JSON.stringify(inv3Lines),
    inv3.subtotalFees,
    inv3.subtotalExpenses,
    21,
    inv3.vatAmount,
    15,
    inv3.irpfAmount,
    0,
    inv3.total,
    'vencida',
    'Recordatorio amistoso pendiente de envío a gerencia.',
    isoDateTimeOffset(-12),
  );

  const inv4Lines = [
    { description: 'Redacción y presentación recurso P.A. 74/2026', type: 'honorario' as const, quantity: 1, unit_price: 1100 },
    { description: 'Suplido desplazamiento y copias certificadas', type: 'suplido' as const, quantity: 1, unit_price: 62 },
  ];
  const inv4 = calcInvoice(inv4Lines, 21, 15, 0);
  insertInvoice.run(
    '2026-004',
    c5,
    m5,
    isoOffsetDays(-55),
    isoOffsetDays(-25),
    'Defensa contencioso-administrativa Exp. SAN-SE-2025/1842',
    JSON.stringify(inv4Lines),
    inv4.subtotalFees,
    inv4.subtotalExpenses,
    21,
    inv4.vatAmount,
    15,
    inv4.irpfAmount,
    0,
    inv4.total,
    'cobrada',
    'Factura liquidada mediante domiciliación.',
    isoDateTimeOffset(-55),
  );

  const inv5Lines = [
    { description: 'Negociación y revisión de contrato de licencia de imagen', type: 'honorario' as const, quantity: 1, unit_price: 750 },
  ];
  const inv5 = calcInvoice(inv5Lines, 21, 0, 0);
  insertInvoice.run(
    '2026-005',
    c6,
    m6,
    isoOffsetDays(-1),
    isoOffsetDays(29),
    'Borrador honorarios contrato licencia Moda Sur Retail',
    JSON.stringify(inv5Lines),
    inv5.subtotalFees,
    inv5.subtotalExpenses,
    21,
    inv5.vatAmount,
    0,
    inv5.irpfAmount,
    0,
    inv5.total,
    'borrador',
    'Pendiente de validar cierre de negociación antes de emitir.',
    isoDateTimeOffset(-1),
  );

  seedCommunicationsIfEmpty();
  await seedExtendedModulesIfEmpty();
  recomputeAndChainInvoiceHashes();
}

function seedCommunicationsIfEmpty() {
  const existingCount = (
    db.prepare('SELECT COUNT(*) as c FROM communications').get() as { c: number }
  ).c;
  if (existingCount > 0) return;

  const clients = db
    .prepare('SELECT id, name, email, phone FROM clients ORDER BY id ASC')
    .all() as Array<{ id: number; name: string; email: string; phone: string }>;
  if (clients.length === 0) return;

  const matters = db
    .prepare('SELECT id, client_id, code FROM matters ORDER BY id ASC')
    .all() as Array<{ id: number; client_id: number; code: string }>;

  const findClient = (idx: number) => clients[Math.min(idx, clients.length - 1)];
  const findMatterForClient = (clientId: number) =>
    matters.find((m) => m.client_id === clientId)?.id ?? null;

  const insertComm = db.prepare(`
    INSERT INTO communications (
      client_id, matter_id, channel, direction, subject, body, phone_or_email,
      duration_seconds, outcome, transcript, ai_summary, author, occurred_at, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const c1 = findClient(0);
  const c2 = findClient(1);
  const c3 = findClient(2);
  const c4 = findClient(3);

  insertComm.run(
    c1.id,
    findMatterForClient(c1.id),
    'call',
    'outbound',
    'Confirmación de documentación para contestación a la demanda',
    'Se repasan los albaranes firmados de entrega y el correo donde la parte contraria reconoce recepción conforme.',
    c1.phone || '954 112 408',
    252,
    'Conectada',
    'Abogada: Buenos días Rafael, te llamo respecto al procedimiento ordinario 412/2026 contra Inmobiliaria Triana Norte. Ya hemos recibido la cédula de emplazamiento y necesitamos los dos últimos albaranes sellados antes del jueves.\nCliente: Perfecto Lucía, los tengo escaneados en la carpeta de contabilidad. Esta misma tarde te los mando junto con el justificante de los correos de abril donde daban el visto bueno.\nAbogada: Estupendo, con eso cerramos el borrador de la contestación y te lo envío para revisión antes de presentar por LexNET.',
    'El cliente confirmará y enviará esta tarde los dos últimos albaranes sellados y los correos de conformidad de abril para cerrar la contestación a la demanda (J.O. 412/2026) antes de su presentación por LexNET.',
    'Lucía Herrera Gómez',
    isoDateTimeOffset(-1, '11:20'),
    isoDateTimeOffset(-1, '11:20'),
  );

  insertComm.run(
    c1.id,
    findMatterForClient(c1.id),
    'email',
    'inbound',
    'Envío albaranes firmados y conformidad de imprenta',
    'Hola Lucía,\n\nTal como acordamos por teléfono, te adjunto los dos albaranes pendientes y el hilo de correos donde Inmobiliaria Triana Norte confirmó la recepción de la cartelería.\n\nQuedo atento al borrador.\n\nUn saludo,\nRafael Molina',
    c1.email || 'administracion@guadalquivirgrafico.example',
    0,
    'Recibido',
    '',
    '',
    'Lucía Herrera Gómez',
    isoDateTimeOffset(-1, '16:42'),
    isoDateTimeOffset(-1, '16:42'),
  );

  insertComm.run(
    c2.id,
    findMatterForClient(c2.id),
    'call',
    'inbound',
    'Duda sobre citación de testigo y preparación de juicio laboral',
    'Elena consulta si su antigua coordinadora puede acudir como testigo al señalamiento de lo Social.',
    c2.phone || '622 418 905',
    165,
    'Conectada',
    'Cliente: Hola Javier, perdona la hora. Quería saber si conviene citar a Marta como testigo porque ella llevó los cuadrantes del último trimestre.\nAbogado: Sin problema Elena, sí nos interesa mucho. Como aún no ha pasado el plazo de solicitud de citación judicial, prepárame su nombre completo y domicilio laboral y mañana mismo lo presentamos.',
    'La clienta propone citar a su antigua coordinadora (Marta) como testigo sobre cuadrantes. Javier presentará la solicitud de citación judicial al recibir sus datos completos.',
    'Javier Domínguez Pardo',
    isoDateTimeOffset(-2, '18:05'),
    isoDateTimeOffset(-2, '18:05'),
  );

  insertComm.run(
    c3.id,
    findMatterForClient(c3.id),
    'email',
    'outbound',
    'Actualización expediente RGPD y adenda de encargado de tratamiento',
    'Estimada Dra. Vega,\n\nLe remitimos la propuesta de adenda contractual actualizada conforme al art. 28 RGPD para su revisión antes de enviarla al proveedor Software Clínico Ibercloud S.L.\n\nSeguimos pendientes de la fecha de la auditoría de accesos para incorporarla al informe ante la AEPD.\n\nUn cordial saludo,\nLucía Herrera Gómez',
    c3.email || 'gerencia@clinicadentalnervion.example',
    0,
    'Enviado',
    '',
    '',
    'Lucía Herrera Gómez',
    isoDateTimeOffset(-3, '09:35'),
    isoDateTimeOffset(-3, '09:35'),
  );

  insertComm.run(
    c4.id,
    findMatterForClient(c4.id),
    'call',
    'outbound',
    'Seguimiento informe pericial de defectos constructivos',
    'Intento de llamada para confirmar fecha de visita del arquitecto técnico a la vivienda.',
    c4.phone || '619 883 210',
    42,
    'Buzón de voz',
    'Mensaje en buzón: Hola Marcos, soy Lucía del despacho LegalHub. Te llamo para confirmar si el jueves a las 10:30 te viene bien la visita del perito arquitecto en la vivienda de Virgen de Luján. Por favor devuélveme la llamada o confírmame por email.',
    'Se dejó mensaje en buzón de voz solicitando confirmación de la visita pericial para el jueves a las 10:30.',
    'Lucía Herrera Gómez',
    isoDateTimeOffset(-4, '12:15'),
    isoDateTimeOffset(-4, '12:15'),
  );
}

async function seedExtendedModulesIfEmpty() {
  // Backfill role_key on seeded users so pre-existing databases get proper RBAC roles
  db.prepare(`UPDATE users SET role_key = 'socio' WHERE email = ? OR email = 'prueba@legal.com' OR email = 'demo@legalhub.es' OR LOWER(role) LIKE '%socia%' OR LOWER(role) LIKE '%socio%'`).run(DEMO_EMAIL);
  db.prepare(`UPDATE users SET role_key = 'abogado' WHERE email = 'javier@legalhub.es'`).run();

  // Ensure the public evaluation test account exists on pre-existing databases
  const testEmail = 'prueba@legal.com';
  const existingTestUser = db
    .prepare('SELECT id FROM users WHERE email = ?')
    .get(testEmail) as { id: number } | undefined;
  if (!existingTestUser) {
    db.prepare(
      'INSERT INTO users (name, email, password_hash, role, role_key, bar_number, is_active) VALUES (?, ?, ?, ?, ?, ?, 1)',
    ).run(
      'Usuario de Prueba',
      testEmail,
      hashPassword('legal1234'),
      'Abogado/a socio/a',
      'socio',
      'ICAS 14.892 (Sevilla)',
    );
  } else {
    db.prepare(`UPDATE users SET role_key = 'socio', is_active = 1 WHERE email = ?`).run(testEmail);
  }

  // Seed deductible expenses if empty
  const expenseCount = (db.prepare('SELECT COUNT(*) as c FROM expenses').get() as { c: number }).c;
  if (expenseCount === 0) {
    const insertExp = db.prepare(`
      INSERT INTO expenses (
        vendor_name, vendor_tax_id, invoice_number, issue_date, category,
        base_amount, vat_rate, vat_amount, irpf_rate, irpf_amount, total_amount,
        deductible, notes
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    insertExp.run(
      'Base Jurídica Editorial S.L.',
      'B82387770',
      'EJ-2026-0412',
      isoOffsetDays(-22),
      'Software y bases jurídicas',
      290,
      21,
      60.9,
      0,
      0,
      350.9,
      1,
      'Suscripción trimestral base de jurisprudencia y formularios procesales.',
    );
    insertExp.run(
      'Telecomunicaciones Iberia S.A.',
      'A28015865',
      'TI-88421',
      isoOffsetDays(-14),
      'Suministros y oficina',
      118.5,
      21,
      24.89,
      0,
      0,
      143.39,
      1,
      'Fibra óptica y líneas móviles del despacho.',
    );
    insertExp.run(
      'Peritaciones Arquitectónicas del Sur S.L.',
      'B91482033',
      'PAS-2026-019',
      isoOffsetDays(-9),
      'Peritos y procuradores',
      650,
      21,
      136.5,
      15,
      97.5,
      689,
      1,
      'Honorarios de colaboración pericial con retención IRPF (15%) para Modelo 111.',
    );
  }

  // Seed LexNET / DEHú sample inbox items if empty
  const inboxCount = (
    db.prepare('SELECT COUNT(*) as c FROM inbox_notifications').get() as { c: number }
  ).c;
  if (inboxCount === 0) {
    const firstMatter = db
      .prepare('SELECT id, client_id, code, title FROM matters ORDER BY id ASC LIMIT 1')
      .get() as { id: number; client_id: number; code: string; title: string } | undefined;

    const lexnetFilename = 'seed-lexnet-providencia-2026.pdf';
    const lexnetPath = path.join(UPLOADS_DIR, lexnetFilename);
    let lexnetSize = 0;
    if (!fs.existsSync(lexnetPath)) {
      lexnetSize = await createSamplePdf(
        lexnetFilename,
        'PROVIDENCIA JUDICIAL — NOTIFICACIÓN LEXNET',
        'Juzgado de Primera Instancia n.º 14 de Sevilla · Procedimiento Ordinario 412/2026',
        [
          '## Datos del envío telemático',
          'Referencia LexNET: LEX-2026-SEV-008412',
          'Fecha de puesta a disposición: ' + isoOffsetDays(-1),
          'Parte receptora: Lucía Herrera Gómez (ICAS 14.892)',
          '',
          '## Contenido de la resolución',
          'Se da traslado a la parte demandada del escrito de aportación documental complementaria presentado por la actora.',
          'Se concede un plazo improrrogable de 10 días hábiles desde el día siguiente a la notificación para formular alegaciones o proponer prueba documental adicional.',
          '',
          '## Advertencia procesal',
          'Conforme a la Ley de Enjuiciamiento Civil, en el orden jurisdiccional civil el mes de agosto es inhábil a efectos del cómputo de plazos procesales.',
        ],
      );
    } else {
      lexnetSize = fs.statSync(lexnetPath).size;
    }

    const lexnetDocId = Number(
      db
        .prepare(
          `INSERT INTO documents (client_id, matter_id, original_name, stored_name, mime_type, size_bytes, category, notes, uploaded_by)
           VALUES (?, ?, ?, ?, 'application/pdf', ?, 'Notificación judicial', ?, 'Sistema LexNET')`,
        )
        .run(
          firstMatter?.client_id ?? null,
          firstMatter?.id ?? null,
          'LexNET_Providencia_412-2026.pdf',
          lexnetFilename,
          lexnetSize,
          'Importada desde el buzón LexNET (ejemplo).',
        ).lastInsertRowid,
    );

    db.prepare(
      `INSERT INTO inbox_notifications (
         source, regime, external_ref, sender_org, subject, received_at,
         deadline_days, deadline_unit, computed_due_date, document_id,
         matter_id, client_id, status, notes
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pendiente', ?)`,
    ).run(
      'lexnet',
      'procesal',
      'LEX-2026-SEV-008412',
      'Juzgado de 1.ª Instancia n.º 14 de Sevilla',
      'Providencia dando traslado de documental (PO 412/2026)',
      isoOffsetDays(-1),
      10,
      'habiles',
      isoOffsetDays(14),
      lexnetDocId,
      firstMatter?.id ?? null,
      firstMatter?.client_id ?? null,
      'Plazo procesal (LEC): agosto inhábil. Pendiente de archivar en agenda.',
    );

    const dehuFilename = 'seed-dehu-aeat-requerimiento-2026.pdf';
    const dehuPath = path.join(UPLOADS_DIR, dehuFilename);
    let dehuSize = 0;
    if (!fs.existsSync(dehuPath)) {
      dehuSize = await createSamplePdf(
        dehuFilename,
        'REQUERIMIENTO ADMINISTRATIVO — DEHÚ / AEAT',
        'Agencia Estatal de Administración Tributaria · Dependencia Regional de Gestión',
        [
          '## Identificación del aviso en DEHú',
          'Referencia DEHú: DEHU-AEAT-2026-993104',
          'Fecha de comparecencia / puesta a disposición: ' + isoOffsetDays(-2),
          'Órgano emisor: AEAT — Administración de Sevilla',
          '',
          '## Requerimiento de información tributaria',
          'En relación con la autoliquidación de IVA del ejercicio anterior, se requiere la aportación de justificantes de los suplidos y facturas rectificativas correspondientes.',
          'Se otorga un plazo de 10 días hábiles administrativos conforme a la Ley 39/2015 (LPACAP) para atender el presente requerimiento.',
          '',
          '## Cómputo de plazos',
          'Al tratarse de un procedimiento administrativo tributario, el mes de agosto sí computa como hábil salvo sábados, domingos y festivos oficiales.',
        ],
      );
    } else {
      dehuSize = fs.statSync(dehuPath).size;
    }

    const dehuDocId = Number(
      db
        .prepare(
          `INSERT INTO documents (client_id, matter_id, original_name, stored_name, mime_type, size_bytes, category, notes, uploaded_by)
           VALUES (?, ?, ?, ?, 'application/pdf', ?, 'Administración / AEAT', ?, 'Sistema DEHú')`,
        )
        .run(
          firstMatter?.client_id ?? null,
          null,
          'DEHu_AEAT_Requerimiento_993104.pdf',
          dehuFilename,
          dehuSize,
          'Notificación administrativa importada desde DEHú (ejemplo).',
        ).lastInsertRowid,
    );

    db.prepare(
      `INSERT INTO inbox_notifications (
         source, regime, external_ref, sender_org, subject, received_at,
         deadline_days, deadline_unit, computed_due_date, document_id,
         matter_id, client_id, status, notes
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pendiente', ?)`,
    ).run(
      'dehu',
      'administrativo',
      'DEHU-AEAT-2026-993104',
      'AEAT — Delegación Especial de Andalucía',
      'Requerimiento de justificantes de IVA y suplidos',
      isoOffsetDays(-2),
      10,
      'habiles',
      isoOffsetDays(12),
      dehuDocId,
      null,
      firstMatter?.client_id ?? null,
      'Plazo administrativo (Ley 39/2015): agosto cuenta como hábil.',
    );
  }

  // Seed initial audit logs if empty
  const auditCount = (db.prepare('SELECT COUNT(*) as c FROM audit_logs').get() as { c: number }).c;
  if (auditCount === 0) {
    const adminUser = db.prepare('SELECT id, name FROM users WHERE email = ?').get(DEMO_EMAIL) as
      | { id: number; name: string }
      | undefined;
    logAudit({
      userId: adminUser?.id ?? null,
      userName: adminUser?.name ?? 'Sistema',
      action: 'sistema.inicializado',
      entityType: 'system',
      summary: 'Se activaron los módulos de Asistente IA, Buzón LexNET/DEHú, Fiscalidad AEAT, Equipo y Portal Cliente.',
    });
    logAudit({
      userId: adminUser?.id ?? null,
      userName: adminUser?.name ?? 'Sistema',
      action: 'fiscal.cadena_verifactu',
      entityType: 'invoice',
      summary: 'Se generó la cadena de hashes SHA-256 de integridad Veri*factu para las facturas emitidas.',
    });
  }
}
