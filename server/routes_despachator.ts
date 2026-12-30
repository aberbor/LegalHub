import type express from 'express';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import multer from 'multer';
import AdmZip from 'adm-zip';
import * as XLSX from 'xlsx';
import QRCode from 'qrcode';
import { db, UPLOADS_DIR, hashPassword, logAudit, recomputeAndChainInvoiceHashes } from './db.ts';
import {
  computeAeatSummary,
  computeDeadlineDate,
  computeInvoiceIntegrityHash,
  validateSpanishTaxId,
} from './fiscal.ts';
import {
  analyzeInboxNotification,
  extractExpenseFromFile,
  runOfficeAssistantChat,
} from './gemini.ts';
import type { RoleKey } from '../src/types';

export interface RouteAuthUser {
  id: number;
  name: string;
  email: string;
  role: string;
  role_key: RoleKey;
  bar_number: string;
  is_active: number;
}

export interface RouteAuthRequest extends express.Request {
  user?: RouteAuthUser;
  sessionToken?: string;
}

const ROLE_LABELS: Record<RoleKey, string> = {
  socio: 'Abogado/a socio/a',
  abogado: 'Abogado/a asociado/a',
  administracion: 'Administración y fiscal',
  pasante: 'Pasante / apoyo jurídico',
};

const ROLE_PERMS: Record<RoleKey, Set<string>> = {
  socio: new Set([
    'assistant',
    'inbox',
    'fiscal',
    'team',
    'audit',
    'import',
    'portal_manage',
    'expenses',
    'billing_write',
  ]),
  abogado: new Set(['assistant', 'inbox', 'import', 'portal_manage', 'expenses']),
  administracion: new Set([
    'assistant',
    'inbox',
    'fiscal',
    'audit',
    'import',
    'expenses',
    'billing_write',
  ]),
  pasante: new Set(['assistant', 'inbox']),
};

function hasPerm(user: RouteAuthUser | undefined, perm: string): boolean {
  if (!user) return false;
  const key = (user.role_key || 'abogado') as RoleKey;
  return ROLE_PERMS[key]?.has(perm) ?? false;
}

function getClientIp(req: express.Request): string {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) return fwd.split(',')[0].trim();
  return req.socket?.remoteAddress || '';
}

function hashPortalToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

function csvSafeCell(val: unknown): string {
  let s = String(val ?? '');
  if (/^[=+\-@\t\r]/.test(s)) {
    s = `'${s}`;
  }
  return `"${s.replace(/"/g, '""')}"`;
}

// Memory/disk uploaders for inbox ZIP/PDF, expense OCR, and CSV/XLSX import
const inboxUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!['.pdf', '.zip'].includes(ext)) {
      cb(new Error('Solo se admiten archivos PDF o paquetes ZIP de LexNET / DEHú.'));
      return;
    }
    cb(null, true);
  },
});

const expenseUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 12 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!['.pdf', '.png', '.jpg', '.jpeg', '.webp'].includes(ext)) {
      cb(new Error('Usa un PDF o una imagen (PNG, JPG, WEBP) de la factura recibida.'));
      return;
    }
    cb(null, true);
  },
});

const importUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 8 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!['.csv', '.xlsx', '.xls'].includes(ext)) {
      cb(new Error('Formato no compatible. Sube un archivo CSV o Excel (.xlsx / .xls).'));
      return;
    }
    cb(null, true);
  },
});

function handleUploadSingle(
  uploader: multer.Multer,
  field: string,
): express.RequestHandler {
  return (req, res, next) => {
    uploader.single(field)(req, res, (err: any) => {
      if (err) {
        res.status(400).json({ error: err.message || 'No se pudo recibir el archivo.' });
        return;
      }
      next();
    });
  };
}

function parseInboxRow(row: any) {
  if (!row) return row;
  let extracted = null;
  if (row.extracted_json) {
    try {
      extracted = JSON.parse(row.extracted_json);
    } catch {
      extracted = null;
    }
  }
  const { extracted_json, ...rest } = row;
  return { ...rest, extracted };
}

function fetchInboxById(id: number) {
  const row = db
    .prepare(
      `SELECT n.*,
              d.original_name as document_name,
              m.code as matter_code,
              m.title as matter_title,
              c.name as client_name
       FROM inbox_notifications n
       LEFT JOIN documents d ON d.id = n.document_id
       LEFT JOIN matters m ON m.id = n.matter_id
       LEFT JOIN clients c ON c.id = n.client_id
       WHERE n.id = ?`,
    )
    .get(id);
  return parseInboxRow(row);
}

function formatAiError(err: any, fallback: string): { status: number; message: string } {
  const status = err?.statusCode || (err?.status === 429 ? 429 : 500);
  let message = err?.message || fallback;
  if (status === 429 || String(message).includes('RESOURCE_EXHAUSTED')) {
    message = 'Se ha alcanzado el límite temporal de la IA. Inténtalo de nuevo en unos segundos.';
  } else if (
    String(message).includes('API_KEY_INVALID') ||
    String(message).includes('PERMISSION_DENIED')
  ) {
    message =
      'La clave GEMINI_API_KEY configurada no es válida o no tiene permisos. Revísala en Settings > Secrets.';
  }
  return { status, message };
}

function verifyVerifactuChain() {
  const rows = db
    .prepare(
      `SELECT i.id, i.invoice_number, i.issue_date, i.subtotal_fees, i.vat_amount,
              i.irpf_amount, i.total_amount, i.integrity_hash, i.prev_hash,
              i.chain_index, i.issued_at_iso, c.tax_id as client_tax_id
       FROM invoices i
       JOIN clients c ON c.id = i.client_id
       WHERE i.status != 'borrador'
       ORDER BY i.issue_date ASC, i.id ASC`,
    )
    .all() as any[];

  let expectedPrev = '0'.repeat(64);
  const brokenIds: number[] = [];

  for (const row of rows) {
    if (!row.integrity_hash || !row.issued_at_iso || row.prev_hash !== expectedPrev) {
      brokenIds.push(row.id);
    } else {
      const recomputed = computeInvoiceIntegrityHash({
        prevHash: expectedPrev,
        invoiceNumber: row.invoice_number,
        issueDate: row.issue_date,
        clientTaxId: row.client_tax_id || '',
        subtotalFees: Number(row.subtotal_fees) || 0,
        vatAmount: Number(row.vat_amount) || 0,
        irpfAmount: Number(row.irpf_amount) || 0,
        totalAmount: Number(row.total_amount) || 0,
        issuedAtIso: row.issued_at_iso,
      });
      if (recomputed !== row.integrity_hash) {
        brokenIds.push(row.id);
      }
    }
    expectedPrev = row.integrity_hash || expectedPrev;
  }

  return {
    valid: brokenIds.length === 0,
    total_chained: rows.length,
    broken_ids: brokenIds,
    latest_hash: rows.length > 0 ? rows[rows.length - 1].integrity_hash || '' : '',
    records: rows.map((r) => ({
      id: r.id,
      invoice_number: r.invoice_number,
      issue_date: r.issue_date,
      total_amount: r.total_amount,
      chain_index: r.chain_index,
      prev_hash: r.prev_hash || '',
      integrity_hash: r.integrity_hash || '',
    })),
  };
}

function autoMatchMatterAndClient(text: string): { matterId: number | null; clientId: number | null } {
  const hay = text.toLowerCase();
  const matters = db
    .prepare('SELECT id, client_id, code, docket_number, title FROM matters')
    .all() as Array<{ id: number; client_id: number; code: string; docket_number: string; title: string }>;

  for (const m of matters) {
    if (m.code && hay.includes(m.code.toLowerCase())) {
      return { matterId: m.id, clientId: m.client_id };
    }
    const cleanDocket = (m.docket_number || '').replace(/\s+/g, '');
    if (cleanDocket && cleanDocket.length >= 4 && hay.replace(/\s+/g, '').includes(cleanDocket.toLowerCase())) {
      return { matterId: m.id, clientId: m.client_id };
    }
  }

  const clients = db.prepare('SELECT id, name, tax_id FROM clients').all() as Array<{
    id: number;
    name: string;
    tax_id: string;
  }>;
  for (const c of clients) {
    if (c.tax_id && c.tax_id.length >= 7 && hay.includes(c.tax_id.toLowerCase())) {
      return { matterId: null, clientId: c.id };
    }
    if (c.name && c.name.length >= 6 && hay.includes(c.name.toLowerCase())) {
      return { matterId: null, clientId: c.id };
    }
  }
  return { matterId: null, clientId: null };
}

export function registerDespachatorRoutes(
  app: express.Express,
  deps: {
    requireAuth: express.RequestHandler;
    sanitizeFilePath: (storedName: string) => string | null;
    parseInvoiceRow: (row: any) => any;
    parseDocRow: (row: any) => any;
  },
) {
  const { requireAuth, sanitizeFilePath, parseInvoiceRow, parseDocRow } = deps;

  // ==========================================================
  // 1. ASISTENTE IA CONECTADO AL DESPACHO
  // ==========================================================

  app.get('/api/assistant/conversations', requireAuth, (req: RouteAuthRequest, res) => {
    const userId = req.user!.id;
    const rows = db
      .prepare(
        `SELECT c.id, c.title, c.created_at, c.updated_at,
                (SELECT COUNT(*) FROM ai_messages m WHERE m.conversation_id = c.id) as message_count
         FROM ai_conversations c
         WHERE c.user_id = ?
         ORDER BY c.updated_at DESC, c.id DESC`,
      )
      .all(userId);
    res.json({ conversations: rows });
  });

  app.post('/api/assistant/conversations', requireAuth, (req: RouteAuthRequest, res) => {
    const title = String(req.body?.title ?? 'Nueva consulta').trim().slice(0, 80) || 'Nueva consulta';
    const result = db
      .prepare('INSERT INTO ai_conversations (user_id, title) VALUES (?, ?)')
      .run(req.user!.id, title);
    const conv = db
      .prepare('SELECT id, title, created_at, updated_at FROM ai_conversations WHERE id = ?')
      .get(Number(result.lastInsertRowid));
    res.status(201).json({ conversation: conv });
  });

  app.get('/api/assistant/conversations/:id/messages', requireAuth, (req: RouteAuthRequest, res) => {
    const id = Number(req.params.id);
    const conv = db
      .prepare('SELECT id FROM ai_conversations WHERE id = ? AND user_id = ?')
      .get(id, req.user!.id);
    if (!conv) {
      res.status(404).json({ error: 'Conversación no encontrada.' });
      return;
    }
    const rows = db
      .prepare(
        `SELECT id, conversation_id, role, content, references_json, proposed_action_json, created_at
         FROM ai_messages
         WHERE conversation_id = ?
         ORDER BY id ASC`,
      )
      .all(id) as any[];
    const messages = rows.map((r) => ({
      id: r.id,
      conversation_id: r.conversation_id,
      role: r.role,
      content: r.content,
      references: (() => {
        try {
          return JSON.parse(r.references_json || '[]');
        } catch {
          return [];
        }
      })(),
      proposed_action: (() => {
        if (!r.proposed_action_json) return null;
        try {
          return JSON.parse(r.proposed_action_json);
        } catch {
          return null;
        }
      })(),
      created_at: r.created_at,
    }));
    res.json({ messages });
  });

  app.delete('/api/assistant/conversations/:id', requireAuth, (req: RouteAuthRequest, res) => {
    const id = Number(req.params.id);
    db.prepare('DELETE FROM ai_conversations WHERE id = ? AND user_id = ?').run(id, req.user!.id);
    res.json({ ok: true });
  });

  app.post('/api/assistant/chat', requireAuth, async (req: RouteAuthRequest, res) => {
    const userMessage = String(req.body?.message ?? '').trim();
    const includeOfficialSources = Boolean(req.body?.include_official_sources);
    let conversationId = req.body?.conversation_id ? Number(req.body.conversation_id) : 0;

    if (!userMessage) {
      res.status(400).json({ error: 'Escribe una consulta para el asistente.' });
      return;
    }

    if (conversationId) {
      const owned = db
        .prepare('SELECT id FROM ai_conversations WHERE id = ? AND user_id = ?')
        .get(conversationId, req.user!.id);
      if (!owned) {
        res.status(404).json({ error: 'Conversación no encontrada.' });
        return;
      }
    } else {
      const autoTitle = userMessage.slice(0, 62) + (userMessage.length > 62 ? '…' : '');
      const created = db
        .prepare('INSERT INTO ai_conversations (user_id, title) VALUES (?, ?)')
        .run(req.user!.id, autoTitle);
      conversationId = Number(created.lastInsertRowid);
    }

    const priorRows = db
      .prepare(
        `SELECT role, content FROM ai_messages WHERE conversation_id = ? ORDER BY id ASC LIMIT 20`,
      )
      .all(conversationId) as Array<{ role: 'user' | 'assistant'; content: string }>;

    db.prepare(
      `INSERT INTO ai_messages (conversation_id, role, content) VALUES (?, 'user', ?)`,
    ).run(conversationId, userMessage);

    try {
      const result = await runOfficeAssistantChat({
        history: priorRows,
        userMessage,
        includeOfficialSources,
        handlers: {
          searchClientsAndMatters: (query) => {
            const q = String(query || '').trim();
            if (!q) {
              return {
                clients: db
                  .prepare('SELECT id, name, tax_id, email, phone, city FROM clients ORDER BY updated_at DESC LIMIT 8')
                  .all(),
                matters: db
                  .prepare(
                    `SELECT m.id, m.code, m.title, m.jurisdiction, m.status, m.phase, m.court, m.docket_number, m.agreed_fee, c.name as client_name
                     FROM matters m JOIN clients c ON c.id = m.client_id
                     ORDER BY m.updated_at DESC LIMIT 10`,
                  )
                  .all(),
              };
            }
            const like = `%${q}%`;
            return {
              clients: db
                .prepare(
                  `SELECT id, name, tax_id, email, phone, city FROM clients
                   WHERE name LIKE ? OR tax_id LIKE ? OR email LIKE ? OR notes LIKE ?
                   LIMIT 8`,
                )
                .all(like, like, like, like),
              matters: db
                .prepare(
                  `SELECT m.id, m.code, m.title, m.jurisdiction, m.status, m.phase, m.court, m.docket_number, m.agreed_fee, c.name as client_name
                   FROM matters m JOIN clients c ON c.id = m.client_id
                   WHERE m.code LIKE ? OR m.title LIKE ? OR m.court LIKE ? OR m.docket_number LIKE ? OR c.name LIKE ? OR m.description LIKE ?
                   LIMIT 10`,
                )
                .all(like, like, like, like, like, like),
            };
          },
          listUpcomingDeadlines: (daysAhead) => {
            const horizon = Math.min(180, Math.max(1, Math.round(daysAhead || 14)));
            const end = new Date(Date.now() + horizon * 24 * 60 * 60 * 1000)
              .toISOString()
              .slice(0, 10);
            const tasks = db
              .prepare(
                `SELECT t.id, t.title, t.task_type, t.due_date, t.due_time, t.priority, t.status, t.assignee,
                        m.code as matter_code, c.name as client_name
                 FROM tasks t
                 LEFT JOIN matters m ON m.id = t.matter_id
                 LEFT JOIN clients c ON c.id = t.client_id
                 WHERE t.status != 'completada' AND t.due_date <= ?
                 ORDER BY t.due_date ASC LIMIT 20`,
              )
              .all(end);
            return { horizon_days: horizon, through_date: end, tasks };
          },
          getBillingSummary: () => {
            const totals = db
              .prepare(
                `SELECT
                   COUNT(*) as total_invoices,
                   SUM(CASE WHEN status = 'cobrada' THEN total_amount ELSE 0 END) as collected,
                   SUM(CASE WHEN status = 'emitida' THEN total_amount ELSE 0 END) as pending,
                   SUM(CASE WHEN status = 'vencida' THEN total_amount ELSE 0 END) as overdue,
                   SUM(CASE WHEN status = 'borrador' THEN total_amount ELSE 0 END) as draft
                 FROM invoices`,
              )
              .get();
            const pendingList = db
              .prepare(
                `SELECT i.id, i.invoice_number, i.due_date, i.total_amount, i.status, c.name as client_name
                 FROM invoices i JOIN clients c ON c.id = i.client_id
                 WHERE i.status IN ('emitida', 'vencida')
                 ORDER BY i.due_date ASC LIMIT 12`,
              )
              .all();
            return { totals, pending_invoices: pendingList };
          },
          listRecentCommunications: (query) => {
            const q = String(query || '').trim();
            if (!q) {
              return db
                .prepare(
                  `SELECT cm.id, cm.channel, cm.direction, cm.subject, cm.ai_summary, cm.outcome, cm.occurred_at, c.name as client_name, m.code as matter_code
                   FROM communications cm
                   JOIN clients c ON c.id = cm.client_id
                   LEFT JOIN matters m ON m.id = cm.matter_id
                   ORDER BY cm.occurred_at DESC LIMIT 10`,
                )
                .all();
            }
            const like = `%${q}%`;
            return db
              .prepare(
                `SELECT cm.id, cm.channel, cm.direction, cm.subject, cm.body, cm.ai_summary, cm.transcript, cm.outcome, cm.occurred_at, c.name as client_name, m.code as matter_code
                 FROM communications cm
                 JOIN clients c ON c.id = cm.client_id
                 LEFT JOIN matters m ON m.id = cm.matter_id
                 WHERE c.name LIKE ? OR cm.subject LIKE ? OR cm.body LIKE ? OR cm.transcript LIKE ?
                 ORDER BY cm.occurred_at DESC LIMIT 8`,
              )
              .all(like, like, like, like);
          },
        },
      });

      const saved = db
        .prepare(
          `INSERT INTO ai_messages (conversation_id, role, content, references_json, proposed_action_json)
           VALUES (?, 'assistant', ?, ?, ?)`,
        )
        .run(
          conversationId,
          result.reply,
          JSON.stringify(result.references),
          result.proposedAction ? JSON.stringify(result.proposedAction) : null,
        );

      db.prepare(`UPDATE ai_conversations SET updated_at = datetime('now') WHERE id = ?`).run(
        conversationId,
      );

      res.json({
        conversation_id: conversationId,
        assistant_message: {
          id: Number(saved.lastInsertRowid),
          conversation_id: conversationId,
          role: 'assistant',
          content: result.reply,
          references: result.references,
          proposed_action: result.proposedAction,
          created_at: new Date().toISOString(),
        },
      });
    } catch (err: any) {
      const { status, message } = formatAiError(
        err,
        'No se pudo procesar la consulta del asistente.',
      );
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/assistant/confirm-action', requireAuth, (req: RouteAuthRequest, res) => {
    const action = req.body?.action;
    if (!action || action.type !== 'create_task' || !String(action.title || '').trim()) {
      res.status(400).json({ error: 'Acción no válida para confirmar.' });
      return;
    }
    const dueDate = /^\d{4}-\d{2}-\d{2}$/.test(String(action.due_date || ''))
      ? String(action.due_date)
      : new Date().toISOString().slice(0, 10);
    const priority = ['baja', 'media', 'alta', 'urgente'].includes(action.priority)
      ? action.priority
      : 'media';

    const result = db
      .prepare(
        `INSERT INTO tasks (matter_id, client_id, title, task_type, due_date, priority, status, assignee, source, notes)
         VALUES (?, ?, ?, ?, ?, ?, 'pendiente', ?, 'asistente_ia', ?)`,
      )
      .run(
        action.matter_id ? Number(action.matter_id) : null,
        action.client_id ? Number(action.client_id) : null,
        String(action.title).trim().slice(0, 160),
        String(action.task_type || 'Plazo procesal').trim().slice(0, 60),
        dueDate,
        priority,
        req.user!.name,
        String(action.notes || '').trim(),
      );

    const taskId = Number(result.lastInsertRowid);
    logAudit({
      userId: req.user!.id,
      userName: req.user!.name,
      action: 'agenda.creada_por_ia',
      entityType: 'task',
      entityId: taskId,
      summary: `Plazo creado desde el asistente IA: "${String(action.title).trim()}" (${dueDate}).`,
      ipAddress: getClientIp(req),
    });

    if (req.body?.message_id) {
      const msg = db
        .prepare(
          `SELECT m.id, m.proposed_action_json FROM ai_messages m
           JOIN ai_conversations c ON c.id = m.conversation_id
           WHERE m.id = ? AND c.user_id = ?`,
        )
        .get(Number(req.body.message_id), req.user!.id) as
        | { id: number; proposed_action_json: string | null }
        | undefined;
      if (msg?.proposed_action_json) {
        try {
          const parsed = JSON.parse(msg.proposed_action_json);
          parsed.confirmed = true;
          db.prepare('UPDATE ai_messages SET proposed_action_json = ? WHERE id = ?').run(
            JSON.stringify(parsed),
            msg.id,
          );
        } catch {
          // ignore parse failure
        }
      }
    }

    const created = db.prepare('SELECT * FROM tasks WHERE id = ?').get(taskId);
    res.status(201).json({ task: created });
  });

  // ==========================================================
  // 2. BUZÓN LEXNET Y DEHÚ (ZIP / PDF)
  // ==========================================================

  app.get('/api/inbox', requireAuth, (req: RouteAuthRequest, res) => {
    const source = String(req.query.source ?? 'todos');
    const status = String(req.query.status ?? 'todos');

    const conds: string[] = [];
    const params: any[] = [];
    if (['lexnet', 'dehu', 'sede'].includes(source)) {
      conds.push('n.source = ?');
      params.push(source);
    }
    if (['pendiente', 'archivada', 'descartada'].includes(status)) {
      conds.push('n.status = ?');
      params.push(status);
    }
    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
    const rows = db
      .prepare(
        `SELECT n.*,
                d.original_name as document_name,
                m.code as matter_code,
                m.title as matter_title,
                c.name as client_name
         FROM inbox_notifications n
         LEFT JOIN documents d ON d.id = n.document_id
         LEFT JOIN matters m ON m.id = n.matter_id
         LEFT JOIN clients c ON c.id = n.client_id
         ${where}
         ORDER BY n.received_at DESC, n.id DESC`,
      )
      .all(...params)
      .map(parseInboxRow);

    const counts = db
      .prepare(
        `SELECT
           COUNT(*) as total,
           SUM(CASE WHEN status = 'pendiente' THEN 1 ELSE 0 END) as pending,
           SUM(CASE WHEN source = 'lexnet' THEN 1 ELSE 0 END) as lexnet,
           SUM(CASE WHEN source IN ('dehu', 'sede') THEN 1 ELSE 0 END) as admin
         FROM inbox_notifications`,
      )
      .get();

    res.json({ notifications: rows, counts });
  });

  app.post(
    '/api/inbox/upload',
    requireAuth,
    handleUploadSingle(inboxUpload, 'file'),
    (req: RouteAuthRequest, res) => {
      const file = req.file;
      if (!file) {
        res.status(400).json({ error: 'Adjunta un PDF o paquete ZIP de notificación.' });
        return;
      }

      const sourceRaw = String(req.body?.source ?? 'lexnet');
      const source: 'lexnet' | 'dehu' | 'sede' = ['lexnet', 'dehu', 'sede'].includes(sourceRaw)
        ? (sourceRaw as 'lexnet' | 'dehu' | 'sede')
        : 'lexnet';
      const regime: 'procesal' | 'administrativo' =
        req.body?.regime === 'administrativo' || source !== 'lexnet'
          ? 'administrativo'
          : 'procesal';
      const receivedAt = /^\d{4}-\d{2}-\d{2}$/.test(String(req.body?.received_at || ''))
        ? String(req.body.received_at)
        : new Date().toISOString().slice(0, 10);

      const ext = path.extname(file.originalname).toLowerCase();
      const extractedFiles: Array<{ originalName: string; buffer: Buffer }> = [];

      if (ext === '.pdf') {
        extractedFiles.push({
          originalName: path.basename(file.originalname),
          buffer: file.buffer,
        });
      } else if (ext === '.zip') {
        try {
          const zip = new AdmZip(file.buffer);
          const entries = zip.getEntries();
          if (entries.length > 40) {
            res.status(400).json({
              error: 'El paquete ZIP supera el límite de seguridad (máximo 40 entradas).',
            });
            return;
          }
          let totalUncompressed = 0;
          for (const entry of entries) {
            if (entry.isDirectory) continue;
            const entryName = path.basename(entry.entryName);
            if (!entryName || entryName.startsWith('.')) continue;
            if (path.extname(entryName).toLowerCase() !== '.pdf') continue;
            const declaredSize = entry.header.size || 0;
            if (declaredSize > 15 * 1024 * 1024) {
              res.status(400).json({
                error: `El archivo "${entryName}" supera el límite de 15 MB por documento.`,
              });
              return;
            }
            const data = entry.getData();
            totalUncompressed += data.length;
            if (totalUncompressed > 40 * 1024 * 1024) {
              res.status(400).json({
                error: 'El paquete ZIP descomprimido supera el límite total de 40 MB.',
              });
              return;
            }
            extractedFiles.push({ originalName: entryName, buffer: data });
            if (extractedFiles.length >= 20) break;
          }
        } catch {
          res.status(400).json({ error: 'No se pudo leer el paquete ZIP. Comprueba que no esté dañado.' });
          return;
        }
      }

      if (extractedFiles.length === 0) {
        res.status(400).json({
          error: 'No se encontró ningún documento PDF dentro del archivo subido.',
        });
        return;
      }

      const created: any[] = [];
      for (const item of extractedFiles) {
        const storedName = `${crypto.randomUUID()}.pdf`;
        const resolved = sanitizeFilePath(storedName);
        if (!resolved) continue;
        fs.writeFileSync(resolved, item.buffer);

        const match = autoMatchMatterAndClient(item.originalName);
        const docResult = db
          .prepare(
            `INSERT INTO documents (client_id, matter_id, original_name, stored_name, mime_type, size_bytes, category, notes, uploaded_by)
             VALUES (?, ?, ?, ?, 'application/pdf', ?, ?, ?, ?)`,
          )
          .run(
            match.clientId,
            match.matterId,
            item.originalName,
            storedName,
            item.buffer.length,
            source === 'lexnet' ? 'Notificación judicial' : 'Administración / AEAT',
            `Importada desde buzón ${source.toUpperCase()}.`,
            req.user!.name,
          );

        const notifResult = db
          .prepare(
            `INSERT INTO inbox_notifications (
               source, regime, external_ref, sender_org, subject, received_at,
               deadline_unit, document_id, matter_id, client_id, status
             ) VALUES (?, ?, '', ?, ?, ?, 'habiles', ?, ?, ?, 'pendiente')`,
          )
          .run(
            source,
            regime,
            source === 'lexnet' ? 'Órgano judicial (pendiente de análisis)' : 'Administración pública',
            item.originalName.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' '),
            receivedAt,
            Number(docResult.lastInsertRowid),
            match.matterId,
            match.clientId,
          );

        created.push(fetchInboxById(Number(notifResult.lastInsertRowid)));
      }

      logAudit({
        userId: req.user!.id,
        userName: req.user!.name,
        action: 'buzon.importado',
        entityType: 'inbox',
        summary: `Importadas ${created.length} notificación(es) en buzón ${source.toUpperCase()} (${file.originalname}).`,
        ipAddress: getClientIp(req),
      });

      res.status(201).json({ notifications: created });
    },
  );

  app.post('/api/inbox/:id/analyze', requireAuth, async (req: RouteAuthRequest, res) => {
    const id = Number(req.params.id);
    const row = db
      .prepare(
        `SELECT n.*, d.stored_name, d.mime_type, d.original_name
         FROM inbox_notifications n
         LEFT JOIN documents d ON d.id = n.document_id
         WHERE n.id = ?`,
      )
      .get(id) as any;
    if (!row || !row.stored_name) {
      res.status(404).json({ error: 'La notificación no tiene documento PDF vinculado.' });
      return;
    }
    const resolved = sanitizeFilePath(row.stored_name);
    if (!resolved || !fs.existsSync(resolved)) {
      res.status(404).json({ error: 'No se encontró el archivo PDF en el servidor.' });
      return;
    }

    try {
      const analysis = await analyzeInboxNotification({
        filePath: resolved,
        mimeType: row.mime_type || 'application/pdf',
        originalName: row.original_name || 'notificacion.pdf',
      });

      const regime = analysis.regime || row.regime;
      const days = analysis.deadline_days > 0 ? Math.round(analysis.deadline_days) : null;
      const unit = ['habiles', 'naturales', 'meses'].includes(analysis.deadline_unit)
        ? analysis.deadline_unit
        : 'habiles';
      const dueDate = days
        ? computeDeadlineDate(row.received_at, days, unit, regime)
        : row.computed_due_date;

      const matchText = [
        analysis.external_ref,
        analysis.sender_org,
        analysis.subject,
        ...(analysis.key_identifiers || []),
      ].join(' ');
      const match = autoMatchMatterAndClient(matchText);

      db.prepare(
        `UPDATE inbox_notifications
         SET source = ?, regime = ?, external_ref = ?, sender_org = ?, subject = ?,
             deadline_days = ?, deadline_unit = ?, computed_due_date = ?,
             matter_id = COALESCE(matter_id, ?), client_id = COALESCE(client_id, ?),
             extracted_json = ?, notes = ?
         WHERE id = ?`,
      ).run(
        ['lexnet', 'dehu', 'sede'].includes(analysis.source_guess)
          ? analysis.source_guess
          : row.source,
        regime,
        analysis.external_ref || row.external_ref,
        analysis.sender_org || row.sender_org,
        analysis.subject || row.subject,
        days,
        unit,
        dueDate,
        match.matterId,
        match.clientId,
        JSON.stringify(analysis),
        analysis.summary || row.notes,
        id,
      );

      res.json({ notification: fetchInboxById(id) });
    } catch (err: any) {
      const { status, message } = formatAiError(
        err,
        'No se pudo analizar la notificación con IA.',
      );
      res.status(status).json({ error: message });
    }
  });

  app.put('/api/inbox/:id', requireAuth, (req: RouteAuthRequest, res) => {
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM inbox_notifications WHERE id = ?').get(id) as any;
    if (!existing) {
      res.status(404).json({ error: 'Notificación no encontrada.' });
      return;
    }

    const source = ['lexnet', 'dehu', 'sede'].includes(req.body?.source)
      ? req.body.source
      : existing.source;
    const regime = ['procesal', 'administrativo'].includes(req.body?.regime)
      ? req.body.regime
      : existing.regime;
    const receivedAt = /^\d{4}-\d{2}-\d{2}$/.test(String(req.body?.received_at || ''))
      ? String(req.body.received_at)
      : existing.received_at;
    const deadlineDays =
      req.body?.deadline_days === '' || req.body?.deadline_days === null
        ? null
        : req.body?.deadline_days !== undefined
          ? Math.max(0, Number(req.body.deadline_days) || 0) || null
          : existing.deadline_days;
    const deadlineUnit = ['habiles', 'naturales', 'meses'].includes(req.body?.deadline_unit)
      ? req.body.deadline_unit
      : existing.deadline_unit;
    const status = ['pendiente', 'archivada', 'descartada'].includes(req.body?.status)
      ? req.body.status
      : existing.status;

    const computedDue =
      req.body?.recalculate !== false && deadlineDays
        ? computeDeadlineDate(receivedAt, deadlineDays, deadlineUnit, regime)
        : req.body?.computed_due_date ?? existing.computed_due_date;

    const matterId =
      req.body?.matter_id === null || req.body?.matter_id === ''
        ? null
        : req.body?.matter_id !== undefined
          ? Number(req.body.matter_id)
          : existing.matter_id;
    const clientId =
      req.body?.client_id === null || req.body?.client_id === ''
        ? null
        : req.body?.client_id !== undefined
          ? Number(req.body.client_id)
          : existing.client_id;

    db.prepare(
      `UPDATE inbox_notifications
       SET source = ?, regime = ?, external_ref = ?, sender_org = ?, subject = ?,
           received_at = ?, deadline_days = ?, deadline_unit = ?, computed_due_date = ?,
           matter_id = ?, client_id = ?, status = ?, notes = ?
       WHERE id = ?`,
    ).run(
      source,
      regime,
      String(req.body?.external_ref ?? existing.external_ref).trim(),
      String(req.body?.sender_org ?? existing.sender_org).trim(),
      String(req.body?.subject ?? existing.subject).trim(),
      receivedAt,
      deadlineDays,
      deadlineUnit,
      computedDue || null,
      matterId,
      clientId,
      status,
      String(req.body?.notes ?? existing.notes).trim(),
      id,
    );

    res.json({ notification: fetchInboxById(id) });
  });

  app.post('/api/inbox/:id/create-deadline', requireAuth, (req: RouteAuthRequest, res) => {
    const id = Number(req.params.id);
    const notif = db.prepare('SELECT * FROM inbox_notifications WHERE id = ?').get(id) as any;
    if (!notif) {
      res.status(404).json({ error: 'Notificación no encontrada.' });
      return;
    }

    const regime = req.body?.regime === 'administrativo' ? 'administrativo' : notif.regime;
    const days = Number(req.body?.deadline_days ?? notif.deadline_days) || 10;
    const unit = ['habiles', 'naturales', 'meses'].includes(req.body?.deadline_unit ?? notif.deadline_unit)
      ? (req.body?.deadline_unit ?? notif.deadline_unit)
      : 'habiles';
    const receivedAt = /^\d{4}-\d{2}-\d{2}$/.test(String(req.body?.received_at || notif.received_at))
      ? String(req.body?.received_at || notif.received_at)
      : notif.received_at;

    const dueDate =
      /^\d{4}-\d{2}-\d{2}$/.test(String(req.body?.due_date || ''))
        ? String(req.body.due_date)
        : computeDeadlineDate(receivedAt, days, unit, regime);

    const matterId = req.body?.matter_id ? Number(req.body.matter_id) : notif.matter_id;
    let clientId = req.body?.client_id ? Number(req.body.client_id) : notif.client_id;
    if (!clientId && matterId) {
      const m = db.prepare('SELECT client_id FROM matters WHERE id = ?').get(matterId) as
        | { client_id: number }
        | undefined;
      if (m) clientId = m.client_id;
    }

    const title =
      String(req.body?.title || '').trim() ||
      `[${notif.source.toUpperCase()}] ${notif.subject || notif.external_ref || 'Atender notificación'}`.slice(
        0,
        160,
      );

    const taskRes = db
      .prepare(
        `INSERT INTO tasks (matter_id, client_id, title, task_type, due_date, priority, status, assignee, source, notes)
         VALUES (?, ?, ?, ?, ?, ?, 'pendiente', ?, ?, ?)`,
      )
      .run(
        matterId || null,
        clientId || null,
        title,
        regime === 'administrativo' ? 'Plazo administrativo' : 'Plazo procesal',
        dueDate,
        'alta',
        req.user!.name,
        notif.source,
        `${notif.sender_org ? `${notif.sender_org}. ` : ''}Cómputo ${regime === 'administrativo' ? 'administrativo (Ley 39/2015, agosto hábil)' : 'procesal (LEC, agosto inhábil)'}: ${days} ${unit}. ${notif.notes || ''}`.trim(),
      );

    if (notif.document_id && (matterId || clientId)) {
      db.prepare(
        `UPDATE documents SET matter_id = COALESCE(?, matter_id), client_id = COALESCE(?, client_id) WHERE id = ?`,
      ).run(matterId || null, clientId || null, notif.document_id);
    }

    db.prepare(
      `UPDATE inbox_notifications
       SET status = 'archivada', matter_id = COALESCE(?, matter_id), client_id = COALESCE(?, client_id),
           regime = ?, deadline_days = ?, deadline_unit = ?, computed_due_date = ?
       WHERE id = ?`,
    ).run(matterId || null, clientId || null, regime, days, unit, dueDate, id);

    logAudit({
      userId: req.user!.id,
      userName: req.user!.name,
      action: 'buzon.plazo_creado',
      entityType: 'inbox',
      entityId: id,
      summary: `Archivada notificación ${notif.source.toUpperCase()} y creado plazo "${title}" (${dueDate}).`,
      ipAddress: getClientIp(req),
    });

    res.status(201).json({
      task: db.prepare('SELECT * FROM tasks WHERE id = ?').get(Number(taskRes.lastInsertRowid)),
      notification: fetchInboxById(id),
    });
  });

  app.delete('/api/inbox/:id', requireAuth, (req: RouteAuthRequest, res) => {
    const id = Number(req.params.id);
    db.prepare('DELETE FROM inbox_notifications WHERE id = ?').run(id);
    res.json({ ok: true });
  });

  // ==========================================================
  // 3. FISCALIDAD AEAT, GASTOS OCR Y VERI*FACTU
  // ==========================================================

  app.get('/api/fiscal/summary', requireAuth, (req: RouteAuthRequest, res) => {
    if (!hasPerm(req.user, 'fiscal')) {
      res.status(403).json({ error: 'Tu rol no tiene acceso al módulo fiscal y contable.' });
      return;
    }
    const year = Number(req.query.year) || new Date().getFullYear();
    const rawQ = String(req.query.quarter || 'ANUAL').toUpperCase();
    const quarter = (['1T', '2T', '3T', '4T', 'ANUAL'].includes(rawQ)
      ? rawQ
      : 'ANUAL') as '1T' | '2T' | '3T' | '4T' | 'ANUAL';

    const invoices = db
      .prepare(
        `SELECT i.id, i.invoice_number, i.client_id, c.name as client_name, c.tax_id as client_tax_id,
                i.issue_date, i.subtotal_fees, i.vat_amount, i.irpf_amount, i.total_amount, i.status
         FROM invoices i
         JOIN clients c ON c.id = i.client_id`,
      )
      .all() as any[];

    const expenses = db.prepare('SELECT * FROM expenses').all() as any[];

    res.json(computeAeatSummary({ invoices, expenses, year, quarter }));
  });

  app.get('/api/fiscal/export', requireAuth, (req: RouteAuthRequest, res) => {
    if (!hasPerm(req.user, 'fiscal')) {
      res.status(403).json({ error: 'Tu rol no tiene permiso para exportar datos fiscales.' });
      return;
    }
    const year = Number(req.query.year) || new Date().getFullYear();
    const rawQ = String(req.query.quarter || 'ANUAL').toUpperCase();
    const quarter = (['1T', '2T', '3T', '4T', 'ANUAL'].includes(rawQ)
      ? rawQ
      : 'ANUAL') as '1T' | '2T' | '3T' | '4T' | 'ANUAL';
    const format = req.query.format === 'json' ? 'json' : 'csv';

    const invoices = db
      .prepare(
        `SELECT i.id, i.invoice_number, i.client_id, c.name as client_name, c.tax_id as client_tax_id,
                i.issue_date, i.subtotal_fees, i.vat_amount, i.irpf_amount, i.total_amount, i.status
         FROM invoices i JOIN clients c ON c.id = i.client_id`,
      )
      .all() as any[];
    const expenses = db.prepare('SELECT * FROM expenses').all() as any[];
    const summary = computeAeatSummary({ invoices, expenses, year, quarter });

    logAudit({
      userId: req.user!.id,
      userName: req.user!.name,
      action: 'fiscal.exportado',
      entityType: 'fiscal',
      summary: `Exportado borrador fiscal AEAT (${quarter} ${year}, ${format.toUpperCase()}).`,
      ipAddress: getClientIp(req),
    });

    if (format === 'json') {
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="legalhub-aeat-${year}-${quarter}.json"`,
      );
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.send(JSON.stringify(summary, null, 2));
      return;
    }

    const lines = [
      ['Modelo', 'Concepto', 'Importe / Valor', 'Vencimiento'].map(csvSafeCell).join(';'),
      ['303', 'Casilla 01 Base IVA devengado', summary.modelo_303.casilla_01_base_devengada, summary.modelo_303.due_date].map(csvSafeCell).join(';'),
      ['303', 'Casilla 03 Cuota IVA devengado', summary.modelo_303.casilla_03_cuota_devengada, summary.modelo_303.due_date].map(csvSafeCell).join(';'),
      ['303', 'Casilla 28 Base IVA soportado', summary.modelo_303.casilla_28_base_soportada, summary.modelo_303.due_date].map(csvSafeCell).join(';'),
      ['303', 'Casilla 29 Cuota IVA soportado', summary.modelo_303.casilla_29_cuota_soportada, summary.modelo_303.due_date].map(csvSafeCell).join(';'),
      ['303', 'Resultado liquidación IVA', summary.modelo_303.resultado, summary.modelo_303.due_date].map(csvSafeCell).join(';'),
      ['130', 'Ingresos acumulados', summary.modelo_130.ingresos_acumulados, summary.modelo_130.due_date].map(csvSafeCell).join(';'),
      ['130', 'Gastos deducibles acumulados', summary.modelo_130.gastos_deducibles_acumulados, summary.modelo_130.due_date].map(csvSafeCell).join(';'),
      ['130', 'Pago fraccionado IRPF (20%)', summary.modelo_130.pago_20_por_ciento, summary.modelo_130.due_date].map(csvSafeCell).join(';'),
      ['130', 'Retenciones IRPF soportadas', summary.modelo_130.retenciones_soportadas_irpf, summary.modelo_130.due_date].map(csvSafeCell).join(';'),
      ['130', 'Resultado Modelo 130', summary.modelo_130.resultado, summary.modelo_130.due_date].map(csvSafeCell).join(';'),
      ['111', 'Perceptores con retención', summary.modelo_111.perceptores, summary.modelo_111.due_date].map(csvSafeCell).join(';'),
      ['111', 'Base retenciones practicadas', summary.modelo_111.base_retenciones, summary.modelo_111.due_date].map(csvSafeCell).join(';'),
      ['111', 'Cuota retenciones a ingresar', summary.modelo_111.cuota_ingresar, summary.modelo_111.due_date].map(csvSafeCell).join(';'),
      ['390', 'Resultado anual IVA', summary.modelo_390.resultado_anual, `${year + 1}-01-30`].map(csvSafeCell).join(';'),
    ];
    for (const r of summary.modelo_347) {
      lines.push(['347', `${r.direction.toUpperCase()} · ${r.entity} (${r.tax_id})`, r.annual_total, `${year + 1}-02-28`].map(csvSafeCell).join(';'));
    }

    res.setHeader(
      'Content-Disposition',
      `attachment; filename="legalhub-aeat-${year}-${quarter}.csv"`,
    );
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.send(`\uFEFF${lines.join('\n')}`);
  });

  app.get('/api/fiscal/chain', requireAuth, (req: RouteAuthRequest, res) => {
    if (!hasPerm(req.user, 'fiscal')) {
      res.status(403).json({ error: 'Tu rol no tiene acceso al registro Veri*factu.' });
      return;
    }
    res.json(verifyVerifactuChain());
  });

  app.post('/api/fiscal/chain/rebuild', requireAuth, (req: RouteAuthRequest, res) => {
    if (!hasPerm(req.user, 'fiscal')) {
      res.status(403).json({ error: 'Tu rol no tiene permiso para recalcular la cadena.' });
      return;
    }
    recomputeAndChainInvoiceHashes();
    logAudit({
      userId: req.user!.id,
      userName: req.user!.name,
      action: 'fiscal.cadena_verificada',
      entityType: 'fiscal',
      summary: 'Se comprobó y sincronizó la cadena SHA-256 de facturas emitidas.',
      ipAddress: getClientIp(req),
    });
    res.json(verifyVerifactuChain());
  });

  app.get('/api/invoices/:id/qr', requireAuth, async (req: RouteAuthRequest, res) => {
    const id = Number(req.params.id);
    const inv = db
      .prepare('SELECT id, invoice_number, qr_payload, integrity_hash, chain_index, issued_at_iso FROM invoices WHERE id = ?')
      .get(id) as any;
    if (!inv) {
      res.status(404).json({ error: 'Factura no encontrada.' });
      return;
    }
    if (!inv.qr_payload) {
      res.status(404).json({ error: 'Las facturas en borrador no tienen QR Veri*factu asignado.' });
      return;
    }
    const dataUrl = await QRCode.toDataURL(inv.qr_payload, {
      margin: 1,
      width: 192,
      color: { dark: '#13233A', light: '#FFFFFF' },
    });
    res.json({
      qr_data_url: dataUrl,
      qr_payload: inv.qr_payload,
      integrity_hash: inv.integrity_hash,
      chain_index: inv.chain_index,
      issued_at_iso: inv.issued_at_iso,
    });
  });

  app.get('/api/expenses', requireAuth, (req: RouteAuthRequest, res) => {
    if (!hasPerm(req.user, 'expenses')) {
      res.status(403).json({ error: 'Tu rol no tiene acceso a gastos.' });
      return;
    }
    const rows = db
      .prepare(
        `SELECT e.*, d.original_name as document_name
         FROM expenses e
         LEFT JOIN documents d ON d.id = e.document_id
         ORDER BY e.issue_date DESC, e.id DESC`,
      )
      .all();
    res.json({ expenses: rows });
  });

  app.post('/api/expenses', requireAuth, (req: RouteAuthRequest, res) => {
    if (!hasPerm(req.user, 'expenses')) {
      res.status(403).json({ error: 'Tu rol no tiene permiso para registrar gastos.' });
      return;
    }
    const vendorName = String(req.body?.vendor_name ?? '').trim();
    if (!vendorName) {
      res.status(400).json({ error: 'Indica el nombre del proveedor o emisor.' });
      return;
    }
    const base = Math.max(0, Number(req.body?.base_amount) || 0);
    const vatRate = Math.min(30, Math.max(0, Number(req.body?.vat_rate ?? 21) || 0));
    const irpfRate = Math.min(30, Math.max(0, Number(req.body?.irpf_rate ?? 0) || 0));
    const vatAmount = +(base * (vatRate / 100)).toFixed(2);
    const irpfAmount = +(base * (irpfRate / 100)).toFixed(2);
    const totalAmount = +(base + vatAmount - irpfAmount).toFixed(2);

    const result = db
      .prepare(
        `INSERT INTO expenses (
           vendor_name, vendor_tax_id, invoice_number, issue_date, category,
           base_amount, vat_rate, vat_amount, irpf_rate, irpf_amount, total_amount,
           deductible, document_id, notes
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        vendorName,
        String(req.body?.vendor_tax_id ?? '').trim().toUpperCase(),
        String(req.body?.invoice_number ?? '').trim(),
        /^\d{4}-\d{2}-\d{2}$/.test(String(req.body?.issue_date || ''))
          ? String(req.body.issue_date)
          : new Date().toISOString().slice(0, 10),
        String(req.body?.category ?? 'Otros').trim(),
        base,
        vatRate,
        vatAmount,
        irpfRate,
        irpfAmount,
        totalAmount,
        req.body?.deductible === false || req.body?.deductible === 0 ? 0 : 1,
        req.body?.document_id ? Number(req.body.document_id) : null,
        String(req.body?.notes ?? '').trim(),
      );

    const created = db
      .prepare('SELECT * FROM expenses WHERE id = ?')
      .get(Number(result.lastInsertRowid));
    logAudit({
      userId: req.user!.id,
      userName: req.user!.name,
      action: 'gasto.registrado',
      entityType: 'expense',
      entityId: Number(result.lastInsertRowid),
      summary: `Gasto registrado: ${vendorName} (${totalAmount.toFixed(2)} €).`,
      ipAddress: getClientIp(req),
    });
    res.status(201).json({ expense: created });
  });

  app.post(
    '/api/expenses/extract',
    requireAuth,
    handleUploadSingle(expenseUpload, 'file'),
    async (req: RouteAuthRequest, res) => {
      if (!hasPerm(req.user, 'expenses')) {
        res.status(403).json({ error: 'Tu rol no tiene permiso para extraer gastos.' });
        return;
      }
      const file = req.file;
      if (!file) {
        res.status(400).json({ error: 'Adjunta una factura recibida (PDF o imagen).' });
        return;
      }
      const ext = path.extname(file.originalname).toLowerCase() || '.pdf';
      const storedName = `exp-${crypto.randomUUID()}${ext}`;
      const resolved = sanitizeFilePath(storedName);
      if (!resolved) {
        res.status(400).json({ error: 'Nombre de archivo no válido.' });
        return;
      }
      fs.writeFileSync(resolved, file.buffer);

      try {
        const extracted = await extractExpenseFromFile({
          filePath: resolved,
          mimeType: file.mimetype || 'application/pdf',
          originalName: file.originalname,
        });
        const docRes = db
          .prepare(
            `INSERT INTO documents (client_id, matter_id, original_name, stored_name, mime_type, size_bytes, category, notes, uploaded_by)
             VALUES (NULL, NULL, ?, ?, ?, ?, 'Justificante de gasto', ?, ?)`,
          )
          .run(
            path.basename(file.originalname),
            storedName,
            file.mimetype || 'application/pdf',
            file.buffer.length,
            `Factura recibida procesada por IA: ${extracted.vendor_name || ''}`.trim(),
            req.user!.name,
          );
        res.json({
          extracted,
          document_id: Number(docRes.lastInsertRowid),
          document_name: path.basename(file.originalname),
        });
      } catch (err: any) {
        if (fs.existsSync(resolved)) fs.unlinkSync(resolved);
        const { status, message } = formatAiError(
          err,
          'No se pudieron leer los datos fiscales de la factura.',
        );
        res.status(status).json({ error: message });
      }
    },
  );

  app.delete('/api/expenses/:id', requireAuth, (req: RouteAuthRequest, res) => {
    if (!hasPerm(req.user, 'fiscal')) {
      res.status(403).json({ error: 'Solo socio o administración pueden eliminar gastos.' });
      return;
    }
    const id = Number(req.params.id);
    db.prepare('DELETE FROM expenses WHERE id = ?').run(id);
    logAudit({
      userId: req.user!.id,
      userName: req.user!.name,
      action: 'gasto.eliminado',
      entityType: 'expense',
      entityId: id,
      summary: `Se eliminó el gasto #${id}.`,
      ipAddress: getClientIp(req),
    });
    res.json({ ok: true });
  });

  // ==========================================================
  // 4. EQUIPO, ROLES (RBAC) Y AUDITORÍA
  // ==========================================================

  app.get('/api/team/users', requireAuth, (req: RouteAuthRequest, res) => {
    if (!hasPerm(req.user, 'audit')) {
      res.status(403).json({ error: 'Tu rol no tiene acceso a la gestión de equipo.' });
      return;
    }
    const users = db
      .prepare(
        `SELECT id, name, email, role, role_key, bar_number, is_active, last_login_at, created_at
         FROM users
         ORDER BY id ASC`,
      )
      .all();
    res.json({ users });
  });

  app.post('/api/team/users', requireAuth, (req: RouteAuthRequest, res) => {
    if (!hasPerm(req.user, 'team')) {
      res.status(403).json({ error: 'Solo un socio puede dar de alta nuevos usuarios.' });
      return;
    }
    const name = String(req.body?.name ?? '').trim();
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    const password = String(req.body?.password ?? '');
    const roleKeyRaw = String(req.body?.role_key ?? 'abogado');
    const roleKey: RoleKey = ['socio', 'abogado', 'administracion', 'pasante'].includes(roleKeyRaw)
      ? (roleKeyRaw as RoleKey)
      : 'abogado';
    const barNumber = String(req.body?.bar_number ?? '').trim();

    if (name.length < 2 || !email.includes('@') || password.length < 8) {
      res.status(400).json({
        error: 'Introduce nombre, correo válido y una contraseña inicial de al menos 8 caracteres.',
      });
      return;
    }
    if (db.prepare('SELECT id FROM users WHERE email = ?').get(email)) {
      res.status(409).json({ error: 'Ya existe un miembro del equipo con ese correo.' });
      return;
    }

    const result = db
      .prepare(
        `INSERT INTO users (name, email, password_hash, role, role_key, bar_number, is_active)
         VALUES (?, ?, ?, ?, ?, ?, 1)`,
      )
      .run(name, email, hashPassword(password), ROLE_LABELS[roleKey], roleKey, barNumber);
    const id = Number(result.lastInsertRowid);

    logAudit({
      userId: req.user!.id,
      userName: req.user!.name,
      action: 'equipo.usuario_creado',
      entityType: 'user',
      entityId: id,
      summary: `Alta de ${name} (${email}) con rol ${ROLE_LABELS[roleKey]}.`,
      ipAddress: getClientIp(req),
    });

    const user = db
      .prepare(
        `SELECT id, name, email, role, role_key, bar_number, is_active, last_login_at, created_at
         FROM users WHERE id = ?`,
      )
      .get(id);
    res.status(201).json({ user });
  });

  app.put('/api/team/users/:id', requireAuth, (req: RouteAuthRequest, res) => {
    if (!hasPerm(req.user, 'team')) {
      res.status(403).json({ error: 'Solo un socio puede modificar roles o estados.' });
      return;
    }
    const id = Number(req.params.id);
    const existing = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as any;
    if (!existing) {
      res.status(404).json({ error: 'Usuario no encontrado.' });
      return;
    }

    const roleKeyRaw = String(req.body?.role_key ?? existing.role_key);
    const roleKey: RoleKey = ['socio', 'abogado', 'administracion', 'pasante'].includes(roleKeyRaw)
      ? (roleKeyRaw as RoleKey)
      : existing.role_key;
    const isActive =
      req.body?.is_active !== undefined ? (req.body.is_active ? 1 : 0) : existing.is_active;

    if (id === req.user!.id && !isActive) {
      res.status(400).json({ error: 'No puedes desactivar tu propia cuenta mientras tienes la sesión abierta.' });
      return;
    }

    const roleChanged = roleKey !== existing.role_key;
    const statusChanged = isActive !== existing.is_active;

    db.prepare(
      `UPDATE users SET role = ?, role_key = ?, bar_number = ?, is_active = ? WHERE id = ?`,
    ).run(
      ROLE_LABELS[roleKey],
      roleKey,
      String(req.body?.bar_number ?? existing.bar_number).trim(),
      isActive,
      id,
    );

    // Revoke active sessions whenever privileges change or account is deactivated
    if (roleChanged || !isActive) {
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
    }

    if (roleChanged || statusChanged) {
      logAudit({
        userId: req.user!.id,
        userName: req.user!.name,
        action: roleChanged ? 'equipo.rol_modificado' : 'equipo.estado_modificado',
        entityType: 'user',
        entityId: id,
        summary: `Usuario ${existing.name}: rol=${ROLE_LABELS[roleKey]}, activo=${isActive ? 'sí' : 'no'}.`,
        ipAddress: getClientIp(req),
      });
    }

    const updated = db
      .prepare(
        `SELECT id, name, email, role, role_key, bar_number, is_active, last_login_at, created_at
         FROM users WHERE id = ?`,
      )
      .get(id);
    res.json({ user: updated });
  });

  app.get('/api/audit', requireAuth, (req: RouteAuthRequest, res) => {
    if (!hasPerm(req.user, 'audit')) {
      res.status(403).json({ error: 'Tu rol no tiene acceso al registro de auditoría.' });
      return;
    }
    const entityType = String(req.query.entity_type ?? '');
    const q = String(req.query.q ?? '').trim();
    const conds: string[] = [];
    const params: any[] = [];
    if (entityType && entityType !== 'todos') {
      conds.push('entity_type = ?');
      params.push(entityType);
    }
    if (q) {
      conds.push('(summary LIKE ? OR user_name LIKE ? OR action LIKE ?)');
      const like = `%${q}%`;
      params.push(like, like, like);
    }
    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
    const logs = db
      .prepare(`SELECT * FROM audit_logs ${where} ORDER BY id DESC LIMIT 200`)
      .all(...params);
    res.json({ logs });
  });

  // ==========================================================
  // 5. IMPORTACIÓN MASIVA CSV / EXCEL
  // ==========================================================

  app.post(
    '/api/import/preview',
    requireAuth,
    handleUploadSingle(importUpload, 'file'),
    (req: RouteAuthRequest, res) => {
      if (!hasPerm(req.user, 'import')) {
        res.status(403).json({ error: 'Tu rol no tiene permiso para importar datos.' });
        return;
      }
      const file = req.file;
      if (!file) {
        res.status(400).json({ error: 'Sube un archivo CSV o Excel (.xlsx).' });
        return;
      }
      try {
        const workbook = XLSX.read(file.buffer, { type: 'buffer', codepage: 65001 });
        const sheetName = workbook.SheetNames[0];
        if (!sheetName) {
          res.status(400).json({ error: 'El archivo no contiene ninguna hoja con datos.' });
          return;
        }
        const sheet = workbook.Sheets[sheetName];
        const rows = XLSX.utils.sheet_to_json<Record<string, any>>(sheet, { defval: '' });
        if (rows.length === 0) {
          res.status(400).json({ error: 'La hoja seleccionada no contiene filas de datos.' });
          return;
        }
        const columns = Object.keys(rows[0]).filter(Boolean);
        res.json({
          filename: file.originalname,
          sheet_name: sheetName,
          total_rows: rows.length,
          columns,
          rows: rows.slice(0, 500),
        });
      } catch {
        res.status(400).json({
          error: 'No se pudo leer el archivo. Comprueba que sea un CSV o Excel válido.',
        });
      }
    },
  );

  app.post('/api/import/commit', requireAuth, (req: RouteAuthRequest, res) => {
    if (!hasPerm(req.user, 'import')) {
      res.status(403).json({ error: 'Tu rol no tiene permiso para importar datos.' });
      return;
    }
    const entity = req.body?.entity === 'matters' ? 'matters' : 'clients';
    const rows = Array.isArray(req.body?.rows) ? req.body.rows.slice(0, 500) : [];
    const mapping = (req.body?.mapping || {}) as Record<string, string>;

    if (rows.length === 0) {
      res.status(400).json({ error: 'No hay filas para importar.' });
      return;
    }

    const pick = (row: Record<string, any>, field: string) => {
      const col = mapping[field];
      return col ? String(row[col] ?? '').trim() : '';
    };

    const existingClients = db
      .prepare('SELECT id, name, tax_id FROM clients')
      .all() as Array<{ id: number; name: string; tax_id: string }>;
    const clientByTax = new Map(
      existingClients.filter((c) => c.tax_id).map((c) => [c.tax_id.toUpperCase(), c]),
    );
    const clientByName = new Map(existingClients.map((c) => [c.name.toLowerCase(), c]));

    const warnings: string[] = [];
    let inserted = 0;
    let skipped = 0;

    const tx = db.transaction(() => {
      if (entity === 'clients') {
        const stmt = db.prepare(
          `INSERT INTO clients (type, name, tax_id, email, phone, address, city, province, notes)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        );
        for (const r of rows) {
          const name = pick(r, 'name');
          if (!name) {
            skipped += 1;
            continue;
          }
          const taxId = pick(r, 'tax_id').toUpperCase();
          if (taxId && clientByTax.has(taxId)) {
            skipped += 1;
            warnings.push(`Omitido cliente duplicado por NIF/CIF: ${name} (${taxId}).`);
            continue;
          }
          if (clientByName.has(name.toLowerCase())) {
            skipped += 1;
            warnings.push(`Omitido cliente duplicado por nombre: ${name}.`);
            continue;
          }
          if (taxId) {
            const check = validateSpanishTaxId(taxId);
            if (!check.valid) {
              warnings.push(`Aviso NIF/CIF no válido en "${name}": ${taxId} (importado igualmente).`);
            }
          }
          const typeRaw = pick(r, 'type').toLowerCase();
          const type = typeRaw.includes('jur') || typeRaw.includes('emp') || typeRaw.includes('sl') ? 'juridica' : 'fisica';
          const info = stmt.run(
            type,
            name,
            taxId,
            pick(r, 'email'),
            pick(r, 'phone'),
            pick(r, 'address'),
            pick(r, 'city'),
            pick(r, 'province') || 'Sevilla',
            pick(r, 'notes'),
          );
          const newClient = { id: Number(info.lastInsertRowid), name, tax_id: taxId };
          if (taxId) clientByTax.set(taxId, newClient);
          clientByName.set(name.toLowerCase(), newClient);
          inserted += 1;
        }
      } else {
        const stmt = db.prepare(
          `INSERT INTO matters (code, client_id, title, jurisdiction, court, docket_number, opposing_party, status, responsible_lawyer, agreed_fee, opened_at, description)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        );
        const year = new Date().getFullYear();
        let seq =
          ((db.prepare('SELECT COUNT(*) as c FROM matters').get() as { c: number }).c || 0) + 1;

        for (const r of rows) {
          const title = pick(r, 'title');
          if (!title) {
            skipped += 1;
            continue;
          }
          const clientKey = pick(r, 'client_name');
          const clientTax = pick(r, 'client_tax_id').toUpperCase();
          let matched = (clientTax && clientByTax.get(clientTax)) || clientByName.get(clientKey.toLowerCase());
          if (!matched) {
            if (!clientKey) {
              skipped += 1;
              warnings.push(`Expediente "${title}" omitido: sin cliente asignado.`);
              continue;
            }
            const cInfo = db
              .prepare(
                `INSERT INTO clients (type, name, tax_id, province) VALUES ('fisica', ?, ?, 'Sevilla')`,
              )
              .run(clientKey, clientTax);
            matched = { id: Number(cInfo.lastInsertRowid), name: clientKey, tax_id: clientTax };
            clientByName.set(clientKey.toLowerCase(), matched);
            if (clientTax) clientByTax.set(clientTax, matched);
          }

          const opposing = pick(r, 'opposing_party');
          if (opposing && clientByName.has(opposing.toLowerCase())) {
            warnings.push(
              `Posible conflicto de interés en "${title}": la parte contraria "${opposing}" coincide con un cliente existente.`,
            );
          }

          const rawCode = pick(r, 'code');
          const code = rawCode || `IMP-${year}-${String(seq++).padStart(3, '0')}`;
          const existsCode = db.prepare('SELECT id FROM matters WHERE code = ?').get(code);
          if (existsCode) {
            skipped += 1;
            warnings.push(`Omitido expediente duplicado por código: ${code}.`);
            continue;
          }

          stmt.run(
            code,
            matched.id,
            title,
            pick(r, 'jurisdiction') || 'Civil',
            pick(r, 'court'),
            pick(r, 'docket_number'),
            opposing,
            pick(r, 'status') || 'Abierto',
            pick(r, 'responsible_lawyer') || req.user!.name,
            Math.max(0, Number(pick(r, 'agreed_fee').replace(',', '.')) || 0),
            /^\d{4}-\d{2}-\d{2}$/.test(pick(r, 'opened_at'))
              ? pick(r, 'opened_at')
              : new Date().toISOString().slice(0, 10),
            pick(r, 'description'),
          );
          inserted += 1;
        }
      }
    });

    tx();

    logAudit({
      userId: req.user!.id,
      userName: req.user!.name,
      action: entity === 'clients' ? 'importacion.clientes' : 'importacion.expedientes',
      entityType: entity,
      summary: `Importación masiva completada: ${inserted} alta(s), ${skipped} omitido(s).`,
      ipAddress: getClientIp(req),
    });

    res.json({ inserted, skipped, warnings: warnings.slice(0, 25) });
  });

  // ==========================================================
  // 6. PORTAL DEL CLIENTE CON ACCESO SEGURO
  // ==========================================================

  app.get('/api/clients/:id/portal', requireAuth, (req: RouteAuthRequest, res) => {
    if (!hasPerm(req.user, 'portal_manage')) {
      res.status(403).json({ error: 'Tu rol no tiene acceso a la configuración del portal.' });
      return;
    }
    const clientId = Number(req.params.id);
    const link = db
      .prepare(
        `SELECT id, client_id, token_prefix, expires_at, is_active, last_accessed_at, created_at
         FROM client_portal_links WHERE client_id = ?`,
      )
      .get(clientId);
    const documents = db
      .prepare(
        `SELECT id, original_name, category, size_bytes, shared_with_client, created_at
         FROM documents WHERE client_id = ? ORDER BY created_at DESC`,
      )
      .all(clientId);
    res.json({ link: link || null, documents });
  });

  app.post('/api/clients/:id/portal', requireAuth, (req: RouteAuthRequest, res) => {
    if (!hasPerm(req.user, 'portal_manage')) {
      res.status(403).json({ error: 'Tu rol no tiene permiso para generar enlaces de portal.' });
      return;
    }
    const clientId = Number(req.params.id);
    const client = db.prepare('SELECT id, name FROM clients WHERE id = ?').get(clientId) as
      | { id: number; name: string }
      | undefined;
    if (!client) {
      res.status(404).json({ error: 'Cliente no encontrado.' });
      return;
    }

    const daysValid = Math.min(365, Math.max(1, Number(req.body?.days_valid) || 30));
    const expiresAt = new Date(Date.now() + daysValid * 24 * 60 * 60 * 1000).toISOString();
    const rawToken = crypto.randomBytes(32).toString('base64url');
    const tokenHash = hashPortalToken(rawToken);
    const tokenPrefix = rawToken.slice(0, 6);

    db.prepare(
      `INSERT INTO client_portal_links (client_id, token_hash, token_prefix, expires_at, is_active, created_by_user_id)
       VALUES (?, ?, ?, ?, 1, ?)
       ON CONFLICT(client_id) DO UPDATE SET
         token_hash = excluded.token_hash,
         token_prefix = excluded.token_prefix,
         expires_at = excluded.expires_at,
         is_active = 1,
         created_by_user_id = excluded.created_by_user_id,
         created_at = datetime('now')`,
    ).run(clientId, tokenHash, tokenPrefix, expiresAt, req.user!.id);

    logAudit({
      userId: req.user!.id,
      userName: req.user!.name,
      action: 'portal.enlace_generado',
      entityType: 'client',
      entityId: clientId,
      summary: `Generado nuevo enlace seguro del portal para ${client.name} (caduca en ${daysValid} días).`,
      ipAddress: getClientIp(req),
    });

    const link = db
      .prepare(
        `SELECT id, client_id, token_prefix, expires_at, is_active, last_accessed_at, created_at
         FROM client_portal_links WHERE client_id = ?`,
      )
      .get(clientId);

    res.status(201).json({ link, raw_token: rawToken });
  });

  app.delete('/api/clients/:id/portal', requireAuth, (req: RouteAuthRequest, res) => {
    if (!hasPerm(req.user, 'portal_manage')) {
      res.status(403).json({ error: 'Tu rol no tiene permiso para revocar enlaces.' });
      return;
    }
    const clientId = Number(req.params.id);
    db.prepare('UPDATE client_portal_links SET is_active = 0 WHERE client_id = ?').run(clientId);
    logAudit({
      userId: req.user!.id,
      userName: req.user!.name,
      action: 'portal.enlace_revocado',
      entityType: 'client',
      entityId: clientId,
      summary: `Revocado el enlace de portal del cliente #${clientId}.`,
      ipAddress: getClientIp(req),
    });
    res.json({ ok: true });
  });

  app.put('/api/documents/:id/share', requireAuth, (req: RouteAuthRequest, res) => {
    if (!hasPerm(req.user, 'portal_manage')) {
      res.status(403).json({ error: 'Tu rol no tiene permiso para compartir documentos.' });
      return;
    }
    const id = Number(req.params.id);
    const shared = req.body?.shared_with_client ? 1 : 0;
    db.prepare('UPDATE documents SET shared_with_client = ? WHERE id = ?').run(shared, id);
    const doc = db.prepare('SELECT * FROM documents WHERE id = ?').get(id);
    if (!doc) {
      res.status(404).json({ error: 'Documento no encontrado.' });
      return;
    }
    res.json({ document: parseDocRow(doc) });
  });

  // Public token-gated client portal endpoints (strictly scoped to one client)
  function validatePortalToken(rawToken: string) {
    if (!rawToken || rawToken.length < 20) return null;
    const hash = hashPortalToken(rawToken);
    const row = db
      .prepare(
        `SELECT l.id as link_id, l.client_id, l.expires_at, l.is_active,
                c.name, c.tax_id, c.email
         FROM client_portal_links l
         JOIN clients c ON c.id = l.client_id
         WHERE l.token_hash = ? AND l.is_active = 1`,
      )
      .get(hash) as
      | {
          link_id: number;
          client_id: number;
          expires_at: string | null;
          is_active: number;
          name: string;
          tax_id: string;
          email: string;
        }
      | undefined;

    if (!row) return null;
    if (row.expires_at && new Date(row.expires_at).getTime() < Date.now()) return null;
    db.prepare(`UPDATE client_portal_links SET last_accessed_at = datetime('now') WHERE id = ?`).run(
      row.link_id,
    );
    return row;
  }

  app.get('/api/portal/:token', (req, res) => {
    const portal = validatePortalToken(String(req.params.token || ''));
    if (!portal) {
      res.status(404).json({
        error: 'Este enlace del portal no es válido, ha sido revocado o ha caducado.',
      });
      return;
    }

    const matters = db
      .prepare(
        `SELECT id, code, title, jurisdiction, status, phase, court, opened_at, updated_at
         FROM matters WHERE client_id = ? ORDER BY updated_at DESC`,
      )
      .all(portal.client_id);

    const documents = db
      .prepare(
        `SELECT id, original_name, mime_type, size_bytes, category, created_at
         FROM documents WHERE client_id = ? AND shared_with_client = 1
         ORDER BY created_at DESC`,
      )
      .all(portal.client_id);

    const invoices = db
      .prepare(
        `SELECT id, invoice_number, issue_date, due_date, concept, lines_json,
                subtotal_fees, subtotal_expenses, vat_rate, vat_amount,
                irpf_rate, irpf_amount, advance_payment, total_amount, status,
                integrity_hash, chain_index
         FROM invoices WHERE client_id = ? AND status != 'borrador'
         ORDER BY issue_date DESC`,
      )
      .all(portal.client_id)
      .map(parseInvoiceRow);

    const messages = db
      .prepare(
        `SELECT id, direction, subject, body, occurred_at
         FROM communications
         WHERE client_id = ? AND outcome = 'Portal cliente'
         ORDER BY occurred_at DESC LIMIT 30`,
      )
      .all(portal.client_id);

    res.json({
      client: {
        name: portal.name,
        tax_id: portal.tax_id,
        email: portal.email,
      },
      expires_at: portal.expires_at,
      matters,
      documents,
      invoices,
      messages,
    });
  });

  app.get('/api/portal/:token/documents/:docId/file', (req, res) => {
    const portal = validatePortalToken(String(req.params.token || ''));
    if (!portal) {
      res.status(404).json({ error: 'Enlace del portal inválido o caducado.' });
      return;
    }
    const docId = Number(req.params.docId);
    const doc = db
      .prepare(
        `SELECT original_name, stored_name, mime_type
         FROM documents
         WHERE id = ? AND client_id = ? AND shared_with_client = 1`,
      )
      .get(docId, portal.client_id) as
      | { original_name: string; stored_name: string; mime_type: string }
      | undefined;

    if (!doc) {
      res.status(404).json({ error: 'Documento no disponible en el portal.' });
      return;
    }
    const resolved = sanitizeFilePath(doc.stored_name);
    if (!resolved || !fs.existsSync(resolved)) {
      res.status(404).json({ error: 'Archivo no encontrado.' });
      return;
    }
    res.setHeader('Content-Type', doc.mime_type || 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `inline; filename="${encodeURIComponent(doc.original_name)}"`,
    );
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.sendFile(resolved);
  });

  app.post('/api/portal/:token/messages', (req, res) => {
    const portal = validatePortalToken(String(req.params.token || ''));
    if (!portal) {
      res.status(404).json({ error: 'Enlace del portal inválido o caducado.' });
      return;
    }
    const subject = String(req.body?.subject ?? '').trim().slice(0, 140) || 'Mensaje desde el portal';
    const body = String(req.body?.body ?? '').trim().slice(0, 4000);
    if (body.length < 3) {
      res.status(400).json({ error: 'Escribe un mensaje antes de enviar.' });
      return;
    }
    const occurredAt = new Date().toISOString().slice(0, 19).replace('T', ' ');
    const result = db
      .prepare(
        `INSERT INTO communications (
           client_id, channel, direction, subject, body, phone_or_email,
           duration_seconds, outcome, author, occurred_at
         ) VALUES (?, 'email', 'inbound', ?, ?, ?, 0, 'Portal cliente', ?, ?)`,
      )
      .run(portal.client_id, subject, body, portal.email || '', portal.name, occurredAt);

    logAudit({
      userName: portal.name,
      action: 'portal.mensaje_recibido',
      entityType: 'client',
      entityId: portal.client_id,
      summary: `Nuevo mensaje del cliente desde el portal: "${subject}".`,
      ipAddress: getClientIp(req),
    });

    res.status(201).json({
      message: {
        id: Number(result.lastInsertRowid),
        direction: 'inbound',
        subject,
        body,
        occurred_at: occurredAt,
      },
    });
  });
}
