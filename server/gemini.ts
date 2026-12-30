import { GoogleGenAI } from '@google/genai';
import fs from 'fs';
import type { DocumentAnalysis } from '../src/types';

function getApiKey(): string {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    const err = new Error(
      'No hay clave GEMINI_API_KEY configurada en el servidor. Configúrala en Settings > Secrets para activar las funciones de IA.',
    ) as Error & { statusCode?: number };
    err.statusCode = 503;
    throw err;
  }
  return apiKey;
}

function getGeminiClient() {
  return new GoogleGenAI({
    apiKey: getApiKey(),
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

// Dedicated v1beta client for gemini-3.5-transcribe (audio transcription requires v1beta)
const audioAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY || '',
  apiVersion: 'v1beta',
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

function normalizeAudioMime(mimeType: string, fileName = ''): string {
  const base = mimeType.toLowerCase().split(';')[0].trim();
  if (base === 'video/webm') return 'audio/webm';
  if (base === 'video/mp4') return 'audio/mp4';
  if (base === 'audio/x-wav') return 'audio/wav';
  if (base === 'audio/x-m4a' || base === 'audio/m4a') return 'audio/mp4';
  if (base === 'audio/mpeg') return 'audio/mp3';
  if (base.startsWith('audio/')) return base;
  const lowerName = fileName.toLowerCase();
  if (lowerName.endsWith('.wav')) return 'audio/wav';
  if (lowerName.endsWith('.mp3')) return 'audio/mp3';
  if (lowerName.endsWith('.ogg')) return 'audio/ogg';
  if (lowerName.endsWith('.m4a') || lowerName.endsWith('.mp4')) return 'audio/mp4';
  return 'audio/webm';
}

export async function transcribeCallAudio(params: {
  filePath: string;
  mimeType: string;
  originalName?: string;
}): Promise<string> {
  getApiKey();
  const base64 = fs.readFileSync(params.filePath).toString('base64');
  const mime = normalizeAudioMime(params.mimeType, params.originalName);

  const interaction = await audioAi.interactions.create({
    model: 'gemini-3.5-transcribe',
    input: [
      {
        type: 'audio',
        data: base64,
        mime_type: mime,
      },
      {
        type: 'text',
        text: 'Transcribe esta grabación de llamada jurídica en español de forma literal, con puntuación clara y saltos de línea entre intervenciones si hay varios hablantes.',
      },
    ],
    store: false,
  });

  const text = interaction.output_text?.trim();
  if (!text) {
    throw new Error('No se detectó voz legible en la grabación de audio.');
  }
  return text;
}

export async function summarizeCallTranscript(params: {
  transcript: string;
  clientName?: string;
  matterContext?: string;
}): Promise<string> {
  const ai = getGeminiClient();
  const contextLine = [
    params.clientName ? `Cliente: ${params.clientName}` : '',
    params.matterContext ? `Expediente: ${params.matterContext}` : '',
  ]
    .filter(Boolean)
    .join(' · ');

  const interaction = await ai.interactions.create({
    model: 'gemini-helium',
    system_instruction:
      'Eres asistente jurídico en un despacho de abogados en España. Resume la transcripción de la llamada en 2 o 3 frases claras y accionables en español, destacando acuerdos, documentación pendiente y próximos pasos o fechas si se mencionan.',
    input: `${contextLine ? `${contextLine}\n\n` : ''}Transcripción de la llamada:\n${params.transcript.slice(0, 40000)}`,
    generation_config: {
      thinking_level: 'low',
    },
    store: false,
  });

  return interaction.output_text?.trim() || '';
}

const ANALYSIS_SCHEMA = {
  type: 'object',
  properties: {
    summary: {
      type: 'string',
      description: 'Resumen ejecutivo claro y conciso (3-5 frases) en español para un abogado.',
    },
    document_type: {
      type: 'string',
      description: 'Tipo jurídico de documento (ej. Cédula de emplazamiento, Carta de despido, Contrato de licencia, Informe pericial, etc.).',
    },
    parties: {
      type: 'array',
      items: { type: 'string' },
      description: 'Partes implicadas, personas físicas, empresas u órganos judiciales detectados.',
    },
    detected_client_info: {
      type: 'string',
      description: 'Datos relevantes detectados del cliente (nombre, NIF/CIF, domicilio, cuantía, autos, etc.) en una frase.',
    },
    key_dates: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: {
            type: 'string',
            description: 'Descripción breve del plazo, señalamiento o fecha límite.',
          },
          date: {
            type: 'string',
            description: 'Fecha en formato ISO YYYY-MM-DD si se puede deducir o aparece explícita; si no hay fecha exacta, cadena vacía.',
          },
          days_hint: {
            type: 'string',
            description: 'Referencia del plazo mencionado en el texto (ej. "10 días hábiles", "72 horas", "20 días hábiles").',
          },
          priority: {
            type: 'string',
            enum: ['baja', 'media', 'alta', 'urgente'],
            description: 'Prioridad estimada del plazo.',
          },
          notes: {
            type: 'string',
            description: 'Detalle breve o artículo legal citado si figura en el documento.',
          },
        },
        required: ['title', 'date', 'days_hint', 'priority', 'notes'],
      },
      description: 'Fechas clave, vencimientos, notificaciones, vistas y plazos detectados.',
    },
    risks_and_notes: {
      type: 'array',
      items: { type: 'string' },
      description: 'Riesgos jurídicos, cláusulas sensibles o advertencias detectadas en el texto.',
    },
    recommended_actions: {
      type: 'array',
      items: { type: 'string' },
      description: 'Próximos pasos concretos recomendados para el abogado.',
    },
  },
  required: [
    'summary',
    'document_type',
    'parties',
    'detected_client_info',
    'key_dates',
    'risks_and_notes',
    'recommended_actions',
  ],
};

export async function analyzeLegalDocument(params: {
  filePath: string;
  mimeType: string;
  originalName: string;
  matterContext?: string;
}): Promise<DocumentAnalysis> {
  const { filePath, mimeType, originalName, matterContext } = params;
  const ai = getGeminiClient();

  const lowerMime = mimeType.toLowerCase();
  const isText =
    lowerMime.startsWith('text/') ||
    lowerMime === 'application/csv' ||
    lowerMime === 'application/json' ||
    /\.(txt|md|csv)$/i.test(originalName);
  const isPdf = lowerMime === 'application/pdf' || /\.pdf$/i.test(originalName);
  const isImage =
    lowerMime === 'image/png' ||
    lowerMime === 'image/jpeg' ||
    lowerMime === 'image/webp' ||
    /\.(png|jpe?g|webp)$/i.test(originalName);

  if (!isText && !isPdf && !isImage) {
    const err = new Error(
      'El análisis automático con IA admite archivos PDF, imágenes (PNG/JPG/WEBP) y texto plano (TXT, MD, CSV).',
    ) as Error & { statusCode?: number };
    err.statusCode = 400;
    throw err;
  }

  const todayIso = new Date().toISOString().slice(0, 10);
  const contextText = matterContext
    ? `\nContexto del expediente vinculado: ${matterContext}`
    : '';
  const promptText = `Analiza este documento jurídico ("${originalName}") para un despacho de abogados en España. Fecha actual de referencia: ${todayIso}.${contextText}\nExtrae el resumen ejecutivo, tipo de documento, partes e información del cliente detectada, todas las fechas y plazos procesales o contractuales (en formato YYYY-MM-DD cuando sea posible), riesgos/cláusulas sensibles y próximos pasos recomendados. No inventes datos que no estén en el documento.`;

  const inputBlocks: Array<Record<string, string>> = [];
  if (isText) {
    const content = fs.readFileSync(filePath, 'utf8').slice(0, 60000);
    inputBlocks.push({
      type: 'text',
      text: `${promptText}\n\n--- CONTENIDO DEL DOCUMENTO ---\n${content}`,
    });
  } else if (isPdf) {
    const base64 = fs.readFileSync(filePath).toString('base64');
    inputBlocks.push({
      type: 'document',
      mime_type: 'application/pdf',
      data: base64,
    });
    inputBlocks.push({
      type: 'text',
      text: promptText,
    });
  } else {
    const normalizedImageMime =
      lowerMime === 'image/jpg' ? 'image/jpeg' : lowerMime || 'image/jpeg';
    const base64 = fs.readFileSync(filePath).toString('base64');
    inputBlocks.push({
      type: 'image',
      mime_type: normalizedImageMime,
      data: base64,
    });
    inputBlocks.push({
      type: 'text',
      text: promptText,
    });
  }

  const interaction = await ai.interactions.create({
    model: 'gemini-helium',
    system_instruction:
      'Eres un abogado sénior especialista en análisis documental jurídico en España. Responde siempre en español claro, preciso y riguroso, ciñéndote estrictamente al contenido del documento aportado.',
    input: inputBlocks as any,
    generation_config: {
      thinking_level: 'low',
    },
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: ANALYSIS_SCHEMA,
    },
    store: false,
  });

  const rawJson = interaction.output_text?.trim();
  if (!rawJson) {
    throw new Error('El modelo de IA no devolvió un análisis legible para este archivo.');
  }

  const parsed = JSON.parse(rawJson) as Omit<DocumentAnalysis, 'analyzed_at'>;
  return {
    summary: String(parsed.summary ?? ''),
    document_type: String(parsed.document_type ?? 'Documento jurídico'),
    parties: Array.isArray(parsed.parties) ? parsed.parties.map(String) : [],
    detected_client_info: String(parsed.detected_client_info ?? ''),
    key_dates: Array.isArray(parsed.key_dates)
      ? parsed.key_dates.map((d) => ({
          title: String(d.title ?? 'Fecha detectada'),
          date: /^\d{4}-\d{2}-\d{2}$/.test(String(d.date ?? '')) ? String(d.date) : '',
          days_hint: String(d.days_hint ?? ''),
          priority: (['baja', 'media', 'alta', 'urgente'].includes(d.priority)
            ? d.priority
            : 'media') as 'baja' | 'media' | 'alta' | 'urgente',
          notes: String(d.notes ?? ''),
        }))
      : [],
    risks_and_notes: Array.isArray(parsed.risks_and_notes)
      ? parsed.risks_and_notes.map(String)
      : [],
    recommended_actions: Array.isArray(parsed.recommended_actions)
      ? parsed.recommended_actions.map(String)
      : [],
    analyzed_at: new Date().toISOString(),
  };
}

// ============================================================
// OFFICE AI ASSISTANT (Function Calling + Optional Web Grounding)
// ============================================================

export interface AssistantToolHandlers {
  searchClientsAndMatters: (query: string) => unknown;
  listUpcomingDeadlines: (daysAhead: number) => unknown;
  getBillingSummary: () => unknown;
  listRecentCommunications: (clientNameOrQuery: string) => unknown;
}

export interface AssistantChatResult {
  reply: string;
  references: Array<{
    kind: 'client' | 'matter' | 'task' | 'web';
    id?: number;
    label: string;
    url?: string;
  }>;
  proposedAction: {
    type: 'create_task';
    title: string;
    due_date: string;
    priority: 'baja' | 'media' | 'alta' | 'urgente';
    matter_id?: number | null;
    client_id?: number | null;
    task_type: string;
    notes: string;
  } | null;
}

export async function runOfficeAssistantChat(params: {
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  userMessage: string;
  includeOfficialSources: boolean;
  handlers: AssistantToolHandlers;
}): Promise<AssistantChatResult> {
  const ai = getGeminiClient();
  const todayIso = new Date().toISOString().slice(0, 10);

  const functionTools: any[] = [
    {
      type: 'function',
      name: 'search_clients_and_matters',
      description:
        'Busca clientes y expedientes del despacho por nombre, NIF/CIF, código de expediente, juzgado o palabra clave.',
      parameters: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description: 'Texto de búsqueda. Si está vacío devuelve los registros más recientes.',
          },
        },
        required: ['query'],
      },
    },
    {
      type: 'function',
      name: 'list_upcoming_deadlines',
      description:
        'Lista los próximos plazos, vistas, tareas y vencimientos pendientes en la agenda del despacho.',
      parameters: {
        type: 'object',
        properties: {
          days_ahead: {
            type: 'number',
            description: 'Horizonte de días hacia delante (ej. 7, 14, 30).',
          },
        },
        required: ['days_ahead'],
      },
    },
    {
      type: 'function',
      name: 'get_billing_summary',
      description:
        'Obtiene un resumen actualizado de facturación del despacho: totales emitidos, cobrados, pendientes, vencidos y listado de facturas pendientes de cobro.',
      parameters: {
        type: 'object',
        properties: {},
      },
    },
    {
      type: 'function',
      name: 'list_recent_communications',
      description:
        'Consulta llamadas y emails recientes registrados con clientes, incluyendo resúmenes y transcripciones de llamadas.',
      parameters: {
        type: 'object',
        properties: {
          query: {
            type: 'string',
            description: 'Nombre del cliente o tema a buscar (vacío para las más recientes).',
          },
        },
        required: ['query'],
      },
    },
    {
      type: 'function',
      name: 'propose_agenda_task',
      description:
        'Propone una tarjeta de confirmación al abogado para crear un nuevo plazo o tarea en la agenda. No escribe en la base de datos hasta que el abogado pulse Confirmar.',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: 'Título breve del plazo o tarea.' },
          due_date: { type: 'string', description: 'Fecha en formato ISO YYYY-MM-DD.' },
          priority: {
            type: 'string',
            enum: ['baja', 'media', 'alta', 'urgente'],
            description: 'Prioridad del plazo.',
          },
          task_type: { type: 'string', description: 'Ej. Plazo procesal, Vista, Requerimiento AEAT, Tarea interna.' },
          matter_id: { type: 'number', description: 'ID del expediente relacionado si se conoce.' },
          client_id: { type: 'number', description: 'ID del cliente relacionado si se conoce.' },
          notes: { type: 'string', description: 'Contexto adicional o fundamento del plazo.' },
        },
        required: ['title', 'due_date', 'priority'],
      },
    },
  ];

  const tools = params.includeOfficialSources
    ? [...functionTools, { type: 'google_search' }]
    : functionTools;

  const recentHistory = params.history
    .slice(-8)
    .map((m) => `${m.role === 'user' ? 'Abogado' : 'Asistente'}: ${m.content.slice(0, 1200)}`)
    .join('\n\n');

  const promptText = recentHistory
    ? `Historial reciente de la conversación:\n${recentHistory}\n\nNueva consulta del abogado:\n${params.userMessage}`
    : params.userMessage;

  const systemInstruction = [
    `Eres el asistente jurídico interno de LegalHub, un despacho de abogados en España. Fecha actual: ${todayIso}.`,
    'Responde siempre en español profesional, claro y conciso. Usa las herramientas disponibles para consultar datos reales del despacho antes de responder preguntas sobre clientes, expedientes, plazos, comunicaciones o facturación.',
    'Nunca inventes importes, fechas ni números de expediente. Si no encuentras un dato en el despacho, indícalo con claridad.',
    'Cuando el abogado pida crear un plazo o tarea, llama a propose_agenda_task para mostrarle una confirmación de un clic.',
    params.includeOfficialSources
      ? 'Cuando proceda citar normativa española o fuentes oficiales (BOE, AEAT, CGPJ, Ley 39/2015, LEC), apóyate en google_search y referencia únicamente fuentes oficiales verificables.'
      : '',
  ]
    .filter(Boolean)
    .join(' ');

  const references: AssistantChatResult['references'] = [];
  const seenRefs = new Set<string>();
  const addRef = (ref: AssistantChatResult['references'][number]) => {
    const key = `${ref.kind}:${ref.id ?? ref.url ?? ref.label}`;
    if (seenRefs.has(key)) return;
    seenRefs.add(key);
    references.push(ref);
  };

  let proposedAction: AssistantChatResult['proposedAction'] = null;

  const harvestReferences = (toolName: string, data: any) => {
    if (!data) return;
    if (toolName === 'search_clients_and_matters') {
      if (Array.isArray(data.clients)) {
        for (const c of data.clients.slice(0, 5)) {
          addRef({ kind: 'client', id: c.id, label: c.name });
        }
      }
      if (Array.isArray(data.matters)) {
        for (const m of data.matters.slice(0, 5)) {
          addRef({ kind: 'matter', id: m.id, label: `${m.code} · ${m.title}` });
        }
      }
    } else if (toolName === 'list_upcoming_deadlines' && Array.isArray(data.tasks)) {
      for (const t of data.tasks.slice(0, 5)) {
        addRef({ kind: 'task', id: t.id, label: `${t.due_date} · ${t.title}` });
      }
    }
  };

  const harvestWebCitations = (interaction: any) => {
    for (const step of interaction.steps ?? []) {
      if (step?.type === 'model_output' && Array.isArray(step.content)) {
        for (const block of step.content) {
          if (block?.type === 'text' && Array.isArray(block.annotations)) {
            for (const ann of block.annotations) {
              if (ann?.type === 'url_citation' && ann.url) {
                addRef({
                  kind: 'web',
                  label: ann.title || ann.url,
                  url: ann.url,
                });
              }
            }
          }
        }
      }
    }
  };

  const turnInput: any[] = [{ type: 'user_input', content: promptText }];
  let current = await ai.interactions.create({
    model: 'gemini-helium',
    system_instruction: systemInstruction,
    input: promptText,
    tools,
    generation_config: { thinking_level: 'low' },
    store: false,
  });
  harvestWebCitations(current);

  // Up to 3 tool-execution rounds
  for (let round = 0; round < 3; round++) {
    const calls = (current.steps ?? []).filter((s: any) => s.type === 'function_call');
    if (calls.length === 0) break;

    turnInput.push(...(current.steps ?? []));

    for (const call of calls as any[]) {
      const args = (call.arguments || {}) as Record<string, any>;
      let resultObj: unknown = { ok: true };
      try {
        if (call.name === 'search_clients_and_matters') {
          resultObj = params.handlers.searchClientsAndMatters(String(args.query ?? ''));
          harvestReferences(call.name, resultObj);
        } else if (call.name === 'list_upcoming_deadlines') {
          resultObj = params.handlers.listUpcomingDeadlines(Number(args.days_ahead) || 14);
          harvestReferences(call.name, resultObj);
        } else if (call.name === 'get_billing_summary') {
          resultObj = params.handlers.getBillingSummary();
        } else if (call.name === 'list_recent_communications') {
          resultObj = params.handlers.listRecentCommunications(String(args.query ?? ''));
        } else if (call.name === 'propose_agenda_task') {
          const validDate = /^\d{4}-\d{2}-\d{2}$/.test(String(args.due_date ?? ''))
            ? String(args.due_date)
            : todayIso;
          const validPriority = (['baja', 'media', 'alta', 'urgente'].includes(args.priority)
            ? args.priority
            : 'media') as 'baja' | 'media' | 'alta' | 'urgente';
          proposedAction = {
            type: 'create_task',
            title: String(args.title || 'Plazo procesal').slice(0, 160),
            due_date: validDate,
            priority: validPriority,
            matter_id: args.matter_id ? Number(args.matter_id) : null,
            client_id: args.client_id ? Number(args.client_id) : null,
            task_type: String(args.task_type || 'Plazo procesal'),
            notes: String(args.notes || ''),
          };
          resultObj = {
            ok: true,
            status: 'proposed_for_user_confirmation',
            message: 'Tarjeta de confirmación preparada para que el abogado apruebe la creación del plazo.',
          };
        }
      } catch (err: any) {
        resultObj = { error: err?.message || 'Error al consultar datos del despacho.' };
      }

      turnInput.push({
        type: 'function_result',
        call_id: call.id,
        name: call.name,
        result: JSON.stringify(resultObj),
      });
    }

    current = await ai.interactions.create({
      model: 'gemini-helium',
      system_instruction: systemInstruction,
      input: turnInput as any,
      tools,
      generation_config: { thinking_level: 'low' },
      store: false,
    });
    harvestWebCitations(current);
  }

  return {
    reply: current.output_text?.trim() || 'He consultado los datos del despacho, pero no se generó una respuesta textual. Reformula la pregunta.',
    references: references.slice(0, 10),
    proposedAction,
  };
}

// ============================================================
// LEXNET / DEHÚ NOTIFICATION ANALYSIS
// ============================================================

const INBOX_ANALYSIS_SCHEMA = {
  type: 'object',
  properties: {
    source_guess: { type: 'string', enum: ['lexnet', 'dehu', 'sede'] },
    regime: { type: 'string', enum: ['procesal', 'administrativo'] },
    external_ref: { type: 'string' },
    sender_org: { type: 'string' },
    subject: { type: 'string' },
    deadline_days: { type: 'number' },
    deadline_unit: { type: 'string', enum: ['habiles', 'naturales', 'meses'] },
    summary: { type: 'string' },
    key_identifiers: { type: 'array', items: { type: 'string' } },
  },
  required: [
    'source_guess',
    'regime',
    'external_ref',
    'sender_org',
    'subject',
    'deadline_days',
    'deadline_unit',
    'summary',
    'key_identifiers',
  ],
};

export async function analyzeInboxNotification(params: {
  filePath: string;
  mimeType: string;
  originalName: string;
}) {
  const ai = getGeminiClient();
  const base64 = fs.readFileSync(params.filePath).toString('base64');
  const isPdf = params.mimeType === 'application/pdf' || /\.pdf$/i.test(params.originalName);

  const promptText = `Extrae los metadatos clave de esta notificación electrónica española ("${params.originalName}"). Identifica si procede de un juzgado (source_guess: "lexnet", regime: "procesal") o de una administración pública como AEAT/TGSS/Ayuntamiento (source_guess: "dehu" o "sede", regime: "administrativo"). Detecta el número de procedimiento/referencia, órgano emisor, asunto conciso, el plazo concedido (número y unidad: habiles/naturales/meses; usa 0 si no hay plazo explícito), un resumen de 2-3 frases y los identificadores clave (NIF, autos, expediente).`;

  const inputBlocks: any[] = isPdf
    ? [
        { type: 'document', mime_type: 'application/pdf', data: base64 },
        { type: 'text', text: promptText },
      ]
    : [
        { type: 'text', text: `${promptText}\n\nContenido:\n${fs.readFileSync(params.filePath, 'utf8').slice(0, 40000)}` },
      ];

  const interaction = await ai.interactions.create({
    model: 'gemini-helium',
    system_instruction:
      'Eres experto en notificaciones judiciales (LexNET) y administrativas (DEHú, Ley 39/2015) en España. Responde estrictamente con el JSON solicitado sin inventar datos.',
    input: inputBlocks,
    generation_config: { thinking_level: 'low' },
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: INBOX_ANALYSIS_SCHEMA,
    },
    store: false,
  });

  const raw = interaction.output_text?.trim();
  if (!raw) throw new Error('No se pudo extraer información de la notificación.');
  return JSON.parse(raw) as {
    source_guess: 'lexnet' | 'dehu' | 'sede';
    regime: 'procesal' | 'administrativo';
    external_ref: string;
    sender_org: string;
    subject: string;
    deadline_days: number;
    deadline_unit: 'habiles' | 'naturales' | 'meses';
    summary: string;
    key_identifiers: string[];
  };
}

// ============================================================
// SUPPLIER EXPENSE / RECEIPT OCR EXTRACTION
// ============================================================

const EXPENSE_SCHEMA = {
  type: 'object',
  properties: {
    vendor_name: { type: 'string' },
    vendor_tax_id: { type: 'string' },
    invoice_number: { type: 'string' },
    issue_date: { type: 'string' },
    category: { type: 'string' },
    base_amount: { type: 'number' },
    vat_rate: { type: 'number' },
    vat_amount: { type: 'number' },
    irpf_rate: { type: 'number' },
    irpf_amount: { type: 'number' },
    total_amount: { type: 'number' },
    notes: { type: 'string' },
  },
  required: [
    'vendor_name',
    'vendor_tax_id',
    'invoice_number',
    'issue_date',
    'category',
    'base_amount',
    'vat_rate',
    'vat_amount',
    'irpf_rate',
    'irpf_amount',
    'total_amount',
    'notes',
  ],
};

export async function extractExpenseFromFile(params: {
  filePath: string;
  mimeType: string;
  originalName: string;
}) {
  const ai = getGeminiClient();
  const base64 = fs.readFileSync(params.filePath).toString('base64');
  const lowerMime = params.mimeType.toLowerCase();
  const isPdf = lowerMime === 'application/pdf' || /\.pdf$/i.test(params.originalName);
  const promptText = `Extrae los datos contables y fiscales de esta factura recibida o justificante de gasto ("${params.originalName}") en España: emisor, NIF/CIF, número de factura, fecha ISO YYYY-MM-DD, categoría (Software y bases jurídicas, Suministros y oficina, Peritos y procuradores, Desplazamientos, Colegiación y seguros, Alquiler, Otros), base imponible, tipo e importe de IVA, tipo e importe de retención IRPF (0 si no hay) y total. No inventes importes.`;

  const inputBlocks: any[] = isPdf
    ? [
        { type: 'document', mime_type: 'application/pdf', data: base64 },
        { type: 'text', text: promptText },
      ]
    : [
        {
          type: 'image',
          mime_type: lowerMime === 'image/jpg' ? 'image/jpeg' : lowerMime || 'image/jpeg',
          data: base64,
        },
        { type: 'text', text: promptText },
      ];

  const interaction = await ai.interactions.create({
    model: 'gemini-helium',
    system_instruction:
      'Eres contable fiscal en España. Extrae con exactitud los importes de facturas recibidas en formato JSON.',
    input: inputBlocks,
    generation_config: { thinking_level: 'low' },
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: EXPENSE_SCHEMA,
    },
    store: false,
  });

  const raw = interaction.output_text?.trim();
  if (!raw) throw new Error('No se pudieron extraer los importes de la factura.');
  return JSON.parse(raw) as {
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
    notes: string;
  };
}
