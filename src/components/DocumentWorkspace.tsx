import React, { useEffect, useState } from 'react';
import {
  Upload,
  FileText,
  Download,
  Eye,
  Trash2,
  ScanText,
  CalendarPlus,
  Loader2,
  AlertCircle,
} from 'lucide-react';
import { apiRequest, fetchDocumentBlobUrl, fetchDocumentBuffer } from '../lib/api';
import { formatDate, formatDateTime, formatFileSize } from '../lib/format';
import { Modal } from './Modal';
import { PdfCanvasViewer } from './PdfCanvasViewer';
import { Select } from './Select';
import type { AgendaTask, Client, DocumentAnalysisDeadline, LegalDocument, Matter, NotifyFn } from '../types';

const CATEGORIES: LegalDocument['category'][] = [
  'Notificacion LexNET',
  'Demanda',
  'Contrato',
  'Escrito',
  'Prueba',
  'Poder',
  'Factura',
  'Otro',
];

interface DocumentsViewProps {
  preselectedMatterId?: number | null;
  preselectedClientId?: number | null;
  compact?: boolean;
  onNotify: NotifyFn;
  onDataChanged: () => void;
  onOpenMatter?: (matterId: number) => void;
}

export function DocumentsWorkspace({
  preselectedMatterId = null,
  preselectedClientId = null,
  compact = false,
  onNotify,
  onDataChanged,
  onOpenMatter,
}: DocumentsViewProps) {
  const [documents, setDocuments] = useState<LegalDocument[]>([]);
  const [clients, setClients] = useState<Client[]>([]);
  const [matters, setMatters] = useState<Matter[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');

  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploadFile, setUploadFile] = useState<File | null>(null);
  const [uploadClientId, setUploadClientId] = useState<string>(
    preselectedClientId ? String(preselectedClientId) : '',
  );
  const [uploadMatterId, setUploadMatterId] = useState<string>(
    preselectedMatterId ? String(preselectedMatterId) : '',
  );
  const [uploadCategory, setUploadCategory] =
    useState<LegalDocument['category']>('Notificacion LexNET');
  const [uploadNotes, setUploadNotes] = useState('');
  const [uploading, setUploading] = useState(false);

  const [activeDoc, setActiveDoc] = useState<LegalDocument | null>(null);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewPdfBuffer, setPreviewPdfBuffer] = useState<ArrayBuffer | null>(null);
  const [previewType, setPreviewType] = useState<string>('');
  const [previewText, setPreviewText] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [analyzingId, setAnalyzingId] = useState<number | null>(null);
  const [analysisError, setAnalysisError] = useState<string | null>(null);
  const [addingDeadlineKey, setAddingDeadlineKey] = useState<string | null>(null);

  const loadData = async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (preselectedMatterId) qs.set('matter_id', String(preselectedMatterId));
      if (preselectedClientId && !preselectedMatterId) qs.set('client_id', String(preselectedClientId));
      if (search.trim()) qs.set('q', search.trim());
      if (categoryFilter) qs.set('category', categoryFilter);

      const [docsRes, cRes, mRes] = await Promise.all([
        apiRequest<{ documents: LegalDocument[] }>(`/api/documents?${qs.toString()}`),
        compact ? Promise.resolve({ clients: [] }) : apiRequest<{ clients: Client[] }>('/api/clients'),
        compact ? Promise.resolve({ matters: [] }) : apiRequest<{ matters: Matter[] }>('/api/matters'),
      ]);
      setDocuments(docsRes.documents);
      if (!compact) {
        setClients(cRes.clients);
        setMatters(mRes.matters);
      }
    } catch (err: any) {
      onNotify('danger', 'Error al cargar documentos', err?.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [preselectedMatterId, preselectedClientId, categoryFilter]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      loadData();
    }, 200);
    return () => window.clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  const openUploadModal = () => {
    setUploadFile(null);
    setUploadClientId(preselectedClientId ? String(preselectedClientId) : '');
    setUploadMatterId(preselectedMatterId ? String(preselectedMatterId) : '');
    setUploadCategory('Notificacion LexNET');
    setUploadNotes('');
    setUploadOpen(true);
  };

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!uploadFile) {
      onNotify('warn', 'Falta el archivo', 'Selecciona un documento antes de guardar.');
      return;
    }
    setUploading(true);
    try {
      const formData = new FormData();
      formData.append('file', uploadFile);
      formData.append('category', uploadCategory);
      formData.append('notes', uploadNotes);
      if (uploadMatterId) formData.append('matter_id', uploadMatterId);
      if (uploadClientId) formData.append('client_id', uploadClientId);

      const res = await apiRequest<{ document: LegalDocument }>('/api/documents', {
        method: 'POST',
        body: formData,
      });
      setUploadOpen(false);
      onNotify(
        'ok',
        'Documento archivado',
        res.document.original_name,
        res.document.matter_id
          ? { matterId: res.document.matter_id, label: 'Ver expediente' }
          : { section: 'documents', label: 'Ver documentos' },
      );
      await loadData();
      onDataChanged();
    } catch (err: any) {
      onNotify('danger', 'Error al subir archivo', err?.message);
    } finally {
      setUploading(false);
    }
  };

  const loadPreviewBytes = async (doc: LegalDocument) => {
    setPreviewLoading(true);
    setPreviewError(null);
    setPreviewText(null);
    setPreviewPdfBuffer(null);
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
      setPreviewUrl(null);
    }
    try {
      const { buffer, contentType } = await fetchDocumentBuffer(doc.id);
      const lowerMime = contentType.toLowerCase();
      setPreviewType(lowerMime);

      if (lowerMime.includes('pdf') || /\.pdf$/i.test(doc.original_name)) {
        setPreviewPdfBuffer(buffer);
      } else if (lowerMime.startsWith('text/') || /\.(txt|md|csv)$/i.test(doc.original_name)) {
        const text = new TextDecoder('utf-8').decode(buffer);
        setPreviewText(text);
      } else if (lowerMime.startsWith('image/') || /\.(png|jpe?g|webp)$/i.test(doc.original_name)) {
        const blob = new Blob([buffer], { type: lowerMime || 'image/jpeg' });
        setPreviewUrl(URL.createObjectURL(blob));
      } else {
        setPreviewType('unsupported');
      }
    } catch (err: any) {
      setPreviewError(err?.message || 'No se pudo cargar la vista previa del archivo.');
      onNotify('danger', 'No se pudo abrir la vista previa', err?.message);
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleOpenPreview = async (doc: LegalDocument) => {
    setActiveDoc(doc);
    setAnalysisError(null);
    setPreviewOpen(true);
    await loadPreviewBytes(doc);
  };

  const handleDownload = async (doc: LegalDocument) => {
    try {
      const { url } = await fetchDocumentBlobUrl(doc.id, true);
      const a = document.createElement('a');
      a.href = url;
      a.download = doc.original_name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch (err: any) {
      onNotify('danger', 'No se pudo descargar', err?.message);
    }
  };

  const handleAnalyze = async (doc: LegalDocument) => {
    const needPreview = activeDoc?.id !== doc.id || (!previewPdfBuffer && !previewUrl && previewText === null);
    setActiveDoc(doc);
    setAnalysisError(null);
    setPreviewOpen(true);
    if (needPreview) {
      loadPreviewBytes(doc);
    }
    setAnalyzingId(doc.id);
    try {
      const res = await apiRequest<{ document: LegalDocument }>(
        `/api/documents/${doc.id}/analyze`,
        { method: 'POST' },
      );
      setActiveDoc(res.document);
      setDocuments((prev) => prev.map((d) => (d.id === doc.id ? res.document : d)));
      onNotify('ok', 'Análisis IA completado', res.document.original_name, {
        label: 'Abrir análisis',
        onClick: () => handleOpenPreview(res.document),
      });
      onDataChanged();
    } catch (err: any) {
      const message = err?.message || 'Error al analizar el documento.';
      setAnalysisError(message);
      onNotify('danger', 'Error en análisis IA', message);
    } finally {
      setAnalyzingId(null);
    }
  };

  const handleCreateTaskFromDeadline = async (
    doc: LegalDocument,
    dl: DocumentAnalysisDeadline,
    idx: number,
  ) => {
    const key = `${doc.id}-${idx}`;
    setAddingDeadlineKey(key);
    try {
      const fallbackDate = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)
        .toISOString()
        .slice(0, 10);
      const res = await apiRequest<{ task: AgendaTask }>('/api/tasks', {
        method: 'POST',
        body: JSON.stringify({
          title: dl.title,
          due_date: dl.date || fallbackDate,
          task_type: 'Plazo procesal',
          priority: dl.priority || 'alta',
          status: 'pendiente',
          source: 'ia',
          matter_id: doc.matter_id,
          client_id: doc.client_id,
          notes: `Extraído por IA desde "${doc.original_name}". ${dl.days_hint ? `Referencia: ${dl.days_hint}. ` : ''}${dl.notes || ''}`.trim(),
        }),
      });
      onNotify('ok', 'Plazo añadido a la agenda', dl.title, {
        taskId: res.task.id,
        agendaTab: 'agenda',
        label: 'Ir al plazo en la agenda',
      });
      onDataChanged();
    } catch (err: any) {
      onNotify('danger', 'No se pudo crear el plazo', err?.message);
    } finally {
      setAddingDeadlineKey(null);
    }
  };

  const handleDelete = async (doc: LegalDocument) => {
    try {
      await apiRequest(`/api/documents/${doc.id}`, { method: 'DELETE' });
      if (activeDoc?.id === doc.id) {
        setPreviewOpen(false);
        setPreviewPdfBuffer(null);
        setPreviewText(null);
        setPreviewError(null);
        if (previewUrl) {
          URL.revokeObjectURL(previewUrl);
          setPreviewUrl(null);
        }
      }
      onNotify('ok', 'Documento eliminado', doc.original_name);
      await loadData();
      onDataChanged();
    } catch (err: any) {
      onNotify('danger', 'Error al eliminar', err?.message);
    }
  };

  return (
    <div className="space-y-5">
      {!compact && (
        <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
          <div>
            <h1 className="font-display text-2xl sm:text-3xl font-semibold text-ink">
              Archivo documental
            </h1>
            <p className="text-xs text-ink-muted mt-1">
              Sube PDF, imágenes o textos, vincúlalos a un expediente y extrae plazos con IA.
            </p>
          </div>
          <button
            type="button"
            onClick={openUploadModal}
            className="flex items-center gap-2 px-4 py-2 rounded-lg bg-accent text-accent-ink text-xs font-semibold hover:bg-accent-hover transition-colors whitespace-nowrap shrink-0"
          >
            <Upload className="w-3.5 h-3.5" />
            Subir documento
          </button>
        </div>
      )}

      {/* Filter & toolbar */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex flex-col sm:flex-row gap-2.5 flex-1">
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar por nombre, notas o expediente..."
            className="w-full sm:max-w-xs px-3.5 py-2 text-sm rounded-lg bg-surface border border-line text-ink placeholder:text-ink-muted focus:outline-none focus:border-accent"
          />
          <Select
            value={categoryFilter}
            onChange={setCategoryFilter}
            surface="surface"
            className="w-full sm:w-52"
            ariaLabel="Filtrar por categoría"
            options={[
              { value: '', label: 'Todas las categorías' },
              ...CATEGORIES.map((cat) => ({ value: cat, label: cat })),
            ]}
          />
        </div>
        {compact && (
          <button
            type="button"
            onClick={openUploadModal}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-accent text-accent-ink text-xs font-semibold hover:bg-accent-hover transition-colors whitespace-nowrap shrink-0"
          >
            <Upload className="w-3.5 h-3.5" />
            Subir archivo
          </button>
        )}
      </div>

      {/* Document table */}
      <div className="bg-surface border border-line rounded-xl overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-xs text-ink-muted">Cargando documentos...</div>
        ) : documents.length === 0 ? (
          <div className="p-10 text-center">
            <p className="text-sm font-medium text-ink">No hay documentos archivados</p>
            <p className="text-xs text-ink-muted mt-1">
              Sube el primer escrito, contrato o notificación para tenerlo localizado y analizarlo con IA.
            </p>
            <button
              type="button"
              onClick={openUploadModal}
              className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-accent text-accent-ink text-xs font-semibold hover:bg-accent-hover transition-colors"
            >
              <Upload className="w-3.5 h-3.5" /> Subir documento
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-line text-[11px] font-medium text-ink-muted">
                  <th className="px-5 py-3">Documento</th>
                  {!compact && <th className="px-4 py-3">Cliente / Expediente</th>}
                  <th className="px-4 py-3">Categoría</th>
                  <th className="px-4 py-3">Fecha</th>
                  <th className="px-4 py-3 text-right">Tamaño</th>
                  <th className="px-5 py-3 text-right">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line text-sm">
                {documents.map((doc) => {
                  const isAnalyzing = analyzingId === doc.id;
                  return (
                    <tr
                      key={doc.id}
                      className="hover:bg-surface-hover transition-colors"
                    >
                      <td className="px-5 py-3 max-w-xs">
                        <button
                          type="button"
                          onClick={() => handleOpenPreview(doc)}
                          className="text-left group flex items-start gap-2.5 w-full"
                        >
                          <FileText className="w-4 h-4 text-ink-muted mt-0.5 shrink-0" />
                          <div className="min-w-0">
                            <p className="font-medium text-ink group-hover:text-accent transition-colors truncate">
                              {doc.original_name}
                            </p>
                            <p className="text-xs text-ink-muted truncate mt-0.5">
                              {doc.ai_analyzed_at
                                ? `Analizado con IA · ${doc.ai_analysis?.key_dates.length || 0} fechas detectadas`
                                : doc.notes || 'Sin notas'}
                            </p>
                          </div>
                        </button>
                      </td>
                      {!compact && (
                        <td className="px-4 py-3">
                          {doc.matter_id && onOpenMatter ? (
                            <button
                              type="button"
                              onClick={() => onOpenMatter(doc.matter_id!)}
                              className="text-left hover:text-accent transition-colors"
                            >
                              <p className="font-mono text-xs text-ink">{doc.matter_code}</p>
                              <p className="text-xs text-ink-muted truncate max-w-[180px]">
                                {doc.client_name || 'Sin cliente'}
                              </p>
                            </button>
                          ) : (
                            <span className="text-xs text-ink-muted">
                              {doc.client_name || 'Archivo general'}
                            </span>
                          )}
                        </td>
                      )}
                      <td className="px-4 py-3 text-xs text-ink-secondary whitespace-nowrap">
                        {doc.category}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-ink-muted tabular-nums whitespace-nowrap">
                        {formatDate(doc.created_at)}
                      </td>
                      <td className="px-4 py-3 font-mono text-xs text-ink-muted tabular-nums text-right whitespace-nowrap">
                        {formatFileSize(doc.size_bytes)}
                      </td>
                      <td className="px-5 py-3">
                        <div className="flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleAnalyze(doc)}
                            disabled={isAnalyzing}
                            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-accent/40 text-xs font-medium text-accent hover:bg-accent/10 transition-colors disabled:opacity-60 whitespace-nowrap shrink-0"
                            title="Analizar documento con IA"
                          >
                            {isAnalyzing ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <ScanText className="w-3.5 h-3.5" />
                            )}
                            <span>{doc.ai_analyzed_at ? 'Reanalizar IA' : 'Analizar IA'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleOpenPreview(doc)}
                            className="p-1.5 rounded-md text-ink-muted hover:text-ink hover:bg-surface-elevated transition-colors"
                            title="Vista previa"
                          >
                            <Eye className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDownload(doc)}
                            className="p-1.5 rounded-md text-ink-muted hover:text-ink hover:bg-surface-elevated transition-colors"
                            title="Descargar"
                          >
                            <Download className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDelete(doc)}
                            className="p-1.5 rounded-md text-ink-muted hover:text-status-danger hover:bg-surface-elevated transition-colors"
                            title="Eliminar"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Upload modal */}
      <Modal
        open={uploadOpen}
        onClose={() => setUploadOpen(false)}
        title="Subir documento"
        subtitle="Formatos admitidos: PDF, TXT, MD, CSV, PNG, JPG, WEBP, DOC y DOCX (máx. 15 MB)."
      >
        <form onSubmit={handleUpload} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-ink-secondary mb-1.5">
              Archivo
            </label>
            <input
              type="file"
              required
              accept=".pdf,.txt,.md,.csv,.png,.jpg,.jpeg,.webp,.doc,.docx"
              onChange={(e) => setUploadFile(e.target.files?.[0] || null)}
              className="w-full text-xs text-ink-secondary file:mr-3 file:py-2 file:px-3.5 file:rounded-lg file:border file:border-line file:bg-surface-elevated file:text-xs file:font-medium file:text-ink hover:file:bg-surface-hover cursor-pointer"
            />
          </div>

          <div className="grid sm:grid-cols-2 gap-3.5">
            <div>
              <label className="block text-xs font-medium text-ink-secondary mb-1.5">
                Categoría
              </label>
              <Select
                value={uploadCategory}
                onChange={(val) => setUploadCategory(val as LegalDocument['category'])}
                ariaLabel="Categoría del documento"
                options={CATEGORIES.map((c) => ({ value: c, label: c }))}
              />
            </div>
            {!compact && (
              <div>
                <label className="block text-xs font-medium text-ink-secondary mb-1.5">
                  Expediente vinculado
                </label>
                <Select
                  value={uploadMatterId}
                  onChange={(val) => {
                    setUploadMatterId(val);
                    const found = matters.find((m) => String(m.id) === val);
                    if (found) setUploadClientId(String(found.client_id));
                  }}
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
            )}
          </div>

          {!compact && (
            <div>
              <label className="block text-xs font-medium text-ink-secondary mb-1.5">
                Cliente vinculado
              </label>
              <Select
                value={uploadClientId}
                onChange={setUploadClientId}
                ariaLabel="Cliente vinculado"
                options={[
                  { value: '', label: 'Sin cliente' },
                  ...clients.map((c) => ({
                    value: String(c.id),
                    label: `${c.name} (${c.tax_id || 'Sin NIF'})`,
                  })),
                ]}
              />
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-ink-secondary mb-1.5">
              Notas breves
            </label>
            <textarea
              rows={2}
              value={uploadNotes}
              onChange={(e) => setUploadNotes(e.target.value)}
              placeholder="Ej. Notificación recibida por LexNET el lunes."
              className="w-full px-3 py-2 text-sm rounded-lg bg-canvas border border-line text-ink placeholder:text-ink-muted focus:outline-none focus:border-accent"
            />
          </div>

          <div className="flex items-center justify-end gap-2.5 pt-2">
            <button
              type="button"
              onClick={() => setUploadOpen(false)}
              className="px-4 py-2 rounded-lg border border-line text-xs font-medium text-ink-secondary hover:text-ink hover:bg-surface-hover transition-colors"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={uploading}
              className="px-4 py-2 rounded-lg bg-accent text-accent-ink text-xs font-semibold hover:bg-accent-hover transition-colors disabled:opacity-60"
            >
              {uploading ? 'Subiendo...' : 'Guardar documento'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Preview + AI Analysis modal */}
      <Modal
        open={previewOpen && Boolean(activeDoc)}
        onClose={() => setPreviewOpen(false)}
        title={activeDoc?.original_name || 'Documento'}
        subtitle={
          activeDoc
            ? `${activeDoc.category} · ${formatFileSize(activeDoc.size_bytes)} · Subido el ${formatDate(activeDoc.created_at)}`
            : undefined
        }
        size="xl"
        minHeightClass="min-h-[68vh]"
      >
        {activeDoc && (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-line">
              <div className="text-xs text-ink-muted">
                {activeDoc.matter_code
                  ? `${activeDoc.matter_code} · ${activeDoc.client_name || ''}`
                  : activeDoc.client_name || 'Archivo general'}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleAnalyze(activeDoc)}
                  disabled={analyzingId === activeDoc.id}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-accent text-accent-ink text-xs font-semibold hover:bg-accent-hover transition-colors disabled:opacity-60"
                >
                  {analyzingId === activeDoc.id ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <ScanText className="w-3.5 h-3.5" />
                  )}
                  {analyzingId === activeDoc.id
                    ? 'Leyendo documento con IA...'
                    : activeDoc.ai_analyzed_at
                      ? 'Volver a analizar con IA'
                      : 'Analizar con IA'}
                </button>
                <button
                  type="button"
                  onClick={() => handleDownload(activeDoc)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-line text-xs font-medium text-ink hover:bg-surface-hover transition-colors"
                >
                  <Download className="w-3.5 h-3.5" /> Descargar
                </button>
              </div>
            </div>

            {analysisError && (
              <div className="flex items-start gap-2.5 p-3.5 rounded-lg border border-status-danger/35 bg-status-danger/5 text-xs text-status-danger">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <div>
                  <p className="font-medium">No se pudo completar el análisis IA</p>
                  <p className="mt-0.5 text-ink-secondary">{analysisError}</p>
                </div>
              </div>
            )}

            {analyzingId === activeDoc.id && (
              <div className="animate-view-in flex items-center gap-3 p-4 rounded-lg border border-accent/35 bg-accent/5 text-xs text-ink-secondary">
                <Loader2 className="w-4 h-4 animate-spin text-accent shrink-0" />
                <span>Analizando el contenido y extrayendo fechas y plazos con IA...</span>
              </div>
            )}

            {/* AI Analysis results panel */}
            {activeDoc.ai_analysis && (
              <div
                key={activeDoc.ai_analysis.analyzed_at}
                className="animate-view-in space-y-5 pb-5 border-b border-line"
              >
                <div className="flex items-baseline justify-between gap-2">
                  <h3 className="text-sm font-semibold text-ink">
                    Análisis automático IA · {activeDoc.ai_analysis.document_type}
                  </h3>
                  <span className="text-[11px] text-ink-muted font-mono tabular-nums">
                    {formatDateTime(activeDoc.ai_analysis.analyzed_at)}
                  </span>
                </div>

                <p className="text-sm text-ink-secondary leading-relaxed">
                  {activeDoc.ai_analysis.summary}
                </p>

                <div className="grid sm:grid-cols-2 gap-5 pt-2">
                  <div>
                    <p className="text-xs font-medium text-ink-muted mb-1.5">
                      Partes y órganos detectados
                    </p>
                    <p className="text-xs text-ink-secondary leading-relaxed">
                      {activeDoc.ai_analysis.parties.length > 0
                        ? activeDoc.ai_analysis.parties.join(' · ')
                        : 'Sin partes identificadas'}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs font-medium text-ink-muted mb-1.5">
                      Datos clave del cliente / asunto
                    </p>
                    <p className="text-xs text-ink-secondary leading-relaxed">
                      {activeDoc.ai_analysis.detected_client_info || 'No especificado'}
                    </p>
                  </div>
                </div>

                {activeDoc.ai_analysis.key_dates.length > 0 && (
                  <div className="pt-2">
                    <p className="text-xs font-medium text-ink mb-2">
                      Fechas y plazos detectados
                    </p>
                    <div className="divide-y divide-line border border-line rounded-lg bg-canvas">
                      {activeDoc.ai_analysis.key_dates.map((dl, idx) => {
                        const key = `${activeDoc.id}-${idx}`;
                        return (
                          <div
                            key={key}
                            className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                          >
                            <div className="min-w-0">
                              <p className="text-sm font-medium text-ink">{dl.title}</p>
                              <p className="text-xs text-ink-muted mt-0.5">
                                {dl.date ? formatDate(dl.date) : 'Sin fecha exacta'}
                                {dl.days_hint ? ` · ${dl.days_hint}` : ''}
                                {` · Prioridad ${dl.priority}`}
                              </p>
                              {dl.notes && (
                                <p className="text-xs text-ink-secondary mt-1">{dl.notes}</p>
                              )}
                            </div>
                            <button
                              type="button"
                              disabled={addingDeadlineKey === key}
                              onClick={() => handleCreateTaskFromDeadline(activeDoc, dl, idx)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border border-line-strong text-xs font-medium text-ink hover:border-accent hover:text-accent transition-colors whitespace-nowrap shrink-0"
                            >
                              <CalendarPlus className="w-3.5 h-3.5" />
                              {addingDeadlineKey === key ? 'Guardando...' : 'Añadir a agenda'}
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {(activeDoc.ai_analysis.risks_and_notes.length > 0 ||
                  activeDoc.ai_analysis.recommended_actions.length > 0) && (
                  <div className="grid sm:grid-cols-2 gap-5 pt-2">
                    {activeDoc.ai_analysis.risks_and_notes.length > 0 && (
                      <div>
                        <p className="text-xs font-medium text-status-warn mb-1.5">
                          Riesgos y observaciones
                        </p>
                        <ul className="space-y-1 text-xs text-ink-secondary list-disc pl-4">
                          {activeDoc.ai_analysis.risks_and_notes.map((r, i) => (
                            <li key={i}>{r}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                    {activeDoc.ai_analysis.recommended_actions.length > 0 && (
                      <div>
                        <p className="text-xs font-medium text-ink mb-1.5">
                          Acciones recomendadas
                        </p>
                        <ul className="space-y-1 text-xs text-ink-secondary list-disc pl-4">
                          {activeDoc.ai_analysis.recommended_actions.map((a, i) => (
                            <li key={i}>{a}</li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Embedded file viewer */}
            <div>
              <p className="text-xs font-medium text-ink-muted mb-2">Vista previa del archivo</p>
              {previewLoading ? (
                <div className="h-[420px] flex flex-col items-center justify-center gap-2.5 bg-canvas border border-line rounded-lg text-xs text-ink-muted">
                  <Loader2 className="w-5 h-5 animate-spin text-accent" />
                  <span>Cargando documento...</span>
                </div>
              ) : previewError ? (
                <div className="h-[260px] flex flex-col items-center justify-center gap-3 bg-canvas border border-line rounded-lg p-6 text-center">
                  <AlertCircle className="w-5 h-5 text-status-danger" />
                  <p className="text-xs text-ink-secondary">{previewError}</p>
                  <button
                    type="button"
                    onClick={() => handleDownload(activeDoc)}
                    className="px-3.5 py-2 rounded-lg border border-line text-xs font-medium text-ink hover:bg-surface-hover transition-colors"
                  >
                    Descargar archivo
                  </button>
                </div>
              ) : previewText !== null ? (
                <pre className="bg-canvas border border-line rounded-lg p-4 text-xs font-mono text-ink-secondary overflow-auto max-h-[480px] whitespace-pre-wrap">
                  {previewText}
                </pre>
              ) : previewPdfBuffer ? (
                <PdfCanvasViewer
                  data={previewPdfBuffer}
                  onDownload={() => handleDownload(activeDoc)}
                />
              ) : previewUrl && previewType.startsWith('image/') ? (
                <div className="bg-canvas border border-line rounded-lg p-4 flex justify-center">
                  <img
                    src={previewUrl}
                    alt={activeDoc.original_name}
                    className="max-h-[480px] rounded-md object-contain"
                  />
                </div>
              ) : (
                <div className="bg-canvas border border-line rounded-lg p-10 text-center text-xs text-ink-muted space-y-3">
                  <p>Este tipo de archivo no admite vista previa integrada.</p>
                  <button
                    type="button"
                    onClick={() => handleDownload(activeDoc)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-line text-xs font-medium text-ink hover:bg-surface-hover transition-colors"
                  >
                    <Download className="w-3.5 h-3.5" /> Descargar archivo
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
