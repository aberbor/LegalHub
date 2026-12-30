import 'dotenv/config';
import express from 'express';
import cookieParser from 'cookie-parser';
import multer from 'multer';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import {
  db,
  UPLOADS_DIR,
  DEMO_EMAIL,
  DEMO_PASSWORD,
  hashPassword,
  verifyPassword,
  seedDatabaseIfEmpty,
  logAudit,
  recomputeAndChainInvoiceHashes,
} from './server/db.ts';
import {
  analyzeLegalDocument,
  transcribeCallAudio,
  summarizeCallTranscript,
} from './server/gemini.ts';
import { registerDespachatorRoutes } from './server/routes_despachator.ts';
import type { RoleKey } from './src/types';

const PORT = 3000;
const SESSION_COOKIE = 'lh_session';
const SESSION_TTL_DAYS = 7;

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '2mb' }));
app.use(cookieParser());

// File upload security config
const ALLOWED_EXTENSIONS = new Set([
  '.pdf',
  '.txt',
  '.md',
  '.csv',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.doc',
  '.docx',
]);

const ALLOWED_MIMES = new Set([
  'application/pdf',
  'text/plain',
  'text/markdown',
  'text/csv',
  'application/csv',
  'image/png',
  'image/jpeg',
  'image/webp',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/octet-stream',
]);

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => {
      cb(null, UPLOADS_DIR);
    },
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase();
      const safeExt = ALLOWED_EXTENSIONS.has(ext) ? ext : '.bin';
      cb(null, `${crypto.randomUUID()}${safeExt}`);
    },
  }),
  limits: {
    fileSize: 15 * 1024 * 1024, // 15 MB
  },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!ALLOWED_EXTENSIONS.has(ext) || !ALLOWED_MIMES.has(file.mimetype.toLowerCase())) {
      cb(new Error('Tipo de archivo no permitido. Usa PDF, TXT, MD, CSV, PNG, JPG, WEBP, DOC o DOCX.'));
      return;
    }
    cb(null, true);
  },
});

// Audio recording upload security config (browser MediaRecorder + uploaded call recordings)
const ALLOWED_AUDIO_EXTENSIONS = new Set(['.webm', '.wav', '.mp3', '.m4a', '.ogg', '.mp4']);

const audioUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => {
      cb(null, UPLOADS_DIR);
    },
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase();
      const safeExt = ALLOWED_AUDIO_EXTENSIONS.has(ext) ? ext : '.webm';
      cb(null, `call-${crypto.randomUUID()}${safeExt}`);
    },
  }),
  limits: {
    fileSize: 25 * 1024 * 1024, // 25 MB
  },
  fileFilter: (_req, file, cb) => {
    const baseMime = file.mimetype.toLowerCase().split(';')[0].trim();
    const ext = path.extname(file.originalname).toLowerCase();
    const validMime =
      baseMime.startsWith('audio/') || baseMime === 'video/webm' || baseMime === 'video/mp4';
    const validExt = !ext || ALLOWED_AUDIO_EXTENSIONS.has(ext);
    if (!validMime || !validExt) {
      cb(new Error('Formato de audio no permitido. Usa WEBM, WAV, MP3, M4A, OGG o MP4.'));
      return;
    }
    cb(null, true);
  },
});

function sanitizeFilePath(storedName: string): string | null {
  const baseName = path.basename(storedName);
  const resolved = path.resolve(UPLOADS_DIR, baseName);
  if (!resolved.startsWith(UPLOADS_DIR + path.sep)) {
    return null;
  }
  return resolved;
}

function getSessionToken(req: express.Request): string | null {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  const cookieToken = req.cookies?.[SESSION_COOKIE];
  if (typeof cookieToken === 'string' && cookieToken.trim()) {
    return cookieToken.trim();
  }
  return null;
}

interface AuthRequest extends express.Request {
  user?: {
    id: number;
    name: string;
    email: string;
    role: string;
    role_key: RoleKey;
    bar_number: string;
    is_active: number;
  };
  sessionToken?: string;
}

function verifyCsrfIfCookieAuth(req: express.Request, res: express.Response): boolean {
  const isMutating = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method);
  if (!isMutating) return true;

  // Bearer token auth is not ambiently sent by browsers, so skip Origin check
  const hasBearer = req.headers.authorization?.startsWith('Bearer ');
  if (hasBearer) return true;

  const hasCookie = Boolean(req.cookies?.[SESSION_COOKIE]);
  if (!hasCookie) return true;

  // Require matching Origin host OR custom X-Requested-With header for cookie-authenticated writes
  const requestedWith = req.headers['x-requested-with'];
  if (requestedWith === 'XMLHttpRequest' || requestedWith === 'LegalHub') {
    return true;
  }
  const origin = req.headers.origin;
  const host = (req.headers['x-forwarded-host'] || req.headers.host || '').toString().split(',')[0].trim();
  if (origin && host) {
    try {
      const originHost = new URL(origin).host;
      if (originHost === host) return true;
    } catch {
      // fall through to reject
    }
  }
  res.status(403).json({ error: 'Solicitud bloqueada por validación de origen.' });
  return false;
}

function requireAuth(req: AuthRequest, res: express.Response, next: express.NextFunction) {
  if (!verifyCsrfIfCookieAuth(req, res)) return;

  const token = getSessionToken(req);
  if (!token) {
    res.status(401).json({ error: 'Debes iniciar sesión para continuar.' });
    return;
  }
  const row = db
    .prepare(
      `SELECT u.id, u.name, u.email, u.role, u.role_key, u.bar_number, u.is_active, s.expires_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token = ?`,
    )
    .get(token) as
    | {
        id: number;
        name: string;
        email: string;
        role: string;
        role_key: RoleKey;
        bar_number: string;
        is_active: number;
        expires_at: string;
      }
    | undefined;

  if (!row || !row.is_active || new Date(row.expires_at).getTime() < Date.now()) {
    if (row) {
      db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
    }
    res.status(401).json({ error: 'Tu sesión ha expirado o la cuenta está desactivada.' });
    return;
  }

  req.user = {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    role_key: (row.role_key || 'abogado') as RoleKey,
    bar_number: row.bar_number,
    is_active: row.is_active,
  };
  req.sessionToken = token;
  next();
}

function issueSession(res: express.Response, userId: number): string {
  const token = crypto.randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + SESSION_TTL_DAYS * 24 * 60 * 60 * 1000).toISOString();
  db.prepare('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)').run(
    token,
    userId,
    expiresAt,
  );
  // Set cross-site iframe compatible HttpOnly cookie (Partitioned CHIPS)
  const isSecure = process.env.NODE_ENV === 'production' || Boolean(process.env.APP_URL?.startsWith('https'));
  const parts = [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${SESSION_TTL_DAYS * 24 * 60 * 60}`,
    isSecure ? 'SameSite=None' : 'SameSite=Lax',
  ];
  if (isSecure) {
    parts.push('Secure', 'Partitioned');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
  return token;
}

function clearSessionCookie(res: express.Response) {
  const isSecure = process.env.NODE_ENV === 'production' || Boolean(process.env.APP_URL?.startsWith('https'));
  const parts = [
    `${SESSION_COOKIE}=`,
    'Path=/',
    'HttpOnly',
    'Max-Age=0',
    isSecure ? 'SameSite=None' : 'SameSite=Lax',
  ];
  if (isSecure) {
    parts.push('Secure', 'Partitioned');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

function parseDocRow(row: any) {
  if (!row) return row;
  let aiAnalysis = null;
  if (row.ai_analysis_json) {
    try {
      aiAnalysis = JSON.parse(row.ai_analysis_json);
    } catch {
      aiAnalysis = null;
    }
  }
  const { ai_analysis_json, stored_name, ...rest } = row;
  return { ...rest, ai_analysis: aiAnalysis };
}

function parseInvoiceRow(row: any) {
  if (!row) return row;
  let lines = [];
  try {
    lines = JSON.parse(row.lines_json);
  } catch {
    lines = [];
  }
  const { lines_json, ...rest } = row;
  return { ...rest, lines };
}

function parseCommRow(row: any) {
  if (!row) return row;
  const { audio_stored_name, ...rest } = row;
  return {
    ...rest,
    has_audio: Boolean(audio_stored_name),
  };
}

function calculateInvoiceTotals(
  rawLines: unknown,
  vatRate: number,
  irpfRate: number,
  advancePayment: number,
) {
  const lines = Array.isArray(rawLines)
    ? rawLines
        .map((l: any) => ({
          description: String(l?.description ?? '').trim(),
          type: l?.type === 'suplido' ? ('suplido' as const) : ('honorario' as const),
          quantity: Math.max(0, Number(l?.quantity) || 0),
          unit_price: Math.max(0, Number(l?.unit_price) || 0),
        }))
        .filter((l) => l.description.length > 0)
    : [];

  const subtotalFees = +lines
    .filter((l) => l.type === 'honorario')
    .reduce((acc, l) => acc + l.quantity * l.unit_price, 0)
    .toFixed(2);
  const subtotalExpenses = +lines
    .filter((l) => l.type === 'suplido')
    .reduce((acc, l) => acc + l.quantity * l.unit_price, 0)
    .toFixed(2);

  const safeVatRate = Math.min(30, Math.max(0, Number(vatRate) || 0));
  const safeIrpfRate = Math.min(30, Math.max(0, Number(irpfRate) || 0));
  const safeAdvance = Math.max(0, Number(advancePayment) || 0);

  const vatAmount = +(subtotalFees * (safeVatRate / 100)).toFixed(2);
  const irpfAmount = +(subtotalFees * (safeIrpfRate / 100)).toFixed(2);
  const totalAmount = +(subtotalFees + vatAmount - irpfAmount + subtotalExpenses - safeAdvance).toFixed(2);

  return {
    lines,
    subtotalFees,
    subtotalExpenses,
    vatRate: safeVatRate,
    vatAmount,
    irpfRate: safeIrpfRate,
    irpfAmount,
    advancePayment: safeAdvance,
    totalAmount,
  };
}

// ---------- AUTH ROUTES ----------
app.get('/api/auth/demo-hint', (_req, res) => {
  res.json({
    email: DEMO_EMAIL,
    hasDefaultPassword: !process.env.DEMO_USER_PASSWORD,
    demoPasswordHint: !process.env.DEMO_USER_PASSWORD ? DEMO_PASSWORD : null,
  });
});

app.post('/api/auth/login', (req, res) => {
  const email = String(req.body?.email ?? '').trim().toLowerCase();
  const password = String(req.body?.password ?? '');
  if (!email || !password) {
    res.status(400).json({ error: 'Introduce tu correo y contraseña.' });
    return;
  }

  const user = db
    .prepare(
      'SELECT id, name, email, password_hash, role, role_key, bar_number, is_active FROM users WHERE email = ?',
    )
    .get(email) as
    | {
        id: number;
        name: string;
        email: string;
        password_hash: string;
        role: string;
        role_key: RoleKey;
        bar_number: string;
        is_active: number;
      }
    | undefined;

  if (!user || !verifyPassword(password, user.password_hash)) {
    res.status(401).json({ error: 'Credenciales incorrectas. Revisa el correo y la contraseña.' });
    return;
  }
  if (!user.is_active) {
    res.status(403).json({ error: 'Esta cuenta está desactivada. Contacta con un socio del despacho.' });
    return;
  }

  db.prepare(`UPDATE users SET last_login_at = datetime('now') WHERE id = ?`).run(user.id);
  logAudit({
    userId: user.id,
    userName: user.name,
    action: 'auth.inicio_sesion',
    entityType: 'user',
    entityId: user.id,
    summary: `Inicio de sesión correcto (${user.email}).`,
  });

  const token = issueSession(res, user.id);
  res.json({
    token,
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      role_key: (user.role_key || 'abogado') as RoleKey,
      bar_number: user.bar_number,
      is_active: user.is_active,
    },
  });
});

app.post('/api/auth/register', (req, res) => {
  const name = String(req.body?.name ?? '').trim();
  const email = String(req.body?.email ?? '').trim().toLowerCase();
  const password = String(req.body?.password ?? '');
  const barNumber = String(req.body?.bar_number ?? '').trim();

  if (name.length < 2 || !email.includes('@') || password.length < 8) {
    res.status(400).json({
      error: 'Completa nombre, correo válido y contraseña de al menos 8 caracteres.',
    });
    return;
  }

  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
  if (existing) {
    res.status(409).json({ error: 'Ya existe una cuenta registrada con ese correo.' });
    return;
  }

  const result = db
    .prepare(
      'INSERT INTO users (name, email, password_hash, role, role_key, bar_number, is_active) VALUES (?, ?, ?, ?, ?, ?, 1)',
    )
    .run(name, email, hashPassword(password), 'Abogado/a', 'abogado', barNumber);

  const userId = Number(result.lastInsertRowid);
  logAudit({
    userId,
    userName: name,
    action: 'auth.registro',
    entityType: 'user',
    entityId: userId,
    summary: `Nuevo registro de cuenta (${email}).`,
  });
  const token = issueSession(res, userId);
  res.status(201).json({
    token,
    user: {
      id: userId,
      name,
      email,
      role: 'Abogado/a',
      role_key: 'abogado' as RoleKey,
      bar_number: barNumber,
      is_active: 1,
    },
  });
});

app.get('/api/auth/me', requireAuth, (req: AuthRequest, res) => {
  res.json({ user: req.user });
});

app.post('/api/auth/logout', (req: AuthRequest, res) => {
  const token = getSessionToken(req);
  if (token) {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
  }
  clearSessionCookie(res);
  res.json({ ok: true });
});

// ---------- DASHBOARD ----------
app.get('/api/dashboard', requireAuth, (_req, res) => {
  const today = new Date().toISOString().slice(0, 10);

  const clientsCount = (db.prepare('SELECT COUNT(*) as c FROM clients').get() as { c: number }).c;
  const activeMatters = (
    db.prepare("SELECT COUNT(*) as c FROM matters WHERE status != 'Cerrado'").get() as { c: number }
  ).c;
  const totalMatters = (db.prepare('SELECT COUNT(*) as c FROM matters').get() as { c: number }).c;
  const docsCount = (db.prepare('SELECT COUNT(*) as c FROM documents').get() as { c: number }).c;
  const pendingDeadlines = (
    db
      .prepare("SELECT COUNT(*) as c FROM tasks WHERE status != 'hecho' AND due_date >= ?")
      .get(today) as { c: number }
  ).c;
  const overdueDeadlines = (
    db
      .prepare("SELECT COUNT(*) as c FROM tasks WHERE status != 'hecho' AND due_date < ?")
      .get(today) as { c: number }
  ).c;

  const pendingBilling = (
    db
      .prepare("SELECT COALESCE(SUM(total_amount), 0) as s FROM invoices WHERE status IN ('emitida', 'vencida')")
      .get() as { s: number }
  ).s;
  const collectedBilling = (
    db
      .prepare("SELECT COALESCE(SUM(total_amount), 0) as s FROM invoices WHERE status = 'cobrada'")
      .get() as { s: number }
  ).s;

  const upcomingTasks = db
    .prepare(
      `SELECT t.*, m.code as matter_code, m.title as matter_title, c.name as client_name
       FROM tasks t
       LEFT JOIN matters m ON m.id = t.matter_id
       LEFT JOIN clients c ON c.id = COALESCE(t.client_id, m.client_id)
       WHERE t.status != 'hecho'
       ORDER BY t.due_date ASC, t.due_time ASC
       LIMIT 7`,
    )
    .all();

  const recentLogs = db
    .prepare(
      `SELECT l.*, m.code as matter_code, m.title as matter_title
       FROM matter_logs l
       JOIN matters m ON m.id = l.matter_id
       ORDER BY l.created_at DESC
       LIMIT 6`,
    )
    .all();

  const recentDocuments = db
    .prepare(
      `SELECT d.*, c.name as client_name, m.code as matter_code, m.title as matter_title
       FROM documents d
       LEFT JOIN clients c ON c.id = d.client_id
       LEFT JOIN matters m ON m.id = d.matter_id
       ORDER BY d.created_at DESC
       LIMIT 5`,
    )
    .all()
    .map(parseDocRow);

  const pendingInvoices = db
    .prepare(
      `SELECT i.*, c.name as client_name, c.tax_id as client_tax_id, m.code as matter_code, m.title as matter_title
       FROM invoices i
       JOIN clients c ON c.id = i.client_id
       LEFT JOIN matters m ON m.id = i.matter_id
       WHERE i.status IN ('emitida', 'vencida')
       ORDER BY i.due_date ASC
       LIMIT 5`,
    )
    .all()
    .map(parseInvoiceRow);

  res.json({
    counts: {
      clients: clientsCount,
      activeMatters,
      totalMatters,
      documents: docsCount,
      pendingDeadlines,
      overdueDeadlines,
      pendingBilling: +pendingBilling.toFixed(2),
      collectedBilling: +collectedBilling.toFixed(2),
    },
    upcomingTasks,
    recentLogs,
    recentDocuments,
    pendingInvoices,
  });
});

// ---------- GLOBAL SEARCH ----------
app.get('/api/search', requireAuth, (req, res) => {
  const q = String(req.query.q ?? '').trim();
  if (q.length < 2) {
    res.json({ clients: [], matters: [], documents: [], tasks: [] });
    return;
  }
  const like = `%${q}%`;

  const clients = db
    .prepare(
      `SELECT * FROM clients
       WHERE name LIKE ? OR tax_id LIKE ? OR email LIKE ? OR phone LIKE ? OR contact_person LIKE ?
       ORDER BY updated_at DESC LIMIT 6`,
    )
    .all(like, like, like, like, like);

  const matters = db
    .prepare(
      `SELECT m.*, c.name as client_name
       FROM matters m
       JOIN clients c ON c.id = m.client_id
       WHERE m.code LIKE ? OR m.title LIKE ? OR m.docket_number LIKE ? OR m.opposing_party LIKE ? OR m.court LIKE ? OR c.name LIKE ?
       ORDER BY m.updated_at DESC LIMIT 6`,
    )
    .all(like, like, like, like, like, like);

  const documents = db
    .prepare(
      `SELECT d.*, c.name as client_name, m.code as matter_code, m.title as matter_title
       FROM documents d
       LEFT JOIN clients c ON c.id = d.client_id
       LEFT JOIN matters m ON m.id = d.matter_id
       WHERE d.original_name LIKE ? OR d.category LIKE ? OR d.notes LIKE ?
       ORDER BY d.created_at DESC LIMIT 6`,
    )
    .all(like, like, like)
    .map(parseDocRow);

  const tasks = db
    .prepare(
      `SELECT t.*, m.code as matter_code, m.title as matter_title
       FROM tasks t
       LEFT JOIN matters m ON m.id = t.matter_id
       WHERE t.title LIKE ? OR t.notes LIKE ?
       ORDER BY t.due_date ASC LIMIT 6`,
    )
    .all(like, like);

  res.json({ clients, matters, documents, tasks });
});

// ---------- CONFLICT OF INTEREST CHECK ----------
app.get('/api/conflicts/check', requireAuth, (req, res) => {
  const query = String(req.query.q ?? '').trim();
  const taxId = String(req.query.tax_id ?? '').trim();
  const email = String(req.query.email ?? '').trim();

  if (query.length < 2 && taxId.length < 3 && email.length < 3) {
    res.json({ matches: [] });
    return;
  }

  const normalize = (s: string) =>
    s
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/\s+/g, ' ')
      .trim();

  const qNorm = normalize(query);
  const taxNorm = normalize(taxId).replace(/[^a-z0-9]/g, '');
  const emailNorm = normalize(email);

  const clients = db.prepare('SELECT * FROM clients').all() as any[];
  const matters = db
    .prepare(
      `SELECT m.*, c.name as client_name
       FROM matters m
       JOIN clients c ON c.id = m.client_id`,
    )
    .all() as any[];

  const matches: any[] = [];
  const seen = new Set<string>();

  const pushUnique = (item: any) => {
    const key = `${item.source}-${item.client_id}-${item.matter_id ?? 'none'}-${item.matched_field}`;
    if (seen.has(key)) return;
    seen.add(key);
    matches.push(item);
  };

  for (const c of clients) {
    const cName = normalize(c.name || '');
    const cTax = normalize(c.tax_id || '').replace(/[^a-z0-9]/g, '');
    const cEmail = normalize(c.email || '');
    const cContact = normalize(c.contact_person || '');

    if (taxNorm && taxNorm.length >= 4 && cTax && (cTax === taxNorm || cTax.includes(taxNorm))) {
      pushUnique({
        source: 'cliente',
        matched_field: 'NIF/CIF',
        matched_value: c.tax_id,
        severity: 'alta',
        client_id: c.id,
        client_name: c.name,
        matter_id: null,
        matter_code: null,
        matter_title: null,
        matter_status: null,
        reason: 'Coincidencia de NIF/CIF con un cliente ya registrado en el despacho.',
      });
    }
    if (emailNorm && emailNorm.length >= 4 && cEmail && cEmail === emailNorm) {
      pushUnique({
        source: 'cliente',
        matched_field: 'Correo',
        matched_value: c.email,
        severity: 'alta',
        client_id: c.id,
        client_name: c.name,
        matter_id: null,
        matter_code: null,
        matter_title: null,
        matter_status: null,
        reason: 'Coincidencia de correo electrónico con un cliente existente.',
      });
    }
    if (qNorm && qNorm.length >= 3) {
      if (cName.includes(qNorm) || (cName.length >= 4 && qNorm.includes(cName))) {
        pushUnique({
          source: 'cliente',
          matched_field: 'Nombre / Razón social',
          matched_value: c.name,
          severity: 'media',
          client_id: c.id,
          client_name: c.name,
          matter_id: null,
          matter_code: null,
          matter_title: null,
          matter_status: null,
          reason: 'Persona o sociedad ya registrada como cliente del despacho.',
        });
      }
      if (cContact && cContact.includes(qNorm)) {
        pushUnique({
          source: 'contacto',
          matched_field: 'Persona de contacto',
          matched_value: c.contact_person,
          severity: 'media',
          client_id: c.id,
          client_name: c.name,
          matter_id: null,
          matter_code: null,
          matter_title: null,
          matter_status: null,
          reason: `Figura como persona de contacto de ${c.name}.`,
        });
      }
    }
  }

  for (const m of matters) {
    const opp = normalize(m.opposing_party || '');
    const oppCounsel = normalize(m.opposing_counsel || '');

    if (qNorm && qNorm.length >= 3) {
      if (opp && (opp.includes(qNorm) || (opp.length >= 4 && qNorm.includes(opp)))) {
        pushUnique({
          source: 'parte_contraria',
          matched_field: 'Parte contraria',
          matched_value: m.opposing_party,
          severity: 'alta',
          client_id: m.client_id,
          client_name: m.client_name,
          matter_id: m.id,
          matter_code: m.code,
          matter_title: m.title,
          matter_status: m.status,
          reason: `Consta como parte contraria en el expediente ${m.code} (cliente: ${m.client_name}).`,
        });
      }
      if (oppCounsel && oppCounsel.includes(qNorm)) {
        pushUnique({
          source: 'letrado_contrario',
          matched_field: 'Letrado contrario',
          matched_value: m.opposing_counsel,
          severity: 'media',
          client_id: m.client_id,
          client_name: m.client_name,
          matter_id: m.id,
          matter_code: m.code,
          matter_title: m.title,
          matter_status: m.status,
          reason: `Figura como despacho/letrado contrario en ${m.code}.`,
        });
      }
    }
  }

  matches.sort((a, b) => (a.severity === 'alta' ? -1 : 1) - (b.severity === 'alta' ? -1 : 1));
  res.json({ matches });
});

// ---------- CLIENTS ----------
app.get('/api/clients', requireAuth, (req, res) => {
  const q = String(req.query.q ?? '').trim();
  const typeFilter = String(req.query.type ?? '').trim();

  const conditions: string[] = [];
  const params: any[] = [];
  if (q) {
    const like = `%${q}%`;
    conditions.push('(c.name LIKE ? OR c.tax_id LIKE ? OR c.email LIKE ? OR c.phone LIKE ? OR c.contact_person LIKE ? OR c.city LIKE ?)');
    params.push(like, like, like, like, like, like);
  }
  if (typeFilter === 'fisica' || typeFilter === 'juridica') {
    conditions.push('c.type = ?');
    params.push(typeFilter);
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const clients = db
    .prepare(
      `SELECT c.*,
              COUNT(DISTINCT m.id) as matter_count,
              COUNT(DISTINCT CASE WHEN m.status != 'Cerrado' THEN m.id END) as active_matter_count,
              COUNT(DISTINCT d.id) as document_count
       FROM clients c
       LEFT JOIN matters m ON m.client_id = c.id
       LEFT JOIN documents d ON d.client_id = c.id
       ${where}
       GROUP BY c.id
       ORDER BY c.updated_at DESC`,
    )
    .all(...params);

  res.json({ clients });
});

app.get('/api/clients/:id', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  const client = db.prepare('SELECT * FROM clients WHERE id = ?').get(id);
  if (!client) {
    res.status(404).json({ error: 'Cliente no encontrado.' });
    return;
  }
  const matters = db
    .prepare(
      `SELECT m.*,
              COUNT(DISTINCT d.id) as document_count,
              COUNT(DISTINCT CASE WHEN t.status != 'hecho' THEN t.id END) as pending_task_count
       FROM matters m
       LEFT JOIN documents d ON d.matter_id = m.id
       LEFT JOIN tasks t ON t.matter_id = m.id
       WHERE m.client_id = ?
       GROUP BY m.id
       ORDER BY m.updated_at DESC`,
    )
    .all(id);
  const documents = db
    .prepare(
      `SELECT d.*, m.code as matter_code, m.title as matter_title
       FROM documents d
       LEFT JOIN matters m ON m.id = d.matter_id
       WHERE d.client_id = ?
       ORDER BY d.created_at DESC`,
    )
    .all(id)
    .map(parseDocRow);
  const invoices = db
    .prepare(
      `SELECT i.*, m.code as matter_code, m.title as matter_title
       FROM invoices i
       LEFT JOIN matters m ON m.id = i.matter_id
       WHERE i.client_id = ?
       ORDER BY i.issue_date DESC`,
    )
    .all(id)
    .map(parseInvoiceRow);

  const commCount = (
    db
      .prepare('SELECT COUNT(*) as c FROM communications WHERE client_id = ?')
      .get(id) as { c: number }
  ).c;

  res.json({ client, matters, documents, invoices, communications_count: commCount });
});

app.post('/api/clients', requireAuth, (req, res) => {
  const name = String(req.body?.name ?? '').trim();
  if (!name) {
    res.status(400).json({ error: 'El nombre o razón social es obligatorio.' });
    return;
  }
  const type = req.body?.type === 'juridica' ? 'juridica' : 'fisica';
  const result = db
    .prepare(
      `INSERT INTO clients (type, name, tax_id, email, phone, address, city, province, contact_person, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      type,
      name,
      String(req.body?.tax_id ?? '').trim().toUpperCase(),
      String(req.body?.email ?? '').trim(),
      String(req.body?.phone ?? '').trim(),
      String(req.body?.address ?? '').trim(),
      String(req.body?.city ?? '').trim(),
      String(req.body?.province ?? 'Sevilla').trim(),
      String(req.body?.contact_person ?? '').trim(),
      String(req.body?.notes ?? '').trim(),
    );
  const client = db.prepare('SELECT * FROM clients WHERE id = ?').get(Number(result.lastInsertRowid));
  res.status(201).json({ client });
});

app.put('/api/clients/:id', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT id FROM clients WHERE id = ?').get(id);
  if (!existing) {
    res.status(404).json({ error: 'Cliente no encontrado.' });
    return;
  }
  const name = String(req.body?.name ?? '').trim();
  if (!name) {
    res.status(400).json({ error: 'El nombre o razón social es obligatorio.' });
    return;
  }
  const type = req.body?.type === 'juridica' ? 'juridica' : 'fisica';
  db.prepare(
    `UPDATE clients
     SET type = ?, name = ?, tax_id = ?, email = ?, phone = ?, address = ?, city = ?, province = ?, contact_person = ?, notes = ?, updated_at = datetime('now')
     WHERE id = ?`,
  ).run(
    type,
    name,
    String(req.body?.tax_id ?? '').trim().toUpperCase(),
    String(req.body?.email ?? '').trim(),
    String(req.body?.phone ?? '').trim(),
    String(req.body?.address ?? '').trim(),
    String(req.body?.city ?? '').trim(),
    String(req.body?.province ?? 'Sevilla').trim(),
    String(req.body?.contact_person ?? '').trim(),
    String(req.body?.notes ?? '').trim(),
    id,
  );
  const client = db.prepare('SELECT * FROM clients WHERE id = ?').get(id);
  res.json({ client });
});

app.delete('/api/clients/:id', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  const invCount = (
    db.prepare('SELECT COUNT(*) as c FROM invoices WHERE client_id = ?').get(id) as { c: number }
  ).c;
  if (invCount > 0) {
    res.status(409).json({
      error: 'No se puede eliminar un cliente con facturas emitidas. Archiva sus asuntos en su lugar.',
    });
    return;
  }
  db.prepare('DELETE FROM clients WHERE id = ?').run(id);
  res.json({ ok: true });
});

// ---------- MATTERS (EXPEDIENTES) ----------
app.get('/api/matters', requireAuth, (req, res) => {
  const q = String(req.query.q ?? '').trim();
  const status = String(req.query.status ?? '').trim();
  const jurisdiction = String(req.query.jurisdiction ?? '').trim();
  const clientId = req.query.client_id ? Number(req.query.client_id) : null;

  const conditions: string[] = [];
  const params: any[] = [];
  if (q) {
    const like = `%${q}%`;
    conditions.push('(m.code LIKE ? OR m.title LIKE ? OR m.docket_number LIKE ? OR m.opposing_party LIKE ? OR m.court LIKE ? OR c.name LIKE ?)');
    params.push(like, like, like, like, like, like);
  }
  if (status) {
    conditions.push('m.status = ?');
    params.push(status);
  }
  if (jurisdiction) {
    conditions.push('m.jurisdiction = ?');
    params.push(jurisdiction);
  }
  if (clientId) {
    conditions.push('m.client_id = ?');
    params.push(clientId);
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const matters = db
    .prepare(
      `SELECT m.*, c.name as client_name, c.tax_id as client_tax_id,
              COUNT(DISTINCT d.id) as document_count,
              COUNT(DISTINCT CASE WHEN t.status != 'hecho' THEN t.id END) as pending_task_count
       FROM matters m
       JOIN clients c ON c.id = m.client_id
       LEFT JOIN documents d ON d.matter_id = m.id
       LEFT JOIN tasks t ON t.matter_id = m.id
       ${where}
       GROUP BY m.id
       ORDER BY m.updated_at DESC`,
    )
    .all(...params);

  res.json({ matters });
});

app.get('/api/matters/:id', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  const matter = db
    .prepare(
      `SELECT m.*, c.name as client_name, c.tax_id as client_tax_id
       FROM matters m
       JOIN clients c ON c.id = m.client_id
       WHERE m.id = ?`,
    )
    .get(id);
  if (!matter) {
    res.status(404).json({ error: 'Expediente no encontrado.' });
    return;
  }

  const logs = db
    .prepare('SELECT * FROM matter_logs WHERE matter_id = ? ORDER BY created_at DESC')
    .all(id);
  const documents = db
    .prepare(
      `SELECT d.*, c.name as client_name, m.code as matter_code, m.title as matter_title
       FROM documents d
       LEFT JOIN clients c ON c.id = d.client_id
       LEFT JOIN matters m ON m.id = d.matter_id
       WHERE d.matter_id = ?
       ORDER BY d.created_at DESC`,
    )
    .all(id)
    .map(parseDocRow);
  const tasks = db
    .prepare(
      `SELECT t.*, m.code as matter_code, m.title as matter_title
       FROM tasks t
       LEFT JOIN matters m ON m.id = t.matter_id
       WHERE t.matter_id = ?
       ORDER BY CASE WHEN t.status = 'hecho' THEN 1 ELSE 0 END, t.due_date ASC`,
    )
    .all(id);
  const invoices = db
    .prepare(
      `SELECT i.*, c.name as client_name, m.code as matter_code
       FROM invoices i
       JOIN clients c ON c.id = i.client_id
       LEFT JOIN matters m ON m.id = i.matter_id
       WHERE i.matter_id = ?
       ORDER BY i.issue_date DESC`,
    )
    .all(id)
    .map(parseInvoiceRow);

  res.json({ matter, logs, documents, tasks, invoices });
});

app.post('/api/matters', requireAuth, (req: AuthRequest, res) => {
  const clientId = Number(req.body?.client_id);
  const title = String(req.body?.title ?? '').trim();
  const jurisdiction = String(req.body?.jurisdiction ?? 'Civil').trim();

  if (!clientId || !title) {
    res.status(400).json({ error: 'Selecciona un cliente e indica el título del expediente.' });
    return;
  }

  const clientExists = db.prepare('SELECT id FROM clients WHERE id = ?').get(clientId);
  if (!clientExists) {
    res.status(400).json({ error: 'El cliente indicado no existe.' });
    return;
  }

  const year = new Date().getFullYear();
  const lastRow = db
    .prepare("SELECT code FROM matters WHERE code LIKE ? ORDER BY id DESC LIMIT 1")
    .get(`EXP-${year}-%`) as { code: string } | undefined;
  let seq = 1;
  if (lastRow?.code) {
    const match = lastRow.code.match(/(\d+)$/);
    if (match) seq = Number(match[1]) + 1;
  }
  const code = `EXP-${year}-${String(seq).padStart(3, '0')}`;
  const openedAt = String(req.body?.opened_at || new Date().toISOString().slice(0, 10));

  const result = db
    .prepare(
      `INSERT INTO matters (code, client_id, title, jurisdiction, court, docket_number, opposing_party, opposing_counsel, phase, status, responsible_lawyer, agreed_fee, description, opened_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      code,
      clientId,
      title,
      jurisdiction,
      String(req.body?.court ?? '').trim(),
      String(req.body?.docket_number ?? '').trim(),
      String(req.body?.opposing_party ?? '').trim(),
      String(req.body?.opposing_counsel ?? '').trim(),
      String(req.body?.phase ?? 'Estudio inicial').trim(),
      String(req.body?.status ?? 'Abierto').trim(),
      String(req.body?.responsible_lawyer ?? req.user?.name ?? 'Lucía Herrera Gómez').trim(),
      Math.max(0, Number(req.body?.agreed_fee) || 0),
      String(req.body?.description ?? '').trim(),
      openedAt,
    );

  const matterId = Number(result.lastInsertRowid);
  db.prepare(
    `INSERT INTO matter_logs (matter_id, entry_type, title, details, author)
     VALUES (?, 'estado', 'Apertura de expediente', ?, ?)`,
  ).run(matterId, `Expediente ${code} abierto en jurisdicción ${jurisdiction}.`, req.user?.name ?? 'Sistema');

  const matter = db
    .prepare(
      `SELECT m.*, c.name as client_name FROM matters m JOIN clients c ON c.id = m.client_id WHERE m.id = ?`,
    )
    .get(matterId);
  res.status(201).json({ matter });
});

app.put('/api/matters/:id', requireAuth, (req: AuthRequest, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM matters WHERE id = ?').get(id) as any;
  if (!existing) {
    res.status(404).json({ error: 'Expediente no encontrado.' });
    return;
  }

  const nextStatus = String(req.body?.status ?? existing.status).trim();
  const nextPhase = String(req.body?.phase ?? existing.phase).trim();

  db.prepare(
    `UPDATE matters
     SET title = ?, jurisdiction = ?, court = ?, docket_number = ?, opposing_party = ?, opposing_counsel = ?, phase = ?, status = ?, responsible_lawyer = ?, agreed_fee = ?, description = ?, updated_at = datetime('now')
     WHERE id = ?`,
  ).run(
    String(req.body?.title ?? existing.title).trim(),
    String(req.body?.jurisdiction ?? existing.jurisdiction).trim(),
    String(req.body?.court ?? existing.court).trim(),
    String(req.body?.docket_number ?? existing.docket_number).trim(),
    String(req.body?.opposing_party ?? existing.opposing_party).trim(),
    String(req.body?.opposing_counsel ?? existing.opposing_counsel).trim(),
    nextPhase,
    nextStatus,
    String(req.body?.responsible_lawyer ?? existing.responsible_lawyer).trim(),
    Math.max(0, Number(req.body?.agreed_fee ?? existing.agreed_fee) || 0),
    String(req.body?.description ?? existing.description).trim(),
    id,
  );

  if (nextStatus !== existing.status || nextPhase !== existing.phase) {
    db.prepare(
      `INSERT INTO matter_logs (matter_id, entry_type, title, details, author)
       VALUES (?, 'estado', ?, ?, ?)`,
    ).run(
      id,
      `Actualización: ${nextStatus}`,
      `Fase actual: ${nextPhase}. Estado anterior: ${existing.status}.`,
      req.user?.name ?? 'Abogado/a',
    );
  }

  const matter = db
    .prepare(
      `SELECT m.*, c.name as client_name FROM matters m JOIN clients c ON c.id = m.client_id WHERE m.id = ?`,
    )
    .get(id);
  res.json({ matter });
});

app.delete('/api/matters/:id', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  db.prepare('DELETE FROM matters WHERE id = ?').run(id);
  res.json({ ok: true });
});

app.post('/api/matters/:id/logs', requireAuth, (req: AuthRequest, res) => {
  const matterId = Number(req.params.id);
  const title = String(req.body?.title ?? '').trim();
  if (!title) {
    res.status(400).json({ error: 'Describe brevemente la actuación.' });
    return;
  }
  const entryType = ['actuacion', 'llamada', 'escrito', 'notificacion', 'estado'].includes(
    req.body?.entry_type,
  )
    ? req.body.entry_type
    : 'actuacion';

  const result = db
    .prepare(
      `INSERT INTO matter_logs (matter_id, entry_type, title, details, author)
       VALUES (?, ?, ?, ?, ?)`,
    )
    .run(
      matterId,
      entryType,
      title,
      String(req.body?.details ?? '').trim(),
      req.user?.name ?? 'Abogado/a',
    );
  db.prepare("UPDATE matters SET updated_at = datetime('now') WHERE id = ?").run(matterId);
  const log = db.prepare('SELECT * FROM matter_logs WHERE id = ?').get(Number(result.lastInsertRowid));
  res.status(201).json({ log });
});

// ---------- DOCUMENTS ----------
app.get('/api/documents', requireAuth, (req, res) => {
  const q = String(req.query.q ?? '').trim();
  const category = String(req.query.category ?? '').trim();
  const matterId = req.query.matter_id ? Number(req.query.matter_id) : null;
  const clientId = req.query.client_id ? Number(req.query.client_id) : null;

  const conditions: string[] = [];
  const params: any[] = [];
  if (q) {
    const like = `%${q}%`;
    conditions.push('(d.original_name LIKE ? OR d.notes LIKE ? OR c.name LIKE ? OR m.code LIKE ? OR m.title LIKE ?)');
    params.push(like, like, like, like, like);
  }
  if (category) {
    conditions.push('d.category = ?');
    params.push(category);
  }
  if (matterId) {
    conditions.push('d.matter_id = ?');
    params.push(matterId);
  }
  if (clientId) {
    conditions.push('d.client_id = ?');
    params.push(clientId);
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const documents = db
    .prepare(
      `SELECT d.*, c.name as client_name, m.code as matter_code, m.title as matter_title
       FROM documents d
       LEFT JOIN clients c ON c.id = d.client_id
       LEFT JOIN matters m ON m.id = d.matter_id
       ${where}
       ORDER BY d.created_at DESC`,
    )
    .all(...params)
    .map(parseDocRow);

  res.json({ documents });
});

app.post('/api/documents', requireAuth, (req: AuthRequest, res) => {
  upload.single('file')(req, res, (err) => {
    if (err) {
      res.status(400).json({ error: err.message || 'Error al subir el archivo.' });
      return;
    }
    if (!req.file) {
      res.status(400).json({ error: 'Selecciona un archivo para subir.' });
      return;
    }

    const matterId = req.body?.matter_id ? Number(req.body.matter_id) : null;
    let clientId = req.body?.client_id ? Number(req.body.client_id) : null;

    if (matterId && !clientId) {
      const m = db.prepare('SELECT client_id FROM matters WHERE id = ?').get(matterId) as
        | { client_id: number }
        | undefined;
      if (m) clientId = m.client_id;
    }

    const category = String(req.body?.category ?? 'Otro').trim();
    const notes = String(req.body?.notes ?? '').trim();

    // Fix UTF-8 filename decoding from latin1 multipart headers
    let originalName = req.file.originalname;
    try {
      originalName = Buffer.from(req.file.originalname, 'latin1').toString('utf8');
    } catch {
      originalName = req.file.originalname;
    }

    const result = db
      .prepare(
        `INSERT INTO documents (client_id, matter_id, original_name, stored_name, mime_type, size_bytes, category, notes, uploaded_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        clientId,
        matterId,
        originalName,
        req.file.filename,
        req.file.mimetype || 'application/octet-stream',
        req.file.size,
        category,
        notes,
        req.user?.name ?? 'Abogado/a',
      );

    if (matterId) {
      db.prepare("UPDATE matters SET updated_at = datetime('now') WHERE id = ?").run(matterId);
    }

    const doc = db
      .prepare(
        `SELECT d.*, c.name as client_name, m.code as matter_code, m.title as matter_title
         FROM documents d
         LEFT JOIN clients c ON c.id = d.client_id
         LEFT JOIN matters m ON m.id = d.matter_id
         WHERE d.id = ?`,
      )
      .get(Number(result.lastInsertRowid));
    res.status(201).json({ document: parseDocRow(doc) });
  });
});

app.get('/api/documents/:id/file', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  const row = db
    .prepare('SELECT original_name, stored_name, mime_type FROM documents WHERE id = ?')
    .get(id) as { original_name: string; stored_name: string; mime_type: string } | undefined;

  if (!row) {
    res.status(404).json({ error: 'Documento no encontrado.' });
    return;
  }

  const resolved = sanitizeFilePath(row.stored_name);
  if (!resolved || !fs.existsSync(resolved)) {
    res.status(404).json({ error: 'El archivo físico no se encuentra disponible en el servidor.' });
    return;
  }

  const isDownload = req.query.download === '1';
  const safeName = row.original_name.replace(/["\r\n]/g, '_');
  res.setHeader('Content-Type', row.mime_type || 'application/octet-stream');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader(
    'Content-Disposition',
    `${isDownload ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(safeName)}`,
  );
  res.sendFile(resolved);
});

app.post('/api/documents/:id/analyze', requireAuth, async (req, res) => {
  const id = Number(req.params.id);
  const row = db
    .prepare(
      `SELECT d.*, m.code as matter_code, m.title as matter_title, c.name as client_name
       FROM documents d
       LEFT JOIN matters m ON m.id = d.matter_id
       LEFT JOIN clients c ON c.id = d.client_id
       WHERE d.id = ?`,
    )
    .get(id) as any;

  if (!row) {
    res.status(404).json({ error: 'Documento no encontrado.' });
    return;
  }

  const resolved = sanitizeFilePath(row.stored_name);
  if (!resolved || !fs.existsSync(resolved)) {
    res.status(404).json({ error: 'No se encontró el archivo físico para analizar.' });
    return;
  }

  try {
    const matterContext = row.matter_code
      ? `${row.matter_code} — ${row.matter_title} (Cliente: ${row.client_name ?? 'Sin asignar'})`
      : row.client_name
        ? `Cliente: ${row.client_name}`
        : undefined;

    const analysis = await analyzeLegalDocument({
      filePath: resolved,
      mimeType: row.mime_type,
      originalName: row.original_name,
      matterContext,
    });

    db.prepare(
      'UPDATE documents SET ai_analysis_json = ?, ai_analyzed_at = ? WHERE id = ?',
    ).run(JSON.stringify(analysis), analysis.analyzed_at, id);

    const updated = db
      .prepare(
        `SELECT d.*, c.name as client_name, m.code as matter_code, m.title as matter_title
         FROM documents d
         LEFT JOIN clients c ON c.id = d.client_id
         LEFT JOIN matters m ON m.id = d.matter_id
         WHERE d.id = ?`,
      )
      .get(id);

    res.json({ document: parseDocRow(updated) });
  } catch (err: any) {
    const status = err?.statusCode || (err?.status === 429 ? 429 : 500);
    let message =
      err?.message || 'No se pudo completar el análisis del documento con IA.';
    if (status === 429 || String(message).includes('RESOURCE_EXHAUSTED')) {
      message = 'Se ha alcanzado el límite temporal de solicitudes a la IA. Inténtalo de nuevo en unos segundos.';
    } else if (String(message).includes('API_KEY_INVALID') || String(message).includes('PERMISSION_DENIED')) {
      message = 'La clave GEMINI_API_KEY configurada no es válida o no tiene permisos. Revísala en Settings > Secrets.';
    }
    res.status(status).json({ error: message });
  }
});

app.delete('/api/documents/:id', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  const row = db.prepare('SELECT stored_name FROM documents WHERE id = ?').get(id) as
    | { stored_name: string }
    | undefined;
  if (!row) {
    res.status(404).json({ error: 'Documento no encontrado.' });
    return;
  }
  const resolved = sanitizeFilePath(row.stored_name);
  db.prepare('DELETE FROM documents WHERE id = ?').run(id);
  if (resolved && fs.existsSync(resolved)) {
    try {
      fs.unlinkSync(resolved);
    } catch {
      // ignore unlink error
    }
  }
  res.json({ ok: true });
});

// ---------- TASKS & AGENDA ----------
app.get('/api/tasks', requireAuth, (req, res) => {
  const status = String(req.query.status ?? '').trim();
  const type = String(req.query.task_type ?? '').trim();
  const matterId = req.query.matter_id ? Number(req.query.matter_id) : null;

  const conditions: string[] = [];
  const params: any[] = [];
  if (status) {
    conditions.push('t.status = ?');
    params.push(status);
  }
  if (type) {
    conditions.push('t.task_type = ?');
    params.push(type);
  }
  if (matterId) {
    conditions.push('t.matter_id = ?');
    params.push(matterId);
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const tasks = db
    .prepare(
      `SELECT t.*, m.code as matter_code, m.title as matter_title, c.name as client_name
       FROM tasks t
       LEFT JOIN matters m ON m.id = t.matter_id
       LEFT JOIN clients c ON c.id = COALESCE(t.client_id, m.client_id)
       ${where}
       ORDER BY CASE WHEN t.status = 'hecho' THEN 1 ELSE 0 END, t.due_date ASC, t.due_time ASC`,
    )
    .all(...params);

  res.json({ tasks });
});

app.post('/api/tasks', requireAuth, (req: AuthRequest, res) => {
  const title = String(req.body?.title ?? '').trim();
  const dueDate = String(req.body?.due_date ?? '').trim();
  if (!title || !/^\d{4}-\d{2}-\d{2}$/.test(dueDate)) {
    res.status(400).json({ error: 'Indica título y fecha límite válida (AAAA-MM-DD).' });
    return;
  }

  const matterId = req.body?.matter_id ? Number(req.body.matter_id) : null;
  let clientId = req.body?.client_id ? Number(req.body.client_id) : null;
  if (matterId && !clientId) {
    const m = db.prepare('SELECT client_id FROM matters WHERE id = ?').get(matterId) as
      | { client_id: number }
      | undefined;
    if (m) clientId = m.client_id;
  }

  const taskType = ['Plazo procesal', 'Senalamiento', 'Reunion', 'Tarea interna'].includes(
    req.body?.task_type,
  )
    ? req.body.task_type
    : 'Tarea interna';
  const priority = ['baja', 'media', 'alta', 'urgente'].includes(req.body?.priority)
    ? req.body.priority
    : 'media';
  const status = ['pendiente', 'en_curso', 'hecho'].includes(req.body?.status)
    ? req.body.status
    : 'pendiente';
  const source = ['manual', 'calculadora', 'ia'].includes(req.body?.source)
    ? req.body.source
    : 'manual';

  const result = db
    .prepare(
      `INSERT INTO tasks (matter_id, client_id, title, task_type, due_date, due_time, priority, status, assignee, source, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      matterId,
      clientId,
      title,
      taskType,
      dueDate,
      String(req.body?.due_time ?? '').trim(),
      priority,
      status,
      String(req.body?.assignee ?? req.user?.name ?? 'Lucía Herrera Gómez').trim(),
      source,
      String(req.body?.notes ?? '').trim(),
    );

  const task = db
    .prepare(
      `SELECT t.*, m.code as matter_code, m.title as matter_title, c.name as client_name
       FROM tasks t
       LEFT JOIN matters m ON m.id = t.matter_id
       LEFT JOIN clients c ON c.id = COALESCE(t.client_id, m.client_id)
       WHERE t.id = ?`,
    )
    .get(Number(result.lastInsertRowid));
  res.status(201).json({ task });
});

app.put('/api/tasks/:id', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM tasks WHERE id = ?').get(id) as any;
  if (!existing) {
    res.status(404).json({ error: 'Tarea no encontrada.' });
    return;
  }

  const nextStatus = ['pendiente', 'en_curso', 'hecho'].includes(req.body?.status)
    ? req.body.status
    : existing.status;
  const nextPriority = ['baja', 'media', 'alta', 'urgente'].includes(req.body?.priority)
    ? req.body.priority
    : existing.priority;

  db.prepare(
    `UPDATE tasks
     SET title = ?, task_type = ?, due_date = ?, due_time = ?, priority = ?, status = ?, assignee = ?, notes = ?
     WHERE id = ?`,
  ).run(
    String(req.body?.title ?? existing.title).trim(),
    String(req.body?.task_type ?? existing.task_type).trim(),
    String(req.body?.due_date ?? existing.due_date).trim(),
    String(req.body?.due_time ?? existing.due_time).trim(),
    nextPriority,
    nextStatus,
    String(req.body?.assignee ?? existing.assignee).trim(),
    String(req.body?.notes ?? existing.notes).trim(),
    id,
  );

  const task = db
    .prepare(
      `SELECT t.*, m.code as matter_code, m.title as matter_title, c.name as client_name
       FROM tasks t
       LEFT JOIN matters m ON m.id = t.matter_id
       LEFT JOIN clients c ON c.id = COALESCE(t.client_id, m.client_id)
       WHERE t.id = ?`,
    )
    .get(id);
  res.json({ task });
});

app.delete('/api/tasks/:id', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  db.prepare('DELETE FROM tasks WHERE id = ?').run(id);
  res.json({ ok: true });
});

// ---------- INVOICES ----------
app.get('/api/invoices', requireAuth, (req, res) => {
  const status = String(req.query.status ?? '').trim();
  const clientId = req.query.client_id ? Number(req.query.client_id) : null;

  const conditions: string[] = [];
  const params: any[] = [];
  if (status) {
    conditions.push('i.status = ?');
    params.push(status);
  }
  if (clientId) {
    conditions.push('i.client_id = ?');
    params.push(clientId);
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const invoices = db
    .prepare(
      `SELECT i.*, c.name as client_name, c.tax_id as client_tax_id,
              (c.address || CASE WHEN c.city != '' THEN ', ' || c.city ELSE '' END) as client_address,
              m.code as matter_code, m.title as matter_title
       FROM invoices i
       JOIN clients c ON c.id = i.client_id
       LEFT JOIN matters m ON m.id = i.matter_id
       ${where}
       ORDER BY i.issue_date DESC, i.id DESC`,
    )
    .all(...params)
    .map(parseInvoiceRow);

  res.json({ invoices });
});

app.post('/api/invoices', requireAuth, (req, res) => {
  const clientId = Number(req.body?.client_id);
  const concept = String(req.body?.concept ?? '').trim();
  if (!clientId || !concept) {
    res.status(400).json({ error: 'Selecciona cliente e indica el concepto de la minuta.' });
    return;
  }

  const totals = calculateInvoiceTotals(
    req.body?.lines,
    req.body?.vat_rate ?? 21,
    req.body?.irpf_rate ?? 15,
    req.body?.advance_payment ?? 0,
  );
  if (totals.lines.length === 0) {
    res.status(400).json({ error: 'Añade al menos una línea de honorarios o suplidos.' });
    return;
  }

  const year = new Date().getFullYear();
  const lastRow = db
    .prepare('SELECT invoice_number FROM invoices WHERE invoice_number LIKE ? ORDER BY id DESC LIMIT 1')
    .get(`${year}-%`) as { invoice_number: string } | undefined;
  let seq = 1;
  if (lastRow?.invoice_number) {
    const match = lastRow.invoice_number.match(/(\d+)$/);
    if (match) seq = Number(match[1]) + 1;
  }
  const invoiceNumber = `${year}-${String(seq).padStart(3, '0')}`;

  const issueDate = String(req.body?.issue_date || new Date().toISOString().slice(0, 10));
  const defaultDue = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const dueDate = String(req.body?.due_date || defaultDue);
  const status = ['borrador', 'emitida', 'cobrada', 'vencida'].includes(req.body?.status)
    ? req.body.status
    : 'borrador';
  const matterId = req.body?.matter_id ? Number(req.body.matter_id) : null;

  const result = db
    .prepare(
      `INSERT INTO invoices (invoice_number, client_id, matter_id, issue_date, due_date, concept, lines_json, subtotal_fees, subtotal_expenses, vat_rate, vat_amount, irpf_rate, irpf_amount, advance_payment, total_amount, status, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      invoiceNumber,
      clientId,
      matterId,
      issueDate,
      dueDate,
      concept,
      JSON.stringify(totals.lines),
      totals.subtotalFees,
      totals.subtotalExpenses,
      totals.vatRate,
      totals.vatAmount,
      totals.irpfRate,
      totals.irpfAmount,
      totals.advancePayment,
      totals.totalAmount,
      status,
      String(req.body?.notes ?? '').trim(),
    );

  if (status !== 'borrador') {
    recomputeAndChainInvoiceHashes();
  }

  const invoice = db
    .prepare(
      `SELECT i.*, c.name as client_name, c.tax_id as client_tax_id,
              (c.address || CASE WHEN c.city != '' THEN ', ' || c.city ELSE '' END) as client_address,
              m.code as matter_code, m.title as matter_title
       FROM invoices i
       JOIN clients c ON c.id = i.client_id
       LEFT JOIN matters m ON m.id = i.matter_id
       WHERE i.id = ?`,
    )
    .get(Number(result.lastInsertRowid));
  res.status(201).json({ invoice: parseInvoiceRow(invoice) });
});

app.put('/api/invoices/:id', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM invoices WHERE id = ?').get(id) as any;
  if (!existing) {
    res.status(404).json({ error: 'Factura no encontrada.' });
    return;
  }

  const rawLines = req.body?.lines ?? JSON.parse(existing.lines_json);
  const totals = calculateInvoiceTotals(
    rawLines,
    req.body?.vat_rate ?? existing.vat_rate,
    req.body?.irpf_rate ?? existing.irpf_rate,
    req.body?.advance_payment ?? existing.advance_payment,
  );
  const status = ['borrador', 'emitida', 'cobrada', 'vencida'].includes(req.body?.status)
    ? req.body.status
    : existing.status;

  db.prepare(
    `UPDATE invoices
     SET concept = ?, issue_date = ?, due_date = ?, lines_json = ?, subtotal_fees = ?, subtotal_expenses = ?, vat_rate = ?, vat_amount = ?, irpf_rate = ?, irpf_amount = ?, advance_payment = ?, total_amount = ?, status = ?, notes = ?
     WHERE id = ?`,
  ).run(
    String(req.body?.concept ?? existing.concept).trim(),
    String(req.body?.issue_date ?? existing.issue_date).trim(),
    String(req.body?.due_date ?? existing.due_date).trim(),
    JSON.stringify(totals.lines),
    totals.subtotalFees,
    totals.subtotalExpenses,
    totals.vatRate,
    totals.vatAmount,
    totals.irpfRate,
    totals.irpfAmount,
    totals.advancePayment,
    totals.totalAmount,
    status,
    String(req.body?.notes ?? existing.notes).trim(),
    id,
  );

  if (status !== 'borrador' || existing.status !== 'borrador') {
    recomputeAndChainInvoiceHashes();
  }

  const invoice = db
    .prepare(
      `SELECT i.*, c.name as client_name, c.tax_id as client_tax_id,
              (c.address || CASE WHEN c.city != '' THEN ', ' || c.city ELSE '' END) as client_address,
              m.code as matter_code, m.title as matter_title
       FROM invoices i
       JOIN clients c ON c.id = i.client_id
       LEFT JOIN matters m ON m.id = i.matter_id
       WHERE i.id = ?`,
    )
    .get(id);
  res.json({ invoice: parseInvoiceRow(invoice) });
});

app.delete('/api/invoices/:id', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  db.prepare('DELETE FROM invoices WHERE id = ?').run(id);
  res.json({ ok: true });
});

// ---------------- COMMUNICATIONS (CALLS & EMAILS) ----------------

function fetchCommunicationWithJoins(id: number) {
  const row = db
    .prepare(
      `SELECT cm.*,
              c.name as client_name,
              c.phone as client_phone,
              c.email as client_email,
              m.code as matter_code,
              m.title as matter_title
       FROM communications cm
       JOIN clients c ON c.id = cm.client_id
       LEFT JOIN matters m ON m.id = cm.matter_id
       WHERE cm.id = ?`,
    )
    .get(id);
  return parseCommRow(row);
}

app.get('/api/communications', requireAuth, (req, res) => {
  const clientId = req.query.client_id ? Number(req.query.client_id) : null;
  const matterId = req.query.matter_id ? Number(req.query.matter_id) : null;
  const channel = String(req.query.channel ?? '').trim();
  const q = String(req.query.q ?? '').trim();

  const where: string[] = [];
  const params: any[] = [];

  if (clientId) {
    where.push('cm.client_id = ?');
    params.push(clientId);
  }
  if (matterId) {
    where.push('cm.matter_id = ?');
    params.push(matterId);
  }
  if (channel === 'call' || channel === 'email') {
    where.push('cm.channel = ?');
    params.push(channel);
  }
  if (q) {
    where.push(
      `(cm.subject LIKE ? OR cm.body LIKE ? OR cm.transcript LIKE ? OR cm.ai_summary LIKE ? OR cm.phone_or_email LIKE ? OR c.name LIKE ? OR COALESCE(m.code, '') LIKE ?)`,
    );
    const like = `%${q}%`;
    params.push(like, like, like, like, like, like, like);
  }

  const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  const rows = db
    .prepare(
      `SELECT cm.*,
              c.name as client_name,
              c.phone as client_phone,
              c.email as client_email,
              m.code as matter_code,
              m.title as matter_title
       FROM communications cm
       JOIN clients c ON c.id = cm.client_id
       LEFT JOIN matters m ON m.id = cm.matter_id
       ${whereSql}
       ORDER BY cm.occurred_at DESC, cm.id DESC`,
    )
    .all(...params)
    .map(parseCommRow);

  const countScopeSql = clientId ? 'WHERE client_id = ?' : '';
  const countParams = clientId ? [clientId] : [];
  const stats = db
    .prepare(
      `SELECT COUNT(*) as total,
              SUM(CASE WHEN channel = 'call' THEN 1 ELSE 0 END) as calls,
              SUM(CASE WHEN channel = 'email' THEN 1 ELSE 0 END) as emails,
              SUM(CASE WHEN audio_stored_name IS NOT NULL OR transcript != '' THEN 1 ELSE 0 END) as transcribed_or_recorded
       FROM communications
       ${countScopeSql}`,
    )
    .get(...countParams) as {
    total: number;
    calls: number | null;
    emails: number | null;
    transcribed_or_recorded: number | null;
  };

  res.json({
    communications: rows,
    stats: {
      total: stats.total || 0,
      calls: stats.calls || 0,
      emails: stats.emails || 0,
      recorded: stats.transcribed_or_recorded || 0,
    },
  });
});

app.post('/api/communications', requireAuth, (req: AuthRequest, res) => {
  const clientId = Number(req.body?.client_id);
  const channel = req.body?.channel === 'email' ? 'email' : 'call';
  const direction = req.body?.direction === 'inbound' ? 'inbound' : 'outbound';
  const subject = String(req.body?.subject ?? '').trim();
  const body = String(req.body?.body ?? '').trim();
  const transcript = String(req.body?.transcript ?? '').trim();

  if (!clientId) {
    res.status(400).json({ error: 'Selecciona un cliente.' });
    return;
  }
  const client = db.prepare('SELECT id, name, phone, email FROM clients WHERE id = ?').get(clientId) as
    | { id: number; name: string; phone: string; email: string }
    | undefined;
  if (!client) {
    res.status(404).json({ error: 'Cliente no encontrado.' });
    return;
  }
  if (!subject && !body && !transcript) {
    res.status(400).json({ error: 'Introduce un asunto, mensaje o notas.' });
    return;
  }

  const matterId = req.body?.matter_id ? Number(req.body.matter_id) : null;
  const phoneOrEmail =
    String(req.body?.phone_or_email ?? '').trim() ||
    (channel === 'email' ? client.email : client.phone) ||
    '';
  const durationSeconds = Math.max(0, Math.round(Number(req.body?.duration_seconds) || 0));
  const outcome =
    String(req.body?.outcome ?? '').trim() ||
    (channel === 'email'
      ? direction === 'inbound'
        ? 'Recibido'
        : 'Enviado'
      : 'Conectada');
  const occurredAt =
    String(req.body?.occurred_at ?? '').trim().replace('T', ' ') ||
    new Date().toISOString().slice(0, 19).replace('T', ' ');

  const result = db
    .prepare(
      `INSERT INTO communications (
         client_id, matter_id, channel, direction, subject, body, phone_or_email,
         duration_seconds, outcome, transcript, ai_summary, author, occurred_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?)`,
    )
    .run(
      clientId,
      matterId,
      channel,
      direction,
      subject || (channel === 'email' ? 'Correo sin asunto' : 'Llamada con cliente'),
      body,
      phoneOrEmail,
      durationSeconds,
      outcome,
      transcript,
      req.user?.name ?? 'Lucía Herrera Gómez',
      occurredAt,
    );

  const created = fetchCommunicationWithJoins(Number(result.lastInsertRowid));
  res.status(201).json({ communication: created });
});

app.post(
  '/api/communications/call-recording',
  requireAuth,
  (req: AuthRequest, res: express.Response, next: express.NextFunction) => {
    audioUpload.single('audio')(req, res, (err: any) => {
      if (err) {
        res.status(400).json({ error: err.message || 'No se pudo procesar el archivo de audio.' });
        return;
      }
      next();
    });
  },
  (req: AuthRequest, res) => {
    const file = req.file;
    const clientId = Number(req.body?.client_id);

    if (!clientId) {
      if (file && fs.existsSync(file.path)) fs.unlinkSync(file.path);
      res.status(400).json({ error: 'Selecciona un cliente para guardar la llamada.' });
      return;
    }

    const client = db.prepare('SELECT id, name, phone FROM clients WHERE id = ?').get(clientId) as
      | { id: number; name: string; phone: string }
      | undefined;
    if (!client) {
      if (file && fs.existsSync(file.path)) fs.unlinkSync(file.path);
      res.status(404).json({ error: 'Cliente no encontrado.' });
      return;
    }

    const matterId = req.body?.matter_id ? Number(req.body.matter_id) : null;
    const direction = req.body?.direction === 'inbound' ? 'inbound' : 'outbound';
    const subject = String(req.body?.subject ?? '').trim() || `Llamada con ${client.name}`;
    const body = String(req.body?.body ?? '').trim();
    const transcript = String(req.body?.transcript ?? '').trim();
    const phoneOrEmail = String(req.body?.phone_or_email ?? '').trim() || client.phone || '';
    const durationSeconds = Math.max(0, Math.round(Number(req.body?.duration_seconds) || 0));
    const outcome = String(req.body?.outcome ?? '').trim() || 'Conectada';
    const occurredAt =
      String(req.body?.occurred_at ?? '').trim().replace('T', ' ') ||
      new Date().toISOString().slice(0, 19).replace('T', ' ');

    const result = db
      .prepare(
        `INSERT INTO communications (
           client_id, matter_id, channel, direction, subject, body, phone_or_email,
           duration_seconds, outcome, audio_stored_name, audio_mime_type, audio_size_bytes,
           transcript, ai_summary, author, occurred_at
         ) VALUES (?, ?, 'call', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?)`,
      )
      .run(
        clientId,
        matterId,
        direction,
        subject,
        body,
        phoneOrEmail,
        durationSeconds,
        outcome,
        file ? file.filename : null,
        file ? file.mimetype : null,
        file ? file.size : 0,
        transcript,
        req.user?.name ?? 'Lucía Herrera Gómez',
        occurredAt,
      );

    const created = fetchCommunicationWithJoins(Number(result.lastInsertRowid));
    res.status(201).json({ communication: created });
  },
);

app.put('/api/communications/:id', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM communications WHERE id = ?').get(id) as any;
  if (!existing) {
    res.status(404).json({ error: 'Registro no encontrado.' });
    return;
  }

  db.prepare(
    `UPDATE communications
     SET subject = ?, body = ?, outcome = ?, transcript = ?, duration_seconds = ?
     WHERE id = ?`,
  ).run(
    String(req.body?.subject ?? existing.subject).trim(),
    String(req.body?.body ?? existing.body).trim(),
    String(req.body?.outcome ?? existing.outcome).trim(),
    String(req.body?.transcript ?? existing.transcript).trim(),
    req.body?.duration_seconds !== undefined
      ? Math.max(0, Math.round(Number(req.body.duration_seconds) || 0))
      : existing.duration_seconds,
    id,
  );

  res.json({ communication: fetchCommunicationWithJoins(id) });
});

app.get('/api/communications/:id/audio', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  const row = db
    .prepare('SELECT audio_stored_name, audio_mime_type FROM communications WHERE id = ?')
    .get(id) as { audio_stored_name: string | null; audio_mime_type: string | null } | undefined;

  if (!row || !row.audio_stored_name) {
    res.status(404).json({ error: 'Esta llamada no tiene archivo de audio.' });
    return;
  }

  const resolved = sanitizeFilePath(row.audio_stored_name);
  if (!resolved || !fs.existsSync(resolved)) {
    res.status(404).json({ error: 'No se encontró el archivo de audio en el servidor.' });
    return;
  }

  res.setHeader('Content-Type', (row.audio_mime_type || 'audio/webm').split(';')[0]);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.sendFile(resolved);
});

app.post('/api/communications/:id/transcribe', requireAuth, async (req, res) => {
  const id = Number(req.params.id);
  const row = db
    .prepare(
      `SELECT cm.*, c.name as client_name, m.code as matter_code, m.title as matter_title
       FROM communications cm
       JOIN clients c ON c.id = cm.client_id
       LEFT JOIN matters m ON m.id = cm.matter_id
       WHERE cm.id = ?`,
    )
    .get(id) as any;

  if (!row) {
    res.status(404).json({ error: 'Llamada no encontrada.' });
    return;
  }
  if (!row.audio_stored_name) {
    res.status(400).json({ error: 'Esta llamada no tiene grabación de audio para transcribir.' });
    return;
  }

  const resolved = sanitizeFilePath(row.audio_stored_name);
  if (!resolved || !fs.existsSync(resolved)) {
    res.status(404).json({ error: 'No se encontró el archivo de audio en el servidor.' });
    return;
  }

  try {
    const transcript = await transcribeCallAudio({
      filePath: resolved,
      mimeType: row.audio_mime_type || 'audio/webm',
      originalName: row.audio_stored_name,
    });

    const matterContext = row.matter_code ? `${row.matter_code} — ${row.matter_title}` : undefined;
    let aiSummary = '';
    try {
      aiSummary = await summarizeCallTranscript({
        transcript,
        clientName: row.client_name,
        matterContext,
      });
    } catch {
      // Keep valid transcript even if optional summary step fails
      aiSummary = '';
    }

    db.prepare('UPDATE communications SET transcript = ?, ai_summary = ? WHERE id = ?').run(
      transcript,
      aiSummary,
      id,
    );

    res.json({ communication: fetchCommunicationWithJoins(id) });
  } catch (err: any) {
    const status = err?.statusCode || (err?.status === 429 ? 429 : 500);
    let message = err?.message || 'No se pudo transcribir la grabación de llamada.';
    if (status === 429 || String(message).includes('RESOURCE_EXHAUSTED')) {
      message = 'Se ha alcanzado el límite temporal de solicitudes a la IA. Inténtalo de nuevo en unos segundos.';
    } else if (String(message).includes('API_KEY_INVALID') || String(message).includes('PERMISSION_DENIED')) {
      message = 'La clave GEMINI_API_KEY configurada no es válida o no tiene permisos. Revísala en Settings > Secrets.';
    }
    res.status(status).json({ error: message });
  }
});

app.post('/api/communications/:id/summarize', requireAuth, async (req, res) => {
  const id = Number(req.params.id);
  const row = db
    .prepare(
      `SELECT cm.*, c.name as client_name, m.code as matter_code, m.title as matter_title
       FROM communications cm
       JOIN clients c ON c.id = cm.client_id
       LEFT JOIN matters m ON m.id = cm.matter_id
       WHERE cm.id = ?`,
    )
    .get(id) as any;

  if (!row) {
    res.status(404).json({ error: 'Comunicación no encontrada.' });
    return;
  }
  const transcript = String(row.transcript ?? '').trim();
  if (!transcript) {
    res.status(400).json({ error: 'Añade primero una transcripción para generar el resumen.' });
    return;
  }

  try {
    const matterContext = row.matter_code ? `${row.matter_code} — ${row.matter_title}` : undefined;
    const aiSummary = await summarizeCallTranscript({
      transcript,
      clientName: row.client_name,
      matterContext,
    });
    db.prepare('UPDATE communications SET ai_summary = ? WHERE id = ?').run(aiSummary, id);
    res.json({ communication: fetchCommunicationWithJoins(id) });
  } catch (err: any) {
    const status = err?.statusCode || (err?.status === 429 ? 429 : 500);
    res.status(status).json({ error: err?.message || 'No se pudo generar el resumen con IA.' });
  }
});

app.delete('/api/communications/:id', requireAuth, (req, res) => {
  const id = Number(req.params.id);
  const row = db
    .prepare('SELECT audio_stored_name FROM communications WHERE id = ?')
    .get(id) as { audio_stored_name: string | null } | undefined;

  if (row?.audio_stored_name) {
    const resolved = sanitizeFilePath(row.audio_stored_name);
    if (resolved && fs.existsSync(resolved)) {
      fs.unlinkSync(resolved);
    }
  }
  db.prepare('DELETE FROM communications WHERE id = ?').run(id);
  res.json({ ok: true });
});

// Register Despachator & Spanish governmental/fiscal routes
registerDespachatorRoutes(app, {
  requireAuth,
  sanitizeFilePath,
  parseInvoiceRow,
  parseDocRow,
});

// Ensure unknown /api routes return JSON 404
app.all('/api/*', (_req, res) => {
  res.status(404).json({ error: 'Endpoint no encontrado.' });
});

// Global error fallback
app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error('Server error:', err);
  res.status(500).json({ error: 'Ha ocurrido un error interno en el servidor.' });
});

async function startServer() {
  await seedDatabaseIfEmpty();

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`LegalHub server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start LegalHub server:', err);
  process.exit(1);
});
